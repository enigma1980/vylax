# Plan del paso 7 — Instalador MSI del agente

## A. Herramienta: WiX Toolset v5

### Versión y licencia

**WiX Toolset 5.0.2** (última estable de la rama 5.0.x, publicada 5/10/2024).

Licencia verificada en nuget.org/packages/wix/5.0.2: **MS-RL** (Microsoft Reciprocal License),
sin mención de OSMF ni EULA de Open Source Maintenance Fee.
WiX 6.0.0+ tiene OSMF (verificado en su página de NuGet). **No subir a v6 o superior sin pagar la OSMF.**

Versiones descartadas:
- v4.0.x: sin parches desde febrero 2025.
- v6/v7: requieren pago de OSMF para uso comercial de los binarios.

### Requisitos en el sobremesa de desarrollo

| Herramienta | Versión mínima | Instalación |
|---|---|---|
| **.NET 8 SDK** | 8.0.x | <https://dotnet.microsoft.com/download/dotnet/8.0> |
| **WiX CLI** | 5.0.2 (fijada) | `dotnet tool install --global wix --version 5.0.2` |
| **WixToolset.Util.wixext** | 5.0.2 (fijada) | referenciada en el .wxs; WiX la descarga al hacer build |
| **Go 1.22+** | ya instalado | — |

Verificar: `wix --version` → debe mostrar `5.0.2`.

---

## B. Estructura del repositorio

```
installer/
  guaitiq-agent.wxs      Definición del paquete MSI (WiX v5 syntax)
  build.ps1              Script de build (compila el .exe y genera el .msi)
  README.md              Instrucciones de entorno y advertencia de versión
  bin/                   Salida temporal del build (gitignored)
web/
  public/
    agent/
      guaitiq-agent.msi  MSI resultante, servido estáticamente por Next.js
```

---

## C. Decisiones (cerradas)

### C1. Versión del producto
**0.1.0** para las pruebas iniciales.

### C2. Dos modos de instalación (mismo MSI)

**Modo silencioso:**
```powershell
msiexec /i guaitiq-agent.msi TOKEN=<token> SERVER=https://panel.empresa.com /qn
```
- El valor de `SERVER` del comando sobrescribe el valor por defecto compilado en el MSI.
- Token rechazado por el servidor → instalación falla con mensaje en el log.
- Servidor que no responde → instalación continúa, aviso en el log; el agente reintenta el alta después.

**Modo interactivo (doble clic):**
Pantallas en orden:
1. Bienvenida (logo de Guaitiq)
2. Condiciones de uso y privacidad (texto con scroll, casilla "Acepto" obligatoria)
3. Token de alta (campo token, campo servidor con valor por defecto editable, botón "Comprobar")
   - Token válido de sede: "Token válido: cliente X · sede Y"
   - Token válido general (organización/cliente): "Listo para asignar"
   - Token inválido o revocado: mensaje claro, no deja avanzar
   - Servidor no responde: mensaje claro, no deja avanzar
4. Instalar
5. Finalizar

### C3. Nueva API: POST /v1/enroll/check

Solo verifica, **no crea nada ni marca el token como usado**.

**Request:**
```json
{ "schema_version": 1, "enrollment_token": "gq_enr_…" }
```

**Response 200:**
```json
{ "valid": true, "scope": "site"|"client"|"organization",
  "client_name": "Acme SL"|null, "site_name": "Oficina Madrid"|null }
```
- `scope = "organization"` → token del panel principal (token general), sin cliente/sede asignado
- `scope = "client"` → token de cliente, sin sede específica
- `scope = "site"` → token de sede con cliente asociado

**Errors:**
- 401: token inexistente, revocado o regenerado (mensaje genérico, sin detalles)
- 429: límite de intentos por IP, con `Retry-After` header

**Cobertura de tests requerida:**
- Token válido (scope = site, client, organization)
- Token revocado
- Token de otra organización
- Límite de intentos (429)

### C4. Subcomando del agente: check-token

