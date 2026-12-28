"""Excepciones de producto de bodega (/productos-bodega-excepciones): todo es
solo admin; no hay borrado, solo desactivar."""

from __future__ import annotations

from datetime import datetime, timezone

import pytest

from tests.fakes import violacion_unica
from tests.helpers import encabezado_bearer, fila_usuario_dashboard

AHORA = datetime(2026, 1, 15, 12, 0, tzinfo=timezone.utc)
RUTA = "/productos-bodega-excepciones"


def fila_excepcion(referencia="ABC123", descripcion="", activo=True) -> dict:
    return {"referencia": referencia, "descripcion": descripcion, "activo": activo, "creado_at": AHORA}


def sesion(conn, rol="admin", area="todo") -> dict[str, str]:
    fila = fila_usuario_dashboard(rol=rol, area=area, usuario="ana")
    conn.responder("fetchrow", "from usuarios_dashboard where id", fila)
    return encabezado_bearer(fila)


# --------------------------------------------------------------------------
# GET
# --------------------------------------------------------------------------


async def test_listar_incluye_inactivas_y_ordena_por_referencia(cliente, pool, conn, admin_headers):
    conn.responder("fetch", "from productos_bodega_excepciones", [fila_excepcion(), fila_excepcion("ZZ9", activo=False)])
    res = await cliente.get(RUTA, headers=admin_headers)
    assert res.status_code == 200
    assert [f["referencia"] for f in res.json()] == ["ABC123", "ZZ9"]
    sql = conn.sql_ejecutado("from productos_bodega_excepciones")[0][1]
    assert "order by referencia" in sql and "where" not in sql


async def test_listar_exige_credenciales(cliente, pool, conn):
    assert (await cliente.get(RUTA)).status_code == 401
    assert conn.llamadas == []


@pytest.mark.parametrize("rol", ["supervisor", "consulta"])
async def test_listar_da_403_a_roles_sin_admin(cliente, pool, conn, rol):
    res = await cliente.get(RUTA, headers=sesion(conn, rol))
    assert res.status_code == 403
    assert conn.sql_ejecutado("from productos_bodega_excepciones") == []


# --------------------------------------------------------------------------
# POST
# --------------------------------------------------------------------------


async def test_crear_normaliza_referencia_y_descripcion_y_registra_el_cambio(cliente, pool, conn, admin_headers):
    conn.responder("fetchrow", "insert into productos_bodega_excepciones", fila_excepcion("AB-1", "sal"))
    res = await cliente.post(RUTA, json={"referencia": "  ab-1 ", "descripcion": "  sal  "}, headers=admin_headers)
    assert res.status_code == 201
    assert res.json()["referencia"] == "AB-1"
    (_, sql, args) = conn.sql_ejecutado("insert into productos_bodega_excepciones")[0]
    # origen 'creador' y quien la creo (con el token legacy: "token")
    assert "'creador'" in sql and args == ("AB-1", "sal", "token")
    eventos = conn.eventos_log()
    assert len(eventos) == 1


async def test_crear_sin_descripcion_usa_texto_vacio(cliente, pool, conn, admin_headers):
    conn.responder("fetchrow", "insert into productos_bodega_excepciones", fila_excepcion("X1"))
    res = await cliente.post(RUTA, json={"referencia": "x1"}, headers=admin_headers)
    assert res.status_code == 201
    assert conn.sql_ejecutado("insert into productos_bodega_excepciones")[0][2] == ("X1", "", "token")


@pytest.mark.parametrize("cuerpo", [{}, {"referencia": ""}, {"referencia": "   "}, {"referencia": None}])
async def test_crear_exige_referencia(cliente, pool, conn, admin_headers, cuerpo):
    res = await cliente.post(RUTA, json=cuerpo, headers=admin_headers)
    assert res.status_code == 422
    assert conn.sql_ejecutado("insert into productos_bodega_excepciones") == []


async def test_crear_repetida_da_409_con_mensaje_claro(cliente, pool, conn, admin_headers):
    conn.responder(
        "fetchrow", "insert into productos_bodega_excepciones", violacion_unica("productos_bodega_excepciones_pkey")
    )
    res = await cliente.post(RUTA, json={"referencia": "abc123"}, headers=admin_headers)
    assert res.status_code == 409
    assert res.json()["detail"] == "La referencia ABC123 ya existe; actívala desde la lista."
    assert conn.eventos_log() == []


