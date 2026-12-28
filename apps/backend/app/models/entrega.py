from datetime import datetime
from enum import StrEnum
from typing import Literal

from pydantic import BaseModel, Field, model_validator


class EstadoEntrega(StrEnum):
    PROCESADA = "procesada"
    PENDIENTE_REVISION = "pendiente_revision"
    DUPLICADO_BLOQUEADO = "duplicado_bloqueado"


class TipoDocumento(StrEnum):
    """Los tipos mas comunes -- factura (FEI/FV1, de Sede Centro), EDP/EDV
    (de Polo Sur, ver _TIPO_SEDE_DUENA en duplicates.py), traslado entre
    bodegas (TB9) o remision (RM3/RM2/RSF). Referencia para armar chips/sugerencias
    en las apps; NO se usa para validar (en la practica aparecen otros tipos,
    ver EntregaRevision.tipo y buscar_entrega en routers/entregas.py, los dos
    aceptan cualquier texto no vacio)."""

    FEI = "FEI"
    FV1 = "FV1"
    EDP = "EDP"
    EDV = "EDV"
    TB9 = "TB9"
    RM3 = "RM3"
    RM2 = "RM2"
    RSF = "RSF"


# Tipos que se procesan por el flujo de Remisiones (tab propia en la app movil)
# y no por el de Despachos -- ver EntregaCreate.flujo y procesar_extraccion.
TIPOS_REMISION = frozenset(
    {TipoDocumento.RM3.value, TipoDocumento.RM2.value, TipoDocumento.RSF.value}
)


class SituacionEntrega(StrEnum):
    """Resultado de POST /entregas/procesar -- ver app/services/duplicates.py.

    nueva: no existia, se creo con los items leidos por la IA (cantidad_pendiente
    arranca igual a cantidad_entregada hasta que el bodeguero confirme el real).
    actualizable: ya existia y le queda algo pendiente en algun item -- se
    devuelven los items actuales para que el bodeguero los actualice.
    necesita_traslado: el tipo leido (ej. FEI) le pertenece a otra sede
    distinta de sede_origen_id (ej. Polo Sur) -- no se inserto nada todavia.
    Se devuelven tipo/indicativo_numero/items tal como los leyo la IA para no
    perder la extraccion; reenviando el mismo POST con traslado_url si se
    inserta normal (ver _TIPO_SEDE_DUENA en duplicates.py).
    """

    NUEVA = "nueva"
    ACTUALIZABLE = "actualizable"
    NECESITA_TRASLADO = "necesita_traslado"


class ItemEntrega(BaseModel):
    id: str
    descripcion: str
    cantidad_entregada: int
    cantidad_pendiente: int
    # Unidades cerradas sin entregarse (facturadas de mas o equivocadas) --
    # ver app/services/no_entregados.py.
    cantidad_no_entregada: int = 0
    # Nota manual del bodeguero (una sola, se sobreescribe) -- no la pone la
    # IA, es informacion adicional libre sobre ese producto puntual.
    nota: str | None = None
    # False solo para un item recien insertado por procesar_extraccion que
    # todavia nadie confirmo via aplicar_actualizacion_items ni devolucion
    # (ver esa funcion): en ese estado cantidad_entregada ya trae el valor
    # que leyo la IA (no 0), asi que NO alcanza con "cantidad_entregada > 0"
    # para saber si algo se entrego de verdad -- ver puedeDevolver en
    # apps/mobile/App.tsx y el guard de registrar_devolucion.
    confirmado: bool = True
    # Quien entrego el item (solo tiene sentido con cantidad_pendiente == 0):
    # el punto de venta, o el nombre del bodeguero/usuario que lo cerro.
    entregado_en_punto_venta: bool = False
    # Remisiones: lo entrego otra bodega (no se acredita a esta).
    entregado_en_otra_bodega: bool = False
    entregado_por_nombre: str | None = None
    # False = "otro producto" de una factura de SysCafe: no cuenta como
    # pendiente ni bloquea el cierre (ver app/services/es_bodega.py). Los items
    # que nacen de una foto o de una confirmacion siempre son de bodega.
    es_bodega: bool = True


