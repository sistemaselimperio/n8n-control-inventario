"""Flujo "SysCafe pre-crea, la foto solo confirma": encabezado sin items, la foto
nunca inserta un tipo sincronizado, foto obligatoria al entregar y el listado de
facturas pendientes de SysCafe."""

from datetime import datetime, timezone

import pytest

from app.config import get_settings
from app.models.entrega import ItemActualizacion
from app.services import duplicates
from app.services.duplicates import (
    FacturaAunNoSincronizada,
    FotoRequerida,
    aplicar_actualizacion_items,
    procesar_extraccion,
)
from app.services.vision import _ENCABEZADO_SCHEMA, extraer_encabezado_guia
from tests import respuestas_vision as r
from tests.fakes import violacion_unica
from tests.helpers import fila_item, payload_entrega

URL = "https://storage.prueba/foto.webp"
ENTREGA = "22222222-2222-2222-2222-222222222222"
KW = dict(
    hash_evidencia="hash-foto",
    sede_origen_id="sede-1",
    operador_id="operador-1",
    capturado_at=datetime(2026, 12, 22, 12, 0, tzinfo=timezone.utc),
    evidencia_url=URL,
    min_confidence=0.75,
    min_confidence_rechazo=0.35,
)

ENCABEZADO_FEI = {
    "tipo": "FEI",
    "indicativo_numero": "166542",
    "concepto": "",
    "confianza": {"tipo": 0.98, "indicativo_numero": 0.97},
}


# --------------------------------------------------------------------------
# Configuracion y sede duena
# --------------------------------------------------------------------------


def test_tipos_sincronizados_por_defecto():
    assert get_settings().syscafe_tipos_set == {"FEI", "FEV", "EDP", "FEG", "RSF"}


def test_tipos_sincronizados_se_leen_de_la_variable(monkeypatch):
    monkeypatch.setenv("SYSCAFE_TIPOS", " fei , abc ,, ")
    assert get_settings().syscafe_tipos_set == {"FEI", "ABC"}


def test_feg_y_rsf_son_de_sede_centro_y_fev_no_tiene_duena():
    assert duplicates._TIPO_SEDE_DUENA["FEG"] == "SEDE-01"
    assert duplicates._TIPO_SEDE_DUENA["RSF"] == "SEDE-01"
    assert "FEV" not in duplicates._TIPO_SEDE_DUENA


# --------------------------------------------------------------------------
# Extraccion de solo encabezado
# --------------------------------------------------------------------------


def test_esquema_de_encabezado_no_pide_items():
    props = _ENCABEZADO_SCHEMA["properties"]
    assert set(props) == {"tipo", "indicativo_numero", "concepto", "confianza"}
    assert set(props["confianza"]["properties"]) == {"tipo", "indicativo_numero"}
    assert set(_ENCABEZADO_SCHEMA["required"]) == set(props)


async def test_extraer_encabezado_usa_salida_estricta_y_devuelve_el_json(vision):
    vision.responder(ENCABEZADO_FEI)
    assert await extraer_encabezado_guia(URL) == ENCABEZADO_FEI
    (llamada,) = vision.llamadas
    formato = llamada["response_format"]["json_schema"]
    assert formato["strict"] is True
    assert "items" not in formato["schema"]["properties"]
    texto = llamada["messages"][0]["content"][1]["text"]
    assert "EXACTAMENTE el codigo" in texto  # misma regla de transcripcion del codigo impreso


# --------------------------------------------------------------------------
# procesar_extraccion: un tipo sincronizado nunca se inserta desde la foto
# --------------------------------------------------------------------------


def extraido_fei():
    return {**ENCABEZADO_FEI, "items": [], "confianza": {"tipo": 0.98, "indicativo_numero": 0.97, "items": 1.0}}


@pytest.mark.parametrize("rol", ["operador", "punto_venta", "admin", None])
async def test_tipo_sincronizado_inexistente_no_se_inserta_sea_cual_sea_el_rol(pool, conn, rol):
    if rol is not None:
        conn.responder("fetchrow", "select rol from empleados", {"rol": rol})
    conn.responder("fetchval", "select 1 from entregas", None)
    with pytest.raises(FacturaAunNoSincronizada):
        await procesar_extraccion(extraido_fei(), **KW)
    assert conn.sql_ejecutado("insert into entregas") == []


