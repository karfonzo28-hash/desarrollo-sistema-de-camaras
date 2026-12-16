"""Configuración general del sistema de reconocimiento facial."""
import json
import os
import threading
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent.parent
DATA_DIR = Path(os.environ.get("SENTINEL_DATA_DIR", str(BASE_DIR / "data")))
MODELS_DIR = DATA_DIR / "models"
SNAPSHOTS_DIR = DATA_DIR / "snapshots"
FACES_DIR = DATA_DIR / "faces"
DB_PATH = DATA_DIR / "vigilancia.db"
STATIC_DIR = BASE_DIR / "static"
SETTINGS_FILE = DATA_DIR / "settings.json"
SESSION_SECRET_FILE = DATA_DIR / ".session_secret"

MAX_UPLOAD_BYTES = 10 * 1024 * 1024  # 10 MB por imagen
MAX_UPLOAD_FILES = 10
SNAPSHOT_MAX_FILES = 2000
SNAPSHOT_MAX_AGE_DAYS = 30

for d in (DATA_DIR, MODELS_DIR, SNAPSHOTS_DIR, FACES_DIR):
    try:
        d.mkdir(parents=True, exist_ok=True)
    except OSError:
        pass

# RTSP por TCP: más estable en cámaras IP
os.environ.setdefault("OPENCV_FFMPEG_CAPTURE_OPTIONS", "rtsp_transport;tcp")

SETTINGS_LOCK = threading.RLock()

# Parámetros de reconocimiento (modificables desde el panel)
SETTINGS = {
    "det_threshold": 0.80,       # confianza mínima de detección
    "rec_threshold": 0.40,       # similitud coseno mínima para reconocer (SFace ~0.363)
    "process_width": 640,        # ancho al que se procesa cada frame
    "known_cooldown_min": 10,    # minutos para volver a escanear/registrar al mismo personal reconocido (verde)
    "known_cooldown": 600,       # segundos calculados (10 min)
    "unknown_cooldown_min": 15,  # minutos de espera antes de volver a alertar/reincidencia del mismo desconocido
    "unknown_cooldown": 10,      # segundos antirrebote fallback cuando no hay embedding
    "analysis_fps": 4.0,         # análisis facial máximo por cámara (FPS) para escalar a 20-30 cámaras
    "stream_fps": 15.0,          # FPS máximo del stream MJPEG cuando hay espectadores
    "stream_width": 960,         # ancho máximo del stream MJPEG para ahorrar ancho de banda y CPU
    "jpeg_quality": 75,          # calidad JPEG del stream MJPEG
}

if SETTINGS_FILE.exists():
    try:
        with open(SETTINGS_FILE, "r", encoding="utf-8") as _f:
            _saved = json.load(_f)
            if isinstance(_saved, dict):
                SETTINGS.update({k: v for k, v in _saved.items() if k in SETTINGS})
                if "known_cooldown_min" in _saved:
                    SETTINGS["known_cooldown"] = max(60, int(float(_saved["known_cooldown_min"]) * 60))
    except Exception as _e:
        print(f"Error cargando settings.json: {_e}")


def get_settings_snapshot() -> dict:
    with SETTINGS_LOCK:
        return dict(SETTINGS)


def update_and_save_settings(updates: dict) -> dict:
    with SETTINGS_LOCK:
        for k, v in updates.items():
            if k in SETTINGS and v is not None:
                SETTINGS[k] = type(SETTINGS[k])(v)
        if "known_cooldown_min" in updates and updates["known_cooldown_min"] is not None:
            val = max(1, int(updates["known_cooldown_min"]))
            SETTINGS["known_cooldown_min"] = val
            SETTINGS["known_cooldown"] = val * 60
        elif "known_cooldown" in updates and updates["known_cooldown"] is not None:
            val = max(60, int(updates["known_cooldown"]))
            SETTINGS["known_cooldown"] = val
            SETTINGS["known_cooldown_min"] = max(1, val // 60)
        if "unknown_cooldown_min" in updates and updates["unknown_cooldown_min"] is not None:
            SETTINGS["unknown_cooldown_min"] = max(1, int(updates["unknown_cooldown_min"]))

        snapshot = dict(SETTINGS)

    tmp_path = SETTINGS_FILE.with_suffix(".json.tmp")
    with open(tmp_path, "w", encoding="utf-8") as f:
        json.dump(snapshot, f, indent=2)
    os.replace(tmp_path, SETTINGS_FILE)
    return snapshot


MODEL_URLS = {
    "face_detection_yunet_2023mar.onnx":
        "https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx",
    "face_recognition_sface_2021dec.onnx":
        "https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models/face_recognition_sface/face_recognition_sface_2021dec.onnx",
}
