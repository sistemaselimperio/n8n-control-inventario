"""Excepciones de producto de bodega (tabla productos_bodega_excepciones,
administrada desde /creador). El agente local de SysCafe lee las activas con
GET /syscafe/excepciones (ver syscafe_sync.listar_excepciones). Nunca se borra:
una referencia se desactiva.
"""

import asyncpg

from app.db import get_pool
from app.models.producto_bodega_excepcion import ExcepcionBodegaActualizar, ExcepcionBodegaCrear
from app.services.usuarios import DatoInvalido, RegistroNoEncontrado, registrar_cambio, serializar


async def listar() -> list[dict]:
    """Todas, activas e inactivas, ordenadas por referencia."""
    pool = await get_pool()
    filas = await pool.fetch("select * from productos_bodega_excepciones order by referencia")
    return [serializar(f) for f in filas]


async def crear(payload: ExcepcionBodegaCrear) -> dict:
    pool = await get_pool()
    try:
        fila = await pool.fetchrow(
            "insert into productos_bodega_excepciones (referencia, descripcion) values ($1, $2) returning *",
            payload.referencia,
            payload.descripcion,
        )
    except asyncpg.UniqueViolationError as exc:
        raise DatoInvalido(f"La referencia {payload.referencia} ya existe; actívala desde la lista.") from exc
    await registrar_cambio(
        "productos_bodega_excepciones",
        fila["referencia"],
        "creado",
        {"referencia": fila["referencia"], "descripcion": fila["descripcion"]},
    )
    return serializar(fila)


async def actualizar(referencia: str, payload: ExcepcionBodegaActualizar) -> dict:
    cambios = payload.model_dump(exclude_none=True)
    pool = await get_pool()
    if not cambios:
        fila = await pool.fetchrow("select * from productos_bodega_excepciones where referencia = $1", referencia)
    else:
        # Los nombres de columna salen del modelo Pydantic, nunca del request.
        asignaciones = ", ".join(f"{col} = ${i}" for i, col in enumerate(cambios, start=2))
        fila = await pool.fetchrow(
            f"update productos_bodega_excepciones set {asignaciones} where referencia = $1 returning *",
            referencia,
            *cambios.values(),
        )
    if fila is None:
        raise RegistroNoEncontrado()
    if cambios:
        await registrar_cambio("productos_bodega_excepciones", referencia, "actualizado", cambios)
    return serializar(fila)
