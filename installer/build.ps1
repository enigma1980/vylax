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

$root       = Split-Path $PSScriptRoot -Parent
$agentDir   = Join-Path $root "agent"
$binDir     = Join-Path $PSScriptRoot "bin"
$assetsDir  = Join-Path $PSScriptRoot "assets"
$agentExe   = Join-Path $binDir "guaitiq-agent.exe"
$agentIco   = Join-Path $PSScriptRoot "assets\guaitiq-agent.ico"
$msiOut     = Join-Path $binDir "guaitiq-agent.msi"
$msiDest    = Join-Path $root "web\public\agent\guaitiq-agent.msi"

# Crear directorios de salida
if (-not (Test-Path $binDir))    { New-Item -ItemType Directory -Path $binDir    | Out-Null }
if (-not (Test-Path $assetsDir)) { New-Item -ItemType Directory -Path $assetsDir | Out-Null }

Push-Location $PSScriptRoot
try {

# ── 0. Generar imágenes de marca (banner.bmp y background.bmp) ───────────────
Write-Host "Generando imágenes de marca..."
Add-Type -AssemblyName System.Drawing
$logoPng = Join-Path $root "docs\marca\guaitiq-logo-blanco.png"
$bgColor = [System.Drawing.Color]::FromArgb(255, 7, 9, 28)

function Save-BmpImage($bmp, $path) {
    $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Bmp)
}

$banner = New-Object System.Drawing.Bitmap 493, 58
$g = [System.Drawing.Graphics]::FromImage($banner)
$g.SmoothingMode     = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g.Clear($bgColor)
if (Test-Path $logoPng) {
    $logo = [System.Drawing.Image]::FromFile((Resolve-Path $logoPng).Path)
    $h = 36; $w = [int]($logo.Width * $h / $logo.Height)
    $g.DrawImage($logo, 20, [int](($banner.Height - $h) / 2), $w, $h)
    $logo.Dispose()
}
$g.Dispose()
Save-BmpImage $banner (Join-Path $assetsDir "banner.bmp")
$banner.Dispose()

$background = New-Object System.Drawing.Bitmap 493, 312
$g = [System.Drawing.Graphics]::FromImage($background)
$g.SmoothingMode     = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g.Clear($bgColor)
if (Test-Path $logoPng) {
    $logo = [System.Drawing.Image]::FromFile((Resolve-Path $logoPng).Path)
    $w = 240; $h = [int]($logo.Height * $w / $logo.Width)
    $g.DrawImage($logo, [int](($background.Width - $w) / 2), 80, $w, $h)
    $logo.Dispose()
}
$g.Dispose()
Save-BmpImage $background (Join-Path $assetsDir "background.bmp")
$background.Dispose()
Write-Host "Imágenes generadas."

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

# Extensiones WiX (ambas obligatorias desde la parte 5)
# Instalar con:
#   wix extension add WixToolset.Util.wixext/5.0.2
#   wix extension add WixToolset.UI.wixext/5.0.2
$wixArgs += @("-ext", "WixToolset.Util.wixext")
$wixArgs += @("-ext", "WixToolset.UI.wixext")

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
