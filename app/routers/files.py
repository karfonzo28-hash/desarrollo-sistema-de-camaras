"""Rutas de WebSocket autenticado, archivos biométricos protegidos y SPA raíz."""
import json

from fastapi import APIRouter, Depends, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse

from ..core.config import FACES_DIR, SNAPSHOTS_DIR, STATIC_DIR
from ..core.security import SESSION_COOKIE, resolve_session_user
from ..core.validation import safe_join_under
from ..deps import db, get_current_user, hub

router = APIRouter(tags=["files"])


@router.websocket("/ws")
async def ws_endpoint(ws: WebSocket):
    user = resolve_session_user(ws.cookies.get(SESSION_COOKIE), db)
    if not user:
        await ws.close(code=1008)
        return
    await ws.accept()
    changed = hub.add(ws, user.get("username", ""))
    try:
        await ws.send_text(json.dumps({"type": "online_users", "users": hub.online_usernames()}))
        if changed:
            await hub.broadcast({"type": "online_users", "users": hub.online_usernames()})
        while True:
            await ws.receive_text()
    except WebSocketDisconnect:
        pass
    finally:
        if hub.discard(ws):
            await hub.broadcast({"type": "online_users", "users": hub.online_usernames()})


@router.get("/snapshots/{filename}")
def get_snapshot_file(filename: str, _user: dict = Depends(get_current_user)):
    try:
        path = safe_join_under(SNAPSHOTS_DIR, filename)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Captura no encontrada")
    return FileResponse(path)


@router.get("/faces/{filename}")
def get_face_file(filename: str, _user: dict = Depends(get_current_user)):
    try:
        path = safe_join_under(FACES_DIR, filename)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Imagen no encontrada")
    return FileResponse(path)


@router.get("/")
def index():
    return FileResponse(STATIC_DIR / "index.html", headers={"Cache-Control": "no-store"})
