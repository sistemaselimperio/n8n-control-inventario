"""Excepciones de producto de bodega: referencias de SysCafe que cuentan como
producto de bodega aunque su unidad no lo sea (ver
app/services/productos_bodega_excepciones.py). Todo exige admin (X-Admin-Token
o sesion del dashboard); la app movil no usa esta lista. No se borra: una
referencia se desactiva.
"""

from fastapi import APIRouter, Depends, HTTPException

from app.models.producto_bodega_excepcion import (
    ExcepcionBodegaActualizar,
    ExcepcionBodegaCrear,
    normalizar_referencia,
)
from app.services import productos_bodega_excepciones as servicio
from app.services.permisos_dashboard import requiere_admin
from app.services.usuarios import DatoInvalido, RegistroNoEncontrado

router = APIRouter(
    prefix="/productos-bodega-excepciones",
    tags=["productos-bodega-excepciones"],
    dependencies=[Depends(requiere_admin)],
)


@router.get("")
async def listar_excepciones() -> list[dict]:
    return await servicio.listar()


@router.post("", status_code=201)
async def crear_excepcion(payload: ExcepcionBodegaCrear) -> dict:
    try:
        return await servicio.crear(payload)
    except DatoInvalido as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.patch("/{referencia}")
async def actualizar_excepcion(referencia: str, payload: ExcepcionBodegaActualizar) -> dict:
    try:
        return await servicio.actualizar(normalizar_referencia(referencia), payload)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except RegistroNoEncontrado as exc:
        raise HTTPException(status_code=404, detail="Referencia no encontrada") from exc
