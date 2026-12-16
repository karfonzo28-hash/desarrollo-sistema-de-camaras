"""Rutas de autenticación y manejo de sesiones firmadas (HttpOnly)."""
from fastapi import APIRouter, Depends, HTTPException, Request, Response

from ..core.security import (
    ROLE_DISPLAY,
    SESSION_COOKIE,
    SESSION_TTL_SECONDS,
    create_session_token,
    resolve_session_user,
)
from ..core.validation import LoginIn
from ..deps import db, get_current_user, hub, login_limiter, record_audit

router = APIRouter(prefix="/api/auth", tags=["auth"])


@router.post("/login")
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
    role_obj = db.get_role_by_slug(rol_code)
    rol_label = role_obj["name"] if role_obj else ROLE_DISPLAY.get(rol_code, rol_code)
    full_name = f"{matched_user['nombre']} {matched_user['apellido']}".strip() or matched_user["username"]
    db.add_auditoria(rol_label, full_name, "Inicio de sesión", f"Autenticación exitosa (@{matched_user['username']}) como {rol_label}")
    await hub.broadcast({"type": "new_audit"})
    return {
        "ok": True,
        "id": matched_user["id"],
        "role": rol_code,
        "username": matched_user["username"],
        "user_name": full_name,
    }


@router.post("/logout")
async def auth_logout(request: Request, response: Response):
    user = resolve_session_user(request.cookies.get(SESSION_COOKIE), db)
    response.delete_cookie(key=SESSION_COOKIE, path="/")
    if user:
        await record_audit(user, "Cierre de sesión", f"Sesión cerrada (@{user['username']})")
    return {"ok": True}


@router.get("/me")
def auth_me(user: dict = Depends(get_current_user)):
    return {
        "ok": True,
        "id": user["id"],
        "role": user["rol"],
        "username": user["username"],
        "user_name": user["user_name"],
    }
