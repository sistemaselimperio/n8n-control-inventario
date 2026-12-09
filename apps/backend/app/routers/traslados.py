"""Modulo Traslados del dashboard: comprobantes de salida e ingreso entre
puntos (ver app/services/traslados.py). Solo sesion Bearer (sin token legacy);
los perfiles y su alcance estan en app/services/permisos_traslados.py.

Las rutas estaticas (/traslados/puntos, /traslados/comprobantes...) se declaran
antes que /traslados/{traslado_id}.
"""

from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import JSONResponse

from app.models.traslado import DevolverRequest, TrasladoEditar, receptor_id_valido
from app.services import receptores_punto
from app.services import traslados as servicio
from app.services.permisos_traslados import (
    PerfilTraslados,
    perfil_traslados,
    requiere_escritura_traslados,
    requiere_gestion_traslados,
)
from app.services.storage_evidencia import StorageNoDisponible
from app.services.traslados_reglas import (
    MAX_ARCHIVOS_POR_PETICION,
    MAX_BYTES_FIRMA,
    MAX_BYTES_PDF,
    ComprobanteDuplicado,
    DatoInvalido,
    EstadoNoPermitido,
    NoSePuedeEnviar,
    SinPermiso,
    TrasladoNoEncontrado,
)

router = APIRouter(prefix="/traslados", tags=["traslados"])

EstadoComprobante = Literal["pendiente", "confirmado", "devuelto"]
TipoComprobante = Literal["salida", "ingreso"]
EstadoTraslado = Literal["borrador", "enviado"]

_ERRORES = (
    TrasladoNoEncontrado,
    SinPermiso,
    EstadoNoPermitido,
    ComprobanteDuplicado,
    DatoInvalido,
    servicio.PdfTrasladoInvalido,
    StorageNoDisponible,
)


def _http(exc: Exception) -> HTTPException:
    """Traduce una excepcion del servicio a su respuesta HTTP."""
    if isinstance(exc, TrasladoNoEncontrado):
        codigo = 404
    elif isinstance(exc, SinPermiso):
        codigo = 403
    elif isinstance(exc, (EstadoNoPermitido, ComprobanteDuplicado)):
        codigo = 409
    elif isinstance(exc, (DatoInvalido, servicio.PdfTrasladoInvalido)):
        codigo = 422
    else:  # StorageNoDisponible
        codigo = 502
    return HTTPException(status_code=codigo, detail=str(exc))


def _filtro_empresa(valor: str | None, *, admite_sin: bool) -> str | None:
    """UUID de la empresa, o "sin" (traslados sin empresa) si se admite; 422 si no es ninguno."""
    valor = _texto(valor)
    if valor is None:
        return None
    if admite_sin and valor == servicio.SIN_EMPRESA:
        return valor
    try:
        return str(UUID(valor))
    except ValueError:
        raise HTTPException(status_code=422, detail="La empresa indicada no es válida") from None


def _texto(valor: str | None) -> str | None:
    valor = (valor or "").strip()
    return valor or None


async def _leer(archivo: UploadFile, maximo: int) -> bytes:
    """Lee a lo sumo `maximo` + 1 bytes: ese byte de mas basta para que el
    servicio detecte el exceso sin cargar el archivo completo en memoria."""
    return await archivo.read(maximo + 1)


# ---------------------------------------------------------------------------
# Lecturas
# ---------------------------------------------------------------------------


@router.get("/puntos")
async def puntos(perfil: PerfilTraslados = Depends(perfil_traslados)) -> list[dict]:
    """Puntos activos para los selectores: [{id, nombre, codigo, es_interna}].
    Un usuario de punto solo recibe el suyo."""
    return await servicio.puntos_para_traslados(perfil)


@router.get("/empresas")
async def empresas(perfil: PerfilTraslados = Depends(perfil_traslados)) -> list[dict]:
    """Empresas activas para las pestanas y selectores: [{id, nombre, nit}].
    Todos los perfiles ven las dos (no hay permisos por empresa)."""
    return await servicio.empresas_para_traslados(perfil)


@router.get("/resumen")
async def resumen(perfil: PerfilTraslados = Depends(perfil_traslados)) -> dict:
    """Conteos para las insignias de las pestanas: {empresas: [{empresa_id,
    nombre, nit, borradores, pendientes}], sin_empresa: {borradores,
    pendientes}}. Un perfil de punto solo cuenta lo suyo."""
    return await servicio.resumen_por_empresa(perfil)


