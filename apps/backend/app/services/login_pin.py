"""Login solo con PIN: el servidor identifica a la persona por su PIN.

Para que eso sea posible el PIN debe ser unico entre empleados activos. Como
el PIN se guarda con PBKDF2 + sal (lento y distinto por fila), la busqueda
normal va por `empleados.pin_indice` (HMAC del PIN, ver auth_pin.indice_pin) y
solo despues se verifica con PBKDF2 la fila encontrada.

Transicion: los empleados creados antes de esta funcion no tienen indice
(nunca se guardo el PIN en claro). Para ellos hay un respaldo que recorre con
PBKDF2 SOLO a los activos con pin_indice null; al coincidir se les rellena el
indice, asi que ese conjunto se encoge hasta quedar vacio. Dos empleados
activos con el mismo PIN se detectan de forma perezosa (choque al rellenar el
indice o dos coincidencias en el respaldo) y se resuelve con un PIN nuevo.
"""

import asyncio
import logging
from typing import Any

import asyncpg

from app.db import get_pool
from app.services.auth_pin import indice_pin, verificar_pin

logger = logging.getLogger(__name__)

# Nombre del indice unico parcial de app/db.py; permite reconocer su violacion.
NOMBRE_INDICE_PIN = "empleados_pin_indice_activo_uq"

MENSAJE_PIN_REPETIDO_LOGIN = "Tu PIN lo tiene otra persona. Pide a un administrador un PIN nuevo."
MENSAJE_PIN_REPETIDO_ADMIN = "Ese PIN ya lo usa otra persona, elige otro."


class PinIncorrecto(Exception):
    pass


class PinRepetido(Exception):
    """El PIN ya lo tiene otro empleado activo. El mensaje es apto para el usuario."""

    def __init__(self, mensaje: str = MENSAJE_PIN_REPETIDO_ADMIN) -> None:
        super().__init__(mensaje)


class LoginNoDisponible(Exception):
    """No hay clave para el indice (falta PIN_INDICE_SECRET y los secretos de respaldo)."""


def es_violacion_indice_pin(exc: BaseException) -> bool:
    return isinstance(exc, asyncpg.UniqueViolationError) and getattr(exc, "constraint_name", None) == NOMBRE_INDICE_PIN


def _coinciden(pin: str, filas: list[Any]) -> list[Any]:
    # PBKDF2 es CPU puro: se llama desde un hilo para no frenar el event loop.
    return [f for f in filas if verificar_pin(pin, f["pin_salt"], f["pin_hash"])]


async def pin_en_uso(pin: str, excluir_id: str | None = None) -> bool:
    """True si otro empleado ACTIVO (distinto de `excluir_id`) ya tiene ese PIN.

    Mira el indice y, para las filas heredadas sin indice, compara con PBKDF2
    (aceptable: solo corre en escrituras del administrador).
    """
    pool = await get_pool()
    indice = indice_pin(pin)
    if indice is not None:
        existente = await pool.fetchval(
            "select id from empleados where estado = 'activo' and pin_indice = $1"
            " and ($2::uuid is null or id <> $2::uuid) limit 1",
            indice,
            excluir_id,
        )
        if existente is not None:
            return True
    heredados = await pool.fetch(
        "select id, pin_hash, pin_salt from empleados where estado = 'activo' and pin_hash is not null"
        " and pin_indice is null and ($1::uuid is null or id <> $1::uuid)",
        excluir_id,
    )
    return bool(await asyncio.to_thread(_coinciden, pin, list(heredados)))


async def rellenar_indice(empleado_id: str, pin: str) -> bool:
    """Guarda el indice de un empleado que aun no lo tiene. False si no hay clave;
    lanza PinRepetido si otro activo ya tiene el mismo indice (mismo PIN)."""
    indice = indice_pin(pin)
    if indice is None:
        return False
    pool = await get_pool()
    try:
        await pool.execute(
            "update empleados set pin_indice = $2 where id = $1::uuid and pin_indice is null",
            empleado_id,
            indice,
        )
    except asyncpg.UniqueViolationError as exc:
        if es_violacion_indice_pin(exc):
            raise PinRepetido(MENSAJE_PIN_REPETIDO_LOGIN) from exc
        raise
    return True


async def rellenar_indice_si_se_puede(empleado_id: str, pin: str) -> None:
    """Relleno oportunista para el login viejo: un choque o la falta de clave
    nunca rompen el inicio de sesion (solo se deja constancia sin datos del PIN)."""
    try:
        await rellenar_indice(empleado_id, pin)
    except PinRepetido:
        logger.warning("PIN repetido entre empleados activos; no se rellena el indice (empleado %s)", empleado_id)


async def identificar_por_pin(pin: str) -> Any:
    """Devuelve la fila del empleado activo dueno del PIN.

    Lanza LoginNoDisponible (sin clave de indice), PinIncorrecto o PinRepetido.
    """
    indice = indice_pin(pin)
    if indice is None:
        raise LoginNoDisponible()
    pool = await get_pool()

    fila = await pool.fetchrow(
        "select * from empleados where estado = 'activo' and pin_hash is not null and pin_indice = $1",
        indice,
    )
    acierto_por_indice = (
        fila is not None and bool(await asyncio.to_thread(_coinciden, pin, [fila]))
    )

    heredados = await pool.fetch(
        "select * from empleados where estado = 'activo' and pin_hash is not null and pin_indice is null"
    )
    coincidencias = await asyncio.to_thread(_coinciden, pin, list(heredados))

    if acierto_por_indice:
        # Si ademas un heredado (sin indice) tiene el mismo PIN, no se sabe
        # quien escribe: entrar como el dueno del indice seria suplantar a
        # la otra persona. Se pide un PIN nuevo en vez de adivinar.
        if coincidencias:
            raise PinRepetido(MENSAJE_PIN_REPETIDO_LOGIN)
        return fila
    if not coincidencias:
        raise PinIncorrecto()
    if len(coincidencias) > 1:
        raise PinRepetido(MENSAJE_PIN_REPETIDO_LOGIN)
    elegido = coincidencias[0]
    await rellenar_indice(str(elegido["id"]), pin)
    return elegido
