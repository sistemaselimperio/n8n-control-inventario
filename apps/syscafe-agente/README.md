# Agente de entregas (SysCafé -> backend)

Corre en el PC de la oficina. Lee SysCafé y envía al backend **todas** las facturas nuevas de los tipos configurados,
con todos sus productos, para que queden pre-creadas como entregas pendientes; el bodeguero solo toma la foto y confirma cantidades.
Cada producto viaja con `unidad`, `grupo`, `subgrupo` y `sugerido_bodega` (regla de bodega: unidad, grupo/subgrupo o peso >= 10 kg en la descripción, o excepción vigente; el detalle está en `docs/architecture.md`). `grupo` y `subgrupo` se leen de `ARTICULO.DBF` y se guardan en `articulos_cache.json`; un caché sin esos campos se relee una vez. El backend decide cuáles cuentan como
pendientes de bodega; los demás quedan como "otros productos" que el bodeguero puede registrar (y así el sistema aprende la excepción).
Solo se envían facturas nuevas hacia adelante: no se reenvían las que antes se descartaban.

## Garantía de solo lectura

- Cada archivo de SysCafé se abre únicamente con `"rb"`. No escribe, bloquea ni renombra nada en esa carpeta.
- No lista directorios: abre `DOCUMENT.DBF`, `IT{AAAAMM}.DBF` y `ARTICULO.DBF` por nombre.
- Lo único que escribe vive en su propia carpeta (`%USERPROFILE%\.syscafe\entregas\`).
- Solo biblioteca estándar de Python 3.12; no hay nada que instalar.

## Configuración

Carpeta base: `C:\Users\<usuario>\.syscafe\entregas\`

1. `config.json` (copiar `config.ejemplo.json` y ajustar `api_url`): `contab_dir`, `api_url`, `tipos`.
2. `token.txt`: el valor de `SYSCAFE_SYNC_TOKEN` del backend, en una sola línea. Nunca se registra en el log ni se sube al repo.
3. Se generan solos: `estado.json`, `agente.log`, `agente.lock`.

## Uso

```
python -I agente_entregas.py --iniciar   # fija los cursores al final actual (no recupera histórico)
python -I agente_entregas.py --simular   # lee y muestra lo que enviaría; no envía ni guarda estado
pythonw -I agente_entregas.py            # corrida normal
```

Ejecute `--iniciar` una sola vez antes de programar la tarea.

## Programador de tareas (cada 1 minuto)

- Programa: ruta completa de `pythonw.exe`
- Argumentos: `-I C:\ruta\a\apps\syscafe-agente\agente_entregas.py`
- Desencadenador: repetir cada 1 minuto, indefinidamente.
- Si una corrida sigue activa, la siguiente se omite (archivo `agente.lock`; se considera vencido a los 30 minutos).

## Cómo funciona

Cada lanzamiento revisa durante una ventana de ~50 s (`VENTANA_S`), manteniendo `agente.lock` todo ese tiempo, y termina
antes del siguiente lanzamiento del Programador. Cada 5 s (`INTERVALO_REVISION_S`) solo consulta el **tamaño** de `DOCUMENT.DBF`
y del `IT{AAAAMM}` del mes (y del mes nuevo si cambió); únicamente cuando alguno cambió abre las tablas y lee los registros nuevos
de `DOCUMENT` (omite borrados, anulados y tipos no configurados) y los renglones nuevos de `IT` (solo cuenta `1435`; maneja el
cambio de mes).

Una factura se envía cuando lleva 10 s sin cambios (`ESPERA_COMPLETA_S`; se mide desde que se creó o recibió su último renglón,
campo `ultimo_cambio` en `estado.json`), con las cantidades sumadas por referencia. Los envíos son de máximo 200
facturas. Se manda un latido (envío vacío) como máximo una vez por lanzamiento, y solo si en el primer ciclo no hubo envío.
Las facturas sin ningún renglón de inventario se descartan y quedan en el log (`DESCARTADA sin renglones de inventario FEI-123`);
las que no tienen productos de bodega se envían igual (aparecen en el dashboard en "Sin productos de bodega"). Ante error de red, 5xx, 401 o 503 las facturas se conservan y se reintentan; las que lleven
más de 3 días pendientes se descartan con una línea en el log. Si SysCafé no responde (VPN caída, `OSError`) se registra un aviso y
la ventana termina; la siguiente corrida reintenta. `--simular` hace una sola pasada, sin ventana, sin enviar y sin guardar.

## Pruebas

```
python -m pytest apps/syscafe-agente/tests -q
```
