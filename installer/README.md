# Guaitiq Agent — Instalador MSI

## Requisitos de desarrollo

| Herramienta | Versión | Instalación |
|---|---|---|
| .NET 8 SDK | 8.0.x | https://dotnet.microsoft.com/download/dotnet/8.0 |
| WiX CLI | **5.0.2 (fijada)** | `dotnet tool install --global wix --version 5.0.2` |
| Go | 1.22+ | ya disponible |

> **Posible problema al instalar WiX:** si `dotnet tool install` falla con
> "Unable to find package", añade primero la fuente oficial de NuGet:
> ```
> dotnet nuget add source https://api.nuget.org/v3/index.json -n nuget.org
> ```
> Después vuelve a ejecutar el `dotnet tool install`.

## Extensiones WiX (instalar una sola vez)

```powershell
# Parte 2+: util (WixQuietExec, EventSource, etc.)
wix extension add WixToolset.Util.wixext/5.0.2

# Parte 5: pantallas del instalador UI
wix extension add WixToolset.UI.wixext/5.0.2
```

Verificar las instaladas: `wix extension list`

> **IMPORTANTE — No subir a WiX v6 o superior sin pagar la OSMF.**
> WiX 6.0.0+ requiere pagar la Open Source Maintenance Fee para uso comercial
> de los binarios publicados en NuGet. WiX 5.0.2 está bajo MS-RL puro (verificado
> en nuget.org/packages/wix/5.0.2). Mantener la versión fijada en build.ps1.

## Verificar el entorno

```powershell
dotnet --version    # debe ser 8.x.x
wix --version       # debe ser 5.0.2
```

## Generar el MSI

```powershell
.\installer\build.ps1
```

El script:
1. Compila `agent/` → `installer/bin/guaitiq-agent.exe` (Windows AMD64, release)
2. Genera `installer/bin/guaitiq-agent.msi` con `wix build`
3. Copia el MSI a `web/public/agent/guaitiq-agent.msi`

## GUIDs del producto (NO CAMBIAR NUNCA)

| GUID | Atributo | Descripción |
|---|---|---|
| `8260E882-13DB-46D3-8C97-C37F179DD380` | `UpgradeCode` | **Identidad permanente del producto.** Windows Installer lo usa para detectar instalaciones existentes y lanzar actualizaciones (MajorUpgrade). Si cambia, el MSI nuevo no encuentra el instalado y conviven en el sistema. |
| `1FA8EF41-8110-4119-AE01-19EA5B81A90A` | `Component Guid` | Identidad del componente principal (AgentExeFile). Debe permanecer fijo para que el motor MSI haga referencia correcta al componente en actualizaciones y reparaciones. |

> **ADVERTENCIA:** estos GUIDs son únicos y se generaron una sola vez con `[guid]::NewGuid()`.
> Cambiarlos rompe las actualizaciones de todos los equipos ya desplegados.

## Instalación silenciosa

```powershell
# Con servidor por defecto (compilado en el MSI)
msiexec /i guaitiq-agent.msi TOKEN=gq_enr_xxx /qn

# Con servidor explícito (sobrescribe el valor por defecto)
msiexec /i guaitiq-agent.msi TOKEN=gq_enr_xxx SERVER=https://panel.empresa.com /qn

# Con log detallado (TOKEN no aparece en el log)
msiexec /i guaitiq-agent.msi TOKEN=gq_enr_xxx /qn /l*v C:\Temp\guaitiq-install.log
```

## Desinstalación

```powershell
msiexec /x guaitiq-agent.msi /qn
```

`C:\ProgramData\Guaitiq\` NO se borra: el historial y la configuración sobreviven.

## SmartScreen (sin firma de código)

Sin certificado Authenticode, Windows muestra "Windows protegió tu PC".
Para pruebas: clic derecho sobre el MSI → Propiedades → marcar "Desbloquear".
Para producción: certificado Code Signing OV (~150–400 €/año).
