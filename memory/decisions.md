# Decisions — Sentinel (DesarroolloAlcasa)

> ADR-lite. One entry per relevant decision, newest first.

## 2026-12-16 — Paleta institucional CVG ALCASA y sistema de temas dual (Oscuro / Claro)

**Context:** Sentinel usaba una paleta genérica cyan/púrpura sobre un fondo hexagonal oscuro/bronce (`bg_wallpaper.jpg`) y mantenía 35 colores hardcodeados en HTML/JS incompatibles con modo claro. Se requirió unificar identidad visual con `NuevaIntranet` (CVG ALCASA) con modo oscuro acorde a un centro de monitoreo CCTV y modo claro institucional.

**Alternatives considered:**
- Solo sustituir variables de acento manteniendo modo oscuro único — dejaba fuera el modo claro y rompía contraste en elementos hardcodeados.
- Usar `prefers-color-scheme` como default — no garantiza arrancar en modo oscuro en estaciones de monitoreo con Windows en modo claro.

**Decision:** Tokenizar completamente los 6 archivos en `static/css/` con `:root[data-theme="dark"]` (por defecto, navy/acero industrial basado en `#071220`, `#054a91`, `#236eb8`, `#367ec6`, `#5b9bd5`, `#c7d1da`) y `:root[data-theme="light"]` (fiel a `NuevaIntranet`: lienzo `#f5f7fa`, tarjetas `#ffffff`, sidebar azul corporativo `#236eb8 → #054a91`), migrar los 35 estilos inline a clases semánticas y gestionar el cambio en 1 clic vía `static/js/theme.js` + `localStorage` (`sentinel_theme`) con script anti-FOUC en `<head>`.

**Expected result:** Identidad corporativa unificada con `NuevaIntranet`, contraste WCAG AA (>= 4.5:1) verificado en ambos modos, cero parpadeo al recargar y accesibilidad del toggle en topbar, login y gestión de roles.

---

## 2026-11-23 — Unificación de cooldown y reincidencia de desconocidos (`unknown_cooldown_min`)

**Context:** Tener una ventana separada `reincident_min`/`reincident_max` (15–20 min) junto a `unknown_cooldown` (10s) generaba alertas cada 10s antes de los 15 min, inconsistencias si se modificaba un parámetro sin los otros y pérdida de alertas de reincidencia pasados 25 min.

**Alternatives considered:**
- Mantener los 3 parámetros (`unknown_cooldown_min`, `reincident_min`, `reincident_max`) — propenso a configuraciones contradictorias en Ajustes.

**Decision:** Unificar en un único parámetro ajustable `unknown_cooldown_min` (por defecto `15` min): primera detección alerta normal, silencio total durante `N` minutos, y cualquier detección posterior a `N` minutos alerta como reincidencia.

**Expected result:** Configuración simple para el administrador y comportamiento consistente sin límite superior artificial.

---

## 2026-11-23 — Exclusión de datos en tiempo de ejecución en `.graphifyignore`

**Context:** El directorio `data/snapshots/` (239 imágenes) y `data/faces/` (9 imágenes) contiene capturas operativas de cámaras y rostros, no código ni diagramas de arquitectura.

**Alternatives considered:**
- Incluir todas las imágenes en la extracción semántica — costo muy alto de subagentes sin valor estructural.
- Modo solo código (AST) — omitiría `README.md`, `static/index.html` y reglas.

**Decision:** Excluir `data/snapshots/` y `data/faces/` en `.graphifyignore` y construir el grafo con código + documentación + logos.

**Expected result:** Grafo de conocimiento limpio y rápido de actualizar (`graphify-out/`).

---

## 2026-11-23 — Stack local FastAPI + OpenCV ONNX (YuNet/SFace) + SQLite

**Context:** Se requiere monitoreo de áreas de trabajo y control de asistencia en instalaciones de CVG ALCASA sin depender de servicios cloud externos en tiempo de ejecución.

**Decision:** Usar FastAPI + Uvicorn, OpenCV ONNX (`YuNet` + `SFace` 128-d) con instancias por hilo, y SQLite (`data/vigilancia.db`) + panel estático en `static/`.

**Expected result:** Sistema autónomo desplegable en la red interna de la empresa.
