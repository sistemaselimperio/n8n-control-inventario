"""Parser del PDF "TRASLADO ENTRE BODEGAS" del sistema contable: funciones
puras sobre el texto extraido (fixture real en tests/fixtures) y la extraccion
de texto con pypdf. Nada de red ni de base de datos."""

from pathlib import Path

import pytest

from app.services import pdf_traslado_bodega as pdf

FIXTURE = Path(__file__).resolve().parent.parent / "fixtures" / "npt_1839_layout.txt"


@pytest.fixture(scope="module")
def texto() -> str:
    return FIXTURE.read_text(encoding="utf-8")


@pytest.fixture(scope="module")
def borrador(texto) -> dict:
    return pdf.parsear_traslado_bodega(texto)


def test_encabezado(borrador):
    assert borrador["numero"] == "NPT-1839"
    assert borrador["fecha"] == "2026-11-02"
    assert borrador["concepto"] == "SUGERIDO PUENTE 29 OCTUBRE"
    assert borrador["origen"] == "BODEGA VENTAS"
    assert borrador["destino_texto"] == "BODEGA PUENTE DE TIERRA"
    assert borrador["elaboro"] == "YOHANA"


def test_27_items_y_suma_igual_a_totales(borrador):
    assert len(borrador["items"]) == 27
    assert sum(i["cantidad"] for i in borrador["items"]) == 439
    assert borrador["total_documento"] == 439
    assert borrador["advertencias"] == []


def test_conserva_ceros_a_la_izquierda_en_la_referencia(borrador):
    por_ref = {i["referencia"]: i for i in borrador["items"]}
    assert "02058" in por_ref and "2058" not in por_ref
    assert "1476" in por_ref


def test_separa_empaque_como_ultima_palabra_aunque_el_detalle_la_repita(borrador):
    por_ref = {i["referencia"]: i for i in borrador["items"]}
    assert por_ref["57882"] == {
        "referencia": "57882",
        "detalle": "MIRRINGO ORIGINAL ADULTO X LIBRA",
        "empaque": "LIBRA",
        "cantidad": 20,
        "precio": 4850.0,
    }
    assert por_ref["16164"]["detalle"] == "C. CONEJOS P X K"
    assert por_ref["16164"]["empaque"] == "KILO"
    assert por_ref["16164"]["cantidad"] == 100
    assert por_ref["1476"]["detalle"] == "25-4-24 NUTRIMON"
    assert por_ref["1476"]["precio"] == 140000.0
    assert por_ref["52546"]["empaque"] == "ABOB"


def test_cantidades_son_enteros(borrador):
    assert all(isinstance(i["cantidad"], int) for i in borrador["items"])


def test_totales_distintos_generan_advertencia(texto):
    alterado = texto.replace("439.00", "440.00")
    res = pdf.parsear_traslado_bodega(alterado)
    assert len(res["items"]) == 27
    assert any("440" in a and "439" in a for a in res["advertencias"])


def test_linea_de_la_tabla_ilegible_genera_advertencia(texto):
    alterado = texto.replace("140,000.00", "ciento cuarenta mil")
    res = pdf.parsear_traslado_bodega(alterado)
    assert len(res["items"]) == 26
    assert any("1476" in a for a in res["advertencias"])


def test_sin_totales_advierte_que_no_se_pudo_validar(texto):
    alterado = texto.replace("Totales", "Tot")
    res = pdf.parsear_traslado_bodega(alterado)
    assert res["total_documento"] is None
    assert any("total" in a.lower() for a in res["advertencias"])


def test_sin_items_lanza_error(texto):
    solo_encabezado = texto.split("Referencia")[0]
    with pytest.raises(pdf.PdfTrasladoInvalido):
        pdf.parsear_traslado_bodega(solo_encabezado)


def test_sin_numero_lanza_error(texto):
    with pytest.raises(pdf.PdfTrasladoInvalido):
        pdf.parsear_traslado_bodega(texto.replace("N PT - 1839", ""))


