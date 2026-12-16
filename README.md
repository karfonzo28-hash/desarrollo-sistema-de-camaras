# Sentinel · Reconocimiento facial para cámaras IP

Sistema en Python (FastAPI + OpenCV ONNX) con panel web.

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
  - `fastapi >= 0.110`
  - `uvicorn >= 0.29`
  - `opencv-python >= 4.9`
  - `numpy >= 1.26`
  - `python-multipart >= 0.0.9`
  - `websockets >= 12`
- **Navegador cliente:** Google Chrome, Microsoft Edge o Mozilla Firefox actualizados (con soporte de WebSockets y streaming MJPEG).

### Red y cámaras

| Aspecto | Mínimo | Recomendado |
| --- | --- | --- |
| **Conectividad** | Red local (LAN/Wi-Fi) estable entre servidor y cámaras | Red cableada Gigabit Ethernet para cámaras IP y servidor |
| **Puertos** | TCP `8000` abierto en el servidor para acceso web | TCP `8000` (panel web/WS) y `554` (RTSP) sin bloqueos en firewall local |
| **Cámaras** | Webcam USB (`0`) o cámara IP RTSP H.264 (`720p`) | Cámaras IP RTSP (Hikvision, Dahua, ONVIF) con sub-stream estable (`720p`–`1080p`, 15–25 FPS) |
| **Internet** | Requerido solo en el primer arranque para descargar los modelos ONNX (YuNet/SFace) | No requerido tras la descarga inicial de modelos |

## Instalación
```powershell
python -m venv .venv
.\.venv\Scripts\activate
pip install -r requirements.txt
python run.py
```
Abrir http://localhost:8000 (los modelos ONNX se descargan solos la primera vez).

## Uso
1. **Personas** → escriba el nombre → *Capturar y registrar* (gire levemente la cabeza) o suba fotos.
2. **Monitoreo** → video en vivo con nombres; los desconocidos generan alerta sonora + aviso.
3. **Registros** → historial con fecha, cámara, identidad y captura.
4. **Cámaras** → agregue cámaras IP:
   - Webcam: `0`
   - Hikvision: `rtsp://usuario:clave@IP:554/Streaming/Channels/101`
   - Dahua: `rtsp://usuario:clave@IP:554/cam/realmonitor?channel=1&subtype=0`
   - Genérica: `rtsp://usuario:clave@IP:554/stream1`
5. **Ajustes** → umbrales (subir `rec_threshold` = menos falsos positivos).

## Estructura
- `app/engine.py` – detección YuNet + embeddings SFace (128-d, similitud coseno)
- `app/cameras.py` – un hilo de lectura + uno de análisis por cámara, reconexión automática
- `app/db.py` – SQLite (`data/vigilancia.db`)
- `app/main.py` – API REST, MJPEG y WebSocket de eventos
- `static/` – panel web
