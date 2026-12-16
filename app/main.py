"""API FastAPI + panel web del sistema de vigilancia con reconocimiento facial."""
import asyncio
import json
import time
import uuid
from contextlib import asynccontextmanager
from typing import Optional

import cv2
import numpy as np
from fastapi import FastAPI, File, Form, HTTPException, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from .cameras import CameraManager
from .config import DB_PATH, FACES_DIR, SETTINGS, SNAPSHOTS_DIR, STATIC_DIR
from .db import Database
from .discovery import discover_cameras
from .engine import FaceEngine, Gallery, UnknownTracker

db = Database(DB_PATH)
engine = FaceEngine()
gallery = Gallery(db)
unknown_tracker = UnknownTracker()

# ---------- WebSocket: difusión de eventos en tiempo real ----------
clients: set[WebSocket] = set()
client_users: dict[WebSocket, str] = {}
loop_ref: dict = {}


def online_usernames() -> list[str]:
    """Return sorted unique usernames with an active WebSocket connection."""
    return sorted({u for u in client_users.values() if u})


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


# ---------- Cámaras ----------
class CameraIn(BaseModel):
    name: str
    source: str
    face_recognition: Optional[bool] = None
    priority: str = "media"
    location: str = ""


@app.get("/api/cameras/discover")
def discover_network_cameras(subnet_scan: bool = True):
    return discover_cameras(include_subnet_scan=subnet_scan)


@app.get("/api/cameras")
def cameras():
    out = []
    for cam in db.list_cameras():
        w = manager.get(cam["id"])
        info = w.info() if w else {
            "status": "detenida", "running": False, "fps": 0, "faces": [],
            "face_recognition": cam.get("face_recognition", 1),
            "priority": cam.get("priority", "media"),
            "location": cam.get("location", "")
        }
        out.append({**cam, **info, "enabled": cam["enabled"], "location": cam.get("location", "")})
    return out


@app.post("/api/cameras")
def add_camera(c: CameraIn):
    priority = c.priority.lower().strip()
    if priority not in ("recepcion", "baja", "media", "alta", "critica"):
        priority = "media"
    rec = 1 if c.face_recognition is None else int(c.face_recognition)
    location = (c.location or "").strip()
    cid = db.add_camera(c.name.strip(), c.source.strip(), rec, priority, location)
    manager.start(cid)
    return {"id": cid}


@app.put("/api/cameras/{cid}")
def update_camera(cid: int, c: CameraIn):
    cam = db.get_camera(cid)
    if not cam:
        raise HTTPException(404)
    name, source = c.name.strip(), c.source.strip()
    if not name or not source:
        raise HTTPException(400, "Nombre y dirección son obligatorios")
    priority = c.priority.lower().strip()
    if priority not in ("recepcion", "baja", "media", "alta", "critica"):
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
    return {"ok": True}


@app.post("/api/cameras/{cid}/toggle")
def toggle_camera(cid: int):
    cam = db.get_camera(cid)
    if not cam:
        raise HTTPException(404)
    if cam["enabled"]:
        db.set_camera_enabled(cid, False)
        manager.stop(cid)
    else:
        db.set_camera_enabled(cid, True)
        manager.start(cid)
    return {"enabled": not cam["enabled"]}


@app.post("/api/cameras/{cid}/toggle_rec")
def toggle_camera_recognition(cid: int):
    cam = db.get_camera(cid)
    if not cam:
        raise HTTPException(404)
    current_rec = cam.get("face_recognition", 1)
    new_val = 0 if current_rec else 1
    db.update_camera(cid, cam["name"], cam["source"], new_val, cam.get("priority", "media"), cam.get("location", ""))
    w = manager.get(cid)
    if w:
        w.face_recognition = bool(new_val)
    return {"face_recognition": bool(new_val)}


@app.delete("/api/cameras/{cid}")
def delete_camera(cid: int):
    manager.stop(cid)
    db.delete_camera(cid)
    return {"ok": True}