def test_texto_vacio_lanza_error():
    with pytest.raises(pdf.PdfTrasladoInvalido):
        pdf.parsear_traslado_bodega("   \n  ")


def test_varias_paginas_acumulan_items_y_toman_totales_del_final(texto):
    # Una segunda pagina repite el encabezado de la tabla y trae mas lineas.
    pagina_2 = (
        "  Referencia         Detalle         Emb.           Cant             Precio\n"
        " 00012             PRODUCTO EXTRA BULTO                                    1.00        1,000.00\n"
    )
    cuerpo, pie = texto.split("  Bodega:", 1)
    unido = cuerpo + "\n" + pagina_2 + "\n  Bodega:" + pie.replace("439.00", "440.00")
    res = pdf.parsear_traslado_bodega(unido)
    assert len(res["items"]) == 28
    assert res["items"][-1]["referencia"] == "00012"
    assert res["advertencias"] == []


def test_extraer_texto_rechaza_archivo_que_no_es_pdf():
    with pytest.raises(pdf.PdfTrasladoInvalido):
        pdf.extraer_texto_pdf(b"no soy un pdf")


def test_extraer_texto_rechaza_pdf_sin_texto():
    from pypdf import PdfWriter
    import io

    escritor = PdfWriter()
    escritor.add_blank_page(width=200, height=200)
    salida = io.BytesIO()
    escritor.write(salida)
    with pytest.raises(pdf.PdfTrasladoInvalido) as exc:
        pdf.extraer_texto_pdf(salida.getvalue())
    assert "texto" in str(exc.value).lower()


def test_pdf_real_de_ejemplo_se_parsea_de_punta_a_punta():
    ruta = Path(__file__).resolve().parent.parent / "fixtures" / "npt_1839.pdf"
    if not ruta.exists():
        pytest.skip("PDF de ejemplo no disponible")
    res = pdf.parsear_traslado_bodega(pdf.extraer_texto_pdf(ruta.read_bytes()))
    assert res["numero"] == "NPT-1839" and len(res["items"]) == 27 and res["advertencias"] == []


def test_sugerir_punto_por_nombre_ignora_prefijo_bodega_y_codigo():
    puntos = [
        {"id": "p1", "nombre": "CFC — La Cumbre", "codigo": "CFC"},
        {"id": "p2", "nombre": "PT — Puente de Tierra", "codigo": "PT"},
    ]
    assert pdf.sugerir_punto("BODEGA PUENTE DE TIERRA", puntos)["id"] == "p2"
    assert pdf.sugerir_punto("BODEGA OTRA", puntos) is None
    assert pdf.sugerir_punto("", puntos) is None


_PUNTOS_CON_ALIAS = [
    {
        "id": "bv",
        "nombre": "BV — Bodega Ventas",
        "codigo": "BV",
        "alias": ["Bodega Principal", "Principal", "Bodega Agroquímicos Estación"],
    },
    {"id": "sfc", "nombre": "SFC — Samacá", "codigo": "SFC", "alias": []},
]


def test_sugerir_punto_usa_el_alias_en_coincidencia_exacta():
    assert pdf.sugerir_punto("BODEGA PRINCIPAL", _PUNTOS_CON_ALIAS)["id"] == "bv"
    assert pdf.sugerir_punto("BODEGA AGROQUIMICOS ESTACION", _PUNTOS_CON_ALIAS)["id"] == "bv"


def test_sugerir_punto_no_usa_el_alias_en_coincidencia_parcial():
    # "principal" esta contenido en el texto, pero el alias solo vale exacto.
    assert pdf.sugerir_punto("BODEGA SAMACA PRINCIPAL", _PUNTOS_CON_ALIAS)["id"] == "sfc"
    assert pdf.sugerir_punto("BODEGA PRINCIPAL NORTE", _PUNTOS_CON_ALIAS) is None


