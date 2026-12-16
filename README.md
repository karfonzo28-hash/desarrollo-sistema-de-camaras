# Sentinel · Reconocimiento Facial y Control de Asistencia (CVG ALCASA)

Sistema local autónomo en Python (**FastAPI + OpenCV ONNX + SQLite WAL**) con panel web modular sin dependencias externas en tiempo de ejecución.

## Requerimientos del sistema

### Hardware (Servidor / Equipo de ejecución)

| Componente | Mínimo (1–2 cámaras) | Recomendado (3–8+ cámaras) |
| --- | --- | --- |
| **Procesador (CPU)** | 4 núcleos (ej. Intel Core i3 / Ryzen 3 o equivalente) | 6–8+ núcleos (ej. Intel Core i5/i7 / Ryzen 5/7) — cada cámara usa hilos dedicados de lectura e inferencia ONNX |
| **Memoria RAM** | 4 GB | 8 GB o superior |
| **Almacenamiento** | 2 GB libres (modelos ONNX, SQLite y capturas) | 20 GB+ SSD (para historial continuo de snapshots y base de datos) |
| **GPU** | No requerida (inferencia en CPU con OpenCV ONNX) | No requerida |

### Software y dependencias

- **Sistema operativo:** Windows 10/11 (64-bit) o Linux (64-bit).
- **Python:** 3.10 o superior (probado con Python 3.14 en `.venv`).
- **Dependencias Python** (`requirements.txt`):
  - `fastapi >= 0.110`, `uvicorn >= 0.29`, `opencv-python >= 4.9`, `numpy >= 1.26`, `python-multipart >= 0.0.9`, `websockets >= 12`
- **Navegador cliente:** Google Chrome, Microsoft Edge o Mozilla Firefox actualizados (con soporte de WebSockets y streaming MJPEG).

### Red y cámaras

| Aspecto | Mínimo | Recomendado |
| --- | --- | --- |
| **Conectividad** | Red local (LAN/Wi-Fi) estable entre servidor y cámaras | Red cableada Gigabit Ethernet para cámaras IP y servidor |
| **Puertos** | TCP `8000` abierto en el servidor para acceso web | TCP `8000` (panel web/WS) y `554` (RTSP) sin bloqueos en firewall local |
| **Cámaras** | Webcam USB (`0`) o cámara IP RTSP H.264 (`720p`) | Cámaras IP RTSP (Hikvision, Dahua, ONVIF) con sub-stream estable (`720p`–`1080p`, 15–25 FPS) |
| **Internet** | Requerido solo en el primer arranque para descargar los modelos ONNX (YuNet/SFace) | No requerido tras la descarga inicial de modelos |

## Características principales

- **Reconocimiento facial local:** detección **YuNet** + embeddings **SFace** (128-d, similitud coseno) con instancias ONNX por hilo.
- **Control de asistencia y turnos dinámicos:** Turno A (`07:00–15:00`), Turno B (`15:05–23:00`) y Turno C (`23:05–07:00`) con soporte para cruce de medianoche, detección de extensiones de jornada y confirmación formal por cámara de recepción.
- **Autenticación y RBAC real:** sesiones firmadas **HMAC-SHA256** en cookies `HttpOnly`, verificación de permisos por rol en backend (`Administrador`, `Analista`, `Operador`), rate limiting en login y auditoría server-side.
- **Descubrimiento de cámaras IP en red local:** SADP (Hikvision), ONVIF WS-Discovery y escaneo TCP RTSP/SDK con enmascarado de credenciales.
- **Panel web 100% offline:** HTML + CSS modular (`static/css/`) + ES Modules nativos (`static/js/`) sin bundler ni fuentes externas.

---

## Instalación y ejecución

### Windows (PowerShell)
```powershell
python -m venv .venv
.\.venv\Scripts\activate
pip install -r requirements.txt
python run.py
```
También puedes iniciar el servidor y abrir el navegador automáticamente con `iniciar.bat`.

### Linux / macOS
```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python run.py
```

Abrir `http://localhost:8000` (los modelos ONNX se descargan automáticamente la primera vez de forma atómica en `data/models/`).

---

## Variables de entorno opcionales

| Variable | Uso |
|---|---|
| `SENTINEL_DEFAULT_ADMIN_PASS` | Contraseña inicial para `admin1` al crear una base vacía (por defecto `admin`; cambiarla al primer ingreso). |
| `SENTINEL_SESSION_SECRET` | Secreto HMAC para firmar cookies de sesión (si se omite, se genera y persiste en `data/.session_secret`). |
| `SENTINEL_DATA_DIR` | Carpeta alternativa para `vigilancia.db`, modelos, capturas y `settings.json` (por defecto `data/`). |

---

## Estructura del proyecto

```text
app/
├── main.py              # Ensamblado FastAPI, lifespan, middlewares e include_router
├── deps.py              # Singletons de runtime y dependencias RBAC
├── core/                # config.py, security.py, validation.py, realtime.py
├── db/                  # SQLite WAL: connection, migrations, workers, attendance, cameras, users, workflow
├── vision/              # engine.py (YuNet/SFace), cameras.py (workers/MJPEG), discovery.py (SADP/ONVIF)
└── routers/             # auth, cameras, persons, events, settings, users, petitions, audit, files

static/
├── index.html           # Panel SPA con vistas por rol y modales
├── css/                 # base, components, monitor, views, modals, auth
└── js/                  # ES Modules: main, auth, cameras, persons, events, petitions, audit, settings, api, state, utils

tests/                   # Suite automatizada (unittest / pytest)
```

---

## Pruebas y calidad de código

```bash
# Ejecutar tests (sin dependencias extra con unittest, o con pytest)
python3 -m unittest discover -s tests -v
# o:
pytest -v

# Linter (requiere pip install -r requirements-dev.txt)
ruff check app tests run.py
```
