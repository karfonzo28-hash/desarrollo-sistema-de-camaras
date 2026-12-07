# Roadmap — Sentinel (DesarroolloAlcasa)

## Current phase

Estabilización de registros de cámaras al detectar desconocidos (cooldown de 15 minutos) y mejoras en los apartados visuales del sistema.

## Next steps

- [x] Diagnosticar y corregir el re-disparo de alertas de desconocidos fuera de la ventana de 15 minutos (`UnknownTracker` / flujo de alertas en cámara), ahora configurable vía `unknown_cooldown_min` en Ajustes.
- [x] Detección automática de cámaras IP conectadas a la red: verificar si hay cámaras IP disponibles en red y mostrar su información en el panel para facilitar su ingreso al sistema (`app/discovery.py`, `GET /api/cameras/discover`).

## Backlog

- Agregar suite básica de pruebas automatizadas para lógica crítica (`UnknownTracker`, `Database`, endpoints principales).
