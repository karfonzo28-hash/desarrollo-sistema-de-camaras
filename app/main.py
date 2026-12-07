"""API FastAPI + panel web del sistema de vigilancia con reconocimiento facial."""
import asyncio
import json
import re
import time
import uuid
from contextlib import asynccontextmanager
from typing import Optional

import cv2
import numpy as np
from fastapi import (
    Depends,
    FastAPI,
    File,
    Form,
    HTTPException,
    Request,
    Response,
    UploadFile,
    WebSocket,
    WebSocketDisconnect,
)
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .auth import (
    ROLE_DISPLAY,
    SESSION_COOKIE,
    SESSION_TTL_SECONDS,
    LoginRateLimiter,
    create_session_token,
    resolve_session_user,
)
from .cameras import CameraManager
from .config import (
    DB_PATH,
    FACES_DIR,
    MAX_UPLOAD_BYTES,
    MAX_UPLOAD_FILES,
    SNAPSHOTS_DIR,
    STATIC_DIR,
    get_settings_snapshot,
    update_and_save_settings,
)
from .db import Database
from .discovery import discover_cameras
from .engine import FaceEngine, Gallery, UnknownTracker
from .validation import (
    ALLOWED_PRIORITIES,
    CameraIn,
    PeticionRespuestaIn,
    SettingsIn,
    evaluate_password,
    mask_source,
    preserve_masked_source,
    safe_join_under,
    validate_camera_source,
)

db = Database(DB_PATH)
engine = FaceEngine()
gallery = Gallery(db)
unknown_tracker = UnknownTracker()
login_limiter = LoginRateLimiter(max_attempts=10, window_seconds=60)

# ---------- WebSocket: difusión de eventos en tiempo real ----------
clients: set[WebSocket] = set()
loop_ref: dict = {}


def broadcast_event(evt):
    loop = loop_ref.get("loop")
    if loop:
        asyncio.run_coroutine_threadsafe(_broadcast(evt), loop)


async def _broadcast(evt):
    if isinstance(evt, dict) and "type" in evt:
        msg = json.dumps(evt)
    else:
        msg = json.dumps({"type": "event", "data": evt})
    for ws in list(clients):
        try:
            await ws.send_text(msg)
        except Exception:  # noqa: BLE001
            clients.discard(ws)


manager = CameraManager(engine, gallery, db, broadcast_event, unknown_tracker)


@asynccontextmanager
async def lifespan(_app):
    loop_ref["loop"] = asyncio.get_running_loop()
    if not db.list_cameras():
        db.add_camera("Webcam laptop", "0")
    manager.start_all()
    yield
    manager.stop_all()


app = FastAPI(title="Vigilancia Facial", lifespan=lifespan)


# ---------- Dependencias de Autenticación y RBAC ----------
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


async def _read_upload_limited(upload: UploadFile) -> bytes:
    data = await upload.read(MAX_UPLOAD_BYTES + 1)
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="La imagen supera el tamaño máximo permitido (10 MB)")
    return data


# ---------- Autenticación y Sesión ----------
class LoginIn(BaseModel):
    username: str = Field(..., min_length=1, max_length=64)
    password: str = Field(..., min_length=1, max_length=128)


@app.post("/api/auth/login")
async def auth_login(payload: LoginIn, request: Request, response: Response):
    client_ip = request.client.host if request.client else "unknown"
    if login_limiter.is_blocked(client_ip):
        raise HTTPException(status_code=429, detail="Demasiados intentos fallidos. Espere 1 minuto.")

    username = payload.username.strip()
    if not username:
        raise HTTPException(status_code=400, detail="Ingrese su nombre de usuario")

    matched_user = db.verify_usuario_login(username, payload.password)
    if not matched_user:
        login_limiter.record_failure(client_ip)
        raise HTTPException(status_code=401, detail="Nombre de usuario o contraseña incorrectos")

    login_limiter.reset(client_ip)
    token = create_session_token(matched_user)
    response.set_cookie(
        key=SESSION_COOKIE,
        value=token,
        httponly=True,
        samesite="lax",
        secure=request.url.scheme == "https",
        max_age=SESSION_TTL_SECONDS,
        path="/",
    )

    rol_code = matched_user["rol"]
    rol_label = ROLE_DISPLAY.get(rol_code, rol_code)
    full_name = f"{matched_user['nombre']} {matched_user['apellido']}".strip() or matched_user["username"]
    db.add_auditoria(rol_label, full_name, "Inicio de sesión", f"Autenticación exitosa (@{matched_user['username']}) como {rol_label}")
    await _broadcast({"type": "new_audit"})
    return {"ok": True, "id": matched_user["id"], "role": rol_code, "username": matched_user["username"], "user_name": full_name}