@router.get("/puntos/{punto_id}/receptores")
async def receptores_del_punto(punto_id: UUID, perfil: PerfilTraslados = Depends(perfil_traslados)) -> list[dict]:
    """Receptores activos del punto para el modal de confirmar/devolver:
    [{id, nombre, cedula}]. Un perfil de otro punto recibe 404."""
    try:
        return await receptores_punto.listar_activos_de_punto(perfil, str(punto_id))
    except _ERRORES as exc:
        raise _http(exc) from exc


@router.get("/comprobantes")
async def listar_comprobantes(
    punto_id: UUID | None = None,
    estado: EstadoComprobante | None = None,
    tipo: TipoComprobante | None = None,
    q: Annotated[str | None, Query(max_length=100)] = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
    empresa_id: str | None = None,
    perfil: PerfilTraslados = Depends(perfil_traslados),
) -> dict:
    """Comprobantes (uno por fila), nuevos primero: {total, items}. `q` busca por
    numero o nombre de archivo; `empresa_id` filtra por empresa. Un perfil
    limitado a un punto solo ve el suyo."""
    return await servicio.listar_comprobantes(
        perfil,
        punto_id=None if punto_id is None else str(punto_id),
        estado=estado,
        tipo=tipo,
        q=_texto(q),
        limit=limit,
        offset=offset,
        empresa_id=_filtro_empresa(empresa_id, admite_sin=False),
    )


@router.get("/comprobantes/{comprobante_id}")
async def detalle_comprobante(comprobante_id: UUID, perfil: PerfilTraslados = Depends(perfil_traslados)) -> dict:
    """Comprobante con `historial` (eventos de logs) y el resumen de su `traslado`."""
    try:
        return await servicio.detalle_comprobante(perfil, str(comprobante_id))
    except _ERRORES as exc:
        raise _http(exc) from exc


@router.get("")
async def listar_traslados(
    estado: EstadoTraslado | None = None,
    punto_id: UUID | None = None,
    q: Annotated[str | None, Query(max_length=100)] = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
    empresa_id: str | None = None,
    perfil: PerfilTraslados = Depends(perfil_traslados),
) -> dict:
    """Traslados (uno por PDF) con sus comprobantes incrustados: {total, items}.
    `empresa_id` filtra por empresa ("sin" = los que aun no tienen empresa)."""
    return await servicio.listar_traslados(
        perfil,
        estado=estado,
        punto_id=None if punto_id is None else str(punto_id),
        q=_texto(q),
        limit=limit,
        offset=offset,
        empresa_id=_filtro_empresa(empresa_id, admite_sin=True),
    )


# ---------------------------------------------------------------------------
# Subida y gestion del borrador
# ---------------------------------------------------------------------------


@router.post("/subir")
async def subir(
    archivos: list[UploadFile] = File(...),
    perfil: PerfilTraslados = Depends(requiere_gestion_traslados),
) -> dict:
    """Sube uno o varios PDFs "TRASLADO ENTRE BODEGAS" (campo multipart
    `archivos`, repetido). Responde 200 con {resultados: [{archivo, resultado:
    creado|borrador|duplicado|error, detalle, traslado, empresa?,
    comprobante_existente?}]}: cada PDF va a la empresa de su NIT (`empresa`:
    {id, nombre, nit}, o null si no se reconocio y queda en borrador); un
    archivo malo no afecta a los demas."""
    if len(archivos) > MAX_ARCHIVOS_POR_PETICION:
        raise HTTPException(status_code=413, detail=f"Máximo {MAX_ARCHIVOS_POR_PETICION} archivos por envío")
    leidos = [(a.filename or "traslado.pdf", await _leer(a, MAX_BYTES_PDF)) for a in archivos]
    try:
        return {"resultados": await servicio.subir_pdfs(leidos, perfil)}
    except _ERRORES as exc:
        raise _http(exc) from exc


@router.patch("/{traslado_id}")
async def editar(
    traslado_id: UUID, payload: TrasladoEditar, perfil: PerfilTraslados = Depends(requiere_gestion_traslados)
) -> dict:
    """Completa un borrador. Solo se aplican los campos enviados; un null borra el
    dato. Devuelve el traslado con sus advertencias recalculadas."""
    cambios = {campo: getattr(payload, campo) for campo in payload.model_fields_set}
    if not cambios:
        raise HTTPException(status_code=422, detail="No hay cambios que guardar")
    try:
        return await servicio.editar_borrador(perfil, str(traslado_id), cambios)
    except _ERRORES as exc:
        raise _http(exc) from exc


