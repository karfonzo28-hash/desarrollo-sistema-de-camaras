# Architecture — Sentinel (DesarroolloAlcasa)

## Components

- **Entrypoint (`run.py`, `iniciar.bat`)**: Launches the Uvicorn ASGI server (`http://localhost:8000`) serving `app.main`.
- **API & Realtime Layer (`app/main.py`)**: FastAPI REST endpoints, MJPEG video streaming, and WebSocket event broadcasting (`/ws`), plus static file serving for the web panel.
- **Camera Pipeline (`app/cameras.py`)**: `CameraManager` and `CameraWorker` managing per-camera threaded capture, automatic reconnection, and frame processing.
- **Vision Engine (`app/engine.py`)**: `FaceEngine` (OpenCV ONNX YuNet face detection + SFace 128-d embeddings with cosine similarity) and `UnknownTracker` (in-memory recurrence tracking for unknown faces).
- **Persistence (`app/db.py`, `app/config.py`)**: `Database` class wrapping SQLite (`data/vigilancia.db`) for people, embeddings, attendance, audit logs (`auditoria`), and change requests (`peticiones`), plus JSON settings (`data/settings.json`).
- **Web Panel (`static/index.html`, `static/app.js`, `static/style.css`)**: Single-page frontend with role-based views (Monitoreo, Personas, Registros, Cámaras, Auditoría, Ajustes) and modals.

## Data flow

1. `CameraWorker` captures frames from IP cameras (RTSP) or webcams (`0`) in a dedicated reader thread.
2. A processor thread passes frames to `FaceEngine.analyze()`, which detects faces (YuNet) and extracts 128-d embeddings (SFace), matching against embeddings loaded from `Database`.
3. Matches/unknown sightings are checked via `UnknownTracker` (for unknowns), logged to SQLite (`data/vigilancia.db`) and `data/snapshots/`, and broadcast over WebSocket to `static/app.js`.
4. Live video is served to the web panel via MJPEG streams; user actions (enrollment, requests, audit, camera CRUD) go through FastAPI REST endpoints.

## Storage

- **SQLite (`data/vigilancia.db`)**: Primary relational store (people, face embeddings, events/attendance, audit trail, modification/deletion requests).
- **Filesystem (`data/`)**: `data/models/` (ONNX models auto-downloaded on first run), `data/faces/` (face images), `data/snapshots/` (event captures), `data/settings.json` (runtime thresholds/config).

## Boundaries

- `app/engine.py` handles computer vision only; it does not access SQLite directly (OpenCV networks are instantiated per-thread for thread safety).
- `static/` communicates with `app/main.py` exclusively via REST (`api()`) and WebSocket (`connectWS()`).
- No external cloud services required at runtime after initial ONNX model download.

## External integrations

- **IP Cameras**: RTSP streams (Hikvision, Dahua, generic RTSP) or local webcam via OpenCV.
- **ONNX Models**: YuNet and SFace models downloaded automatically on first run (`ensure_models()`).
