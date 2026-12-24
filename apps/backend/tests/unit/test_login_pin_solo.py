"""Login solo con PIN: POST /auth/pin/solo, indice HMAC (pin_indice), respaldo
para filas heredadas sin indice, limite de intentos y relleno del indice desde
el endpoint viejo POST /auth/pin.

Ninguna prueba abre una conexion real: la base se guiona con FakeConn.
"""

import pytest

from app.config import get_settings
from app.services.auth_pin import generar_sal, hashear_pin, indice_pin
from app.services.limite_intentos import limitador_pin
from app.services.login_pin import NOMBRE_INDICE_PIN
from tests.fakes import violacion_unica

ANA = "33333333-3333-3333-3333-333333333333"
LUIS = "44444444-4444-4444-4444-444444444444"
RUTA = "/auth/pin/solo"


@pytest.fixture(autouse=True)
def _limitador_limpio():
    """El limitador vive en memoria del proceso: cada test arranca sin fallos."""
    limitador_pin.limpiar()
    yield
    limitador_pin.limpiar()


def fila(pin="1234", id_=ANA, nombre="Ana Bodega", con_indice=True, **extra):
    sal = generar_sal()
    datos = {
        "id": id_,
        "nombre": nombre,
        "sede_id": "sede-1",
        "rol": "operador",
        "estado": "activo",
        "pin_salt": sal,
        "pin_hash": hashear_pin(pin, sal),
        "pin_indice": indice_pin(pin) if con_indice else None,
    }
    datos.update(extra)
    return datos


def cuerpo(res):
    return res.json()


# --------------------------------------------------------------------------
# Indice HMAC
# --------------------------------------------------------------------------


def test_el_indice_es_hmac_hex_determinista_y_no_contiene_el_pin():
    a = indice_pin("1234")
    assert a == indice_pin("1234")
    assert a != indice_pin("1235")
    assert len(a) == 64 and int(a, 16) >= 0
    assert "1234" not in a


def test_el_indice_usa_pin_indice_secret_y_cambia_con_el_secreto(monkeypatch):
    base = indice_pin("1234")
    monkeypatch.setenv("PIN_INDICE_SECRET", "otro-secreto")
    get_settings.cache_clear()
    assert indice_pin("1234") != base


def test_sin_pin_indice_secret_usa_un_secreto_del_servidor_ya_existente(monkeypatch):
    monkeypatch.delenv("PIN_INDICE_SECRET", raising=False)
    get_settings.cache_clear()
    assert indice_pin("1234") is not None  # conftest define DASHBOARD_SESSION_SECRET y ADMIN_DELETE_TOKEN


def test_sin_ningun_secreto_no_hay_indice(monkeypatch):
    for nombre in ("PIN_INDICE_SECRET", "DASHBOARD_SESSION_SECRET", "ADMIN_DELETE_TOKEN"):
        monkeypatch.delenv(nombre, raising=False)
    get_settings.cache_clear()
    assert indice_pin("1234") is None


async def test_sin_secreto_el_login_solo_responde_503_sin_consultar(cliente, pool, conn, monkeypatch):
    for nombre in ("PIN_INDICE_SECRET", "DASHBOARD_SESSION_SECRET", "ADMIN_DELETE_TOKEN"):
        monkeypatch.delenv(nombre, raising=False)
    get_settings.cache_clear()
    res = await cliente.post(RUTA, json={"pin": "1234"})
    assert res.status_code == 503
    assert conn.llamadas == []


# --------------------------------------------------------------------------
# POST /auth/pin/solo
# --------------------------------------------------------------------------


async def test_login_por_indice_identifica_a_la_persona_sin_escanear(cliente, pool, conn):
    conn.responder("fetchrow", "pin_indice = $1", fila("1234"))
    res = await cliente.post(RUTA, json={"pin": "1234"})
    assert res.status_code == 200
    assert cuerpo(res) == {"id": ANA, "nombre": "Ana Bodega", "sede_id": "sede-1", "rol": "operador"}
    assert "pin_hash" not in res.text and "pin_salt" not in res.text and "pin_indice" not in res.text
    # La busqueda va por el indice; los PBKDF2 extra solo alcanzan a los
    # heredados sin indice (para no confundir a dos personas con el mismo PIN).
    _, sql, args = conn.llamadas[0]
    assert "estado = 'activo'" in sql and args == (indice_pin("1234"),)
    assert "pin_indice is null" in conn.llamadas[1][1]  # nunca se recorre a los que ya tienen indice


async def test_pin_incorrecto_da_401(cliente, pool, conn):
    res = await cliente.post(RUTA, json={"pin": "9999"})
    assert res.status_code == 401
    assert cuerpo(res)["detail"] == "PIN incorrecto"


@pytest.mark.parametrize("pin", ["12", "1234567", "abcd", ""])
async def test_formato_invalido_da_422_sin_consultar(cliente, pool, conn, pin):
    res = await cliente.post(RUTA, json={"pin": pin})
    assert res.status_code == 422
    assert conn.llamadas == []