def test_mensaje_de_factura_aun_no_sincronizada():
    assert str(FacturaAunNoSincronizada("FEI 166542")) == (
        "La factura FEI 166542 todavía no llega de SysCafé. "
        "Espera un minuto e intenta de nuevo, o búscala por número."
    )


async def test_tipo_no_sincronizado_conserva_el_comportamiento_anterior(pool, conn):
    conn.responder("fetchval", "insert into entregas", "entrega-1")
    conn.responder("fetchval", "insert into entrega_items", "item-1")
    extraido = {**r.BAJA_CONFIANZA, "confianza": {"tipo": 0.9, "indicativo_numero": 0.9, "items": 0.9}}
    situacion, entrega_id, *_ = await procesar_extraccion(extraido, **KW)
    assert entrega_id == "entrega-1"


# --------------------------------------------------------------------------
# POST /entregas/procesar con encabezado
# --------------------------------------------------------------------------


def guionar_existente_fei(conn, pendientes=(3,)):
    conn.responder("fetchval", "select 1 from entregas", 1)
    conn.responder("fetchval", "insert into entregas", violacion_unica("entregas_tipo_indicativo_numero_key"))
    conn.responder(
        "fetchrow",
        "select id, tipo, indicativo_numero, es_faia, nota_general, firma_url",
        {"id": ENTREGA, "tipo": "FEI", "indicativo_numero": "166542", "es_faia": False,
         "nota_general": None, "firma_url": None},
    )
    conn.responder("fetch", "from entrega_items i", [fila_item(f"i{n}", pendiente=p) for n, p in enumerate(pendientes)])
    conn.responder("fetchrow", "select codigo from sedes", {"codigo": "SEDE-01"})


async def test_tipo_sincronizado_existente_usa_una_sola_llamada_de_encabezado(cliente, pool, conn, vision):
    guionar_existente_fei(conn)
    vision.responder(ENCABEZADO_FEI)
    res = await cliente.post("/entregas/procesar", json=payload_entrega())
    assert res.status_code == 200
    cuerpo = res.json()
    assert (cuerpo["situacion"], cuerpo["id"]) == ("actualizable", ENTREGA)
    assert [i["cantidad_pendiente"] for i in cuerpo["items"]] == [3]
    assert len(vision.llamadas) == 1
    assert "items" not in vision.llamadas[0]["response_format"]["json_schema"]["schema"]["properties"]


async def test_tipo_sincronizado_inexistente_da_422_con_mensaje(cliente, pool, conn, vision):
    conn.responder("fetchval", "select 1 from entregas", None)
    vision.responder(ENCABEZADO_FEI)
    res = await cliente.post("/entregas/procesar", json=payload_entrega())
    assert res.status_code == 422
    assert res.json()["detail"] == (
        "La factura FEI 166542 todavía no llega de SysCafé. "
        "Espera un minuto e intenta de nuevo, o búscala por número."
    )
    assert len(vision.llamadas) == 1
    assert conn.sql_ejecutado("insert into entregas") == []


async def test_tipo_no_sincronizado_inexistente_hace_la_lectura_completa(cliente, pool, conn, vision):
    conn.responder("fetchval", "select 1 from entregas", None)
    conn.responder("fetchval", "insert into entregas", ENTREGA)
    conn.responder("fetchval", "insert into entrega_items", "i1")
    conn.responder("fetchrow", "select codigo from sedes", {"codigo": "SEDE-01"})
    vision.responder({**r.ALTA_CONFIANZA, "tipo": "FV1"})
    res = await cliente.post("/entregas/procesar", json=payload_entrega())
    assert res.status_code == 201
    assert len(vision.llamadas) == 2  # encabezado + lectura completa
    assert res.json()["items"][0]["cantidad_pendiente"] == 3


async def test_tipo_no_sincronizado_existente_no_vuelve_a_leer_items(cliente, pool, conn, vision):
    guionar_existente_fei(conn)
    vision.responder({**r.ALTA_CONFIANZA, "tipo": "FV1"})
    res = await cliente.post("/entregas/procesar", json=payload_entrega())
    assert res.status_code == 200
    assert len(vision.llamadas) == 1