class EntregaCreate(BaseModel):
    """Payload que envia la app movil tras subir la foto a Storage (paso 1)."""

    evidencia_url: str
    hash_evidencia: str
    sede_origen_id: str
    operador_id: str
    capturado_at: datetime
    # Foto del traslado entre sedes, subida a Storage igual que evidencia_url
    # -- solo hace falta cuando el tipo leido pertenece a otra sede (ver
    # _TIPO_SEDE_DUENA en duplicates.py). Sin esto, ese caso no se inserta:
    # se devuelve situacion "necesita_traslado" y el movil reintenta el mismo
    # POST agregando este campo.
    traslado_url: str | None = None
    # Cuando el cliente ya tiene una lectura previa de ESTA MISMA foto (ej.
    # reintento tras necesita_traslado, adjuntando el traslado) -- si vienen
    # los 4 completos, el backend NO vuelve a llamar a la IA para leer la
    # factura. Evita que dos lecturas de la misma imagen no coincidan entre si
    # (ver incidentes de tipo/indicativo_numero "flotando" entre llamadas).
    tipo_conocido: str | None = None
    indicativo_numero_conocido: str | None = None
    items_conocidos: list[dict] | None = None  # cada uno {"descripcion":, "cantidad":}
    confianza_conocida: dict[str, float] | None = None
    # Tab de la app movil desde la que se captura: "despacho" (default, asi
    # siguen funcionando los clientes viejos y el webhook de n8n) o
    # "remision". Ver el gate de flujo en procesar_extraccion.
    flujo: Literal["despacho", "remision"] = "despacho"


class EntregaRevision(BaseModel):
    """Payload para corregir/aprobar una entrega en 'pendiente_revision' desde
    el dashboard. Solo se envian los campos que un supervisor corrigio.
    Las cantidades por producto se corrigen aparte, via PATCH /entregas/{id}/items.

    Se excluyen deliberadamente evidencia_url, hash_evidencia, firma_url,
    traslado_url, estado y confianza_ia -- no son campos que un supervisor
    corrija a mano desde este formulario."""

    # str y no TipoDocumento: en la practica el tipo real del documento no
    # siempre es uno de los 4 conocidos -- el supervisor tiene que poder
    # escribir uno nuevo si no esta en la lista (ver dashboard).
    tipo: str | None = None
    indicativo_numero: str | None = None
    sede_origen_id: str | None = None
    operador_id: str | None = None
    capturado_at: datetime | None = None
    traslado_tipo: str | None = None
    traslado_indicativo_numero: str | None = None
    revisado_por: str = "supervisor"
    # True (default, compatibilidad con el comportamiento previo): corrige los
    # campos Y aprueba, dejando estado="procesada". False: guarda las
    # correcciones sin tocar el estado -- para una entrega pendiente_revision
    # que el supervisor quiere corregir pero todavia no esta listo para
    # aprobar, o una entrega con items pendientes (ver tienePendiente en el
    # dashboard) que de por si ya esta "procesada" y no tiene sentido forzarla.
    aprobar: bool = True

    @model_validator(mode="after")
    def _validar_tipo(self) -> "EntregaRevision":
        if self.tipo is not None and not self.tipo.strip():
            raise ValueError("tipo no puede quedar vacio")
        return self


