"""Rutas de trabajadores y enrolamiento biométrico facial."""
import asyncio
import uuid
from typing import Optional

import cv2
import numpy as np
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile

from ..core.config import FACES_DIR, MAX_UPLOAD_FILES, SNAPSHOTS_DIR
from ..core.validation import WorkerIn, safe_join_under
from ..deps import (
    check_worker,
    db,
    engine,
    gallery,
    get_current_user,
    manager,
    read_upload_limited,
    record_audit,
    require_admin,
    require_staff,
)

router = APIRouter(prefix="/api/persons", tags=["persons"])


def _largest_face(frame):
    results = engine.analyze(frame)
    if not results:
        return None
    return max(results, key=lambda r: r[0][2] * r[0][3])


def _save_face(frame, f) -> str:
    x, y, w, h = f[:4].astype(int)
    H, W = frame.shape[:2]
    pad = int(0.3 * max(w, h))
    crop = frame[max(0, y - pad):min(H, y + h + pad), max(0, x - pad):min(W, x + w + pad)]
    if crop.size == 0:
        crop = frame
    name = f"{uuid.uuid4().hex}.jpg"
    cv2.imwrite(str(FACES_DIR / name), crop)
    return name


def _enroll_frames(pid: int, frames: list) -> int:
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


@router.get("")
def persons(_user: dict = Depends(get_current_user)):
    return db.list_persons()


@router.post("/capture")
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
    check_worker(name, ficha, cedula)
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
    await record_audit(user, "Registro de trabajador", f"Registrado desde cámara: {name.strip()} ({added} muestras)")
    return {"id": pid, "samples": added}


@router.post("/upload")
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
    check_worker(name, ficha, cedula)
    if len(files) > MAX_UPLOAD_FILES:
        raise HTTPException(400, f"Máximo {MAX_UPLOAD_FILES} imágenes por registro")

    frames = []
    for up in files:
        raw = await read_upload_limited(up)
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
    await record_audit(user, "Registro de trabajador", f"Registrado con fotos subidas: {name.strip()} ({len(found)} muestras)")
    return {"id": pid, "samples": len(found), "rejected": len(frames) - len(found)}


@router.post("/from_snapshot")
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
    check_worker(name, ficha, cedula)

    img = None
    safe_snapshot_name = ""
    if photo and photo.filename:
        content = await read_upload_limited(photo)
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

    await record_audit(user, "Registro de trabajador", f"Registrado desde captura/archivo: {clean_name}")
    return {"id": pid, "name": clean_name}


@router.get("/{pid}")
def get_person(pid: int, _user: dict = Depends(get_current_user)):
    p = db.get_person(pid)
    if not p:
        raise HTTPException(404, "Trabajador no encontrado")
    return p


@router.put("/{pid}")
async def update_person(pid: int, data: WorkerIn, user: dict = Depends(require_admin)):
    if not db.get_person(pid):
        raise HTTPException(404, "Trabajador no encontrado")
    check_worker(data.name, data.ficha, data.cedula, exclude_pid=pid)
    db.rename_person(pid, data.name.strip())
    db.set_worker(pid, data.model_dump())
    gallery.reload()
    await record_audit(user, "Modificación de trabajador", f"Actualizados datos de {data.name.strip()} (ID {pid})")
    return {"ok": True}


@router.delete("/{pid}")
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
    await record_audit(user, "Eliminación de trabajador", f"Trabajador {person['name']} (ID {pid}) eliminado de nómina")
    return {"ok": True}
