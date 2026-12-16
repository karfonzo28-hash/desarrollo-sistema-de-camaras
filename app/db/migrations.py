"""Esquema SQL inicial y migraciones idempotentes para SQLite."""
import hashlib
import json
import os
import secrets
import time

SCHEMA = """
CREATE TABLE IF NOT EXISTS persons (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    created_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS embeddings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    person_id INTEGER NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
    vector BLOB NOT NULL,
    image_path TEXT
);
CREATE TABLE IF NOT EXISTS cameras (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    source TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts REAL NOT NULL,
    camera_id INTEGER,
    camera_name TEXT,
    person_id INTEGER,
    name TEXT,
    score REAL,
    is_unknown INTEGER NOT NULL,
    snapshot TEXT
);
CREATE INDEX IF NOT EXISTS idx_events_ts ON events(ts);
CREATE TABLE IF NOT EXISTS trabajadores (
    person_id INTEGER PRIMARY KEY REFERENCES persons(id) ON DELETE CASCADE,
    ficha TEXT UNIQUE,
    cedula TEXT UNIQUE,
    gerencia TEXT,
    departamento TEXT,
    cargo TEXT,
    turno_entrada TEXT DEFAULT 'Turno A',
    turno_salida TEXT DEFAULT 'Turno A',
    updated_at REAL
);
CREATE TABLE IF NOT EXISTS asistencias (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date TEXT NOT NULL,
    person_id INTEGER NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
    person_name TEXT NOT NULL,
    first_ts REAL NOT NULL,
    first_time TEXT NOT NULL,
    first_camera TEXT NOT NULL,
    first_shift TEXT NOT NULL,
    last_ts REAL NOT NULL,
    last_time TEXT NOT NULL,
    last_camera TEXT NOT NULL,
    last_shift TEXT NOT NULL,
    duration_minutes REAL NOT NULL DEFAULT 0,
    shifts_summary TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'En planta'
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_asistencias_date_person ON asistencias(date, person_id);
"""


def _hash_seed_password(password: str) -> tuple[str, str]:
    salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), bytes.fromhex(salt), 100_000)
    return dk.hex(), salt


def _table_columns(conn, table: str) -> list[str]:
    return [r[1] for r in conn.execute(f"PRAGMA table_info({table})").fetchall()]


