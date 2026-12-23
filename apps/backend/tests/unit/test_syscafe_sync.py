"""Sincronizacion de facturas desde SysCafe: modelos de validacion, servicio
(`registrar_facturas`) y endpoints con token. La base es el doble de
tests/fakes.py; nada toca la red."""

from datetime import date, datetime

import pytest
from pydantic import ValidationError

from app.models.syscafe import FacturaSyscafe, LoteFacturasSyscafe
from app.services import syscafe_sync

TOKEN = {"X-Syscafe-Token": "token-syscafe-de-prueba"}


def factura(tipo="FEI", numero="0000166542", items=None, bodega="01") -> dict:
    return {
        "tipo": tipo,
        "numero": numero,
        "fecha": "2026-12-22",
        "bodega": bodega,
        "items": items if items is not None else [{"referencia": "A1", "descripcion": "ARROZ", "cantidad": 3}],
    }


@pytest.fixture(autouse=True)
def _token_syscafe(monkeypatch):
    monkeypatch.setenv("SYSCAFE_SYNC_TOKEN", "token-syscafe-de-prueba")


# --------------------------------------------------------------------------
# Modelos
# --------------------------------------------------------------------------


def test_modelo_normaliza_tipo_y_numero():
    f = FacturaSyscafe(**factura(tipo=" fei ", numero=" 0000166542 "))
    assert f.tipo == "FEI"
    assert f.numero == "166542"


def test_modelo_rechaza_tipo_vacio_numero_no_numerico_y_cantidad_no_positiva():
    with pytest.raises(ValidationError):
        FacturaSyscafe(**factura(tipo="  "))
    with pytest.raises(ValidationError):
        FacturaSyscafe(**factura(numero="12A4"))
    with pytest.raises(ValidationError):
        FacturaSyscafe(**factura(items=[{"referencia": "A", "descripcion": "X", "cantidad": 0}]))


def test_lote_acepta_maximo_500_facturas():
    LoteFacturasSyscafe(facturas=[factura() for _ in range(500)])
    with pytest.raises(ValidationError):
        LoteFacturasSyscafe(facturas=[factura() for _ in range(501)])


def test_numero_de_solo_ceros_queda_en_cero():
    assert FacturaSyscafe(**factura(numero="0000")).numero == "0"


# --------------------------------------------------------------------------
# Servicio
# --------------------------------------------------------------------------


def lote(*facturas) -> list[FacturaSyscafe]:
    return [FacturaSyscafe(**f) for f in facturas]


async def test_factura_nueva_se_inserta_con_items_en_pendiente(pool, conn):
    conn.responder("fetchval", "insert into entregas", "entrega-1")
    resultado = await syscafe_sync.registrar_facturas(pool, lote(factura()))
    assert resultado == {"creadas": 1, "existentes": 0}

    _, sql, args = conn.sql_ejecutado("insert into entregas")[0]
    assert "on conflict on constraint entregas_tipo_indicativo_numero_key do nothing" in sql
    assert "FEI" in args and "166542" in args
    assert "syscafe:FEI-166542" in args
    assert "syscafe" in args and "procesada" in args

    item = conn.sql_ejecutado("insert into entrega_items")[0]
    assert "referencia" in item[1]
    assert item[2][1:] == ("ARROZ", "A1", 3)
    assert conn.eventos_log() == ["entrega_sincronizada_syscafe"]


async def test_capturado_at_es_el_inicio_del_dia_de_la_factura(pool, conn):
    conn.responder("fetchval", "insert into entregas", "entrega-1")
    await syscafe_sync.registrar_facturas(pool, lote(factura()))
    _, _, args = conn.sql_ejecutado("insert into entregas")[0]
    fechas = [a for a in args if isinstance(a, datetime)]
    assert len(fechas) == 1
    assert fechas[0].date() == date(2026, 12, 22)
    assert (fechas[0].hour, fechas[0].minute) == (0, 0)


async def test_factura_existente_no_se_toca_ni_se_loguea(pool, conn):
    conn.responder("fetchval", "insert into entregas", None)  # on conflict do nothing
    resultado = await syscafe_sync.registrar_facturas(pool, lote(factura()))
    assert resultado == {"creadas": 0, "existentes": 1}
    assert conn.sql_ejecutado("insert into entrega_items") == []
    assert conn.eventos_log() == []