def test_sugerir_punto_con_alias_compartido_por_dos_puntos_no_adivina():
    puntos = [
        {"id": "a", "nombre": "AAA — Uno", "codigo": "AAA", "alias": ["Principal"]},
        {"id": "b", "nombre": "BBB — Dos", "codigo": "BBB", "alias": ["Bodega Principal"]},
    ]
    assert pdf.sugerir_punto("BODEGA PRINCIPAL", puntos) is None


def test_sugerir_punto_tolera_alias_ausente_o_nulo():
    puntos = [
        {"id": "p1", "nombre": "CFC — La Cumbre", "codigo": "CFC"},
        {"id": "p2", "nombre": "PT — Puente de Tierra", "codigo": "PT", "alias": None},
    ]
    assert pdf.sugerir_punto("BODEGA PUENTE DE TIERRA", puntos)["id"] == "p2"


# Formato con columna COSTO (encabezado "REF/COD ... COSTODETALLEEMBCANTPRECIO"):
# el costo sale pegado al detalle y puede venir enmascarado o negativo.
_TEXTO_CON_COSTO = """ COMERCIALIZADORA EL IMPERIO                                       TRASLADO ENTRE BODEGAS
 PAEZ LANCHEROS FABIAN LEONARDO                                    CUCAITA No:
 Nit: 74439231-1                                       _7LS0KXLBT                       CUB - 535

 Concepto        SUGERIDO BULTOS CUCAITA 09-11                     Pág:         1               Nov-10-2026

 REF/COD                                                           COSTODETALLEEMBCANTPRECIO

1272                         147,318.2318-18-18 NUTRIMON BULTO                    10.00        0.00
16062                        **,***,***.**C. CERDO LEVANTE P BULTO                10.00        0.00
03462                        -113,874.06SAL M/DA 12% X 40 KILOS BULTO              2.00        0.00

 Bodega:     01       BODEGA VENTAS                    Peso         Totales        22.00         0.00      ****,***,***.**
 Destino:    35       BODEGA CUCAITA


    Elaboró                        Revisó                           Aprobó

 YOHANA
"""


def test_formato_con_columna_costo():
    datos = pdf.parsear_traslado_bodega(_TEXTO_CON_COSTO)
    assert datos["numero"] == "CUB-535"
    assert datos["fecha"] == "2026-11-10"
    assert "BODEGA VENTAS" in datos["origen"]
    assert "BODEGA CUCAITA" in datos["destino_texto"]
    assert [(i["referencia"], i["detalle"], i["empaque"], i["cantidad"]) for i in datos["items"]] == [
        ("1272", "18-18-18 NUTRIMON", "BULTO", 10),
        ("16062", "C. CERDO LEVANTE P", "BULTO", 10),
        ("03462", "SAL M/DA 12% X 40 KILOS", "BULTO", 2),
    ]
    assert datos["advertencias"] == []


# Variante sin columna de precio: costo pegado al detalle, empaque a veces
# ausente, prefijo del numero con digito y codigo de bodega alfanumerico.
_TEXTO_SIN_PRECIO = """                                                      TRASLADO ENTRE BODEGAS
                                                      SUTA NUEVA No:
Nit: 1053323036-5                               _7LT0KBEQ7              TS3 - 1023

 Concepto    SUGERIDO VET 10 DE NOVIEMBRE SUTA        Pág:      1          Nov-11-2026

 Referencia       Detalle                              Emb.          Cant          Precio

5658                     41,100.00ALBENDAZOL 25% CO. FR X 200 ML UN                    3.00
03056                    22,800.00BEBEDERO AVES X 8LT                                  3.00

Bodega:   NOR   BODEGA QUIMICOS VETERINARIA               Peso                 Totales                 6.00
Destino:S3      BODEGA SUTAMARCHAN

   Elaboró                Revisó                   Aprobó

ERIKA
"""


