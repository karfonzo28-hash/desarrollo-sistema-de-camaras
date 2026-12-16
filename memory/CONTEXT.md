# CONTEXT — Sentinel (DesarroolloAlcasa)

> Living summary. Agents read this file FIRST, before graph or code.
> Updated by the agent whenever something important changes.

## Objective

Sistema de monitoreo de áreas de trabajo y control de asistencia laboral mediante reconocimiento facial (con datos de ficha/carnet) para trabajadores en las instalaciones de CVG ALCASA. Opera con roles diferenciados: **Analista** (registro y gestión de trabajadores) y **Operador** (vigilancia y monitoreo en vivo).

## Architecture snapshot

Monolito modular en Python: `run.py` levanta Uvicorn con FastAPI (`app/main.py`), sirviendo API REST, streams MJPEG, WebSockets (`/ws`) y el panel web SPA (`static/`). `CameraManager`/`CameraWorker` (`app/cameras.py`) capturan video IP/RTSP en hilos dedicados y envían frames a `FaceEngine` (`app/engine.py`, YuNet + SFace ONNX 128-d). La persistencia vive en SQLite (`data/vigilancia.db` vía `app/db.py`) y configuración en `data/settings.json` (`app/config.py`).

## Modules

- `run.py` — Punto de entrada del servidor Uvicorn (`http://localhost:8000`).
- `app/main.py` — API REST, streaming MJPEG, WebSocket de eventos y autenticación/roles.
- `app/cameras.py` — `CameraManager` y `CameraWorker` (captura por hilos, reconexión y turnos).
- `app/engine.py` — `FaceEngine` (YuNet + SFace 128-d) y `UnknownTracker` (reincidencia en memoria).
- `app/db.py` — Clase `Database` sobre SQLite (`data/vigilancia.db`) para personas, embeddings, asistencia, auditoría y peticiones.
- `app/config.py` — Carga y guardado de configuración en `data/settings.json`.
- `static/` — Panel web (`index.html`, `app.js`, `style.css`) con vistas por rol y modales.

## Key dependencies

- Python 3.14 (`.venv`), FastAPI >=0.110, Uvicorn >=0.29, WebSockets >=12, python-multipart >=0.0.9
- OpenCV >=4.9 (YuNet + SFace ONNX), NumPy >=1.26
- SQLite (`data/vigilancia.db`)

## Conventions in force

- Backend Python en `app/` (`snake_case` funciones/módulos, `PascalCase` clases); frontend en `static/` (`camelCase` JS, `kebab-case` IDs DOM).
- Datos en tiempo de ejecución (`data/vigilancia.db`, `models/`, `faces/`, `snapshots/`, `settings.json`) en `data/`, excluidos del grafo.
- Nomenclatura mixta español/inglés según dominio (ej. `responder_peticion`, `add_auditoria`, `enroll_from_snapshot`).
- Sin suite de tests ni linter configurados aún (lista completa en `memory/conventions.md`).

## Known issues / gotchas

- **Sensibilidad de embedding único en `UnknownTracker`:** Si un desconocido cambia bruscamente de ángulo o iluminación y la similitud baja de `rec_threshold` (`0.40`), puede registrarse como una nueva entrada.
- **Thread-safety de OpenCV:** Las redes ONNX de OpenCV no son thread-safe; `FaceEngine._nets()` instancia una red por hilo.

## Recent decisions

- [2026-12-16] Sincronizada e integrada la arquitectura modular de GitHub (`app/core/`, `app/db/`, `app/vision/`, `app/routers/`, `static/css/`, `static/js/` ES Modules, cookies `HttpOnly` HMAC y `tests/`) con las mejoras locales: optimización de inferencia/MJPEG (`_INFERENCE_SEM`, `_mjpeg_viewers`, `analysis_fps`/`stream_fps`), roles dinámicos (`/api/roles`, `#role-manager-screen`), presencia en línea (`/api/usuarios/online`), selector de tema claro/oscuro (`sentinel_theme`), filtro de fecha en bandeja de peticiones (`solicitante_usuario`), permisos de solo lectura de cámaras para Operador y requerimientos en `README.md` (excluyendo `password_plain` por seguridad).
- [2026-11-23] Corregido el cooldown de desconocidos en `UnknownTracker` (`unknown_cooldown_min = 15` min por defecto, configurable desde Ajustes en `static/app.js` y `/api/settings`).
- [2026-11-23] Inicialización de memoria del proyecto y generación del grafo de conocimiento (`graphify-out/`) excluyendo `data/snapshots/` y `data/faces/` — ver `memory/decisions.md`.

## Current focus

Estabilización de los registros capturados por cámara al detectar desconocidos (incluyendo el cooldown de 15 minutos) y mejoras en los apartados visuales del sistema. Sin restricciones de archivos.