@app.get("/stream/{cid}")
def stream(cid: int):
    w = manager.get(cid)
    if not w:
        raise HTTPException(404, "Cámara no activa")
    return StreamingResponse(w.mjpeg(), media_type="multipart/x-mixed-replace; boundary=frame")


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
def persons():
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
def enroll_from_camera(name: str = Form(...), camera_id: int = Form(...), samples: int = Form(5),
                       ficha: str = Form(""), cedula: str = Form(""), gerencia: str = Form(""),
                       departamento: str = Form(""), cargo: str = Form(""),
                       turno: str = Form("Turno A"),
                       turno_entrada: str = Form("Turno A"), turno_salida: str = Form("Turno A")):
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
        time.sleep(0.4)
    if not any(_largest_face(fr) is not None for fr in frames[:1] + frames[-1:]):
        raise HTTPException(400, "No se detectó ningún rostro. Colóquese frente a la cámara.")
    pid = db.add_person(name.strip())
    added = _enroll_frames(pid, frames)
    if added == 0:
        db.delete_person(pid)
        raise HTTPException(400, "No se detectó ningún rostro.")
    t_val = turno or turno_entrada or "Turno A"
    db.set_worker(pid, {"ficha": ficha, "cedula": cedula, "gerencia": gerencia,
                        "departamento": departamento, "cargo": cargo,
                        "turno": t_val, "turno_entrada": t_val, "turno_salida": t_val})
    return {"id": pid, "samples": added}


@app.post("/api/persons/upload")
async def enroll_from_files(name: str = Form(...), files: list[UploadFile] = File(...),
                            ficha: str = Form(""), cedula: str = Form(""), gerencia: str = Form(""),
                            departamento: str = Form(""), cargo: str = Form(""),
                            turno: str = Form("Turno A"),
                            turno_entrada: str = Form("Turno A"), turno_salida: str = Form("Turno A")):
    _check_worker(name, ficha, cedula)
    frames = []
    for up in files:
        data = np.frombuffer(await up.read(), np.uint8)
        img = cv2.imdecode(data, cv2.IMREAD_COLOR)
        if img is not None:
            frames.append(img)
    found = [r for r in (engine.analyze_photo(img) for img in frames) if r is not None]
    if not found:
        raise HTTPException(400, "No se detectó ningún rostro en las imágenes. "
                                 "Use una foto nítida, de frente y bien iluminada.")
    pid = db.add_person(name.strip())
    for img, f, emb in found:
        db.add_embedding(pid, emb, _save_face(img, f))
    t_val = turno or turno_entrada or "Turno A"
    db.set_worker(pid, {"ficha": ficha, "cedula": cedula, "gerencia": gerencia,
                        "departamento": departamento, "cargo": cargo,
                        "turno": t_val, "turno_entrada": t_val, "turno_salida": t_val})
    gallery.reload()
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
    photo: Optional[UploadFile] = File(None)
):
    """Registra formalmente a un trabajador usando la captura facial guardada o una foto nítida subida manualmente."""
    _check_worker(name, ficha, cedula)

    img = None
    if photo and photo.filename:
        content = await photo.read()
        if content:
            img = cv2.imdecode(np.frombuffer(content, np.uint8), cv2.IMREAD_COLOR)
            if img is None:
                raise HTTPException(400, "Error al decodificar la imagen personalizada subida")

    if img is None:
        if not snapshot:
            raise HTTPException(400, "No se especificó la captura ni se adjuntó una foto de reemplazo")
        snap_path = SNAPSHOTS_DIR / snapshot
        if not snap_path.exists():
            raise HTTPException(404, "No se encontró el archivo de la captura seleccionada")
        img = cv2.imread(str(snap_path))
        if img is None:
            raise HTTPException(400, "Error al decodificar la imagen de la captura")

    # Intentar obtener el rostro usando analyze_photo o _largest_face
    analyzed = engine.analyze_photo(img)
    if analyzed is not None:
        img_used, f, emb = analyzed
    else:
        best = _largest_face(img)
        if best is None:
            raise HTTPException(400, "No se detectó un rostro nítido en la imagen seleccionada. Por favor cargue una foto frontal bien iluminada.")
        f, emb = best
        img_used = img

    pid = db.add_person(name.strip())
    face_name = _save_face(img_used, f)
    db.add_embedding(pid, emb, face_name)
    t_val = turno or "Turno A"
    db.set_worker(pid, {
        "ficha": ficha, "cedula": cedula, "gerencia": gerencia,
        "departamento": departamento, "cargo": cargo,
        "turno": t_val, "turno_entrada": t_val, "turno_salida": t_val
    })
    gallery.reload()

    # Actualizar eventos previos de este desconocido y registrar su asistencia si aplica
    if event_id:
        db._exec("UPDATE events SET person_id = ?, name = ?, is_unknown = 0 WHERE id = ? OR (snapshot = ? AND snapshot != '')",
                 (pid, name.strip(), event_id, snapshot))
        evt_rows = db._all("SELECT * FROM events WHERE id=?", (event_id,))
        if evt_rows:
            evt = evt_rows[0]
            cam = db.get_camera(evt.get("camera_id", 0))
            cam_prio = cam.get("priority", "media") if cam else "media"
            db.record_attendance(pid, name.strip(), evt.get("camera_name", "Cámara"), evt.get("ts"), camera_priority=cam_prio)
    elif snapshot:
        db._exec("UPDATE events SET person_id = ?, name = ?, is_unknown = 0 WHERE snapshot = ?",
                 (pid, name.strip(), snapshot))

    return {"id": pid, "name": name.strip()}


