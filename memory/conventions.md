# Conventions — Sentinel (DesarroolloAlcasa)

## Naming

- Python modules and functions use `snake_case`; classes use `PascalCase` (`CameraWorker`, `FaceEngine`, `Database`, `UnknownTracker`).
- Domain identifiers and UI labels are mixed Spanish/English (e.g., `responder_peticion`, `add_auditoria`, `vigilancia.db`, `enroll_from_snapshot`).
- Frontend JS functions use `camelCase` (`connectWS`, `alertUnknown`, `applyRole`); DOM IDs use `kebab-case` (`#worker-detail-modal`, `#view-audit`).

## Structure

- Backend Python code lives in `app/`; runtime entry point is `run.py` at repo root.
- Frontend static assets (`index.html`, `app.js`, `style.css`, logos) live in `static/`.
- Runtime data (SQLite DB, ONNX models, face images, snapshots, `settings.json`) lives in `data/` and is excluded from graph tracking.

## Code style

- Python style with FastAPI/Pydantic models (`CameraIn`, `AuditoriaIn`) and type hints; no external linter/formatter config currently in repo root.

## Commits and versioning

- No `.git` repository in this workspace folder currently.

## Testing

- No `tests/` directory or automated test runner configured yet.