@app.post("/api/auth/logout")
async def auth_logout(request: Request, response: Response):
    user = resolve_session_user(request.cookies.get(SESSION_COOKIE), db)
    response.delete_cookie(key=SESSION_COOKIE, path="/")
    if user:
        db.add_auditoria(user["rol_label"], user["user_name"], "Cierre de sesión", f"Sesión cerrada (@{user['username']})")
        await _broadcast({"type": "new_audit"})
    return {"ok": True}


@app.get("/api/auth/me")
def auth_me(user: dict = Depends(get_current_user)):
    return {
        "ok": True,
        "id": user["id"],
        "role": user["rol"],
        "username": user["username"],
        "user_name": user["user_name"],
    }


# ---------- Cámaras ----------
@app.get("/api/cameras/discover")
async def discover_network_cameras(subnet_scan: bool = True, _user: dict = Depends(require_admin)):
    return await asyncio.to_thread(discover_cameras, subnet_scan)


@app.get("/api/cameras")
def cameras(_user: dict = Depends(get_current_user)):
    out = []
    for cam in db.list_cameras():
        w = manager.get(cam["id"])
        masked_src = mask_source(cam["source"])
        info = w.info() if w else {
            "status": "detenida", "running": False, "fps": 0, "faces": [],
            "face_recognition": cam.get("face_recognition", 1),
            "priority": cam.get("priority", "media"),
            "location": cam.get("location", ""),
        }
        out.append({
            **cam,
            **info,
            "source": masked_src,
            "enabled": cam["enabled"],
            "location": cam.get("location", ""),
        })
    return out


@app.post("/api/cameras")
async def add_camera(c: CameraIn, user: dict = Depends(require_admin)):
    name = c.name.strip()
    if not name:
        raise HTTPException(400, "El nombre de la cámara es obligatorio")
    try:
        source = validate_camera_source(c.source)
    except ValueError as e:
        raise HTTPException(400, str(e)) from e

    priority = c.priority.lower().strip()
    if priority not in ALLOWED_PRIORITIES:
        priority = "media"
    rec = 1 if c.face_recognition is None else int(c.face_recognition)
    location = (c.location or "").strip()
    cid = db.add_camera(name, source, rec, priority, location)
    manager.start(cid)
    db.add_auditoria(user["rol_label"], user["user_name"], "Cámara agregada", f'Nueva cámara "{name}" ({location or "Sin ubicación"})')
    await _broadcast({"type": "new_audit"})
    return {"id": cid}


@app.put("/api/cameras/{cid}")
async def update_camera(cid: int, c: CameraIn, user: dict = Depends(require_admin)):
    cam = db.get_camera(cid)
    if not cam:
        raise HTTPException(404, "Cámara no encontrada")
    name = c.name.strip()
    if not name:
        raise HTTPException(400, "El nombre es obligatorio")
    resolved_source = preserve_masked_source(c.source, cam["source"])
    try:
        source = validate_camera_source(resolved_source)
    except ValueError as e:
        raise HTTPException(400, str(e)) from e

    priority = c.priority.lower().strip()
    if priority not in ALLOWED_PRIORITIES:
        priority = "media"
    rec = cam.get("face_recognition", 1) if c.face_recognition is None else int(c.face_recognition)
    location = (c.location or "").strip()
    db.update_camera(cid, name, source, rec, priority, location)
    w = manager.get(cid)
    if source != cam["source"]:
        manager.stop(cid)
        if cam["enabled"]:
            manager.start(cid)
    elif w:
        w.name = name
        w.face_recognition = bool(rec)
        w.priority = priority
        w.location = location
    db.add_auditoria(user["rol_label"], user["user_name"], "Cámara modificada", f'Cámara "{name}" actualizada')
    await _broadcast({"type": "new_audit"})
    return {"ok": True}


