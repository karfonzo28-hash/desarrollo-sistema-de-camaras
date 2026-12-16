"""Sesiones firmadas (HMAC-SHA256), control de acceso por rol (RBAC) y rate limiting de login."""
import base64
import hashlib
import hmac
import json
import os
import secrets
import threading
import time
from collections import defaultdict

from .config import SESSION_SECRET_FILE

SESSION_COOKIE = "sentinel_session"
SESSION_TTL_SECONDS = 12 * 3600  # 12 horas (cubre turno extendido)

ROLE_DISPLAY = {
    "admin": "Administrador",
    "analista": "Analista",
    "operador": "Operador",
}

_secret_lock = threading.Lock()
_cached_secret: str | None = None


def get_session_secret() -> str:
    """Obtiene o genera de forma persistente el secreto HMAC para firmar cookies de sesión."""
    global _cached_secret
    env_secret = os.environ.get("SENTINEL_SESSION_SECRET", "").strip()
    if env_secret:
        return env_secret
    with _secret_lock:
        if _cached_secret:
            return _cached_secret
        if SESSION_SECRET_FILE.exists():
            stored = SESSION_SECRET_FILE.read_text(encoding="utf-8").strip()
            if len(stored) >= 32:
                _cached_secret = stored
                return _cached_secret
        generated = secrets.token_hex(32)
        tmp = SESSION_SECRET_FILE.with_suffix(".tmp")
        tmp.write_text(generated, encoding="utf-8")
        try:
            os.chmod(tmp, 0o600)
        except OSError:
            pass
        os.replace(tmp, SESSION_SECRET_FILE)
        _cached_secret = generated
        return _cached_secret


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(text: str) -> bytes:
    pad = "=" * (-len(text) % 4)
    return base64.urlsafe_b64decode(text + pad)


def create_session_token(user: dict, secret: str | None = None, ttl: int = SESSION_TTL_SECONDS) -> str:
    """Genera un token firmado HMAC-SHA256 para guardar en cookie HttpOnly."""
    key = (secret or get_session_secret()).encode("utf-8")
    full_name = f"{user.get('nombre', '')} {user.get('apellido', '')}".strip() or user.get("username", "")
    payload = {
        "uid": int(user["id"]),
        "username": user["username"],
        "rol": user["rol"],
        "name": full_name,
        "exp": int(time.time()) + int(ttl),
    }
    raw = json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
    body = _b64url_encode(raw)
    sig = hmac.new(key, body.encode("ascii"), hashlib.sha256).digest()
    return f"{body}.{_b64url_encode(sig)}"


def verify_session_token(token: str | None, secret: str | None = None) -> dict | None:
    """Verifica firma y expiración de un token de sesión. Devuelve el payload o None."""
    if not token or "." not in token:
        return None
    try:
        body, sig_b64 = token.split(".", 1)
        key = (secret or get_session_secret()).encode("utf-8")
        expected_sig = _b64url_encode(hmac.new(key, body.encode("ascii"), hashlib.sha256).digest())
        if not hmac.compare_digest(sig_b64, expected_sig):
            return None
        payload = json.loads(_b64url_decode(body).decode("utf-8"))
        if not isinstance(payload, dict):
            return None
        if int(payload.get("exp", 0)) <= int(time.time()):
            return None
        if "uid" not in payload or not isinstance(payload.get("rol"), str) or not payload.get("rol").strip():
            return None
        return payload
    except Exception:
        return None


def resolve_session_user(token: str | None, db, secret: str | None = None) -> dict | None:
    """Valida el token y confirma contra SQLite que el usuario sigue activo y con su rol vigente."""
    payload = verify_session_token(token, secret=secret)
    if not payload:
        return None
    db_user = db.get_usuario(int(payload["uid"]))
    if not db_user:
        return None
    full_name = f"{db_user['nombre']} {db_user['apellido']}".strip() or db_user["username"]
    rol = db_user["rol"]
    role_obj = db.get_role_by_slug(rol) if hasattr(db, "get_role_by_slug") else None
    rol_label = role_obj["name"] if role_obj else ROLE_DISPLAY.get(rol, rol)
    return {
        "id": db_user["id"],
        "username": db_user["username"],
        "rol": rol,
        "rol_label": rol_label,
        "user_name": full_name,
        "permissions": role_obj["permissions"] if role_obj else {},
    }


class LoginRateLimiter:
    """Rate limiter en memoria por IP para frenar fuerza bruta en /api/auth/login."""

    def __init__(self, max_attempts: int = 10, window_seconds: int = 60):
        self.max_attempts = max_attempts
        self.window_seconds = window_seconds
        self._lock = threading.Lock()
        self._attempts: dict[str, list[float]] = defaultdict(list)

    def _prune(self, key: str, now: float) -> list[float]:
        cutoff = now - self.window_seconds
        recent = [t for t in self._attempts[key] if t > cutoff]
        if recent:
            self._attempts[key] = recent
        else:
            self._attempts.pop(key, None)
        return recent

    def is_blocked(self, key: str, now: float | None = None) -> bool:
        now = time.time() if now is None else now
        with self._lock:
            recent = self._prune(key, now)
            return len(recent) >= self.max_attempts

    def record_failure(self, key: str, now: float | None = None) -> int:
        now = time.time() if now is None else now
        with self._lock:
            recent = self._prune(key, now)
            recent.append(now)
            self._attempts[key] = recent
            return len(recent)

    def reset(self, key: str) -> None:
        with self._lock:
            self._attempts.pop(key, None)
