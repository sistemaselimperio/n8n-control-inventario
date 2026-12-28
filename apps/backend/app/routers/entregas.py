"""Orquesta el pipeline de la Figura 1: recibe la foto ya subida a Storage,
llama a la IA de vision, valida por confianza, chequea duplicados y persiste.

En produccion, el paso "n8n webhook" de la Figura 1 llama a este endpoint
(o esta logica vive directamente como un nodo HTTP Request en n8n apuntando
aqui) tras subir la evidencia. Este router es la implementacion de referencia.

Flujo en dos pasos (ver docs/architecture.md): POST /procesar identifica el
documento y devuelve sus items (creandolo si no existia); PATCH /items lo
confirma -- el bodeguero dice cuanto quedo pendiente (entrega nueva) o cuanto
entrego hoy (actualizacion de una entrega con algo pendiente todavia).
"""

import csv
import io
import re
from datetime import datetime

import asyncpg
from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import JSONResponse, StreamingResponse

from app.config import get_settings
from app.db import get_pool
from app.models.devolucion import DevolucionCreate
from app.models.entrega import (
    ActualizarItemsRequest,
    EntregaCreate,
    EntregaRevision,
    EstadoEntrega,
    SituacionEntrega,
    TipoDocumento,
)
from app.models.log import EventoLog
from app.services.permisos_dashboard import usuario_dashboard, usuario_en_areas
from app.models.no_entregado import NoEntregadoCreate
from app.services.devoluciones import DevolucionInvalida, registrar_devolucion
from app.services.no_entregados import NoEntregadoInvalido, registrar_no_entregado
from app.services.duplicates import (
    CantidadInvalida,
    DespachoEnRemisiones,
    EntregaDuplicada,
    ExtraccionIlegible,
    FacturaAunNoSincronizada,
    FacturacionRequerida,
    FacturaYaRegistrada,
    FotoRequerida,
    NecesitaTrasladoParaConfirmar,
    RemisionEnDespachos,
    RolNoAutorizado,
    aplicar_actualizacion_items,
    cancelar_entrega_no_confirmada,
    existe_entrega,
    procesar_extraccion,
    requiere_traslado,
)
from app.services.logging_service import registrar_evento
from app.services.permisos_dashboard import (
    ActorDashboard,
    actor_para_log,
    requiere_admin,
    requiere_supervisor_area,
    usuario_dashboard_opcional,
)
from app.services.reportes import generar_reporte_mensual_xlsx
from app.services.vision import ExtraccionFallida, extraer_datos_guia, extraer_encabezado_guia

router = APIRouter(prefix="/entregas", tags=["entregas"])


def _exigir_rol_escritura(usuario: dict) -> None:
    """Un usuario del dashboard con rol 'consulta' es de solo lectura, y solo
    escriben las areas todo y bodega (un supervisor de traslados no corrige entregas)."""
    if usuario["rol"] not in ("admin", "supervisor") or not usuario_en_areas(usuario, ("todo", "bodega")):
        raise HTTPException(status_code=403, detail="No tienes permiso para esta acción")


async def _leer_guia(evidencia_url: str, tipos_syscafe: set[str]) -> dict:
    """Lee la foto con la menor cantidad de IA posible: primero solo el
    encabezado (tipo, numero). Si el tipo lo pre-crea SysCafe, o el documento
    ya existe, los items salen de la base y no hace falta una segunda llamada
    (se devuelve items=[]). Solo un tipo no sincronizado que todavia no existe
    pasa por la lectura completa, como siempre."""
    encabezado = await extraer_encabezado_guia(evidencia_url)
    tipo = (encabezado.get("tipo") or "").strip().upper()
    numero = (encabezado.get("indicativo_numero") or "").strip()
    confianza = encabezado.get("confianza") or {}
    legible = all(confianza.get(c, 0.0) > 0 for c in ("tipo", "indicativo_numero")) and tipo and numero
    if not legible or tipo in tipos_syscafe or await existe_entrega(tipo, numero):
        return {**encabezado, "items": [], "confianza": {**confianza, "items": 1.0}}
    return await extraer_datos_guia(evidencia_url)


