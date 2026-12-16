"""Repositorio de usuarios del sistema y verificación PBKDF2-SHA256."""
import hashlib
import hmac
import json
import re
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

    # ---------- Roles y Privilegios ----------
    @staticmethod
    def _parse_role_row(row: dict) -> dict:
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

    def list_roles(self) -> list[dict]:
        rows = self._all("""
            SELECT r.*, (SELECT COUNT(*) FROM usuarios u WHERE LOWER(u.rol) = LOWER(r.slug)) AS member_count
            FROM roles r
            ORDER BY CASE WHEN r.slug = 'admin' THEN -1 ELSE r.rank END ASC, r.id ASC
        """)
        return [self._parse_role_row(r) for r in rows]

    def get_role(self, role_id: int) -> dict | None:
        rows = self._all("""
            SELECT r.*, (SELECT COUNT(*) FROM usuarios u WHERE LOWER(u.rol) = LOWER(r.slug)) AS member_count
            FROM roles r WHERE r.id = ?
        """, (role_id,))
        return self._parse_role_row(rows[0]) if rows else None

    def get_role_by_slug(self, slug: str) -> dict | None:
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

    def create_role(self, name: str, color: str, permissions: dict) -> dict | None:
        with self.lock:
            slug = self._slugify_role(name)
            max_rank = self.conn.execute("SELECT COALESCE(MAX(rank), 0) FROM roles").fetchone()[0]
            rank = int(max_rank) + 1
            cur = self.conn.execute(
                """INSERT INTO roles (slug, name, color, rank, is_system, permissions_json, created_at)
                   VALUES (?, ?, ?, ?, 0, ?, ?)""",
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
                "canEnroll": True, "canDirectEdit": True, "canDirectDelete": True,
                "canPetitions": True, "canManageCameras": True,
            }
        self._exec(
            "UPDATE roles SET name = ?, color = ?, permissions_json = ? WHERE id = ?",
            (name.strip(), color.strip() or existing["color"], json.dumps(permissions, ensure_ascii=False), role_id),
        )
        return self.get_role(role_id)

    def reorder_roles(self, ordered_ids: list[int]) -> None:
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

    def delete_role(self, role_id: int) -> None:
        self._exec("DELETE FROM roles WHERE id = ? AND is_system = 0", (role_id,))
