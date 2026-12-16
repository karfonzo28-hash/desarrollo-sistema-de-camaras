# Modules — Sentinel (DesarroolloAlcasa)

> One section per module. Keep each under 10 lines.

## `run.py`
- **Purpose:** Application entrypoint starting Uvicorn on `http://localhost:8000`.
- **Entry points:** `run.py` (and `iniciar.bat` for Windows).
- **Depends on:** `uvicorn`, `app.main`.

## `app/main.py`
- **Purpose:** FastAPI application exposing REST API, MJPEG streams, WebSocket events, and static web panel.
- **Entry points:** `lifespan()`, `ws_endpoint`, `responder_peticion()`, `enroll_from_snapshot()`, `enroll_from_files()`, `enroll_from_camera()`.
- **Depends on:** `app.db.Database`, `app.cameras.CameraManager`, `app.engine.FaceEngine`, `app.config`.
- **Depended on by:** `run.py`, `static/app.js` (via HTTP/WS).

## `app/cameras.py`
- **Purpose:** Threaded IP camera / webcam capture, auto-reconnect, MJPEG streaming, and shift-aware processing.
- **Entry points:** `CameraManager`, `CameraWorker`, `parse_source()`, `get_shift_for_timestamp()`.
- **Depends on:** `app.engine`, `app.db.Database`, `opencv-python`.
- **Depended on by:** `app/main.py`.

## `app/engine.py`
- **Purpose:** Facial detection (YuNet), 128-d embedding extraction/matching (SFace), and in-memory unknown recurrence tracking.
- **Entry points:** `FaceEngine`, `UnknownTracker`, `ensure_models()`.
- **Depends on:** `opencv-python`, `numpy`, ONNX models in `data/models/`.
- **Depended on by:** `app/cameras.py`, `app/main.py`.
- **Notes:** OpenCV DNN/ONNX networks are not thread-safe; `FaceEngine._nets()` creates per-thread instances.

## `app/db.py`
- **Purpose:** SQLite persistence for workers/people, embeddings, attendance, audit logs, and change requests.
- **Entry points:** `Database` (`.add_person()`, `.add_embedding()`, `.get_person()`, `.list_attendances()`, `.add_auditoria()`, `.add_peticion()`).
- **Depends on:** `sqlite3` (`data/vigilancia.db`).
- **Depended on by:** `app/main.py`, `app/cameras.py`.

## `app/config.py`
- **Purpose:** Configuration and runtime settings management (`data/settings.json`).
- **Depends on:** `data/settings.json`.
- **Depended on by:** `app/main.py`, `app/cameras.py`.

## `static/` (`index.html`, `css/`, `js/`)
- **Purpose:** Web control panel for live monitoring, worker enrollment, attendance/records, camera setup, audit, role-based workflows, and CVG ALCASA dark/light theming.
- **Entry points:** `index.html`, `js/main.js`, `js/theme.js` (`initTheme()`, `toggleTheme()`), `css/base.css` (theme tokens).
- **Depends on:** `app/main.py` REST & WebSocket endpoints.
