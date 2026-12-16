"""Persistencia en SQLite: personas, embeddings, cámaras y eventos."""
import hashlib
import hmac
import json
import re
import secrets
import sqlite3
import threading
import time

import numpy as np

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
-- Datos institucionales del trabajador de CVG ALCASA (1 a 1 con persons)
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
-- Registro dinámico de Asistencia y Turnos por trabajador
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

WORKER_FIELDS = ("ficha", "cedula", "gerencia", "departamento", "cargo", "turno_entrada", "turno_salida")


def get_shift_for_timestamp(ts: float) -> dict:
    """
    Determina dinámicamente el turno según los horarios de CVG ALCASA:
    - Turno A: 07:00 AM - 03:00 PM (07:00 a 15:00)
    - Turno B: 03:05 PM - 11:00 PM (15:05 a 23:00)
    - Turno C: 11:05 PM - 07:00 AM (23:05 a 07:00)
    """
    lt = time.localtime(ts)
    mins = lt.tm_hour * 60 + lt.tm_min
    if 420 <= mins <= 902:
        return {"code": "A", "name": "Turno A", "hours": "07:00 AM - 03:00 PM", "color": "#4ade80"}
    elif 903 <= mins <= 1382:
        return {"code": "B", "name": "Turno B", "hours": "03:05 PM - 11:00 PM", "color": "#fbbf24"}
    else:
        return {"code": "C", "name": "Turno C", "hours": "11:05 PM - 07:00 AM", "color": "#60a5fa"}


