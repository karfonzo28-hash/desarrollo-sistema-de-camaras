"""Rutas de gestión de usuarios y roles del sistema (solo Administrador)."""
import re

from fastapi import APIRouter, Depends, HTTPException

from ..core.security import ROLE_DISPLAY
from ..core.validation import RoleIn, RoleReorderIn, UsuarioIn, UsuarioUpdateIn, evaluate_password
from ..deps import db, get_current_user, hub, record_audit, require_admin

router = APIRouter(tags=["users"])


@router.get("/api/usuarios")
def list_usuarios(_user: dict = Depends(require_admin)):
    return db.list_usuarios()


@router.get("/api/usuarios/online")
def list_online_usuarios(_user: dict = Depends(require_admin)):
    return {"users": hub.online_usernames()}


@router.post("/api/usuarios")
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
    role_obj = db.get_role_by_slug(payload.rol)
    if not role_obj:
        raise HTTPException(status_code=400, detail="Rol inválido o no registrado")
    if payload.password != payload.password_confirm:
        raise HTTPException(status_code=400, detail="Las contraseñas no coinciden")

    valid, level, err_msg = evaluate_password(payload.password)
    if not valid:
        raise HTTPException(status_code=400, detail=err_msg)

    uid = db.add_usuario(nombre, apellido, username, role_obj["slug"], payload.telefono, payload.correo, payload.password, level)
    rol_label = role_obj["name"] or ROLE_DISPLAY.get(role_obj["slug"], role_obj["slug"])
    await record_audit(
        user,
        "Usuario registrado",
        f"Nuevo usuario {nombre} {apellido} (@{username}) con rol {rol_label} (seguridad: {level})",
    )
    return {
        "id": uid, "nombre": nombre, "apellido": apellido, "username": username, "rol": role_obj["slug"],
        "telefono": payload.telefono.strip(), "correo": payload.correo.strip(), "password_level": level,
    }


@router.put("/api/usuarios/{uid}")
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
    role_obj = db.get_role_by_slug(payload.rol)
    if not role_obj:
        raise HTTPException(status_code=400, detail="Rol inválido o no registrado")
    if existing["rol"] == "admin" and role_obj["slug"] != "admin" and db.count_admins() <= 1:
        raise HTTPException(status_code=400, detail="No se puede degradar al último Administrador del sistema")

    level = existing["password_level"]
    if payload.password or payload.password_confirm:
        if payload.password != payload.password_confirm:
            raise HTTPException(status_code=400, detail="Las contraseñas no coinciden")
        valid, level, err_msg = evaluate_password(payload.password)
        if not valid:
            raise HTTPException(status_code=400, detail=err_msg)

    db.update_usuario(uid, nombre, apellido, username, role_obj["slug"], payload.telefono, payload.correo, payload.password, level)
    rol_label = role_obj["name"] or ROLE_DISPLAY.get(role_obj["slug"], role_obj["slug"])
    await record_audit(
        user,
        "Usuario modificado",
        f"Usuario {nombre} {apellido} (@{username}) actualizado con rol {rol_label}",
    )
    return db.get_usuario(uid)


@router.delete("/api/usuarios/{uid}")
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


# ---------- Gestión de Roles y Privilegios ----------
@router.get("/api/roles")
def list_roles(_user: dict = Depends(get_current_user)):
    return db.list_roles()


@router.post("/api/roles")
async def create_role(payload: RoleIn, user: dict = Depends(require_admin)):
    name = payload.name.strip()
    if len(name) < 2:
        raise HTTPException(status_code=400, detail="El nombre del rol debe tener al menos 2 caracteres")
    created = db.create_role(name, payload.color, payload.permissions.model_dump())
    await hub.broadcast({"type": "roles_updated"})
    await record_audit(user, "Rol creado", f"Nuevo rol '{created['name']}' creado")
    return created


@router.put("/api/roles/reorder")
async def reorder_roles(payload: RoleReorderIn, _user: dict = Depends(require_admin)):
    db.reorder_roles(payload.ordered_ids)
    await hub.broadcast({"type": "roles_updated"})
    return {"ok": True, "roles": db.list_roles()}


@router.put("/api/roles/{role_id}")
async def update_role(role_id: int, payload: RoleIn, user: dict = Depends(require_admin)):
    name = payload.name.strip()
    if len(name) < 2:
        raise HTTPException(status_code=400, detail="El nombre del rol debe tener al menos 2 caracteres")
    updated = db.update_role(role_id, name, payload.color, payload.permissions.model_dump())
    if not updated:
        raise HTTPException(status_code=404, detail="Rol no encontrado")
    await hub.broadcast({"type": "roles_updated"})
    await record_audit(user, "Rol actualizado", f"Rol '{updated['name']}' actualizado")
    return updated


@router.delete("/api/roles/{role_id}")
async def delete_role(role_id: int, user: dict = Depends(require_admin)):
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
    await hub.broadcast({"type": "roles_updated"})
    await record_audit(user, "Rol eliminado", f"Rol '{existing['name']}' eliminado")
    return {"ok": True}
