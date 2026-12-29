"""Productos "de bodega" y "otros" de una factura de SysCafe.

El agente local envia TODOS los productos de cada factura. Cada item guarda dos
banderas en entrega_items:

- bodega_por_unidad: lo decide la "regla de bodega" al crear el item (unidad de
  SysCafe, grupo/subgrupo del articulo o peso en la descripcion; ver
  es_bodega_por_regla). El nombre de la columna es historico (antes solo miraba la
  unidad): hoy significa "bodega por regla" y se conserva para no migrar. No
  cambia despues.
- es_bodega: lo que cuenta de verdad. Es la regla vigente:

      es_bodega = bodega_por_unidad
                  OR la referencia esta en una excepcion activa
                  OR ya se registro una entrega (cantidad_entregada > 0)

Los items con es_bodega = false ("otros productos") no cuentan como pendientes
ni bloquean el cierre de la entrega. Cuando el bodeguero registra una cantidad
mayor a 0 sobre uno de ellos, el sistema APRENDE: el item pasa a bodega (lo que
falte queda pendiente), la referencia se agrega a productos_bodega_excepciones
(origen 'app') y se recalcula en las demas entregas abiertas. Al desactivar una
excepcion desde /creador se recalcula igual: los items sin entregas registradas
vuelven a "otros". Una entrega esta "abierta" si no tiene items de bodega o
alguno de ellos sigue pendiente; las completas no se tocan.
"""

import re

from app.models.log import EventoLog
from app.services.logging_service import registrar_evento

# Unidades de ARTICULO que se entregan en bodega (misma lista que el agente local).
UNIDADES_BODEGA = {"BULTO", "KILO", "LIBRA", "CUARTO", "ROLLO", "@RROBA"}

# Subgrupos de ARTICULO.SUBGRUPO: G3A cerdos, G3B aves, G3C ganado/lecheria, G3E peces,
# G3F sales, G3H equinos. G3D (mascotas) y G4x (fertilizantes) solo entran por peso.
SUBGRUPOS_BODEGA = {"G3A", "G3B", "G3C", "G3E", "G3F", "G3H"}
GRUPO_ANTIGUO_BODEGA = "00000003"  # grupo viejo de concentrados y sales
PESO_MINIMO_KG = 10.0

# Estas expresiones se repiten en apps/syscafe-agente/agente_entregas.py (el agente es
# autonomo, solo biblioteca estandar): si cambian aqui, cambian alla y en sus pruebas.
_P = r"(?<![A-Z0-9])"  # inicio de palabra
_F = r"(?![A-Z0-9])"  # fin de palabra
_UNIDAD_KG = r"(?:KGS?|KLS?|KILOS?|K)"
_LIQUIDO = re.compile(
    _P + r"(?:LTS?|LTR|LTRS|LITROS?|ML|CC|GALON|GALONES)" + _F
    + r"|\d\s*(?:LTS?|LTRS?|LITROS?)" + _F
)
_ACCESORIO = re.compile(_P + r"(?:VASO|MEDIDOR)" + _F)
_OBSOLETO = re.compile(r"NO\s+FACTURAR|" + _P + r"N/F" + _F + r"|" + _P + r"NO/F" + _F + r"|\*\*|ELIMINADO")
# "X 25KG", "* 40 KILOS", "X 12.5KG": el numero va justo despues de X o * (la X no puede ir pegada a letras).
_PESO_CON_X = re.compile(
    r"(?:" + _P + r"X|\*)\s*(\d{1,4}(?:[.,]\d+)?)\s*" + _UNIDAD_KG + _F
)
# Numero suelto de 2 a 4 digitos como palabra aparte ("FERTILIZANTE 50 KG"); no "NPK20 KL" ni "(1.59 KG)".
_PESO_SUELTO = re.compile(r"(?<![A-Z0-9.,])(\d{2,4})\s*(?:KGS?|KLS?|KILOS?)" + _F)


def unidad_es_de_bodega(unidad: str | None) -> bool:
    return (unidad or "").strip().upper() in UNIDADES_BODEGA


def parece_liquido(detalle: str | None) -> bool:
    return bool(_LIQUIDO.search((detalle or "").upper()))


def es_obsoleto(detalle: str | None) -> bool:
    return bool(_OBSOLETO.search((detalle or "").upper()))


def peso_en_kg(detalle: str | None) -> float | None:
    """Mayor peso en kg que declara la descripcion ("X 25KG", "* 40 KILOS", "50 KG"),
    o None si no hay uno claro. Estricto: "X 3.5 LB (1.59 KG)" no da 59 ni 1.59."""
    texto = (detalle or "").upper()
    pesos = [float(m.group(1).replace(",", ".")) for m in _PESO_CON_X.finditer(texto)]
    pesos += [float(m.group(1)) for m in _PESO_SUELTO.finditer(texto)]
    return max(pesos) if pesos else None


