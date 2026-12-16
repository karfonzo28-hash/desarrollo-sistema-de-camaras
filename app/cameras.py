"""Gestión de cámaras: captura, reconocimiento por hilo y registro de eventos."""
import os
import random
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid

import cv2
import numpy as np

from .config import SETTINGS, SNAPSHOTS_DIR
from .db import get_shift_for_timestamp

GREEN = (80, 220, 120)
RED = (60, 60, 240)

# Limita cuántas cámaras ejecutan inferencia ONNX simultáneamente para evitar saturar la CPU con 20-30+ cámaras.
_MAX_INFERENCE_WORKERS = max(2, min(6, (os.cpu_count() or 4) // 2))
_INFERENCE_SEM = threading.BoundedSemaphore(value=_MAX_INFERENCE_WORKERS)


def parse_source(src):
    """'0' -> índice de webcam; cualquier otra cosa (rtsp://, http://) -> URL."""
    s = str(src).strip()
    return int(s) if s.isdigit() else s


class CameraWorker:
    def __init__(self, cam, engine, gallery, db, on_event, unknown_tracker=None):
        self.id = cam["id"]
        self.name = cam["name"]
        self.source = cam["source"]
        self.face_recognition = bool(cam.get("face_recognition", 1))
        self.priority = cam.get("priority", "media")
        self.location = cam.get("location", "")
        self.engine, self.gallery, self.db, self.on_event = engine, gallery, db, on_event
        self.unknown_tracker = unknown_tracker
        self.running = False
        self.status = "detenida"
        self.fps = 0.0
        self.faces_now = []
        self._raw = None              # último frame crudo
        self._raw_seq = 0             # contador monotónico de frames capturados
        self._raw_lock = threading.Lock()
        self._jpeg = None             # último frame anotado (JPEG)
        self._jpeg_cond = threading.Condition()
        self._mjpeg_viewers = 0       # espectadores activos en /stream
        self._viewers_lock = threading.Lock()
        self._last_logged = {}        # clave -> timestamp (antirrebote)

    # ---------- ciclo de vida ----------
    def start(self):
        if self.running:
            return
        self.running = True
        threading.Thread(target=self._reader, daemon=True).start()
        threading.Thread(target=self._processor, daemon=True).start()

    def stop(self):
        self.running = False
        self.status = "detenida"

    # ---------- lectura (siempre el frame más reciente) ----------
    def _try_yawcam(self, src):
        """Soporte nativo para servidores Yawcam (GET /get?id=... + /out.jpg)."""
        if not isinstance(src, str) or not src.lower().startswith(("http://", "https://")):
            return False
        p = urllib.parse.urlsplit(src)
        if not p.hostname:
            return False
        base = f"{p.scheme}://{p.hostname}" + (f":{p.port}" if p.port else "")
        cid = str(random.random())
        auth_qs = (f"&u={urllib.parse.quote(p.username)}&p={urllib.parse.quote(p.password or '')}"
                   if p.username else "")
        try:
            resp = urllib.request.urlopen(
                f"{base}/get?id={cid}{auth_qs}&r={random.random()}", timeout=3
            ).read().decode("utf-8", errors="replace").strip()
            if resp == "pass" and auth_qs:
                resp = urllib.request.urlopen(
                    f"{base}/get?id={cid}{auth_qs}&r={random.random()}", timeout=3
                ).read().decode("utf-8", errors="replace").strip()
        except urllib.error.HTTPError:
            return False
        except Exception:  # noqa: BLE001
            return "offline"

        if resp != "ok":
            return False

        self.status = "en línea"
        last_ping = time.time()
        fails = 0
        while self.running:
            now = time.time()
            try:
                if now - last_ping > 1.8:
                    urllib.request.urlopen(
                        f"{base}/get?id={cid}{auth_qs}&r={random.random()}", timeout=3
                    ).read()
                    last_ping = now
                data = urllib.request.urlopen(
                    f"{base}/out.jpg?q=75&id={cid}&r={int(now * 1000)}", timeout=3
                ).read()
                frame = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
                if frame is None:
                    raise ValueError("frame vacío")
                fails = 0
                self.status = "en línea"
                with self._raw_lock:
                    self._raw = frame
                    self._raw_seq += 1
                time.sleep(0.03)
            except Exception:  # noqa: BLE001
                fails += 1
                if fails > 15:
                    self.status = "reconectando"
                    break
                time.sleep(0.1)
        return True

    def _reader(self):
        while self.running:
            self.status = "conectando"
            src = parse_source(self.source)
            yaw = self._try_yawcam(src)
            if yaw == "offline":
                self.status = "sin señal"
                time.sleep(3)
                continue
            if yaw is True:
                time.sleep(1)
                continue
            if isinstance(src, int):
                cap = cv2.VideoCapture(src)
                if not cap.isOpened():
                    cap = cv2.VideoCapture(src, cv2.CAP_DSHOW)
                if not cap.isOpened():
                    cap = cv2.VideoCapture(src, cv2.CAP_MSMF)
            else:
                cap = cv2.VideoCapture(src, cv2.CAP_FFMPEG)
                if not cap.isOpened():
                    cap = cv2.VideoCapture(src)
            if not cap.isOpened():
                self.status = "sin señal"
                cap.release()
                time.sleep(3)
                continue
            cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
            self.status = "en línea"
            fails = 0
            while self.running:
                ok, frame = cap.read()
                if not ok:
                    fails += 1
                    if fails > 30:
                        self.status = "reconectando"
                        break
                    time.sleep(0.05)
                    continue
                fails = 0
                with self._raw_lock:
                    self._raw = frame
                    self._raw_seq += 1
            cap.release()
            time.sleep(1)

    def latest_frame(self):
        with self._raw_lock:
            return None if self._raw is None else self._raw.copy()

    def _next_frame(self, last_seq):
        with self._raw_lock:
            if self._raw is None or self._raw_seq == last_seq:
                return None, last_seq
            return self._raw.copy(), self._raw_seq

    def _has_viewers(self):
        with self._viewers_lock:
            return self._mjpeg_viewers > 0

    # ---------- procesamiento ----------
    def _processor(self):
        last_t = time.time()
        last_seq = -1
        last_analysis_t = 0.0
        last_stream_t = 0.0
        cached_boxes = []  # [(x, y, fw, fh, color, label)] para dibujar entre ciclos de análisis

        while self.running:
            has_viewers = self._has_viewers()
            now = time.time()
            analysis_interval = 1.0 / max(0.5, float(SETTINGS.get("analysis_fps", 4.0)))
            stream_interval = 1.0 / max(1.0, float(SETTINGS.get("stream_fps", 15.0)))

            need_analysis = self.face_recognition and (now - last_analysis_t >= analysis_interval)
            need_stream = has_viewers and (now - last_stream_t >= stream_interval)

            if not need_analysis and not need_stream:
                # Duerme hasta el próximo ciclo requerido para no quemar CPU en espera activa.
                wait_analysis = (analysis_interval - (now - last_analysis_t)) if self.face_recognition else 0.25
                wait_stream = (stream_interval - (now - last_stream_t)) if has_viewers else 0.25
                time.sleep(max(0.02, min(wait_analysis, wait_stream, 0.25)))
                continue

            frame, seq = self._next_frame(last_seq)
            if frame is None:
                time.sleep(0.03)
                continue
            last_seq = seq

            if need_analysis:
                h, w = frame.shape[:2]
                proc_w = int(SETTINGS.get("process_width", 640))
                scale = proc_w / w if w > proc_w else 1.0
                small = cv2.resize(frame, None, fx=scale, fy=scale) if scale != 1.0 else frame
                faces_now = []
                new_boxes = []
                try:
                    with _INFERENCE_SEM:
                        results = self.engine.analyze(small)
                except Exception as e:  # noqa: BLE001
                    print(f"[{self.name}] error de análisis: {e}")
                    results = []

                for f, emb in results:
                    x, y, fw, fh = (f[:4] / scale).astype(int)
                    pid, name, score = self.gallery.match(emb)
                    known = pid is not None
                    color = GREEN if known else RED
                    label = f"{name} {score:.2f}" if known else "Desconocido"
                    new_boxes.append((x, y, fw, fh, color, label))
                    faces_now.append({"name": name or "Desconocido", "score": round(score, 3), "known": known})
                    self._maybe_log(frame, (x, y, fw, fh), pid, name, score, known, emb=emb)

                cached_boxes = new_boxes
                self.faces_now = faces_now
                last_analysis_t = time.time()
                self.fps = 0.9 * self.fps + 0.1 * (1.0 / max(last_analysis_t - last_t, 1e-3))
                last_t = last_analysis_t
            elif not self.face_recognition:
                if self.faces_now:
                    self.faces_now = []
                cached_boxes = []

            if has_viewers and (time.time() - last_stream_t >= stream_interval):
                disp = frame
                if cached_boxes:
                    for x, y, fw, fh, color, label in cached_boxes:
                        cv2.rectangle(disp, (x, y), (x + fw, y + fh), color, 2)
                        (tw, th), _ = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, 0.6, 2)
                        cv2.rectangle(disp, (x, y - th - 10), (x + tw + 8, y), color, -1)
                        cv2.putText(disp, label, (x + 4, y - 6), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (255, 255, 255), 2)
                max_sw = int(SETTINGS.get("stream_width", 960))
                dh, dw = disp.shape[:2]
                if dw > max_sw:
                    s_scale = max_sw / dw
                    disp = cv2.resize(disp, None, fx=s_scale, fy=s_scale, interpolation=cv2.INTER_AREA)
                q = int(SETTINGS.get("jpeg_quality", 75))
                ok, buf = cv2.imencode(".jpg", disp, [cv2.IMWRITE_JPEG_QUALITY, q])
                if ok:
                    with self._jpeg_cond:
                        self._jpeg = buf.tobytes()
                        self._jpeg_cond.notify_all()
                last_stream_t = time.time()
                if not self.face_recognition:
                    self.fps = 0.9 * self.fps + 0.1 * (1.0 / max(last_stream_t - last_t, 1e-3))
                    last_t = last_stream_t

    def _maybe_log(self, frame, box, pid, name, score, known, emb=None):
        now = time.time()
        is_reincident = 0
        notes = ""
        shift_name = get_shift_for_timestamp(now)["name"]

        if known:
            key = f"p{pid}"
            cooldown_min = float(SETTINGS.get("known_cooldown_min") or (SETTINGS.get("known_cooldown", 600) / 60))
            cooldown = max(1.0, cooldown_min * 60.0)
            if now - self._last_logged.get(key, 0) < cooldown:
                return
            self._last_logged[key] = now
            try:
                self.db.record_attendance(pid, name, self.name, now, camera_priority=self.priority)
            except Exception as e:
                print(f"[Asistencia] Error al registrar: {e}")
        else:
            if emb is not None and self.unknown_tracker:
                is_rein, rein_info, should_log = self.unknown_tracker.check_and_update(emb, self.id, self.name)
                if not should_log:
                    return
                if is_rein:
                    is_reincident = 1
                    notes = rein_info.get("notes", "Sujeto desconocido reincidente (15-20 min)")
            else:
                key = "unknown"
                cooldown = SETTINGS["unknown_cooldown"]
                if now - self._last_logged.get(key, 0) < cooldown:
                    return
                self._last_logged[key] = now

        x, y, w, h = box
        H, W = frame.shape[:2]
        pad = int(0.4 * max(w, h))
        crop = frame[max(0, y - pad):min(H, y + h + pad), max(0, x - pad):min(W, x + w + pad)]
        fname = f"{time.strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:6]}.jpg"
        if crop.size:
            cv2.imwrite(str(SNAPSHOTS_DIR / fname), crop)
        eid = self.db.add_event(self.id, self.name, pid, name or "Desconocido",
                                float(score), not known, fname, is_reincident=is_reincident,
                                notes=notes, shift=shift_name)
        self.on_event({"id": eid, "ts": now, "camera_id": self.id, "camera_name": self.name,
                       "camera_priority": self.priority, "camera_location": self.location,
                       "person_id": pid, "name": name or "Desconocido", "score": float(score),
                       "is_unknown": int(not known), "snapshot": fname,
                       "is_reincident": int(is_reincident), "notes": notes, "shift": shift_name})

    # ---------- streaming MJPEG ----------
    def mjpeg(self):
        with self._viewers_lock:
            self._mjpeg_viewers += 1
        try:
            while self.running:
                with self._jpeg_cond:
                    self._jpeg_cond.wait(timeout=2)
                    jpg = self._jpeg
                if jpg:
                    yield b"--frame\r\nContent-Type: image/jpeg\r\n\r\n" + jpg + b"\r\n"
        finally:
            with self._viewers_lock:
                self._mjpeg_viewers = max(0, self._mjpeg_viewers - 1)

    def info(self):
        return {"id": self.id, "name": self.name, "source": self.source, "status": self.status,
                "running": self.running, "fps": round(self.fps, 1), "faces": self.faces_now,
                "face_recognition": int(self.face_recognition), "priority": self.priority,
                "location": self.location}


class CameraManager:
    def __init__(self, engine, gallery, db, on_event, unknown_tracker=None):
        self.engine, self.gallery, self.db, self.on_event = engine, gallery, db, on_event
        self.unknown_tracker = unknown_tracker
        self.workers = {}
        self.lock = threading.Lock()

    def start_all(self):
        for cam in self.db.list_cameras():
            if cam["enabled"]:
                self.start(cam["id"])

    def start(self, cid):
        cam = self.db.get_camera(cid)
        if not cam:
            return
        with self.lock:
            w = self.workers.get(cid)
            if w is None or not w.running:
                w = CameraWorker(cam, self.engine, self.gallery, self.db, self.on_event, self.unknown_tracker)
                self.workers[cid] = w
            w.start()

    def stop(self, cid):
        with self.lock:
            w = self.workers.pop(cid, None)
        if w:
            w.stop()

    def get(self, cid):
        return self.workers.get(cid)

    def stop_all(self):
        for cid in list(self.workers):
            self.stop(cid)
