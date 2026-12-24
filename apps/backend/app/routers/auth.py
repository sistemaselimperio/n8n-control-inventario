"""Login por PIN para la app movil — sin correo/contrasena.

Dos endpoints:
- POST /auth/pin/solo: solo el PIN. El servidor identifica a la persona por el
  PIN (unico entre empleados activos, ver app/services/login_pin.py). Es el que
  usa la app movil actual; limita los intentos fallidos por IP.
- POST /auth/pin: el flujo anterior (empleado_id + PIN). Se mantiene para las
  versiones viejas de la app que siguen instaladas; ademas rellena el indice de
  PIN del empleado cuando entra bien.
"""

from fastapi import APIRouter, HTTPException, Request, status
from fastapi.responses import JSONResponse

from app.db import get_pool
from app.models.empleado import PinLogin, PinSolo
from app.services.auth_pin import verificar_pin
from app.services.limite_intentos import limitador_pin
from app.services.login_pin import (
    LoginNoDisponible,
    PinIncorrecto,
    PinRepetido,
    identificar_por_pin,
    rellenar_indice_si_se_puede,
)

router = APIRouter(prefix="/auth", tags=["auth"])


def _sesion(fila) -> dict:
    return {
        "id": str(fila["id"]),
        "nombre": fila["nombre"],
        "sede_id": fila["sede_id"],
        "rol": fila["rol"],
    }


def _ip_cliente(request: Request) -> str:
    """IP del cliente para el limite de intentos. El backend corre detras de
    Traefik, que AGREGA al final de X-Forwarded-For la direccion que vio: el
    ultimo valor no vacio es el confiable. Los anteriores los escribe el
    cliente (se pueden falsear para evadir el limite), asi que se ignoran."""
    saltos = [h.strip() for h in request.headers.get("x-forwarded-for", "").split(",")]
    for salto in reversed(saltos):
        if salto:
            return salto
    return request.client.host if request.client else "desconocida"


def _error(codigo_http: int, detail: str, code: str | None = None, headers: dict | None = None) -> JSONResponse:
    contenido = {"detail": detail}
    if code:
        contenido["code"] = code
    return JSONResponse(status_code=codigo_http, content=contenido, headers=headers)


@router.post("/pin")
async def login_pin(payload: PinLogin) -> dict:
    pool = await get_pool()
    candidato = await pool.fetchrow(
        "select * from empleados where id = $1::uuid and estado = 'activo' and pin_hash is not null",
        payload.empleado_id,
    )

    if candidato and verificar_pin(payload.pin, candidato["pin_salt"], candidato["pin_hash"]):
        if candidato.get("pin_indice") is None:
            await rellenar_indice_si_se_puede(str(candidato["id"]), payload.pin)
        return _sesion(candidato)

    raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="PIN incorrecto")


@router.post("/pin/solo")
async def login_pin_solo(payload: PinSolo, request: Request):
    ip = _ip_cliente(request)
    espera = limitador_pin.segundos_de_espera(ip)
    if espera:
        return _error(
            status.HTTP_429_TOO_MANY_REQUESTS,
            "Demasiados intentos. Espera unos minutos.",
            "demasiados_intentos",
            {"Retry-After": str(espera)},
        )

    try:
        fila = await identificar_por_pin(payload.pin)
    except PinIncorrecto:
        limitador_pin.registrar_fallo(ip)
        return _error(status.HTTP_401_UNAUTHORIZED, "PIN incorrecto")
    except PinRepetido as exc:
        return _error(status.HTTP_409_CONFLICT, str(exc), "pin_repetido")
    except LoginNoDisponible:
        return _error(status.HTTP_503_SERVICE_UNAVAILABLE, "El ingreso con PIN no esta disponible, avisa a un administrador.")

    limitador_pin.reiniciar(ip)
    return _sesion(fila)
