"""Validación de entradas, contención de rutas, sanitización de fuentes RTSP/HTTP y contraseñas."""
import ipaddress
import re
import urllib.parse
from pathlib import Path
from typing import Literal, Optional

from pydantic import BaseModel, Field

ALLOWED_CAMERA_SCHEMES = {"rtsp", "rtsps", "http", "https"}
ALLOWED_PRIORITIES = {"recepcion", "baja", "media", "alta", "critica"}
ALLOWED_PETICION_TIPOS = {"modificar_trabajador", "eliminar_trabajador", "revisar_desconocido"}
MASKED_PASSWORD = "****"


def safe_join_under(base_dir: Path, filename: str) -> Path:
    """Resuelve un nombre de archivo simple dentro de base_dir, bloqueando Path Traversal."""
    raw = (filename or "").strip()
    if not raw or "\x00" in raw or "/" in raw or "\\" in raw:
        raise ValueError("Nombre de archivo inválido")
    if raw in (".", "..") or Path(raw).name != raw:
        raise ValueError("Nombre de archivo inválido")
    base_resolved = base_dir.resolve()
    candidate = (base_resolved / raw).resolve()
    if not candidate.is_relative_to(base_resolved) or candidate == base_resolved:
        raise ValueError("Ruta fuera del directorio permitido")
    return candidate


def validate_camera_source(source: str) -> str:
    """Valida fuentes de cámara: índice USB (0..32) o URL rtsp/rtsps/http/https segura."""
    s = (source or "").strip()
    if not s:
        raise ValueError("La fuente de la cámara es obligatoria")
    if len(s) > 512:
        raise ValueError("La fuente de la cámara es demasiado larga")

    if s.isdigit():
        idx = int(s)
        if not (0 <= idx <= 32):
            raise ValueError("El índice de webcam debe estar entre 0 y 32")
        return s

    parsed = urllib.parse.urlsplit(s)
    scheme = (parsed.scheme or "").lower()
    if scheme not in ALLOWED_CAMERA_SCHEMES:
        raise ValueError("Solo se permiten índices USB (0, 1...) o URLs rtsp://, rtsps://, http://, https://")

    host = (parsed.hostname or "").strip().lower()
    if not host:
        raise ValueError("La URL de la cámara debe incluir un host o IP válido")

    try:
        ip_obj = ipaddress.ip_address(host)
        if ip_obj.is_link_local or ip_obj.is_unspecified:
            raise ValueError("La dirección IP de la cámara no está permitida")
        if scheme in ("http", "https") and ip_obj.is_loopback and (parsed.port in (8000, None)):
            raise ValueError("No se permite apuntar una cámara HTTP al servidor local")
    except ValueError as exc:
        if "no está permitida" in str(exc) or "servidor local" in str(exc):
            raise
        if scheme in ("http", "https") and host == "localhost" and (parsed.port in (8000, None)):
            raise ValueError("No se permite apuntar una cámara HTTP al servidor local")

    return s


def mask_source(source: str) -> str:
    """Enmascara la contraseña en URLs RTSP/HTTP antes de exponerlas en la API o UI."""
    s = (source or "").strip()
    if not s or s.isdigit():
        return s
    parsed = urllib.parse.urlsplit(s)
    if not parsed.password:
        return s
    host = parsed.hostname or ""
    if ":" in host and not host.startswith("["):
        host = f"[{host}]"
    netloc = f"{parsed.username}:{MASKED_PASSWORD}@{host}"
    if parsed.port:
        netloc += f":{parsed.port}"
    return urllib.parse.urlunsplit((parsed.scheme, netloc, parsed.path, parsed.query, parsed.fragment))


def preserve_masked_source(new_source: str, existing_source: str) -> str:
    """Conserva la contraseña real guardada si el admin edita la cámara sin modificar el placeholder ****."""
    candidate = (new_source or "").strip()
    if not existing_source:
        return candidate
    if candidate == mask_source(existing_source):
        return existing_source
    new_p = urllib.parse.urlsplit(candidate)
    old_p = urllib.parse.urlsplit(existing_source)
    if (
        new_p.password == MASKED_PASSWORD
        and old_p.password
        and new_p.scheme == old_p.scheme
        and new_p.hostname == old_p.hostname
        and new_p.port == old_p.port
        and new_p.username == old_p.username
    ):
        host = new_p.hostname or ""
        if ":" in host and not host.startswith("["):
            host = f"[{host}]"
        netloc = f"{new_p.username}:{old_p.password}@{host}"
        if new_p.port:
            netloc += f":{new_p.port}"
        return urllib.parse.urlunsplit((new_p.scheme, netloc, new_p.path, new_p.query, new_p.fragment))
    return candidate


