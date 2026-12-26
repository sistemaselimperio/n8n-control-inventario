# Mover el agente de entregas al servidor de SysCafé

El agente que hoy corre en el PC de oficina pasa al servidor donde está SysCafé (26.178.1.119).
Allí lee los archivos directamente del disco, sin VPN, y queda funcionando aunque el PC se apague.
Sigue siendo **solo lectura**: no escribe nada en las carpetas de SysCafé.

Tiempo estimado: 20 minutos. Hágalo en un momento de poco movimiento. Mientras dura el cambio
no llegan facturas nuevas a la app; cuando el servidor arranca, envía las que se acumularon.

## Antes de empezar

- Acceso al servidor por escritorio remoto con un usuario **administrador**.
- Que el servidor tenga internet (debe llegar a la URL del backend).
- Una forma de pasar una carpeta al servidor: USB, o copiar y pegar por el escritorio remoto.

## Paso 1 — Instalar Python en el servidor (solo la primera vez)

1. En el servidor, descargue Python 3.12 de https://www.python.org/downloads/windows/
   (“Windows installer (64-bit)”).
2. Al instalar, marque **“Add python.exe to PATH”** y elija **“Customize installation”**.
3. En la segunda pantalla marque **“Install Python 3.12 for all users”** y termine la instalación.

Si el servidor ya tiene Python 3.10 o superior para todos los usuarios, puede saltar este paso.

## Paso 2 — Preparar el paquete en el PC de oficina

1. En el PC donde hoy funciona el agente, abra PowerShell en la carpeta
   `apps\syscafe-agente\instalacion` del proyecto.
2. Ejecute:

   ```powershell
   powershell -ExecutionPolicy Bypass -File preparar_paquete.ps1
   ```

3. El script pausa la tarea “SysCafe Entregas” de este PC y crea en el Escritorio la carpeta
   **`paquete-agente-entregas`**.

> La carpeta lleva el token del agente. Páselo solo por USB o escritorio remoto, nunca por
> correo ni chat.

## Paso 3 — Copiar el paquete al servidor

Copie la carpeta `paquete-agente-entregas` completa al servidor, por ejemplo a su Escritorio.
**No la ponga dentro de la carpeta de SysCafé.**

## Paso 4 — Instalar en el servidor

1. En el servidor, abra **PowerShell como administrador** (clic derecho → “Ejecutar como
   administrador”).
2. Vaya a la carpeta del paquete y ejecute el instalador:

   ```powershell
   cd "$env:USERPROFILE\Desktop\paquete-agente-entregas"
   powershell -ExecutionPolicy Bypass -File instalar_en_servidor.ps1
   ```

3. El instalador, en orden:
   - busca Python;
   - encuentra solo la carpeta `Contab` de SysCafé en el disco del servidor;
   - copia el agente a `C:\AgenteEntregas` (solo administradores pueden abrir esa carpeta);
   - prueba la conexión con la app y una lectura de SysCafé que no envía nada;
   - crea la tarea “SysCafe Entregas” cada 1 minuto y espera la primera corrida.

   Al final debe decir **“Instalación terminada.”**

Si dice que no encuentra la carpeta Contab, indíquela a mano (cambie la ruta por la real):

```powershell
powershell -ExecutionPolicy Bypass -File instalar_en_servidor.ps1 -ContabDir "D:\SysCafe\Gestion1\Datos\FABIAN\Contab"
```

## Paso 5 — Comprobar

1. En el dashboard, pestaña **Entregas**: el aviso de SysCafé debe decir “hace menos de
   1 minuto” y seguir así.
2. Haga (o espere) una factura con productos de bodega y verifique que aparece en la app.
3. En el servidor, el registro está en `C:\AgenteEntregas\agente.log`.

## Paso 6 — Cerrar el cambio

Cuando lleve un día funcionando bien:

1. En el PC de oficina, borre la tarea vieja (PowerShell como administrador):

   ```powershell
   Unregister-ScheduledTask -TaskName "SysCafe Entregas" -Confirm:$false
   ```

2. Borre la carpeta `paquete-agente-entregas` del Escritorio del PC y del servidor.

## Si algo sale mal

Vuelva al PC de oficina mientras se revisa:

1. En el servidor: `Disable-ScheduledTask -TaskName "SysCafe Entregas"`
2. En el PC de oficina: `Enable-ScheduledTask -TaskName "SysCafe Entregas"`

Si los dos llegan a quedar activos al mismo tiempo, no se duplican facturas: la app reconoce
las que ya tiene. Pero deje solo uno.

## Actualizar el agente después

Cuando cambie `agente_entregas.py`, copie el archivo nuevo a `C:\AgenteEntregas\` en el servidor.
No hace falta tocar la tarea ni la configuración.
