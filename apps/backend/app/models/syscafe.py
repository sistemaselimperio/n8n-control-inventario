"""Modelos de la sincronizacion de facturas desde SysCafe (ver
app/services/syscafe_sync.py). Los envia el agente local de la oficina."""

from datetime import date

from pydantic import BaseModel, Field, field_validator

MAX_FACTURAS_POR_LOTE = 500


class ItemSyscafe(BaseModel):
    referencia: str = Field(min_length=1)
    descripcion: str = ""
    cantidad: int = Field(gt=0)
    # Unidad de SysCafe y lo que sugiere el agente (unidad de bodega o excepcion).
    # El backend decide con la unidad + las excepciones vigentes (ver
    # app/services/es_bodega.py); un agente anterior no manda ninguno de los dos y
    # solo enviaba items de bodega, por eso sugerido_bodega vale True por defecto.
    unidad: str = ""
    sugerido_bodega: bool = True

    @field_validator("referencia", "descripcion")
    @classmethod
    def _sin_espacios(cls, valor: str) -> str:
        return valor.strip()

    @field_validator("unidad")
    @classmethod
    def _unidad(cls, valor: str) -> str:
        return valor.strip().upper()


class FacturaSyscafe(BaseModel):
    tipo: str
    numero: str
    fecha: date
    bodega: str | None = None
    items: list[ItemSyscafe] = Field(default_factory=list)

    @field_validator("tipo")
    @classmethod
    def _tipo(cls, valor: str) -> str:
        valor = valor.strip().upper()
        if not valor:
            raise ValueError("tipo vacio")
        return valor

    @field_validator("numero")
    @classmethod
    def _numero(cls, valor: str) -> str:
        valor = valor.strip()
        if not valor.isdigit():
            raise ValueError("numero debe ser solo digitos")
        # Sin ceros a la izquierda (clave entre apps: FEI-166542); "0000" -> "0".
        return valor.lstrip("0") or "0"


class LoteFacturasSyscafe(BaseModel):
    facturas: list[FacturaSyscafe] = Field(max_length=MAX_FACTURAS_POR_LOTE)
