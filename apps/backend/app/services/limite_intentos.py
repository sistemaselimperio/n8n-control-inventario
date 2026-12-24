"""Limite de intentos fallidos en memoria (por clave, p. ej. la IP del cliente).

Pensado para el login solo con PIN: el espacio de PIN es chico (10^4 a 10^6),
asi que sin limite se podria adivinar por fuerza bruta. Vive en la memoria del
proceso: con varias replicas cada una cuenta aparte y un reinicio lo borra; es
un freno simple, no un sistema antifraude. El reloj es inyectable para probar
sin esperar.
"""

import time
from collections import defaultdict, deque
from collections.abc import Callable


class LimitadorIntentos:
    def __init__(
        self,
        max_fallos: int = 5,
        ventana_segundos: float = 300,
        reloj: Callable[[], float] = time.monotonic,
    ) -> None:
        self.max_fallos = max_fallos
        self.ventana = ventana_segundos
        self._reloj = reloj
        self._fallos: dict[str, deque[float]] = defaultdict(deque)

    def _purgar(self, clave: str) -> deque[float]:
        fallos = self._fallos[clave]
        limite = self._reloj() - self.ventana
        while fallos and fallos[0] <= limite:
            fallos.popleft()
        if not fallos:
            self._fallos.pop(clave, None)
        return fallos

    def segundos_de_espera(self, clave: str) -> int:
        """0 si puede intentar; si no, segundos hasta que venza el fallo mas viejo."""
        fallos = self._purgar(clave)
        if len(fallos) < self.max_fallos:
            return 0
        return max(1, int(fallos[0] + self.ventana - self._reloj()) + 1)

    def registrar_fallo(self, clave: str) -> None:
        self._purgar(clave)
        self._fallos[clave].append(self._reloj())

    def reiniciar(self, clave: str) -> None:
        self._fallos.pop(clave, None)

    def limpiar(self) -> None:
        self._fallos.clear()


# 10 fallos por IP cada 5 minutos para POST /auth/pin/solo. Los bodegueros de
# una sede suelen compartir IP publica (NAT): con menos, unos cuantos errores
# de digitacion normales bloquearian a toda la sede.
limitador_pin = LimitadorIntentos(max_fallos=10, ventana_segundos=300)