@router.post("/procesar")
async def procesar_entrega(payload: EntregaCreate) -> JSONResponse:
    settings = get_settings()

    await registrar_evento(
        EventoLog.FOTO_CAPTURADA,
        entidad_tipo="entrega",
        entidad_id=payload.hash_evidencia,
        actor_id=payload.operador_id,
        sede_id=payload.sede_origen_id,
        resultado="ok",
    )

    # Reintento sobre la misma foto (ej. tras necesita_traslado): si el
    # cliente ya trae los 4 campos _conocido(s) de la primera lectura, se
    # confia en ellos y no se vuelve a llamar a la IA -- evita que dos
    # lecturas de la misma imagen no coincidan entre si (ver plan de este
    # cambio: incidentes de tipo/indicativo_numero "flotando" entre llamadas).
    if (
        payload.tipo_conocido
        and payload.indicativo_numero_conocido is not None
        and payload.items_conocidos is not None
        and payload.confianza_conocida
    ):
        extraido = {
            "tipo": payload.tipo_conocido,
            "indicativo_numero": payload.indicativo_numero_conocido,
            "items": payload.items_conocidos,
            "confianza": payload.confianza_conocida,
        }
    else:
        try:
            extraido = await _leer_guia(payload.evidencia_url, settings.syscafe_tipos_set)
        except ExtraccionFallida as exc:
            await registrar_evento(
                EventoLog.EXTRACCION_IA,
                entidad_tipo="entrega",
                entidad_id=payload.hash_evidencia,
                actor_id=payload.operador_id,
                sede_id=payload.sede_origen_id,
                resultado="error",
                detalle={"error": str(exc)},
            )
            # 422 y no 502: en EasyPanel el proxy (Traefik) interceptaba cualquier
            # respuesta 502/503/504 y la reemplazaba por su propia pagina HTML de
            # "Service is not reachable" -- pensando que el contenedor esta caido.
            # VPS actual es Dokploy -- no confirmado si Traefik hace lo mismo ahi
            # -- en vez de dejar pasar nuestro JSON con el detail real. Eso hacia
            # que un fallo de IA (legitimo, ej. imagen ilegible) le llegara al
            # movil como una respuesta no-JSON, mostrando el mensaje generico de
            # "Error del servidor" en vez del motivo real. 422 no esta en esa
            # lista y se propaga tal cual.
            raise HTTPException(status_code=422, detail=str(exc)) from exc

        await registrar_evento(
            EventoLog.EXTRACCION_IA,
            entidad_tipo="entrega",
            entidad_id=payload.hash_evidencia,
            actor_id=payload.operador_id,
            sede_id=payload.sede_origen_id,
            resultado="ok",
            detalle={
                "tipo": extraido.get("tipo"),
                "indicativo_numero": extraido.get("indicativo_numero"),
                "cantidad_items": len(extraido.get("items") or []),
            },
        )

    await registrar_evento(
        EventoLog.CHEQUEO_DUPLICADO,
        entidad_tipo="entrega",
        entidad_id=payload.hash_evidencia,
        actor_id=payload.operador_id,
        sede_id=payload.sede_origen_id,
        resultado="ok",
    )

    # Si vino traslado_url, tambien se lee con IA -- hace falta su concepto
    # (campo de texto libre del documento) para verificar que menciona el
    # numero de esta factura (ver _concepto_referencia_factura en
    # duplicates.py); una foto de traslado que no referencia esta factura no
    # debe destrabar la restriccion de sede.
    concepto_traslado = None
    items_traslado = None
    traslado_tipo = None
    traslado_indicativo_numero = None
    if payload.traslado_url:
        try:
            extraido_traslado = await extraer_datos_guia(payload.traslado_url)
        except ExtraccionFallida as exc:
            raise HTTPException(status_code=422, detail=f"No se pudo leer el traslado: {exc}") from exc
        concepto_traslado = (extraido_traslado.get("concepto") or "").strip()
        items_traslado = extraido_traslado.get("items") or []
        # Codigo PROPIO del traslado (ej. TB 9-7980, distinto del de la
        # factura) -- se persiste para que buscar_entrega lo encuentre
        # tambien por este codigo (ver procesar_extraccion en duplicates.py).
        traslado_tipo = (extraido_traslado.get("tipo") or "").strip().upper() or None
        traslado_indicativo_numero = (extraido_traslado.get("indicativo_numero") or "").strip() or None
        await registrar_evento(
            EventoLog.EXTRACCION_IA,
            entidad_tipo="entrega",
            entidad_id=payload.hash_evidencia,
            actor_id=payload.operador_id,
            sede_id=payload.sede_origen_id,
            resultado="ok",
            detalle={
                "origen": "traslado",
                "tipo": extraido_traslado.get("tipo"),
                "indicativo_numero": extraido_traslado.get("indicativo_numero"),
                "concepto": concepto_traslado,
            },
        )

    try:
        situacion, entrega_id, items, estado, tipo, indicativo_numero, es_faia, nota_general, firma_url_actual = await procesar_extraccion(
            extraido,
            hash_evidencia=payload.hash_evidencia,
            sede_origen_id=payload.sede_origen_id,
            operador_id=payload.operador_id,
            capturado_at=payload.capturado_at,
            evidencia_url=payload.evidencia_url,
            min_confidence=settings.min_confidence,
            min_confidence_rechazo=settings.min_confidence_rechazo,
            traslado_url=payload.traslado_url,
            concepto_traslado=concepto_traslado,
            items_traslado=items_traslado,
            traslado_tipo=traslado_tipo,
            traslado_indicativo_numero=traslado_indicativo_numero,
            flujo=payload.flujo,
        )
    except EntregaDuplicada as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except FacturaYaRegistrada as exc:
        await registrar_evento(
            EventoLog.VALIDACION,
            entidad_tipo="entrega",
            entidad_id=payload.hash_evidencia,
            actor_id=payload.operador_id,
            sede_id=payload.sede_origen_id,
            resultado="rechazada_ya_registrada",
            detalle={"tipo": extraido.get("tipo"), "indicativo_numero": extraido.get("indicativo_numero")},
        )
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except FacturacionRequerida as exc:
        await registrar_evento(
            EventoLog.VALIDACION,
            entidad_tipo="entrega",
            entidad_id=payload.hash_evidencia,
            actor_id=payload.operador_id,
            sede_id=payload.sede_origen_id,
            resultado="rechazada_falta_facturacion",
            detalle={"tipo": extraido.get("tipo"), "indicativo_numero": extraido.get("indicativo_numero")},
        )
        # 422 y no 409/403 -- misma trampa de Traefik que ExtraccionIlegible
        # (ver comentario mas arriba): un codigo distinto de 502/503/504 se
        # propaga tal cual al movil.
        raise HTTPException(
            status_code=422,
            detail="Este pedido debe ser facturado primero por punto de venta",
        ) from exc
    except (RemisionEnDespachos, DespachoEnRemisiones) as exc:
        en_despachos = isinstance(exc, RemisionEnDespachos)
        await registrar_evento(
            EventoLog.VALIDACION,
            entidad_tipo="entrega",
            entidad_id=payload.hash_evidencia,
            actor_id=payload.operador_id,
            sede_id=payload.sede_origen_id,
            resultado="rechazada_remision_en_despachos" if en_despachos else "rechazada_despacho_en_remisiones",
            detalle={
                "tipo": extraido.get("tipo"),
                "indicativo_numero": extraido.get("indicativo_numero"),
                "flujo": payload.flujo,
            },
        )
        # 422 (misma trampa de Traefik que FacturacionRequerida). Se responde
        # con JSONResponse en vez de HTTPException para poder sumar `code` al
        # lado de `detail` -- el movil distingue el caso por `code`.
        return JSONResponse(
            status_code=422,
            content={
                "detail": str(exc),
                "code": "remision_en_despachos" if en_despachos else "despacho_en_remisiones",
            },
        )
    except RolNoAutorizado as exc:
        await registrar_evento(
            EventoLog.VALIDACION,
            entidad_tipo="entrega",
            entidad_id=payload.hash_evidencia,
            actor_id=payload.operador_id,
            sede_id=payload.sede_origen_id,
            resultado="rechazada_rol_no_autorizado",
            detalle={
                "tipo": extraido.get("tipo"),
                "indicativo_numero": extraido.get("indicativo_numero"),
                "flujo": payload.flujo,
            },
        )
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except FacturaAunNoSincronizada as exc:
        await registrar_evento(
            EventoLog.VALIDACION,
            entidad_tipo="entrega",
            entidad_id=payload.hash_evidencia,
            actor_id=payload.operador_id,
            sede_id=payload.sede_origen_id,
            resultado="rechazada_factura_no_sincronizada",
            detalle={"tipo": extraido.get("tipo"), "indicativo_numero": extraido.get("indicativo_numero")},
        )
        # 422 (misma trampa de Traefik que FacturacionRequerida).
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except ExtraccionIlegible as exc:
        await registrar_evento(
            EventoLog.VALIDACION,
            entidad_tipo="entrega",
            entidad_id=payload.hash_evidencia,
            actor_id=payload.operador_id,
            sede_id=payload.sede_origen_id,
            resultado="rechazada_ilegible",
            detalle={"confianza": extraido.get("confianza", {})},
        )
        # 422 y no 502/503/504 -- misma trampa de Traefik que ExtraccionFallida
        # (ver comentario mas arriba): el texto fijo "No se pudo leer el
        # documento" es el discriminador que usa el movil para distinguir
        # este caso de cualquier otro 422 (ver App.tsx, enviar()).
        raise HTTPException(
            status_code=422,
            detail="No se pudo leer el documento (foto poco clara). Tomá otra foto e intentá de nuevo.",
        ) from exc

    # necesita_traslado no inserto nada -- no hay entrega_id (None). Los logs
    # de aca abajo se atan a hash_evidencia, mismo identificador que ya se usa
    # mas arriba para FOTO_CAPTURADA/EXTRACCION_IA antes de que exista la fila.
    entidad_id_log = entrega_id or payload.hash_evidencia

    await registrar_evento(
        EventoLog.VALIDACION,
        entidad_tipo="entrega",
        entidad_id=entidad_id_log,
        actor_id=payload.operador_id,
        sede_id=payload.sede_origen_id,
        resultado="ok" if estado == EstadoEntrega.PROCESADA else "revision_manual",
        detalle={"confianza": extraido.get("confianza", {}), "situacion": situacion.value},
    )

    # Sync en tiempo real (Figura 1: DB -> dashboards). Con Supabase esto se
    # resuelve con Realtime (replicacion logica de Postgres) escuchando las
    # tablas `entregas`/`entrega_items` desde el dashboard — sin relay propio.
    await registrar_evento(
        EventoLog.SYNC_TIEMPO_REAL,
        entidad_tipo="entrega",
        entidad_id=entidad_id_log,
        actor_id="system",
        sede_id=payload.sede_origen_id,
        resultado="ok",
    )

    codigo = status.HTTP_201_CREATED if situacion == SituacionEntrega.NUEVA else status.HTTP_200_OK
    contenido = {
        "id": entrega_id,
        "situacion": situacion.value,
        "estado": estado.value,
        "tipo": tipo,
        "indicativo_numero": indicativo_numero,
        "items": [item.model_dump() for item in items],
        "confianza": extraido.get("confianza", {}),
        # Documento ya existente conserva su flag FAIA, su nota general y
        # su firma (ver procesar_extraccion); el movil las usa para
        # precargar el switch/la nota/mostrar la ultima firma en
        # PantallaConfirmando en vez de asumir vacio -- antes esto solo
        # llegaba via GET /entregas/buscar, no re-fotografiando.
        "es_faia": es_faia,
        "nota_general": nota_general,
        "firma_url": firma_url_actual,
    }
    # Aviso temprano de traslado (ver requiere_traslado en duplicates.py) --
    # solo tiene sentido reescaneando un documento que YA existia
    # (actualizable): 'nueva' recien se creo con la sede que la escaneo,
    # y 'necesita_traslado' ya es ese mismo aviso pero para CREAR. El gate
    # real sigue en aplicar_actualizacion_items, esto solo le evita al movil
    # cargar cantidades que despues no va a poder guardar.
    if situacion == SituacionEntrega.ACTUALIZABLE:
        contenido["requiere_traslado"] = await requiere_traslado(tipo, payload.sede_origen_id, entrega_id)
    return JSONResponse(status_code=codigo, content=contenido)


