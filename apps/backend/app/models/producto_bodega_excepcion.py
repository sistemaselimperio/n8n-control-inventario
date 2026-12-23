"""Excepciones de producto de bodega: referencias de SysCafe que cuentan como
producto de bodega aunque su unidad no sea de las de bodega (ver
app/services/productos_bodega_excepciones.py)."""

from pydantic import BaseModel, field_validator


def normalizar_referencia(valor: str) -> str:
    referencia = valor.strip().upper()
    if not referencia:
        raise ValueError("La referencia es obligatoria")
    return referencia


class ExcepcionBodegaCrear(BaseModel):
    referencia: str
    descripcion: str = ""

    @field_validator("referencia")
    @classmethod
    def _referencia_valida(cls, v: str) -> str:
        return normalizar_referencia(v)

    @field_validator("descripcion")
    @classmethod
    def _descripcion_limpia(cls, v: str) -> str:
        return v.strip()


class ExcepcionBodegaActualizar(BaseModel):
    descripcion: str | None = None
    activo: bool | None = None

    @field_validator("descripcion")
    @classmethod
    def _descripcion_limpia(cls, v: str | None) -> str | None:
        return v.strip() if v is not None else None
