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
$agentIco  = Join-Path $binDir "guaitiq-agent.ico"
$msiOut    = Join-Path $binDir "guaitiq-agent.msi"
$msiDest   = Join-Path $root "web\public\agent\guaitiq-agent.msi"

# Crear directorio de salida
if (-not (Test-Path $binDir)) { New-Item -ItemType Directory -Path $binDir | Out-Null }

# ── 1. Convertir icono PNG → ICO (si sharp está disponible) ──────────────────
$iconSrc = Join-Path $root "docs\marca\guaitiq-icono-app.png"
if (Test-Path $iconSrc) {
    $genIco = Join-Path $PSScriptRoot "gen-ico.mjs"
    @"
import sharp from 'sharp';
import { writeFileSync } from 'fs';
const src = process.argv[2], dst = process.argv[3];
const sizes = [16,32,48,256];
async function toPng(s){ return sharp(src).resize(s,s).png().toBuffer(); }
function buildIco(entries){
  const count=entries.length, hdr=6+count*16;
  let off=hdr;
  const imgs=entries.map(e=>{const r={...e,offset:off};off+=e.data.length;return r;});
  const buf=Buffer.alloc(off);
  buf.writeUInt16LE(0,0);buf.writeUInt16LE(1,2);buf.writeUInt16LE(count,4);
  imgs.forEach((img,i)=>{const b=6+i*16;buf.writeUInt8(img.width===256?0:img.width,b);buf.writeUInt8(img.height===256?0:img.height,b+1);buf.writeUInt8(0,b+2);buf.writeUInt8(0,b+3);buf.writeUInt16LE(1,b+4);buf.writeUInt16LE(32,b+6);buf.writeUInt32LE(img.data.length,b+8);buf.writeUInt32LE(img.offset,b+12);});
  imgs.forEach(img=>img.data.copy(buf,img.offset));
  return buf;
}
const entries=await Promise.all(sizes.map(async s=>({width:s,height:s,data:await toPng(s)})));
writeFileSync(dst,buildIco(entries));
console.log('icono OK');
"@ | Set-Content -Path $genIco -Encoding utf8
    Set-Location (Join-Path $root "web")
    node $genIco $iconSrc $agentIco
    Remove-Item $genIco
    Set-Location $PSScriptRoot
    Write-Host "Icono generado: $agentIco"
}

# ── 2. Compilar el agente (Windows AMD64, sin consola) ───────────────────────
Write-Host "Compilando agente…"
Set-Location $agentDir
$env:GOOS = "windows"
$env:GOARCH = "amd64"
$env:CGO_ENABLED = "0"
go build -ldflags "-H windowsgui -s -w" -o $agentExe .
if ($LASTEXITCODE -ne 0) { throw "Error compilando el agente." }
Write-Host "Agente compilado: $agentExe"

# ── 3. Generar el MSI ────────────────────────────────────────────────────────
Write-Host "Generando MSI…"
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

# Extensiones instaladas (añadir con: wix extension add <ext>/5.0.2)
# Parte 2+: WixToolset.Util.wixext  — wix extension add WixToolset.Util.wixext/5.0.2
# Parte 5+: WixToolset.UI.wixext    — wix extension add WixToolset.UI.wixext/5.0.2
$installedExts = & wix extension list 2>&1
if ($installedExts -match "WixToolset\.Util\.wixext") {
    $wixArgs += @("-ext", "WixToolset.Util.wixext")
}
if ($installedExts -match "WixToolset\.UI\.wixext") {
    $wixArgs += @("-ext", "WixToolset.UI.wixext")
}

& wix @wixArgs
if ($LASTEXITCODE -ne 0) { throw "Error generando el MSI." }
Write-Host "MSI generado: $msiOut"

# ── 4. Copiar al panel ───────────────────────────────────────────────────────
$agentPublic = Split-Path $msiDest -Parent
if (-not (Test-Path $agentPublic)) { New-Item -ItemType Directory -Path $agentPublic | Out-Null }
Copy-Item $msiOut $msiDest -Force
Write-Host "MSI copiado a: $msiDest"
Write-Host ""
Write-Host "Build completado. Para instalar en modo silencioso:"
Write-Host "  msiexec /i `"$msiOut`" TOKEN=<token> /qn"