class Database:
    def __init__(self, path):
        self.conn = sqlite3.connect(str(path), check_same_thread=False)
        self.conn.row_factory = sqlite3.Row
        self.conn.execute("PRAGMA foreign_keys = ON")
        self.lock = threading.RLock()
        with self.lock:
            self.conn.executescript(SCHEMA)
            self._migrate_cameras()
            self._migrate_events()
            self._migrate_workers()
            self._migrate_asistencias()
            self._migrate_peticiones()
            self._migrate_auditoria()
            self._migrate_usuarios()
            self._migrate_roles()
            self.conn.commit()

    def _migrate_cameras(self):
        cols = [r[1] for r in self.conn.execute("PRAGMA table_info(cameras)").fetchall()]
        if "face_recognition" not in cols:
            self.conn.execute("ALTER TABLE cameras ADD COLUMN face_recognition INTEGER NOT NULL DEFAULT 1")
        if "priority" not in cols:
            self.conn.execute("ALTER TABLE cameras ADD COLUMN priority TEXT NOT NULL DEFAULT 'media'")
        if "location" not in cols:
            self.conn.execute("ALTER TABLE cameras ADD COLUMN location TEXT NOT NULL DEFAULT ''")

    def _migrate_events(self):
        cols = [r[1] for r in self.conn.execute("PRAGMA table_info(events)").fetchall()]
        if "is_reincident" not in cols:
            self.conn.execute("ALTER TABLE events ADD COLUMN is_reincident INTEGER NOT NULL DEFAULT 0")
        if "notes" not in cols:
            self.conn.execute("ALTER TABLE events ADD COLUMN notes TEXT NOT NULL DEFAULT ''")
        if "shift" not in cols:
            self.conn.execute("ALTER TABLE events ADD COLUMN shift TEXT NOT NULL DEFAULT ''")

    def _migrate_workers(self):
        cols = [r[1] for r in self.conn.execute("PRAGMA table_info(trabajadores)").fetchall()]
        if "turno_entrada" not in cols:
            self.conn.execute("ALTER TABLE trabajadores ADD COLUMN turno_entrada TEXT DEFAULT 'Turno A'")
        if "turno_salida" not in cols:
            self.conn.execute("ALTER TABLE trabajadores ADD COLUMN turno_salida TEXT DEFAULT 'Turno A'")

    def _migrate_asistencias(self):
        cols = [r[1] for r in self.conn.execute("PRAGMA table_info(asistencias)").fetchall()]
        if "last_camera_priority" not in cols:
            self.conn.execute("ALTER TABLE asistencias ADD COLUMN last_camera_priority TEXT DEFAULT ''")
        if "exit_reception" not in cols:
            self.conn.execute("ALTER TABLE asistencias ADD COLUMN exit_reception INTEGER NOT NULL DEFAULT 0")

    def _migrate_peticiones(self):
        self.conn.execute("""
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
        cols = [r["name"] for r in self.conn.execute("PRAGMA table_info(peticiones)").fetchall()]
        if "solicitante_usuario" not in cols:
            self.conn.execute("ALTER TABLE peticiones ADD COLUMN solicitante_usuario TEXT NOT NULL DEFAULT ''")

    def _exec(self, sql, params=()):
        with self.lock:
            cur = self.conn.execute(sql, params)
            self.conn.commit()
            return cur

    def _all(self, sql, params=()):
        with self.lock:
            return [dict(r) for r in self.conn.execute(sql, params).fetchall()]

    # ---------- Personas ----------
    def add_person(self, name):
        return self._exec("INSERT INTO persons(name, created_at) VALUES (?, ?)",
                          (name, time.time())).lastrowid

    def delete_person(self, pid):
        self._exec("DELETE FROM persons WHERE id=?", (pid,))

    def list_persons(self):
        return self._all("""
            SELECT p.id, p.name, p.created_at, COUNT(e.id) AS samples,
                   MIN(e.image_path) AS photo,
                   t.ficha, t.cedula, t.gerencia, t.departamento, t.cargo,
                   COALESCE(t.turno_entrada, 'Turno A') AS turno,
                   COALESCE(t.turno_entrada, 'Turno A') AS turno_entrada,
                   COALESCE(t.turno_salida, 'Turno A') AS turno_salida
            FROM persons p
            LEFT JOIN embeddings e ON e.person_id = p.id
            LEFT JOIN trabajadores t ON t.person_id = p.id
            GROUP BY p.id ORDER BY p.name""")

    def get_person(self, pid):
        rows = self._all("""
            SELECT p.id, p.name, p.created_at, MIN(e.image_path) AS photo,
                   t.ficha, t.cedula, t.gerencia, t.departamento, t.cargo,
                   COALESCE(t.turno_entrada, 'Turno A') AS turno,
                   COALESCE(t.turno_entrada, 'Turno A') AS turno_entrada,
                   COALESCE(t.turno_salida, 'Turno A') AS turno_salida
            FROM persons p
            LEFT JOIN embeddings e ON e.person_id = p.id
            LEFT JOIN trabajadores t ON t.person_id = p.id
            WHERE p.id=?
            GROUP BY p.id""", (pid,))
        return rows[0] if rows else None

    def rename_person(self, pid, name):
        self._exec("UPDATE persons SET name=? WHERE id=?", (name, pid))

    # ---------- Trabajadores (datos ALCASA) ----------
    def worker_conflict(self, ficha, cedula, exclude_pid=None):
        """Devuelve un mensaje si la ficha o cédula ya pertenece a otro trabajador."""
        for field, value in (("ficha", ficha), ("cedula", cedula)):
            if not value:
                continue
            rows = self._all(f"""SELECT p.name FROM trabajadores t JOIN persons p ON p.id = t.person_id
                                 WHERE t.{field}=? AND t.person_id IS NOT ?""", (value, exclude_pid))
            if rows:
                label = "La ficha" if field == "ficha" else "La cédula"
                return f"{label} {value} ya está registrada a nombre de {rows[0]['name']}"
            return None
        return None

    def set_worker(self, pid, data):
        turno = (data.get("turno") or data.get("turno_entrada") or "Turno A").strip()
        data["turno_entrada"] = turno
        data["turno_salida"] = turno
        vals = [(data.get(k) or "").strip() or None for k in WORKER_FIELDS]
        self._exec("""
            INSERT INTO trabajadores(person_id, ficha, cedula, gerencia, departamento, cargo, turno_entrada, turno_salida, updated_at)
            VALUES (?,?,?,?,?,?,?,?,?)
            ON CONFLICT(person_id) DO UPDATE SET
                ficha=excluded.ficha, cedula=excluded.cedula, gerencia=excluded.gerencia,
                departamento=excluded.departamento, cargo=excluded.cargo,
                turno_entrada=excluded.turno_entrada, turno_salida=excluded.turno_salida,
                updated_at=excluded.updated_at""",
                   (pid, *vals, time.time()))

    def person_images(self, pid):
        return [r["image_path"] for r in
                self._all("SELECT image_path FROM embeddings WHERE person_id=?", (pid,))]

    def add_embedding(self, pid, vector, image_path):
        self._exec("INSERT INTO embeddings(person_id, vector, image_path) VALUES (?,?,?)",
                   (pid, vector.astype(np.float32).tobytes(), image_path))

    def all_embeddings(self):
        rows = self._all("""SELECT e.vector, p.id AS pid, p.name
                            FROM embeddings e JOIN persons p ON p.id = e.person_id""")
        return [(np.frombuffer(r["vector"], dtype=np.float32), r["pid"], r["name"]) for r in rows]

    # ---------- Cámaras ----------
    def list_cameras(self):
        return self._all("SELECT * FROM cameras ORDER BY id")

    def get_camera(self, cid):
        rows = self._all("SELECT * FROM cameras WHERE id=?", (cid,))
        return rows[0] if rows else None

    def add_camera(self, name, source, face_recognition=1, priority="media", location=""):
        return self._exec("""INSERT INTO cameras(name, source, face_recognition, priority, location)
                             VALUES (?,?,?,?,?)""",
                          (name, source, int(face_recognition), priority, location or "")).lastrowid

    def update_camera(self, cid, name, source, face_recognition=1, priority="media", location=""):
        self._exec("""UPDATE cameras
                      SET name=?, source=?, face_recognition=?, priority=?, location=?
                      WHERE id=?""",
                   (name, source, int(face_recognition), priority, location or "", cid))

    def set_camera_enabled(self, cid, enabled):
        self._exec("UPDATE cameras SET enabled=? WHERE id=?", (int(enabled), cid))

    def delete_camera(self, cid):
        self._exec("DELETE FROM cameras WHERE id=?", (cid,))

    # ---------- Eventos ----------
    def add_event(self, camera_id, camera_name, person_id, name, score, is_unknown, snapshot, is_reincident=0, notes="", shift=""):
        if not shift:
            shift = get_shift_for_timestamp(time.time())["name"]
        return self._exec("""INSERT INTO events(ts, camera_id, camera_name, person_id, name,
                             score, is_unknown, snapshot, is_reincident, notes, shift) VALUES (?,?,?,?,?,?,?,?,?,?,?)""",
                          (time.time(), camera_id, camera_name, person_id, name,
                           score, int(is_unknown), snapshot, int(is_reincident), notes or "", shift)).lastrowid

    def list_events(self, limit=100, unknown_only=False, reincident_only=False, since_id=0, camera_id=None, start_ts=None, end_ts=None):
        sql = """SELECT e.*, c.priority AS camera_priority, c.location AS camera_location
                 FROM events e
                 LEFT JOIN cameras c ON c.id = e.camera_id
                 WHERE e.id > ?"""
        params = [since_id]
        if camera_id is not None:
            sql += " AND e.camera_id = ?"
            params.append(camera_id)
        if reincident_only:
            sql += " AND e.is_reincident = 1"
        elif unknown_only:
            sql += " AND e.is_unknown = 1"
        if start_ts is not None:
            sql += " AND e.ts >= ?"
            params.append(start_ts)
        if end_ts is not None:
            sql += " AND e.ts <= ?"
            params.append(end_ts)
        sql += " ORDER BY e.id DESC LIMIT ?"
        params.append(limit)
        return self._all(sql, params)

    # ---------- Control de Asistencia y Turnos Dinámicos ----------
    def record_attendance(self, person_id, person_name, camera_name, ts=None, camera_priority="media"):
        """
        Registra o actualiza la asistencia dinámica y turnos según las reglas de CVG ALCASA:
        - Si la cámara es de prioridad 'recepcion' (Central de Entrada / Salida):
            - Si es la primera detección del día: Entrada formal del trabajador.
            - Si es en su hora de salida o posterior: se registra formalmente la Salida del área de trabajo:
              status = 'Ha salido del área de trabajo' y NO pasa al siguiente turno laboral.
        - Si NO es escaneado por la cámara de recepción a su hora de salida:
            - Se considera que sigue dentro del área de trabajo y pasa dinámicamente al siguiente turno laboral:
              status = 'En planta (Turno extendido)' y shifts_summary = 'Turno A ➔ Turno B (Extensión)'.
        """
        if not ts:
            ts = time.time()
        import datetime
        dt = datetime.datetime.fromtimestamp(ts)
        date_str = dt.strftime("%Y-%m-%d")
        time_str = dt.strftime("%H:%M:%S")
        mins = dt.hour * 60 + dt.minute

        shift_info = get_shift_for_timestamp(ts)
        current_shift_name = shift_info["name"]
        is_reception = (camera_priority or "").lower() == "recepcion"

        rows = self._all("SELECT * FROM asistencias WHERE date=? AND person_id=?", (date_str, person_id))
        if not rows:
            # Primera detección del día (Entrada a planta)
            self._exec("""
                INSERT INTO asistencias(date, person_id, person_name, first_ts, first_time, first_camera,
                                        first_shift, last_ts, last_time, last_camera, last_shift,
                                        duration_minutes, shifts_summary, status,
                                        last_camera_priority, exit_reception)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                (date_str, person_id, person_name, ts, time_str, camera_name, current_shift_name,
                 ts, time_str, camera_name, current_shift_name, 0.0, current_shift_name, "En planta",
                 camera_priority, 0))
        else:
            att = rows[0]
            first_ts = att["first_ts"]
            first_shift = att["first_shift"]
            dur_mins = max(0.0, round((ts - first_ts) / 60.0, 1))

            # Ventana de hora de salida según turno inicial
            # Turno A (07:00 a 15:00): salida a partir de 14:40
            # Turno B (15:05 a 23:00): salida a partir de 22:40
            # Turno C (23:05 a 07:00): salida a partir de 06:40
            is_exit_time = False
            if first_shift == "Turno A":
                is_exit_time = (mins >= 880 or mins < 420)
            elif first_shift == "Turno B":
                is_exit_time = (mins >= 1360 or mins < 420 or mins < 900)
            elif first_shift == "Turno C":
                is_exit_time = (400 <= mins <= 480 or mins >= 480)

            if is_reception and (dur_mins >= 20.0 or is_exit_time):
                # Salida registrada formalmente por la central de entrada/recepción
                status = "Ha salido del área de trabajo"
                exit_reception = 1
                if current_shift_name == first_shift:
                    summary = first_shift
                else:
                    summary = f"{first_shift} ➔ {current_shift_name} (Extensión)"
            else:
                # Cámara interna o no está saliendo por recepción
                exit_reception = 0
                if current_shift_name != first_shift:
                    # Pasó al siguiente turno laboral por no marcar salida en recepción
                    summary = f"{first_shift} ➔ {current_shift_name} (Extensión)"
                    status = "En planta (Turno extendido)"
                else:
                    summary = first_shift
                    status = "En planta"

            self._exec("""
                UPDATE asistencias
                SET last_ts=?, last_time=?, last_camera=?, last_shift=?,
                    duration_minutes=?, shifts_summary=?, status=?,
                    last_camera_priority=?, exit_reception=?
                WHERE id=?""",
                (ts, time_str, camera_name, current_shift_name, dur_mins, summary, status,
                 camera_priority, exit_reception, att["id"]))

    def list_attendances(self, date_str=None):
        if not date_str:
            import datetime
            date_str = datetime.date.today().isoformat()
        import datetime
        today_str = datetime.date.today().isoformat()
        now_ts = time.time()
        now_shift = get_shift_for_timestamp(now_ts)["name"]

        rows = self._all("""
            SELECT a.*, t.ficha, t.cedula, t.gerencia, t.departamento, t.cargo,
                   COALESCE(t.turno_entrada, 'Turno A') AS turno,
                   t.turno_entrada AS turno_asignado_entrada, t.turno_salida AS turno_asignado_salida
            FROM asistencias a
            LEFT JOIN trabajadores t ON t.person_id = a.person_id
            WHERE a.date = ?
            ORDER BY a.first_ts DESC""", (date_str,))

        if date_str == today_str:
            for r in rows:
                if not r.get("exit_reception"):
                    first_shift = r.get("first_shift", "Turno A")
                    # Si ya estamos en otro turno posterior y no ha marcado salida por recepción:
                    if now_shift != first_shift:
                        r["shifts_summary"] = f"{first_shift} ➔ {now_shift} (Extensión)"
                        r["status"] = "En planta (Turno extendido)"
                        dur_mins = max(0.0, round((now_ts - r["first_ts"]) / 60.0, 1))
                        r["duration_minutes"] = dur_mins

        return rows

    def stats(self):
        day_ago = time.time() - 86400
        with self.lock:
            q = lambda s, p=(): self.conn.execute(s, p).fetchone()[0]
            return {
                "persons": q("SELECT COUNT(*) FROM persons"),
                "events_24h": q("SELECT COUNT(*) FROM events WHERE ts > ?", (day_ago,)),
                "unknown_24h": q("SELECT COUNT(*) FROM events WHERE ts > ? AND is_unknown=1", (day_ago,)),
                "reincidents_24h": q("SELECT COUNT(*) FROM events WHERE ts > ? AND is_reincident=1", (day_ago,)),
            }

    # ---------- Peticiones y Autorizaciones ----------
    def add_peticion(self, solicitante: str, tipo: str, person_id: int, person_name: str, detalles_json: str, motivo: str, solicitante_usuario: str = ""):
        now = time.time()
        cur = self._exec("""
            INSERT INTO peticiones (created_at, solicitante, solicitante_usuario, tipo, person_id, person_name, detalles_json, motivo, estado)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pendiente')
        """, (now, solicitante, solicitante_usuario, tipo, person_id, person_name, detalles_json, motivo))
        return cur.lastrowid

    def list_peticiones(self, estado: str = None):
        if estado:
            return self._all("SELECT * FROM peticiones WHERE estado = ? ORDER BY created_at DESC", (estado,))
        return self._all("SELECT * FROM peticiones ORDER BY created_at DESC")

    def get_peticion(self, pid: int):
        rows = self._all("SELECT * FROM peticiones WHERE id = ?", (pid,))
        return rows[0] if rows else None

    def responder_peticion(self, pid: int, estado: str, respondido_por: str, respuesta_notas: str = ""):
        now = time.time()
        self._exec("""
            UPDATE peticiones
            SET estado = ?, respondido_por = ?, respondido_at = ?, respuesta_notas = ?
            WHERE id = ?
        """, (estado, respondido_por, now, respuesta_notas, pid))

    # ---------- Auditoría ----------
    def _migrate_auditoria(self):
        self.conn.execute("""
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
        self.conn.execute("CREATE INDEX IF NOT EXISTS idx_auditoria_date ON auditoria(date_str)")
        self.conn.execute("CREATE INDEX IF NOT EXISTS idx_auditoria_rol ON auditoria(rol)")

    def add_auditoria(self, rol: str, usuario: str, accion: str, detalles: str = ""):
        import datetime
        now = time.time()
        date_str = datetime.datetime.fromtimestamp(now).strftime("%Y-%m-%d")
        cur = self._exec("""
            INSERT INTO auditoria (created_at, date_str, rol, usuario, accion, detalles)
            VALUES (?, ?, ?, ?, ?, ?)
        """, (now, date_str, rol, usuario, accion, detalles))
        return cur.lastrowid

    def list_auditoria(self, date_from: str = None, date_to: str = None, rol: str = None, q: str = None, limit: int = 300):
        sql = "SELECT * FROM auditoria WHERE 1=1"
        params = []
        if date_from:
            sql += " AND date_str >= ?"
            params.append(date_from)
        if date_to:
            sql += " AND date_str <= ?"
            params.append(date_to)
        if rol and rol != "todos":
            sql += " AND LOWER(rol) = LOWER(?)"
            params.append(rol)
        if q:
            sql += " AND (LOWER(accion) LIKE ? OR LOWER(detalles) LIKE ? OR LOWER(usuario) LIKE ? OR LOWER(rol) LIKE ?)"
            like = f"%{q.lower()}%"
            params.extend([like, like, like, like])
        sql += " ORDER BY created_at DESC LIMIT ?"
        params.append(limit)
        return self._all(sql, params)

    # ---------- Usuarios / Roles ----------
    def _migrate_usuarios(self):
        self.conn.execute("""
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
                password_plain TEXT NOT NULL DEFAULT '',
                created_at REAL NOT NULL
            )
        """)
        cols = [r[1] for r in self.conn.execute("PRAGMA table_info(usuarios)").fetchall()]
        if "username" not in cols:
            self.conn.execute("ALTER TABLE usuarios ADD COLUMN username TEXT")
        if "password_plain" not in cols:
            self.conn.execute("ALTER TABLE usuarios ADD COLUMN password_plain TEXT NOT NULL DEFAULT ''")
        self.conn.execute("CREATE INDEX IF NOT EXISTS idx_usuarios_rol ON usuarios(rol)")
        self.conn.execute("""
            UPDATE usuarios SET username = 'admin1'
            WHERE nombre = 'CarlosAdmin' AND (username IS NULL OR username = '')
        """)
        self.conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_usuarios_username ON usuarios(LOWER(username))")
        count = self.conn.execute("SELECT COUNT(*) FROM usuarios").fetchone()[0]
        if count == 0:
            pw_hash, salt = self._hash_password("admin")
            self.conn.execute("""
                INSERT INTO usuarios (nombre, apellido, username, rol, telefono, correo, password_hash, password_salt, password_level, password_plain, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """, ("CarlosAdmin", "", "admin1", "admin", "04249613789", "", pw_hash, salt, "baja", "admin", time.time()))

    @staticmethod
    def _hash_password(password: str, salt: str | None = None) -> tuple[str, str]:
        if salt is None:
            salt = secrets.token_hex(16)
        dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), bytes.fromhex(salt), 100_000)
        return dk.hex(), salt

    def get_usuario_by_username(self, username: str):
        rows = self._all("SELECT id, nombre, apellido, username, rol FROM usuarios WHERE LOWER(username) = LOWER(?)", (username.strip(),))
        return rows[0] if rows else None

    def add_usuario(self, nombre: str, apellido: str, username: str, rol: str, telefono: str, correo: str,
                    password: str, password_level: str) -> int:
        pw_hash, salt = self._hash_password(password)
        now = time.time()
        cur = self._exec("""
            INSERT INTO usuarios (nombre, apellido, username, rol, telefono, correo, password_hash, password_salt, password_level, password_plain, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (nombre.strip(), apellido.strip(), username.strip(), rol, telefono.strip(), correo.strip(), pw_hash, salt, password_level, password, now))
        return cur.lastrowid

    def list_usuarios(self):
        return self._all("""
            SELECT id, nombre, apellido, username, rol, telefono, correo, password_level, password_plain, created_at
            FROM usuarios
            ORDER BY created_at DESC
        """)

    def delete_usuario(self, uid: int):
        self._exec("DELETE FROM usuarios WHERE id = ?", (uid,))

    def get_usuario(self, uid: int):
        rows = self._all("""
            SELECT id, nombre, apellido, username, rol, telefono, correo, password_level, created_at
            FROM usuarios WHERE id = ?
        """, (uid,))
        return rows[0] if rows else None

    def update_usuario(self, uid: int, nombre: str, apellido: str, username: str, rol: str,
                       telefono: str, correo: str, password: str = "", password_level: str = ""):
        if password:
            pw_hash, salt = self._hash_password(password)
            self._exec("""
                UPDATE usuarios
                SET nombre = ?, apellido = ?, username = ?, rol = ?, telefono = ?, correo = ?,
                    password_hash = ?, password_salt = ?, password_level = ?, password_plain = ?
                WHERE id = ?
            """, (nombre.strip(), apellido.strip(), username.strip(), rol, telefono.strip(), correo.strip(),
                  pw_hash, salt, password_level, password, uid))
        else:
            self._exec("""
                UPDATE usuarios
                SET nombre = ?, apellido = ?, username = ?, rol = ?, telefono = ?, correo = ?
                WHERE id = ?
            """, (nombre.strip(), apellido.strip(), username.strip(), rol, telefono.strip(), correo.strip(), uid))

    def verify_usuario_login(self, username: str, password: str):
        rows = self._all("SELECT * FROM usuarios WHERE LOWER(username) = LOWER(?)", (username.strip(),))
        for r in rows:
            expected_hash, _ = self._hash_password(password, r["password_salt"])
            if hmac.compare_digest(expected_hash, r["password_hash"]):
                return {
                    "id": r["id"],
                    "nombre": r["nombre"],
                    "apellido": r["apellido"],
                    "username": r["username"],
                    "rol": r["rol"],
                }
        return None

    # ---------- Catálogo y Jerarquía de Roles ----------
    def _migrate_roles(self):
        self.conn.execute("""
            CREATE TABLE IF NOT EXISTS roles (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                slug TEXT NOT NULL UNIQUE,
                name TEXT NOT NULL,
                color TEXT NOT NULL DEFAULT '#38bdf8',
                rank INTEGER NOT NULL DEFAULT 100,
                is_system INTEGER NOT NULL DEFAULT 0,
                permissions_json TEXT NOT NULL,
                created_at REAL NOT NULL
            )
        """)
        count = self.conn.execute("SELECT COUNT(*) FROM roles").fetchone()[0]
        if count == 0:
            now = time.time()
            defaults = [
                (
                    "admin",
                    "Administrador",
                    "#facc15",
                    0,
                    1,
                    {
                        "allowedViews": ["monitor", "persons", "events", "cameras", "settings", "requests", "audit"],
                        "canEnroll": True,
                        "canDirectEdit": True,
                        "canDirectDelete": True,
                        "canPetitions": True,
                        "canManageCameras": True,
                    },
                ),
                (
                    "analista",
                    "Analista",
                    "#a855f7",
                    1,
                    1,
                    {
                        "allowedViews": ["persons", "events", "requests"],
                        "canEnroll": True,
                        "canDirectEdit": False,
                        "canDirectDelete": False,
                        "canPetitions": False,
                        "canManageCameras": False,
                    },
                ),
                (
                    "operador",
                    "Operador",
                    "#38bdf8",
                    2,
                    1,
                    {
                        "allowedViews": ["monitor", "events", "cameras", "requests"],
                        "canEnroll": False,
                        "canDirectEdit": False,
                        "canDirectDelete": False,
                        "canPetitions": False,
                        "canManageCameras": False,
                    },
                ),
            ]
            for slug, name, color, rank, is_sys, perms in defaults:
                self.conn.execute(
                    """
                    INSERT INTO roles (slug, name, color, rank, is_system, permissions_json, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (slug, name, color, rank, is_sys, json.dumps(perms, ensure_ascii=False), now),
                )

    @staticmethod
    def _parse_role_row(row: dict) -> dict:
        perms = {}
        try:
            perms = json.loads(row.get("permissions_json") or "{}")
        except Exception:
            perms = {}
        return {
            "id": row["id"],
            "slug": row["slug"],
            "name": row["name"],
            "color": row["color"],
            "rank": row["rank"],
            "is_system": bool(row["is_system"]),
            "permissions": {
                "allowedViews": list(perms.get("allowedViews") or []),
                "canEnroll": bool(perms.get("canEnroll", False)),
                "canDirectEdit": bool(perms.get("canDirectEdit", False)),
                "canDirectDelete": bool(perms.get("canDirectDelete", False)),
                "canPetitions": bool(perms.get("canPetitions", False)),
                "canManageCameras": bool(perms.get("canManageCameras", False)),
            },
            "member_count": int(row.get("member_count", 0)),
        }

    def list_roles(self):
        rows = self._all("""
            SELECT r.*, (SELECT COUNT(*) FROM usuarios u WHERE LOWER(u.rol) = LOWER(r.slug)) AS member_count
            FROM roles r
            ORDER BY CASE WHEN r.slug = 'admin' THEN -1 ELSE r.rank END ASC, r.id ASC
        """)
        return [self._parse_role_row(r) for r in rows]

    def get_role(self, role_id: int):
        rows = self._all("""
            SELECT r.*, (SELECT COUNT(*) FROM usuarios u WHERE LOWER(u.rol) = LOWER(r.slug)) AS member_count
            FROM roles r WHERE r.id = ?
        """, (role_id,))
        return self._parse_role_row(rows[0]) if rows else None

    def get_role_by_slug(self, slug: str):
        rows = self._all("""
            SELECT r.*, (SELECT COUNT(*) FROM usuarios u WHERE LOWER(u.rol) = LOWER(r.slug)) AS member_count
            FROM roles r WHERE LOWER(r.slug) = LOWER(?)
        """, (slug.strip(),))
        return self._parse_role_row(rows[0]) if rows else None

    def _slugify_role(self, name: str) -> str:
        base = re.sub(r"[^a-z0-9]+", "_", name.lower().strip()).strip("_") or "rol"
        slug = base
        idx = 2
        while self.get_role_by_slug(slug) is not None:
            slug = f"{base}_{idx}"
            idx += 1
        return slug

    def create_role(self, name: str, color: str, permissions: dict) -> dict:
        with self.lock:
            slug = self._slugify_role(name)
            max_rank = self.conn.execute("SELECT COALESCE(MAX(rank), 0) FROM roles").fetchone()[0]
            rank = int(max_rank) + 1
            cur = self.conn.execute(
                """
                INSERT INTO roles (slug, name, color, rank, is_system, permissions_json, created_at)
                VALUES (?, ?, ?, ?, 0, ?, ?)
                """,
                (slug, name.strip(), color.strip() or "#38bdf8", rank, json.dumps(permissions, ensure_ascii=False), time.time()),
            )
            self.conn.commit()
            return self.get_role(cur.lastrowid)

    def update_role(self, role_id: int, name: str, color: str, permissions: dict) -> dict | None:
        existing = self.get_role(role_id)
        if not existing:
            return None
        if existing["slug"] == "admin":
            permissions = {
                "allowedViews": ["monitor", "persons", "events", "cameras", "settings", "requests", "audit"],
                "canEnroll": True,
                "canDirectEdit": True,
                "canDirectDelete": True,
                "canPetitions": True,
                "canManageCameras": True,
            }
        self._exec(
            "UPDATE roles SET name = ?, color = ?, permissions_json = ? WHERE id = ?",
            (name.strip(), color.strip() or existing["color"], json.dumps(permissions, ensure_ascii=False), role_id),
        )
        return self.get_role(role_id)

    def reorder_roles(self, ordered_ids: list[int]):
        with self.lock:
            admin_row = self.conn.execute("SELECT id FROM roles WHERE slug = 'admin'").fetchone()
            admin_id = admin_row[0] if admin_row else None
            if admin_id is not None:
                self.conn.execute("UPDATE roles SET rank = 0 WHERE id = ?", (admin_id,))
            rank = 1
            for rid in ordered_ids:
                if rid == admin_id:
                    continue
                self.conn.execute("UPDATE roles SET rank = ? WHERE id = ?", (rank, rid))
                rank += 1
            self.conn.commit()

    def delete_role(self, role_id: int):
        self._exec("DELETE FROM roles WHERE id = ? AND is_system = 0", (role_id,))