@router.delete("/todas")
async def eliminar_todas_las_entregas(
    actor_id: str = "desconocido", actor: ActorDashboard = Depends(requiere_admin)
) -> dict:
    """Equivalente al CLI scripts/limpiar_datos.py --si, pero disparable
    desde el dashboard: borra TODAS las entregas (cascada a
    entrega_items/devoluciones) y TODOS los logs. Accion total e
    irreversible -- solo sesion admin (o token legacy, ver requiere_admin). No toca el bucket
    de Storage (evidencia) -- las fotos ya subidas quedan huerfanas, igual
    que si se corriera solo la parte de base de datos de limpiar_datos.py.

    Declarada ANTES de DELETE /{entrega_id} a proposito: FastAPI matchea
    rutas en orden de declaracion, y "/todas" tiene la misma forma de un
    solo segmento que "/{entrega_id}" -- si fuera despues, un DELETE a
    /entregas/todas terminaria matcheando esa ruta con entrega_id="todas"."""
    pool = await get_pool()
    async with pool.acquire() as conn:
        total_entregas = await conn.fetchval("select count(*) from entregas")
        total_logs = await conn.fetchval("select count(*) from logs")
        await conn.execute("delete from entregas")
        await conn.execute("delete from logs")
    # el propio evento se registra DESPUES de vaciar logs, para que quede
    # como unica fila de auditoria de que la limpieza paso.
    await registrar_evento(
        EventoLog.LIMPIEZA_TOTAL,
        entidad_tipo="sistema",
        entidad_id="todas",
        actor_id=actor_para_log(actor, actor_id),
        sede_id="todas",
        resultado="ok",
        detalle={"entregas_borradas": total_entregas, "logs_borrados": total_logs},
    )
    return {"entregas_borradas": total_entregas, "logs_borrados": total_logs}