def test_formato_sin_precio_con_costo_pegado():
    datos = pdf.parsear_traslado_bodega(_TEXTO_SIN_PRECIO)
    assert datos["numero"] == "TS3-1023"
    assert datos["origen"] == "BODEGA QUIMICOS VETERINARIA"
    assert datos["destino_texto"] == "BODEGA SUTAMARCHAN"
    assert [(i["referencia"], i["detalle"], i["cantidad"], i["precio"]) for i in datos["items"]] == [
        ("5658", "ALBENDAZOL 25% CO. FR X 200 ML", 3, 0.0),
        ("03056", "BEBEDERO AVES X", 3, 0.0),
    ]
    assert datos["elaboro"] == "ERIKA"
    assert datos["advertencias"] == []


# Detalle largo: la cantidad sale pegada al detalle ("X 10 ML2.00") y el empaque
# baja a la linea siguiente ("JERINGA"). Antes se leia la cantidad como 0.00.
_TEXTO_CANTIDAD_PEGADA = """AGROVETERINARIA LA REBAJA                                    TRASLADO ENTRE BODEGAS
SANDRA MARCELA PAEZ PORRAS                                   MUZO No:
 Nit: 1053323036-5                               _7MH0YY28          MVE - 168

 Concepto   SUGERIDO VETERINARIA MUZO                    Pág:    1         Dic-05-2026

 REF/COD                                                   COSTODETALLEEMBCANTPRECIO

03190                                          58,495.68BRAVECTO 10-20                                       1.00        0.00
77976                                          23,197.33SECAMAS INFUSION MAMARIA X 4 JERINGOS X 10 ML2.00        0.00
                       JERINGA
02892                                          18,502.72SPINOMAX DUO 9 A 18 KG                               2.00        0.00

 Bodega:     NOR      BODEGA QUIMICOS VETERINARIA        Peso         Totales          5.00          0.00       846,523.41
 Destino:    33       BODEGA MUZO

    Elaboró                        Revisó                           Aprobó

 ERIKA
"""


def test_cantidad_pegada_al_detalle_y_empaque_en_la_linea_siguiente():
    datos = pdf.parsear_traslado_bodega(_TEXTO_CANTIDAD_PEGADA)
    assert [(i["referencia"], i["detalle"], i["empaque"], i["cantidad"]) for i in datos["items"]] == [
        ("03190", "BRAVECTO", "10-20", 1),
        ("77976", "SECAMAS INFUSION MAMARIA X 4 JERINGOS X 10 ML", "JERINGA", 2),
        ("02892", "SPINOMAX DUO 9 A 18", "KG", 2),
    ]
    assert datos["advertencias"] == []


# Variante NTI (Tinjacá): el encabezado de la tabla sale con las columnas pegadas
# ("ReferenciaDetalle"). Antes no se reconocía la tabla y el PDF se rechazaba.
_TEXTO_ENCABEZADO_PEGADO = """                                                                            TRASLADO ENTRE BODEGAS
                                                                            TINJACA No:
Nit: 74439231-1                                                   _7MJ0WC7I       NTI - 2642

ConceptoSUGERIDO BULTOS 07 DE DICIEMBRE                             Pág:   1       Dic-07-2026

ReferenciaDetalle                                          Emb.     Cant      Precio

0303                                                         166,500.0010-20-30 NUTRIMON BULTO                       5.00
18153                                                         17,000.00CAL VIVA X 50 KG  BULTO BULTO              10.00
75936                                                         19,500.00SAL BLANCA * 40 KILOS UN                     5.00

Bodega:01  BODEGA VENTAS               Peso          Totales             20.00
Destino:24 BODEGA TINJACA

   Elaboró        Revisó          Aprobó

YOHANA
"""


