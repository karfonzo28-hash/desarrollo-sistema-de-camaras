# Glossary — Sentinel (DesarroolloAlcasa)

> Domain terms an agent (or new developer) must not guess. Alphabetical.

- **Analista** — Rol encargado de la registración y gestión de trabajadores (datos de ficha/carnet, fotos, solicitudes de modificación/eliminación).
- **Auditoría** — Registro histórico de acciones y eventos administrativos/operativos almacenado en `Database` (`add_auditoria`, `#view-audit`).
- **Desconocido** — Rostro detectado por cámara cuyo embedding 128-d no supera el umbral de reconocimiento (`rec_threshold`), rastreado en memoria por `UnknownTracker` para alertas y capturas.
- **Ficha / Carnet** — Identificador y datos laborales asignados por CVG ALCASA a cada trabajador registrado en el sistema.
- **Operador** — Rol encargado de la vigilancia y monitoreo en vivo de las cámaras y revisión de alertas de desconocidos.
- **Petición** — Solicitud de modificación o eliminación de datos de un trabajador iniciada por un Analista y sujeta a respuesta (`responder_peticion()`).
- **Sentinel** — Nombre del sistema de reconocimiento facial y control de asistencia para cámaras IP de CVG ALCASA.
- **SFace** — Modelo ONNX usado en `FaceEngine` para extraer embeddings faciales de 128 dimensiones y compararlos por similitud coseno.
- **YuNet** — Modelo ONNX usado en `FaceEngine` para la detección de rostros en cada frame.