@app.post("/api/cameras/{cid}/toggle")
async def toggle_camera(cid: int, user: dict = Depends(require_admin)):
    cam = db.get_camera(cid)
    if not cam:
        raise HTTPException(404, "Cámara no encontrada")
    if cam["enabled"]:
        db.set_camera_enabled(cid, False)
        manager.stop(cid)
    else:
        db.set_camera_enabled(cid, True)
        manager.start(cid)
    estado_txt = "pausada" if cam["enabled"] else "activada"
    db.add_auditoria(user["rol_label"], user["user_name"], "Estado de cámara", f"Cámara {cam['name']} {estado_txt}")
    await _broadcast({"type": "new_audit"})
    return {"enabled": not cam["enabled"]}


@app.post("/api/cameras/{cid}/toggle_rec")
async def toggle_camera_recognition(cid: int, user: dict = Depends(require_admin)):
    cam = db.get_camera(cid)
    if not cam:
        raise HTTPException(404, "Cámara no encontrada")
    current_rec = cam.get("face_recognition", 1)
    new_val = 0 if current_rec else 1
    db.update_camera(cid, cam["name"], cam["source"], new_val, cam.get("priority", "media"), cam.get("location", ""))
    w = manager.get(cid)
    if w:
        w.face_recognition = bool(new_val)
    db.add_auditoria(
        user["rol_label"],
        user["user_name"],
        "Reconocimiento facial",
        f"Cámara {cam['name']}: {'activado' if new_val else 'desactivado'}",
    )
    await _broadcast({"type": "new_audit"})
    return {"face_recognition": bool(new_val)}


@app.delete("/api/cameras/{cid}")
async def delete_camera(cid: int, user: dict = Depends(require_admin)):
    cam = db.get_camera(cid)
    manager.stop(cid)
    db.delete_camera(cid)
    if cam:
        db.add_auditoria(user["rol_label"], user["user_name"], "Cámara eliminada", f"Se eliminó la cámara {cam['name']}")
        await _broadcast({"type": "new_audit"})
    return {"ok": True}


@app.get("/stream/{cid}")
async def stream(cid: int, request: Request, _user: dict = Depends(get_current_user)):
    w = manager.get(cid)
    if not w:
        raise HTTPException(404, "Cámara no activa")

    async def frame_generator():
        while w.running:
            if await request.is_disconnected():
                break
            jpg = await asyncio.to_thread(w.wait_jpeg, 2.0)
            if jpg:
                yield b"--frame\r\nContent-Type: image/jpeg\r\n\r\n" + jpg + b"\r\n"

    return StreamingResponse(frame_generator(), media_type="multipart/x-mixed-replace; boundary=frame")


# ---------- Personas / registro ----------
def _largest_face(frame):
    results = engine.analyze(frame)
    if not results:
        return None
    return max(results, key=lambda r: r[0][2] * r[0][3])


def _save_face(frame, f):
    x, y, w, h = f[:4].astype(int)
    H, W = frame.shape[:2]
    pad = int(0.3 * max(w, h))
    crop = frame[max(0, y - pad):min(H, y + h + pad), max(0, x - pad):min(W, x + w + pad)]
    if crop.size == 0:
        crop = frame
    name = f"{uuid.uuid4().hex}.jpg"
    cv2.imwrite(str(FACES_DIR / name), crop)
    return name


def _enroll_frames(pid, frames):
    added = 0
    for frame in frames:
        best = _largest_face(frame)
        if best is None:
            continue
        f, emb = best
        db.add_embedding(pid, emb, _save_face(frame, f))
        added += 1
    gallery.reload()
    return added


@app.get("/api/persons")
def persons(_user: dict = Depends(get_current_user)):
    return db.list_persons()


class WorkerIn(BaseModel):
    name: str
    ficha: str | None = ""
    cedula: str | None = ""
    gerencia: str | None = ""
    departamento: str | None = ""
    cargo: str | None = ""
    turno: str | None = "Turno A"
    turno_entrada: str | None = "Turno A"
    turno_salida: str | None = "Turno A"


def _check_worker(name, ficha, cedula, exclude_pid=None):
    if not (name or "").strip():
        raise HTTPException(400, "El nombre del trabajador es obligatorio")
    msg = db.worker_conflict((ficha or "").strip(), (cedula or "").strip(), exclude_pid)
    if msg:
        raise HTTPException(400, msg)


