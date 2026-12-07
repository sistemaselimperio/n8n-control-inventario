"""Administracion de las empresas de los traslados desde /creador (ver
app/services/empresas.py). Todo exige sesion admin (o X-Admin-Token legacy).
No hay DELETE: una empresa solo se desactiva. La lista que usan las pestanas y
selectores del dashboard esta en /traslados/empresas."""

from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException

from app.models.empresa import EmpresaActualizar, EmpresaCrear
from app.services import empresas as servicio
from app.services.permisos_dashboard import requiere_admin
from app.services.usuarios import DatoInvalido, RegistroNoEncontrado

router = APIRouter(prefix="/empresas", tags=["empresas"], dependencies=[Depends(requiere_admin)])


@router.get("")
async def listar_empresas(incluir_inactivos: bool = False) -> list[dict]:
    """Empresas por nombre: [{id, nombre, nit, activo, creado_at}]. Sin
    incluir_inactivos=true solo las activas."""
    return await servicio.listar(incluir_inactivos=incluir_inactivos)


@router.post("", status_code=201)
async def crear_empresa(payload: EmpresaCrear) -> dict:
    try:
        return await servicio.crear(payload)
    except DatoInvalido as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.patch("/{empresa_id}")
async def actualizar_empresa(empresa_id: UUID, payload: EmpresaActualizar) -> dict:
    try:
        return await servicio.actualizar(str(empresa_id), payload)
    except RegistroNoEncontrado as exc:
        raise HTTPException(status_code=404, detail="Empresa no encontrada") from exc
    except DatoInvalido as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