def es_bodega_por_regla(unidad: str | None, grupo: str | None, subgrupo: str | None, detalle: str | None) -> bool:
    """Regla de bodega: unidad O grupo/subgrupo O peso.

    1. Unidad de bodega (BULTO, KILO, LIBRA, CUARTO, ROLLO, @RROBA).
    2. Subgrupo G3A/G3B/G3C/G3E/G3F/G3H o grupo antiguo 00000003 (concentrados y sales),
       salvo liquidos y accesorios (VASO, MEDIDOR).
    3. Subgrupo G3x/G4x (o grupo G3/G4) que no sea liquido y declare >= 10 kg.
    Las reglas 2 y 3 no aplican a articulos obsoletos (NO FACTURAR, N/F, NO/F, **, ELIMINADO).
    """
    if unidad_es_de_bodega(unidad):
        return True
    grupo = (grupo or "").strip().upper()
    subgrupo = (subgrupo or "").strip().upper()
    if es_obsoleto(detalle) or parece_liquido(detalle):
        return False
    if (subgrupo in SUBGRUPOS_BODEGA or grupo == GRUPO_ANTIGUO_BODEGA) and not _ACCESORIO.search((detalle or "").upper()):
        return True
    if subgrupo[:2] in ("G3", "G4") or grupo in ("G3", "G4"):
        peso = peso_en_kg(detalle)
        return peso is not None and peso >= PESO_MINIMO_KG
    return False


def decidir_bodega_por_regla(
    unidad: str | None, grupo: str | None, subgrupo: str | None, detalle: str | None, sugerido_bodega: bool
) -> bool:
    """Valor de entrega_items.bodega_por_unidad. Si el agente no manda unidad, grupo ni
    subgrupo (version anterior, que solo enviaba items de bodega) se usa lo sugerido."""
    if any((v or "").strip() for v in (unidad, grupo, subgrupo)):
        return es_bodega_por_regla(unidad, grupo, subgrupo, detalle)
    return sugerido_bodega


def bodega_por_unidad(unidad: str | None, sugerido_bodega: bool) -> bool:
    """La unidad manda; sin unidad (agente anterior) se usa lo sugerido."""
    return decidir_bodega_por_regla(unidad, "", "", "", sugerido_bodega)


# Misma regla en el recalculo y en las consultas que la repiten.
_EXPRESION_ES_BODEGA = """(
    i.bodega_por_unidad
    or i.cantidad_entregada > 0
    or exists (
        select 1 from productos_bodega_excepciones x
        where x.activo and x.referencia = upper(btrim(i.referencia))
    )
)"""

_RECALCULAR = f"""
    update entrega_items i
    set es_bodega = {_EXPRESION_ES_BODEGA}
    from entregas e
    where e.id = i.entrega_id
      and e.origen = 'syscafe'
      and e.estado <> 'duplicado_bloqueado'
      and upper(btrim(i.referencia)) = $1
      and (
          not exists (select 1 from entrega_items b where b.entrega_id = e.id and b.es_bodega)
          or exists (
              select 1 from entrega_items b
              where b.entrega_id = e.id and b.es_bodega and b.cantidad_pendiente > 0
          )
      )
"""


def normalizar_referencia_item(referencia: str | None) -> str:
    return (referencia or "").strip().upper()


async def recalcular_es_bodega(conn, referencia: str) -> None:
    """Aplica la regla vigente a los items de esa referencia en entregas abiertas.
    No toca actualizado_at (eso marcaria el item como confirmado)."""
    await conn.execute(_RECALCULAR, normalizar_referencia_item(referencia))


async def aprender_excepciones(conn, entrega_id: str, item_ids: list[str], operador_id: str) -> list[dict]:
    """Dentro de la transaccion de aplicar_actualizacion_items: los items "otros"
    de `item_ids` con algo ya entregado pasan a bodega y su referencia se vuelve
    excepcion. Devuelve lo aprendido para registrarlo en logs tras el commit."""
    if not item_ids:
        return []
    filas = await conn.fetch(
        """
        update entrega_items
        set es_bodega = true
        where entrega_id = $1::uuid and id = any($2::uuid[])
          and not es_bodega and cantidad_entregada > 0
        returning id, referencia, descripcion
        """,
        entrega_id,
        item_ids,
    )
    if not filas:
        return []
    nombre = await conn.fetchval("select nombre from empleados where id::text = $1", operador_id)
    creado_por = nombre or operador_id
    aprendidas: list[dict] = []
    vistas: set[str] = set()
    for fila in filas:
        referencia = normalizar_referencia_item(fila["referencia"])
        if not referencia or referencia in vistas:
            continue
        vistas.add(referencia)
        insertada = await conn.fetchval(
            """
            insert into productos_bodega_excepciones (referencia, descripcion, origen, creado_por)
            values ($1, $2, 'app', $3)
            on conflict (referencia) do update
            set activo = true, origen = 'app', creado_por = excluded.creado_por, creado_at = now()
            where not productos_bodega_excepciones.activo
            returning referencia
            """,
            referencia,
            fila["descripcion"] or "",
            creado_por,
        )
        await recalcular_es_bodega(conn, referencia)
        aprendidas.append(
            {
                "referencia": referencia,
                "descripcion": fila["descripcion"] or "",
                "item_id": str(fila["id"]),
                "nueva": insertada is not None,
            }
        )
    return aprendidas


async def registrar_aprendizaje(
    aprendidas: list[dict], *, entrega_id: str, operador_id: str, sede_id: str
) -> None:
    """Evento en logs (append-only) por cada excepcion nueva o reactivada."""
    for a in aprendidas:
        if not a["nueva"]:
            continue
        await registrar_evento(
            EventoLog.EXCEPCION_BODEGA_APRENDIDA,
            entidad_tipo="producto_bodega_excepcion",
            entidad_id=a["referencia"],
            actor_id=operador_id,
            sede_id=sede_id,
            resultado="ok",
            detalle={"entrega_id": entrega_id, "item_id": a["item_id"], "descripcion": a["descripcion"]},
        )
