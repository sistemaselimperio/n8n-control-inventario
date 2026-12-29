"""Ventana de revision del agente: espera por tiempo, tamanos de archivo, latido y errores de red.

Sin red, sin SysCafe y sin dormir de verdad: reloj, sleep y HTTP son falsos.
"""

import sys
from datetime import date, datetime, timedelta
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import agente_entregas as ag  # noqa: E402

T0 = datetime(2026, 12, 26, 10, 0, 0)
MES = f"{date.today():%Y%m}"
ARTICULOS = {"A1": {"detalle": "ARROZ", "unidad": "BULTO"}}


def linea(ref="A1", cant=-2.0):
    return {"ARTRELA": ref, "ARTCANT": cant, "CODPUC": "143505", "_borrado": False}


def pendiente(ultimo_cambio=T0, lineas=None, **extra):
    p = {
        "tipo": "FEI", "numero": "123", "fecha": "2026-12-22", "bodega": "01",
        "visto_en": T0.isoformat(timespec="seconds"),
        "ultimo_cambio": ultimo_cambio.isoformat(timespec="seconds"),
        "lineas": lineas if lineas is not None else [],
    }
    p.update(extra)
    return p


def estado_base(**pendientes):
    return {
        "mes": MES, "cursor_doc": 0, "cursor_it": 0, "corrida": 1,
        "pendientes": dict(pendientes), "huerfanas": {}, "excepciones": [],
    }


class Reloj:
    """Reloj falso: dormir() solo avanza el tiempo; ahora() es T0 + tiempo transcurrido."""

    def __init__(self, al_dormir=None):
        self.t = 0.0
        self.dormidas = 0
        self.al_dormir = al_dormir

    def __call__(self):
        return self.t

    def ahora(self):
        return T0 + timedelta(seconds=self.t)

    def dormir(self, seg):
        self.dormidas += 1
        self.t += seg
        if self.al_dormir:
            self.al_dormir(self.dormidas)


@pytest.fixture
def entorno(tmp_path, monkeypatch):
    contab = tmp_path / "Contab"
    contab.mkdir()
    (contab / "DOCUMENT.DBF").write_bytes(b"x" * 10)
    (contab / f"IT{MES}.DBF").write_bytes(b"y" * 10)
    monkeypatch.setattr(ag, "BASE", tmp_path)
    monkeypatch.setattr(ag, "RUTA_ESTADO", tmp_path / "estado.json")
    logs: list[str] = []
    monkeypatch.setattr(ag, "registrar", logs.append)
    lecturas = {"doc": 0, "it": 0}
    monkeypatch.setattr(ag, "leer_documentos", lambda *a, **k: lecturas.__setitem__("doc", lecturas["doc"] + 1))
    monkeypatch.setattr(ag, "leer_renglones", lambda *a, **k: lecturas.__setitem__("it", lecturas["it"] + 1))
    monkeypatch.setattr(ag, "cargar_articulos", lambda contab, refs: ARTICULOS if refs else {})
    posts: list[tuple[float, dict]] = []
    entorno = {"contab": contab, "logs": logs, "lecturas": lecturas, "posts": posts, "reloj": Reloj()}

    def pedir_falso(metodo, url, token, cuerpo=None):
        posts.append((entorno["reloj"].t, cuerpo))
        return 200, {}

    monkeypatch.setattr(ag, "pedir", pedir_falso)
    return entorno


def correr(entorno, estado, reloj=None):
    reloj = reloj or entorno["reloj"]
    entorno["reloj"] = reloj  # el HTTP falso anota la hora de este reloj
    ag.correr_ventana(
        estado, entorno["contab"], ["FEI"], "http://api", "tok", set(),
        ahora_fn=reloj.ahora, dormir=reloj.dormir, reloj=reloj,
    )
    return estado


# --- constantes ---------------------------------------------------------------


def test_constantes_de_la_ventana():
    assert ag.INTERVALO_REVISION_S == 5
    assert ag.VENTANA_S == 50
    assert ag.ESPERA_COMPLETA_S == 10


# --- espera por tiempo --------------------------------------------------------


def test_no_esta_lista_a_los_5_segundos_y_si_a_los_10():
    p = pendiente(ultimo_cambio=T0)
    assert not ag.esta_lista(p, T0 + timedelta(seconds=5))
    assert not ag.esta_lista(p, T0 + timedelta(seconds=9))
    assert ag.esta_lista(p, T0 + timedelta(seconds=10))
    assert ag.esta_lista(p, T0 + timedelta(seconds=60))


def test_pendiente_viejo_sin_ultimo_cambio_usa_visto_en():
    p = pendiente()
    del p["ultimo_cambio"]
    p["corrida"] = 7  # estado.json de la version anterior
    assert not ag.esta_lista(p, T0 + timedelta(seconds=5))
    assert ag.esta_lista(p, T0 + timedelta(seconds=10))


def test_pendiente_sin_ninguna_marca_de_tiempo_se_considera_lista():
    assert ag.esta_lista({"tipo": "FEI", "numero": "1", "lineas": []}, T0)
    assert ag.esta_lista({"visto_en": "no-es-una-fecha", "lineas": []}, T0)


