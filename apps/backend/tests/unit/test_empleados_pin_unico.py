"""Unicidad del PIN entre empleados activos al crear, resetear o reactivar.

La base heredada no tiene pin_indice, asi que ademas del indice se revisa con
PBKDF2 a los activos que aun no lo tienen. El PIN y el indice nunca se
escriben en logs ni en las respuestas.
"""

import pytest

from app.services import usuarios
from app.services.auth_pin import generar_sal, hashear_pin, indice_pin
from app.services.login_pin import NOMBRE_INDICE_PIN
from tests.fakes import violacion_unica

EMPLEADO_ID = "66666666-6666-6666-6666-666666666666"
OTRO_ID = "77777777-7777-7777-7777-777777777777"
NUEVO = {"nombre": "Luis", "sede_id": "sede-1", "rol": "operador", "pin": "1234"}
MENSAJE = "Ese PIN ya lo usa otra persona, elige otro."


def heredado(pin="1234", id_=OTRO_ID):
    sal = generar_sal()
    return {"id": id_, "pin_salt": sal, "pin_hash": hashear_pin(pin, sal)}


# --------------------------------------------------------------------------
# Alta (POST /empleados)
# --------------------------------------------------------------------------


async def test_alta_guarda_el_indice_y_no_loguea_ni_el_pin_ni_el_indice(cliente, pool, conn, admin_headers):
    conn.responder("fetchval", "select exists", True)
    conn.responder("fetchrow", "insert into empleados", {"id": EMPLEADO_ID, "nombre": "Luis"})
    res = await cliente.post("/empleados", json=NUEVO, headers=admin_headers)
    assert res.status_code == 201
    sql, args = conn.sql_ejecutado("insert into empleados")[0][1:]
    assert "pin_indice" in sql
    assert indice_pin("1234") in args and "1234" not in args
    registro = str(conn.inserts_log())
    assert "1234" not in registro and indice_pin("1234") not in registro
    assert "pin_indice" not in res.text


async def test_alta_con_pin_de_otro_activo_con_indice_da_409_y_no_inserta(cliente, pool, conn, admin_headers):
    conn.responder("fetchval", "select exists", True)
    conn.responder("fetchval", "pin_indice = $1", OTRO_ID)
    res = await cliente.post("/empleados", json=NUEVO, headers=admin_headers)
    assert res.status_code == 409
    assert res.json()["detail"] == MENSAJE
    assert conn.sql_ejecutado("insert into empleados") == []


async def test_alta_con_pin_de_una_fila_heredada_da_409(cliente, pool, conn, admin_headers):
    conn.responder("fetchval", "select exists", True)
    conn.responder("fetch", "pin_indice is null", [heredado("1234")])
    res = await cliente.post("/empleados", json=NUEVO, headers=admin_headers)
    assert res.status_code == 409 and res.json()["detail"] == MENSAJE
    assert conn.sql_ejecutado("insert into empleados") == []


async def test_alta_con_filas_heredadas_de_otro_pin_pasa(cliente, pool, conn, admin_headers):
    conn.responder("fetchval", "select exists", True)
    conn.responder("fetch", "pin_indice is null", [heredado("9999")])
    conn.responder("fetchrow", "insert into empleados", {"id": EMPLEADO_ID, "nombre": "Luis"})
    res = await cliente.post("/empleados", json=NUEVO, headers=admin_headers)
    assert res.status_code == 201


async def test_alta_con_carrera_en_el_indice_unico_da_409(cliente, pool, conn, admin_headers):
    conn.responder("fetchval", "select exists", True)
    conn.responder("fetchrow", "insert into empleados", violacion_unica(NOMBRE_INDICE_PIN))
    res = await cliente.post("/empleados", json=NUEVO, headers=admin_headers)
    assert res.status_code == 409 and res.json()["detail"] == MENSAJE


async def test_alta_con_otra_violacion_unica_sigue_siendo_400(cliente, pool, conn, admin_headers):
    conn.responder("fetchval", "select exists", True)
    conn.responder("fetchrow", "insert into empleados", violacion_unica("empleados_pkey"))
    res = await cliente.post("/empleados", json=NUEVO, headers=admin_headers)
    assert res.status_code == 400


# --------------------------------------------------------------------------
# Reset de PIN (POST /empleados/{id}/pin)
# --------------------------------------------------------------------------