@app.get("/api/persons/{pid}")
def get_person(pid: int):
    p = db.get_person(pid)
    if not p:
        raise HTTPException(404, "Trabajador no encontrado")
    return p


@app.put("/api/persons/{pid}")
def update_person(pid: int, data: WorkerIn):
    if not db.get_person(pid):
        raise HTTPException(404, "Trabajador no encontrado")
    _check_worker(data.name, data.ficha, data.cedula, exclude_pid=pid)
    db.rename_person(pid, data.name.strip())
    db.set_worker(pid, data.model_dump())
    gallery.reload()  # el nombre mostrado en el video se actualiza al instante
    return {"ok": True}


@app.delete("/api/persons/{pid}")
def delete_person(pid: int):
    for img in db.person_images(pid):
        (FACES_DIR / img).unlink(missing_ok=True)
    db.delete_person(pid)
    gallery.reload()
    return {"ok": True}


# ---------- Eventos y Asistencia ----------
@app.get("/api/events")
def events(limit: int = 100, unknown_only: bool = False, reincident_only: bool = False, camera_id: int | None = None):
    return db.list_events(limit=min(limit, 500), unknown_only=unknown_only, reincident_only=reincident_only, camera_id=camera_id)


@app.get("/api/attendance")
def get_attendance(date: str | None = None):
    """Devuelve la lista de asistencia y turnos calculados dinámicamente para la fecha dada."""
    return db.list_attendances(date)


@app.get("/api/stats")
def stats():
    s = db.stats()
    s["cameras_online"] = sum(1 for w in manager.workers.values() if w.status == "en línea")
    return s


# ---------- Ajustes ----------
@app.get("/api/settings")
def get_settings():
    return SETTINGS


