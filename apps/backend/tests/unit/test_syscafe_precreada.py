"""Una entrega pre-creada por la sincronizacion de SysCafe (items pendientes) la
encuentra procesar_extraccion como ACTUALIZABLE para un bodeguero, no como
FacturacionRequerida ni como duplicado."""

from datetime import datetime, timezone

from app.models.entrega import SituacionEntrega
from app.services.duplicates import EntregaDuplicada, procesar_extraccion
from tests.fakes import violacion_unica
from tests.helpers import fila_item

KW = dict(
    hash_evidencia="hash-foto",
    sede_origen_id="sede-1",
    operador_id="operador-1",
    capturado_at=datetime(2026, 12, 22, 12, 0, tzinfo=timezone.utc),
    evidencia_url="https://storage.prueba/foto.webp",
    min_confidence=0.75,
    min_confidence_rechazo=0.35,
)


async def test_entrega_precreada_por_syscafe_es_actualizable_para_bodega(pool, conn):
    conn.responder("fetchrow", "select rol from empleados", {"rol": "operador"})
    conn.responder("fetchval", "select 1 from entregas", 1)  # ya existe
    conn.responder("fetchval", "insert into entregas", violacion_unica("entregas_tipo_indicativo_numero_key"))
    conn.responder(
        "fetchrow",
        "select id, tipo, indicativo_numero, es_faia, nota_general, firma_url",
        {"id": "e-1", "tipo": "FEI", "indicativo_numero": "166542", "es_faia": False, "nota_general": None, "firma_url": None},
    )
    conn.responder("fetch", "from entrega_items i", [fila_item("i1", pendiente=3)])

    extraido = {
        "tipo": "FEI",
        "indicativo_numero": "166542",
        "items": [],
        "confianza": {"tipo": 0.95, "indicativo_numero": 0.95, "items": 0.9},
    }
    situacion, entrega_id, items, *_ = await procesar_extraccion(extraido, **KW)
    assert situacion is SituacionEntrega.ACTUALIZABLE
    assert entrega_id == "e-1"
    assert [i.cantidad_pendiente for i in items] == [3]


# --------------------------------------------------------------------------
# "Otros productos": no cuentan como pendientes ni para el anti-duplicado
# --------------------------------------------------------------------------

import pytest  # noqa: E402

EXTRAIDO = {
    "tipo": "FEI",
    "indicativo_numero": "166542",
    "items": [],
    "confianza": {"tipo": 0.95, "indicativo_numero": 0.95, "items": 0.9},
}


def _entrega_existente(conn, *items):
    conn.responder("fetchrow", "select rol from empleados", {"rol": "operador"})
    conn.responder("fetchval", "select 1 from entregas", 1)
    conn.responder("fetchval", "insert into entregas", violacion_unica("entregas_tipo_indicativo_numero_key"))
    conn.responder(
        "fetchrow",
        "select id, tipo, indicativo_numero, es_faia, nota_general, firma_url",
        {"id": "e-1", "tipo": "FEI", "indicativo_numero": "166542", "es_faia": False, "nota_general": None, "firma_url": None},
    )
    conn.responder("fetch", "from entrega_items i", list(items))


async def test_bodega_completa_con_otros_sin_tocar_es_duplicado(pool, conn):
    _entrega_existente(conn, fila_item("i1", pendiente=0, entregada=3), fila_item("i2", pendiente=5, es_bodega=False))
    with pytest.raises(EntregaDuplicada):
        await procesar_extraccion(EXTRAIDO, **KW)


async def test_bodega_con_pendiente_es_actualizable_aunque_otros_esten_en_cero(pool, conn):
    _entrega_existente(conn, fila_item("i1", pendiente=2), fila_item("i2", pendiente=0, es_bodega=False))
    situacion, _, items, *_ = await procesar_extraccion(EXTRAIDO, **KW)
    assert situacion is SituacionEntrega.ACTUALIZABLE
    assert [i.es_bodega for i in items] == [True, False]


async def test_entrega_sin_productos_de_bodega_es_actualizable_no_duplicada(pool, conn):
    _entrega_existente(conn, fila_item("i1", pendiente=5, es_bodega=False), fila_item("i2", pendiente=0, es_bodega=False))
    situacion, entrega_id, items, *_ = await procesar_extraccion(EXTRAIDO, **KW)
    assert situacion is SituacionEntrega.ACTUALIZABLE and entrega_id == "e-1"
    assert not any(i.es_bodega for i in items)
