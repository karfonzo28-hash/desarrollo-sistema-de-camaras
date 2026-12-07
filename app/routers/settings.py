"""Rutas de ajustes del motor de reconocimiento facial (solo Administrador)."""
from fastapi import APIRouter, Depends, HTTPException

from ..core.config import get_settings_snapshot, update_and_save_settings
from ..core.validation import SettingsIn
from ..deps import record_audit, require_admin

router = APIRouter(prefix="/api/settings", tags=["settings"])


@router.get("")
def get_settings(_user: dict = Depends(require_admin)):
    return get_settings_snapshot()


@router.post("")
async def set_settings(payload: SettingsIn, user: dict = Depends(require_admin)):
    updates = payload.model_dump(exclude_none=True)
    try:
        snapshot = update_and_save_settings(updates)
    except OSError as e:
        raise HTTPException(500, f"Error guardando configuración: {e}") from e
    await record_audit(user, "Ajustes actualizados", "Parámetros de reconocimiento modificados")
    return snapshot