@app.post("/api/persons/capture")
async def enroll_from_camera(
    name: str = Form(...),
    camera_id: int = Form(...),
    samples: int = Form(5),
    ficha: str = Form(""),
    cedula: str = Form(""),
    gerencia: str = Form(""),
    departamento: str = Form(""),
    cargo: str = Form(""),
    turno: str = Form("Turno A"),
    turno_entrada: str = Form("Turno A"),
    turno_salida: str = Form("Turno A"),
    user: dict = Depends(require_staff),
):
    """Toma varias muestras de la cámara (pide girar levemente la cabeza)."""
    _check_worker(name, ficha, cedula)
    w = manager.get(camera_id)
    if not w:
        raise HTTPException(400, "La cámara no está activa")
    frames = []
    for _ in range(max(1, min(samples, 15))):
        fr = w.latest_frame()
        if fr is not None:
            frames.append(fr)
        await asyncio.sleep(0.4)

    def _process_capture():
        check_frames = frames[:1] + frames[-1:]
        if not any(_largest_face(fr) is not None for fr in check_frames):
            return None, 0
        pid_new = db.add_person(name.strip())
        added_cnt = _enroll_frames(pid_new, frames)
        if added_cnt == 0:
            db.delete_person(pid_new)
            return None, 0
        return pid_new, added_cnt

    pid, added = await asyncio.to_thread(_process_capture)
    if not pid:
        raise HTTPException(400, "No se detectó ningún rostro. Colóquese frente a la cámara.")

    t_val = turno or turno_entrada or "Turno A"
    db.set_worker(pid, {
        "ficha": ficha, "cedula": cedula, "gerencia": gerencia,
        "departamento": departamento, "cargo": cargo,
        "turno": t_val, "turno_entrada": t_val, "turno_salida": t_val,
    })
    db.add_auditoria(user["rol_label"], user["user_name"], "Registro de trabajador", f"Registrado desde cámara: {name.strip()} ({added} muestras)")
    await _broadcast({"type": "new_audit"})
    return {"id": pid, "samples": added}


@app.post("/api/persons/upload")
async def enroll_from_files(
    name: str = Form(...),
    files: list[UploadFile] = File(...),
    ficha: str = Form(""),
    cedula: str = Form(""),
    gerencia: str = Form(""),
    departamento: str = Form(""),
    cargo: str = Form(""),
    turno: str = Form("Turno A"),
    turno_entrada: str = Form("Turno A"),
    turno_salida: str = Form("Turno A"),
    user: dict = Depends(require_staff),
):
    _check_worker(name, ficha, cedula)
    if len(files) > MAX_UPLOAD_FILES:
        raise HTTPException(400, f"Máximo {MAX_UPLOAD_FILES} imágenes por registro")

    frames = []
    for up in files:
        raw = await _read_upload_limited(up)
        data = np.frombuffer(raw, np.uint8)
        img = cv2.imdecode(data, cv2.IMREAD_COLOR)
        if img is not None:
            frames.append(img)

    def _analyze_batch():
        return [r for r in (engine.analyze_photo(img) for img in frames) if r is not None]

    found = await asyncio.to_thread(_analyze_batch)
    if not found:
        raise HTTPException(400, "No se detectó ningún rostro en las imágenes. Use una foto nítida, de frente y bien iluminada.")

    pid = db.add_person(name.strip())
    for img, f, emb in found:
        db.add_embedding(pid, emb, _save_face(img, f))
    t_val = turno or turno_entrada or "Turno A"
    db.set_worker(pid, {
        "ficha": ficha, "cedula": cedula, "gerencia": gerencia,
        "departamento": departamento, "cargo": cargo,
        "turno": t_val, "turno_entrada": t_val, "turno_salida": t_val,
    })
    gallery.reload()
    db.add_auditoria(user["rol_label"], user["user_name"], "Registro de trabajador", f"Registrado con fotos subidas: {name.strip()} ({len(found)} muestras)")
    await _broadcast({"type": "new_audit"})
    return {"id": pid, "samples": len(found), "rejected": len(frames) - len(found)}


