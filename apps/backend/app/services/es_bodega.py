"""Productos "de bodega" y "otros" de una factura de SysCafe.

El agente local envia TODOS los productos de cada factura. Cada item guarda dos
banderas en entrega_items:

- bodega_por_unidad: lo decide la unidad de SysCafe al crear el item (BULTO,
  KILO, LIBRA, CUARTO, ROLLO, @RROBA). No cambia despues.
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

from app.models.log import EventoLog
from app.services.logging_service import registrar_evento

# Unidades de ARTICULO que se entregan en bodega (misma lista que el agente local).
UNIDADES_BODEGA = {"BULTO", "KILO", "LIBRA", "CUARTO", "ROLLO", "@RROBA"}


def unidad_es_de_bodega(unidad: str | None) -> bool:
    return (unidad or "").strip().upper() in UNIDADES_BODEGA


def bodega_por_unidad(unidad: str | None, sugerido_bodega: bool) -> bool:
    """La unidad manda; sin unidad (agente anterior) se usa lo sugerido."""
    if (unidad or "").strip():
        return unidad_es_de_bodega(unidad)
    return sugerido_bodega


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