@router.delete("/{entrega_id}/definitivo")
async def eliminar_entrega_definitivo(
    entrega_id: str, actor_id: str = "desconocido", actor: ActorDashboard = Depends(requiere_admin)
) -> dict:
    """Hard delete total de una entrega -- usado por el boton 'Cancelar' del
    dashboard cuando un documento mal escaneado o invalido (o una prueba) no
    debe aprobarse ni corregirse, sino descartarse del todo, INCLUSO si ya
    tiene algo parcialmente entregado (a diferencia de DELETE /{entrega_id}
    / cancelar_entrega_no_confirmada, que ese SI exige que nada este
    confirmado -- ese otro endpoint lo comparte el movil, tocar su condicion
    afectaria la cancelacion real de un bodeguero; este es exclusivo del
    dashboard y ya pide sesion admin / token de administrador). Tambien borra
    una entrega ya 100% completada (procesada, nada pendiente): el admin puede
    descartar un documento cerrado por error o de prueba. entrega_items/
    devoluciones se van solos por 'on delete cascade'; logs no tiene FK,
    sobrevive, y el evento de borrado deja constancia de que estaba completa."""
    pool = await get_pool()
    actual = await pool.fetchrow("select * from entregas where id = $1::uuid", entrega_id)
    if actual is None:
        raise HTTPException(status_code=404, detail="Entrega no encontrada")
    tiene_pendiente = await pool.fetchval(
        "select exists(select 1 from entrega_items"
        " where entrega_id = $1::uuid and cantidad_pendiente > 0 and es_bodega)",
        entrega_id,
    )
    estaba_completa = actual["estado"] == EstadoEntrega.PROCESADA.value and not tiene_pendiente

    await pool.execute("delete from entregas where id = $1::uuid", entrega_id)
    await registrar_evento(
        EventoLog.ENTREGA_ELIMINADA,
        entidad_tipo="entrega",
        entidad_id=entrega_id,
        actor_id=actor_para_log(actor, actor_id),
        sede_id=actual["sede_origen_id"],
        resultado="ok",
        detalle={
            "tipo": actual["tipo"],
            "indicativo_numero": actual["indicativo_numero"],
            "estaba_completa": estaba_completa,
        },
    )
    return {"eliminado": True}


@router.delete("/{entrega_id}")
async def cancelar_entrega(
    entrega_id: str,
    operador_id: str = "desconocido",
    sede_id: str = "desconocida",
    usuario: dict | None = Depends(usuario_dashboard_opcional),
) -> dict:
    """El bodeguero cancela en la pantalla de confirmacion (paso 2) sin
    guardar nada -- deshace el insert que hizo POST /procesar (paso 1). Solo
    borra si todavia nadie confirmo cantidades (ver
    cancelar_entrega_no_confirmada); nunca borra una entrega real que ya
    tenia historial. Idempotente y nunca falla: cancelar dos veces, o
    cancelar algo que ya no existe, simplemente no hace nada.

    LIMITACION CONOCIDA: este endpoint lo comparte la app movil (que no tiene
    sesion del dashboard), asi que sigue siendo publico: sin header
    Authorization se comporta como siempre. Si el dashboard manda una sesion,
    debe ser admin/supervisor (una 'consulta' recibe 403) y el log queda a su
    nombre -- pero un usuario 'consulta' podria igual llamarlo sin el header."""
    if usuario is not None:
        _exigir_rol_escritura(usuario)
        operador_id = f"dashboard:{usuario['usuario']}"
    cancelado = await cancelar_entrega_no_confirmada(entrega_id, operador_id=operador_id, sede_id=sede_id)
    return {"cancelado": cancelado}


@router.patch("/{entrega_id}/items")
async def actualizar_items(
    entrega_id: str,
    payload: ActualizarItemsRequest,
    usuario: dict | None = Depends(usuario_dashboard_opcional),
) -> dict:
    """Paso 2: confirma una entrega nueva (cantidad_pendiente por item) o
    aplica una actualizacion incremental (entregado_hoy por item). Lo llama
    la app movil apenas el bodeguero confirma en pantalla, y tambien lo usa
    el dashboard para corregir items desde la revision manual.

    LIMITACION CONOCIDA: sigue siendo publico porque la app movil no tiene
    sesion del dashboard. Con header Authorization la sesion debe ser
    admin/supervisor (403 si es 'consulta') y el actor del log/bodeguero_id es
    "dashboard:<usuario>"; sin header se comporta exactamente como antes (un
    usuario 'consulta' podria llamarlo sin el header)."""
    operador_id = payload.operador_id
    if usuario is not None:
        _exigir_rol_escritura(usuario)
        operador_id = f"dashboard:{usuario['usuario']}"
    pool = await get_pool()
    existente = await pool.fetchrow("select id from entregas where id = $1::uuid", entrega_id)
    if existente is None:
        raise HTTPException(status_code=404, detail="Entrega no encontrada")

    # Traslado adjuntado al confirmar: se lee con IA solo para guardar su
    # codigo propio (ej. TB9 7980) y que buscar_entrega lo encuentre tambien
    # por ese codigo, igual que cuando el traslado llega al crear. Si la
    # lectura falla no se bloquea la confirmacion: la foto se guarda igual.
    traslado_tipo = None
    traslado_indicativo_numero = None
    if payload.traslado_url:
        try:
            extraido_traslado = await extraer_datos_guia(payload.traslado_url)
            traslado_tipo = (extraido_traslado.get("tipo") or "").strip().upper() or None
            traslado_indicativo_numero = (extraido_traslado.get("indicativo_numero") or "").strip() or None
        except ExtraccionFallida:
            pass

    try:
        items = await aplicar_actualizacion_items(
            entrega_id,
            payload.items,
            operador_id=operador_id,
            sede_id=payload.sede_id,
            evidencia_url=payload.evidencia_url,
            hash_evidencia=payload.hash_evidencia,
            firma_url=payload.firma_url,
            es_faia=payload.es_faia,
            nota_general=payload.nota_general,
            retirado_por=payload.retirado_por,
            traslado_url=payload.traslado_url,
            traslado_tipo=traslado_tipo,
            traslado_indicativo_numero=traslado_indicativo_numero,
        )
    except CantidadInvalida as exc:
        # 422 y no 502/503/504: mismo motivo que en ExtraccionFallida mas arriba
        # (ver esa nota -- EasyPanel/Dokploy).
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except RolNoAutorizado as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except FotoRequerida as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except NecesitaTrasladoParaConfirmar as exc:
        # 409 (conflicto de estado, no un dato invalido) con un body
        # estructurado -- no solo texto -- para que el movil lo distinga de
        # un error generico y muestre la tarjeta de "Traslado requerido" en
        # vez de un mensaje de error plano (mismo shape conceptual que
        # SituacionEntrega.NECESITA_TRASLADO en POST /procesar).
        raise HTTPException(
            status_code=409,
            detail={
                "situacion": "necesita_traslado",
                "tipo": exc.tipo,
                "indicativo_numero": exc.indicativo_numero,
            },
        ) from exc

    return {"id": entrega_id, "items": [item.model_dump() for item in items]}


