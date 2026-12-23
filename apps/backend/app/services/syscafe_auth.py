"""Guardia de los endpoints que usa el agente local de SysCafe (X-Syscafe-Token)."""

import hmac

from fastapi import Header, HTTPException

from app.config import get_settings


def verificar_token_syscafe(x_syscafe_token: str | None = Header(default=None)) -> None:
    """Falla cerrado: si no se configuro SYSCAFE_SYNC_TOKEN el endpoint queda
    deshabilitado (503) en vez de abierto; token ausente o distinto -> 401."""
    esperado = get_settings().syscafe_sync_token
    if not esperado:
        raise HTTPException(status_code=503, detail="Sincronizacion SysCafe deshabilitada: falta configurar SYSCAFE_SYNC_TOKEN")
    if x_syscafe_token is None or not hmac.compare_digest(x_syscafe_token.encode(), esperado.encode()):
        raise HTTPException(status_code=401, detail="Token de SysCafe invalido")
