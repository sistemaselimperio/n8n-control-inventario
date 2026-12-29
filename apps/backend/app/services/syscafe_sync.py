"""Sincronizacion de facturas desde SysCafe.

Un agente local (apps/syscafe-agente) lee el sistema contable en modo solo
lectura y envia todas las facturas nuevas con todos sus productos. Aqui se
pre-crean como entregas pendientes, de modo que la foto del bodeguero
(procesar_extraccion en duplicates.py) las encuentre como "actualizable".
Los productos que no son de bodega (ver es_bodega.py) se guardan con
es_bodega = false: no cuentan como pendientes. Nunca se pisa una entrega
existente: el avance del operador manda."""

from datetime import date, datetime, time, timedelta, timezone

from app.models.log import EventoLog
from app.models.syscafe import FacturaSyscafe
from app.services.duplicates import _TIPO_SEDE_DUENA
from app.services.es_bodega import decidir_bodega_por_regla, normalizar_referencia_item
from app.services.logging_service import registrar_evento

# Colombia no tiene horario de verano: un desfase fijo evita depender de tzdata.
_BOGOTA = timezone(timedelta(hours=-5))

_SEDE_SIN_DUENA = "SYSCAFE"
_ACTOR = "syscafe"


def _inicio_del_dia(fecha: date) -> datetime:
    return datetime.combine(fecha, time.min, tzinfo=_BOGOTA)


async def _sede_origen(conn, tipo: str) -> str:
    """sedes.id de la sede duena del tipo (igual que guarda la app movil en
    sede_origen_id); si no hay sede duena o no existe, el codigo/'SYSCAFE'."""
    codigo = _TIPO_SEDE_DUENA.get(tipo)
    if codigo is None:
        return _SEDE_SIN_DUENA
    sede_id = await conn.fetchval("select id::text from sedes where codigo = $1", codigo)
    return sede_id or codigo


async def _registrar_factura(conn, factura: FacturaSyscafe, excepciones: set[str]) -> str | None:
    """Inserta la entrega y sus items en una transaccion. Devuelve el id, o
    None si el documento ya existia (no se toca nada)."""
    sede_origen = await _sede_origen(conn, factura.tipo)
    async with conn.transaction():
        entrega_id = await conn.fetchval(
            """
            insert into entregas (
                tipo, indicativo_numero, hash_evidencia, sede_origen_id, estado,
                evidencia_url, operador_id, capturado_at, procesado_at,
                origen, syscafe_bodega
            ) values ($1, $2, $3, $4, $5, '', $6, $7, now(), $8, $9)
            on conflict on constraint entregas_tipo_indicativo_numero_key do nothing
            returning id
            """,
            factura.tipo,
            factura.numero,
            f"syscafe:{factura.tipo}-{factura.numero}",
            sede_origen,
            "procesada",
            _ACTOR,
            _inicio_del_dia(factura.fecha),
            "syscafe",
            factura.bodega,
        )
        if entrega_id is None:
            return None
        items_bodega = 0
        for item in factura.items:
            por_unidad = decidir_bodega_por_regla(
                item.unidad, item.grupo, item.subgrupo, item.descripcion, item.sugerido_bodega
            )
            es_bodega = por_unidad or normalizar_referencia_item(item.referencia) in excepciones
            items_bodega += es_bodega
            await conn.execute(
                """
                insert into entrega_items (
                    entrega_id, descripcion, referencia, cantidad_entregada, cantidad_pendiente,
                    bodega_por_unidad, es_bodega
                )
                values ($1, $2, $3, 0, $4, $5, $6)
                """,
                entrega_id,
                item.descripcion,
                item.referencia,
                item.cantidad,
                por_unidad,
                es_bodega,
            )
    await registrar_evento(
        EventoLog.ENTREGA_SINCRONIZADA_SYSCAFE,
        entidad_tipo="entrega",
        entidad_id=str(entrega_id),
        actor_id=_ACTOR,
        sede_id=sede_origen,
        resultado="ok",
        detalle={
            "tipo": factura.tipo,
            "indicativo_numero": factura.numero,
            "items": len(factura.items),
            "items_bodega": items_bodega,
        },
    )
    return str(entrega_id)


async def registrar_facturas(pool, facturas: list[FacturaSyscafe]) -> dict:
    """Pre-crea las entregas pendientes y actualiza el latido del agente (tambien
    con una lista vacia). Devuelve {creadas, existentes}."""
    creadas = existentes = 0
    async with pool.acquire() as conn:
        excepciones = {
            f["referencia"]
            for f in await conn.fetch("select referencia from productos_bodega_excepciones where activo")
        }
        for factura in facturas:
            if not factura.items:
                continue
            if await _registrar_factura(conn, factura, excepciones) is None:
                existentes += 1
            else:
                creadas += 1
        await conn.execute(
            """
            insert into syscafe_sincronizacion (id, ultima_revision, documentos_recibidos)
            values (1, now(), $1)
            on conflict (id) do update
            set ultima_revision = now(),
                documentos_recibidos = syscafe_sincronizacion.documentos_recibidos + excluded.documentos_recibidos
            """,
            len(facturas),
        )
    return {"creadas": creadas, "existentes": existentes}


async def listar_excepciones(pool) -> list[str]:
    filas = await pool.fetch(
        "select referencia from productos_bodega_excepciones where activo order by referencia"
    )
    return [f["referencia"] for f in filas]


async def estado_sincronizacion(pool) -> dict:
    fila = await pool.fetchrow(
        "select ultima_revision, documentos_recibidos from syscafe_sincronizacion where id = 1"
    )
    if fila is None:
        return {"ultima_revision": None, "documentos_recibidos": 0}
    return {"ultima_revision": fila["ultima_revision"], "documentos_recibidos": fila["documentos_recibidos"]}