@router.post("/{entrega_id}/devoluciones")
async def crear_devolucion(entrega_id: str, payload: DevolucionCreate) -> dict:
    """El cliente devuelve un producto ya entregado (dañado, equivocado,
    vencido, etc.). 'reposicion' deja esa cantidad pendiente de nuevo (se
    debe re-entregar); 'reembolso' la finaliza -- no vuelve a pendiente,
    esas unidades salen del total (se devolvio el dinero, no un reemplazo).
    Solo aplica sobre una entrega que ya existia, no una recien escaneada
    sin confirmar todavia."""
    pool = await get_pool()
    existente = await pool.fetchrow("select id from entregas where id = $1::uuid", entrega_id)
    if existente is None:
        raise HTTPException(status_code=404, detail="Entrega no encontrada")

    try:
        item = await registrar_devolucion(entrega_id, payload)
    except DevolucionInvalida as exc:
        # 422 y no 502/503/504 -- misma trampa de Traefik que CantidadInvalida.
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    return {"item": item.model_dump()}


@router.post("/{entrega_id}/no-entregados")
async def crear_no_entregado(entrega_id: str, payload: NoEntregadoCreate) -> dict:
    """Marca unidades de un producto como 'no se entrega' (facturado de mas,
    producto equivocado, sin existencia...). Se cierran sin entregarse: salen
    de pendiente y quedan registradas aparte de las devoluciones."""
    pool = await get_pool()
    existente = await pool.fetchrow("select id from entregas where id = $1::uuid", entrega_id)
    if existente is None:
        raise HTTPException(status_code=404, detail="Entrega no encontrada")

    try:
        item = await registrar_no_entregado(entrega_id, payload)
    except NoEntregadoInvalido as exc:
        # 422 y no 502/503/504 -- misma trampa de Traefik que CantidadInvalida.
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except RolNoAutorizado as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc

    return {"item": item.model_dump()}


_SELECT_ENTREGAS_BASE = """
    select e.*, s.nombre as sede_origen_nombre, op.nombre as operador_nombre,
        op.rol as operador_rol, bod.nombre as bodeguero_nombre,
        -- El admin corrigio algo de verdad desde el dashboard (logs con
        -- detalle.cambios no vacio, ver aplicar_actualizacion_items y
        -- revisar_entrega) -- el dashboard lo marca con un icono.
        exists (
            select 1 from logs l
            where l.entidad_tipo = 'entrega'
              and l.entidad_id = e.id::text
              and l.evento in ('entrega_actualizada', 'revision_manual_aprobada')
              and jsonb_array_length(coalesce(l.detalle->'cambios', '[]'::jsonb)) > 0
        ) as modificada_por_admin,
        coalesce(
            json_agg(
                json_build_object(
                    'id', i.id, 'descripcion', i.descripcion,
                    'cantidad_entregada', i.cantidad_entregada,
                    'cantidad_pendiente', i.cantidad_pendiente,
                    'cantidad_no_entregada', i.cantidad_no_entregada,
                    'nota', i.nota,
                    'confirmado', (i.actualizado_at > i.creado_at),
                    'entregado_en_punto_venta', i.entregado_en_punto_venta,
                    'entregado_en_otra_bodega', i.entregado_en_otra_bodega,
                    'es_bodega', i.es_bodega,
                    'entregado_por_nombre', case
                        when i.entregado_por like 'dashboard:%' then substring(i.entregado_por from 11)
                        else ent.nombre
                    end
                ) order by i.creado_at
            ) filter (where i.id is not null),
            '[]'
        ) as items
    from entregas e
    left join sedes s on s.id::text = e.sede_origen_id
    -- Quien facturo/capturo la foto original (ver operador_id en el insert
    -- de procesar_extraccion) -- nunca se pisa despues (aplicar_actualizacion_items
    -- no toca esta columna), asi que sigue siendo un registro valido incluso
    -- despues de que el bodeguero confirme la entrega. Null si el
    -- operador_id no matchea ningun empleado (ej. el "supervisor" fijo que
    -- manda el dashboard en revisarEntrega) -- el frontend cae al id crudo.
    left join empleados op on op.id::text = e.operador_id
    -- Quien confirmo cantidades reales por ultima vez (ver bodeguero_id en
    -- app/db.py y aplicar_actualizacion_items) -- null hasta que alguien de
    -- bodega toque la entrega (dashboard muestra "NE" en ese caso).
    left join empleados bod on bod.id::text = e.bodeguero_id
    left join entrega_items i on i.entrega_id = e.id
    -- Quien cerro cada item (ver entrega_items.entregado_por) -- null si fue
    -- el dashboard (se resuelve en el case) o si no matchea ningun empleado.
    left join empleados ent on ent.id::text = i.entregado_por
"""


