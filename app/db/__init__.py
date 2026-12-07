"""Capa de persistencia SQLite modularizada por dominio."""
from .attendance import AttendanceMixin, get_shift_for_timestamp
from .cameras import CamerasEventsMixin
from .connection import SQLiteConnection
from .migrations import run_migrations
from .users import UsersMixin
from .workers import WORKER_FIELDS, WorkersMixin
from .workflow import WorkflowMixin


class Database(
    SQLiteConnection,
    WorkersMixin,
    AttendanceMixin,
    CamerasEventsMixin,
    UsersMixin,
    WorkflowMixin,
):
    """Fachada única sobre SQLite compuesta por repositorios por dominio."""

    def __init__(self, path):
        super().__init__(path)
        with self.lock:
            run_migrations(self.conn)


__all__ = ["Database", "WORKER_FIELDS", "get_shift_for_timestamp"]
