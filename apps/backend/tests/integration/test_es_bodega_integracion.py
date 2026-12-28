"""Productos "otros" de SysCafe contra Postgres real: pre-creacion, aprendizaje de
excepciones, recalculo al desactivar y consultas de pendientes. Solo corre con
TEST_DATABASE_URL (base desechable)."""

import pytest

from app.models.entrega import ItemActualizacion
from app.models.syscafe import FacturaSyscafe
from app.services import syscafe_sync
from app.services.duplicates import aplicar_actualizacion_items
from app.services.es_bodega import recalcular_es_bodega

pytestmark = pytest.mark.integration

BASE = dict(operador_id="op", sede_id="sede-1", evidencia_url="https://x/f.webp", hash_evidencia="h")


def factura(numero, *items):
    return FacturaSyscafe(tipo="FEI", numero=numero, fecha="2026-12-22", items=list(items))


def it(ref, cantidad, unidad):
    return {"referencia": ref, "descripcion": f"P {ref}", "cantidad": cantidad, "unidad": unidad}


async def items_de(pg, numero):
    filas = await pg.fetch(
        """
        select i.id::text as id, i.referencia, i.es_bodega, i.cantidad_entregada, i.cantidad_pendiente
        from entrega_items i join entregas e on e.id = i.entrega_id
        where e.indicativo_numero = $1 order by i.referencia
        """,
        numero,
    )
    return {f["referencia"]: f for f in filas}


async def test_registrar_cantidad_en_un_otro_lo_pasa_a_bodega_y_aprende_la_excepcion(pg):
    await syscafe_sync.registrar_facturas(
        pg, [factura("1", it("A", 5, "BULTO"), it("T", 10, "UND")), factura("2", it("T", 3, "UND"))]
    )
    t1 = (await items_de(pg, "1"))["T"]
    assert t1["es_bodega"] is False

    entrega_id = await pg.fetchval("select id::text from entregas where indicativo_numero = '1'")
    await aplicar_actualizacion_items(entrega_id, [ItemActualizacion(id=t1["id"], entregado_hoy=4)], **BASE)

    t1 = (await items_de(pg, "1"))["T"]
    assert (t1["es_bodega"], t1["cantidad_entregada"], t1["cantidad_pendiente"]) == (True, 4, 6)
    assert (await items_de(pg, "2"))["T"]["es_bodega"] is True  # otra entrega abierta
    exc = await pg.fetchrow("select * from productos_bodega_excepciones where referencia = 'T'")
    assert exc["activo"] and exc["origen"] == "app" and exc["creado_por"] == "op"
    assert await pg.fetchval("select count(*) from logs where evento = 'excepcion_bodega_aprendida'") == 1


async def test_cantidad_cero_no_aprende(pg):
    await syscafe_sync.registrar_facturas(pg, [factura("1", it("T", 10, "UND"))])
    t = (await items_de(pg, "1"))["T"]
    entrega_id = await pg.fetchval("select id::text from entregas")
    await aplicar_actualizacion_items(entrega_id, [ItemActualizacion(id=t["id"], entregado_hoy=0)], **BASE)
    assert (await items_de(pg, "1"))["T"]["es_bodega"] is False
    assert await pg.fetchval("select count(*) from productos_bodega_excepciones") == 0


async def test_desactivar_devuelve_a_otros_salvo_lo_ya_entregado(pg):
    await syscafe_sync.registrar_facturas(
        pg, [factura("1", it("A", 5, "BULTO"), it("T", 10, "UND")), factura("2", it("T", 3, "UND"), it("B", 1, "KILO"))]
    )
    entrega1 = await pg.fetchval("select id::text from entregas where indicativo_numero = '1'")
    t1 = (await items_de(pg, "1"))["T"]
    await aplicar_actualizacion_items(entrega1, [ItemActualizacion(id=t1["id"], entregado_hoy=4)], **BASE)

    await pg.execute("update productos_bodega_excepciones set activo = false where referencia = 'T'")
    await recalcular_es_bodega(pg, "T")
    assert (await items_de(pg, "1"))["T"]["es_bodega"] is True  # ya tiene entregas registradas
    assert (await items_de(pg, "2"))["T"]["es_bodega"] is False


async def test_entrega_con_bodega_completa_no_se_reabre_al_activar_una_excepcion(pg):
    await syscafe_sync.registrar_facturas(pg, [factura("1", it("A", 2, "BULTO"), it("T", 3, "UND"))])
    entrega_id = await pg.fetchval("select id::text from entregas")
    a = (await items_de(pg, "1"))["A"]
    await aplicar_actualizacion_items(entrega_id, [ItemActualizacion(id=a["id"], entregado_hoy=2)], **BASE)
    await pg.execute("insert into productos_bodega_excepciones (referencia) values ('T')")
    await recalcular_es_bodega(pg, "T")
    assert (await items_de(pg, "1"))["T"]["es_bodega"] is False  # la entrega ya estaba completa


async def test_solo_los_items_de_bodega_cuentan_como_pendientes(pg):
    await syscafe_sync.registrar_facturas(
        pg, [factura("1", it("T", 3, "UND")), factura("2", it("A", 2, "BULTO"), it("T", 3, "UND"))]
    )
    filas = await pg.fetch(
        "select e.indicativo_numero from entregas e where exists ("
        " select 1 from entrega_items i where i.entrega_id = e.id and i.cantidad_pendiente > 0 and i.es_bodega)"
    )
    assert [f["indicativo_numero"] for f in filas] == ["2"]