```
guaitiq-agent.exe check-token --token gq_enr_… --server https://…
```
- Llama a `POST /v1/enroll/check`
- Salida estándar: JSON con resultado
- Código de salida 0 = válido, 1 = inválido/rechazado, 2 = servidor no responde
- Usado por el instalador en ambos modos

### C5. Evento "installed" ampliado

El campo `data` del evento ya existente se amplía con:
```json
{
  "install_mode":   "ui" | "silent",
  "terms_version":  "1.0" | null
}
```
- `terms_version = null` si la instalación fue silenciosa (no se mostraron T&C).
- El instalador guarda la versión aceptada en un archivo o propiedad para que el agente la recoja.

### C6. Configuración → Aplicaciones de Windows

| Campo | Valor |
|---|---|
| Nombre | Guaitiq Agent |
| Editor | Guaitiq |
| Icono | `docs/marca/guaitiq-icono-app.png` → convertido a `.ico` para el MSI |
| Enlace de soporte | A definir (marcador por ahora) |

Banner de las pantallas del instalador y fondo de bienvenida derivados de `docs/marca/`.

### C7. Panel: puntos donde aparece la descarga

En tres lugares de la UI (implementado en la parte 6):
- Pestaña **Tokens de alta** del cliente: "Descargar instalador (MSI)", "Copiar token", "Copiar comando"
- Modal **"+ Añadir equipo"**: idem
- Página **`/pendientes`**: idem (token general de la organización)

La visibilidad del token más de una vez está pendiente de decisión; **no implementar todavía**.

### C8. Alcance del token

El token pertenece a un **cliente** o a una **sede**, nunca a un equipo individual. Sin cambios respecto al diseño del paso 6.

---

## D. Propiedades y flags del MSI

```xml
<Property Id="TOKEN"  Hidden="yes" />
<Property Id="SERVER" Value="http://192.168.1.51:3000" />
```

`Hidden="yes"` impide que TOKEN aparezca en los logs de `msiexec /l*v`.
El valor se pasa a las custom actions mediante `CustomActionData` con `HideTarget="yes"`.

El valor de SERVER compilado por defecto (`http://192.168.1.51:3000`) debe cambiarse para producción.
El parámetro `SERVER=…` en la línea de comando siempre tiene prioridad.

---

## E. Directorios

```
C:\Program Files\Guaitiq\
  guaitiq-agent.exe          → componente principal
C:\ProgramData\Guaitiq\      → NO creado por el MSI; lo crea el agente en enroll
                              (sobrevive a desinstalaciones y conserva historial)
```

---

## F. Secuencias de custom actions

### Instalación

```
1. InstallFiles                  → copia guaitiq-agent.exe
2. CA_CheckToken   (deferred)   → check-token --token [TOKEN] --server [SERVER]
                                   (solo en modo silencioso, cuando TOKEN no es vacío)
3. CA_ServiceInstall(deferred)  → guaitiq-agent.exe service install
4. CA_Enroll        (deferred)  → guaitiq-agent.exe enroll --server [SERVER] --token [TOKEN] --force
                                   (HideTarget="yes" para ocultar token en logs)
5. CA_ServiceStart  (deferred)  → guaitiq-agent.exe service start
```

### Desinstalación manual

```
1. CA_NotifyUninstall (deferred) → guaitiq-agent.exe notify-uninstall --reason manual
2. CA_ServiceStop     (deferred) → guaitiq-agent.exe service stop
3. CA_ServiceUninstall(deferred) → guaitiq-agent.exe service uninstall
4. RemoveFiles                   → borra guaitiq-agent.exe de Program Files\Guaitiq\
   C:\ProgramData\Guaitiq\ NO se borra
```

### Actualización (MajorUpgrade)

```
1. CA_NotifyUninstall → guaitiq-agent.exe notify-uninstall --reason upgrade
2. Desinstalación de la versión antigua
3. Instalación de la versión nueva (pasos 1–5 arriba)
   El marcador "upgrade" evita que el servidor genere alerta de desinstalación.
```

---

## G. Instalación silenciosa (Intune / scripts)

