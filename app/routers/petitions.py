"""Rutas de bandeja de peticiones y autorizaciones entre roles."""
import json

from fastapi import APIRouter, Depends, HTTPException

from ..core.config import FACES_DIR
from ..core.validation import ALLOWED_PETICION_TIPOS, PeticionIn, PeticionRespuestaIn, safe_join_under
from ..deps import check_worker, db, gallery, get_current_user, hub, record_audit, require_admin

router = APIRouter(prefix="/api/peticiones", tags=["petitions"])


@router.get("")
def get_peticiones(estado: str | None = None, user: dict = Depends(get_current_user)):
    solicitante_usuario = None if user["rol"] == "admin" else user["username"]
    return db.list_peticiones(estado, solicitante_usuario=solicitante_usuario)


@router.post("")
async def create_peticion(req: PeticionIn, user: dict = Depends(get_current_user)):
    if req.tipo not in ALLOWED_PETICION_TIPOS:
        raise HTTPException(status_code=400, detail="Tipo de petición no válido")
    solicitante = f"{user['rol_label']} ({user['user_name']})"
    pid = db.add_peticion(
        solicitante=solicitante,
        tipo=req.tipo,
        person_id=int(req.person_id or 0),
        person_name=(req.person_name or "Desconocido").strip(),
        detalles_json=json.dumps(req.detalles),
        motivo=(req.motivo or "").strip(),
        solicitante_usuario=user["username"],
    )
    peticion = db.get_peticion(pid)
    tipo_txt = {
        "modificar_trabajador": "Modificación de trabajador",
        "eliminar_trabajador": "Eliminación de trabajador",
        "revisar_desconocido": "Revisión de desconocido",
    }.get(req.tipo, req.tipo)
    await hub.broadcast({"type": "new_petition", "data": peticion})
    await record_audit(user, "Solicitud enviada", f"{tipo_txt}: {req.person_name} — Motivo: {req.motivo}")
    return {"ok": True, "id": pid, "peticion": peticion}


@router.post("/{pid}/responder")
async def responder_peticion(pid: int, req: PeticionRespuestaIn, user: dict = Depends(require_admin)):
    p = db.get_peticion(pid)
    if not p:
        raise HTTPException(status_code=404, detail="Petición no encontrada")
    if p["estado"] != "pendiente":
        raise HTTPException(status_code=400, detail="La petición ya fue procesada anteriormente")

    if req.estado == "aprobada":
        if p["tipo"] == "modificar_trabajador":
            try:
                detalles = json.loads(p["detalles_json"])
                new_name = (detalles.get("name") or p["person_name"]).strip()
                check_worker(new_name, detalles.get("ficha", ""), detalles.get("cedula", ""), exclude_pid=p["person_id"])
                db.rename_person(p["person_id"], new_name)
                db.set_worker(p["person_id"], detalles)
                gallery.reload()
            except HTTPException:
                raise
            except Exception as e:
                raise HTTPException(status_code=500, detail=f"Error aplicando cambios: {e}") from e
        elif p["tipo"] == "eliminar_trabajador":
            try:
                for img in db.person_images(p["person_id"]):
                    try:
                        safe_join_under(FACES_DIR, img).unlink(missing_ok=True)
                    except ValueError:
                        pass
                db.delete_person(p["person_id"])
                gallery.reload()
            except Exception as e:
                raise HTTPException(status_code=500, detail=f"Error eliminando trabajador: {e}") from e

    db.responder_peticion(pid, req.estado, user["user_name"], req.respuesta_notas)
    updated = db.get_peticion(pid)
    await hub.broadcast({"type": "petition_updated", "data": updated})
    await record_audit(
        user,
        f"Petición {req.estado}",
        f"Petición #{pid} ({p['tipo']}) para {p['person_name']} marcada como {req.estado}",
    )
    return {"ok": True, "peticion": updated}