def evaluate_password(password: str) -> tuple[bool, str, str]:
    """Evalúa fortaleza de contraseña permitiendo letras, números y símbolos (mínimo 6 caracteres)."""
    if not password or not password.strip():
        return False, "baja", "La contraseña no puede estar vacía"
    if len(password) < 6:
        return False, "baja", "La contraseña debe tener al menos 6 caracteres"
    if len(password) > 128:
        return False, "baja", "La contraseña no debe superar 128 caracteres"

    classes = sum([
        bool(re.search(r"[a-z]", password)),
        bool(re.search(r"[A-Z]", password)),
        bool(re.search(r"[0-9]", password)),
        bool(re.search(r"[^A-Za-z0-9]", password)),
    ])
    if (len(password) >= 8 and classes >= 3) or (len(password) >= 12 and classes >= 2):
        return True, "segura", ""
    if len(password) >= 6 and classes >= 2:
        return True, "media", ""
    return True, "baja", ""


class LoginIn(BaseModel):
    username: str = Field(..., min_length=1, max_length=64)
    password: str = Field(..., min_length=1, max_length=128)


class CameraIn(BaseModel):
    name: str = Field(..., min_length=1, max_length=100)
    source: str = Field(..., min_length=1, max_length=512)
    face_recognition: Optional[bool] = None
    priority: str = "media"
    location: str = Field(default="", max_length=120)


class WorkerIn(BaseModel):
    name: str
    ficha: str | None = ""
    cedula: str | None = ""
    gerencia: str | None = ""
    departamento: str | None = ""
    cargo: str | None = ""
    turno: str | None = "Turno A"
    turno_entrada: str | None = "Turno A"
    turno_salida: str | None = "Turno A"


class SettingsIn(BaseModel):
    det_threshold: Optional[float] = Field(default=None, ge=0.1, le=0.99)
    rec_threshold: Optional[float] = Field(default=None, ge=0.1, le=0.99)
    process_width: Optional[int] = Field(default=None, ge=160, le=1920)
    known_cooldown_min: Optional[int] = Field(default=None, ge=1, le=1440)
    known_cooldown: Optional[int] = Field(default=None, ge=60, le=86400)
    unknown_cooldown_min: Optional[int] = Field(default=None, ge=1, le=1440)
    unknown_cooldown: Optional[int] = Field(default=None, ge=1, le=3600)
    analysis_fps: Optional[float] = Field(default=None, ge=0.5, le=30.0)
    stream_fps: Optional[float] = Field(default=None, ge=1.0, le=60.0)
    stream_width: Optional[int] = Field(default=None, ge=320, le=1920)
    jpeg_quality: Optional[int] = Field(default=None, ge=30, le=95)


class UsuarioIn(BaseModel):
    nombre: str
    apellido: str
    username: str
    rol: str
    telefono: str = ""
    correo: str = ""
    password: str
    password_confirm: str


class UsuarioUpdateIn(BaseModel):
    nombre: str
    apellido: str = ""
    username: str
    rol: str
    telefono: str = ""
    correo: str = ""
    password: str = ""
    password_confirm: str = ""


class PeticionIn(BaseModel):
    tipo: str
    person_id: Optional[int] = 0
    person_name: str = "Desconocido"
    detalles: dict = Field(default_factory=dict)
    motivo: str = ""


class PeticionRespuestaIn(BaseModel):
    estado: Literal["aprobada", "rechazada"]
    respuesta_notas: str = Field(default="", max_length=500)


class RolePermissionsIn(BaseModel):
    allowedViews: list[str] = Field(default_factory=lambda: ["monitor"])
    canEnroll: bool = False
    canDirectEdit: bool = False
    canDirectDelete: bool = False
    canPetitions: bool = False
    canManageCameras: bool = False


class RoleIn(BaseModel):
    name: str
    color: str = "#38bdf8"
    permissions: RolePermissionsIn = Field(default_factory=RolePermissionsIn)


class RoleReorderIn(BaseModel):
    ordered_ids: list[int]
