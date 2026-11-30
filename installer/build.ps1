#Requires -Version 5.1
<#
.SYNOPSIS
    Compila el agente Guaitiq y genera el instalador MSI.

.NOTES
    WiX versión fijada: 5.0.2 (MS-RL, sin OSMF).
    NO subir a WiX v6 o superior sin pagar la Open Source Maintenance Fee.
    Ver README.md para instrucciones de entorno.
#>
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$root      = Split-Path $PSScriptRoot -Parent
$agentDir  = Join-Path $root "agent"
$binDir    = Join-Path $PSScriptRoot "bin"
$agentExe  = Join-Path $binDir "guaitiq-agent.exe"
$agentIco  = Join-Path $PSScriptRoot "assets\guaitiq-agent.ico"
$msiOut    = Join-Path $binDir "guaitiq-agent.msi"
$msiDest   = Join-Path $root "web\public\agent\guaitiq-agent.msi"

# Crear directorio de salida
if (-not (Test-Path $binDir)) { New-Item -ItemType Directory -Path $binDir | Out-Null }

Push-Location $PSScriptRoot
try {

# ── 1. Compilar el agente (Windows AMD64, sin consola) ───────────────────────
Write-Host "Compilando agente..."
Set-Location $agentDir
$env:GOOS = "windows"
$env:GOARCH = "amd64"
$env:CGO_ENABLED = "0"
go build -ldflags "-H windowsgui -s -w" -o $agentExe .
if ($LASTEXITCODE -ne 0) { throw "Error compilando el agente." }
Write-Host "Agente compilado: $agentExe"

# ── 2. Generar el MSI ────────────────────────────────────────────────────────
Write-Host "Generando MSI..."
Set-Location $PSScriptRoot
$wxsFile = Join-Path $PSScriptRoot "guaitiq-agent.wxs"

# Pasar ruta del ejecutable y del icono como variables WiX
$wixArgs = @(
    "build", $wxsFile,
    "-arch", "x64",
    "-out", $msiOut,
    "-d", "AgentExe=$agentExe"
)
if (Test-Path $agentIco) { $wixArgs += @("-d", "AgentIco=$agentIco") }

# Extensiones WiX
# WixToolset.Util.wixext: obligatoria (util:ServiceConfig). Instalar con:
#   wix extension add WixToolset.Util.wixext/5.0.2
$wixArgs += @("-ext", "WixToolset.Util.wixext")

# WixToolset.UI.wixext: opcional (parte 5). Si está instalada, incluirla.
$installedExts = (& wix extension list) -join "`n"
if ($installedExts -match "WixToolset\.UI\.wixext") {
    $wixArgs += @("-ext", "WixToolset.UI.wixext")
}

& wix @wixArgs
if ($LASTEXITCODE -ne 0) { throw "Error generando el MSI." }
Get-ChildItem $binDir -Filter "*.cab" | Remove-Item -Force
Write-Host "MSI generado: $msiOut"

# ── 3. Copiar al panel ───────────────────────────────────────────────────────
$agentPublic = Split-Path $msiDest -Parent
if (-not (Test-Path $agentPublic)) { New-Item -ItemType Directory -Path $agentPublic | Out-Null }
Copy-Item $msiOut $msiDest -Force
Write-Host "MSI copiado a: $msiDest"
Write-Host ""
Write-Host "Build completado. Para instalar en modo silencioso:"
Write-Host "  msiexec /i `"$msiOut`" TOKEN=<token> /qn"

} finally {
    Pop-Location
}
