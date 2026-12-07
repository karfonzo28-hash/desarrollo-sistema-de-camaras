"""Dependencias compartidas, singletons de runtime y guards RBAC de FastAPI."""
from fastapi import Depends, HTTPException, Request, UploadFile

from .core.config import DB_PATH, MAX_UPLOAD_BYTES
from .core.realtime import RealtimeHub
from .core.security import SESSION_COOKIE, LoginRateLimiter, resolve_session_user
from .db import Database
from .vision.cameras import CameraManager
from .vision.engine import FaceEngine, Gallery, UnknownTracker

db = Database(DB_PATH)
engine = FaceEngine()
gallery = Gallery(db)
unknown_tracker = UnknownTracker()
hub = RealtimeHub()
manager = CameraManager(engine, gallery, db, hub.broadcast_threadsafe, unknown_tracker)
login_limiter = LoginRateLimiter(max_attempts=10, window_seconds=60)


def get_current_user(request: Request) -> dict:
    token = request.cookies.get(SESSION_COOKIE)
    user = resolve_session_user(token, db)
    if not user:
        raise HTTPException(status_code=401, detail="Sesión no iniciada o expirada")
    return user


def require_roles(*allowed_roles: str):
    def _dep(user: dict = Depends(get_current_user)) -> dict:
        if user["rol"] not in allowed_roles:
            raise HTTPException(status_code=403, detail="No tiene permisos para realizar esta acción")
        return user

    return _dep


require_admin = require_roles("admin")
require_staff = require_roles("admin", "analista")


async def read_upload_limited(upload: UploadFile) -> bytes:
    data = await upload.read(MAX_UPLOAD_BYTES + 1)
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="La imagen supera el tamaño máximo permitido (10 MB)")
    return data


def check_worker(name: str, ficha: str | None, cedula: str | None, exclude_pid: int | None = None) -> None:
    if not (name or "").strip():
        raise HTTPException(400, "El nombre del trabajador es obligatorio")
    msg = db.worker_conflict((ficha or "").strip(), (cedula or "").strip(), exclude_pid)
    if msg:
        raise HTTPException(400, msg)


async def record_audit(user: dict, accion: str, detalles: str = "") -> None:
    db.add_auditoria(user["rol_label"], user["user_name"], accion, detalles)
    await hub.broadcast({"type": "new_audit"})
