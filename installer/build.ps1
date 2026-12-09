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

function Save-BmpImage($bmp, $path) {
    # El motor MSI requiere BMP de 24 bits; un bitmap 32 bpp (con canal alfa) causa error 2804
    $bmp24 = New-Object System.Drawing.Bitmap($bmp.Width, $bmp.Height, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
    $g24 = [System.Drawing.Graphics]::FromImage($bmp24)
    $g24.DrawImage($bmp, 0, 0)
    $g24.Dispose()
    $bmp24.Save($path, [System.Drawing.Imaging.ImageFormat]::Bmp)
    $bmp24.Dispose()
}

# Banner (493x58): fondo BLANCO, símbolo a la derecha
$simboloPng = Join-Path $root "docs\marca\guaitiq-simbolo.png"
$banner = New-Object System.Drawing.Bitmap 493, 58
$g = [System.Drawing.Graphics]::FromImage($banner)
$g.SmoothingMode     = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g.Clear([System.Drawing.Color]::White)
if (Test-Path $simboloPng) {
    $simbolo = [System.Drawing.Image]::FromFile((Resolve-Path $simboloPng).Path)
    $h = 38; $w = [int]($simbolo.Width * $h / $simbolo.Height)
    $g.DrawImage($simbolo, (493 - $w - 15), [int](($banner.Height - $h) / 2), $w, $h)
    $simbolo.Dispose()
}
$g.Dispose()
Save-BmpImage $banner (Join-Path $assetsDir "banner.bmp")
$banner.Dispose()

# Fondo de bienvenida (493x312): fondo BLANCO, logo oscuro arriba a la izquierda
$logoOscuroPng = Join-Path $root "docs\marca\guaitiq-logo-oscuro.png"
$background = New-Object System.Drawing.Bitmap 493, 312
$g = [System.Drawing.Graphics]::FromImage($background)
$g.SmoothingMode     = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g.Clear([System.Drawing.Color]::White)
if (Test-Path $logoOscuroPng) {
    $logo = [System.Drawing.Image]::FromFile((Resolve-Path $logoOscuroPng).Path)
    $h = 50; $w = [int]($logo.Width * $h / $logo.Height)
    $g.DrawImage($logo, 20, 20, $w, $h)
    $logo.Dispose()
}
$g.Dispose()
Save-BmpImage $background (Join-Path $assetsDir "background.bmp")
$background.Dispose()
Write-Host "Imágenes generadas."

# ── 1. Compilar las Custom Actions en C# (net48 + WixToolset.Dtf) ───────────
Write-Host "Compilando Custom Actions (C#)..."
$caDir = Join-Path $PSScriptRoot "CustomActions"
$caDll = Join-Path $caDir "bin\Release\net48\CustomActions.CA.dll"

# Borrar la DLL anterior para garantizar que MakeSfxCA la regenera.
if (Test-Path $caDll) { Remove-Item $caDll -Force }

Push-Location $caDir
try {
    dotnet build -c Release --nologo -v quiet
    if ($LASTEXITCODE -ne 0) { throw "Error compilando Custom Actions." }
} finally { Pop-Location }

if (-not (Test-Path $caDll)) { throw "CustomActions.CA.dll no generado en $caDll -- revisa el build de C#." }

# Verificar que el shim nativo es x64 (MakeSfxCA SfxPlatform=x64).
$caBytes   = [System.IO.File]::ReadAllBytes($caDll)
$peOffset  = [BitConverter]::ToInt32($caBytes, 0x3C)
$machine   = [BitConverter]::ToUInt16($caBytes, $peOffset + 4)
if ($machine -ne 0x8664) {
    throw ("CustomActions.CA.dll tiene arquitectura incorrecta (Machine=0x{0:X4}); se esperaba x64 (0x8664)." -f $machine)
}
Write-Host "Custom Actions compiladas (x64): $caDll"

# ── 3. Compilar el agente (Windows AMD64, sin consola) ───────────────────────
Write-Host "Compilando agente..."
Set-Location $agentDir
$env:GOOS = "windows"
$env:GOARCH = "amd64"
$env:CGO_ENABLED = "0"
go build -ldflags "-H windowsgui -s -w" -o $agentExe .
if ($LASTEXITCODE -ne 0) { throw "Error compilando el agente." }
Write-Host "Agente compilado: $agentExe"

# ── 4. Generar el MSI ────────────────────────────────────────────────────────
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
$wixArgs += @("-culture", "es-ES")
$wixArgs += @("-loc", "es-ES.wxl")

& wix @wixArgs
if ($LASTEXITCODE -ne 0) { throw "Error generando el MSI." }
Get-ChildItem $binDir -Filter "*.cab" | Remove-Item -Force
Write-Host "MSI generado: $msiOut"

# ── 5. Copiar al panel ───────────────────────────────────────────────────────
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