@router.get("")
async def listar_entregas(
    sede_id: str | None = None,
    desde: datetime | None = None,
    hasta: datetime | None = None,
    busqueda: str | None = None,
    limit: int = 50,
    _: dict = Depends(usuario_dashboard),
) -> list[dict]:
    pool = await get_pool()
    condiciones: list[str] = []
    parametros: list[object] = []

    if sede_id:
        parametros.append(sede_id)
        condiciones.append(f"e.sede_origen_id = ${len(parametros)}")
    if desde:
        parametros.append(desde)
        condiciones.append(f"e.capturado_at >= ${len(parametros)}")
    if hasta:
        parametros.append(hasta)
        condiciones.append(f"e.capturado_at <= ${len(parametros)}")
    if busqueda and busqueda.strip():
        parametros.append(f"%{busqueda.strip()}%")
        patron = f"${len(parametros)}"
        # EXISTS (no un join directo) para no filtrar las filas de
        # entrega_items ANTES del group by de abajo -- si hiciera el ilike
        # sobre "i.descripcion" en este where, el json_agg solo veria los
        # items que matchean y la entrega se devolveria con su lista de
        # productos incompleta, aunque el documento entero deba aparecer.
        condiciones.append(
            f"""(
                e.tipo ilike {patron}
                or e.indicativo_numero ilike {patron}
                or s.nombre ilike {patron}
                or op.nombre ilike {patron}
                or exists (
                    select 1 from entrega_items bi
                    where bi.entrega_id = e.id and bi.descripcion ilike {patron}
                )
            )"""
        )

    where = f" where {' and '.join(condiciones)}" if condiciones else ""
    parametros.append(limit)
    rows = await pool.fetch(
        _SELECT_ENTREGAS_BASE + where
        + f" group by e.id, s.nombre, op.nombre, op.rol, bod.nombre order by e.capturado_at desc limit ${len(parametros)}",
        *parametros,
    )

    resultado = []
    for row in rows:
        item = dict(row)
        item["id"] = str(item["id"])
        resultado.append(item)
    return resultado


@router.get("/pendientes")
async def contar_pendientes(sede_id: str) -> dict:
    """Documentos de la sede con algun producto por entregar -- contador de
    la pantalla Inicio de la app movil. Separa despachos de remisiones
    (RM2/RM3/RSF, igual que el flujo de remisiones) porque son tabs distintas.
    Los bloqueados por duplicado no cuentan: no son documentos abiertos."""
    pool = await get_pool()
    row = await pool.fetchrow(
        """
        select
            count(*) filter (where e.tipo not in ('RM2', 'RM3', 'RSF')) as despachos,
            count(*) filter (where e.tipo in ('RM2', 'RM3', 'RSF')) as remisiones
        from entregas e
        where e.sede_origen_id = $1
          and e.estado <> 'duplicado_bloqueado'
          and exists (
              select 1 from entrega_items i
              where i.entrega_id = e.id and i.cantidad_pendiente > 0 and i.es_bodega
          )
        """,
        sede_id,
    )
    return {"despachos": row["despachos"], "remisiones": row["remisiones"]}


@router.get("/pendientes-syscafe")
async def listar_pendientes_syscafe(q: str = "", limite: int = 50) -> list[dict]:
    """Facturas que SysCafe ya pre-creo y todavia tienen algo por entregar --
    la lista de la pantalla Buscar de la app movil. `q` filtra por prefijo del
    numero ("1665") o por tipo + numero ("FEI 1665", "fei-1665"). Publico como
    /buscar; no devuelve datos personales."""
    limite = min(max(limite, 1), 100)
    tipo_prefijo, numero_prefijo = "", ""
    texto = q.strip().upper()
    if texto:
        coincidencia = re.fullmatch(r"([A-Z0-9]{0,4}?[A-Z])?[\s\-]*(\d*)", texto)
        if coincidencia is None:
            return []
        tipo_prefijo, numero_prefijo = coincidencia.group(1) or "", coincidencia.group(2)
    pool = await get_pool()
    # Solo cuentan los productos de bodega (es_bodega); los "otros" de la factura
    # ni suman ni abren la entrega. Una factura SIN productos de bodega solo sale
    # cuando se busca por numero/tipo (sin_bodega = true): asi la lista de
    # navegacion no se llena con facturas que casi nunca pasan por bodega.
    filas = await pool.fetch(
        """
        select e.id, e.tipo, e.indicativo_numero, e.capturado_at,
            coalesce(sum(i.cantidad_pendiente) filter (where i.es_bodega), 0)::int as total_pendiente,
            (count(*) filter (where i.es_bodega and i.cantidad_pendiente > 0))::int as n_items,
            (array_agg(i.descripcion
                order by not i.es_bodega, i.cantidad_pendiente = 0, i.creado_at, i.id))[1] as primer_item,
            not bool_or(i.es_bodega) as sin_bodega
        from entregas e
        join entrega_items i on i.entrega_id = e.id
        where e.origen = 'syscafe'
          and e.estado <> 'duplicado_bloqueado'
          and ($1::text = '' or e.tipo like $1::text || '%')
          and ($2::text = '' or e.indicativo_numero like $2::text || '%')
        group by e.id
        having sum(i.cantidad_pendiente) filter (where i.es_bodega) > 0
            or (
                ($1::text <> '' or $2::text <> '')
                and not bool_or(i.es_bodega)
                and sum(i.cantidad_pendiente) > 0
            )
        order by e.capturado_at desc, e.procesado_at desc nulls last, e.id desc
        limit $3
        """,
        tipo_prefijo,
        numero_prefijo,
        limite,
    )
    return [{**dict(f), "id": str(f["id"])} for f in filas]