# --------------------------------------------------------------------------
# PATCH
# --------------------------------------------------------------------------


async def test_actualizar_desactiva_y_registra_el_cambio(cliente, pool, conn, admin_headers):
    conn.responder("fetchrow", "update productos_bodega_excepciones", fila_excepcion(activo=False))
    res = await cliente.patch(f"{RUTA}/abc123", json={"activo": False}, headers=admin_headers)
    assert res.status_code == 200 and res.json()["activo"] is False
    (_, sql, args) = conn.sql_ejecutado("update productos_bodega_excepciones")[0]
    assert "activo = $2" in sql and "descripcion" not in sql.split("where")[0]
    assert args == ("ABC123", False)
    assert len(conn.eventos_log()) == 1


async def test_crear_recalcula_los_items_de_esa_referencia_en_entregas_abiertas(cliente, pool, conn, admin_headers):
    conn.responder("fetchrow", "insert into productos_bodega_excepciones", fila_excepcion("AB-1"))
    await cliente.post(RUTA, json={"referencia": "ab-1"}, headers=admin_headers)
    assert conn.sql_ejecutado("bodega_por_unidad")[0][2] == ("AB-1",)


async def test_desactivar_devuelve_a_otros_los_items_sin_entregas_registradas(cliente, pool, conn, admin_headers):
    conn.responder("fetchrow", "update productos_bodega_excepciones", fila_excepcion(activo=False))
    await cliente.patch(f"{RUTA}/abc123", json={"activo": False}, headers=admin_headers)
    (_, sql, args) = conn.sql_ejecutado("bodega_por_unidad")[0]
    assert args == ("ABC123",)
    # la regla vigente conserva lo que ya tiene entregas registradas
    assert "i.cantidad_entregada > 0" in sql and "x.activo" in sql


async def test_cambiar_solo_la_descripcion_no_recalcula(cliente, pool, conn, admin_headers):
    conn.responder("fetchrow", "update productos_bodega_excepciones", fila_excepcion(descripcion="n"))
    await cliente.patch(f"{RUTA}/abc123", json={"descripcion": "n"}, headers=admin_headers)
    assert conn.sql_ejecutado("bodega_por_unidad") == []


async def test_actualizar_descripcion_la_recorta(cliente, pool, conn, admin_headers):
    conn.responder("fetchrow", "update productos_bodega_excepciones", fila_excepcion(descripcion="nueva"))
    res = await cliente.patch(f"{RUTA}/ABC123", json={"descripcion": "  nueva "}, headers=admin_headers)
    assert res.status_code == 200
    assert conn.sql_ejecutado("update productos_bodega_excepciones")[0][2] == ("ABC123", "nueva")


async def test_actualizar_sin_cambios_solo_lee(cliente, pool, conn, admin_headers):
    conn.responder("fetchrow", "select * from productos_bodega_excepciones", fila_excepcion())
    res = await cliente.patch(f"{RUTA}/ABC123", json={}, headers=admin_headers)
    assert res.status_code == 200
    assert conn.sql_ejecutado("update productos_bodega_excepciones") == []
    assert conn.eventos_log() == []


async def test_actualizar_inexistente_da_404(cliente, pool, conn, admin_headers):
    conn.responder("fetchrow", "update productos_bodega_excepciones", None)
    res = await cliente.patch(f"{RUTA}/NOEXISTE", json={"activo": True}, headers=admin_headers)
    assert res.status_code == 404


@pytest.mark.parametrize("metodo", ["post", "patch"])
async def test_escrituras_exigen_credenciales(cliente, pool, conn, metodo):
    ruta = RUTA if metodo == "post" else f"{RUTA}/ABC123"
    res = await cliente.request(metodo.upper(), ruta, json={"referencia": "A", "activo": True})
    assert res.status_code == 401 and conn.llamadas == []


async def test_no_hay_borrado(cliente, pool, conn, admin_headers):
    res = await cliente.delete(f"{RUTA}/ABC123", headers=admin_headers)
    assert res.status_code == 405
