"""Agente de entregas: SysCafe -> backend de despachos.

Lee los archivos DBF de SysCafe en modo ESTRICTAMENTE de solo lectura (cada
archivo se abre unicamente con "rb"; nunca se escribe, bloquea ni renombra nada
dentro de la carpeta de SysCafe, y nunca se lista el directorio: los archivos
se abren por nombre) y envia al backend todas las facturas nuevas de los tipos
configurados, con todos sus productos, para que queden pre-creadas como entregas
pendientes. Cada producto lleva `sugerido_bodega` (regla de bodega: unidad, grupo/
subgrupo o peso, o excepcion) y su `unidad`, `grupo` y `subgrupo`; el backend decide cuales cuentan como pendientes de bodega y los
demas quedan como "otros productos" que el bodeguero puede registrar.

Solo usa la biblioteca estandar. Cada lanzamiento del Programador de tareas (cada 1 minuto) revisa durante una
ventana de ~50 s: cada 5 s mira solo el tamano de DOCUMENT.DBF y del IT del mes
y, unicamente si cambio alguno, abre las tablas y lee lo nuevo desde los
cursores. Una factura se envia cuando lleva 10 s sin cambios (los renglones se
escriben unos segundos despues del encabezado). El bloqueo se mantiene toda la
ventana, asi el proceso termina antes del siguiente lanzamiento.

Uso:
  pythonw -I agente_entregas.py             # corrida normal (Programador de tareas, cada 1 minuto)
  python  -I agente_entregas.py --iniciar   # fija los cursores al final actual (sin historico)
  python  -I agente_entregas.py --simular   # una sola pasada: lee todo y muestra lo que enviaria, sin enviar ni guardar

Archivos propios (carpeta BASE, fuera de SysCafe): config.json, token.txt,
estado.json, agente.log, agente.lock.
"""

from __future__ import annotations  # anotaciones modernas tambien en Python 3.8 (Windows Server 2012)

import argparse
import json
import os
import re
import struct
import sys
import time
import urllib.error
import urllib.request
from datetime import date, datetime, timedelta
from pathlib import Path

def carpeta_base(script: Path, entorno) -> Path:
    """Carpeta de config/estado/log: ENTREGAS_AGENTE_DIR si existe; si no, la del propio
    script cuando tiene config.json al lado (instalacion en el servidor); si no, la del usuario."""
    if entorno.get("ENTREGAS_AGENTE_DIR"):
        return Path(entorno["ENTREGAS_AGENTE_DIR"])
    if (script.parent / "config.json").exists():
        return script.parent
    return Path.home() / ".syscafe" / "entregas"


BASE = carpeta_base(Path(__file__).resolve(), os.environ)
RUTA_CONFIG = BASE / "config.json"
RUTA_TOKEN = BASE / "token.txt"
RUTA_ESTADO = BASE / "estado.json"
RUTA_LOG = BASE / "agente.log"
RUTA_BLOQUEO = BASE / "agente.lock"
RUTA_CACHE_ARTICULOS = BASE / "articulos_cache.json"  # copia local de ARTICULO.DBF (ver cargar_articulos)

CONFIG_DEFECTO = {
    "contab_dir": "//26.178.1.119/SysCafe/Gestion1/Datos/FABIAN/Contab",
    "api_url": "",
    "tipos": ["FEI", "FEV", "EDP", "FEG", "RSF"],
}

# Unidades de ARTICULO que se entregan en bodega (comparacion en mayusculas y sin espacios).
UNIDADES_BODEGA = {"BULTO", "KILO", "LIBRA", "CUARTO", "ROLLO", "@RROBA"}
CUENTA_INVENTARIO = "1435"  # el renglon de costo (6135...) repite ARTCANT: solo cuentan los de inventario
LOTE_MAX = 200
DIAS_MAX_PENDIENTE = 3
BLOQUEO_VENCE_SEG = 30 * 60
LOG_MAX_BYTES = 1_000_000
INTERVALO_REVISION_S = 5  # cada cuanto se miran los tamanos de los archivos dentro de la ventana
VENTANA_S = 50  # no se inicia ninguna revision nueva pasado este tiempo (el proceso termina antes del siguiente lanzamiento)
ESPERA_COMPLETA_S = 10  # segundos sin cambios para dar por completa una factura y enviarla
MINUTOS_RELECTURA_ARTICULOS = 10  # pausa minima para releer ARTICULO.DBF si llega una referencia desconocida