@app.post("/api/settings")
def set_settings(new: dict):
    for k, v in new.items():
        if k in SETTINGS:
            SETTINGS[k] = type(SETTINGS[k])(v)
    if "known_cooldown_min" in new:
        val = int(new["known_cooldown_min"])
        SETTINGS["known_cooldown_min"] = max(1, val)
        SETTINGS["known_cooldown"] = SETTINGS["known_cooldown_min"] * 60
    elif "known_cooldown" in new:
        val = int(new["known_cooldown"])
        SETTINGS["known_cooldown"] = val
        SETTINGS["known_cooldown_min"] = max(1, val // 60)
    if "unknown_cooldown_min" in new:
        SETTINGS["unknown_cooldown_min"] = max(1, int(new["unknown_cooldown_min"]))

    try:
        from .config import SETTINGS_FILE
        import json
        with open(SETTINGS_FILE, "w", encoding="utf-8") as f:
            json.dump(SETTINGS, f, indent=2)
    except Exception as e:
        print(f"Error guardando settings.json: {e}")

    return SETTINGS


# ---------- Autenticación y Roles ----------
ROLE_DISPLAY = {
    "admin": "Administrador",
    "analista": "Analista",
    "operador": "Operador",
}


class LoginIn(BaseModel):
    username: str
    password: str


@app.post("/api/auth/login")
async def auth_login(payload: LoginIn):
    username = payload.username.strip()
    if not username:
        raise HTTPException(status_code=400, detail="Ingrese su nombre de usuario")
    matched_user = db.verify_usuario_login(username, payload.password)
    if not matched_user:
        raise HTTPException(status_code=401, detail="Nombre de usuario o contraseña incorrectos")
    rol_code = matched_user["rol"]
    role_obj = db.get_role_by_slug(rol_code)
    rol_label = role_obj["name"] if role_obj else ROLE_DISPLAY.get(rol_code, rol_code)
    full_name = f"{matched_user['nombre']} {matched_user['apellido']}".strip()
    db.add_auditoria(rol_label, matched_user["username"], "Inicio de sesión", f"Autenticación exitosa ({full_name}) como {rol_label}")
    await _broadcast({"type": "new_audit"})
    return {"ok": True, "role": rol_code, "username": matched_user["username"], "user_name": full_name}


class UsuarioIn(BaseModel):
    nombre: str
    apellido: str
    username: str
    rol: str
    telefono: str = ""
    correo: str = ""
    password: str
    password_confirm: str


def _evaluate_password(password: str) -> tuple[bool, str, str]:
    import re
    if not re.fullmatch(r"[A-Za-z0-9]+", password):
        return False, "baja", "La contraseña debe ser alfanumérica (solo letras y números, sin espacios ni símbolos)"
    if len(password) < 4:
        return False, "baja", "La contraseña debe tener al menos 4 caracteres"
    has_letter = bool(re.search(r"[A-Za-z]", password))
    has_digit = bool(re.search(r"[0-9]", password))
    if len(password) >= 8 and has_letter and has_digit:
        return True, "segura", ""
    if len(password) >= 6 and has_letter and has_digit:
        return True, "media", ""
    return True, "baja", ""


@app.get("/api/usuarios")
def list_usuarios():
    return db.list_usuarios()


@app.post("/api/usuarios")
async def create_usuario(payload: UsuarioIn):
    import re
    nombre = payload.nombre.strip()
    apellido = payload.apellido.strip()
    username = payload.username.strip()
    if not nombre or not apellido:
        raise HTTPException(status_code=400, detail="Nombre y apellido son obligatorios")
    if not username or not re.fullmatch(r"[A-Za-z0-9._-]{3,32}", username):
        raise HTTPException(status_code=400, detail="El nombre de usuario debe tener entre 3 y 32 caracteres (letras, números, . _ -)")
    if db.get_usuario_by_username(username):
        raise HTTPException(status_code=400, detail=f"El usuario '{username}' ya existe")
    role_obj = db.get_role_by_slug(payload.rol)
    if not role_obj:
        raise HTTPException(status_code=400, detail="Rol inválido o no registrado")
    if payload.password != payload.password_confirm:
        raise HTTPException(status_code=400, detail="Las contraseñas no coinciden")

    valid, level, err_msg = _evaluate_password(payload.password)
    if not valid:
        raise HTTPException(status_code=400, detail=err_msg)

    uid = db.add_usuario(nombre, apellido, username, role_obj["slug"], payload.telefono, payload.correo, payload.password, level)
    rol_label = role_obj["name"]
    db.add_auditoria("Administrador", "Administrador", "Usuario registrado",
                     f"Nuevo usuario {nombre} {apellido} (@{username}) con rol {rol_label} (seguridad: {level})")
    await _broadcast({"type": "new_audit"})
    return {"id": uid, "nombre": nombre, "apellido": apellido, "username": username, "rol": payload.rol,
            "telefono": payload.telefono.strip(), "correo": payload.correo.strip(), "password_level": level}


@app.delete("/api/usuarios/{uid}")
async def delete_usuario(uid: int):
    db.delete_usuario(uid)
    db.add_auditoria("Administrador", "Administrador", "Usuario eliminado", f"Usuario ID {uid} eliminado")
    await _broadcast({"type": "new_audit"})
    return {"ok": True}


class UsuarioUpdateIn(BaseModel):
    nombre: str
    apellido: str = ""
    username: str
    rol: str
    telefono: str = ""
    correo: str = ""
    password: str = ""
    password_confirm: str = ""


@app.put("/api/usuarios/{uid}")
async def update_usuario(uid: int, payload: UsuarioUpdateIn):
    import re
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
    role_obj = db.get_role_by_slug(payload.rol)
    if not role_obj:
        raise HTTPException(status_code=400, detail="Rol inválido o no registrado")

    level = existing["password_level"]
    if payload.password or payload.password_confirm:
        if payload.password != payload.password_confirm:
            raise HTTPException(status_code=400, detail="Las contraseñas no coinciden")
        valid, level, err_msg = _evaluate_password(payload.password)
        if not valid:
            raise HTTPException(status_code=400, detail=err_msg)

    db.update_usuario(uid, nombre, apellido, username, role_obj["slug"], payload.telefono, payload.correo, payload.password, level)
    rol_label = role_obj["name"]
    db.add_auditoria("Administrador", "Administrador", "Usuario modificado",
                     f"Usuario {nombre} {apellido} (@{username}) actualizado con rol {rol_label}")
    await _broadcast({"type": "new_audit"})
    return db.get_usuario(uid)


@app.get("/api/usuarios/online")
def list_online_usuarios():
    return {"users": online_usernames()}


# ---------- Gestión de Roles y Privilegios ----------
class RolePermissionsIn(BaseModel):
    allowedViews: list[str] = ["monitor"]
    canEnroll: bool = False
    canDirectEdit: bool = False
    canDirectDelete: bool = False
    canPetitions: bool = False
    canManageCameras: bool = False


class RoleIn(BaseModel):
    name: str
    color: str = "#38bdf8"
    permissions: RolePermissionsIn


class RoleReorderIn(BaseModel):
    ordered_ids: list[int]


@app.get("/api/roles")
def list_roles():
    return db.list_roles()


@app.post("/api/roles")
async def create_role(payload: RoleIn):
    name = payload.name.strip()
    if len(name) < 2:
        raise HTTPException(status_code=400, detail="El nombre del rol debe tener al menos 2 caracteres")
    created = db.create_role(name, payload.color, payload.permissions.model_dump())
    db.add_auditoria("Administrador", "Administrador", "Rol creado", f"Nuevo rol '{created['name']}' creado")
    await _broadcast({"type": "roles_updated"})
    await _broadcast({"type": "new_audit"})
    return created


@app.put("/api/roles/reorder")
async def reorder_roles(payload: RoleReorderIn):
    db.reorder_roles(payload.ordered_ids)
    await _broadcast({"type": "roles_updated"})
    return {"ok": True, "roles": db.list_roles()}


@app.put("/api/roles/{role_id}")
async def update_role(role_id: int, payload: RoleIn):
    name = payload.name.strip()
    if len(name) < 2:
        raise HTTPException(status_code=400, detail="El nombre del rol debe tener al menos 2 caracteres")
    updated = db.update_role(role_id, name, payload.color, payload.permissions.model_dump())
    if not updated:
        raise HTTPException(status_code=404, detail="Rol no encontrado")
    db.add_auditoria("Administrador", "Administrador", "Rol actualizado", f"Rol '{updated['name']}' actualizado")
    await _broadcast({"type": "roles_updated"})
    await _broadcast({"type": "new_audit"})
    return updated


@app.delete("/api/roles/{role_id}")
async def delete_role(role_id: int):
    existing = db.get_role(role_id)
    if not existing:
        raise HTTPException(status_code=404, detail="Rol no encontrado")
    if existing["is_system"]:
        raise HTTPException(status_code=400, detail="No se puede eliminar un rol base del sistema")
    if existing["member_count"] > 0:
        raise HTTPException(
            status_code=400,
            detail=f"No se puede eliminar: hay {existing['member_count']} usuario(s) asignado(s) a este rol",
        )
    db.delete_role(role_id)
    db.add_auditoria("Administrador", "Administrador", "Rol eliminado", f"Rol '{existing['name']}' eliminado")
    await _broadcast({"type": "roles_updated"})
    await _broadcast({"type": "new_audit"})
    return {"ok": True}


# ---------- Peticiones y Autorizaciones ----------
class PeticionIn(BaseModel):
    solicitante: str = "Analista"
    solicitante_usuario: str = ""
    tipo: str  # 'modificar_trabajador' | 'eliminar_trabajador' | 'revisar_desconocido'
    person_id: Optional[int] = 0
    person_name: str = "Desconocido"
    detalles: dict = {}
    motivo: str = ""


class PeticionRespuestaIn(BaseModel):
    estado: str  # 'aprobada' | 'rechazada'
    respondido_por: str = "Administrador"
    respuesta_notas: str = ""


@app.get("/api/peticiones")
def get_peticiones(estado: str | None = None):
    return db.list_peticiones(estado)


@app.post("/api/peticiones")
async def create_peticion(req: PeticionIn):
    pid = db.add_peticion(
        solicitante=req.solicitante,
        tipo=req.tipo,
        person_id=req.person_id,
        person_name=req.person_name,
        detalles_json=json.dumps(req.detalles),
        motivo=req.motivo,
        solicitante_usuario=req.solicitante_usuario,
    )
    peticion = db.get_peticion(pid)
    tipo_txt = {
        "modificar_trabajador": "Modificación de trabajador",
        "eliminar_trabajador": "Eliminación de trabajador",
        "revisar_desconocido": "Revisión de desconocido",
    }.get(req.tipo, req.tipo)
    db.add_auditoria(req.solicitante, req.solicitante_usuario or req.solicitante, "Solicitud enviada", f"{tipo_txt}: {req.person_name} — Motivo: {req.motivo}")
    await _broadcast({"type": "new_petition", "data": peticion})
    await _broadcast({"type": "new_audit"})
    return {"ok": True, "id": pid, "peticion": peticion}


@app.post("/api/peticiones/{pid}/responder")
async def responder_peticion(pid: int, req: PeticionRespuestaIn):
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
                raise HTTPException(status_code=500, detail=f"Error aplicando cambios: {e}")
        elif p["tipo"] == "eliminar_trabajador":
            try:
                for img in db.person_images(p["person_id"]):
                    (FACES_DIR / img).unlink(missing_ok=True)
                db.delete_person(p["person_id"])
                gallery.reload()
            except Exception as e:
                raise HTTPException(status_code=500, detail=f"Error eliminando trabajador: {e}")

    db.responder_peticion(pid, req.estado, req.respondido_por, req.respuesta_notas)
    updated = db.get_peticion(pid)
    db.add_auditoria(
        "Administrador",
        req.respondido_por,
        f"Petición {req.estado}",
        f"Petición #{pid} ({p['tipo']}) para {p['person_name']} marcada como {req.estado}"
    )
    await _broadcast({"type": "petition_updated", "data": updated})
    await _broadcast({"type": "new_audit"})
    return {"ok": True, "peticion": updated}


# ---------- Auditoría ----------
class AuditoriaIn(BaseModel):
    rol: str = "Administrador"
    usuario: str = "Administrador"
    accion: str
    detalles: str = ""


@app.get("/api/auditoria")
def get_auditoria(
    date_from: str | None = None,
    date_to: str | None = None,
    rol: str | None = None,
    q: str | None = None,
    limit: int = 300,
):
    return db.list_auditoria(date_from=date_from, date_to=date_to, rol=rol, q=q, limit=min(limit, 1000))


@app.post("/api/auditoria")
async def create_auditoria(req: AuditoriaIn):
    aid = db.add_auditoria(req.rol, req.usuario, req.accion, req.detalles)
    await _broadcast({"type": "new_audit"})
    return {"ok": True, "id": aid}


@app.websocket("/ws")
async def ws_endpoint(ws: WebSocket):
    await ws.accept()
    clients.add(ws)
    try:
        await ws.send_text(json.dumps({"type": "online_users", "users": online_usernames()}))
        while True:
            raw = await ws.receive_text()
            try:
                msg = json.loads(raw)
            except Exception:
                continue
            if isinstance(msg, dict) and msg.get("type") == "presence":
                uname = str(msg.get("username") or "").strip()
                prev = client_users.get(ws, "")
                if uname:
                    client_users[ws] = uname
                else:
                    client_users.pop(ws, None)
                if uname != prev:
                    await _broadcast({"type": "online_users", "users": online_usernames()})
    except WebSocketDisconnect:
        pass
    finally:
        clients.discard(ws)
        if client_users.pop(ws, None):
            await _broadcast({"type": "online_users", "users": online_usernames()})


# ---------- Archivos ----------
app.mount("/snapshots", StaticFiles(directory=SNAPSHOTS_DIR), name="snapshots")
app.mount("/faces", StaticFiles(directory=FACES_DIR), name="faces")
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


@app.middleware("http")
async def no_cache_static(request, call_next):
    response = await call_next(request)
    if request.url.path == "/" or request.url.path.startswith("/static/"):
        response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
    return response


@app.get("/")
def index():
    return FileResponse(STATIC_DIR / "index.html", headers={"Cache-Control": "no-store"})