async def test_encabezado_ilegible_se_rechaza(cliente, pool, conn, vision):
    vision.responder(r.ILEGIBLE)
    res = await cliente.post("/entregas/procesar", json=payload_entrega())
    assert res.status_code == 422
    assert "No se pudo leer el documento" in res.json()["detail"]


# --------------------------------------------------------------------------
# aplicar_actualizacion_items: foto obligatoria en entregas de SysCafe
# --------------------------------------------------------------------------

BASE = dict(operador_id="operador-1", sede_id="sede-1")


def item(**campos) -> ItemActualizacion:
    return ItemActualizacion(id="item-1", **campos)


def preparar_syscafe(conn, origen="syscafe"):
    conn.responder("fetchval", "select origen from entregas", origen)
    conn.responder("fetchrow", "update entrega_items", {"id": "item-1"})
    conn.responder("fetch", "from entrega_items i", [fila_item(pendiente=1, entregada=2)])


async def test_syscafe_sin_foto_no_confirma_entregas(pool, conn):
    preparar_syscafe(conn)
    with pytest.raises(FotoRequerida):
        await aplicar_actualizacion_items(ENTREGA, [item(entregado_hoy=2)], **BASE)
    assert conn.sql_ejecutado("update entrega_items") == []


async def test_syscafe_con_foto_confirma_y_guarda_la_primera_como_de_creacion(pool, conn):
    preparar_syscafe(conn)
    await aplicar_actualizacion_items(
        ENTREGA, [item(entregado_hoy=2)], evidencia_url=URL, hash_evidencia="h-1", **BASE
    )
    _, sql, args = conn.sql_ejecutado("evidencia_url = $2, hash_evidencia = $3")[0]
    assert "evidencia_creacion_url = coalesce(evidencia_creacion_url, $2)" in sql
    assert args == (ENTREGA, URL, "h-1")


async def test_syscafe_primera_foto_fija_la_hora_de_captura(pool, conn):
    # La entrega pre-creada desde SysCafe solo trae la fecha (00:00); la hora
    # que se muestra debe ser la de la primera foto del bodeguero.
    preparar_syscafe(conn)
    await aplicar_actualizacion_items(
        ENTREGA, [item(entregado_hoy=2)], evidencia_url=URL, hash_evidencia="h-1", **BASE
    )
    _, sql, _ = conn.sql_ejecutado("evidencia_url = $2, hash_evidencia = $3")[0]
    assert "when evidencia_creacion_url is null and origen = 'syscafe' then now()" in sql


async def test_syscafe_solo_nota_o_firma_no_exige_foto(pool, conn):
    preparar_syscafe(conn)
    await aplicar_actualizacion_items(ENTREGA, [item(nota="llego danado")], **BASE)
    await aplicar_actualizacion_items(ENTREGA, [], nota_general="ok", **BASE)


async def test_syscafe_entregado_hoy_cero_no_exige_foto(pool, conn):
    preparar_syscafe(conn)
    await aplicar_actualizacion_items(ENTREGA, [item(entregado_hoy=0, nota="x")], **BASE)


async def test_syscafe_correccion_del_dashboard_no_exige_foto(pool, conn):
    preparar_syscafe(conn)
    await aplicar_actualizacion_items(
        ENTREGA, [item(entregado_hoy=2)], operador_id="dashboard:ana", sede_id="dashboard"
    )


async def test_syscafe_cantidad_entregada_que_sube_exige_foto(pool, conn):
    preparar_syscafe(conn)
    conn.responder(
        "fetch", "select id, cantidad_entregada, cantidad_pendiente from entrega_items",
        [{"id": "item-1", "cantidad_entregada": 1, "cantidad_pendiente": 4}],
    )
    with pytest.raises(FotoRequerida):
        await aplicar_actualizacion_items(ENTREGA, [item(cantidad_entregada=3)], **BASE)


async def test_entrega_de_la_app_conserva_el_comportamiento(pool, conn):
    preparar_syscafe(conn, origen="app")
    await aplicar_actualizacion_items(ENTREGA, [item(entregado_hoy=2)], **BASE)


