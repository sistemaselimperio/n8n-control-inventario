"""Una entrega pre-creada por la sincronizacion de SysCafe (items pendientes) la
encuentra procesar_extraccion como ACTUALIZABLE para un bodeguero, no como
FacturacionRequerida ni como duplicado."""

from datetime import datetime, timezone

from app.models.entrega import SituacionEntrega
from app.services.duplicates import procesar_extraccion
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
