# Prepara el paquete para mover el agente de entregas al servidor de SysCafe.
# Se corre en el PC donde el agente funciona HOY (PowerShell normal, no hace falta administrador):
#
#   powershell -ExecutionPolicy Bypass -File preparar_paquete.ps1
#
# Que hace:
#   1. Pausa la tarea "SysCafe Entregas" de este PC, para que no sigan enviando los dos a la vez.
#   2. Copia en el Escritorio la carpeta "paquete-agente-entregas" con el agente, la
#      configuracion, el token y el estado (los cursores: asi el servidor sigue donde iba
#      este PC, sin repetir ni saltarse facturas).
#
# El paquete lleva el token del agente: pasarlo al servidor por USB o escritorio remoto,
# nunca por correo o chat, y borrarlo de ambos equipos al terminar.
# Si algo sale mal, se vuelve atras con: Enable-ScheduledTask -TaskName "SysCafe Entregas"

$ErrorActionPreference = "Stop"

$origen   = Join-Path $env:USERPROFILE ".syscafe\entregas"
$repo     = Split-Path -Parent $PSScriptRoot
$destino  = Join-Path ([Environment]::GetFolderPath("Desktop")) "paquete-agente-entregas"
$tarea    = "SysCafe Entregas"

foreach ($archivo in "config.json", "token.txt", "estado.json") {
    if (-not (Test-Path (Join-Path $origen $archivo))) {
        throw "No se encontro $archivo en $origen. Este script se corre en el PC donde hoy funciona el agente."
    }
}

# 1. Pausar la tarea y esperar a que termine la corrida en curso (dura menos de 1 minuto).
if (Get-ScheduledTask -TaskName $tarea -ErrorAction SilentlyContinue) {
    Disable-ScheduledTask -TaskName $tarea | Out-Null
    Write-Host "Tarea '$tarea' pausada. Esperando a que termine la corrida en curso..."
    $limite = (Get-Date).AddSeconds(120)
    while ((Get-ScheduledTask -TaskName $tarea).State -eq "Running" -and (Get-Date) -lt $limite) {
        Start-Sleep -Seconds 3
    }
}

# 2. Armar el paquete.
if (Test-Path $destino) { Remove-Item $destino -Recurse -Force }
New-Item -ItemType Directory -Path $destino | Out-Null

Copy-Item (Join-Path $repo "agente_entregas.py") $destino
Copy-Item (Join-Path $PSScriptRoot "instalar_en_servidor.ps1") $destino
foreach ($archivo in "config.json", "token.txt", "estado.json", "articulos_cache.json") {
    $ruta = Join-Path $origen $archivo
    if (Test-Path $ruta) { Copy-Item $ruta $destino }
}

Write-Host ""
Write-Host "Paquete listo en: $destino"
Write-Host "Copie esa carpeta completa al servidor de SysCafe (USB o escritorio remoto)."
Write-Host "La tarea de este PC quedo PAUSADA; no la borre hasta confirmar que el servidor funciona."
