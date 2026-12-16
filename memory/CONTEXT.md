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
- `static/` — Panel web modular (`index.html`, `css/{base,components,monitor,views,modals,auth}.css`, `js/{main,theme,auth,cameras,persons,events,petitions,audit,settings,state,utils,api}.js`) con vistas por rol, modales y sistema dual de temas CVG ALCASA (oscuro por defecto / claro).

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

- [2026-12-16] Pulido de **Roles y Privilegios** (tabla jerárquica con escudos SVG, candado en Administrador, contador de miembros y acciones de icono) y **Gestión de Usuarios** (filas de 3 columnas con pill coloreado de rol), corrección de `z-index` de `.modal-backdrop` (`1800` sobre `.roles-screen` `1500`), eliminación de `Iniciar / Cambiar sesión` del menú y navegación cruzada `Usuarios ↔ Roles ↔ Panel principal`.
- [2026-12-16] Actualizada identidad de marca a **Sis-VisorIA** en el frontend y agregado el selector rápido de vista de rol `#user-role-selector` (restringido exclusivamente a `sessionRole === 'admin'` para previsualización en defensa de pasantía sin alterar RBAC).
- [2026-12-16] Portadas las 6 piezas funcionales faltantes de `b1455e6` hacia `feat/alcasa-theme-ui` (buscador/contador de trabajadores, buscador de usuarios, acceso directo a Roles en menú, buscador/contador/drag-and-drop `/api/roles/reorder` en Roles y Privilegios, pantalla dedicada `#role-members-screen`, swatches de color + nota admin en `#role-editor-modal`, y botón limpiar fecha en Peticiones) con 100% paridad funcional sobre la arquitectura modular y paleta CVG ALCASA.
- [2026-12-16] Integrada la rama `feat/alcasa-theme-ui` sobre `e827902` (arquitectura modular + roles dinámicos `/api/roles`, presencia WS `/api/usuarios/online`, optimización MJPEG/ONNX, filtro de fecha en peticiones, permisos `canManageCameras`) preservando la paleta institucional CVG ALCASA (`NuevaIntranet`), modo oscuro/claro (`static/js/theme.js`) y el pulido integral UI/UX.
- [2026-12-16] Pulido integral de UI/UX y layout del frontend (`static/`): corrección de escala `z-index` (modales/toasts sobre topbar), HUD de cámaras no-wrapping con tokens alto-contraste en modo claro, `max-height` por modo de cuadrícula, iconografía SVG unificada (sidebar, topbar, grid, buscador, fallbacks de avatar), simetría de topbar/logos (placa óptica para `cvg_logo.png`), botones/tablas/tabs unificados y responsividad `<=1200px/1100px/640px`.
- [2026-12-16] Adoptada la paleta oficial CVG ALCASA de `NuevaIntranet` (`#367ec6`, `#236eb8`, `#054a91`, `#002285`, `#5b9bd5`, `#4f6b80`, `#c7d1da`, `#f5f7fa`) con sistema de temas dual (`data-theme="dark"` por defecto para monitoreo CCTV y `data-theme="light"` institucional), toggle 1-clic en topbar/auth/roles persistido en `localStorage` (`sentinel_theme`) y eliminación de colores hardcodeados en HTML/JS — ver `memory/decisions.md`.
- [2026-11-23] Corregido el cooldown de desconocidos en `UnknownTracker` (`unknown_cooldown_min = 15` min por defecto, configurable desde Ajustes en `static/app.js` y `/api/settings`).
- [2026-11-23] Inicialización de memoria del proyecto y generación del grafo de conocimiento (`graphify-out/`) excluyendo `data/snapshots/` y `data/faces/` — ver `memory/decisions.md`.

## Current focus

Estabilización de los registros capturados por cámara al detectar desconocidos (incluyendo el cooldown de 15 minutos) y mejoras en los apartados visuales del sistema. Sin restricciones de archivos.
