"""Rutas de eventos, asistencia laboral y estadísticas en vivo."""
from fastapi import APIRouter, Depends

from ..deps import db, get_current_user, manager

router = APIRouter(prefix="/api", tags=["events"])


@router.get("/events")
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


@router.get("/attendance")
def get_attendance(date: str | None = None, _user: dict = Depends(get_current_user)):
    return db.list_attendances(date)


@router.get("/stats")
def stats(_user: dict = Depends(get_current_user)):
    s = db.stats()
    s["cameras_online"] = sum(1 for w in manager.workers.values() if w.status == "en línea")
    return s