@app.post("/api/persons/from_snapshot")
async def enroll_from_snapshot(
    name: str = Form(...),
    snapshot: str = Form(""),
    event_id: Optional[int] = Form(None),
    ficha: str = Form(""),
    cedula: str = Form(""),
    gerencia: str = Form(""),
    departamento: str = Form(""),
    cargo: str = Form(""),
    turno: str = Form("Turno A"),
    photo: Optional[UploadFile] = File(None),
    user: dict = Depends(require_staff),
):
    """Registra formalmente a un trabajador usando una captura validada o una foto nítida subida."""
    _check_worker(name, ficha, cedula)

    img = None
    safe_snapshot_name = ""
    if photo and photo.filename:
        content = await _read_upload_limited(photo)
        if content:
            img = cv2.imdecode(np.frombuffer(content, np.uint8), cv2.IMREAD_COLOR)
            if img is None:
                raise HTTPException(400, "Error al decodificar la imagen personalizada subida")

    if snapshot:
        try:
            snap_path = safe_join_under(SNAPSHOTS_DIR, snapshot)
            safe_snapshot_name = snap_path.name
        except ValueError as e:
            raise HTTPException(400, str(e)) from e
        if img is None:
            if not snap_path.exists():
                raise HTTPException(404, "No se encontró el archivo de la captura seleccionada")
            img = cv2.imread(str(snap_path))
            if img is None:
                raise HTTPException(400, "Error al decodificar la imagen de la captura")
    elif img is None:
        raise HTTPException(400, "No se especificó la captura ni se adjuntó una foto de reemplazo")

    def _detect_face():
        analyzed = engine.analyze_photo(img)
        if analyzed is not None:
            return analyzed
        best = _largest_face(img)
        if best is None:
            return None
        return img, best[0], best[1]

    detected = await asyncio.to_thread(_detect_face)
    if detected is None:
        raise HTTPException(400, "No se detectó un rostro nítido en la imagen seleccionada. Cargue una foto frontal bien iluminada.")

    img_used, f, emb = detected
    clean_name = name.strip()
    pid = db.add_person(clean_name)
    face_name = _save_face(img_used, f)
    db.add_embedding(pid, emb, face_name)
    t_val = turno or "Turno A"
    db.set_worker(pid, {
        "ficha": ficha, "cedula": cedula, "gerencia": gerencia,
        "departamento": departamento, "cargo": cargo,
        "turno": t_val, "turno_entrada": t_val, "turno_salida": t_val,
    })
    gallery.reload()

    evt = db.link_events_to_person(pid, clean_name, event_id=event_id, snapshot=safe_snapshot_name)
    if evt:
        cam = db.get_camera(evt.get("camera_id", 0))
        cam_prio = cam.get("priority", "media") if cam else "media"
        db.record_attendance(pid, clean_name, evt.get("camera_name", "Cámara"), evt.get("ts"), camera_priority=cam_prio)

    db.add_auditoria(user["rol_label"], user["user_name"], "Registro de trabajador", f"Registrado desde captura/archivo: {clean_name}")
    await _broadcast({"type": "new_audit"})
    return {"id": pid, "name": clean_name}


@app.get("/api/persons/{pid}")
def get_person(pid: int, _user: dict = Depends(get_current_user)):
    p = db.get_person(pid)
    if not p:
        raise HTTPException(404, "Trabajador no encontrado")
    return p


@app.put("/api/persons/{pid}")
async def update_person(pid: int, data: WorkerIn, user: dict = Depends(require_admin)):
    if not db.get_person(pid):
        raise HTTPException(404, "Trabajador no encontrado")
    _check_worker(data.name, data.ficha, data.cedula, exclude_pid=pid)
    db.rename_person(pid, data.name.strip())
    db.set_worker(pid, data.model_dump())
    gallery.reload()
    db.add_auditoria(user["rol_label"], user["user_name"], "Modificación de trabajador", f"Actualizados datos de {data.name.strip()} (ID {pid})")
    await _broadcast({"type": "new_audit"})
    return {"ok": True}


