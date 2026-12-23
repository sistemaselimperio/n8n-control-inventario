"""Logica pura del agente de entregas (sin archivos, sin red)."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import agente_entregas as ag  # noqa: E402

ARTICULOS = {
    "A1": {"detalle": "  ARROZ DIANA X 500  ", "unidad": "bulto"},
    "B2": {"detalle": "TORNILLO", "unidad": "UND"},
    "C3": {"detalle": "CEMENTO", "unidad": " @rroba "},
    "D4": {"detalle": "SAL", "unidad": "KILO"},
}


def linea(ref, cant, puc="143505", borrado=False):
    return {"ARTRELA": ref, "ARTCANT": cant, "CODPUC": puc, "_borrado": borrado}


# --- numero / clave ---------------------------------------------------------


def test_normalizar_numero_quita_ceros_a_la_izquierda():
    assert ag.normalizar_numero("0000166542") == "166542"
    assert ag.normalizar_numero("0000") == "0"
    assert ag.clave_doc("FEI", "0000166542") == "FEI-166542"


# --- unidad y excepciones ---------------------------------------------------


def test_es_de_bodega_por_unidad_normalizada():
    assert ag.es_de_bodega(" bulto ", "X", set())
    assert ag.es_de_bodega("@RROBA", "X", set())
    assert ag.es_de_bodega("Cuarto", "X", set())
    assert not ag.es_de_bodega("UND", "X", set())
    assert not ag.es_de_bodega("", "X", set())


def test_excepcion_por_referencia_gana_sobre_la_unidad():
    assert not ag.es_de_bodega("UND", "B2", set())
    assert ag.es_de_bodega("UND", "B2", {"B2"})


# --- armado de items --------------------------------------------------------


def test_cantidades_negativas_se_suman_por_referencia_y_se_invierten():
    items = ag.armar_items([linea("A1", -2.0), linea("A1", -3.0)], ARTICULOS, set())
    assert items == [{"referencia": "A1", "descripcion": "ARROZ DIANA X 500", "cantidad": 5}]


def test_ignora_lineas_que_no_son_de_inventario_1435():
    items = ag.armar_items([linea("A1", -2.0), linea("A1", -2.0, puc="613535")], ARTICULOS, set())
    assert items[0]["cantidad"] == 2


def test_ignora_lineas_borradas():
    assert ag.armar_items([linea("A1", -2.0, borrado=True)], ARTICULOS, set()) == []


def test_solo_productos_de_bodega_y_con_cantidad_positiva():
    lineas = [linea("A1", -1.0), linea("B2", -4.0), linea("D4", 2.0)]  # D4 es entrada (+): se descarta
    items = ag.armar_items(lineas, ARTICULOS, set())
    assert [i["referencia"] for i in items] == ["A1"]
    items = ag.armar_items(lineas, ARTICULOS, {"B2"})
    assert [i["referencia"] for i in items] == ["A1", "B2"]


def test_articulo_desconocido_no_es_de_bodega():
    assert ag.armar_items([linea("ZZ", -1.0)], ARTICULOS, set()) == []


def test_referencia_con_suma_cero_se_omite():
    assert ag.armar_items([linea("A1", -2.0), linea("A1", 2.0)], ARTICULOS, set()) == []


# --- facturas sin items de bodega -------------------------------------------


def test_facturas_sin_items_de_bodega_se_descartan():
    pendientes = {
        "FEI-1": {"tipo": "FEI", "numero": "0000000001", "fecha": "2026-12-22", "bodega": "01"},
        "FEI-2": {"tipo": "FEI", "numero": "0000000002", "fecha": "2026-12-22", "bodega": "01"},
    }
    lineas_por_clave = {"FEI-1": [linea("B2", -1.0)], "FEI-2": [linea("A1", -1.0)]}
    listas, descartadas = ag.armar_facturas(pendientes, lineas_por_clave, ARTICULOS, set())
    assert [f["numero"] for f in listas] == ["2"]
    assert descartadas == ["FEI-1"]
    assert listas[0]["tipo"] == "FEI" and listas[0]["fecha"] == "2026-12-22" and listas[0]["bodega"] == "01"