# --------------------------------------------------------------------------
# GET /entregas/pendientes-syscafe
# --------------------------------------------------------------------------


def fila_pendiente(numero="166542", tipo="FEI"):
    return {
        "id": ENTREGA,
        "tipo": tipo,
        "indicativo_numero": numero,
        "capturado_at": datetime(2026, 12, 22, 5, 0, tzinfo=timezone.utc),
        "total_pendiente": 7,
        "n_items": 2,
        "primer_item": "75936  SAL BLANCA",
        "sin_bodega": False,
    }


async def test_pendientes_syscafe_lista_sin_filtro(cliente, pool, conn):
    conn.responder("fetch", "e.origen = 'syscafe'", [fila_pendiente()])
    res = await cliente.get("/entregas/pendientes-syscafe")
    assert res.status_code == 200
    (fila,) = res.json()
    assert fila["id"] == ENTREGA
    assert fila["tipo"] == "FEI" and fila["indicativo_numero"] == "166542"
    assert (fila["total_pendiente"], fila["n_items"]) == (7, 2)
    assert fila["primer_item"] == "75936  SAL BLANCA"
    assert set(fila) == {
        "id", "tipo", "indicativo_numero", "capturado_at", "total_pendiente", "n_items", "primer_item", "sin_bodega",
    }
    (_, sql, args) = conn.sql_ejecutado("e.origen = 'syscafe'")[0]
    # Solo cuentan los productos de bodega; los "otros" no suman ni abren la factura...
    assert "sum(i.cantidad_pendiente) filter (where i.es_bodega) > 0" in sql
    assert "order by e.capturado_at desc, e.procesado_at desc nulls last, e.id desc" in sql
    assert args[-1] == 50


@pytest.mark.parametrize(
    "q, esperado",
    [
        ("1665", ("", "1665")),
        ("FEI 1665", ("FEI", "1665")),
        ("fei-1665", ("FEI", "1665")),
        ("FEI", ("FEI", "")),
    ],
)
async def test_pendientes_syscafe_filtra_por_numero_o_tipo_y_numero(cliente, pool, conn, q, esperado):
    conn.responder("fetch", "e.origen = 'syscafe'", [])
    res = await cliente.get("/entregas/pendientes-syscafe", params={"q": q})
    assert res.status_code == 200 and res.json() == []
    (_, _, args) = conn.sql_ejecutado("e.origen = 'syscafe'")[0]
    assert args[:2] == esperado


async def test_pendientes_syscafe_topa_el_limite_en_100(cliente, pool, conn):
    conn.responder("fetch", "e.origen = 'syscafe'", [])
    await cliente.get("/entregas/pendientes-syscafe", params={"limite": 5000})
    (_, _, args) = conn.sql_ejecutado("e.origen = 'syscafe'")[0]
    assert args[-1] == 100


async def test_pendientes_syscafe_texto_raro_no_devuelve_nada_sin_consultar(cliente, pool, conn):
    res = await cliente.get("/entregas/pendientes-syscafe", params={"q": "%; drop"})
    assert res.status_code == 200 and res.json() == []
    assert conn.sql_ejecutado("e.origen = 'syscafe'") == []


async def test_pendientes_syscafe_solo_lista_sin_bodega_cuando_se_busca(cliente, pool, conn):
    """Sin busqueda la lista no se inunda con facturas sin productos de bodega; al
    buscar por numero se pueden encontrar para registrar alguno de sus productos."""
    conn.responder("fetch", "e.origen = 'syscafe'", [])
    await cliente.get("/entregas/pendientes-syscafe")
    await cliente.get("/entregas/pendientes-syscafe", params={"q": "1665"})
    sin_busqueda, con_busqueda = (c[2][:2] for c in conn.sql_ejecutado("e.origen = 'syscafe'"))
    sql = conn.sql_ejecutado("e.origen = 'syscafe'")[0][1]
    assert "not bool_or(i.es_bodega)" in sql and "$1::text <> '' or $2::text <> ''" in sql
    assert sin_busqueda == ("", "") and con_busqueda == ("", "1665")
