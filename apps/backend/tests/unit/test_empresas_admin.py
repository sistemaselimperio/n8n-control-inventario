"""Administracion de empresas desde /creador (app/routers/empresas.py y
app/services/empresas.py): modelo, alta, edicion, desactivacion, NIT unico
(409) y registro en logs. Nunca se borra una empresa."""

import uuid
from datetime import UTC, datetime

import pytest
from pydantic import ValidationError

from app.models.empresa import EmpresaActualizar, EmpresaCrear, normalizar_nit
from tests.fakes import violacion_unica
from tests.helpers import encabezado_bearer, fila_usuario_dashboard

EMPRESA = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"


def _sesion(conn, rol="admin", area="todo") -> dict:
    fila = fila_usuario_dashboard(rol=rol, area=area)
    conn.responder("fetchrow", "from usuarios_dashboard where id", fila)
    return encabezado_bearer(fila)


def fila_empresa(**extra) -> dict:
    fila = {
        "id": uuid.UUID(EMPRESA), "nombre": "Fabian Paez", "nit": "74439231-1", "activo": True,
        "creado_at": datetime(2026, 1, 15, tzinfo=UTC),
    }
    fila.update(extra)
    return fila


# --------------------------- modelo ---------------------------


@pytest.mark.parametrize(
    "crudo, esperado",
    [("74439231-1", "74439231-1"), (" 74.439.231 - 1 ", "74439231-1"), ("1053323036-5", "1053323036-5")],
)
def test_el_nit_se_normaliza(crudo, esperado):
    assert normalizar_nit(crudo) == esperado


@pytest.mark.parametrize("crudo", ["", "   ", "74439231", "abc-1", "74439231-12", "74439231-x", "1-1"])
def test_un_nit_invalido_se_rechaza(crudo):
    with pytest.raises(ValueError):
        normalizar_nit(crudo)


def test_el_alta_limpia_el_nombre_y_el_nit():
    modelo = EmpresaCrear(nombre="  Sandra   Paez ", nit="1.053.323.036-5")
    assert modelo.nombre == "Sandra Paez" and modelo.nit == "1053323036-5"


@pytest.mark.parametrize("cuerpo", [{"nombre": "  ", "nit": "74439231-1"}, {"nombre": "A" * 121, "nit": "74439231-1"},
                                    {"nombre": "A", "nit": "x"}, {"nombre": "A"}])
def test_el_alta_rechaza_datos_invalidos(cuerpo):
    with pytest.raises(ValidationError):
        EmpresaCrear(**cuerpo)


def test_la_edicion_solo_trae_lo_enviado():
    assert EmpresaActualizar(activo=False).model_dump(exclude_unset=True) == {"activo": False}


# --------------------------- endpoints ---------------------------


async def test_sin_sesion_admin_no_se_administran_empresas(cliente, pool, conn):
    assert (await cliente.get("/empresas")).status_code == 401
    assert (await cliente.post("/empresas", json={"nombre": "X", "nit": "74439231-1"})).status_code == 401
    for rol, area in (("supervisor", "traslados"), ("consulta", "todo")):
        h = _sesion(conn, rol, area)
        assert (await cliente.get("/empresas", headers=h)).status_code == 403
        assert (await cliente.patch(f"/empresas/{EMPRESA}", json={"activo": False}, headers=h)).status_code == 403


async def test_listar_solo_activas_por_defecto_y_con_inactivas_si_se_pide(cliente, pool, conn):
    conn.responder("fetch", "from empresas", [fila_empresa()])
    res = await cliente.get("/empresas", headers=_sesion(conn))
    assert res.status_code == 200
    assert res.json()[0]["nit"] == "74439231-1" and res.json()[0]["id"] == EMPRESA
    (_, sql, _) = conn.sql_ejecutado("from empresas")[0]
    assert "activo = true" in sql
    await cliente.get("/empresas", params={"incluir_inactivos": "true"}, headers=_sesion(conn))
    (_, sql, _) = conn.sql_ejecutado("from empresas")[1]
    assert "activo = true" not in sql


async def test_crear_empresa_registra_el_cambio(cliente, pool, conn):
    conn.responder("fetchrow", "insert into empresas", fila_empresa(nombre="Sandra Paez", nit="1053323036-5"))
    res = await cliente.post("/empresas", json={"nombre": "Sandra Paez", "nit": "1.053.323.036-5"}, headers=_sesion(conn))
    assert res.status_code == 201 and res.json()["nit"] == "1053323036-5"
    (_, _, args) = conn.sql_ejecutado("insert into empresas")[0]
    assert args == ("Sandra Paez", "1053323036-5")
    assert conn.eventos_log() == ["admin_cambio"]
    assert conn.inserts_log()[0][1] == "empresa"


async def test_un_nit_repetido_responde_409(cliente, pool, conn):
    conn.responder("fetchrow", "insert into empresas", violacion_unica("empresas_nit_key"))
    res = await cliente.post("/empresas", json={"nombre": "X", "nit": "74439231-1"}, headers=_sesion(conn))
    assert res.status_code == 409 and "NIT" in res.json()["detail"]
    assert conn.eventos_log() == []


async def test_editar_y_desactivar(cliente, pool, conn):
    conn.responder("fetchrow", "update empresas set", fila_empresa(activo=False))
    res = await cliente.patch(f"/empresas/{EMPRESA}", json={"activo": False}, headers=_sesion(conn))
    assert res.status_code == 200 and res.json()["activo"] is False
    (_, sql, args) = conn.sql_ejecutado("update empresas set")[0]
    assert "activo = $2" in sql and args == (EMPRESA, False)
    assert conn.eventos_log() == ["admin_cambio"]


async def test_editar_nit_repetido_responde_409_y_no_registra(cliente, pool, conn):
    conn.responder("fetchrow", "update empresas set", violacion_unica("empresas_nit_key"))
    res = await cliente.patch(f"/empresas/{EMPRESA}", json={"nit": "1053323036-5"}, headers=_sesion(conn))
    assert res.status_code == 409 and conn.eventos_log() == []


async def test_editar_empresa_inexistente_responde_404(cliente, pool, conn):
    conn.responder("fetchrow", "update empresas set", None)
    res = await cliente.patch(f"/empresas/{EMPRESA}", json={"nombre": "Otro"}, headers=_sesion(conn))
    assert res.status_code == 404


async def test_editar_sin_cambios_devuelve_la_fila_sin_escribir(cliente, pool, conn):
    conn.responder("fetchrow", "from empresas where id", fila_empresa())
    res = await cliente.patch(f"/empresas/{EMPRESA}", json={}, headers=_sesion(conn))
    assert res.status_code == 200 and conn.sql_ejecutado("update empresas") == [] and conn.eventos_log() == []


async def test_las_empresas_no_se_borran(cliente, pool, conn):
    res = await cliente.delete(f"/empresas/{EMPRESA}", headers=_sesion(conn))
    assert res.status_code == 405
