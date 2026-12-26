# Instala el agente de entregas en el servidor de SysCafe.
# Se corre EN EL SERVIDOR, desde la carpeta "paquete-agente-entregas", en PowerShell como
# administrador:
#
#   powershell -ExecutionPolicy Bypass -File instalar_en_servidor.ps1
#
# Parametros opcionales:
#   -Destino   carpeta de instalacion (por defecto C:\AgenteEntregas). NUNCA dentro de SysCafe.
#   -ContabDir ruta LOCAL de la carpeta Contab (si no se da, se deduce del recurso compartido
#              "SysCafe" del servidor y de la ruta que usaba el PC).
#
# El agente SOLO LEE los archivos de SysCafe; todo lo suyo (estado, log, cache) queda en -Destino.

param(
    [string]$Destino = "C:\AgenteEntregas",
    [string]$ContabDir = ""
)

$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$tarea = "SysCafe Entregas"
$paquete = $PSScriptRoot

function Paso($texto) { Write-Host ""; Write-Host "== $texto" -ForegroundColor Cyan }
function Falla($texto) { Write-Host "ERROR: $texto" -ForegroundColor Red; exit 1 }

# --- 0. Administrador y paquete completo ---------------------------------------------
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { Falla "Abra PowerShell como administrador (clic derecho > Ejecutar como administrador)." }
foreach ($archivo in "agente_entregas.py", "config.json", "token.txt", "estado.json") {
    if (-not (Test-Path (Join-Path $paquete $archivo))) { Falla "Falta $archivo en $paquete." }
}

# --- 1. Python ------------------------------------------------------------------------
Paso "Buscando Python 3.8 o superior"
$python = $null
$candidatos = @(
    "C:\Program Files\Python313\python.exe",
    "C:\Program Files\Python312\python.exe",
    "C:\Program Files\Python311\python.exe",
    "C:\Program Files\Python310\python.exe",
    "C:\Program Files\Python39\python.exe",
    "C:\Program Files\Python38\python.exe"
)
foreach ($c in $candidatos) { if (Test-Path $c) { $python = $c; break } }
if (-not $python -and (Get-Command py -ErrorAction SilentlyContinue)) {
    $python = (& py -3 -c "import sys; print(sys.executable)").Trim()
}
if (-not $python) {
    Falla "No hay Python. Instale Python (3.12 en Server 2012 R2; 3.8.10 en Server 2012) desde python.org marcando 'Install for all users' y 'Add python.exe to PATH', y vuelva a correr este script."
}
$version = (& $python -I -c "import sys; print('%d.%d' % sys.version_info[:2])").Trim()
if ([version]$version -lt [version]"3.8") { Falla "Python $version es muy viejo; se necesita 3.8 o superior." }
$pythonw = Join-Path (Split-Path $python) "pythonw.exe"
if (-not (Test-Path $pythonw)) { Falla "No se encontro pythonw.exe junto a $python." }
Write-Host "Python $version en $python"