def run_migrations(conn) -> None:
    """Crea tablas base y aplica migraciones idempotentes sobre bases existentes."""
    conn.executescript(SCHEMA)

    # Cámaras
    cols = _table_columns(conn, "cameras")
    if "face_recognition" not in cols:
        conn.execute("ALTER TABLE cameras ADD COLUMN face_recognition INTEGER NOT NULL DEFAULT 1")
    if "priority" not in cols:
        conn.execute("ALTER TABLE cameras ADD COLUMN priority TEXT NOT NULL DEFAULT 'media'")
    if "location" not in cols:
        conn.execute("ALTER TABLE cameras ADD COLUMN location TEXT NOT NULL DEFAULT ''")

    # Eventos
    cols = _table_columns(conn, "events")
    if "is_reincident" not in cols:
        conn.execute("ALTER TABLE events ADD COLUMN is_reincident INTEGER NOT NULL DEFAULT 0")
    if "notes" not in cols:
        conn.execute("ALTER TABLE events ADD COLUMN notes TEXT NOT NULL DEFAULT ''")
    if "shift" not in cols:
        conn.execute("ALTER TABLE events ADD COLUMN shift TEXT NOT NULL DEFAULT ''")

    # Trabajadores
    cols = _table_columns(conn, "trabajadores")
    if "turno_entrada" not in cols:
        conn.execute("ALTER TABLE trabajadores ADD COLUMN turno_entrada TEXT DEFAULT 'Turno A'")
    if "turno_salida" not in cols:
        conn.execute("ALTER TABLE trabajadores ADD COLUMN turno_salida TEXT DEFAULT 'Turno A'")

    # Asistencias
    cols = _table_columns(conn, "asistencias")
    if "last_camera_priority" not in cols:
        conn.execute("ALTER TABLE asistencias ADD COLUMN last_camera_priority TEXT DEFAULT ''")
    if "exit_reception" not in cols:
        conn.execute("ALTER TABLE asistencias ADD COLUMN exit_reception INTEGER NOT NULL DEFAULT 0")

    # Peticiones
    conn.execute("""
        CREATE TABLE IF NOT EXISTS peticiones (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            created_at REAL NOT NULL,
            solicitante TEXT NOT NULL DEFAULT 'Analista',
            solicitante_usuario TEXT NOT NULL DEFAULT '',
            tipo TEXT NOT NULL,
            person_id INTEGER NOT NULL,
            person_name TEXT NOT NULL,
            detalles_json TEXT NOT NULL DEFAULT '{}',
            motivo TEXT NOT NULL DEFAULT '',
            estado TEXT NOT NULL DEFAULT 'pendiente',
            respondido_por TEXT,
            respondido_at REAL,
            respuesta_notas TEXT
        )
    """)
    cols = _table_columns(conn, "peticiones")
    if "solicitante_usuario" not in cols:
        conn.execute("ALTER TABLE peticiones ADD COLUMN solicitante_usuario TEXT NOT NULL DEFAULT ''")

    # Auditoría
    conn.execute("""
        CREATE TABLE IF NOT EXISTS auditoria (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            created_at REAL NOT NULL,
            date_str TEXT NOT NULL,
            rol TEXT NOT NULL,
            usuario TEXT NOT NULL,
            accion TEXT NOT NULL,
            detalles TEXT NOT NULL DEFAULT ''
        )
    """)
    conn.execute("CREATE INDEX IF NOT EXISTS idx_auditoria_date ON auditoria(date_str)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_auditoria_rol ON auditoria(rol)")

    # Usuarios
    conn.execute("""
        CREATE TABLE IF NOT EXISTS usuarios (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            nombre TEXT NOT NULL,
            apellido TEXT NOT NULL,
            username TEXT,
            rol TEXT NOT NULL,
            telefono TEXT NOT NULL DEFAULT '',
            correo TEXT NOT NULL DEFAULT '',
            password_hash TEXT NOT NULL,
            password_salt TEXT NOT NULL,
            password_level TEXT NOT NULL DEFAULT 'media',
            created_at REAL NOT NULL
        )
    """)
    cols = _table_columns(conn, "usuarios")
    if "username" not in cols:
        conn.execute("ALTER TABLE usuarios ADD COLUMN username TEXT")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_usuarios_rol ON usuarios(rol)")
    conn.execute("""
        UPDATE usuarios SET username = 'admin1'
        WHERE nombre = 'CarlosAdmin' AND (username IS NULL OR username = '')
    """)
    conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_usuarios_username ON usuarios(LOWER(username))")

    count = conn.execute("SELECT COUNT(*) FROM usuarios").fetchone()[0]
    if count == 0:
        default_pw = os.environ.get("SENTINEL_DEFAULT_ADMIN_PASS", "admin")
        pw_hash, salt = _hash_seed_password(default_pw)
        conn.execute("""
            INSERT INTO usuarios (nombre, apellido, username, rol, telefono, correo, password_hash, password_salt, password_level, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, ("Administrador", "Principal", "admin1", "admin", "", "", pw_hash, salt, "baja", time.time()))

    # Roles dinámicos
    conn.execute("""
        CREATE TABLE IF NOT EXISTS roles (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            slug TEXT NOT NULL UNIQUE,
            name TEXT NOT NULL,
            color TEXT NOT NULL DEFAULT '#38bdf8',
            rank INTEGER NOT NULL DEFAULT 10,
            is_system INTEGER NOT NULL DEFAULT 0,
            permissions_json TEXT NOT NULL DEFAULT '{}',
            created_at REAL NOT NULL
        )
    """)
    if conn.execute("SELECT COUNT(*) FROM roles").fetchone()[0] == 0:
        now = time.time()
        defaults = [
            ("admin", "Administrador", "#38bdf8", 0, 1, {
                "allowedViews": ["monitor", "persons", "events", "cameras", "settings", "requests", "audit"],
                "canEnroll": True, "canDirectEdit": True, "canDirectDelete": True,
                "canPetitions": True, "canManageCameras": True,
            }),
            ("analista", "Analista", "#a855f7", 1, 1, {
                "allowedViews": ["monitor", "persons", "events"],
                "canEnroll": True, "canDirectEdit": False, "canDirectDelete": False,
                "canPetitions": False, "canManageCameras": False,
            }),
            ("operador", "Operador", "#22c55e", 2, 1, {
                "allowedViews": ["monitor", "events", "cameras", "requests"],
                "canEnroll": False, "canDirectEdit": False, "canDirectDelete": False,
                "canPetitions": False, "canManageCameras": False,
            }),
        ]
        for slug, name, color, rank, is_sys, perms in defaults:
            conn.execute(
                """INSERT INTO roles (slug, name, color, rank, is_system, permissions_json, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?)""",
                (slug, name, color, rank, is_sys, json.dumps(perms, ensure_ascii=False), now),
            )

    conn.commit()
