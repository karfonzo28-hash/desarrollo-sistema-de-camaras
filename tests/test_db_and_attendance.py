"""Pruebas unitarias de Database: WAL, conflicto ficha/cédula, asistencia por turnos y usuarios."""
import datetime
import tempfile
import unittest
from pathlib import Path

from app.db import Database


def _ts(year, month, day, hour, minute) -> float:
    return datetime.datetime(year, month, day, hour, minute, 0).timestamp()


class TestDatabaseAndAttendance(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.db = Database(Path(self._tmp.name) / "vigilancia.db")

    def tearDown(self):
        self.db.conn.close()
        self._tmp.cleanup()

    def test_wal_mode_enabled_and_no_personal_phone_seeded(self):
        mode = self.db.conn.execute("PRAGMA journal_mode").fetchone()[0]
        self.assertEqual(mode.lower(), "wal")
        users = self.db.list_usuarios()
        self.assertEqual(len(users), 1)
        self.assertEqual(users[0]["username"], "admin1")
        self.assertEqual(users[0]["telefono"], "")
        self.assertEqual(self.db.count_admins(), 1)

    def test_worker_conflict_checks_both_ficha_and_cedula(self):
        p1 = self.db.add_person("Maria Lopez")
        self.db.set_worker(p1, {"ficha": "1001", "cedula": "V-12345678", "turno": "Turno A"})

        # Conflicto en ficha
        self.assertIsNotNone(self.db.worker_conflict("1001", "V-99999999"))
        # Regresión H1: ficha nueva sin conflicto, pero cédula duplicada DEBE detectarse
        conflict = self.db.worker_conflict("2002", "V-12345678")
        self.assertIsNotNone(conflict)
        self.assertIn("cédula", conflict.lower())
        # Excluyendo al mismo trabajador no hay conflicto
        self.assertIsNone(self.db.worker_conflict("1001", "V-12345678", exclude_pid=p1))

    def test_attendance_turno_a_and_preserve_formal_exit(self):
        pid = self.db.add_person("Pedro Perez")
        # Entrada 07:30 en recepción
        self.db.record_attendance(pid, "Pedro Perez", "Portón 1", ts=_ts(2026, 12, 7, 7, 30), camera_priority="recepcion")
        rows = self.db.list_attendances("2026-12-07")
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["status"], "En planta")
        self.assertEqual(rows[0]["exit_reception"], 0)

        # Salida formal 14:50 en recepción
        self.db.record_attendance(pid, "Pedro Perez", "Portón 1", ts=_ts(2026, 12, 7, 14, 50), camera_priority="recepcion")
        rows = self.db.list_attendances("2026-12-07")
        self.assertEqual(rows[0]["status"], "Ha salido del área de trabajo")
        self.assertEqual(rows[0]["exit_reception"], 1)

        # Cámara interna residual 2 minutos después NO debe borrar la salida formal
        self.db.record_attendance(pid, "Pedro Perez", "Pasillo", ts=_ts(2026, 12, 7, 14, 52), camera_priority="media")
        rows = self.db.list_attendances("2026-12-07")
        self.assertEqual(rows[0]["status"], "Ha salido del área de trabajo")
        self.assertEqual(rows[0]["exit_reception"], 1)

    def test_attendance_turno_c_no_false_exit_and_midnight_crossover(self):
        pid = self.db.add_person("Ana Torres")
        # Entrada Turno C: lunes 23:10
        self.db.record_attendance(pid, "Ana Torres", "Recepción", ts=_ts(2026, 12, 7, 23, 10), camera_priority="recepcion")
        # Segundo escaneo 5 min después (23:15) NO debe marcar salida (regresión H2)
        self.db.record_attendance(pid, "Ana Torres", "Recepción", ts=_ts(2026, 12, 7, 23, 15), camera_priority="recepcion")
        rows_mon = self.db.list_attendances("2026-12-07")
        self.assertEqual(rows_mon[0]["status"], "En planta")
        self.assertEqual(rows_mon[0]["exit_reception"], 0)

        # Salida al día siguiente (martes 06:50) actualiza el turno abierto del lunes en vez de crear nuevo ingreso
        self.db.record_attendance(pid, "Ana Torres", "Recepción", ts=_ts(2026, 12, 8, 6, 50), camera_priority="recepcion")
        rows_mon = self.db.list_attendances("2026-12-07")
        rows_tue = self.db.list_attendances("2026-12-08")
        self.assertEqual(len(rows_tue), 0)
        self.assertEqual(rows_mon[0]["status"], "Ha salido del área de trabajo")
        self.assertEqual(rows_mon[0]["exit_reception"], 1)
        self.assertGreater(rows_mon[0]["duration_minutes"], 400)

    def test_link_events_to_person(self):
        eid = self.db.add_event(1, "Cam 1", None, "Desconocido", 0.25, True, "snap1.jpg")
        pid = self.db.add_person("Carlos Ruiz")
        evt = self.db.link_events_to_person(pid, "Carlos Ruiz", event_id=eid, snapshot="snap1.jpg")
        self.assertIsNotNone(evt)
        self.assertEqual(evt["person_id"], pid)
        self.assertEqual(evt["name"], "Carlos Ruiz")
        self.assertEqual(evt["is_unknown"], 0)


if __name__ == "__main__":
    unittest.main()