class ItemActualizacion(BaseModel):
    """Cambios por item (ver PATCH /entregas/{id}/items). descripcion y
    cantidad_entregada son correcciones directas (las usa el dashboard).
    Para la cantidad pendiente hay dos modos, excluyentes entre si:
    cantidad_pendiente fija el valor absoluto (confirmar una entrega nueva
    desde el movil, o correccion manual desde el dashboard); entregado_hoy es
    un delta que el backend suma/resta atomicamente en SQL (confirmar una
    actualizacion desde el movil -- evita pisar la entrega de otra sede si
    llegan casi al mismo tiempo)."""

    id: str
    descripcion: str | None = None
    cantidad_entregada: int | None = Field(default=None, ge=0)
    cantidad_pendiente: int | None = Field(default=None, ge=0)
    # ge=0 evita un delta negativo -- sin esto, un entregado_hoy negativo
    # terminaba SUMANDO pendiente en vez de restarlo (ver
    # aplicar_actualizacion_items). El limite superior (no se puede entregar
    # mas de lo que queda pendiente) se valida ahi mismo, contra el dato
    # real de la fila -- aca no se puede, este modelo no conoce el pendiente
    # actual.
    entregado_hoy: int | None = Field(default=None, ge=0)
    # Nota manual por producto -- se puede mandar sola (sin tocar cantidades),
    # ej. para anotar algo de un item que ya esta bloqueado (nada pendiente).
    nota: str | None = None
    # "Entregado en el punto de venta": este producto lo entrego el punto de
    # venta, no bodega. Exige que el item quede en pendiente 0 y queda marcado
    # en el detalle del evento ENTREGA_ACTUALIZADA.
    desde_punto_venta: bool = False
    # Remisiones: "Entregado en otra bodega". Mismo trato que desde_punto_venta
    # (no se acredita a esta bodega, exige pendiente 0), pero se guarda aparte.
    desde_otra_bodega: bool = False

    @model_validator(mode="after")
    def _validar(self) -> "ItemActualizacion":
        if self.cantidad_pendiente is not None and self.entregado_hoy is not None:
            raise ValueError("cantidad_pendiente y entregado_hoy son excluyentes")
        if all(
            v is None
            for v in (self.descripcion, self.cantidad_entregada, self.cantidad_pendiente, self.entregado_hoy, self.nota)
        ):
            raise ValueError("el item no trae ningun cambio")
        return self


class RetiradoPor(BaseModel):
    """Datos de la persona que retira, capturados junto con la firma (ver
    ActualizarItemsRequest.retirado_por) -- solo tiene sentido si alguien esta
    fisicamente presente para firmar, por eso viaja pegado a firma_url y no
    por separado."""

    nombre: str
    telefono: str


class ActualizarItemsRequest(BaseModel):
    """Payload del paso 2 -- confirmar una entrega nueva o aplicar una
    actualizacion incremental. evidencia_url/hash_evidencia son de la foto de
    esta visita; si se mandan, entregas.evidencia_url pasa a ser la mas
    reciente (el historial de fotos anteriores queda en logs)."""

    items: list[ItemActualizacion]
    operador_id: str
    sede_id: str
    evidencia_url: str | None = None
    hash_evidencia: str | None = None
    # Firma del cliente (dibujada en pantalla) -- solo viene cuando se
    # confirmaron cantidades desde el movil (no en "Guardar nota" ni en
    # correcciones del dashboard, ver App.tsx).
    firma_url: str | None = None
    # Nombre/documento de quien retira esta visita puntual -- solo viene junto
    # con firma_url (ver RetiradoPor). No se guarda como columna: queda en el
    # detalle del evento ENTREGA_ACTUALIZADA de logs, para tener historial de
    # quien retiro cada visita sin necesitar una tabla nueva.
    retirado_por: RetiradoPor | None = None
    # Marca a nivel documento para el flujo FAIA (ver rol faia_viewer y
    # GET /entregas/faia) -- None significa "no tocar", no "false".
    es_faia: bool | None = None
    # Nota a nivel documento completo (distinta de ItemActualizacion.nota,
    # que es por producto) -- la escribe el bodeguero en PantallaConfirmando.
    # None significa "no tocar"; "" (string vacio) borra la nota existente.
    nota_general: str | None = None
    # Mismo concepto que EntregaCreate.traslado_url, pero para CONFIRMAR (no
    # crear): si el tipo del documento pertenece a otra sede (ver
    # _TIPO_SEDE_DUENA) y quien confirma no es la sede duena, hace falta
    # adjuntar una foto de traslado para poder tocar cantidades -- ver
    # NecesitaTrasladoParaConfirmar en app/services/duplicates.py. A
    # diferencia de EntregaCreate, no hay `concepto_traslado` aca: ese
    # chequeo depende de que la IA lea el texto de la foto (ver
    # _concepto_referencia_factura), y confirmar cantidades no pasa por la
    # IA -- alcanza con que exista la foto.
    traslado_url: str | None = None