@router.get("/resumen-hoy")
async def resumen_hoy(operador_id: str, sede_id: str) -> dict:
    """Documentos que atendio hoy este operador en esta sede -- cifras "Despachos
    hoy" / "Remisiones hoy" del Inicio de la app movil. "Hoy" es el dia en la
    zona horaria de la sede (sedes.timezone), no el UTC del servidor.

    Cuenta documentos distintos que la persona creo (entrega_insertada) o en
    los que registro algo (entrega_actualizada: fotografiar, confirmar
    cantidades) hoy, segun el log. No alcanza con los que creo: en Despachos
    el documento lo crea el mostrador al facturar y el bodeguero lo actualiza
    al entregar (ver FacturacionRequerida), asi que contando solo creaciones
    el bodeguero veia 0 despachos. Los bloqueados por duplicado no cuentan,
    ni las visitas marcadas "desde el punto de venta" (no las entrego bodega)."""
    pool = await get_pool()
    row = await pool.fetchrow(
        """
        select
            count(distinct e.id) filter (where e.tipo not in ('RM2', 'RM3', 'RSF')) as despachos,
            count(distinct e.id) filter (where e.tipo in ('RM2', 'RM3', 'RSF')) as remisiones
        from logs l
        join sedes s on s.id::text = l.sede_id
        join entregas e on e.id::text = l.entidad_id
        where l.actor_id = $1
          and l.sede_id = $2
          and l.entidad_tipo = 'entrega'
          and l.evento in ('entrega_insertada', 'entrega_actualizada')
          and e.estado <> 'duplicado_bloqueado'
          and not coalesce((l.detalle->>'desde_punto_venta')::boolean, false)
          and not coalesce((l.detalle->>'desde_otra_bodega')::boolean, false)
          and (l."timestamp" at time zone s.timezone)::date = (now() at time zone s.timezone)::date
        """,
        operador_id,
        sede_id,
    )
    return {"despachos": row["despachos"], "remisiones": row["remisiones"]}


@router.get("/buscar")
async def buscar_entrega(tipo: str, indicativo_numero: str, sede_id: str | None = None) -> dict:
    """Consulta directa por codigo de factura (sin pasar por una foto) -- el
    bodeguero busca `(tipo, indicativo_numero)` y ve que productos quedan
    pendientes. Usa el mismo indice unico que ya bloquea duplicados (ver
    app.db._SCHEMA), asi que la busqueda es siempre por, a lo sumo, un
    documento.

    `tipo` es texto libre y no TipoDocumento -- en la practica el tipo real
    de un documento no siempre es uno de los 4 conocidos (ver
    app.models.entrega.TipoDocumento)."""
    tipo = tipo.strip().upper()
    if not tipo:
        raise HTTPException(status_code=422, detail="tipo no puede quedar vacio")

    pool = await get_pool()
    row = await pool.fetchrow(
        _SELECT_ENTREGAS_BASE
        + """ where (e.tipo = $1 and e.indicativo_numero = $2)
           or (e.traslado_tipo = $1 and e.traslado_indicativo_numero = $2)
        group by e.id, s.nombre, op.nombre, op.rol, bod.nombre""",
        tipo,
        indicativo_numero,
    )
    if row is None:
        raise HTTPException(status_code=404, detail="No se encontro ningun documento con ese tipo/numero")

    resultado = dict(row)
    resultado["id"] = str(resultado["id"])
    # Fijo a "actualizable": reutiliza el mismo shape que POST /procesar para
    # que el movil pueda reusar tal cual la pantalla de confirmacion de items
    # que ya existe para el flujo de re-escaneo.
    resultado["situacion"] = "actualizable"
    # Aviso temprano de traslado (ver requiere_traslado en duplicates.py) --
    # solo si vino sede_id (quien esta consultando); sin eso no hay con que
    # comparar. El gate real sigue en aplicar_actualizacion_items, esto solo
    # le evita al movil cargar cantidades que despues no va a poder guardar.
    if sede_id:
        resultado["requiere_traslado"] = await requiere_traslado(resultado["tipo"], sede_id, resultado["id"])
    return resultado


@router.get("/faia")
async def listar_entregas_faia(empleado_id: str) -> list[dict]:
    """Vista de solo lectura de documentos marcados FAIA (es_faia = true --
    campo a nivel documento, ver ActualizarItemsRequest.es_faia). Solo
    fotos/identificacion, sin cantidades ni items editables. Reservada a
    'faia_viewer', y tambien accesible para 'supervisor'/'admin' (mismo
    criterio que el resto del dashboard)."""
    pool = await get_pool()
    empleado = await pool.fetchrow(
        "select rol from empleados where id::text = $1", empleado_id
    )
    if empleado is None or empleado["rol"] not in ("faia_viewer", "supervisor", "admin"):
        raise HTTPException(status_code=403, detail="No autorizado para ver documentos FAIA")

    rows = await pool.fetch(
        """
        select e.id, e.tipo, e.indicativo_numero, e.sede_origen_id,
            s.nombre as sede_origen_nombre, op.nombre as operador_nombre,
            e.evidencia_url, e.capturado_at
        from entregas e
        left join sedes s on s.id::text = e.sede_origen_id
        -- Quien facturo (mismo criterio que _SELECT_ENTREGAS_BASE) -- nunca
        -- se pisa despues, asi que sigue siendo valido aunque el bodeguero ya
        -- haya confirmado la entrega.
        left join empleados op on op.id::text = e.operador_id
        where e.es_faia = true
        order by e.capturado_at desc
        """
    )
    return [{**dict(r), "id": str(r["id"])} for r in rows]


_EXPORT_COLUMNAS = [
    "capturado_at",
    "tipo",
    "indicativo_numero",
    "sede_origen_id",
    "descripcion",
    "cantidad_entregada",
    "cantidad_pendiente",
    "nota",
    "estado",
    "operador_id",
    "hash_evidencia",
    "evidencia_url",
    "es_bodega",
]


