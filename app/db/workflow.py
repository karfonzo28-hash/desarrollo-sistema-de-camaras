"""Repositorio de peticiones de autorización y registro de auditoría."""
import datetime
import time


class WorkflowMixin:
    def add_peticion(self, solicitante: str, tipo: str, person_id: int, person_name: str, detalles_json: str, motivo: str) -> int:
        cur = self._exec(
            """INSERT INTO peticiones (created_at, solicitante, tipo, person_id, person_name, detalles_json, motivo, estado)
               VALUES (?, ?, ?, ?, ?, ?, ?, 'pendiente')""",
            (time.time(), solicitante, tipo, person_id, person_name, detalles_json, motivo),
        )
        return cur.lastrowid

    def list_peticiones(self, estado: str | None = None) -> list[dict]:
        if estado:
            return self._all("SELECT * FROM peticiones WHERE estado = ? ORDER BY created_at DESC", (estado,))
        return self._all("SELECT * FROM peticiones ORDER BY created_at DESC")

    def get_peticion(self, pid: int) -> dict | None:
        rows = self._all("SELECT * FROM peticiones WHERE id = ?", (pid,))
        return rows[0] if rows else None

    def responder_peticion(self, pid: int, estado: str, respondido_por: str, respuesta_notas: str = "") -> None:
        self._exec(
            """UPDATE peticiones
               SET estado = ?, respondido_por = ?, respondido_at = ?, respuesta_notas = ?
               WHERE id = ?""",
            (estado, respondido_por, time.time(), respuesta_notas, pid),
        )

    def add_auditoria(self, rol: str, usuario: str, accion: str, detalles: str = "") -> int:
        now = time.time()
        date_str = datetime.datetime.fromtimestamp(now).strftime("%Y-%m-%d")
        cur = self._exec(
            """INSERT INTO auditoria (created_at, date_str, rol, usuario, accion, detalles)
               VALUES (?, ?, ?, ?, ?, ?)""",
            (now, date_str, rol, usuario, accion, detalles),
        )
        return cur.lastrowid

    def list_auditoria(
        self,
        date_from: str | None = None,
        date_to: str | None = None,
        rol: str | None = None,
        q: str | None = None,
        limit: int = 300,
    ) -> list[dict]:
        sql = "SELECT * FROM auditoria WHERE 1=1"
        params: list = []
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