@app.delete("/api/persons/{pid}")
async def delete_person(pid: int, user: dict = Depends(require_admin)):
    person = db.get_person(pid)
    if not person:
        raise HTTPException(404, "Trabajador no encontrado")
    for img in db.person_images(pid):
        try:
            safe_join_under(FACES_DIR, img).unlink(missing_ok=True)
        except ValueError:
            pass
    db.delete_person(pid)
    gallery.reload()
    db.add_auditoria(user["rol_label"], user["user_name"], "Eliminación de trabajador", f"Trabajador {person['name']} (ID {pid}) eliminado de nómina")
    await _broadcast({"type": "new_audit"})
    return {"ok": True}


# ---------- Eventos y Asistencia ----------
@app.get("/api/events")
def events(
    limit: int = 100,
    unknown_only: bool = False,
    reincident_only: bool = False,
    camera_id: int | None = None,
    _user: dict = Depends(get_current_user),
):
    return db.list_events(
        limit=max(1, min(limit, 500)),
        unknown_only=unknown_only,
        reincident_only=reincident_only,
        camera_id=camera_id,
    )


@app.get("/api/attendance")
def get_attendance(date: str | None = None, _user: dict = Depends(get_current_user)):
    """Devuelve la lista de asistencia y turnos calculados dinámicamente para la fecha dada."""
    return db.list_attendances(date)


@app.get("/api/stats")
def stats(_user: dict = Depends(get_current_user)):
    s = db.stats()
    s["cameras_online"] = sum(1 for w in manager.workers.values() if w.status == "en línea")
    return s


# ---------- Ajustes ----------
@app.get("/api/settings")
def get_settings(_user: dict = Depends(require_admin)):
    return get_settings_snapshot()


@app.post("/api/settings")
async def set_settings(payload: SettingsIn, user: dict = Depends(require_admin)):
    updates = payload.model_dump(exclude_none=True)
    try:
        snapshot = update_and_save_settings(updates)
    except OSError as e:
        raise HTTPException(500, f"Error guardando configuración: {e}") from e
    db.add_auditoria(user["rol_label"], user["user_name"], "Ajustes actualizados", "Parámetros de reconocimiento modificados")
    await _broadcast({"type": "new_audit"})
    return snapshot


# ---------- Gestión de Usuarios (Solo Administrador) ----------
class UsuarioIn(BaseModel):
    nombre: str
    apellido: str
    username: str
    rol: str
    telefono: str = ""
    correo: str = ""
    password: str
    password_confirm: str


class UsuarioUpdateIn(BaseModel):
    nombre: str
    apellido: str = ""
    username: str
    rol: str
    telefono: str = ""
    correo: str = ""
    password: str = ""
    password_confirm: str = ""


@app.get("/api/usuarios")
def list_usuarios(_user: dict = Depends(require_admin)):
    return db.list_usuarios()


@app.post("/api/usuarios")
async def create_usuario(payload: UsuarioIn, user: dict = Depends(require_admin)):
    nombre = payload.nombre.strip()
    apellido = payload.apellido.strip()
    username = payload.username.strip()
    if not nombre or not apellido:
        raise HTTPException(status_code=400, detail="Nombre y apellido son obligatorios")
    if not username or not re.fullmatch(r"[A-Za-z0-9._-]{3,32}", username):
        raise HTTPException(status_code=400, detail="El nombre de usuario debe tener entre 3 y 32 caracteres (letras, números, . _ -)")
    if db.get_usuario_by_username(username):
        raise HTTPException(status_code=400, detail=f"El usuario '{username}' ya existe")
    if payload.rol not in ROLE_DISPLAY:
        raise HTTPException(status_code=400, detail="Rol inválido (debe ser admin, analista u operador)")
    if payload.password != payload.password_confirm:
        raise HTTPException(status_code=400, detail="Las contraseñas no coinciden")

    valid, level, err_msg = evaluate_password(payload.password)
    if not valid:
        raise HTTPException(status_code=400, detail=err_msg)

    uid = db.add_usuario(nombre, apellido, username, payload.rol, payload.telefono, payload.correo, payload.password, level)
    rol_label = ROLE_DISPLAY[payload.rol]
    db.add_auditoria(
        user["rol_label"],
        user["user_name"],
        "Usuario registrado",
        f"Nuevo usuario {nombre} {apellido} (@{username}) con rol {rol_label} (seguridad: {level})",
    )
    await _broadcast({"type": "new_audit"})
    return {
        "id": uid, "nombre": nombre, "apellido": apellido, "username": username, "rol": payload.rol,
        "telefono": payload.telefono.strip(), "correo": payload.correo.strip(), "password_level": level,
    }


