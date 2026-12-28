"""Productos "otros" de una factura de SysCafe (entrega_items.es_bodega = false):
regla por unidad, aprendizaje de excepciones y recalculo al cambiar la lista.
Solo SQL emitido y logica de Python; el comportamiento real contra Postgres lo
cubre tests/integration/test_es_bodega_integracion.py."""

from app.models.log import EventoLog
from app.services import es_bodega
from app.services.usuarios import registrar_cambio  # noqa: F401  (importable sin ciclos)

ENTREGA = "11111111-1111-1111-1111-111111111111"


def test_unidades_de_bodega_se_comparan_sin_espacios_ni_mayusculas():
    assert es_bodega.unidad_es_de_bodega(" bulto ")
    assert es_bodega.unidad_es_de_bodega("@rroba")
    assert not es_bodega.unidad_es_de_bodega("UND")
    assert not es_bodega.unidad_es_de_bodega("")


def test_bodega_por_unidad_usa_la_unidad_y_si_falta_el_sugerido():
    assert es_bodega.bodega_por_unidad("KILO", False) is True
    assert es_bodega.bodega_por_unidad("UND", True) is False  # la unidad manda sobre lo sugerido
    assert es_bodega.bodega_por_unidad("", True) is True  # agente viejo: solo mandaba items de bodega
    assert es_bodega.bodega_por_unidad("", False) is False


async def test_recalcular_aplica_unidad_excepcion_o_entregado_solo_en_entregas_abiertas(conn):
    await es_bodega.recalcular_es_bodega(conn, " ab-1 ")
    _, sql, args = conn.sql_ejecutado("update entrega_items")[0]
    assert args == ("AB-1",)
    assert "bodega_por_unidad" in sql
    assert "cantidad_entregada > 0" in sql
    assert "productos_bodega_excepciones" in sql and "x.activo" in sql
    assert "e.origen = 'syscafe'" in sql
    # "abierta": sin items de bodega, o con alguno de bodega todavia pendiente
    assert "not exists" in sql and "cantidad_pendiente > 0" in sql
    # no toca actualizado_at: seria marcar el item como confirmado
    assert "actualizado_at" not in sql


async def test_aprender_sin_ids_no_hace_nada(conn):
    assert await es_bodega.aprender_excepciones(conn, ENTREGA, [], "op-1") == []
    assert conn.llamadas == []


async def test_aprender_sin_items_no_bodega_con_entrega_no_escribe_excepciones(conn):
    conn.responder("fetch", "update entrega_items", [])
    assert await es_bodega.aprender_excepciones(conn, ENTREGA, ["i1"], "op-1") == []
    assert conn.sql_ejecutado("productos_bodega_excepciones") == []


async def test_aprender_marca_el_item_agrega_la_excepcion_y_recalcula_las_demas(conn):
    conn.responder("fetch", "update entrega_items", [{"id": "i1", "referencia": "ab-1", "descripcion": "CLAVOS"}])
    conn.responder("fetchval", "select nombre from empleados", "Luis Perez")
    conn.responder("fetchval", "insert into productos_bodega_excepciones", "AB-1")
    aprendidas = await es_bodega.aprender_excepciones(conn, ENTREGA, ["i1"], "op-1")

    _, sql, args = conn.sql_ejecutado("set es_bodega = true")[0]
    assert "not es_bodega" in sql and "cantidad_entregada > 0" in sql
    assert args == (ENTREGA, ["i1"])

    _, sql, args = conn.sql_ejecutado("insert into productos_bodega_excepciones")[0]
    assert "'app'" in sql and "on conflict (referencia)" in sql
    assert args == ("AB-1", "CLAVOS", "Luis Perez")

    # recalcula la misma referencia en las otras entregas abiertas
    assert conn.sql_ejecutado("bodega_por_unidad")[0][2] == ("AB-1",)
    assert aprendidas == [
        {"referencia": "AB-1", "descripcion": "CLAVOS", "item_id": "i1", "nueva": True}
    ]


async def test_aprender_una_referencia_ya_activa_no_reporta_excepcion_nueva(conn):
    conn.responder("fetch", "update entrega_items", [{"id": "i1", "referencia": "AB-1", "descripcion": "CLAVOS"}])
    conn.responder("fetchval", "insert into productos_bodega_excepciones", None)  # ya estaba activa
    aprendidas = await es_bodega.aprender_excepciones(conn, ENTREGA, ["i1"], "op-1")
    assert aprendidas[0]["nueva"] is False


async def test_aprender_sin_referencia_marca_el_item_pero_no_crea_excepcion(conn):
    conn.responder("fetch", "update entrega_items", [{"id": "i1", "referencia": None, "descripcion": "X"}])
    assert await es_bodega.aprender_excepciones(conn, ENTREGA, ["i1"], "op-1") == []
    assert conn.sql_ejecutado("insert into productos_bodega_excepciones") == []


async def test_aprender_usa_el_id_del_operador_si_no_es_un_empleado(conn):
    conn.responder("fetch", "update entrega_items", [{"id": "i1", "referencia": "A", "descripcion": "X"}])
    conn.responder("fetchval", "select nombre from empleados", None)
    await es_bodega.aprender_excepciones(conn, ENTREGA, ["i1"], "supervisor")
    assert conn.sql_ejecutado("insert into productos_bodega_excepciones")[0][2][2] == "supervisor"


async def test_registrar_aprendizaje_deja_un_evento_por_referencia_nueva(pool, conn):
    await es_bodega.registrar_aprendizaje(
        [
            {"referencia": "A", "descripcion": "X", "item_id": "i1", "nueva": True},
            {"referencia": "B", "descripcion": "Y", "item_id": "i2", "nueva": False},
        ],
        entrega_id=ENTREGA,
        operador_id="op-1",
        sede_id="sede-1",
    )
    assert conn.eventos_log() == [EventoLog.EXCEPCION_BODEGA_APRENDIDA.value]
