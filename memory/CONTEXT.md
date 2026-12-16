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

- [2026-12-14] Agregada gestión dinámica de **Roles y Privilegios** (`roles` en SQLite, `/api/roles` en `app/main.py`, pantalla `#role-manager-screen` y editor `#role-editor-modal` en `static/`), renombrado el acceso anterior a **Usuarios** con formulario colapsable (`+ Nuevo usuario`) y orden jerárquico de usuarios registrados con **Administrador** en la cima.
- [2026-12-14] Agregado selector de tema **Modo Oscuro / Modo Claro** (`[data-theme="dark" | "light"]`) en `static/index.html`, `static/style.css` y `static/app.js`, manteniendo el modo oscuro actual como predeterminado y persistiendo la preferencia en `localStorage` (`sentinel_theme`).
- [2026-12-09] Eliminados los íconos `👁️` y `🔍` en la interfaz; renombrado el módulo a **Bandeja de peticiones** con filtro por fecha (`#req-date-filter`), habilitado el acceso de **Operador** a sus peticiones, renombrado el botón a **Registrar**, y agregada trazabilidad de nombre de usuario (`sentinel_username`, `solicitante_usuario`) en Auditoría y Peticiones.
- [2026-12-07] Actualizados permisos del rol **Operador** en `static/app.js`: acceso de solo lectura a la vista de **Cámaras** (información y modal de actividad sin crear, editar, eliminar, pausar/activar ni alternar Reconocimiento/Solo Video) y retiro de la vista **Trabajador** (`persons`). Grafo actualizado en `graphify-out/`.
- [2026-11-23] Corregido el cooldown de desconocidos en `UnknownTracker` (`unknown_cooldown_min = 15` min por defecto, configurable desde Ajustes en `static/app.js` y `/api/settings`).
- [2026-11-23] Inicialización de memoria del proyecto y generación del grafo de conocimiento (`graphify-out/`) excluyendo `data/snapshots/` y `data/faces/` — ver `memory/decisions.md`.

## Current focus

Estabilización de los registros capturados por cámara al detectar desconocidos (incluyendo el cooldown de 15 minutos) y mejoras en los apartados visuales del sistema. Sin restricciones de archivos.