@app.delete("/api/usuarios/{uid}")
async def delete_usuario(uid: int, user: dict = Depends(require_admin)):
    target = db.get_usuario(uid)
    if not target:
        raise HTTPException(status_code=404, detail="Usuario no encontrado")
    if target["id"] == user["id"]:
        raise HTTPException(status_code=400, detail="No puede eliminar su propio usuario con la sesión activa")
    if target["rol"] == "admin" and db.count_admins() <= 1:
        raise HTTPException(status_code=400, detail="No se puede eliminar el último Administrador del sistema")

    db.delete_usuario(uid)
    db.add_auditoria(user["rol_label"], user["user_name"], "Usuario eliminado", f"Usuario @{target['username']} (ID {uid}) eliminado")
    await _broadcast({"type": "new_audit"})
    return {"ok": True}


@app.put("/api/usuarios/{uid}")
async def update_usuario(uid: int, payload: UsuarioUpdateIn, user: dict = Depends(require_admin)):
    existing = db.get_usuario(uid)
    if not existing:
        raise HTTPException(status_code=404, detail="Usuario no encontrado")

    nombre = payload.nombre.strip()
    apellido = payload.apellido.strip()
    username = payload.username.strip()
    if not nombre:
        raise HTTPException(status_code=400, detail="El nombre es obligatorio")
    if not username or not re.fullmatch(r"[A-Za-z0-9._-]{3,32}", username):
        raise HTTPException(status_code=400, detail="El nombre de usuario debe tener entre 3 y 32 caracteres (letras, números, . _ -)")

    other = db.get_usuario_by_username(username)
    if other and other["id"] != uid:
        raise HTTPException(status_code=400, detail=f"El usuario '{username}' ya está en uso")
    if payload.rol not in ROLE_DISPLAY:
        raise HTTPException(status_code=400, detail="Rol inválido (debe ser admin, analista u operador)")
    if existing["rol"] == "admin" and payload.rol != "admin" and db.count_admins() <= 1:
        raise HTTPException(status_code=400, detail="No se puede degradar al último Administrador del sistema")

    level = existing["password_level"]
    if payload.password or payload.password_confirm:
        if payload.password != payload.password_confirm:
            raise HTTPException(status_code=400, detail="Las contraseñas no coinciden")
        valid, level, err_msg = evaluate_password(payload.password)
        if not valid:
            raise HTTPException(status_code=400, detail=err_msg)

    db.update_usuario(uid, nombre, apellido, username, payload.rol, payload.telefono, payload.correo, payload.password, level)
    rol_label = ROLE_DISPLAY[payload.rol]
    db.add_auditoria(
        user["rol_label"],
        user["user_name"],
        "Usuario modificado",
        f"Usuario {nombre} {apellido} (@{username}) actualizado con rol {rol_label}",
    )
    await _broadcast({"type": "new_audit"})
    return db.get_usuario(uid)


# ---------- Peticiones y Autorizaciones ----------
class PeticionIn(BaseModel):
    tipo: str  # 'modificar_trabajador' | 'eliminar_trabajador' | 'revisar_desconocido'
    person_id: Optional[int] = 0
    person_name: str = "Desconocido"
    detalles: dict = Field(default_factory=dict)
    motivo: str = ""


ALLOWED_PETICION_TIPOS = {"modificar_trabajador", "eliminar_trabajador", "revisar_desconocido"}


@app.get("/api/peticiones")
def get_peticiones(estado: str | None = None, _user: dict = Depends(require_admin)):
    return db.list_peticiones(estado)


@app.post("/api/peticiones")
async def create_peticion(req: PeticionIn, user: dict = Depends(get_current_user)):
    if req.tipo not in ALLOWED_PETICION_TIPOS:
        raise HTTPException(status_code=400, detail="Tipo de petición no válido")
    solicitante = f"{user['rol_label']} ({user['user_name']})"
    pid = db.add_peticion(
        solicitante=solicitante,
        tipo=req.tipo,
        person_id=int(req.person_id or 0),
        person_name=(req.person_name or "Desconocido").strip(),
        detalles_json=json.dumps(req.detalles),
        motivo=(req.motivo or "").strip(),
    )
    peticion = db.get_peticion(pid)
    tipo_txt = {
        "modificar_trabajador": "Modificación de trabajador",
        "eliminar_trabajador": "Eliminación de trabajador",
        "revisar_desconocido": "Revisión de desconocido",
    }.get(req.tipo, req.tipo)
    db.add_auditoria(user["rol_label"], user["user_name"], "Solicitud enviada", f"{tipo_txt}: {req.person_name} — Motivo: {req.motivo}")
    await _broadcast({"type": "new_petition", "data": peticion})
    await _broadcast({"type": "new_audit"})
    return {"ok": True, "id": pid, "peticion": peticion}


