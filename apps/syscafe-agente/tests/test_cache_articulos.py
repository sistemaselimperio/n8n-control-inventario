"""Cache local de ARTICULO.DBF: leerlo por la VPN tarda ~30 s, asi que se lee
completo a lo sumo una vez al dia (o si aparece una referencia nueva, con pausa)."""
import json
import sys
from datetime import datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import agente_entregas as ag  # noqa: E402


class TablaArticulos:
    lecturas = 0

    def __init__(self, ruta):
        TablaArticulos.lecturas += 1
        self.total = 2

    def leer(self, desde, hasta):
        yield 0, {"REFERENCIA": "A1 ", "DETALLE": "ARROZ", "UNIDAD": "BULTO", "GRUPO": "00000003", "SUBGRUPO": "G3F", "_borrado": False}
        yield 1, {"REFERENCIA": "B2", "DETALLE": "VIEJO", "UNIDAD": "KILO", "_borrado": True}


ARROZ = {"detalle": "ARROZ", "unidad": "BULTO", "grupo": "00000003", "subgrupo": "G3F"}


def preparar(tmp_path, monkeypatch):
    TablaArticulos.lecturas = 0
    monkeypatch.setattr(ag, "TablaDbf", TablaArticulos)
    monkeypatch.setattr(ag, "RUTA_CACHE_ARTICULOS", tmp_path / "articulos_cache.json")


def test_segunda_consulta_del_dia_no_vuelve_a_leer_syscafe(tmp_path, monkeypatch):
    preparar(tmp_path, monkeypatch)
    t = datetime(2026, 12, 26, 9, 0)
    assert ag.cargar_articulos(tmp_path, {"A1"}, t) == {"A1": ARROZ}
    assert ag.cargar_articulos(tmp_path, {"A1"}, t + timedelta(hours=3)) == {"A1": ARROZ}
    assert TablaArticulos.lecturas == 1


def test_al_cambiar_el_dia_se_vuelve_a_leer(tmp_path, monkeypatch):
    preparar(tmp_path, monkeypatch)
    ag.cargar_articulos(tmp_path, {"A1"}, datetime(2026, 12, 26, 18, 0))
    ag.cargar_articulos(tmp_path, {"A1"}, datetime(2026, 12, 27, 7, 0))
    assert TablaArticulos.lecturas == 2


def test_referencia_desconocida_relee_solo_tras_una_pausa(tmp_path, monkeypatch):
    preparar(tmp_path, monkeypatch)
    t = datetime(2026, 12, 26, 9, 0)
    ag.cargar_articulos(tmp_path, {"A1"}, t)
    assert ag.cargar_articulos(tmp_path, {"NUEVA"}, t + timedelta(minutes=1)) == {}
    assert TablaArticulos.lecturas == 1  # no relee al minuto
    ag.cargar_articulos(tmp_path, {"NUEVA"}, t + timedelta(minutes=ag.MINUTOS_RELECTURA_ARTICULOS + 1))
    assert TablaArticulos.lecturas == 2


def test_borrados_no_entran_y_sin_referencias_no_lee(tmp_path, monkeypatch):
    preparar(tmp_path, monkeypatch)
    t = datetime(2026, 12, 26, 9, 0)
    assert ag.cargar_articulos(tmp_path, set(), t) == {}
    assert TablaArticulos.lecturas == 0
    assert ag.cargar_articulos(tmp_path, {"B2"}, t) == {}


def test_cache_en_formato_viejo_sin_grupo_se_relee_una_vez(tmp_path, monkeypatch):
    preparar(tmp_path, monkeypatch)
    t = datetime(2026, 12, 26, 9, 0)
    (tmp_path / "articulos_cache.json").write_text(
        json.dumps({"leido_en": t.isoformat(), "articulos": {"A1": {"detalle": "ARROZ", "unidad": "BULTO"}}}),
        encoding="utf-8",
    )
    assert ag.cargar_articulos(tmp_path, {"A1"}, t + timedelta(minutes=1)) == {"A1": ARROZ}
    assert TablaArticulos.lecturas == 1  # se relee aunque sea del mismo dia y sin pausa
    ag.cargar_articulos(tmp_path, {"A1"}, t + timedelta(minutes=2))
    assert TablaArticulos.lecturas == 1  # el formato nuevo ya no es viejo


def test_carpeta_base_es_la_del_script_si_tiene_config(tmp_path):
    (tmp_path / "config.json").write_text("{}", encoding="utf-8")
    assert ag.carpeta_base(tmp_path / "agente_entregas.py", {}) == tmp_path


def test_carpeta_base_variable_de_entorno_gana(tmp_path):
    (tmp_path / "config.json").write_text("{}", encoding="utf-8")
    assert ag.carpeta_base(tmp_path / "agente_entregas.py", {"ENTREGAS_AGENTE_DIR": "D:/otra"}) == Path("D:/otra")


def test_carpeta_base_sin_config_usa_la_del_usuario(tmp_path):
    assert ag.carpeta_base(tmp_path / "agente_entregas.py", {}) == Path.home() / ".syscafe" / "entregas"