def test_encabezado_de_tabla_con_columnas_pegadas():
    datos = pdf.parsear_traslado_bodega(_TEXTO_ENCABEZADO_PEGADO)
    assert datos["numero"] == "NTI-2642"
    assert datos["destino_texto"] == "24 BODEGA TINJACA"
    assert [(i["referencia"], i["detalle"], i["empaque"], i["cantidad"]) for i in datos["items"]] == [
        ("0303", "10-20-30 NUTRIMON", "BULTO", 5),
        ("18153", "CAL VIVA X 50 KG BULTO", "BULTO", 10),
        ("75936", "SAL BLANCA * 40 KILOS", "UN", 5),
    ]
    assert datos["advertencias"] == []


# Variante de los puntos TB (Susa, Saboya...): el numero sale sin guion,
# solo con espacio entre el codigo y el numero ("TB4 7278").
_TEXTO_NUMERO_SIN_GUION = """                                                      TRASLADO ENTRE BODEGAS
                                                      SUSA NEW No:

 Nit: 74439231-1                                       _7M5116PS4                          TB4 7278
  Concepto          INGRESO DE MCIA DE FINCA/ PEDRO MUNEVAR          Pág:         1                  Nov-23-2026
  VERIFICAR MERCANCIA Y CANTIDADES, SE CARGARA AL INVENTARIO COMO INDICA EL TRASLADO.

    Referencia                                           Detalle                       Emb.        Cant          Precio
02109                    71,000C. CONTELAC 14  P. BULTO                                30.00
02058                    77,000C. CONTELAC 18 P. BULTO                                 42.00

  Bodega:      01      BODEGA VENTAS                     Peso              Totales     72.00        0.00     1,234.00
  Destino:     07      BODEGA SUSA
"""


def test_numero_sin_guion_solo_con_espacio():
    datos = pdf.parsear_traslado_bodega(_TEXTO_NUMERO_SIN_GUION)
    assert datos["numero"] == "TB4-7278"
    assert datos["fecha"] == "2026-11-23"
    assert datos["destino_texto"] == "BODEGA SUSA"


def test_numero_con_guion_tiene_prioridad_sobre_uno_sin_guion():
    texto = _TEXTO_NUMERO_SIN_GUION.replace("_7M5116PS4", "TB9 1111").replace("TB4 7278", "CPG - 1355")
    assert pdf.parsear_traslado_bodega(texto)["numero"] == "CPG-1355"


def test_numero_sin_guion_solo_vale_al_final_de_la_linea():
    texto = _TEXTO_NUMERO_SIN_GUION.replace("TB4 7278", "").replace("FINCA/ PEDRO", "LOTE 15 PEDRO")
    with pytest.raises(pdf.PdfTrasladoInvalido):
        pdf.parsear_traslado_bodega(texto)


# Variante SUS (Susa, veterinaria): columna COSTO despues del precio.
_TEXTO_CON_COLUMNA_COSTO = """ AGROVETERINARIA LA REBAJA                                           TRASLADO ENTRE BODEGAS
 SANDRA MARCELA PAEZ PORRAS                                          SUSA NEW No:

 Nit: 1053323036-5                                       _7MO0NIZ3I              SUS - 1758

 Concepto         SUGERIDO MERCANCIA VETERINARIA 11-12-26          Pág:     1     Dic-12-2026

 REF/COD          DETALLE                                  EMB       CANT       PRECIO          COSTO

01468            ALCOLVET X 250 ML FRASCO                            4.00     36,800.00       30,622.59
01704            KAPUT 3.15% X 10 ML FRASCO                          5.00     10,100.00        4,325.71
02966            MARAX 12.5                                         40.00      7,000.00        5,197.54

 Bodega:      NOR      BODEGA QUIMICOS VETERINARIA     Peso     Totales     49.00    53,900.00    40,145.84
 Destino:     SUS      BODEGA SUSA
"""