class TablaFalsa:
    def __init__(self, registros):
        self._registros = registros
        self.total = len(registros)

    def leer(self, desde, hasta, bloque=5000):
        for i in range(desde, hasta):
            yield i, self._registros[i]


def test_leer_documentos_marca_ultimo_cambio(tmp_path, monkeypatch):
    reg = {"_borrado": False, "TIPO": "FEI", "NUMERO": "0000000123", "ANO": 2026, "MES": 12, "DIA": 22, "BODEGA1": "01"}
    monkeypatch.setattr(ag, "TablaDbf", lambda ruta: TablaFalsa([reg]))
    estado = estado_base()
    ahora = datetime(2026, 12, 26, 10, 0, 7)
    ag.leer_documentos(estado, tmp_path, ["FEI"], ahora)
    p = estado["pendientes"]["FEI-123"]
    assert p["ultimo_cambio"] == "2026-12-26T10:00:07"
    assert p["visto_en"] == "2026-12-26T10:00:07"


def test_leer_renglones_nuevo_renglon_renueva_ultimo_cambio(tmp_path, monkeypatch):
    (tmp_path / f"IT{MES}.DBF").write_bytes(b"x")
    reg = {"_borrado": False, "TIPO": "FEI", "NUMERO": "0000000123", "CODPUC": "143505", "ARTRELA": "A1", "ARTCANT": -1.0}
    monkeypatch.setattr(ag, "TablaDbf", lambda ruta: TablaFalsa([reg]))
    estado = estado_base(**{"FEI-123": pendiente(ultimo_cambio=T0)})
    ahora = datetime(2026, 12, 26, 10, 0, 8)
    ag.leer_renglones(estado, tmp_path, ["FEI"], ahora)
    p = estado["pendientes"]["FEI-123"]
    assert len(p["lineas"]) == 1
    assert p["ultimo_cambio"] == "2026-12-26T10:00:08"


# --- firmas de tamano ---------------------------------------------------------


def test_firmas_origen_cambia_con_el_tamano(tmp_path):
    (tmp_path / "DOCUMENT.DBF").write_bytes(b"a" * 5)
    (tmp_path / f"IT{MES}.DBF").write_bytes(b"b" * 7)
    estado = estado_base()
    f1 = ag.firmas_origen(tmp_path, estado)
    assert f1 == ag.firmas_origen(tmp_path, estado)
    with open(tmp_path / f"IT{MES}.DBF", "ab") as f:
        f.write(b"c")
    assert ag.firmas_origen(tmp_path, estado) != f1


def test_firmas_origen_incluye_el_mes_nuevo_si_cambio_el_mes(tmp_path):
    (tmp_path / "DOCUMENT.DBF").write_bytes(b"a")
    estado = estado_base()
    estado["mes"] = "200001"  # el estado quedo en un mes anterior
    sin_nuevo = ag.firmas_origen(tmp_path, estado)
    (tmp_path / f"IT{MES}.DBF").write_bytes(b"z" * 3)
    assert ag.firmas_origen(tmp_path, estado) != sin_nuevo


def test_firmas_origen_sin_archivo_it_no_falla_pero_sin_document_si(tmp_path):
    (tmp_path / "DOCUMENT.DBF").write_bytes(b"a")
    ag.firmas_origen(tmp_path, estado_base())  # IT del mes todavia no existe: ok
    (tmp_path / "DOCUMENT.DBF").unlink()
    with pytest.raises(OSError):
        ag.firmas_origen(tmp_path, estado_base())


# --- el bucle -----------------------------------------------------------------


def test_solo_abre_las_tablas_cuando_cambia_el_tamano(entorno):
    def crecer(n):
        if n == 3:  # entre el tick 3 y el 4 SysCafe escribe en DOCUMENT
            with open(entorno["contab"] / "DOCUMENT.DBF", "ab") as f:
                f.write(b"nuevo")

    correr(entorno, estado_base(), Reloj(al_dormir=crecer))
    assert entorno["lecturas"] == {"doc": 2, "it": 2}  # primer tick + tras el cambio


def test_cambio_en_el_it_tambien_dispara_lectura(entorno):
    def crecer(n):
        if n == 2:
            with open(entorno["contab"] / f"IT{MES}.DBF", "ab") as f:
                f.write(b"mas")

    correr(entorno, estado_base(), Reloj(al_dormir=crecer))
    assert entorno["lecturas"]["it"] == 2


def test_la_ventana_termina_a_los_50_segundos(entorno):
    def crecer(_):  # fuerza lectura en cada tick para contar ticks
        with open(entorno["contab"] / "DOCUMENT.DBF", "ab") as f:
            f.write(b"x")

    reloj = Reloj(al_dormir=crecer)
    correr(entorno, estado_base(), reloj)
    assert reloj.t == ag.VENTANA_S
    assert reloj.dormidas == 10  # ticks en t = 0, 5, ..., 45; ninguno nuevo en t = 50
    assert entorno["lecturas"]["doc"] == 10


