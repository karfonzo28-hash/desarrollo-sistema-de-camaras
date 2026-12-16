"""Rutas de gestión de cámaras IP, descubrimiento de red y streaming MJPEG."""
import asyncio

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse

from ..core.validation import (
    ALLOWED_PRIORITIES,
    CameraIn,
    mask_source,
    preserve_masked_source,
    validate_camera_source,
)
from ..deps import db, get_current_user, manager, record_audit, require_admin
from ..vision.discovery import discover_cameras

router = APIRouter(tags=["cameras"])


@router.get("/api/cameras/discover")
async def discover_network_cameras(subnet_scan: bool = True, _user: dict = Depends(require_admin)):
    return await asyncio.to_thread(discover_cameras, subnet_scan)


@router.get("/api/cameras")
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


@router.post("/api/cameras")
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
    await record_audit(user, "Cámara agregada", f'Nueva cámara "{name}" ({location or "Sin ubicación"})')
    return {"id": cid}


@router.put("/api/cameras/{cid}")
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
    await record_audit(user, "Cámara modificada", f'Cámara "{name}" actualizada')
    return {"ok": True}


@router.post("/api/cameras/{cid}/toggle")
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
    await record_audit(user, "Estado de cámara", f"Cámara {cam['name']} {estado_txt}")
    return {"enabled": not cam["enabled"]}


@router.post("/api/cameras/{cid}/toggle_rec")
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
    await record_audit(user, "Reconocimiento facial", f"Cámara {cam['name']}: {'activado' if new_val else 'desactivado'}")
    return {"face_recognition": bool(new_val)}


@router.delete("/api/cameras/{cid}")
async def delete_camera(cid: int, user: dict = Depends(require_admin)):
    cam = db.get_camera(cid)
    manager.stop(cid)
    db.delete_camera(cid)
    if cam:
        await record_audit(user, "Cámara eliminada", f"Se eliminó la cámara {cam['name']}")
    return {"ok": True}


@router.get("/stream/{cid}")
async def stream(cid: int, request: Request, _user: dict = Depends(get_current_user)):
    w = manager.get(cid)
    if not w:
        raise HTTPException(404, "Cámara no activa")

    async def frame_generator():
        w.add_viewer()
        try:
            while w.running:
                if await request.is_disconnected():
                    break
                jpg = await asyncio.to_thread(w.wait_jpeg, 2.0)
                if jpg:
                    yield b"--frame\r\nContent-Type: image/jpeg\r\n\r\n" + jpg + b"\r\n"
        finally:
            w.remove_viewer()

    return StreamingResponse(frame_generator(), media_type="multipart/x-mixed-replace; boundary=frame")
