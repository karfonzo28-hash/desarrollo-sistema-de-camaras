"""Motor de reconocimiento facial: YuNet (detección) + SFace (embeddings), ambos ONNX."""
import os
import threading
import time
import urllib.request
import uuid

import cv2
import numpy as np

from .config import MODEL_URLS, MODELS_DIR, SETTINGS, get_settings_snapshot

DET_MODEL = "face_detection_yunet_2023mar.onnx"
REC_MODEL = "face_recognition_sface_2021dec.onnx"


def ensure_models(timeout: int = 60):
    for name, url in MODEL_URLS.items():
        path = MODELS_DIR / name
        if not path.exists() or path.stat().st_size < 10_000:
            print(f"[modelos] Descargando {name} ...")
            tmp_path = path.with_suffix(".onnx.tmp")
            try:
                with urllib.request.urlopen(url, timeout=timeout) as resp, open(tmp_path, "wb") as out:
                    while True:
                        chunk = resp.read(65536)
                        if not chunk:
                            break
                        out.write(chunk)
                if tmp_path.stat().st_size < 10_000:
                    raise RuntimeError(f"Descarga incompleta para {name}")
                os.replace(tmp_path, path)
            except Exception:
                tmp_path.unlink(missing_ok=True)
                raise


class FaceEngine:
    """Las redes de OpenCV no son thread-safe: se crea una instancia por hilo."""

    def __init__(self):
        ensure_models()
        self.det_path = str(MODELS_DIR / DET_MODEL)
        self.rec_path = str(MODELS_DIR / REC_MODEL)
        self._local = threading.local()

    def _nets(self, w, h):
        cfg = get_settings_snapshot()
        loc = self._local
        if not hasattr(loc, "det"):
            loc.det = cv2.FaceDetectorYN.create(self.det_path, "", (w, h),
                                                cfg["det_threshold"], 0.3, 5000)
            loc.rec = cv2.FaceRecognizerSF.create(self.rec_path, "")
        loc.det.setInputSize((w, h))
        loc.det.setScoreThreshold(cfg["det_threshold"])
        return loc.det, loc.rec

    def analyze_photo(self, img):
        """Para fotos subidas (carnet, celulares, etc.): busca primero en orientación normal
        y solo cae en rotaciones/umbrales bajos si no detecta rostro (evita 180 pasadas innecesarias)."""
        passes = [
            ([None], (0.6, 0.4), (640, 480, 800), (0.0, 0.3)),
            ([cv2.ROTATE_90_CLOCKWISE, cv2.ROTATE_90_COUNTERCLOCKWISE, cv2.ROTATE_180], (0.5, 0.35), (640, 480), (0.0, 0.3)),
            ([None], (0.3,), (320, 1080), (0.0, 0.6)),
        ]
        for rotations, thresholds, targets, pad_ratios in passes:
            for rot in rotations:
                cur = img if rot is None else cv2.rotate(img, rot)
                h, w = cur.shape[:2]
                for threshold in thresholds:
                    for target in targets:
                        scale = target / max(h, w)
                        base = cv2.resize(cur, None, fx=scale, fy=scale,
                                          interpolation=cv2.INTER_AREA if scale < 1 else cv2.INTER_CUBIC)
                        for pad_ratio in pad_ratios:
                            p = int(pad_ratio * max(base.shape[:2]))
                            test = cv2.copyMakeBorder(base, p, p, p, p, cv2.BORDER_CONSTANT, value=(127, 127, 127)) if p else base
                            res = self.analyze(test, threshold=threshold)
                            if res:
                                f, emb = max(res, key=lambda r: r[0][2] * r[0][3])
                                return test, f, emb
        return None

    def analyze(self, frame, threshold=None):
        """Devuelve lista de (face_row, embedding_normalizado). face_row: x,y,w,h + landmarks + score."""
        h, w = frame.shape[:2]
        det, rec = self._nets(w, h)
        if threshold is not None:
            det.setScoreThreshold(threshold)
        _, faces = det.detect(frame)
        results = []
        if faces is None:
            return results
        for f in faces:
            aligned = rec.alignCrop(frame, f)
            emb = rec.feature(aligned).flatten().astype(np.float32)
            emb /= (np.linalg.norm(emb) + 1e-9)
            results.append((f, emb))
        return results


class Gallery:
    """Base de embeddings conocidos en memoria para comparación rápida."""

    def __init__(self, db):
        self.db = db
        self.lock = threading.Lock()
        self.matrix = np.zeros((0, 128), dtype=np.float32)
        self.labels = []
        self.reload()

    def reload(self):
        rows = self.db.all_embeddings()
        with self.lock:
            if rows:
                self.matrix = np.stack([r[0] for r in rows])
                self.labels = [(r[1], r[2]) for r in rows]
            else:
                self.matrix = np.zeros((0, 128), dtype=np.float32)
                self.labels = []

    def match(self, emb):
        """Devuelve (person_id, nombre, score) o (None, None, score_max)."""
        rec_threshold = float(get_settings_snapshot().get("rec_threshold", 0.40))
        with self.lock:
            if not self.labels:
                return None, None, 0.0
            sims = self.matrix @ emb
            i = int(np.argmax(sims))
            score = float(sims[i])
            if score >= rec_threshold:
                pid, name = self.labels[i]
                return pid, name, score
            return None, None, score


class UnknownTracker:
    """Rastreador de rostros desconocidos en memoria para detección de reincidencias según el cooldown configurado."""

    def __init__(self, retention_hours=4):
        self.lock = threading.Lock()
        self.retention_seconds = retention_hours * 3600
        self.entries = []

    def check_and_update(self, emb, camera_id, camera_name):
        """Compara el embedding de un rostro desconocido contra avistamientos recientes.
        Devuelve (is_reincident: bool, info: dict, should_log: bool)
        """
        now = time.time()
        cfg = get_settings_snapshot()
        cooldown_sec = max(1.0, float(cfg.get("unknown_cooldown_min", 15)) * 60.0)

        threshold = float(cfg.get("rec_threshold", 0.40))

        with self.lock:
            # Poda de entradas que superen el tiempo de retención
            self.entries = [e for e in self.entries if (now - e["last_seen"]) < self.retention_seconds]

            best_sim = -1.0
            best_entry = None

            for entry in self.entries:
                sim = float(np.dot(entry["emb"], emb))
                if sim > best_sim:
                    best_sim = sim
                    best_entry = entry

            if best_entry is not None and best_sim >= threshold:
                time_since_first = now - best_entry["first_seen"]
                time_since_last_alert = now - best_entry["last_alert"]
                best_entry["last_seen"] = now
                best_entry["sightings"] += 1

                # Respetar siempre el cooldown configurado antes de volver a alertar/registrar al mismo desconocido
                if time_since_last_alert < cooldown_sec:
                    return False, {}, False

                best_entry["last_alert"] = now
                mins = max(1, int(time_since_first / 60))
                notes = f"Sujeto desconocido detectado nuevamente (visto hace {mins} min en {best_entry['camera_name']})"
                return True, {"first_seen": best_entry["first_seen"], "minutes_ago": mins,
                              "sightings": best_entry["sightings"], "prev_cam": best_entry["camera_name"],
                              "notes": notes}, True

            # Nuevo desconocido detectado por primera vez
            self.entries.append({
                "id": uuid.uuid4().hex[:8],
                "emb": emb.copy(),
                "first_seen": now,
                "last_seen": now,
                "last_alert": now,
                "sightings": 1,
                "camera_id": camera_id,
                "camera_name": camera_name,
            })
            return False, {"first_seen": now, "sightings": 1}, True
