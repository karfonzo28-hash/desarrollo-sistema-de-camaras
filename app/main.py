"""Punto de entrada FastAPI: ensamblado de middlewares, lifespan y routers."""
import asyncio
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.staticfiles import StaticFiles

from .core.config import STATIC_DIR
from .deps import db, hub, manager
from .routers import audit, auth, cameras, events, files, persons, petitions, settings, users


@asynccontextmanager
async def lifespan(_app: FastAPI):
    hub.set_loop(asyncio.get_running_loop())
    if not db.list_cameras():
        db.add_camera("Webcam laptop", "0")
    manager.start_all()
    yield
    manager.stop_all()


app = FastAPI(title="Vigilancia Facial", lifespan=lifespan)

app.include_router(auth.router)
app.include_router(cameras.router)
app.include_router(persons.router)
app.include_router(events.router)
app.include_router(settings.router)
app.include_router(users.router)
app.include_router(petitions.router)
app.include_router(audit.router)
app.include_router(files.router)

app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


@app.middleware("http")
async def security_and_cache_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "same-origin"
    if request.url.path == "/" or request.url.path.startswith("/static/"):
        response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
    return response