def test_variante_con_columna_costo():
    datos = pdf.parsear_traslado_bodega(_TEXTO_CON_COLUMNA_COSTO)
    assert datos["numero"] == "SUS-1758"
    assert datos["nit"] == "1053323036-5"
    assert datos["destino_texto"] == "BODEGA SUSA"
    assert [(i["referencia"], i["detalle"], i["empaque"], i["cantidad"], i["precio"]) for i in datos["items"]] == [
        ("01468", "ALCOLVET X 250 ML", "FRASCO", 4, 36800.0),
        ("01704", "KAPUT 3.15% X 10 ML", "FRASCO", 5, 10100.0),
        ("02966", "MARAX", "12.5", 40, 7000.0),
    ]
    assert datos["advertencias"] == []


# Variante TB2 (Saboya): el precio sale sin decimales ("140,000").
_TEXTO_PRECIO_SIN_DECIMALES = """                                                      TRASLADO ENTRE BODEGAS
                                                      SABOYA NEW No:

 Nit: 74439231-1                                       _7MJ0I274L                          TB2 5585
  Concepto       SUGERIDO SEDE SABOYA BULTOS 04 DICIEMBRE          Pág:       1                Dic-07-2026
 VERIFICAR MERCANCIA Y CANTIDADES, SE CARGARA AL INVENTARIO COMO INDICA EL TRASLADO.

   Referencia                    Detalle                           Emb.              Cant                Precio
1476                  25-4-24 NUTRIMON BULTO                                       20.00                     140,000
02238                 CERDA GESTACION NARANJA P X 40K BULTO                          3.00                      79,700

  Bodega:01         BODEGA VENTAS                     Peso           Totales         23.00         0.00     2,839,100.00
  Destino:25        BODEGA SABOYA
"""


def test_precio_sin_decimales():
    datos = pdf.parsear_traslado_bodega(_TEXTO_PRECIO_SIN_DECIMALES)
    assert datos["numero"] == "TB2-5585"
    assert datos["destino_texto"] == "BODEGA SABOYA"
    assert [(i["referencia"], i["detalle"], i["empaque"], i["cantidad"], i["precio"]) for i in datos["items"]] == [
        ("1476", "25-4-24 NUTRIMON", "BULTO", 20, 140000.0),
        ("02238", "CERDA GESTACION NARANJA P X 40K", "BULTO", 3, 79700.0),
    ]
    assert datos["advertencias"] == []


# --------------------------- NIT del encabezado ---------------------------


def test_lee_el_nit_del_encabezado(borrador):
    assert borrador["nit"] == "74439231-1"


def test_lee_el_nit_en_las_variantes_del_encabezado():
    assert pdf.parsear_traslado_bodega(_TEXTO_CON_COSTO)["nit"] == "74439231-1"
    assert pdf.parsear_traslado_bodega(_TEXTO_SIN_PRECIO)["nit"] == "1053323036-5"
    assert pdf.parsear_traslado_bodega(_TEXTO_CANTIDAD_PEGADA)["nit"] == "1053323036-5"
    assert pdf.parsear_traslado_bodega(_TEXTO_NUMERO_SIN_GUION)["nit"] == "74439231-1"


def test_el_nit_normaliza_espacios_y_puntos():
    texto = _TEXTO_SIN_PRECIO.replace("Nit: 1053323036-5", "Nit:   1.053.323.036 - 5  ")
    assert pdf.parsear_traslado_bodega(texto)["nit"] == "1053323036-5"


def test_sin_nit_en_el_encabezado_devuelve_none():
    texto = _TEXTO_SIN_PRECIO.replace("Nit: 1053323036-5", "")
    assert pdf.parsear_traslado_bodega(texto)["nit"] is None


def test_un_nit_fuera_del_encabezado_no_cuenta():
    texto = _TEXTO_SIN_PRECIO.replace("Nit: 1053323036-5", "") + "\n Nit: 74439231-1\n"
    assert pdf.parsear_traslado_bodega(texto)["nit"] is None