@router.post("/{traslado_id}/enviar")
async def enviar(traslado_id: UUID, perfil: PerfilTraslados = Depends(requiere_gestion_traslados)) -> dict:
    """Genera los comprobantes de un borrador completo y lo marca 'enviado'."""
    try:
        return await servicio.enviar(perfil, str(traslado_id))
    except NoSePuedeEnviar as exc:
        # Ademas del texto, la lista para pintarla en el formulario del borrador.
        return JSONResponse(status_code=422, content={"detail": str(exc), "advertencias": exc.advertencias})
    except _ERRORES as exc:
        raise _http(exc) from exc


@router.delete("/{traslado_id}")
async def eliminar(traslado_id: UUID, perfil: PerfilTraslados = Depends(requiere_gestion_traslados)) -> dict:
    """Borrado definitivo: filas y archivos de Storage (PDFs y firmas)."""
    try:
        return await servicio.eliminar(perfil, str(traslado_id))
    except _ERRORES as exc:
        raise _http(exc) from exc


@router.get("/{traslado_id}")
async def detalle_traslado(traslado_id: UUID, perfil: PerfilTraslados = Depends(perfil_traslados)) -> dict:
    """Traslado con renglones del PDF, comprobantes e historial."""
    try:
        return await servicio.detalle_traslado(perfil, str(traslado_id))
    except _ERRORES as exc:
        raise _http(exc) from exc


# ---------------------------------------------------------------------------
# Resolucion de un comprobante
# ---------------------------------------------------------------------------


@router.post("/comprobantes/{comprobante_id}/confirmar")
async def confirmar(
    comprobante_id: UUID,
    firma: UploadFile = File(...),
    observacion: str | None = Form(default=None),
    receptor_id: str | None = Form(default=None),
    receptor_nombre: str | None = Form(default=None),
    receptor_cedula: str | None = Form(default=None),
    perfil: PerfilTraslados = Depends(requiere_escritura_traslados),
) -> dict:
    """Confirma un comprobante pendiente: multipart con `firma` (imagen PNG/JPG/WebP,
    obligatoria), `observacion` (opcional) y quien recibe: `receptor_id` (de la
    lista del punto) O `receptor_nombre` + `receptor_cedula` (otra persona);
    exactamente uno de los dos modos."""
    try:
        receptor = receptor_id_valido(receptor_id)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    contenido = await _leer(firma, MAX_BYTES_FIRMA)
    try:
        return await servicio.confirmar(
            perfil,
            str(comprobante_id),
            contenido,
            _texto(observacion),
            receptor_id=receptor,
            receptor_nombre=_texto(receptor_nombre),
            receptor_cedula=_texto(receptor_cedula),
        )
    except _ERRORES as exc:
        raise _http(exc) from exc


@router.post("/comprobantes/{comprobante_id}/devolver")
async def devolver(
    comprobante_id: UUID, payload: DevolverRequest, perfil: PerfilTraslados = Depends(requiere_escritura_traslados)
) -> dict:
    """Devuelve un comprobante con `motivo` obligatorio (JSON). El punto devuelve
    pendientes (y entonces indica quien recibe: `receptor_id` o `receptor_nombre`
    + `receptor_cedula`); la encargada tambien los confirmados (sin receptor)."""
    try:
        return await servicio.devolver(
            perfil,
            str(comprobante_id),
            payload.motivo,
            receptor_id=payload.receptor_id,
            receptor_nombre=payload.receptor_nombre,
            receptor_cedula=payload.receptor_cedula,
        )
    except _ERRORES as exc:
        raise _http(exc) from exc


@router.post("/comprobantes/{comprobante_id}/reenviar")
async def reenviar(
    comprobante_id: UUID,
    numero: str | None = Form(default=None),
    punto_id: str | None = Form(default=None),
    archivo: UploadFile | None = File(default=None),
    nota: str | None = Form(default=None),
    perfil: PerfilTraslados = Depends(requiere_gestion_traslados),
) -> dict:
    """La encargada corrige un comprobante devuelto y lo regresa a 'pendiente'.
    Multipart, todos los campos opcionales: `numero`, `punto_id`, `archivo` (PDF nuevo)
    y `nota` (observación para el punto, máx. 500 caracteres)."""
    punto = _texto(punto_id)
    if punto is not None:
        try:
            punto = str(UUID(punto))
        except ValueError:
            raise HTTPException(status_code=422, detail="El identificador del punto no es válido") from None
    pdf = await _leer(archivo, MAX_BYTES_PDF) if archivo is not None else b""
    try:
        return await servicio.reenviar(
            perfil,
            str(comprobante_id),
            numero=_texto(numero),
            punto_id=punto,
            pdf=pdf or None,
            pdf_nombre=(archivo.filename if archivo is not None and pdf else None),
            nota=_texto(nota),
        )
    except _ERRORES as exc:
        raise _http(exc) from exc
