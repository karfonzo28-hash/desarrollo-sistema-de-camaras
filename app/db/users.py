"""Repositorio de usuarios del sistema y verificación PBKDF2-SHA256."""
import hashlib
import hmac
import secrets
import time


class UsersMixin:
    @staticmethod
    def _hash_password(password: str, salt: str | None = None) -> tuple[str, str]:
        if salt is None:
            salt = secrets.token_hex(16)
        dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), bytes.fromhex(salt), 100_000)
        return dk.hex(), salt

    def count_admins(self) -> int:
        with self.lock:
            return int(self.conn.execute("SELECT COUNT(*) FROM usuarios WHERE rol = 'admin'").fetchone()[0])

    def get_usuario_by_username(self, username: str) -> dict | None:
        rows = self._all(
            "SELECT id, nombre, apellido, username, rol FROM usuarios WHERE LOWER(username) = LOWER(?)",
            (username.strip(),),
        )
        return rows[0] if rows else None

    def add_usuario(
        self,
        nombre: str,
        apellido: str,
        username: str,
        rol: str,
        telefono: str,
        correo: str,
        password: str,
        password_level: str,
    ) -> int:
        pw_hash, salt = self._hash_password(password)
        cur = self._exec(
            """INSERT INTO usuarios (nombre, apellido, username, rol, telefono, correo, password_hash, password_salt, password_level, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (nombre.strip(), apellido.strip(), username.strip(), rol, telefono.strip(), correo.strip(),
             pw_hash, salt, password_level, time.time()),
        )
        return cur.lastrowid

    def list_usuarios(self) -> list[dict]:
        return self._all("""
            SELECT id, nombre, apellido, username, rol, telefono, correo, password_level, created_at
            FROM usuarios
            ORDER BY created_at DESC
        """)

    def delete_usuario(self, uid: int) -> None:
        self._exec("DELETE FROM usuarios WHERE id = ?", (uid,))

    def get_usuario(self, uid: int) -> dict | None:
        rows = self._all(
            """SELECT id, nombre, apellido, username, rol, telefono, correo, password_level, created_at
               FROM usuarios WHERE id = ?""",
            (uid,),
        )
        return rows[0] if rows else None

    def update_usuario(
        self,
        uid: int,
        nombre: str,
        apellido: str,
        username: str,
        rol: str,
        telefono: str,
        correo: str,
        password: str = "",
        password_level: str = "",
    ) -> None:
        if password:
            pw_hash, salt = self._hash_password(password)
            self._exec(
                """UPDATE usuarios
                   SET nombre = ?, apellido = ?, username = ?, rol = ?, telefono = ?, correo = ?,
                       password_hash = ?, password_salt = ?, password_level = ?
                   WHERE id = ?""",
                (nombre.strip(), apellido.strip(), username.strip(), rol, telefono.strip(), correo.strip(),
                 pw_hash, salt, password_level, uid),
            )
        else:
            self._exec(
                """UPDATE usuarios
                   SET nombre = ?, apellido = ?, username = ?, rol = ?, telefono = ?, correo = ?
                   WHERE id = ?""",
                (nombre.strip(), apellido.strip(), username.strip(), rol, telefono.strip(), correo.strip(), uid),
            )

    def verify_usuario_login(self, username: str, password: str) -> dict | None:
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