```powershell
msiexec /i guaitiq-agent.msi TOKEN=<token> /qn
msiexec /i guaitiq-agent.msi TOKEN=<token> SERVER=https://panel.empresa.com /qn
msiexec /i guaitiq-agent.msi TOKEN=<token> /qn /l*v C:\Temp\Guaitiq-install.log
```

La propiedad `TOKEN` marcada como `Hidden` no aparece en ningún nivel de log.

---

## H. SmartScreen y ESET (sin firma de código)

### SmartScreen

Sin firma Authenticode → diálogo "Windows protegió tu PC" en descarga.

Para pruebas:
1. Clic derecho sobre el MSI → Propiedades → "Desbloquear".
2. Desactivar SmartScreen temporalmente en la VM de pruebas.

Para producción: certificado Code Signing OV (~150–400 €/año). Decisión cuando se distribuya a clientes reales.

### ESET (exclusiones)

| Tipo | Valor |
|---|---|
| Ruta | `C:\Program Files\Guaitiq\*` |
| Ruta | `C:\ProgramData\Guaitiq\*` |
| Ejecutable | `guaitiq-agent.exe` |

---

## I. Partes del paso 7

| Parte | Contenido | Lo que tú compruebas |
|---|---|---|
| **1** | Entorno: .NET 8 SDK + `wix 5.0.2` global tool. Carpeta `installer/` con `build.ps1`, `README.md` y `.wxs` mínimo. Smoke test: `wix build` genera un MSI de 1 KB. | `wix --version` → `5.0.2`; `wix build` sin errores; el `.msi` aparece en `installer/bin/`. |
| **2** ✅ | `.wxs` completo en modo silencioso: servicio instalado/desinstalado, `notify-uninstall --reason manual`, `MajorUpgrade`. Sin pantallas. TOKEN/SERVER como propiedades. `build.ps1` construye el agente en release y genera el MSI. | Probado en sobremesa: instalar con TOKEN, desinstalar (aviso OK), reinstalar (mismo device_id, vuelve a /pendientes), actualizar sin TOKEN (una sola copia, sigue activo). Token oculto en logs. |
| **3** | API `POST /v1/enroll/check` + subcomando `check-token` del agente. Tests del endpoint. | El endpoint responde con los casos correctos; `guaitiq-agent.exe check-token --token … --server …` imprime JSON y devuelve exit-code correcto. |
| **4** ✅ | Custom action `CA_CheckToken` en la secuencia silenciosa: token inválido → fallo limpio con mensaje en el log; servidor caído → aviso en log pero continúa. | Instalar con TOKEN inválido → falla; con servidor caído → instala y deja aviso; con TOKEN válido → instala, equipo aparece en `/pendientes`. |
| **5** ✅ | Pantallas UI: Bienvenida, T&C con casilla, Token (campo+comprobar), Instalar, Fin. Icono y banner de marca. | Doble clic sobre el MSI en la VM → pantallas en orden; casilla T&C obligatoria; botón "Comprobar" llama a `check-token`; token inválido → no avanza; token válido → instala; equipo en `/pendientes`. |
| **6** ✅ | Evento "installed" ampliado: `install_mode` e `terms_version`. Agente lee el archivo de versión que deja el instalador. | Instalar en modo UI → evento llega al servidor con `install_mode: "ui"` y `terms_version: "1.0"`. Instalar en silencioso → `install_mode: "silent"`, `terms_version: null`. |
| **7** ✅ | Panel: "Descargar instalador", "Copiar token", "Copiar comando" en pestaña Tokens, modal "+ Añadir equipo" y `/pendientes`. MSI servido desde `/agent/guaitiq-agent.msi`. | Los tres botones aparecen en cada punto; el comando copiado tiene el TOKEN correcto del cliente/sede; el MSI descarga. |
| **8** | Pruebas end-to-end: VM con instalación silenciosa y con UI; re-registro del agente del sobremesa. | Ambos modos instalan sin errores; el equipo aparece en `/pendientes`, se asigna y envía métricas a los 5 minutos; re-registro con `--force` funciona. |
