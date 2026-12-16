"""Configuración general del sistema de reconocimiento facial."""
import json
import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
MODELS_DIR = DATA_DIR / "models"
SNAPSHOTS_DIR = DATA_DIR / "snapshots"
FACES_DIR = DATA_DIR / "faces"
DB_PATH = DATA_DIR / "vigilancia.db"
STATIC_DIR = BASE_DIR / "static"
SETTINGS_FILE = DATA_DIR / "settings.json"

for d in (DATA_DIR, MODELS_DIR, SNAPSHOTS_DIR, FACES_DIR):
    d.mkdir(parents=True, exist_ok=True)

# RTSP por TCP: más estable en cámaras IP
os.environ.setdefault("OPENCV_FFMPEG_CAPTURE_OPTIONS", "rtsp_transport;tcp")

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
            SETTINGS.update({k: v for k, v in _saved.items() if k in SETTINGS})
            if "known_cooldown_min" in _saved:
                SETTINGS["known_cooldown"] = int(_saved["known_cooldown_min"] * 60)
    except Exception as _e:
        print(f"Error cargando settings.json: {_e}")

MODEL_URLS = {
    "face_detection_yunet_2023mar.onnx":
        "https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx",
    "face_recognition_sface_2021dec.onnx":
        "https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models/face_recognition_sface/face_recognition_sface_2021dec.onnx",
}