async def test_factura_sin_items_se_omite(pool, conn):
    resultado = await syscafe_sync.registrar_facturas(pool, lote(factura(items=[])))
    assert resultado == {"creadas": 0, "existentes": 0}
    assert conn.sql_ejecutado("insert into entregas") == []


async def test_sede_origen_usa_el_mapa_de_sede_duena_o_syscafe(pool, conn):
    conn.responder("fetchval", "insert into entregas", "e")
    await syscafe_sync.registrar_facturas(pool, lote(factura(tipo="FEV", numero="5")))
    _, _, args = conn.sql_ejecutado("insert into entregas")[0]
    assert "SYSCAFE" in args


async def test_latido_se_actualiza_incluso_sin_facturas(pool, conn):
    resultado = await syscafe_sync.registrar_facturas(pool, [])
    assert resultado == {"creadas": 0, "existentes": 0}
    upsert = conn.sql_ejecutado("insert into syscafe_sincronizacion")
    assert len(upsert) == 1
    assert upsert[0][2] == (0,)


async def test_latido_suma_las_facturas_recibidas(pool, conn):
    conn.responder("fetchval", "insert into entregas", "e", None)
    await syscafe_sync.registrar_facturas(pool, lote(factura(), factura(numero="7")))
    upsert = conn.sql_ejecutado("insert into syscafe_sincronizacion")
    assert upsert[0][2] == (2,)


async def test_listar_excepciones_devuelve_referencias_activas(pool, conn):
    conn.responder("fetch", "from productos_bodega_excepciones", [{"referencia": "A1"}, {"referencia": "B2"}])
    assert await syscafe_sync.listar_excepciones(pool) == ["A1", "B2"]
    assert "activo" in conn.sql_ejecutado("productos_bodega_excepciones")[0][1]


async def test_estado_sincronizacion(pool, conn):
    ahora = datetime(2026, 12, 22, 10, 0)
    conn.responder("fetchrow", "from syscafe_sincronizacion", {"ultima_revision": ahora, "documentos_recibidos": 4})
    assert await syscafe_sync.estado_sincronizacion(pool) == {"ultima_revision": ahora, "documentos_recibidos": 4}


async def test_estado_sincronizacion_sin_fila(pool, conn):
    assert await syscafe_sync.estado_sincronizacion(pool) == {"ultima_revision": None, "documentos_recibidos": 0}


# --------------------------------------------------------------------------
# Endpoints
# --------------------------------------------------------------------------


async def test_post_facturas_exige_token(cliente, pool):
    r = await cliente.post("/syscafe/facturas", json={"facturas": []})
    assert r.status_code == 401
    r = await cliente.post("/syscafe/facturas", json={"facturas": []}, headers={"X-Syscafe-Token": "malo"})
    assert r.status_code == 401


async def test_sin_token_configurado_responde_503(cliente, pool, monkeypatch):
    monkeypatch.delenv("SYSCAFE_SYNC_TOKEN")
    r = await cliente.get("/syscafe/excepciones", headers=TOKEN)
    assert r.status_code == 503


async def test_post_facturas_devuelve_conteos(cliente, pool, conn):
    conn.responder("fetchval", "insert into entregas", "e")
    r = await cliente.post("/syscafe/facturas", json={"facturas": [factura()]}, headers=TOKEN)
    assert r.status_code == 200
    assert r.json() == {"creadas": 1, "existentes": 0}


async def test_post_facturas_invalidas_dan_422(cliente, pool):
    r = await cliente.post("/syscafe/facturas", json={"facturas": [factura(numero="abc")]}, headers=TOKEN)
    assert r.status_code == 422


async def test_get_excepciones(cliente, pool, conn):
    conn.responder("fetch", "from productos_bodega_excepciones", [{"referencia": "A1"}])
    r = await cliente.get("/syscafe/excepciones", headers=TOKEN)
    assert r.status_code == 200
    assert r.json() == {"referencias": ["A1"]}


async def test_get_estado_no_exige_token(cliente, pool, conn):
    conn.responder("fetchrow", "from syscafe_sincronizacion", {"ultima_revision": None, "documentos_recibidos": 0})
    r = await cliente.get("/syscafe/estado")
    assert r.status_code == 200
    assert r.json() == {"ultima_revision": None, "documentos_recibidos": 0}