async def test_fila_heredada_sin_indice_entra_por_respaldo_y_rellena_el_indice(cliente, pool, conn):
    conn.responder("fetch", "pin_indice is null", [fila("1234", con_indice=False)])
    res = await cliente.post(RUTA, json={"pin": "1234"})
    assert res.status_code == 200 and cuerpo(res)["id"] == ANA
    sql_respaldo = conn.sql_ejecutado("pin_indice is null")[0][1]
    assert "estado = 'activo'" in sql_respaldo and "pin_hash is not null" in sql_respaldo
    relleno = conn.sql_ejecutado("update empleados set pin_indice")
    assert len(relleno) == 1
    assert relleno[0][2] == (ANA, indice_pin("1234"))


async def test_indice_de_a_no_deja_entrar_a_b_heredado_con_el_mismo_pin(cliente, pool, conn):
    """A ya tiene indice para 1234 y B (heredado, sin indice) tiene el mismo PIN:
    B no debe entrar como A. Se responde 409 pin_repetido."""
    conn.responder("fetchrow", "pin_indice = $1", fila("1234", id_=ANA, nombre="Ana"))
    conn.responder("fetch", "pin_indice is null", [fila("1234", id_=LUIS, nombre="Luis", con_indice=False)])
    res = await cliente.post(RUTA, json={"pin": "1234"})
    assert res.status_code == 409 and cuerpo(res)["code"] == "pin_repetido"
    assert "Ana" not in res.text


async def test_acierto_por_indice_con_heredados_de_otro_pin_entra(cliente, pool, conn):
    conn.responder("fetchrow", "pin_indice = $1", fila("1234"))
    conn.responder("fetch", "pin_indice is null", [fila("9999", id_=LUIS, nombre="Luis", con_indice=False)])
    res = await cliente.post(RUTA, json={"pin": "1234"})
    assert res.status_code == 200 and cuerpo(res)["id"] == ANA


async def test_respaldo_sin_coincidencia_da_401_y_no_rellena(cliente, pool, conn):
    conn.responder("fetch", "pin_indice is null", [fila("1111", con_indice=False)])
    res = await cliente.post(RUTA, json={"pin": "2222"})
    assert res.status_code == 401
    assert conn.sql_ejecutado("update empleados set pin_indice") == []


async def test_relleno_que_choca_con_otro_activo_da_409_pin_repetido(cliente, pool, conn):
    conn.responder("fetch", "pin_indice is null", [fila("1234", con_indice=False)])
    conn.responder("execute", "update empleados set pin_indice", violacion_unica(NOMBRE_INDICE_PIN))
    res = await cliente.post(RUTA, json={"pin": "1234"})
    assert res.status_code == 409
    assert cuerpo(res)["code"] == "pin_repetido"
    assert cuerpo(res)["detail"] == "Tu PIN lo tiene otra persona. Pide a un administrador un PIN nuevo."


async def test_dos_filas_heredadas_con_el_mismo_pin_dan_409_pin_repetido(cliente, pool, conn):
    conn.responder(
        "fetch",
        "pin_indice is null",
        [fila("1234", con_indice=False), fila("1234", id_=LUIS, nombre="Luis", con_indice=False)],
    )
    res = await cliente.post(RUTA, json={"pin": "1234"})
    assert res.status_code == 409 and cuerpo(res)["code"] == "pin_repetido"
    assert conn.sql_ejecutado("update empleados set pin_indice") == []


# --------------------------------------------------------------------------
# Limite de intentos
# --------------------------------------------------------------------------


async def test_diez_fallos_bloquean_aun_con_el_pin_correcto(cliente, pool, conn):
    for _ in range(10):
        assert (await cliente.post(RUTA, json={"pin": "9999"})).status_code == 401
    conn.responder("fetchrow", "pin_indice = $1", fila("1234"))
    antes = len(conn.llamadas)
    res = await cliente.post(RUTA, json={"pin": "1234"})
    assert res.status_code == 429
    assert cuerpo(res) == {"detail": "Demasiados intentos. Espera unos minutos.", "code": "demasiados_intentos"}
    assert int(res.headers["retry-after"]) > 0
    assert len(conn.llamadas) == antes  # bloqueado antes de tocar la base


async def test_un_login_exitoso_reinicia_el_contador(cliente, pool, conn):
    for _ in range(9):
        assert (await cliente.post(RUTA, json={"pin": "9999"})).status_code == 401
    conn.responder("fetchrow", "pin_indice = $1", fila("1234"))
    assert (await cliente.post(RUTA, json={"pin": "1234"})).status_code == 200
    conn.responder("fetchrow", "pin_indice = $1", None)
    for _ in range(9):
        assert (await cliente.post(RUTA, json={"pin": "9999"})).status_code == 401


async def test_el_contador_es_por_ip_y_usa_el_ultimo_salto_de_x_forwarded_for(cliente, pool, conn):
    # Traefik AGREGA al final la IP que vio: el ultimo salto es el confiable.
    atacante = {"X-Forwarded-For": "1.1.1.1, 9.9.9.9"}
    for _ in range(10):
        await cliente.post(RUTA, json={"pin": "9999"}, headers=atacante)
    assert (await cliente.post(RUTA, json={"pin": "9999"}, headers=atacante)).status_code == 429
    # Otra IP real (otro ultimo salto) no se ve afectada.
    otra = await cliente.post(RUTA, json={"pin": "9999"}, headers={"X-Forwarded-For": "1.1.1.1, 8.8.8.8"})
    assert otra.status_code == 401
    # Y sin la cabecera se usa la IP directa, tambien distinta.
    assert (await cliente.post(RUTA, json={"pin": "9999"})).status_code == 401