@app.post("/api/peticiones/{pid}/responder")
async def responder_peticion(pid: int, req: PeticionRespuestaIn, user: dict = Depends(require_admin)):
    p = db.get_peticion(pid)
    if not p:
        raise HTTPException(status_code=404, detail="Petición no encontrada")
    if p["estado"] != "pendiente":
        raise HTTPException(status_code=400, detail="La petición ya fue procesada anteriormente")

    if req.estado == "aprobada":
        if p["tipo"] == "modificar_trabajador":
            try:
                detalles = json.loads(p["detalles_json"])
                new_name = (detalles.get("name") or p["person_name"]).strip()
                _check_worker(new_name, detalles.get("ficha", ""), detalles.get("cedula", ""), exclude_pid=p["person_id"])
                db.rename_person(p["person_id"], new_name)
                db.set_worker(p["person_id"], detalles)
                gallery.reload()
            except HTTPException:
                raise
            except Exception as e:
                raise HTTPException(status_code=500, detail=f"Error aplicando cambios: {e}") from e
        elif p["tipo"] == "eliminar_trabajador":
            try:
                for img in db.person_images(p["person_id"]):
                    try:
                        safe_join_under(FACES_DIR, img).unlink(missing_ok=True)
                    except ValueError:
                        pass
                db.delete_person(p["person_id"])
                gallery.reload()
            except Exception as e:
                raise HTTPException(status_code=500, detail=f"Error eliminando trabajador: {e}") from e

    db.responder_peticion(pid, req.estado, user["user_name"], req.respuesta_notas)
    updated = db.get_peticion(pid)
    db.add_auditoria(
        user["rol_label"],
        user["user_name"],
        f"Petición {req.estado}",
        f"Petición #{pid} ({p['tipo']}) para {p['person_name']} marcada como {req.estado}",
    )
    await _broadcast({"type": "petition_updated", "data": updated})
    await _broadcast({"type": "new_audit"})
    return {"ok": True, "peticion": updated}


# ---------- Auditoría ----------
@app.get("/api/auditoria")
def get_auditoria(
    date_from: str | None = None,
    date_to: str | None = None,
    rol: str | None = None,
    q: str | None = None,
    limit: int = 300,
    _user: dict = Depends(require_admin),
):
    return db.list_auditoria(date_from=date_from, date_to=date_to, rol=rol, q=q, limit=max(1, min(limit, 1000)))


@app.websocket("/ws")
async def ws_endpoint(ws: WebSocket):
    user = resolve_session_user(ws.cookies.get(SESSION_COOKIE), db)
    if not user:
        await ws.close(code=1008)
        return
    await ws.accept()
    clients.add(ws)
    try:
        while True:
            await ws.receive_text()
    except WebSocketDisconnect:
        clients.discard(ws)


# ---------- Archivos protegidos (snapshots y rostros requieren sesión) ----------
@app.get("/snapshots/{filename}")
def get_snapshot_file(filename: str, _user: dict = Depends(get_current_user)):
    try:
        path = safe_join_under(SNAPSHOTS_DIR, filename)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Captura no encontrada")
    return FileResponse(path)


@app.get("/faces/{filename}")
def get_face_file(filename: str, _user: dict = Depends(get_current_user)):
    try:
        path = safe_join_under(FACES_DIR, filename)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Imagen no encontrada")
    return FileResponse(path)


app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


@app.middleware("http")
async def security_and_cache_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "same-origin"
    if request.url.path == "/" or request.url.path.startswith("/static/"):
        response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
    return response


@app.get("/")
def index():
    return FileResponse(STATIC_DIR / "index.html", headers={"Cache-Control": "no-store"})