# --- 2. Carpeta Contab local ----------------------------------------------------------
Paso "Ubicando la carpeta Contab de SysCafe en este servidor"
$config = Get-Content (Join-Path $paquete "config.json") -Raw -Encoding UTF8 | ConvertFrom-Json
$raizSyscafe = $null
if (-not $ContabDir) {
    # La ruta del PC es //IP/Recurso/resto: se busca el recurso compartido local y se le suma "resto".
    $partes = ($config.contab_dir -replace "\\", "/").TrimStart("/").Split("/")
    if ($partes.Length -lt 3) { Falla "No se pudo leer la ruta '$($config.contab_dir)'. Use -ContabDir." }
    $recurso = Get-SmbShare -Name $partes[1] -ErrorAction SilentlyContinue
    if (-not $recurso) { Falla "No existe el recurso compartido '$($partes[1])' en este servidor. Use -ContabDir 'D:\...\Contab'." }
    $raizSyscafe = $recurso.Path
    $ContabDir = Join-Path $recurso.Path (($partes[2..($partes.Length - 1)]) -join "\")
}
if (-not (Test-Path (Join-Path $ContabDir "DOCUMENT.DBF"))) {
    Falla "No se encontro DOCUMENT.DBF en '$ContabDir'. Revise la ruta y use -ContabDir."
}
Write-Host "Contab: $ContabDir"

# La instalacion nunca va dentro de las carpetas de SysCafe.
if (-not $raizSyscafe) { $raizSyscafe = (Resolve-Path (Join-Path $ContabDir "..\..\..\..")).Path }
$raizSyscafe = $raizSyscafe.TrimEnd("\") + "\"
$destinoCompleto = [IO.Path]::GetFullPath($Destino).TrimEnd("\") + "\"
if ($destinoCompleto.StartsWith($raizSyscafe, [StringComparison]::OrdinalIgnoreCase)) {
    Falla "El destino '$Destino' queda dentro de SysCafe ($raizSyscafe). Elija otra carpeta, por ejemplo C:\AgenteEntregas."
}

# --- 3. Copiar archivos ---------------------------------------------------------------
Paso "Copiando el agente a $Destino"
if (Get-ScheduledTask -TaskName $tarea -ErrorAction SilentlyContinue) {
    Stop-ScheduledTask -TaskName $tarea -ErrorAction SilentlyContinue
}
New-Item -ItemType Directory -Path $Destino -Force | Out-Null
foreach ($archivo in "agente_entregas.py", "token.txt", "estado.json", "articulos_cache.json") {
    $ruta = Join-Path $paquete $archivo
    if (Test-Path $ruta) { Copy-Item $ruta $Destino -Force }
}
$config.contab_dir = ($ContabDir -replace "\\", "/")
$json = $config | ConvertTo-Json -Depth 5
[IO.File]::WriteAllText((Join-Path $Destino "config.json"), $json, (New-Object Text.UTF8Encoding($false)))

# Solo administradores y SYSTEM pueden leer la carpeta (tiene el token).
& icacls $Destino /inheritance:r /grant:r "*S-1-5-18:(OI)(CI)F" "*S-1-5-32-544:(OI)(CI)F" | Out-Null

# --- 4. Pruebas antes de activar ------------------------------------------------------
Paso "Probando conexion con el servidor de la app"
try {
    $estado = Invoke-RestMethod -Uri ($config.api_url.TrimEnd("/") + "/syscafe/estado") -TimeoutSec 20
    Write-Host "OK. Ultima revision registrada: $($estado.ultima_revision)"
} catch {
    Falla "El servidor no tiene salida a $($config.api_url): $($_.Exception.Message)"
}

Paso "Probando conexion desde Python (certificado HTTPS)"
$urlEstado = $config.api_url.TrimEnd("/") + "/syscafe/estado"
& $python -I -c "import sys, urllib.request; urllib.request.urlopen(sys.argv[1], timeout=20).read()" $urlEstado
if ($LASTEXITCODE -ne 0) {
    Falla "Python no pudo conectarse por HTTPS. En Server 2012 suele faltar el certificado raiz 'ISRG Root X1': instale las actualizaciones de Windows o importe ese certificado (https://letsencrypt.org/certs/isrgrootx1.der) en 'Entidades de certificacion raiz de confianza' del equipo, y vuelva a correr el script."
}
Write-Host "OK."

Paso "Probando lectura de SysCafe (simulacion: no envia ni guarda nada)"
Push-Location $Destino
& $python -I (Join-Path $Destino "agente_entregas.py") --simular | Out-Null
$codigo = $LASTEXITCODE
Pop-Location
if ($codigo -ne 0) { Falla "La simulacion fallo (codigo $codigo). Revise $Destino\agente.log." }
Write-Host "OK. El agente lee SysCafe correctamente."

# --- 5. Tarea programada --------------------------------------------------------------
Paso "Creando la tarea '$tarea' (cada 1 minuto, cuenta SYSTEM)"
$accion = New-ScheduledTaskAction -Execute $pythonw -Argument "-I `"$Destino\agente_entregas.py`"" -WorkingDirectory $Destino
$disparo = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) `
    -RepetitionInterval (New-TimeSpan -Minutes 1) -RepetitionDuration (New-TimeSpan -Days 3650)
$ajustes = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 30)
$cuenta = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount
Register-ScheduledTask -TaskName $tarea -Action $accion -Trigger $disparo -Settings $ajustes `
    -Principal $cuenta -Description "Envia a la app de despachos las facturas nuevas de SysCafe (solo lectura)." `
    -Force | Out-Null
Start-ScheduledTask -TaskName $tarea

Paso "Esperando la primera corrida (70 segundos)"
Start-Sleep -Seconds 70
$info = Get-ScheduledTaskInfo -TaskName $tarea
Write-Host "Ultima corrida: $($info.LastRunTime)  Resultado: $($info.LastTaskResult) (0 o 267009 = bien)"
$log = Join-Path $Destino "agente.log"
if (Test-Path $log) { Write-Host "Ultimas lineas del registro:"; Get-Content $log -Tail 5 }

Write-Host ""
Write-Host "Instalacion terminada." -ForegroundColor Green
Write-Host "Revise en el dashboard (Entregas) que el aviso de SysCafe diga 'hace menos de 1 minuto'."
Write-Host "Luego borre la carpeta del paquete de este servidor y del PC (tiene el token)."
