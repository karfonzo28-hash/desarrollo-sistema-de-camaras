"""Rutas de gestión de usuarios y roles del sistema (solo Administrador)."""
import re

from fastapi import APIRouter, Depends, HTTPException

from ..core.security import ROLE_DISPLAY
from ..core.validation import UsuarioIn, UsuarioUpdateIn, evaluate_password
from ..deps import db, record_audit, require_admin

router = APIRouter(prefix="/api/usuarios", tags=["users"])


@router.get("")
def list_usuarios(_user: dict = Depends(require_admin)):
    return db.list_usuarios()


@router.post("")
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
    await record_audit(
        user,
        "Usuario registrado",
        f"Nuevo usuario {nombre} {apellido} (@{username}) con rol {rol_label} (seguridad: {level})",
    )
    return {
        "id": uid, "nombre": nombre, "apellido": apellido, "username": username, "rol": payload.rol,
        "telefono": payload.telefono.strip(), "correo": payload.correo.strip(), "password_level": level,
    }


@router.put("/{uid}")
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
    await record_audit(
        user,
        "Usuario modificado",
        f"Usuario {nombre} {apellido} (@{username}) actualizado con rol {rol_label}",
    )
    return db.get_usuario(uid)


@router.delete("/{uid}")
async def delete_usuario(uid: int, user: dict = Depends(require_admin)):
    target = db.get_usuario(uid)
    if not target:
        raise HTTPException(status_code=404, detail="Usuario no encontrado")
    if target["id"] == user["id"]:
        raise HTTPException(status_code=400, detail="No puede eliminar su propio usuario con la sesión activa")
    if target["rol"] == "admin" and db.count_admins() <= 1:
        raise HTTPException(status_code=400, detail="No se puede eliminar el último Administrador del sistema")

    db.delete_usuario(uid)
    await record_audit(user, "Usuario eliminado", f"Usuario @{target['username']} (ID {uid}) eliminado")
    return {"ok": True}