# ----------------------------------------------------------------------------- DBF (solo lectura)

class TablaDbf:
    def __init__(self, ruta: Path):
        self.ruta = ruta
        with open(ruta, "rb") as f:
            cab = f.read(32)
            self.total, self.largo_cab, self.largo_reg = struct.unpack("<IHH", cab[4:12])
            self.campos, pos = [], 1
            while True:
                d = f.read(32)
                if not d or d[0] == 0x0D:
                    break
                self.campos.append((d[:11].split(b"\0")[0].decode("ascii"), chr(d[11]), pos, d[16]))
                pos += d[16]

    def _parsear(self, crudo: bytes) -> dict:
        reg = {"_borrado": crudo[0:1] == b"*"}
        for nombre, tipo, pos, largo in self.campos:
            v = crudo[pos:pos + largo]
            try:
                if tipo in "CV":
                    reg[nombre] = v.decode("cp1252", errors="replace").strip()
                elif tipo in "NF":
                    s = v.strip()
                    reg[nombre] = float(s) if s and s not in (b".", b"-") else 0.0
                elif tipo == "D":
                    s = v.decode("ascii").strip()
                    reg[nombre] = s and date(int(s[:4]), int(s[4:6]), int(s[6:8])).isoformat()
                elif tipo == "L":
                    reg[nombre] = v in (b"T", b"t", b"Y", b"y")
            except ValueError:
                reg[nombre] = None
        return reg

    def leer(self, desde: int, hasta: int, bloque: int = 5000):
        """Entrega (indice, registro) para desde <= indice < hasta, del mas viejo al mas nuevo."""
        with open(self.ruta, "rb") as f:
            i = desde
            while i < hasta:
                n = min(bloque, hasta - i)
                f.seek(self.largo_cab + i * self.largo_reg)
                datos = f.read(n * self.largo_reg)
                for j in range(len(datos) // self.largo_reg):
                    yield i + j, self._parsear(datos[j * self.largo_reg:(j + 1) * self.largo_reg])
                i += n


# ----------------------------------------------------------------------------- logica pura

def normalizar_numero(numero: str) -> str:
    """'0000166542' -> '166542' (sin ceros a la izquierda; '0000' -> '0')."""
    return str(numero).strip().lstrip("0") or "0"


def clave_doc(tipo: str, numero: str) -> str:
    return f"{str(tipo).strip().upper()}-{normalizar_numero(numero)}"


# Regla "bodega por regla" (unidad O grupo/subgrupo O peso). Es la misma de
# apps/backend/app/services/es_bodega.py: este agente es autonomo (solo biblioteca
# estandar), asi que si algo cambia aqui hay que cambiarlo alla y en las dos pruebas.
SUBGRUPOS_BODEGA = {"G3A", "G3B", "G3C", "G3E", "G3F", "G3H"}  # cerdos, aves, ganado, peces, sales, equinos
GRUPO_ANTIGUO_BODEGA = "00000003"  # grupo viejo de concentrados y sales
PESO_MINIMO_KG = 10.0
_P = r"(?<![A-Z0-9])"  # inicio de palabra
_F = r"(?![A-Z0-9])"  # fin de palabra
_UNIDAD_KG = r"(?:KGS?|KLS?|KILOS?|K)"
_LIQUIDO = re.compile(
    _P + r"(?:LTS?|LTR|LTRS|LITROS?|ML|CC|GALON|GALONES)" + _F
    + r"|\d\s*(?:LTS?|LTRS?|LITROS?)" + _F
)
_ACCESORIO = re.compile(_P + r"(?:VASO|MEDIDOR)" + _F)
_OBSOLETO = re.compile(r"NO\s+FACTURAR|" + _P + r"N/F" + _F + r"|" + _P + r"NO/F" + _F + r"|\*\*|ELIMINADO")
# "X 25KG", "* 40 KILOS", "X 12.5KG": el numero va justo despues de X o * (la X no puede ir pegada a letras).
_PESO_CON_X = re.compile(r"(?:" + _P + r"X|\*)\s*(\d{1,4}(?:[.,]\d+)?)\s*" + _UNIDAD_KG + _F)
# Numero suelto de 2 a 4 digitos como palabra aparte ("FERTILIZANTE 50 KG"); no "NPK20 KL" ni "(1.59 KG)".
_PESO_SUELTO = re.compile(r"(?<![A-Z0-9.,])(\d{2,4})\s*(?:KGS?|KLS?|KILOS?)" + _F)


def unidad_es_de_bodega(unidad: str) -> bool:
    return (unidad or "").strip().upper() in UNIDADES_BODEGA


def peso_en_kg(detalle: str):
    """Mayor peso en kg que declara la descripcion, o None. Estricto: "X 3.5 LB (1.59 KG)" no da 59 ni 1.59."""
    texto = (detalle or "").upper()
    pesos = [float(m.group(1).replace(",", ".")) for m in _PESO_CON_X.finditer(texto)]
    pesos += [float(m.group(1)) for m in _PESO_SUELTO.finditer(texto)]
    return max(pesos) if pesos else None


def es_bodega_por_regla(unidad: str, grupo: str, subgrupo: str, detalle: str) -> bool:
    """Unidad de bodega; o subgrupo G3A/B/C/E/F/H o grupo 00000003 (salvo liquidos y accesorios);
    o subgrupo/grupo G3x/G4x con >= 10 kg declarados y que no sea liquido. Las dos ultimas
    reglas no aplican a articulos obsoletos (NO FACTURAR, N/F, NO/F, **, ELIMINADO)."""
    if unidad_es_de_bodega(unidad):
        return True
    texto = (detalle or "").upper()
    grupo = (grupo or "").strip().upper()
    subgrupo = (subgrupo or "").strip().upper()
    if _OBSOLETO.search(texto) or _LIQUIDO.search(texto):
        return False
    if (subgrupo in SUBGRUPOS_BODEGA or grupo == GRUPO_ANTIGUO_BODEGA) and not _ACCESORIO.search(texto):
        return True
    if subgrupo[:2] in ("G3", "G4") or grupo in ("G3", "G4"):
        peso = peso_en_kg(detalle)
        return peso is not None and peso >= PESO_MINIMO_KG
    return False


def es_de_bodega(unidad: str, referencia: str, excepciones, grupo: str = "", subgrupo: str = "",
                 detalle: str = "") -> bool:
    """Producto de bodega: regla (unidad, grupo/subgrupo o peso) o referencia en la lista de excepciones del backend."""
    if referencia in excepciones:
        return True
    return es_bodega_por_regla(unidad, grupo, subgrupo, detalle)


def es_linea_inventario(reg: dict) -> bool:
    return (not reg.get("_borrado")) and str(reg.get("CODPUC", "")).startswith(CUENTA_INVENTARIO)


def armar_items(lineas: list[dict], articulos: dict, excepciones) -> list[dict]:
    """Todos los productos de una factura. La salida viene como ARTCANT negativo: se
    suma por referencia, se invierte el signo y solo se conservan cantidades > 0.
    `sugerido_bodega` aplica la regla completa (unidad, grupo/subgrupo, peso o excepcion);
    `unidad`, `grupo` y `subgrupo` van aparte para que el backend decida por su cuenta
    y pueda recalcular cuando cambien las excepciones."""
    totales: dict[str, float] = {}
    for reg in lineas:
        if not es_linea_inventario(reg):
            continue
        ref = str(reg.get("ARTRELA", "")).strip()
        totales[ref] = totales.get(ref, 0.0) + float(reg.get("ARTCANT") or 0.0)
    items = []
    for ref, total in totales.items():
        cantidad = int(round(-total))
        if not ref or cantidad <= 0:
            continue
        art = articulos.get(ref) or {}
        unidad = (art.get("unidad") or "").strip().upper()
        grupo = (art.get("grupo") or "").strip().upper()
        subgrupo = (art.get("subgrupo") or "").strip().upper()
        descripcion = (art.get("detalle") or "").strip() or ref
        items.append({
            "referencia": ref,
            "descripcion": descripcion,
            "cantidad": cantidad,
            "unidad": unidad,
            "grupo": grupo,
            "subgrupo": subgrupo,
            "sugerido_bodega": es_de_bodega(unidad, ref, excepciones, grupo, subgrupo, descripcion),
        })
    return items


def armar_facturas(pendientes: dict, lineas_por_clave: dict, articulos: dict, excepciones):
    """(facturas listas para enviar, claves descartadas por no tener ningun renglon
    de inventario). Las facturas sin productos de bodega SI se envian."""
    facturas, descartadas = [], []
    for clave, p in pendientes.items():
        items = armar_items(lineas_por_clave.get(clave, []), articulos, excepciones)
        if not items:
            descartadas.append(clave)
            continue
        facturas.append({
            "tipo": p["tipo"],
            "numero": normalizar_numero(p["numero"]),
            "fecha": p["fecha"],
            "bodega": p.get("bodega"),
            "items": items,
        })
    return facturas, descartadas


def esta_lista(p: dict, ahora: datetime) -> bool:
    """Los renglones se escriben a los pocos segundos del encabezado: una factura
    se envia cuando lleva ESPERA_COMPLETA_S sin cambios (ultimo_cambio). Un
    pendiente de un estado.json viejo usa visto_en; sin ninguna marca valida se
    considera lista."""
    marca = p.get("ultimo_cambio") or p.get("visto_en")
    try:
        ultimo = datetime.fromisoformat(marca)
    except (TypeError, ValueError):
        return True
    return (ahora - ultimo).total_seconds() >= ESPERA_COMPLETA_S


def lotes(lista: list, tamano: int):
    for i in range(0, len(lista), tamano):
        yield lista[i:i + tamano]


def vencida(p: dict, ahora: datetime) -> bool:
    try:
        visto = datetime.fromisoformat(p["visto_en"])
    except (KeyError, ValueError):
        return False
    return ahora - visto > timedelta(days=DIAS_MAX_PENDIENTE)


# ----------------------------------------------------------------------------- utilidades

def registrar(mensaje: str):
    linea = f"{datetime.now():%Y-%m-%d %H:%M:%S} {mensaje}"
    try:
        print(linea)
    except (OSError, AttributeError):  # pythonw no tiene consola
        pass
    BASE.mkdir(parents=True, exist_ok=True)
    try:
        if RUTA_LOG.exists() and RUTA_LOG.stat().st_size > LOG_MAX_BYTES:
            os.replace(RUTA_LOG, RUTA_LOG.with_suffix(".log.1"))
    except OSError:
        pass
    with open(RUTA_LOG, "a", encoding="utf-8") as f:
        f.write(linea + "\n")


def guardar_json(ruta: Path, datos):
    """Escritura atomica: archivo temporal + os.replace (solo en la carpeta propia)."""
    tmp = ruta.with_suffix(ruta.suffix + ".tmp")
    tmp.write_text(json.dumps(datos, ensure_ascii=False, indent=1), encoding="utf-8")
    os.replace(tmp, ruta)


def cargar_json(ruta: Path, defecto):
    return json.loads(ruta.read_text(encoding="utf-8")) if ruta.exists() else defecto


def cargar_config() -> dict:
    config = {**CONFIG_DEFECTO, **cargar_json(RUTA_CONFIG, {})}
    config["tipos"] = [str(t).strip().upper() for t in config["tipos"]]
    return config


def leer_token() -> str:
    return RUTA_TOKEN.read_text(encoding="utf-8-sig").strip()  # nunca se registra en el log


def fecha_doc(r: dict) -> str:
    try:
        return date(int(r["ANO"]), int(r["MES"]), int(r["DIA"])).isoformat()
    except (TypeError, ValueError, KeyError):
        return date.today().isoformat()


def archivo_it(contab: Path, mes: str) -> Path:
    return contab / f"IT{mes}.DBF"


def bloquear() -> bool:
    """Una sola corrida a la vez; un bloqueo de mas de 30 minutos se considera vencido."""
    BASE.mkdir(parents=True, exist_ok=True)
    try:
        if RUTA_BLOQUEO.exists() and time.time() - RUTA_BLOQUEO.stat().st_mtime > BLOQUEO_VENCE_SEG:
            RUTA_BLOQUEO.unlink(missing_ok=True)
        fd = os.open(RUTA_BLOQUEO, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
    except FileExistsError:
        return False
    with os.fdopen(fd, "w") as f:
        f.write(str(os.getpid()))
    return True


# ----------------------------------------------------------------------------- HTTP

def pedir(metodo: str, url: str, token: str, cuerpo=None):
    """(codigo HTTP, json). Codigo 0 = sin red / tiempo agotado."""
    datos = json.dumps(cuerpo).encode("utf-8") if cuerpo is not None else None
    peticion = urllib.request.Request(
        url, data=datos, method=metodo,
        headers={"Content-Type": "application/json", "X-Syscafe-Token": token},
    )
    try:
        with urllib.request.urlopen(peticion, timeout=60) as r:
            return r.status, json.loads(r.read().decode("utf-8") or "{}")
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read().decode("utf-8"))
        except ValueError:
            return e.code, {}
    except (urllib.error.URLError, TimeoutError, OSError, ValueError) as e:
        return 0, {"error": type(e).__name__}


def es_reintentable(codigo: int) -> bool:
    return codigo == 0 or codigo >= 500 or codigo in (401, 503)


# ----------------------------------------------------------------------------- lectura de SysCafe

def iniciar(config: dict):
    """Fija los cursores al final actual de DOCUMENT y del IT del mes (sin historico)."""
    contab = Path(config["contab_dir"])
    mes = f"{date.today():%Y%m}"
    ruta_it = archivo_it(contab, mes)
    estado = {
        "mes": mes,
        "cursor_doc": TablaDbf(contab / "DOCUMENT.DBF").total,
        "cursor_it": TablaDbf(ruta_it).total if ruta_it.exists() else 0,
        "corrida": 0,
        "pendientes": {},
        "huerfanas": {},
        "excepciones": [],
    }
    guardar_json(RUTA_ESTADO, estado)
    registrar(f"INICIO: cursores DOCUMENT={estado['cursor_doc']} IT{mes}={estado['cursor_it']}")


def meses_a_leer(estado: dict) -> list[str]:
    """Mes del cursor y, si ya cambio el mes, tambien el actual."""
    hoy_mes = f"{date.today():%Y%m}"
    return [estado["mes"]] + ([hoy_mes] if hoy_mes != estado["mes"] else [])


def firmas_origen(contab: Path, estado: dict) -> tuple:
    """Tamanos de DOCUMENT.DBF y de los IT a leer, sin abrir ninguna tabla.
    Un IT que aun no existe cuenta como None; un DOCUMENT ausente lanza OSError."""
    firmas = [(contab / "DOCUMENT.DBF").stat().st_size]
    for mes in meses_a_leer(estado):
        try:
            firmas.append(archivo_it(contab, mes).stat().st_size)
        except FileNotFoundError:
            firmas.append(None)
    return tuple(firmas)


def leer_documentos(estado: dict, contab: Path, tipos: list[str], ahora: datetime | None = None):
    doc = TablaDbf(contab / "DOCUMENT.DBF")
    ahora = (ahora or datetime.now()).isoformat(timespec="seconds")
    for _, r in doc.leer(estado["cursor_doc"], doc.total):
        tipo = str(r.get("TIPO", "")).strip().upper()
        if tipo not in tipos or r["_borrado"] or r.get("ANULADO"):
            continue
        k = clave_doc(tipo, r["NUMERO"])
        if k in estado["pendientes"]:
            continue
        estado["pendientes"][k] = {
            "tipo": tipo,
            "numero": normalizar_numero(r["NUMERO"]),
            "fecha": fecha_doc(r),
            "bodega": str(r.get("BODEGA1", "")).strip() or None,
            "visto_en": ahora,
            "ultimo_cambio": ahora,
            "corrida": estado["corrida"],
            "lineas": estado["huerfanas"].pop(k, {}).get("lineas", []),
        }
    estado["cursor_doc"] = doc.total


def leer_renglones(estado: dict, contab: Path, tipos: list[str], ahora: datetime | None = None):
    """IT{AAAAMM}: renglones 1435 de las facturas pendientes. Si cambio el mes,
    primero termina el archivo del mes anterior desde su cursor y luego empieza
    el nuevo desde 0."""
    ahora = (ahora or datetime.now()).isoformat(timespec="seconds")
    for mes in meses_a_leer(estado):
        ruta = archivo_it(contab, mes)
        if not ruta.exists():
            continue
        it = TablaDbf(ruta)
        desde = estado["cursor_it"] if mes == estado["mes"] else 0
        for _, r in it.leer(desde, it.total):
            tipo = str(r.get("TIPO", "")).strip().upper()
            if tipo not in tipos or not es_linea_inventario(r):
                continue
            k = clave_doc(tipo, r["NUMERO"])
            linea = {"ARTRELA": r["ARTRELA"], "ARTCANT": r["ARTCANT"], "CODPUC": r["CODPUC"], "_borrado": False}
            if k in estado["pendientes"]:
                estado["pendientes"][k]["lineas"].append(linea)
                estado["pendientes"][k]["ultimo_cambio"] = ahora
            else:
                # Renglon que llega antes que su encabezado: se guarda hasta que aparezca.
                h = estado["huerfanas"].setdefault(k, {"lineas": [], "visto_en": ahora})
                h["lineas"].append(linea)
        estado["mes"], estado["cursor_it"] = mes, it.total


def cargar_articulos(contab: Path, referencias: set[str], ahora: datetime | None = None) -> dict:
    """Detalle, unidad, grupo y subgrupo de las referencias pedidas. ARTICULO.DBF por la VPN tarda ~30 s,
    asi que se lee completo y se guarda en RUTA_CACHE_ARTICULOS: se relee al cambiar el
    dia, o si falta una referencia (producto nuevo) y ya pasaron MINUTOS_RELECTURA_ARTICULOS.
    Un cache del formato anterior (sin grupo/subgrupo) se considera vencido y se relee una vez."""
    if not referencias:
        return {}
    ahora = ahora or datetime.now()
    cache = cargar_json(RUTA_CACHE_ARTICULOS, {})
    try:
        leido_en = datetime.fromisoformat(cache.get("leido_en", ""))
    except ValueError:
        leido_en = None
    del_dia = leido_en is not None and leido_en.date() == ahora.date()
    catalogo = cache.get("articulos", {}) if del_dia else {}
    if not all("grupo" in a and "subgrupo" in a for a in catalogo.values()):
        del_dia, catalogo = False, {}  # formato anterior: se relee una vez
    faltan = referencias - catalogo.keys()
    pausa_vencida = leido_en is None or ahora - leido_en > timedelta(minutes=MINUTOS_RELECTURA_ARTICULOS)
    if not del_dia or (faltan and pausa_vencida):
        catalogo = {}
        tabla = TablaDbf(contab / "ARTICULO.DBF")
        for _, r in tabla.leer(0, tabla.total):
            ref = str(r.get("REFERENCIA", "")).strip()
            if ref and not r["_borrado"]:
                catalogo[ref] = {
                    "detalle": r.get("DETALLE", ""), "unidad": r.get("UNIDAD", ""),
                    "grupo": r.get("GRUPO") or "", "subgrupo": r.get("SUBGRUPO") or "",
                }
        guardar_json(RUTA_CACHE_ARTICULOS, {"leido_en": ahora.isoformat(timespec="seconds"), "articulos": catalogo})
    return {ref: catalogo[ref] for ref in referencias if ref in catalogo}


# ----------------------------------------------------------------------------- una corrida

def enviar_facturas(url: str, token: str, facturas: list[dict]):
    """Envia en lotes. Devuelve (claves aceptadas o rechazadas definitivamente, hubo_error_reintentable)."""
    cerradas: set[str] = set()
    for lote in lotes(facturas, LOTE_MAX):
        codigo, resp = pedir("POST", url, token, {"facturas": lote})
        if codigo == 200:
            cerradas.update(clave_doc(f["tipo"], f["numero"]) for f in lote)
            registrar(f"ENVIADO lote de {len(lote)}: {resp}")
        elif es_reintentable(codigo):
            registrar(f"REINTENTAR: HTTP {codigo}")
            return cerradas, True
        else:
            # Rechazo del lote (ej. 422): se prueba una por una para aislar la mala.
            for f in lote:
                c, r = pedir("POST", url, token, {"facturas": [f]})
                k = clave_doc(f["tipo"], f["numero"])
                if es_reintentable(c):
                    registrar(f"REINTENTAR: HTTP {c}")
                    return cerradas, True
                if c != 200:
                    registrar(f"DESCARTADA {k}: HTTP {c}")
                cerradas.add(k)
    return cerradas, False


def procesar_listos(estado: dict, contab: Path, api: str, token: str, excepciones: set,
                    ahora: datetime) -> tuple[bool, bool]:
    """Descarta lo vencido, arma y envia las facturas ya completas.
    Devuelve (intento_enviar, hubo_error_reintentable)."""
    for k in [k for k, p in estado["pendientes"].items() if vencida(p, ahora)]:
        registrar(f"DESCARTADA por antigua (> {DIAS_MAX_PENDIENTE} dias) {k}")
        del estado["pendientes"][k]
    for k in [k for k, h in estado["huerfanas"].items() if vencida(h, ahora)]:
        del estado["huerfanas"][k]

    listos = {k: p for k, p in estado["pendientes"].items() if esta_lista(p, ahora)}
    referencias = {str(r["ARTRELA"]).strip() for p in listos.values() for r in p["lineas"]}
    articulos = cargar_articulos(contab, referencias)
    facturas, descartadas = armar_facturas(
        listos, {k: p["lineas"] for k, p in listos.items()}, articulos, excepciones
    )
    for k in descartadas:
        registrar(f"DESCARTADA sin renglones de inventario {k}")
        del estado["pendientes"][k]
    if not facturas:
        return False, False
    cerradas, reintentar = enviar_facturas(f"{api}/syscafe/facturas", token, facturas)
    for k in cerradas:
        estado["pendientes"].pop(k, None)
    return True, reintentar


def correr_ventana(estado: dict, contab: Path, tipos: list[str], api: str, token: str, excepciones: set,
                   *, ahora_fn=datetime.now, dormir=time.sleep, reloj=time.monotonic):
    """Revisa SysCafe durante VENTANA_S: cada INTERVALO_REVISION_S compara tamanos y solo
    si cambiaron abre las tablas. Guarda estado.json cuando cambia. Un OSError (VPN
    caida) registra un aviso y cierra la ventana; la proxima corrida reintenta."""
    inicio = reloj()
    firma_previa = None
    latido_enviado = False
    while True:
        antes = json.dumps(estado, sort_keys=True)
        try:
            firma = firmas_origen(contab, estado)
            if firma != firma_previa:
                firma_previa = firma  # se anota antes de leer: si crece mientras se lee, el proximo tick relee
                ahora = ahora_fn()
                leer_documentos(estado, contab, tipos, ahora)
                leer_renglones(estado, contab, tipos, ahora)
            intento_envio, reintentar = procesar_listos(estado, contab, api, token, excepciones, ahora_fn())
            if json.dumps(estado, sort_keys=True) != antes:
                guardar_json(RUTA_ESTADO, estado)
            if reintentar:
                return  # API caida: no insistir cada pocos segundos; la proxima corrida reintenta
        except OSError as e:
            registrar(f"AVISO: sin acceso a SysCafe ({type(e).__name__}: {e}); se cierra la ventana y la proxima corrida reintenta")
            return
        if not latido_enviado and not intento_envio:
            codigo, _ = pedir("POST", f"{api}/syscafe/facturas", token, {"facturas": []})  # latido
            if codigo != 200:
                registrar(f"AVISO: latido sin respuesta (HTTP {codigo})")
        latido_enviado = True  # a lo sumo un latido por lanzamiento, y solo en el primer tick
        dormir(INTERVALO_REVISION_S)
        if reloj() - inicio >= VENTANA_S:
            return


def ejecutar(simular: bool):
    config = cargar_config()
    estado = cargar_json(RUTA_ESTADO, None)
    if not estado:
        sys.exit("Falta iniciar: python -I agente_entregas.py --iniciar")
    contab = Path(config["contab_dir"])
    tipos = config["tipos"]
    api = config["api_url"].rstrip("/")
    try:
        token = leer_token()
    except OSError:
        token = ""
        if not simular:
            registrar("ERROR: falta token.txt")
            return

    estado["corrida"] = estado.get("corrida", 0) + 1
    estado.setdefault("huerfanas", {})
    estado.setdefault("excepciones", [])

    # Excepciones: del backend una vez por lanzamiento; si falla se usa la ultima lista guardada.
    if api and token:
        codigo, resp = pedir("GET", f"{api}/syscafe/excepciones", token)
        if codigo == 200 and isinstance(resp.get("referencias"), list):
            estado["excepciones"] = [str(x) for x in resp["referencias"]]
        else:
            registrar(f"AVISO: no se pudieron leer las excepciones (HTTP {codigo}); se usa la lista guardada")
    excepciones = set(estado["excepciones"])

    if simular:
        # Una sola pasada, sin espera ni envio ni estado: se muestra todo lo leido.
        leer_documentos(estado, contab, tipos)
        leer_renglones(estado, contab, tipos)
        referencias = {str(r["ARTRELA"]).strip() for p in estado["pendientes"].values() for r in p["lineas"]}
        articulos = cargar_articulos(contab, referencias)
        facturas, descartadas = armar_facturas(
            estado["pendientes"], {k: p["lineas"] for k, p in estado["pendientes"].items()}, articulos, excepciones
        )
        print(json.dumps({"facturas": facturas, "sin_renglones_de_inventario": descartadas}, ensure_ascii=False, indent=1))
        return

    correr_ventana(estado, contab, tipos, api, token, excepciones)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--iniciar", action="store_true")
    ap.add_argument("--simular", action="store_true")
    args = ap.parse_args()

    if not bloquear():
        print("Otra ejecucion sigue en curso.")
        return
    try:
        if args.iniciar:
            iniciar(cargar_config())
        else:
            ejecutar(args.simular)
    except Exception as e:  # noqa: BLE001 - la tarea programada debe registrar, no fallar en silencio
        registrar(f"ERROR {type(e).__name__}: {e}")
        raise
    finally:
        RUTA_BLOQUEO.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
