# Sentinel · Reconocimiento facial para cámaras IP

Sistema en Python (FastAPI + OpenCV ONNX) con panel web.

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
