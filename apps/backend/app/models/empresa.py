"""Empresas de los traslados (ver app/services/empresas.py): el NIT del
encabezado del PDF dice a que empresa pertenece cada traslado. Se administran
desde /creador y nunca se borran, solo se desactivan."""

import re

from pydantic import BaseModel, field_validator

MAX_NOMBRE = 120
# Digitos del NIT (5 a 12) y un solo digito de verificacion, ej. "74439231-1".
_NIT = re.compile(r"^\d{5,12}-\d$")


def normalizar_nit(valor: str | None) -> str:
    """NIT sin espacios ni puntos ("74439231-1"). ValueError si queda vacio o
    no tiene el formato <digitos>-<digito de verificacion>."""
    limpio = re.sub(r"[\s.]", "", valor or "")
    if not _NIT.match(limpio) or not limpio.isascii():
        raise ValueError("El NIT debe tener el formato 123456789-0 (digitos, guion y digito de verificación)")
    return limpio


def normalizar_nombre(valor: str | None) -> str:
    """Recorta, colapsa espacios y exige de 1 a 120 caracteres (ValueError si no)."""
    limpio = re.sub(r"\s+", " ", valor or "").strip()
    if not limpio:
        raise ValueError("El nombre no puede quedar vacío")
    if len(limpio) > MAX_NOMBRE:
        raise ValueError(f"El nombre no puede superar los {MAX_NOMBRE} caracteres")
    return limpio


class EmpresaCrear(BaseModel):
    nombre: str
    nit: str

    @field_validator("nombre")
    @classmethod
    def _nombre(cls, v: str) -> str:
        return normalizar_nombre(v)

    @field_validator("nit")
    @classmethod
    def _nit(cls, v: str) -> str:
        return normalizar_nit(v)


class EmpresaActualizar(BaseModel):
    """Edicion parcial: solo se aplica lo que viene (model_fields_set)."""

    nombre: str | None = None
    nit: str | None = None
    activo: bool | None = None

    @field_validator("nombre")
    @classmethod
    def _nombre(cls, v: str | None) -> str | None:
        return None if v is None else normalizar_nombre(v)

    @field_validator("nit")
    @classmethod
    def _nit(cls, v: str | None) -> str | None:
        return None if v is None else normalizar_nit(v)
