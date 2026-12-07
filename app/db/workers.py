"""Repositorio de personas, datos laborales CVG ALCASA y embeddings faciales."""
import time

import numpy as np

WORKER_FIELDS = ("ficha", "cedula", "gerencia", "departamento", "cargo", "turno_entrada", "turno_salida")


class WorkersMixin:
    def add_person(self, name: str) -> int:
        return self._exec("INSERT INTO persons(name, created_at) VALUES (?, ?)", (name, time.time())).lastrowid

    def delete_person(self, pid: int) -> None:
        self._exec("DELETE FROM persons WHERE id=?", (pid,))

    def list_persons(self) -> list[dict]:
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

    def get_person(self, pid: int) -> dict | None:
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

    def rename_person(self, pid: int, name: str) -> None:
        self._exec("UPDATE persons SET name=? WHERE id=?", (name, pid))

    def worker_conflict(self, ficha: str, cedula: str, exclude_pid: int | None = None) -> str | None:
        """Devuelve un mensaje si la ficha o cédula ya pertenece a otro trabajador."""
        for field, value in (("ficha", ficha), ("cedula", cedula)):
            if not value:
                continue
            rows = self._all(
                f"""SELECT p.name FROM trabajadores t JOIN persons p ON p.id = t.person_id
                    WHERE t.{field}=? AND t.person_id IS NOT ?""",
                (value, exclude_pid),
            )
            if rows:
                label = "La ficha" if field == "ficha" else "La cédula"
                return f"{label} {value} ya está registrada a nombre de {rows[0]['name']}"
        return None

    def set_worker(self, pid: int, data: dict) -> None:
        turno = (data.get("turno") or data.get("turno_entrada") or "Turno A").strip()
        payload = {**data, "turno_entrada": turno, "turno_salida": turno}
        vals = [(payload.get(k) or "").strip() or None for k in WORKER_FIELDS]
        self._exec("""
            INSERT INTO trabajadores(person_id, ficha, cedula, gerencia, departamento, cargo, turno_entrada, turno_salida, updated_at)
            VALUES (?,?,?,?,?,?,?,?,?)
            ON CONFLICT(person_id) DO UPDATE SET
                ficha=excluded.ficha, cedula=excluded.cedula, gerencia=excluded.gerencia,
                departamento=excluded.departamento, cargo=excluded.cargo,
                turno_entrada=excluded.turno_entrada, turno_salida=excluded.turno_salida,
                updated_at=excluded.updated_at""",
                   (pid, *vals, time.time()))

    def person_images(self, pid: int) -> list[str]:
        return [r["image_path"] for r in self._all("SELECT image_path FROM embeddings WHERE person_id=?", (pid,))]

    def add_embedding(self, pid: int, vector: np.ndarray, image_path: str) -> None:
        self._exec(
            "INSERT INTO embeddings(person_id, vector, image_path) VALUES (?,?,?)",
            (pid, vector.astype(np.float32).tobytes(), image_path),
        )

    def all_embeddings(self) -> list[tuple[np.ndarray, int, str]]:
        rows = self._all("""SELECT e.vector, p.id AS pid, p.name
                            FROM embeddings e JOIN persons p ON p.id = e.person_id""")
        return [(np.frombuffer(r["vector"], dtype=np.float32), r["pid"], r["name"]) for r in rows]