@router.patch("/{entrega_id}/revisar")
async def revisar_entrega(
    entrega_id: str, payload: EntregaRevision, actor: ActorDashboard = Depends(requiere_supervisor_area("todo", "bodega"))
) -> dict:
    """Corrige tipo/indicativo_numero de una entrega. Con payload.aprobar=True
    (default) ademas la aprueba, dejandola como 'procesada' -- comportamiento
    historico, usado por el boton "Aprobar" del dashboard para pendiente_revision.
    Con aprobar=False guarda las correcciones sin tocar el estado -- usado por
    el boton "Guardar" (separado de "Aprobar" para pendiente_revision, y el
    unico botón para una entrega con items pendientes que ya esta 'procesada').
    Las cantidades por producto se corrigen aparte via PATCH /entregas/{id}/items."""
    pool = await get_pool()
    actual = await pool.fetchrow("select * from entregas where id = $1::uuid", entrega_id)
    if actual is None:
        raise HTTPException(status_code=404, detail="Entrega no encontrada")

    campos = {
        "tipo": payload.tipo.strip().upper() if payload.tipo else None,
        "indicativo_numero": payload.indicativo_numero,
        "sede_origen_id": payload.sede_origen_id,
        "operador_id": payload.operador_id,
        "capturado_at": payload.capturado_at,
        "traslado_tipo": payload.traslado_tipo,
        "traslado_indicativo_numero": payload.traslado_indicativo_numero,
    }
    campos = {k: v for k, v in campos.items() if v is not None}

    # None en el coalesce de estado = "no tocar" (guardar sin aprobar).
    nuevo_estado = EstadoEntrega.PROCESADA.value if payload.aprobar else None

    try:
        row = await pool.fetchrow(
            """
            update entregas
            set tipo = coalesce($2, tipo),
                indicativo_numero = coalesce($3, indicativo_numero),
                sede_origen_id = coalesce($4, sede_origen_id),
                operador_id = coalesce($5, operador_id),
                capturado_at = coalesce($6, capturado_at),
                traslado_tipo = coalesce($7, traslado_tipo),
                traslado_indicativo_numero = coalesce($8, traslado_indicativo_numero),
                estado = coalesce($9, estado),
                actualizado_at = now()
            where id = $1::uuid
            returning *
            """,
            entrega_id,
            campos.get("tipo"),
            campos.get("indicativo_numero"),
            campos.get("sede_origen_id"),
            campos.get("operador_id"),
            campos.get("capturado_at"),
            campos.get("traslado_tipo"),
            campos.get("traslado_indicativo_numero"),
            nuevo_estado,
        )
    except asyncpg.UniqueViolationError:
        # entregas_tipo_indicativo_numero_key -- el supervisor corrigio
        # tipo/indicativo_numero a una combinacion que ya existe en otra fila.
        raise HTTPException(status_code=409, detail="Ya existe una entrega con ese tipo y número")

    await registrar_evento(
        EventoLog.REVISION_MANUAL_APROBADA,
        entidad_tipo="entrega",
        entidad_id=entrega_id,
        actor_id=actor_para_log(actor, payload.revisado_por),
        sede_id=actual["sede_origen_id"],
        # Distingue en el log si esto aprobo la entrega o solo guardo
        # correcciones dejandola como estaba (ver payload.aprobar).
        resultado="ok" if payload.aprobar else "guardado_sin_aprobar",
        detalle={
            "campos_corregidos": list(campos.keys()),
            # Solo los campos que de verdad cambiaron (el dashboard reenvia
            # tipo/indicativo aunque no se toquen) -- seccion "Cambios del
            # admin" del dashboard.
            "cambios": [
                {
                    "campo": campo,
                    "antes": "" if actual[campo] is None else str(actual[campo]),
                    "despues": "" if row[campo] is None else str(row[campo]),
                }
                for campo in campos
                if actual[campo] != row[campo]
            ],
        },
    )

    resultado = dict(row)
    resultado["id"] = str(resultado["id"])
    return resultado


@router.get("/export.csv")
async def exportar_entregas_csv(
    sede_id: str | None = None, _: dict = Depends(usuario_dashboard)
) -> StreamingResponse:
    """CSV de todas las entregas para llevar control en Excel/Sheets -- una
    fila por producto (item), con los datos del documento repetidos. Se abre
    directo con doble click (Excel detecta la coma como separador) o se
    importa como "Datos > Desde texto/CSV".
    """
    pool = await get_pool()
    query = """
        select e.capturado_at, e.tipo, e.indicativo_numero, e.sede_origen_id, e.estado,
               e.operador_id, e.hash_evidencia, e.evidencia_url,
               i.descripcion, i.cantidad_entregada,
               -- Los "otros productos" de SysCafe no cuentan como pendientes.
               case when i.es_bodega then i.cantidad_pendiente else 0 end as cantidad_pendiente,
               i.nota, i.es_bodega
        from entregas e
        left join entrega_items i on i.entrega_id = e.id
    """
    if sede_id:
        rows = await pool.fetch(
            query + " where e.sede_origen_id = $1 order by e.capturado_at desc, i.creado_at",
            sede_id,
        )
    else:
        rows = await pool.fetch(query + " order by e.capturado_at desc, i.creado_at")

    buffer = io.StringIO()
    writer = csv.DictWriter(buffer, fieldnames=_EXPORT_COLUMNAS, extrasaction="ignore")
    writer.writeheader()
    for row in rows:
        writer.writerow(dict(row))
    buffer.seek(0)

    return StreamingResponse(
        iter([buffer.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=entregas.csv"},
    )


@router.get("/export.xlsx")
async def exportar_reporte_mensual(
    sede_id: str | None = None, _: dict = Depends(usuario_dashboard)
) -> StreamingResponse:
    """Reporte mensual para mandarle a un superior -- un Excel real con una
    hoja por mes (todo el historico) y, dentro de cada hoja, un bloque
    Fecha+Número por tipo de documento (ver app/services/reportes.py). A
    diferencia de export.csv, es a nivel de documento, no de producto."""
    contenido = await generar_reporte_mensual_xlsx(sede_id=sede_id)
    return StreamingResponse(
        iter([contenido]),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": "attachment; filename=reporte_mensual.xlsx"},
    )
