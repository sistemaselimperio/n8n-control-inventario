"""Endpoints del agente local de SysCafe (ver app/services/syscafe_sync.py).
Todos exigen X-Syscafe-Token salvo /estado, que solo expone fecha y conteo."""

from fastapi import APIRouter, Depends

from app.db import get_pool
from app.models.syscafe import LoteFacturasSyscafe
from app.services import syscafe_sync
from app.services.syscafe_auth import verificar_token_syscafe

router = APIRouter(prefix="/syscafe", tags=["syscafe"])


@router.post("/facturas", dependencies=[Depends(verificar_token_syscafe)])
async def recibir_facturas(lote: LoteFacturasSyscafe) -> dict:
    """Pre-crea las entregas pendientes; una lista vacia sirve de latido."""
    return await syscafe_sync.registrar_facturas(await get_pool(), lote.facturas)


@router.get("/excepciones", dependencies=[Depends(verificar_token_syscafe)])
async def excepciones() -> dict:
    """Referencias que cuentan como producto de bodega aunque su unidad no lo sea."""
    return {"referencias": await syscafe_sync.listar_excepciones(await get_pool())}


@router.get("/estado")
async def estado() -> dict:
    return await syscafe_sync.estado_sincronizacion(await get_pool())
