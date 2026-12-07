"""Otros nombres (`puntos.alias`) con los que el sistema contable escribe un
punto en los PDF de traslado ("BODEGA PRINCIPAL" para BV, por ejemplo). Aca
vive la normalizacion y la validacion al crear o editar desde /creador; la
resolucion contra el texto del PDF esta en pdf_traslado_bodega.sugerir_punto.

Un alias vale solo en coincidencia exacta, asi que dos puntos activos nunca
pueden compartir una misma clave (ni un alias igual al nombre de otro punto):
si pasara, el PDF quedaria como borrador por ambiguo.
"""

import re

from app.db import get_pool
from app.services.pdf_traslado_bodega import _clave, _variantes_punto, claves_alias_punto
from app.services.usuarios import DatoInvalido, RegistroNoEncontrado

MAX_ALIAS = 20
MAX_LARGO_ALIAS = 80


def normalizar_alias(alias: list[str]) -> list[str]:
    """Recorta y colapsa espacios, descarta vacios y repetidos (comparando por
    clave: sin tildes, mayusculas ni "bodega" inicial) y conserva el primer
    texto y el orden. Un alias que no deja ninguna clave utilizable se rechaza."""
    resultado: list[str] = []
    vistas: set[str] = set()
    for crudo in alias:
        texto = re.sub(r"\s+", " ", crudo or "").strip()
        if not texto:
            continue
        clave = _clave(texto)
        if not clave:
            raise DatoInvalido(f"El nombre alterno «{texto}» no es válido")
        if clave not in vistas:
            vistas.add(clave)
            resultado.append(texto)
    return resultado


async def _claves_de_otros_activos(punto_id: str | None) -> list[tuple[str, set[str]]]:
    """(nombre, claves de nombre y alias) de cada punto activo distinto de `punto_id`."""
    pool = await get_pool()
    otros = await pool.fetch(
        "select nombre, codigo, alias from puntos where activo = true and ($1::uuid is null or id <> $1::uuid)",
        punto_id,
    )
    resultado = []
    for otro in otros:
        punto = {"nombre": otro["nombre"], "codigo": otro["codigo"], "alias": otro["alias"]}
        resultado.append((otro["nombre"], _variantes_punto(punto) | claves_alias_punto(punto)))
    return resultado


async def validar_alias(alias: list[str], punto_id: str | None) -> list[str]:
    """Devuelve el alias normalizado o lanza DatoInvalido (el router responde
    409) si alguno coincide con el nombre o con otro alias de OTRO punto
    activo. `punto_id` None es un punto que aun no existe."""
    limpio = normalizar_alias(alias)
    if not limpio:
        return limpio
    otros = await _claves_de_otros_activos(punto_id)
    for texto in limpio:
        clave = _clave(texto)
        for nombre_otro, claves_otro in otros:
            if clave in claves_otro:
                raise DatoInvalido(
                    f"El nombre alterno «{texto}» ya lo usa el punto {nombre_otro}: "
                    "cada nombre debe identificar un solo punto"
                )
    return limpio


async def validar_nombre(nombre: str, codigo: str | None, punto_id: str | None) -> None:
    """Lanza DatoInvalido (409) si el nombre del punto coincide con el nombre o
    con un alias de OTRO punto activo: el nombre tambien resuelve el texto del
    PDF, y un choque deja esos traslados en borrador por ambiguos."""
    claves = _variantes_punto({"nombre": nombre, "codigo": codigo})
    for nombre_otro, claves_otro in await _claves_de_otros_activos(punto_id):
        if claves & claves_otro:
            raise DatoInvalido(
                f"El nombre «{nombre}» ya lo usa el punto {nombre_otro} (como nombre o nombre alterno): "
                "cada nombre debe identificar un solo punto"
            )


async def validar_edicion_punto(punto_id: str, cambios: dict) -> dict:
    """Valida un PATCH de punto y devuelve los cambios con el alias normalizado.

    Si cambia el nombre o se reactiva, y el punto queda activo, su nombre (y al
    reactivarlo tambien su alias actual) no puede chocar con otro punto activo.
    Lanza RegistroNoEncontrado si el punto no existe."""
    if "nombre" in cambios or cambios.get("activo") is True:
        pool = await get_pool()
        actual = await pool.fetchrow(
            "select nombre, codigo, alias, activo from puntos where id = $1::uuid", punto_id
        )
        if actual is None:
            raise RegistroNoEncontrado(punto_id)
        if cambios.get("activo", actual["activo"]):
            await validar_nombre(cambios.get("nombre", actual["nombre"]), actual["codigo"], punto_id)
            if "alias" not in cambios and not actual["activo"]:
                await validar_alias(list(actual["alias"] or []), punto_id)
    if "alias" in cambios:
        cambios = {**cambios, "alias": await validar_alias(cambios["alias"], punto_id)}
    return cambios
