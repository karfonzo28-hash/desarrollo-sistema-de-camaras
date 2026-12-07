"""Rutas de consulta del historial de auditoría (solo Administrador)."""
from fastapi import APIRouter, Depends

from ..deps import db, require_admin

router = APIRouter(prefix="/api/auditoria", tags=["audit"])


@router.get("")
def get_auditoria(
    date_from: str | None = None,
    date_to: str | None = None,
    rol: str | None = None,
    q: str | None = None,
    limit: int = 300,
    _user: dict = Depends(require_admin),
):
    return db.list_auditoria(
        date_from=date_from,
        date_to=date_to,
        rol=rol,
        q=q,
        limit=max(1, min(limit, 1000)),
    )
