"""Autenticacion simple por PIN (sin correo/contrasena) para operadores de la
app movil. El PIN nunca se guarda en texto plano: se deriva con PBKDF2-HMAC
(stdlib, sin dependencia nueva) + una sal aleatoria por empleado.
"""

import hashlib
import hmac
import secrets

from app.config import get_settings

_ITERACIONES = 200_000


def generar_sal() -> str:
    return secrets.token_hex(16)


def hashear_pin(pin: str, sal: str) -> str:
    derivado = hashlib.pbkdf2_hmac("sha256", pin.encode(), sal.encode(), _ITERACIONES)
    return derivado.hex()


def verificar_pin(pin: str, sal: str, hash_esperado: str) -> bool:
    return hmac.compare_digest(hashear_pin(pin, sal), hash_esperado)


def indice_pin(pin: str) -> str | None:
    """Indice de busqueda del PIN: HMAC-SHA256(clave del servidor, PIN) en hex.

    Es determinista a proposito (permite `where pin_indice = $1`) y por eso solo
    sirve para ubicar la fila: la verificacion real sigue siendo PBKDF2 con
    sal. Como el PIN tiene pocos digitos, la clave del servidor es lo que
    impide reconstruir los PIN desde una copia de la base. Devuelve None si no
    hay ninguna clave configurada (ver Settings.pin_indice_clave).
    """
    clave = get_settings().pin_indice_clave
    if not clave:
        return None
    return hmac.new(clave.encode(), b"pin-indice-v1:" + pin.encode(), hashlib.sha256).hexdigest()


# Contrasenas del dashboard (usuarios_dashboard): misma derivacion PBKDF2 que
# el PIN, solo con nombres que no dicen "pin". hashear_pin no valida el
# formato, asi que sirve igual para cualquier texto.
def hashear_password(password: str, sal: str) -> str:
    return hashear_pin(password, sal)


def verificar_password(password: str, sal: str, hash_esperado: str) -> bool:
    return verificar_pin(password, sal, hash_esperado)
