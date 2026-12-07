"""Repositorio de cámaras, eventos de detección y estadísticas."""
import time

from .attendance import get_shift_for_timestamp


class CamerasEventsMixin:
    def list_cameras(self) -> list[dict]:
        return self._all("SELECT * FROM cameras ORDER BY id")

    def get_camera(self, cid: int) -> dict | None:
        rows = self._all("SELECT * FROM cameras WHERE id=?", (cid,))
        return rows[0] if rows else None

    def add_camera(self, name: str, source: str, face_recognition: int = 1, priority: str = "media", location: str = "") -> int:
        return self._exec(
            """INSERT INTO cameras(name, source, face_recognition, priority, location)
               VALUES (?,?,?,?,?)""",
            (name, source, int(face_recognition), priority, location or ""),
        ).lastrowid

    def update_camera(self, cid: int, name: str, source: str, face_recognition: int = 1, priority: str = "media", location: str = "") -> None:
        self._exec(
            """UPDATE cameras
               SET name=?, source=?, face_recognition=?, priority=?, location=?
               WHERE id=?""",
            (name, source, int(face_recognition), priority, location or "", cid),
        )

    def set_camera_enabled(self, cid: int, enabled: bool) -> None:
        self._exec("UPDATE cameras SET enabled=? WHERE id=?", (int(enabled), cid))

    def delete_camera(self, cid: int) -> None:
        self._exec("DELETE FROM cameras WHERE id=?", (cid,))

    def add_event(
        self,
        camera_id: int,
        camera_name: str,
        person_id: int | None,
        name: str,
        score: float,
        is_unknown: bool,
        snapshot: str,
        is_reincident: int = 0,
        notes: str = "",
        shift: str = "",
    ) -> int:
        if not shift:
            shift = get_shift_for_timestamp(time.time())["name"]
        return self._exec(
            """INSERT INTO events(ts, camera_id, camera_name, person_id, name,
               score, is_unknown, snapshot, is_reincident, notes, shift) VALUES (?,?,?,?,?,?,?,?,?,?,?)""",
            (time.time(), camera_id, camera_name, person_id, name,
             score, int(is_unknown), snapshot, int(is_reincident), notes or "", shift),
        ).lastrowid

    def get_event(self, event_id: int) -> dict | None:
        rows = self._all("SELECT * FROM events WHERE id = ?", (event_id,))
        return rows[0] if rows else None

    def link_events_to_person(self, pid: int, name: str, event_id: int | None = None, snapshot: str = "") -> dict | None:
        """Asocia eventos previos de un desconocido recién enrolado y devuelve el evento principal."""
        if event_id:
            self._exec(
                "UPDATE events SET person_id = ?, name = ?, is_unknown = 0 WHERE id = ? OR (snapshot = ? AND snapshot != '')",
                (pid, name, event_id, snapshot or ""),
            )
            return self.get_event(event_id)
        if snapshot:
            self._exec(
                "UPDATE events SET person_id = ?, name = ?, is_unknown = 0 WHERE snapshot = ?",
                (pid, name, snapshot),
            )
        return None

    def list_events(
        self,
        limit: int = 100,
        unknown_only: bool = False,
        reincident_only: bool = False,
        since_id: int = 0,
        camera_id: int | None = None,
        start_ts: float | None = None,
        end_ts: float | None = None,
    ) -> list[dict]:
        sql = """SELECT e.*, c.priority AS camera_priority, c.location AS camera_location
                 FROM events e
                 LEFT JOIN cameras c ON c.id = e.camera_id
                 WHERE e.id > ?"""
        params: list = [since_id]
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

    def stats(self) -> dict:
        day_ago = time.time() - 86400
        with self.lock:
            def _q(sql, params=()):
                return self.conn.execute(sql, params).fetchone()[0]
            return {
                "persons": _q("SELECT COUNT(*) FROM persons"),
                "events_24h": _q("SELECT COUNT(*) FROM events WHERE ts > ?", (day_ago,)),
                "unknown_24h": _q("SELECT COUNT(*) FROM events WHERE ts > ? AND is_unknown=1", (day_ago,)),
                "reincidents_24h": _q("SELECT COUNT(*) FROM events WHERE ts > ? AND is_reincident=1", (day_ago,)),
            }