async def test_reset_actualiza_hash_sal_e_indice_y_excluye_a_la_misma_persona(cliente, pool, conn, admin_headers):
    conn.responder("fetchval", "update empleados", EMPLEADO_ID)
    res = await cliente.post(f"/empleados/{EMPLEADO_ID}/pin", json={"pin": "4321"}, headers=admin_headers)
    assert res.status_code == 200
    # La comprobacion de unicidad no cuenta a la propia persona.
    comprobacion = conn.sql_ejecutado("pin_indice = $1")[0]
    assert comprobacion[2] == (indice_pin("4321"), EMPLEADO_ID)
    update = conn.sql_ejecutado("update empleados")[0]
    assert "pin_indice" in update[1] and indice_pin("4321") in update[2] and "4321" not in update[2]
    assert conn.eventos_log() == ["admin_cambio"]
    registro = str(conn.inserts_log())
    assert "4321" not in registro and indice_pin("4321") not in registro


async def test_reset_con_pin_de_otro_activo_da_409_y_no_actualiza(cliente, pool, conn, admin_headers):
    conn.responder("fetchval", "pin_indice = $1", OTRO_ID)
    res = await cliente.post(f"/empleados/{EMPLEADO_ID}/pin", json={"pin": "4321"}, headers=admin_headers)
    assert res.status_code == 409 and res.json()["detail"] == MENSAJE
    assert conn.sql_ejecutado("update empleados") == []
    assert conn.eventos_log() == []


async def test_reset_con_pin_de_fila_heredada_da_409(cliente, pool, conn, admin_headers):
    conn.responder("fetch", "pin_indice is null", [heredado("4321")])
    res = await cliente.post(f"/empleados/{EMPLEADO_ID}/pin", json={"pin": "4321"}, headers=admin_headers)
    assert res.status_code == 409
    assert conn.sql_ejecutado("update empleados") == []


async def test_reset_de_empleado_inexistente_sigue_dando_404(cliente, pool, conn, admin_headers):
    res = await cliente.post(f"/empleados/{EMPLEADO_ID}/pin", json={"pin": "4321"}, headers=admin_headers)
    assert res.status_code == 404


async def test_reset_con_carrera_en_el_indice_unico_da_409(cliente, pool, conn, admin_headers):
    conn.responder("fetchval", "update empleados", violacion_unica(NOMBRE_INDICE_PIN))
    res = await cliente.post(f"/empleados/{EMPLEADO_ID}/pin", json={"pin": "4321"}, headers=admin_headers)
    assert res.status_code == 409


# --------------------------------------------------------------------------
# Reactivar (PATCH estado = activo): se rechaza con 409
# --------------------------------------------------------------------------


async def test_reactivar_con_indice_ya_usado_por_otro_activo_da_409(cliente, pool, conn, admin_headers):
    conn.responder("fetchrow", "update empleados", violacion_unica(NOMBRE_INDICE_PIN))
    res = await cliente.patch(f"/empleados/{EMPLEADO_ID}", json={"estado": "activo"}, headers=admin_headers)
    assert res.status_code == 409
    assert "PIN" in res.json()["detail"] and "reactivar" in res.json()["detail"]


async def test_reactivar_sin_choque_funciona(cliente, pool, conn, admin_headers):
    conn.responder(
        "fetchrow", "update empleados", {"id": EMPLEADO_ID, "nombre": "Luis", "estado": "activo", "pin_indice": "x"}
    )
    res = await cliente.patch(f"/empleados/{EMPLEADO_ID}", json={"estado": "activo"}, headers=admin_headers)
    assert res.status_code == 200
    assert "pin_indice" not in res.text


# --------------------------------------------------------------------------
# Las otras tablas con PIN no se tocan
# --------------------------------------------------------------------------


@pytest.mark.parametrize("tabla", ["usuarios_punto", "supervisores"])
async def test_resetear_pin_de_otras_tablas_no_usa_indice(pool, conn, tabla):
    conn.responder("fetchval", f"update {tabla}", EMPLEADO_ID)
    await usuarios.resetear_pin(tabla, EMPLEADO_ID, "4321")
    assert conn.sql_ejecutado("pin_indice") == []
    assert conn.sql_ejecutado("pin_indice is null") == []