def test_latido_una_sola_vez_por_corrida(entorno):
    correr(entorno, estado_base())
    assert [cuerpo for _, cuerpo in entorno["posts"]] == [{"facturas": []}]


def test_factura_lista_se_envia_a_los_10_segundos_no_antes(entorno):
    estado = estado_base(**{"FEI-123": pendiente(ultimo_cambio=T0, lineas=[linea()])})
    correr(entorno, estado)
    con_facturas = [(t, c) for t, c in entorno["posts"] if c["facturas"]]
    assert len(con_facturas) == 1
    t, cuerpo = con_facturas[0]
    assert t == 10.0
    assert cuerpo["facturas"][0]["items"] == [{"referencia": "A1", "descripcion": "ARROZ", "cantidad": 2, "unidad": "BULTO", "grupo": "", "subgrupo": "", "sugerido_bodega": True}]
    assert "FEI-123" not in estado["pendientes"]
    assert len([c for _, c in entorno["posts"] if not c["facturas"]]) == 1  # un latido en el primer tick


def test_con_envio_en_el_primer_tick_no_hay_latido(entorno):
    viejo = T0 - timedelta(seconds=30)
    estado = estado_base(**{"FEI-123": pendiente(ultimo_cambio=viejo, lineas=[linea()])})
    correr(entorno, estado)
    assert len(entorno["posts"]) == 1
    assert entorno["posts"][0][1]["facturas"]


def test_oserror_al_leer_termina_la_ventana_con_un_aviso(entorno, monkeypatch):
    def falla(*a, **k):
        raise ConnectionResetError("vpn caida")

    monkeypatch.setattr(ag, "leer_documentos", falla)
    reloj = Reloj()
    correr(entorno, estado_base(), reloj)  # no lanza
    assert reloj.dormidas == 0
    avisos = [m for m in entorno["logs"] if "ConnectionResetError" in m]
    assert len(avisos) == 1
    assert entorno["posts"] == []  # sin latido si no se pudo leer


def test_oserror_al_consultar_tamanos_termina_la_ventana(entorno):
    (entorno["contab"] / "DOCUMENT.DBF").unlink()
    reloj = Reloj()
    correr(entorno, estado_base(), reloj)
    assert reloj.dormidas == 0
    assert len([m for m in entorno["logs"] if "FileNotFoundError" in m]) == 1


def test_error_inesperado_se_propaga(entorno, monkeypatch):
    def rompe(*a, **k):
        raise ValueError("bug")

    monkeypatch.setattr(ag, "leer_documentos", rompe)
    with pytest.raises(ValueError):
        correr(entorno, estado_base())


def test_factura_sin_productos_de_bodega_se_envia_igual(entorno, monkeypatch):
    viejo = T0 - timedelta(seconds=30)
    estado = estado_base(**{"FEI-123": pendiente(ultimo_cambio=viejo, lineas=[linea("B2")])})
    enviados = []

    def captura(metodo, url, token, cuerpo=None):
        enviados.append(cuerpo)
        return 200, {}

    monkeypatch.setattr(ag, "pedir", captura)
    correr(entorno, estado)
    facturas = [f for c in enviados for f in c["facturas"]]
    assert [(f["numero"], [i["sugerido_bodega"] for i in f["items"]]) for f in facturas] == [("123", [False])]
    assert not any("DESCARTADA" in m for m in entorno["logs"])
    assert "FEI-123" not in estado["pendientes"]


def test_factura_sin_renglones_de_inventario_se_descarta_y_se_registra(entorno):
    viejo = T0 - timedelta(seconds=30)
    estado = estado_base(**{"FEI-123": pendiente(ultimo_cambio=viejo, lineas=[])})
    correr(entorno, estado)
    assert "DESCARTADA sin renglones de inventario FEI-123" in entorno["logs"]
    assert "FEI-123" not in estado["pendientes"]
    guardado = ag.cargar_json(ag.RUTA_ESTADO, None)
    assert guardado and "FEI-123" not in guardado["pendientes"]


def test_no_guarda_el_estado_si_nada_cambio(entorno, monkeypatch):
    guardados = []
    monkeypatch.setattr(ag, "guardar_json", lambda ruta, datos: guardados.append(ruta))
    correr(entorno, estado_base())
    assert guardados == []


def test_api_caida_cierra_la_ventana_y_deja_la_factura_pendiente(entorno, monkeypatch):
    viejo = T0 - timedelta(seconds=30)
    estado = estado_base(**{"FEI-123": pendiente(ultimo_cambio=viejo, lineas=[linea()])})
    intentos: list[dict] = []

    def caida(metodo, url, token, cuerpo=None):
        intentos.append(cuerpo)
        return 0, {}

    monkeypatch.setattr(ag, "pedir", caida)
    correr(entorno, estado)
    assert len(intentos) == 1  # no insiste cada 5 s; reintenta la proxima corrida
    assert "FEI-123" in estado["pendientes"]
    assert any("REINTENTAR" in l for l in entorno["logs"])
