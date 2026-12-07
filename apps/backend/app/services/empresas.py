"""Administracion de las empresas de los traslados desde /creador. Nunca se
borra una empresa (hay traslados y comprobantes que la referencian): solo se
desactiva. Una empresa inactiva deja de reconocerse por NIT al subir PDFs y de
ofrecerse en los selectores, pero sus traslados siguen visibles. El NIT es unico
(DatoInvalido -> 409). Cada cambio queda en logs como `admin_cambio`."""

from typing import Any

import asyncpg

from app.db import get_pool
from app.models.empresa import EmpresaActualizar, EmpresaCrear
from app.services.usuarios import DatoInvalido, RegistroNoEncontrado, registrar_cambio, serializar

_TABLA = "empresas"
_MSG_NIT_REPETIDO = "Ya existe una empresa con ese NIT"

_SQL_LISTAR = "select id, nombre, nit, activo, creado_at from empresas"


async def listar(*, incluir_inactivos: bool) -> list[dict]:
    donde = "" if incluir_inactivos else " where activo = true"
    pool = await get_pool()
    filas = await pool.fetch(f"{_SQL_LISTAR}{donde} order by activo desc, nombre")
    return [serializar(f) for f in filas]


async def crear(payload: EmpresaCrear) -> dict:
    pool = await get_pool()
    try:
        fila = await pool.fetchrow(
            "insert into empresas (nombre, nit) values ($1, $2) returning *", payload.nombre, payload.nit
        )
    except asyncpg.UniqueViolationError as exc:
        raise DatoInvalido(_MSG_NIT_REPETIDO) from exc
    await registrar_cambio(_TABLA, str(fila["id"]), "creado", {"nombre": payload.nombre, "nit": payload.nit})
    return serializar(fila)


async def actualizar(empresa_id: str, payload: EmpresaActualizar) -> dict:
    """Update parcial (nombre, NIT, activo). RegistroNoEncontrado si no existe;
    DatoInvalido si el NIT ya lo tiene otra empresa."""
    cambios: dict[str, Any] = {k: getattr(payload, k) for k in payload.model_fields_set if getattr(payload, k) is not None}
    pool = await get_pool()
    if not cambios:
        fila = await pool.fetchrow(f"{_SQL_LISTAR} where id = $1::uuid", empresa_id)
        if fila is None:
            raise RegistroNoEncontrado()
        return serializar(fila)
    asignaciones = ", ".join(f"{col} = ${i}" for i, col in enumerate(cambios, start=2))
    try:
        fila = await pool.fetchrow(
            f"update empresas set {asignaciones} where id = $1::uuid returning *", empresa_id, *cambios.values()
        )
    except asyncpg.UniqueViolationError as exc:
        raise DatoInvalido(_MSG_NIT_REPETIDO) from exc
    if fila is None:
        raise RegistroNoEncontrado()
    await registrar_cambio(_TABLA, empresa_id, "actualizado", cambios)
    return serializar(fila)
