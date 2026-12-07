"""Control de asistencia y cálculo dinámico de turnos laborales CVG ALCASA."""
import datetime
import time


def get_shift_for_timestamp(ts: float) -> dict:
    """
    Determina dinámicamente el turno según horarios CVG ALCASA:
    - Turno A: 07:00 AM - 03:00 PM (07:00 a 15:00)
    - Turno B: 03:05 PM - 11:00 PM (15:05 a 23:00)
    - Turno C: 11:05 PM - 07:00 AM (23:05 a 07:00)
    """
    lt = time.localtime(ts)
    mins = lt.tm_hour * 60 + lt.tm_min
    if 420 <= mins <= 902:
        return {"code": "A", "name": "Turno A", "hours": "07:00 AM - 03:00 PM", "color": "#4ade80"}
    if 903 <= mins <= 1382:
        return {"code": "B", "name": "Turno B", "hours": "03:05 PM - 11:00 PM", "color": "#fbbf24"}
    return {"code": "C", "name": "Turno C", "hours": "11:05 PM - 07:00 AM", "color": "#60a5fa"}


class AttendanceMixin:
    @staticmethod
    def _is_exit_window(first_shift: str, mins: int, crossed_midnight: bool) -> bool:
        """Determina si el minuto del día corresponde a ventana de salida del turno inicial."""
        if first_shift == "Turno A":
            return mins >= 880 or crossed_midnight
        if first_shift == "Turno B":
            return mins >= 1360 or crossed_midnight
        if first_shift == "Turno C":
            return crossed_midnight and 400 <= mins <= 600
        return False

    def record_attendance(self, person_id: int, person_name: str, camera_name: str, ts: float | None = None, camera_priority: str = "media") -> None:
        """Registra o actualiza asistencia dinámica con soporte de cruce de medianoche (Turno C)."""
        if not ts:
            ts = time.time()
        dt = datetime.datetime.fromtimestamp(ts)
        date_str = dt.strftime("%Y-%m-%d")
        time_str = dt.strftime("%H:%M:%S")
        mins = dt.hour * 60 + dt.minute

        shift_info = get_shift_for_timestamp(ts)
        current_shift_name = shift_info["name"]
        is_reception = (camera_priority or "").lower() == "recepcion"

        rows = self._all("SELECT * FROM asistencias WHERE date=? AND person_id=?", (date_str, person_id))

        if not rows and mins < 450:
            yesterday_str = (dt.date() - datetime.timedelta(days=1)).isoformat()
            prev_rows = self._all(
                "SELECT * FROM asistencias WHERE date=? AND person_id=? AND exit_reception=0",
                (yesterday_str, person_id),
            )
            if prev_rows and prev_rows[0]["first_shift"] in ("Turno C", "Turno B"):
                rows = prev_rows

        if not rows:
            self._exec("""
                INSERT INTO asistencias(date, person_id, person_name, first_ts, first_time, first_camera,
                                        first_shift, last_ts, last_time, last_camera, last_shift,
                                        duration_minutes, shifts_summary, status,
                                        last_camera_priority, exit_reception)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                (date_str, person_id, person_name, ts, time_str, camera_name, current_shift_name,
                 ts, time_str, camera_name, current_shift_name, 0.0, current_shift_name, "En planta",
                 camera_priority, 0))
            return

        att = rows[0]
        first_ts = att["first_ts"]
        first_shift = att["first_shift"]
        dur_mins = max(0.0, round((ts - first_ts) / 60.0, 1))
        crossed_midnight = att["date"] != date_str
        is_exit_time = self._is_exit_window(first_shift, mins, crossed_midnight)

        if bool(att.get("exit_reception")) and not is_reception:
            return

        if is_reception and (dur_mins >= 20.0 or is_exit_time):
            status = "Ha salido del área de trabajo"
            exit_reception = 1
            summary = first_shift if current_shift_name == first_shift else f"{first_shift} ➔ {current_shift_name} (Extensión)"
        else:
            exit_reception = 0
            if current_shift_name != first_shift:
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

    def list_attendances(self, date_str: str | None = None) -> list[dict]:
        today_str = datetime.date.today().isoformat()
        if not date_str:
            date_str = today_str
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
                if not r.get("exit_reception") and now_ts > r["first_ts"]:
                    first_shift = r.get("first_shift", "Turno A")
                    if now_shift != first_shift:
                        r["shifts_summary"] = f"{first_shift} ➔ {now_shift} (Extensión)"
                        r["status"] = "En planta (Turno extendido)"
                        r["duration_minutes"] = max(0.0, round((now_ts - r["first_ts"]) / 60.0, 1))

        return rows