async def test_un_primer_salto_falso_no_evade_el_limite(cliente, pool, conn):
    # El primer valor lo controla el cliente: cambiarlo en cada peticion no
    # debe reiniciar el contador de la misma IP real (ultimo salto).
    for i in range(10):
        res = await cliente.post(RUTA, json={"pin": "9999"}, headers={"X-Forwarded-For": f"10.0.0.{i}, 9.9.9.9"})
        assert res.status_code == 401
    falso = await cliente.post(RUTA, json={"pin": "9999"}, headers={"X-Forwarded-For": "6.6.6.6, 9.9.9.9"})
    assert falso.status_code == 429


async def test_xff_con_saltos_vacios_usa_el_ultimo_no_vacio(cliente, pool, conn):
    cab = {"X-Forwarded-For": "1.1.1.1, 9.9.9.9, "}
    for _ in range(10):
        await cliente.post(RUTA, json={"pin": "9999"}, headers=cab)
    assert (await cliente.post(RUTA, json={"pin": "9999"}, headers={"X-Forwarded-For": "9.9.9.9"})).status_code == 429


def test_el_limitador_libera_al_pasar_la_ventana():
    ahora = [1000.0]
    from app.services.limite_intentos import LimitadorIntentos

    lim = LimitadorIntentos(max_fallos=3, ventana_segundos=300, reloj=lambda: ahora[0])
    for _ in range(3):
        lim.registrar_fallo("ip")
    assert lim.segundos_de_espera("ip") > 0
    ahora[0] += 301
    assert lim.segundos_de_espera("ip") == 0
    # Fallos viejos no cuentan: hacen falta 3 nuevos para volver a bloquear.
    lim.registrar_fallo("ip")
    assert lim.segundos_de_espera("ip") == 0


def test_el_limitador_reinicia_por_clave():
    from app.services.limite_intentos import LimitadorIntentos

    lim = LimitadorIntentos(max_fallos=2, ventana_segundos=60, reloj=lambda: 0.0)
    lim.registrar_fallo("a")
    lim.registrar_fallo("a")
    lim.registrar_fallo("b")
    assert lim.segundos_de_espera("a") > 0
    lim.reiniciar("a")
    assert lim.segundos_de_espera("a") == 0
    assert lim.segundos_de_espera("b") == 0  # un solo fallo, aun no bloquea


# --------------------------------------------------------------------------
# Endpoint viejo POST /auth/pin: sigue igual y ademas rellena el indice
# --------------------------------------------------------------------------


async def test_login_viejo_rellena_el_indice_si_la_fila_no_lo_tiene(cliente, pool, conn):
    conn.responder("fetchrow", "from empleados", fila("1234", con_indice=False))
    res = await cliente.post("/auth/pin", json={"pin": "1234", "empleado_id": ANA})
    assert res.status_code == 200 and cuerpo(res)["id"] == ANA
    relleno = conn.sql_ejecutado("update empleados set pin_indice")
    assert relleno and relleno[0][2] == (ANA, indice_pin("1234"))


async def test_login_viejo_no_rellena_si_ya_tiene_indice(cliente, pool, conn):
    conn.responder("fetchrow", "from empleados", fila("1234"))
    res = await cliente.post("/auth/pin", json={"pin": "1234", "empleado_id": ANA})
    assert res.status_code == 200
    assert conn.sql_ejecutado("update empleados set pin_indice") == []


async def test_login_viejo_con_choque_en_el_relleno_igual_deja_entrar(cliente, pool, conn):
    conn.responder("fetchrow", "from empleados", fila("1234", con_indice=False))
    conn.responder("execute", "update empleados set pin_indice", violacion_unica(NOMBRE_INDICE_PIN))
    res = await cliente.post("/auth/pin", json={"pin": "1234", "empleado_id": ANA})
    assert res.status_code == 200 and cuerpo(res)["id"] == ANA


async def test_login_viejo_con_pin_incorrecto_no_rellena(cliente, pool, conn):
    conn.responder("fetchrow", "from empleados", fila("1234", con_indice=False))
    res = await cliente.post("/auth/pin", json={"pin": "9999", "empleado_id": ANA})
    assert res.status_code == 401
    assert conn.sql_ejecutado("update empleados set pin_indice") == []


# --------------------------------------------------------------------------
# El indice nunca sale de la base
# --------------------------------------------------------------------------


async def test_el_listado_publico_de_empleados_no_expone_el_indice(cliente, pool, conn):
    conn.responder("fetch", "from empleados", [fila("1234")])
    res = await cliente.get("/empleados")
    assert res.status_code == 200
    assert "pin_indice" not in res.text and indice_pin("1234") not in res.text
