# Guaitiq – Especificación del proyecto (antes Vylax)

Nov 13, 2026 · @Pepe

## Cómo usar este documento

Este documento es la fuente de verdad del proyecto: recoge todo lo analizado y decidido desde el 13/11/2026. Al empezar cualquier sesión nueva (con Claude o con Claude Code), hay que compartirlo y decir en qué paso del plan estamos. Hasta el 26/11/2026 el producto se llamaba **Vylax** y este documento era `VYLAX_SPEC.md`.

**Estado actual (27/11/2026):** pasos 0 a 5 terminados (agente como servicio de Windows, API y panel completo: acceso con 2FA, vista general, clientes con sedes y tokens, ficha del equipo con acciones, lista de equipos y pendientes de asignar). **Cambio de nombre a Guaitiq hecho el 26-27/11/2026** (commit 0cc11e8 y correcciones: favicon, logo y colores del login, logo fuera del menú lateral). Se adelanta el paso 7 (instalador MSI) antes del paso 6 (alertas). **El 27/11/2026 se amplía el paso 7** (ver "Decisiones del paso 7"): WiX v5 con versión fijada, instalador con pantallas (bienvenida con logo, condiciones de uso y privacidad, token de alta comprobado con el servidor) además de la instalación por comando, y editor "Guaitiq". También se decide la **facturación por día** (ver "Modelo de negocio"). Siguiente: que Claude Code actualice `docs/plan-paso7.md` con estas decisiones y haga la parte 1 (entorno y carpeta `installer/`). Pendientes menores: probar el 2FA por correo y la vista de técnico con un usuario técnico de prueba; aclarar por qué el total de tests bajó de 161 a 157 al rehacer la ficha; comprobar el evento shutdown en un reinicio real (Reiniciar, no Apagar); quitar del sobremesa el servicio antiguo VylaxAgent justo antes de instalar el agente de Guaitiq (`sc.exe stop VylaxAgent` y `sc.exe delete VylaxAgent` como administrador; después se puede borrar `C:\ProgramData\Vylax`).

Notas prácticas: el agente debe ejecutarse como administrador (la terminal de VS Code no lo es); no borrar web\\.next con el servidor en marcha; los comandos `npm run` se ejecutan desde la carpeta `web`; al empezar el día hay que arrancar el servidor (`npm run dev` en una PowerShell aparte); si dice que el puerto 3000 está ocupado, ya está en marcha; `npm run dev:seed-demo` regenera los datos de demostración (en otra PowerShell sin parar el servidor; se puede repetir; no toca los clientes creados a mano); si un cambio no se refleja o da "is not a function", reiniciar `npm run dev` (Ctrl+C y otra vez); si Claude Code se corta a mitad ("API Error"), pedirle que revise `git status` y `git diff`, compruebe que compila y continúe; si se cierra antes de ver su respuesta, recuperarla con el historial de Claude Code (`/resume`) o mirar `git log -5 --oneline` y `git status`; para desbloquear la cuenta, `npm run user:set-password <correo>`; en PowerShell, los mensajes de commit largos con `@'...'@`, no con heredoc de bash. El portátil no tiene PostgreSQL: allí solo se puede planificar (prepararlo: instalar PostgreSQL 17, crear `.env.local`, migraciones, `user:create` y 2FA, `dev:seed-demo`).

**Reglas de trabajo para Claude / Claude Code:**

- Las decisiones de este documento son firmes. Solo se cambian si Pepe lo pide explícitamente, y en ese caso se actualiza el documento.
- Se trabaja paso a paso: cada fase se confirma antes de pasar a la siguiente.
- **Al empezar un día nuevo (pedido por Pepe el 30/11/2026), Claude da primero la lista completa de arranque**, como si se empezara de cero: arrancar el servidor (`npm run dev` en una PowerShell normal desde `web`, esperar "Ready"), comprobar el panel en `http://localhost:3000` con login y 2FA, PostgreSQL en marcha si hay error de base de datos, abrir la PowerShell de administrador en la carpeta del proyecto si toca instalar o probar el agente, y cualquier otra cosa que necesite la tarea del día. **Antes de arrancar, comprobar el repositorio** (`git status` y `git pull` en la carpeta del proyecto), y **al terminar cada sesión, `git push`** (el 9/12/2026 había 18 commits del instalador sin subir a GitHub; se subieron con el commit aefd7ce).
- Al modificar código, entregar solo el fragmento que cambia, no el archivo completo.
- Idioma de trabajo: castellano o catalán.
- Al cerrar cada paso, actualizar el plan de trabajo y la sección de decisiones pendientes.
- Claude Code no fija ni muestra contraseñas en el chat: las escribe Pepe en la terminal.
- Las pruebas de bloqueo se hacen con un usuario técnico de prueba, nunca con alex@whosnext.es.
- **El diseño del panel calca las maquetas**, colores incluidos (ver "Diseño del panel"). Si la maqueta y este documento no coinciden en algo visual, manda la maqueta, salvo las excepciones que decida Pepe y queden anotadas aquí.
- **Tests y capturas (decidido por Pepe el 24/11 y el 26/11/2026; ampliado el 9/12/2026):** además de lo crítico, pruebas automatizadas de los datos para inteligencia (identidad y sustitución de componentes, valores no disponibles frente a cero, duplicados, reinstalación). Pepe prefiere avanzar y no dedicar tiempo a contar tests. En las correcciones visuales, Claude Code no hace capturas ni tests nuevos; solo comprueba que compila y que no hay avisos en la consola, y Pepe lo revisa en el navegador. Los tests nuevos se limitan a lo importante (permisos, tokens, credenciales, aislamiento entre organizaciones). Las suites completas se ejecutan al cerrar cada paso.
- **No usar `npm run db:reset`** sin que Pepe lo pida: borra la base entera, incluido su usuario con 2FA y los datos de demostración. Las migraciones se aplican con la migración normal.
- Textos de la interfaz pensados para Pepe y sus técnicos: palabras claras, sin jerga (por ejemplo "Regenerar" en vez de "Rotar").

## Nombre y marca (decidido por Pepe el 26/11/2026)

- **Producto: Guaitiq** (G-u-a-i-t-i-q). Sustituye a Vylax.
- **Agente:** "Guaitiq Agent", ejecutable `guaitiq-agent.exe`, servicio de Windows `GuaitiqAgent`, carpetas `C:\ProgramData\Guaitiq` y `Program Files\Guaitiq`, instalador `guaitiq-agent.msi`.
- **Editor del programa** (lo que se ve en Configuración → Aplicaciones): **Guaitiq** (27/11/2026), no Global-Link, porque otras empresas de informática lo instalarán en los equipos de sus clientes.
- **Tokens de alta nuevos:** prefijo `gq_enr_` (los `vx_enr_` creados antes siguen valiendo).
- **Se mantienen por ahora (nombres internos que no se ven):** repositorio `vylax` (GitHub `enigma1980/vylax`, carpeta `C:\Users\Enigma\proyectos\vylax`), base de datos `vylax`, variable `VYLAX_ENCRYPTION_KEY` y nombres internos del código.
- **Logos** (PNG, en `docs/marca/` del repositorio): `guaitiq-logo-blanco.png` (texto blanco, fondo transparente; barra superior y login), `guaitiq-simbolo.png` (círculo de puntos con fondo transparente; favicon), `guaitiq-icono-app.png` (cuadrado redondeado azul muy oscuro; icono de aplicación, agente y MSI, con esquinas transparentes) y `guaitiq-logo-oscuro.png` (texto oscuro; documentos y fondos claros). Más adelante, si hace falta, vectorizar a SVG.
- **Colores del logo:** degradado de cian a azul, violeta, magenta y naranja sobre azul muy oscuro. Encaja con el azul del panel (#4C8DFF), que se mantiene como color corporativo de la interfaz.
- El logo va solo en la barra superior y en las pantallas de acceso; el menú lateral solo lleva iconos de navegación.
- **Pendiente:** buscar "Guaitiq" en TMview y comprobar dominios libres antes de invertir más en la marca.

## Visión final y fases (decidido por Pepe el 9/12/2026)

- La visión completa de Guaitiq está en `GUAITIQ_MASTER_PLAN.md` (plan maestro): de RMM a diagnóstico preventivo, inteligencia estadística colectiva y mantenimiento predictivo basado en evidencias ("un equipo aprende de miles"). **Es el objetivo final y se construirá entero, por fases bien definidas**, sin retrasar el MVP. Las instrucciones para Claude Code están en el `CLAUDE.md` del repositorio.
- **Jerarquía de documentos:** esta especificación = decisiones firmes (se copia al repositorio como `docs/GUAITIQ_SPEC.md` para que Claude Code la vea); plan maestro = visión, fases y propuestas; resto de documentos del repositorio = detalle técnico que no esté ya aquí.
- **Captura P0 antes del piloto (fase 0B):** historial del inventario; contadores de fiabilidad de discos diarios como historial; estados explícitos (no soportado, no accesible, ausente, inválido; nunca convertir ausencia en cero; contrato v1.4); historial de compilación y KB de Windows; hora de recepción en el servidor; registro de intervenciones básico (solo administradores); batería diaria.
- **Legal:** no frena el desarrollo, pero ningún dato sale hacia la inteligencia colectiva hasta tener condiciones v2, acuerdos con las empresas de informática y revisión legal (la exportación nace desactivada).
- Requisito de la fase 1: actualización automática del agente y firma de código.

## Resumen y objetivo

Global-Link desarrollará su propio RMM (monitorización remota) para hacer mantenimiento proactivo de los equipos de sus clientes: PCs, portátiles, servidores Windows, NAS y SAI.

- Un **agente propio** en cada equipo Windows recoge métricas y las envía por internet a un servidor, esté el equipo en la oficina o en casa.
- Un **portal web multicliente, tipo UniFi Site Manager**: con el login de Global-Link se ven todos los clientes, y dentro de cada cliente sus sedes y dispositivos.
- **Alertas** configurables (disco a punto de llenarse, disco que falla, antivirus parado, equipo que deja de reportar, etc.) enviadas por correo, Telegram o n8n.
- Objetivo: detectar y resolver los problemas antes de que el cliente llame.

## Requisitos y decisiones clave

La decisión principal es construir agente y panel desde cero, sin depender de ninguna herramienta de terceros.

| # | Requisito / decisión | Detalle |
| --- | --- | --- |
| 1 | Desarrollo 100 % propio | Agente y panel propios. Nada de usar una herramienta existente como base. |
| 2 | Coste cero mientras no se venda | Sin licencias de pago. La firma de código y la cuota de WiX (OSMF) solo se pagan si la solución se comercializa. |
| 3 | Sin depender del dominio | Equipos en dominio, en Entra ID o en grupo de trabajo. El cliente lo determina el token de alta, no el dominio. |
| 4 | Portátiles en remoto | Los equipos fuera de la oficina se monitorizan igual. El agente envía sus datos por internet (HTTPS saliente), sin VPN ni puertos abiertos. |
| 5 | Portal tipo UniFi | Login, luego clientes, sedes, dispositivos. |
| 6 | Arranque automático | Servicio de Windows que arranca con el equipo, aunque nadie inicie sesión. |
| 7 | Desinstalable en cualquier momento | Pero la desinstalación genera alerta y queda registrada. |
| 8 | Bajo consumo | No debe afectar a la CPU, al rendimiento del PC ni a la red (ver límites). |
| 9 | Antivirus ESET | Mientras no haya firma de código, se usan exclusiones desplegadas desde ESET PROTECT. |

**Modelo de negocio (13/11/2026; facturación por día el 27/11/2026)**

El producto es de Pepe (creador). Global-Link será la primera empresa que lo use, y la idea es ofrecerlo también a otras empresas de servicios informáticos (MSP) a cambio de una cuota. Objetivo SaaS: que cada empresa de informática se dé de alta, ponga su tarjeta, cree sus clientes, sedes y equipos, instale el agente y cobre a sus clientes su propio mantenimiento; Guaitiq cobra a la empresa de informática por uso.

- **Plataforma multiempresa desde el principio:** cada empresa de servicios es una organización aislada con sus propios clientes, técnicos, tokens y alertas. Una empresa nunca ve datos de otra.
- **Servicio en la nube (SaaS)** gestionado por Pepe, no instalaciones separadas en cada empresa: control de facturación, actualizaciones y seguridad en un solo sitio.
- **Pago por uso, por día (decidido por Pepe el 27/11/2026):** como los recursos en la nube. No se cobra una cuota mensual fija por equipo, sino los días-equipo consumidos.
- **Precio orientativo:** unos **0,60 € por equipo y mes**, es decir, **0,02 € por equipo y día** (pendiente de validar). No se factura por horas: complica las facturas sin aportar nada.
- **Día facturable (opción A, 27/11/2026):** un equipo cuenta un día si **ha reportado algún dato ese día**. Un portátil apagado durante las vacaciones no paga. No cuentan los desinstalados ni los que están en "Pendientes de asignar".
- **Registro de días facturables:** tabla pequeña (organización, equipo, día) que se rellena al recibir cualquier informe en `/v1/reports` (inserción idempotente, una fila por equipo y día). Hacerla **antes del piloto**, para contar desde el primer equipo real. La consola de plataforma mostrará los días-equipo de cada organización por mes. La forma de cobro (tarjeta, pasarela, facturas) se decide más adelante.
- **Marca:** cada empresa de servicios podrá poner su logo y colores en el panel (V2).

**Edición autogestionada "Guaitiq Server" (decidido por Pepe el 9/12/2026; precios provisionales)**

- Además del cloud, habrá un **paquete autogestionado para Windows** (programa servidor + agente para PCs) pensado para **departamentos de IT internos** que no quieren sus datos en servicios externos. En el futuro, al darse de alta en la web se elegirá **cloud** o **autogestionado**.
- El panel sigue siendo una web, pero servida por el servidor del propio cliente dentro de su red (mismo código, en modo de una sola organización). Retos y forma de entrega: ver `claude/GUAITIQ_IDEAS.md`, sección 11.
- **Modelo de cobro propuesto (provisional, a revisar):** **pack anual prepagado + recuento diario + regularización.** El cliente contrata un pack anual (presupuesto fijo); su servidor envía una vez al día a nuestro servidor de licencias **solo el recuento** de equipos activos (identificador de licencia, número de equipos y versión; ningún dato de los equipos); si se pasa del pack, se avisa y se regulariza en la siguiente factura o se pasa al pack superior; nunca se deja de vigilar un equipo por un problema de licencia (como mucho, no se dan de alta equipos nuevos). Licencia firmada digitalmente; el freno principal es el contrato, con derecho a auditar el número de equipos. **Licencia sin conexión** (archivo firmado con máximo de equipos y caducidad anual) solo para quien la pida (redes aisladas, sector público).
- **Precios provisionales:** cuota base de **300 € al año por instalación** (actualizaciones, soporte básico) **+ 0,70 € por equipo y mes**, facturado anualmente por packs: hasta 25 equipos 510 €/año, hasta 50 equipos 720 €/año, hasta 100 equipos 1.140 €/año. Referencia (9/12/2026): ManageEngine Endpoint Central instalado, 795 $/año por 50 equipos y 1.445 $/año por 100.
- **A valorar:** que un servidor cuente como varios equipos (p. ej. 3), también en el cloud; una versión gratuita pequeña (p. ej. hasta 10 equipos) para probar; y revisar al alza los 0,60 € del cloud cuando el producto tenga más funciones (NinjaOne ronda 3,75 $ por equipo y mes con 50 equipos o menos).
- **Firma de código y cuota de WiX:** al venderse, pasan a ser necesarias; se pagarán con los ingresos.

## Alternativas analizadas y descartadas

Se evaluaron soluciones existentes; ninguna cumple a la vez "coste cero" y "modificable a nuestro gusto", o no encajan con la decisión de desarrollo propio.

| Opción | Por qué se descartó |
| --- | --- |
| Equipo central que lee a los demás (WMI/WinRM) | Necesita credenciales de administrador del dominio (riesgo, choca con el ENS). No ve portátiles fuera de la red ni equipos sin dominio. Punto único de fallo. Solo se reutiliza la idea para SNMP (NAS, SAI). |
| Tactical RMM | Licencia propia que no es open source. Agentes firmados, Linux/Mac e informes solo con patrocinio (mínimo 50 $/mes). Modificarlo y ponerle marca propia está limitado. |
| Zabbix + MeshCentral | Gratuito y libre (AGPL / Apache 2.0), pero supone depender de una herramienta ajena. Queda como referencia de funciones, no como base. |
| NetLock RMM | Modelo open core: no todo el código es abierto. Proyecto joven. |
| Checkmk, Prometheus + Grafana | La edición gratuita de Checkmk tiene limitaciones. Prometheus no está pensado para servicios gestionados multicliente. |

Wazuh (ya en uso) no sustituye este proyecto: cubre la seguridad y el inventario, no las métricas de rendimiento ni las alertas de capacidad.

## Arquitectura y stack

Cada agente envía sus datos por HTTPS saliente a un único servidor, que los guarda, evalúa las alertas y los muestra en el panel.

```
[Guaitiq Agent en cada equipo] --HTTPS saliente--> [Servidor Guaitiq (VPS, Docker)]
 PCs y servidores Windows                            API (registro y recepción)
 Portátiles en oficina o casa                          -> PostgreSQL (métricas y alertas)
                                                           -> Motor de alertas -> Avisos (correo, webhook n8n)
[Agente colector / Guaitiq Probe] (V2) --HTTPS-->          -> Panel web Next.js (global -> cliente -> equipo)
   └─ SNMP -> NAS y SAI                                        <- Técnicos (login con 2FA)
```

La comunicación va siempre del agente al servidor: no hay puertos abiertos en los clientes ni VPN, y funciona igual desde casa.

| Pieza | Tecnología | Notas |
| --- | --- | --- |
| Agente | Go, librería `gopsutil` | Un único `.exe` sin dependencias, servicio de Windows; compila también para Linux |
| Instalador | MSI con **WiX Toolset v5** (última 5.0.x, versión fijada) | Gratuito (Microsoft Reciprocal License, sin la cuota OSMF, que empieza en la v6). Ver "Decisiones del paso 7" |
| API y panel | Next.js + TypeScript | Si crece mucho, la recepción de datos se separa en un servicio aparte |
| Base de datos | PostgreSQL | Series temporales; TimescaleDB si hiciera falta más adelante |
| Alertas | Motor propio | Correo y webhook hacia n8n (Telegram, Teams, tickets) |
| Despliegue | Docker en VPS o servidor propio | Pendiente de decidir |
| Repositorio | Monorepo | `agent/`, `web/` e `installer/` |

## Portal multicliente y modelo de datos

El portal funciona como UniFi Site Manager: un único login da acceso a todos los clientes de la organización, y se navega por niveles.

```
Login (usuario + 2FA)
│
├── Vista global: todos los clientes (semáforo, alertas abiertas, nº de equipos)
│
├── Cliente: COVB
│     ├── Sede: Oficina central
│     │     ├── SRV-01 (servidor)     🟢
│     │     ├── NAS Synology          🟡 disco al 85 %
│     │     └── PC-RECEPCION          🟢
│     └── Remotos / sin sede
│           └── Portátil Marta        ⚪ último contacto hace 2 días
│
└── Cliente: Hackney Shop …
```

**Qué muestra cada nivel**

1. **Global:** semáforo por cliente, alertas recientes de todos, equipos que no reportan.
2. **Cliente:** sus sedes y dispositivos, resumen de salud (discos, backups, parches).
3. **Dispositivo:** gráficas de CPU, RAM y disco, inventario de hardware y software, historial de alertas y eventos del agente.

**Usuarios y roles**

- **Administrador:** todo, incluida la configuración.
- **Técnico:** en la V1, solo lectura de todos los clientes de su organización (decidido el 24/11/2026, ver "Decisiones del paso 5b"). Más adelante: restringir a los clientes asignados.
- **Usuario de cliente** (futuro): solo ve su empresa, útil para informes y como argumento comercial.

**Entidades principales**

| Entidad | Contenido clave |
| --- | --- |
| Organización | Empresa de servicios cliente de la plataforma (inquilino). Multiempresa desde el día 1; Global-Link es la primera. Datos aislados por organización. |
| Cliente | Nombre, token de alta, contactos, configuración de alertas |
| Sede | Nombre, dirección, IP públicas de la oficina, equipo que hace de colector SNMP |
| Dispositivo | Tipo (servidor, PC, portátil, NAS, SAI), huella de hardware, estado (activo, desinstalado), credencial del agente, intervalos, servicios críticos |
| Métrica | Serie temporal por dispositivo (CPU, RAM, discos…) |
| Inventario | Última foto de hardware y software + hash para detectar cambios |
| Regla de alerta | Por tipo de dispositivo, con posibilidad de ajuste por cliente o equipo |
| Alerta | Gravedad, estado (abierta, reconocida, resuelta), fechas |
| Evento del agente | Instalación, actualización, parada, desinstalación (auditoría) |
| Usuario | Rol, 2FA, clientes asignados |
| Día facturable | Organización, equipo y día en que reportó (base de la facturación por uso) |

**Privacidad entre organizaciones (decidido 13/11/2026)**

- Cada organización (empresa de servicios) es privada. No existe un superusuario que vea todo en el panel.
- Un usuario puede pertenecer a varias organizaciones (p. ej. Pepe en Global-Link y Tecinfo) y elige con cuál trabaja.
- Pepe no ve en el panel clientes ni equipos de organizaciones de las que no es miembro (p. ej. la de Jose).
- **Consola de plataforma** (solo Pepe): lista de organizaciones, días-equipo facturables por organización y mes, y estado del servicio. Sin datos de clientes ni equipos. El campo `is_platform_admin` se quitó en el paso 5a por no usarse; se volverá a añadir al hacer esta consola.
- Pepe mantiene acceso técnico al código y la base de datos para incidencias y seguridad. Recogerlo en las condiciones del servicio (encargado del tratamiento, RGPD). Futuro: botón "dar acceso de soporte" temporal y auditado.
- **Roles RGPD en el modelo SaaS:** la empresa cliente final (dueña del equipo) es la responsable del tratamiento; la empresa de informática es la encargada; Guaitiq (Pepe) es subencargado.
- **V1:** Pepe crea las organizaciones a mano y cobra fuera de la plataforma. **Futuro:** registro libre con verificación de correo, tarjeta y cobro integrado.

**Preparado desde la V1 para la sonda de red:** cada dispositivo guarda su **origen** (`agent` o `probe`). Se reserva la entidad **Hallazgo** (gravedad, estado nuevo / falso positivo / aceptado / resuelto, primera y última vez visto), aunque no se use hasta la V3.

**Retención de datos**

| Qué | Cuánto tiempo | Para qué |
| --- | --- | --- |
| Estado actual de cada equipo | Siempre (se sobrescribe) | Panel y semáforo |
| Detalle de 5 minutos | 90 días | Alertas sostenidas, diagnóstico y análisis |
| Resumen por hora | 12 meses | Tendencias y comparación |
| Resumen diario (mínimo, media, máximo, espacio en disco) | 5 años | Días hasta llenarse, tendencias, informes, inteligencia |
| Historial de discos (contadores de fiabilidad), inventario, cambios de Windows e intervenciones | Mientras dure el servicio | Vida de cada componente e inteligencia futura |
| Alertas e incidencias | Indefinido | Historial de equipo y cliente |
| Eventos del agente y auditoría | Indefinido | Desinstalaciones, cambios, accesos |

Retención ampliada por decisión de Pepe el 9/12/2026 (plan maestro), pendiente de validación legal y de costes. El envío de métricas cada 5 minutos (con muestras cada 30 s) se mantiene: es configurable desde el servidor. **Antes de vender:** sustituir "indefinido" por un plazo concreto (p. ej. mientras dure el servicio más un periodo fijo), por coherencia con el texto de privacidad y el RGPD.

## Agente: servicio, instalación y ciclo de vida

El agente es un servicio de Windows escrito en Go que arranca con el equipo y se instala y desinstala con un MSI normal.

**Servicio de Windows**

- Nombre `GuaitiqAgent` ("Guaitiq Agent"); ejecutable `guaitiq-agent.exe`; datos en `C:\ProgramData\Guaitiq` (ACL solo SYSTEM y Administradores).
- Inicio **Automático (retrasado)**: arranca 1-2 minutos después del sistema, aunque nadie inicie sesión.
- **Recuperación automática**: si falla, Windows lo reinicia al cabo de 1 minuto.
- Corre como **SYSTEM** (necesario para SMART, visor de eventos y servicios). **No abre ningún puerto**: solo conexiones salientes.

**Instalador MSI** (WiX v5; plan en `docs/plan-paso7.md`; ampliado el 27/11/2026)

Un único MSI para todos los clientes, que se instala de dos formas:

1. **Con doble clic** (MSI descargado desde el panel), con pantallas:
   - **Bienvenida** con el logo de Guaitiq.
   - **Condiciones de uso y privacidad:** texto con desplazamiento, casilla "Acepto" obligatoria para continuar y enlace a la política completa (ver "Texto de condiciones del instalador").
   - **Token de alta:** casilla para pegar el token (funciona como un número de licencia) y dirección del servidor (rellena con el valor por defecto de la compilación y editable). Botón **"Comprobar"**: consulta al servidor y muestra "Token válido: cliente X · sede Y" (o "Pendientes de asignar" si es el token general). Si el token no existe, está revocado o el servidor no responde, lo dice claramente y no deja continuar.
   - **Instalar** con barra de progreso y **Finalizar**.
2. **Por comando** (Intune, script o a mano), sin pantallas: `msiexec /i guaitiq-agent.msi TOKEN=… SERVER=… /qn`. Si el servidor rechaza el token, la instalación falla con un mensaje claro en el registro de instalación (no se deja un agente que no puede darse de alta). Si el servidor no responde (p. ej. instalación por Intune sin red todavía), la instalación sigue y el agente reintenta el alta cuando haya conexión, dejando un aviso en el registro.

- En la instalación por comando no hay pantalla de condiciones: las acepta la empresa de informática al darse de alta en Guaitiq, en sus condiciones del servicio.
- El instalador guarda la **versión del texto de condiciones aceptado** y el agente la envía en el evento `installed` (campo `terms_version`), para que quede en la auditoría.
- **Configuración → Aplicaciones:** nombre "Guaitiq Agent", editor "Guaitiq", icono `guaitiq-icono-app.png` y enlace de soporte.
- Desinstalación desde Configuración → Aplicaciones o con `msiexec /x`. Windows ya exige permisos de administrador.

**Alta del equipo y asignación a cliente**

El agente sabe a qué cliente pertenece por el **token de alta** con el que se instala. Después, quien lo sabe es el servidor: el agente nunca dice "soy del cliente X", solo presenta su credencial.

En pocas palabras: el **token de alta es la "llave de entrada"** (como un número de licencia) que se pone en el instalador o en el comando de instalación. **Es de un cliente o de una sede, no de un equipo:** con el mismo token se instalan todos los equipos de ese cliente o sede (confirmado por Pepe el 27/11/2026). Cuando el agente arranca por primera vez, lo presenta al servidor; el servidor sabe así de qué cliente (y, si el token es de una sede, de qué sede) es ese equipo, lo da de alta y le entrega su propia credencial. A partir de ahí el token ya no se usa para ese equipo. Por eso se puede revocar o regenerar un token sin afectar a los equipos ya instalados: solo impide dar de alta equipos nuevos con él.

1. **Primero se crea el cliente en el panel** (nombre y sedes). Al crearlo se genera su token de alta; opcionalmente, un token por sede. El token solo sirve para dar de alta equipos.
2. **El token viaja con el instalador**: el panel ofrece "Descargar instalador (MSI)" (un MSI único para todos), "Copiar token" (para pegarlo en el instalador de doble clic) y "Copiar comando de instalación", que ya incluye el `TOKEN` y la dirección del servidor (`SERVER`). Está en la pestaña Tokens de alta, en "+ Añadir equipo" de la vista del cliente y en `/pendientes` para el token general. Intune: el mismo MSI con el comando.
3. **Registro en el primer arranque:** el agente envía token + huella de hardware (UUID de placa + número de serie) + nombre del equipo.
4. El servidor valida el token, identifica cliente y sede, y crea el dispositivo. Si la huella ya existía (reinstalación), recupera su ficha e historial.
5. El servidor devuelve una **credencial propia del equipo** (ID + clave secreta). El agente la guarda cifrada con DPAPI y ya no vuelve a usar el token.
6. Cada envío posterior va autenticado con esa credencial. Un agente manipulado no puede hacerse pasar por otro cliente.

**Sede y ubicación**

- Con token de sede, el equipo queda en esa sede.
- Con token de cliente, el servidor lo asigna por IP pública (IP de la oficina → esa sede; si no, "Remotos / sin sede"). Implementado en `/v1/enroll` el 24/11/2026.
- La ficha muestra por separado la **sede asignada** y la **ubicación actual** (oficina o remoto).

**Bandeja de entrada (plan B)**

- Existe un token general de la organización no ligado a ningún cliente (en `/pendientes`).
- Los equipos instalados con él aparecen en **"Pendientes de asignar"**, envían métricas pero **no generan alertas** ni cuentan como días facturables.
- Un administrador los asigna a cliente y sede desde el panel (el cliente se puede crear en ese momento).

**Control**

- Mover un equipo de sede o cliente desde el panel, conservando su historial.
- Regenerar o revocar el token de un cliente si se filtra. Los equipos ya registrados no se ven afectados.
- Revocar la credencial de un equipo (perdido o robado): el agente recibe 401; si se reinstala con un token válido en el mismo hardware, recibe una credencial nueva y conserva su historial.
- Opcional: aprobación manual de equipos nuevos antes de que entren en un cliente.

**Desinstalación con aviso**

1. Antes de borrar archivos, el MSI ejecuta el agente en modo `--notify-uninstall`.
2. El agente envía: fecha y hora, usuario conectado o que lanzó la desinstalación, versión y motivo (manual o por actualización). Reintenta durante 15-30 s si no hay red.
3. El servidor marca el equipo como **Desinstalado** (no lo borra, conserva el historial), genera una alerta, registra el evento en la auditoría y deja de lanzar alertas de "sin reportar".
4. Si no pudo avisar (sin conexión), el equipo salta igualmente por "sin reportar" según su tipo. Ninguna desinstalación pasa desapercibida.

**Eventos del ciclo de vida**

| Evento | ¿Alerta? |
| --- | --- |
| Instalación / alta | Informativo |
| Actualización del agente | Informativo |
| Apagado normal de Windows | No (evita falsas alarmas) |
| Servicio parado manualmente | Sí, aviso |
| Desinstalación | Sí, alerta |
| Reinstalación en el mismo equipo | Informativo, recupera el historial |

El agente distingue apagado de Windows y parada manual porque Windows le notifica qué está pasando.

**Opcional (futuro):** desinstalación protegida por clave por cliente, como ESET. Desactivada por defecto; pensada para clientes con ENS.

## Texto de condiciones del instalador (borrador v1, 27/11/2026; aprobado por Pepe para las pruebas el 30/11/2026)

Borrador para las pruebas. **Antes de vender hay que revisarlo con un abogado**, junto con las condiciones del SaaS y el acuerdo de encargado del tratamiento. Reglas: no decir que "no se recogen datos personales" (nombre del equipo, usuario e IP lo son); decir con claridad qué se recoge y qué no; si en el futuro el agente hace más cosas (acceso remoto, scripts, software instalado), hay que publicar una versión nueva del texto. Huecos pendientes: país de alojamiento y enlace a la política completa (dependen del alojamiento y del dominio).

> **Guaitiq Agent – Condiciones de uso y privacidad (versión 1)**
>
> Este programa instala Guaitiq Agent, un servicio de supervisión y mantenimiento del equipo gestionado por la empresa de servicios informáticos que lo instala (el proveedor), por encargo de la empresa propietaria del equipo.
>
> **Qué datos recoge:** características del equipo y del sistema operativo; uso de procesador, memoria y discos; estado de los discos, del antivirus, de las actualizaciones y de los servicios de Windows; nombre del equipo, usuario con la sesión iniciada y direcciones IP.
>
> **Qué no recoge nunca:** el contenido de archivos o documentos, correos electrónicos, historial de navegación, contraseñas, pulsaciones de teclado ni capturas de pantalla. El agente no permite controlar el equipo a distancia ni ejecutar programas en él.
>
> **Para qué se usan:** detectar y resolver problemas de funcionamiento y de seguridad del equipo antes de que afecten a su trabajo.
>
> **Quién los trata:** el proveedor, por encargo de la empresa propietaria del equipo, mediante la plataforma Guaitiq. Los datos viajan cifrados (HTTPS) y se guardan en servidores ubicados en [pendiente].
>
> **Conservación:** el detalle de uso, 7 días; los resúmenes diarios, 13 meses; el historial de incidencias y de eventos del agente, mientras se mantenga el servicio.
>
> **Desinstalación:** puede desinstalarse desde Configuración → Aplicaciones; la desinstalación se notifica al proveedor.
>
> Para cualquier duda o para ejercer sus derechos, contacte con su proveedor de servicios informáticos. Política completa: [enlace pendiente].

## Catálogo de métricas

Solo se mide lo que anticipa un problema o permite actuar antes de que el cliente llame; se priorizan tendencias y señales de deterioro. V1 = MVP, V2 = siguiente versión.

**1. Almacenamiento**

| Métrica | Por qué | Alerta sugerida | Fase |
| --- | --- | --- | --- |
| Espacio libre por volumen (% y GB) | Disco lleno tumba servidores, BBDD y backups | <15 % aviso, <5 % crítico (en discos grandes, en GB) | V1 |
| Días hasta llenarse (tendencia) | Permite planificar | <30 d aviso, <7 d crítico | V1 |
| Salud del disco (SMART / Get-PhysicalDisk) | Detecta fallos semanas antes | Distinto de Healthy = crítico | V1 |
| Sectores reasignados, errores de lectura, temperatura | Fallo físico temprano | Contadores al alza = aviso | V2 |
| Desgaste SSD (% vida usada) | Vida limitada de escrituras | >80 % aviso | V2 |
| Latencia de disco (ms/operación) | HDD degradado; explica "va lento" | >50 ms sostenido aviso | V2 |
| Errores de disco en eventos (IDs 7, 51, 153; NTFS 55) | Corrupción o controladora | Cualquiera = aviso | V2 |
| Estado de BitLocker | Cumplimiento ENS, portátiles | Portátil sin cifrar = aviso | V2 |

Con RAID por hardware, Windows no ve el SMART de cada disco: habrá que leer la herramienta del fabricante (HPE, Dell) en una fase posterior.

**2. Rendimiento**

| Métrica | Por qué | Alerta sugerida | Fase |
| --- | --- | --- | --- |
| CPU % (media y máximo) | Procesos descontrolados, equipo corto | >90 % sostenido 15 min | V1 |
| RAM % en uso | Lentitud, candidato a ampliar | >90 % sostenido 15 min | V1 |
| Memoria comprometida y paginación | Fugas de memoria en servidores | >90 % del límite | V2 |
| Top 5 procesos por consumo | Saber qué causa el problema | Contexto en ficha y alertas | V2 |

**3. Estabilidad**

| Métrica | Por qué | Alerta sugerida | Fase |
| --- | --- | --- | --- |
| Uptime / último arranque | Muy alto = sin parches; muy bajo y repetido = reinicios | Servidor >45 d aviso | V1 |
| Reinicio pendiente | Actualizaciones a medias | Pendiente >7 d aviso | V1 |
| Apagados inesperados (Kernel-Power 41, 6008) | Eléctrico, SAI, hardware | Cualquiera en servidor = aviso | V2 |
| Pantallazos azules (BugCheck 1001) | Drivers o hardware | 1 = aviso; >2 en 30 d = crítico | V2 |
| Cuelgues de aplicaciones (evento 1000) | Software problemático | Informativo y tendencia | V2 |

**4. Seguridad y actualizaciones**

| Métrica | Por qué | Alerta sugerida | Fase |
| --- | --- | --- | --- |
| Días desde la última actualización instalada | Equipo sin parchear | >45 d aviso | V1 |
| Versión y build del SO | SO sin soporte (Windows 10 desde oct. 2025; también versiones de Windows 11 según edición) | Sin soporte = aviso permanente | V1 |
| Antivirus del cliente (ESET, Defender u otro): instalado, activo, firmas al día | Que el antivirus funcione de verdad | Desactivado o firmas >3 d = crítico | V1 |
| Actualizaciones pendientes (nº, críticas) | Priorizar intervenciones | Críticas >15 d | V2 |
| Firewall de Windows activo | Cumplimiento básico | Desactivado = aviso | V2 |
| Inicios de sesión fallidos (4625) en servidores | Fuerza bruta | >50 en 1 h = crítico | V2 |
| Administradores locales | Cuentas no autorizadas (ENS) | Cambio = aviso | V2 |

**5. Hardware e inventario**

| Métrica | Por qué | Alerta sugerida | Fase |
| --- | --- | --- | --- |
| Fabricante, modelo, nº de serie, BIOS | Garantías, renovaciones | — | V1 |
| CPU, RAM total, discos, SO | Inventario sin desplazarse | — | V1 |
| Usuario conectado y último inicio de sesión | Quién usa cada equipo | — | V1 |
| Salud de batería (capacidad actual / diseño) | Anticipar cambio de batería | <60 % aviso | V2 |
| Software instalado (del registro) | Licencias, no autorizado, vulnerable | Cambios = registro | V2 |

**6. Servicios y roles (servidores)**

| Métrica | Por qué | Alerta sugerida | Fase |
| --- | --- | --- | --- |
| Servicios automáticos parados | SQL, backup, ERP… | Servicio crítico parado = crítico | V1 |
| Lista de servicios críticos configurable por equipo | Cada servidor tiene los suyos | — | V1 |
| Certificados del equipo que caducan | Webs internas, RDS, VPN | <30 d aviso | V2 |
| Salud del controlador de dominio (replicación, DNS) | Corazón de la oficina | Errores = crítico | V2 |
| Instantáneas (shadow copies) | Última línea antes del backup | Desactivadas o antiguas = aviso | V2 |

**7. Copias de seguridad**

| Métrica | Por qué | Alerta sugerida | Fase |
| --- | --- | --- | --- |
| Resultado del último backup (Windows Server Backup, Veeam) | El fallo silencioso es lo peor | Fallo = crítico | V2 |
| Antigüedad del último archivo en una carpeta | Funciona con cualquier software de backup | >26 h = crítico | V2 |

**8. Red**

| Métrica | Por qué | Alerta sugerida | Fase |
| --- | --- | --- | --- |
| IP local, puerta de enlace, DNS, IP pública | Oficina o casa; asignación de sede | — | V1 |
| Velocidad del enlace | 100 Mbps en vez de 1 Gbps = cable o roseta | Servidor <1 Gbps = aviso | V2 |
| Latencia a la puerta de enlace e internet | Red local o línea | Alta sostenida = aviso | V2 |
| Señal wifi (portátiles) | Quejas de lentitud en remoto | Informativo | V2 |

**9. NAS por SNMP (Synology, QNAP)** — todo V2

| Métrica | Alerta sugerida |
| --- | --- |
| Estado general del sistema | Distinto de Normal = crítico |
| Estado del RAID | Degradado = crítico |
| Estado y temperatura de cada disco | Fallo o >55 °C = aviso |
| Uso de volúmenes y tendencia | Como en los equipos |
| Ventiladores y fuentes | Fallo = aviso |
| Actualización de DSM / QTS disponible | Informativo |

**10. SAI (SNMP o NUT)** — todo V2

| Métrica | Alerta sugerida |
| --- | --- |
| Funcionando con batería | Crítico inmediato |
| Carga y autonomía restante | <10 min = crítico |
| Batería a sustituir | Aviso |

## Perfiles por tipo de dispositivo

Cada dispositivo tiene un tipo, y el tipo decide qué se mide y cuándo se considera que "no reporta". El tipo efectivo es el que fija el administrador en el panel o, si no lo ha fijado, el que deduce el agente (`effectiveDeviceType`).

| Ámbito | Servidor | PC sobremesa | Portátil | NAS | SAI |
| --- | --- | --- | --- | --- | --- |
| Disco, CPU, RAM | Sí | Sí | Sí | Sí | — |
| SMART y estabilidad | Sí | Sí | Sí | Sí | — |
| Actualizaciones y ESET | Sí | Sí | Sí | — | — |
| Servicios críticos | Sí | — | — | — | — |
| Backups | Sí | — | — | Sí | — |
| Batería | — | — | Sí | — | Sí |
| Alerta "sin reportar" | 10 min | 3 días | 15 días | 10 min | 10 min |

Un portátil apagado de noche o en vacaciones es normal; 15 días sin reportar indica equipo perdido, robado o abandonado. Los umbrales se pueden ajustar por cliente o por equipo.

## Bajo consumo del agente

El agente no debe notarse: es un requisito de diseño con límites medibles, que se verificarán en el piloto.

| Recurso | Límite objetivo |
| --- | --- |
| CPU | <1 % de media, sin picos apreciables |
| RAM | <40 MB |
| Disco | Solo caché local sin conexión, tope 10 MB |
| Red | <1 MB/día por equipo |

**Reglas de implementación**

1. **APIs nativas desde Go, sin lanzar PowerShell** en las comprobaciones frecuentes (cada `powershell.exe` cuesta \~100-200 ms de CPU y \~50 MB).
2. **Software instalado desde el registro, nunca con `Win32_Product`** (lentísimo y fuerza la revisión de todos los MSI).
3. **Visor de eventos:** solo eventos nuevos desde la última lectura, filtrados por ID.
4. **Actualizaciones de Windows:** leer el historial una vez al día, sin forzar búsquedas.
5. **Prioridad de CPU y disco "por debajo de lo normal".**
6. **Tareas pesadas** (inventario, SMART): no en los primeros 10-15 min tras arrancar, con CPU <30 %, con plazo máximo; aplazadas si el portátil va con batería.
7. **Desfase aleatorio** en los envíos para no saturar la línea ni el servidor.
8. **Autovigilancia:** el agente mide su consumo, espacia tareas si se pasa del límite y envía su consumo como métrica visible en el panel.
9. **Intervalos configurables desde el panel**, no fijados en el agente.

**Frecuencias**

| Qué | Frecuencia |
| --- | --- |
| CPU, RAM, disco, servicios | Muestras cada 30 s; envío de media y máximo cada 5 min |
| Eventos, ESET, reinicio pendiente | Cada hora |
| Inventario, SMART, actualizaciones, batería, software, certificados | Una vez al día |

**Tráfico estimado**

| Envío | Tamaño comprimido | Frecuencia | Al día |
| --- | --- | --- | --- |
| Métricas | \~1 KB | 5 min | \~300 KB |
| Estado | \~1 KB | 1 h | \~25 KB |
| Inventario | 50-100 KB | Solo si cambia (por hash) | Casi siempre 0 |
| **Total** |  |  | **<0,5 MB por equipo** |

Una oficina de 30 equipos genera unos 15 MB al día. Si Windows marca la conexión como de uso medido (4G, tethering), se reduce la frecuencia.

## Alertas, notificaciones y puntuación de salud

Las alertas deben ser pocas y fiables: condiciones sostenidas, gravedades claras y nada de ruido por picos puntuales.

**Funcionamiento**

- **Reglas por tipo de dispositivo**, ajustables por cliente o por equipo.
- **Gravedades:** informativo, aviso, crítico.
- **Estados:** abierta → reconocida → resuelta. Se resuelve sola cuando la condición desaparece.
- **Condiciones sostenidas** (p. ej. CPU >90 % durante 15 min) para evitar falsos positivos.
- **Sin duplicados:** una condición activa = una sola alerta abierta.
- Los equipos en "Pendientes de asignar" no generan alertas.

**Canales de notificación**

- Correo electrónico (V1).
- Webhook hacia n8n (V1), que permite Telegram, Teams o crear tickets.
- Telegram directo (V2).

**Puntuación de salud (0-100)**

- Cada equipo tiene una puntuación calculada con disco, SMART, actualizaciones, antivirus, estabilidad y alertas abiertas.
- Alimenta el semáforo del panel: verde, amarillo, rojo; gris si no reporta.
- La puntuación del cliente es la media de sus equipos (o la peor, a decidir).
- Se usa también en los informes mensuales al cliente.

## Seguridad

Un RMM comprometido da acceso a todos los clientes a la vez, así que la seguridad es requisito desde el primer día y encaja con el ENS.

- **Comunicación:** siempre HTTPS (TLS). El agente no abre puertos; solo conexiones salientes.
- **Identidad del agente:** token de alta solo para registrarse; después, credencial propia por equipo, guardada con DPAPI y **revocable** (equipo perdido o robado).
- **Aislamiento entre clientes:** el servidor deduce el cliente de la credencial; el agente nunca lo declara.
- **Tokens de alta:** regenerables y revocables; aprobación manual opcional de equipos nuevos. La comprobación de tokens del instalador (`/v1/enroll/check`) tiene límite de intentos por IP para que no se puedan ir probando tokens.
- **Panel:** login con 2FA obligatorio, roles y bloqueo tras intentos fallidos. **Accesible desde cualquier sitio** (decidido por Pepe el 9/12/2026: necesita entrar desde el portátil fuera de la oficina, y en el SaaS las empresas de informática entran desde donde estén); se descarta restringir el panel por IP como regla general. Protección añadida en el servidor: fail2ban y límites de peticiones en el proxy, cabeceras de seguridad y cookies seguras. Más adelante, opcional: restricción por IP que cada organización active para su propio panel, y una capa extra (VPN tipo Tailscale o Cloudflare Access) para la consola de plataforma.
- **Auditoría:** registro de accesos al panel, cambios de configuración y eventos de agentes (alta, parada, desinstalación).
- **Servidor:** expuesto a internet; mantenerlo actualizado, con copias de seguridad y monitorizado.
- **V1 sin ejecución remota:** el agente solo lee y envía. Ejecutar scripts o acceso remoto llegará más tarde y con controles adicionales (ver "Acceso remoto").

## Despliegue, firma de código y antivirus

Mientras la solución no se venda, el agente irá sin firmar y se resolverá con exclusiones en ESET.

**Despliegue del agente**

- **Intune** (clientes con M365 Business Premium): MSI publicado como aplicación, una por cliente con su token, desde la consola de administración.
- **Manual con doble clic:** MSI descargado desde el panel; el técnico pega el token en el instalador, que lo comprueba.
- **Por script o a mano:** MSI descargado desde el panel y comando copiado desde el panel.
- **Actualizaciones del agente:** automáticas desde el servidor (V2).

**Firma de código**

- Sin firma, los antivirus y SmartScreen pueden marcar el agente como desconocido.
- Firmar cuesta dinero (certificado o servicio de firma): **solo se hará si la solución se comercializa.**

**Antivirus ESET**

- Exclusiones del ejecutable y la carpeta del agente (`guaitiq-agent.exe`, `Program Files\Guaitiq`, `C:\ProgramData\Guaitiq`) desplegadas como política desde **ESET PROTECT**, de forma centralizada, sin ir equipo por equipo.

**Servidor**

- **Pruebas internas (decidido el 9/12/2026):** en el VPS de Hetzner de Pepe (`Ubuntu-agents1`, Ubuntu 24.04, 2 vCPU, 3,7 GB de RAM, unos 19 GB libres), compartido con n8n, whosnext.es y m365.whosnext.es, detrás del nginx que ya existe, con el subdominio provisional `guaitiq.whosnext.es` y certificado de Let's Encrypt. Solo equipos propios (sobremesa, portátil) hasta tener revisadas las condiciones y el acuerdo de encargado del tratamiento. Al pasar al dominio definitivo habrá que reinstalar esos agentes (o añadir antes una función para cambiar la dirección del servidor desde el panel).
- **Antes del piloto con clientes:** VPS solo para Guaitiq (recomendación: no compartir el RMM con otras aplicaciones).
- **Pensando en una futura edición autoalojada** (panel en un servidor del cliente; análisis en `claude/GUAITIQ_IDEAS.md`, 9/12/2026): mantener todo configurable (dominio, URL, correo), ningún servicio externo obligatorio, migraciones siempre registradas en el journal de Drizzle y repetibles, y prever que el agente acepte certificados de una CA propia y que su dirección de servidor se pueda cambiar desde el panel.
- Revisión de seguridad del VPS compartido (9/12/2026): el cortafuegos (ufw) dejaba abiertos a internet PostgreSQL (5432), n8n (5678) y el 8000; se cerraron y quedan 22, 80, 443 y 25. Postfix solo envía (relay de Brevo); cerrar la entrada del 25 queda pendiente. Web de pruebas `web.taptapfood.com` desactivada en nginx.
- Alojamiento definitivo pendiente de decidir: VPS (Hetzner, OVH…) o servidor propio de Global-Link.
- Despliegue previsto con contenedores (Docker) para simplificar instalación y copias.

## Alcance V1 y V2

La V1 cubre la mayoría de incidencias evitables con un agente que solo lee y envía; la V2 amplía cobertura y funciones.

**V1 (MVP)**

- **Agente:** espacio y días hasta llenarse, SMART básico, CPU, RAM, uptime, reinicio pendiente, última actualización, versión del SO, estado del antivirus (el que tenga cada cliente: Centro de Seguridad de Windows en PCs, detectores por producto en servidores), servicios críticos, inventario básico (hardware, usuario), red básica (IPs). Servicio Windows, MSI con token (doble clic con pantallas y comprobación del token, o por comando), caché sin conexión, eventos de ciclo de vida (incluida la desinstalación).
- **Servidor y panel:** registro por token, bandeja "Pendientes de asignar", login con 2FA, vistas global → cliente → dispositivo con gráficas, alertas por umbral y "sin reportar" por tipo, avisos por correo y webhook (n8n), auditoría, registro de días facturables.

**V2**

- SNMP para NAS y SAI (agente en modo colector en un servidor de la oficina).
- Métricas V2 del catálogo: eventos (BSOD, apagados, disco), latencia de disco, desgaste SSD, BitLocker, firewall, inicios fallidos, certificados, backups, batería, software instalado, red avanzada.
- Actualización automática del agente.
- Acceso para usuarios de cliente e informes mensuales automáticos.
- Telegram directo, protección de desinstalación por clave.
- Instalador con la marca de cada empresa de informática (si se ve necesario).

**Más adelante:** acceso remoto (ver la sección siguiente), ejecución de scripts, agente Linux, RAID por hardware (HPE, Dell).

## Acceso remoto (función futura, anotada el 24/11/2026)

Pepe pregunta por una función tipo AnyDesk o Supremo para conectarse al equipo de un cliente desde el panel. **No entra en la V1**, que solo lee y envía; se valora después. Opciones analizadas, de menos a más trabajo:

| Opción | Cómo funciona | Ventajas | Inconvenientes |
| --- | --- | --- | --- |
| 1. Integrar la herramienta actual | El agente lee el ID de AnyDesk o Supremo del equipo y lo envía; en la ficha, botón "Conectar" que abre la aplicación con ese ID | Días de trabajo; útil desde el primer día | Se siguen pagando sus licencias; la conexión no queda registrada en Guaitiq |
| 2. Motor de código abierto alojado por nosotros | Por ejemplo RustDesk con servidor propio en el VPS; Guaitiq lo despliega y lanza la conexión desde el panel, registrando quién y cuándo | Sin licencias; el tráfico pasa por un servidor propio | Pieza ajena (excepción a "100 % propio"); revisar su licencia (AGPL) antes de venderlo dentro de Guaitiq |
| 3. Desarrollo propio | Captura de pantalla, vídeo, ratón y teclado, UAC, conexión a través de NAT | Control total | Meses de trabajo y riesgos de seguridad serios |

**Recomendación:** terminar la V1; después, empezar por la opción 1 y valorar la 2 si se quieren quitar las licencias.

**Requisitos de seguridad para cualquier opción:** el acceso remoto convierte el RMM en el objetivo más atractivo para un atacante (si entran en Guaitiq, entran en todos los clientes a la vez). Por tanto: aviso o consentimiento del usuario del equipo; solo administradores con 2FA; registro de cada sesión en la auditoría; opción de desactivarlo por cliente (sobre todo en clientes con ENS). Exige además una versión nueva del texto de condiciones del instalador, que hoy dice que el agente no permite controlar el equipo.

## Diagnóstico bajo demanda y funciones diferenciadoras (ideas anotadas el 7/12/2026)

Propuesta de Pepe: ante una alerta de CPU o RAM, poder lanzar un análisis para descubrir qué falla, proponer el cambio y, si se puede, ejecutarlo. **No entra en la V1**; orden propuesto después de terminar el instalador y las alertas.

**Criterio:** una CPU o RAM alta casi nunca es una pieza averiada (suele ser un proceso, falta de memoria o sobrecalentamiento). Un módulo de RAM defectuoso da pantallazos azules y cuelgues, no "RAM alta". Por eso se plantea como **análisis de causa**, no solo de hardware.

**1. "Analizar equipo" (V2, solo lectura).** Botón en la ficha y, opcionalmente, automático al saltar una alerta sostenida de CPU o RAM (la alerta llega con el diagnóstico adjunto). Sin abrir puertos: el servidor lo pide en la respuesta de `/v1/reports` (como `request_inventory`) y el agente envía un informe. Contenido: procesos que más consumen (ahora y última hora), errores de hardware de Windows (WHEA), temperatura y bajada de velocidad del procesador, resultados del diagnóstico de memoria si existen, pantallazos azules y cuelgues con su código, índice de fiabilidad de Windows, SMART y latencia de discos, uso de paginación frente a RAM total, programas de inicio. Resultado: veredicto y recomendación ("ampliar a 16 GB", "limpieza y pasta térmica", "cambiar módulo de RAM"), redactado con IA para el técnico y para el cliente.

**2. Diagnóstico de memoria programado (después del punto 1).** El agente programa el Diagnóstico de memoria de Windows para el siguiente arranque (`bcdedit /bootsequence {memdiag}`, sin ventanas), opcionalmente reinicia a una hora pactada con aviso y cuenta atrás al usuario, y tras el arranque lee el resultado del visor de eventos y lo envía (alerta si hay errores). El test corre antes de Windows, que es la forma fiable. El estándar tarda unos 15-30 min (el ampliado, horas): fuera del horario laboral; no en portátiles con batería; comprobar en pruebas que con BitLocker no pida la clave de recuperación. **Es la primera acción que cambia algo en el equipo:** acción cerrada y predefinida (nunca scripts libres), solo administradores con 2FA, aviso al usuario, auditoría y opción de desactivarla por cliente. Servirá de plantilla para las siguientes acciones.

**3. Pruebas a fondo programadas** (estrés de CPU, test de memoria ampliado): solo programadas con el cliente, nunca automáticas.

**4. Cambios:** los de hardware no se ejecutan a distancia; lo automatizable es la propuesta o presupuesto y el ticket (n8n). Las correcciones de software (cerrar proceso, reiniciar servicio, limpiar temporales, quitar del inicio) son ejecución remota: más adelante, con un catálogo cerrado de acciones y los controles de seguridad de "Acceso remoto".

**Catálogo completo de posibilidades:** `claude/GUAITIQ_IDEAS.md` del proyecto (7/12/2026, sin priorizar). **Decidido por Pepe:** el informe de seguridad basado en el ENS es para **todos** los clientes, tengan ENS o no (nota de seguridad comprensible para quien no lo tiene; relacionado con las medidas del ENS para quien sí). **Otras ideas para diferenciarse (pendiente de que Pepe priorice):** informe mensual al cliente en castellano o catalán con "problemas evitados" (justifica la cuota de mantenimiento); plan de renovación por cliente (batería, desgaste SSD, disco que se llena, equipos sin soporte o fuera de garantía, con consulta de garantía por número de serie) convertido en presupuesto; explicación de alertas con IA en castellano o catalán; tiempo de arranque de Windows como medida de "va lento"; botón "Pedir ayuda" para el usuario que abre un ticket con el diagnóstico ya adjunto; integración con Microsoft 365 / Entra ID (relación equipo–usuario–licencia); precio por día de uso.

## Evolución: Guaitiq Probe (sonda de red)

Guaitiq incorporará más adelante una sonda de red, inspirada en la propuesta "Sonda de seguretat permanent", dentro del mismo producto: mismo servidor, portal, alertas, semáforo e informe. **Decisión (13/11/2026): primero se hace la V1 del agente**; la sonda viene después.

- **Guaitiq Agent:** salud de cada equipo Windows, esté donde esté.
- **Guaitiq Probe:** mini PC en cada oficina del cliente. Descubre aparatos, lee NAS y SAI por SNMP (sustituye al "agente en modo colector"), revisa TLS, vulnerabilidades, tráfico y wifi.
- **Desarrollo propio** del servicio de la sonda (Go), la gestión de hallazgos y los paneles. **Se reutilizan como motores** nmap, Nuclei, Greenbone, Suricata y Kismet, sin DefectDojo ni Grafana.
- **Cruces de datos:** PC en la red sin agente Guaitiq, aparato desconocido, NAS con firmware vulnerable.
- **Comercial:** Guaitiq Endpoint (por equipo, cobrado por día) y Guaitiq Network (por sonda).

| Fase | Contenido |
| --- | --- |
| V1 | Agente (este documento). Modelo de datos ya preparado para la sonda |
| V2 | Sonda básica: descubrimiento de aparatos, SNMP de NAS y SAI, certificados TLS, escaneo externo de IP públicas, "equipo sin agente" |
| V3 | Vulnerabilidades (Nuclei, quizá Greenbone) y gestión de hallazgos con filtrado de falsos positivos |
| V4 | Detección de tráfico (Suricata) y wifi (Kismet) |

**Riesgos de la sonda a revisar antes de la V2:** licencia del feed gratuito de Greenbone para uso comercial; aparatos delicados que se cuelgan con escaneos (perfiles suaves, exclusiones, horarios pactados); seguridad del propio mini PC (disco cifrado con TPM, sin puertos de entrada); autorización de escaneo y acuerdo de encargado del tratamiento (RGPD) en el contrato; coste del hardware por cliente.

## Contrato de datos agente ↔ servidor (v1.3, 27/11/2026: comprobación de token y versión de condiciones; v1.2, 18/11/2026: eventos suspend y resume; v1.1, 16/11/2026: servicios parados como objetos con tipo de inicio y código de salida; el servidor decide si alerta)

El agente solo recoge y envía; **todas las alertas se evalúan en el servidor**, así que cambiar umbrales o reglas nunca obliga a actualizar el agente. La API tiene cuatro puntos de entrada.

| Endpoint | Para qué | Autenticación |
| --- | --- | --- |
| `POST /v1/enroll/check` | Comprobar un token de alta desde el instalador, sin dar de alta nada (v1.3) | Token de alta en el cuerpo; límite de intentos por IP |
| `POST /v1/enroll` | Alta del equipo (una sola vez) | Token de alta en el cuerpo |
| `POST /v1/reports` | Todos los envíos: métricas, estado, diario, inventario y eventos. Admite varios a la vez (vaciado de la caché sin conexión) | `Authorization: Bearer <device_secret>` + cabecera `X-Device-Id` |
| `GET /v1/config` | Configuración del agente (intervalos, servicios críticos…) | Igual que `/reports` |

**Convenciones**

- HTTPS, JSON en UTF-8 comprimido con gzip.
- Fechas en ISO 8601 UTC; tamaños en bytes; porcentajes de 0 a 100 con decimales.
- Cada envío lleva `schema_version` para poder evolucionar el formato sin romper agentes antiguos.
- La **IP pública no la envía el agente**: el servidor la toma de la propia conexión (sirve para asignar sede y ver si está en remoto).

### 0. Comprobación de token: `POST /v1/enroll/check` (v1.3, propuesta para el paso 7)

La usa el instalador (a través del agente) antes de instalar. No crea nada, no marca el token como usado ni registra el equipo.

```json
{ "schema_version": 1, "enrollment_token": "gq_enr_7Fq2…" }
```

Respuesta 200:

```json
{ "valid": true, "scope": "site", "client_name": "COVB", "site_name": "Oficina central" }
```

`scope`: `site` (token de sede), `client` (token de cliente; `site_name` es `null` y la sede se asigna por IP) u `organization` (token general; el equipo irá a "Pendientes de asignar"). Token inexistente, revocado o regenerado → 401 con un mensaje genérico (no se distingue el motivo). Demasiados intentos → 429 con `Retry-After`. El nombre de la organización no se devuelve.

### 1. Alta: `POST /v1/enroll`

```json
{
  "schema_version": 1,
  "enrollment_token": "gq_enr_7Fq2…",
  "agent_version": "0.1.0",
  "hardware_id": { "smbios_uuid": "4C4C4544-0042-…", "serial_number": "7XK2LM3" },
  "hostname": "PC-RECEPCION",
  "os": { "name": "Windows 11 Pro", "version": "10.0.26100", "build": "26100.2314", "arch": "amd64" },
  "device_type_hint": "laptop"
}
```

`device_type_hint` lo deduce el agente (tipo de chasis, batería, SO servidor); el administrador puede fijar otro tipo en el panel.

Respuesta:

```json
{
  "device_id": "dev_01JD8Q…",
  "device_secret": "vx_sec_…",
  "status": "active",
  "config": { "…": "igual que GET /v1/config" }
}
```

`status`: `active` (asignado a cliente), `pending_assignment` (bandeja de entrada) o `pending_approval`. En los dos últimos el agente envía datos igualmente.

### 2. Envíos: `POST /v1/reports`

Un sobre común y una lista de informes de distintos tipos:

```json
{
  "schema_version": 1,
  "agent_version": "0.1.0",
  "sent_at": "2026-11-13T12:05:00Z",
  "reports": [ { "type": "metrics", "…": "…" }, { "type": "status", "…": "…" } ]
}
```

| Tipo | Frecuencia | Contenido |
| --- | --- | --- |
| `metrics` | 5 min | CPU, RAM, volúmenes, servicios, uptime, consumo del propio agente |
| `status` | 1 h | Reinicio pendiente, antivirus, usuario conectado, red, hash del inventario |
| `daily` | 24 h | Salud de discos (SMART), actualizaciones de Windows |
| `inventory` | Solo si cambia | Hardware, SO, discos físicos |
| `event` | Al momento | Ciclo de vida del agente |

**`metrics`**

```json
{
  "type": "metrics",
  "period_start": "2026-11-13T12:00:00Z",
  "period_end": "2026-11-13T12:05:00Z",
  "samples": 10,
  "cpu": { "avg_pct": 12.4, "max_pct": 67.0 },
  "memory": { "total_bytes": 17179869184, "used_avg_pct": 58.2, "used_max_pct": 71.5 },
  "volumes": [
    { "mount": "C:", "label": "Sistema", "fs": "NTFS", "total_bytes": 511101108224, "free_bytes": 98213412864 }
  ],
  "services": {
    "critical": [ { "name": "MSSQLSERVER", "state": "running" } ],
    "auto_not_running": [ { "name": "gupdate", "display_name": "Google Update", "start": "delayed", "exit_code": 0 } ]
  },
  "uptime_seconds": 384213,
  "agent": { "cpu_avg_pct": 0.2, "mem_bytes": 21495808 }
}
```

**`status`**

```json
{
  "type": "status",
  "collected_at": "2026-11-13T12:00:00Z",
  "last_boot_at": "2026-11-09T07:12:31Z",
  "reboot_pending": true,
  "reboot_pending_reasons": [ "windows_update" ],
  "antivirus": [
    { "product": "ESET Endpoint Security", "enabled": true, "up_to_date": true }
  ],
  "logged_on_user": "EMPRESA\\marta",
  "network": {
    "adapters": [ { "name": "Wi-Fi", "ipv4": [ "192.168.1.34" ], "gateway": "192.168.1.1", "dns": [ "192.168.1.1" ], "link_speed_mbps": 866 } ]
  },
  "metered_connection": false,
  "on_battery": false,
  "inventory_hash": "sha256:9f2c…"
}
```

**`daily`**

```json
{
  "type": "daily",
  "collected_at": "2026-11-13T09:40:00Z",
  "physical_disks": [
    { "serial": "S6P7NG0R", "health": "Healthy", "predict_failure": false, "temperature_c": 38, "wear_pct": 4 }
  ],
  "windows_update": { "last_installed_at": "2026-11-12T03:10:00Z", "last_kb": "KB5046617" }
}
```

`temperature_c` y `wear_pct` son opcionales: se envían solo si el disco los expone.

**`inventory`** (solo cuando el servidor lo pide porque el hash ha cambiado)

```json
{
  "type": "inventory",
  "hash": "sha256:9f2c…",
  "system": { "manufacturer": "Dell Inc.", "model": "Latitude 5440", "serial_number": "7XK2LM3", "bios_version": "1.12.0", "chassis": "laptop" },
  "cpu": { "model": "Intel Core i5-1345U", "cores": 10, "threads": 12 },
  "memory_total_bytes": 17179869184,
  "os": { "name": "Windows 11 Pro", "version": "10.0.26100", "build": "26100.2314", "install_date": "2024-03-02" },
  "physical_disks": [ { "model": "Samsung PM9A1", "serial": "S6P7NG0R", "media": "SSD", "bus": "NVMe", "size_bytes": 512110190592 } ]
}
```

El software instalado se añadirá aquí en la V2.

**`event`**

```json
{
  "type": "event",
  "event": "uninstall",
  "occurred_at": "2026-11-13T12:30:11Z",
  "data": { "reason": "manual", "initiated_by": "EMPRESA\\admin", "logged_on_user": "EMPRESA\\marta" }
}
```

Valores de `event`: `installed`, `started`, `upgraded`, `service_stopped`, `shutdown`, `uninstall`. En `uninstall`, `reason` es `manual` o `upgrade` (esta última no genera alerta).

**v1.2 (18/11/2026):** se añaden los eventos `suspend` y `resume`. Con el inicio rápido de Windows, "apagar" no detiene los servicios y al encender no se vuelven a arrancar (comprobado: ni `shutdown` ni `started`). El agente gestiona los avisos de energía de Windows: al suspender envía `suspend` (máx. 3 s o caché); al reanudar envía `resume`, el estado de inmediato y espera 10 min antes de las tareas pesadas. El evento `uninstall` incluye también `logged_on_user`. Un equipo `uninstalled` recibe 410 en `/v1/reports` y `/v1/config`.

**v1.3 (27/11/2026):** el evento `installed` incluye en `data` el campo `terms_version` (versión del texto de condiciones aceptado en el instalador; `null` si se instaló por comando) y `install_mode` (`ui` o `silent`).

**Respuesta de `/v1/reports`**

```json
{ "accepted": 2, "config_version": 7, "request_inventory": false }
```

Si `config_version` es mayor que la que tiene, el agente pide `GET /v1/config`. Si `request_inventory` es `true`, envía el inventario completo. `config_version` es de cada equipo: cambiar los servicios críticos de un equipo solo hace que ese agente vuelva a pedir su configuración.

### 3. Configuración: `GET /v1/config`

```json
{
  "config_version": 7,
  "intervals": { "sample_s": 30, "metrics_s": 300, "status_s": 3600, "daily_s": 86400 },
  "jitter_s": 60,
  "metered_interval_multiplier": 3,
  "critical_services": [ "MSSQLSERVER", "VeeamBackupSvc" ],
  "self_limits": { "cpu_avg_pct": 1, "mem_mb": 40 },
  "offline_cache_max_mb": 10
}
```

`critical_services` lleva siempre el **nombre interno** del servicio de Windows (`MSSQLSERVER`), nunca el nombre visible.

### 4. Errores y comportamiento del agente

| Respuesta | Qué hace el agente |
| --- | --- |
| `2xx` | Borra de la caché lo enviado |
| `401` | Credencial revocada: deja de enviar, lo registra en el log local y reintenta cada 6 h por si se reactiva |
| `410` | Equipo eliminado en el panel: deja de enviar |
| `429` | Espera lo que indique `Retry-After` |
| `5xx` o sin red | Guarda en la caché (máx. 10 MB, descarta lo más antiguo) y reintenta con espera creciente |

## Diseño del panel (decidido el 18/11/2026; calco el 23/11/2026; colores Mix el 24/11/2026)

**Regla:** el panel **calca las maquetas** ([maqueta del panel](https://claude.ai/artifact/JT4fxD69EcVcajC9FTgT1M), copias en `docs/maquetas/` del repositorio; muestran el nombre antiguo, Vylax): estructura, medidas, espaciados, tamaños de letra, iconos, dibujos, componentes **y colores**. Si algo visual de este documento no coincide con la maqueta, manda la maqueta, salvo las excepciones decididas por Pepe que se anotan abajo.

**Colores (cambiado por Pepe el 24/11/2026; login el 26/11/2026):** todo el panel usa los colores de las maquetas **Mix**: fondo casi negro y acento azul #4C8DFF. Desde el cambio de nombre, también las pantallas de acceso (login y 2FA), con el logo blanco y el azul muy oscuro del icono en el lado decorativo; ya no usan el azul marino ni el lila antiguos. En la ficha del equipo (maqueta Equipo, en azul marino) se toman la disposición y los colores de estado de la maqueta, con fondos Mix y el lila cambiado por el azul (26/11/2026).

**Excepciones a la maqueta decididas por Pepe:**

- Icono "Pendientes de asignar" en el menú lateral (hace falta aunque la maqueta no lo tenga), con número en un badge ámbar redondo (mínimo 16 px, número centrado dentro, texto oscuro en negrita), arriba a la derecha del icono.
- Flecha "←" para volver a `/clientes`, en la misma línea que el nombre del cliente (24/11/2026). El subtítulo (sedes y equipos) va debajo, alineado con el nombre.
- Pestañas Sedes y Tokens de alta, `/equipos` y `/pendientes`: no tienen maqueta propia; siguen el estilo de la pestaña Equipos de MixCliente (tablas, botones y modales).
- "Regenerar" en lugar de "Rotar" para los tokens (26/11/2026).
- Logo de Guaitiq en la barra superior y en el login; el menú lateral no lleva logo (27/11/2026).

| Pantalla | Maqueta de referencia |
| --- | --- |
| Iniciar sesión | `Login.dc.html` (estructura), con colores Mix y logo de Guaitiq |
| Verificación en dos pasos | `Verificacion.dc.html` (estructura), con colores Mix |
| Configurar la verificación | `Configurar2FA.dc.html` (estructura), con colores Mix |
| Layout (menú y barra superior) y vista general | `MixGeneral.dc.html` |
| Vista de cliente con detalle lateral | `MixCliente.dc.html` |
| Ficha del equipo | `Equipo.dc.html` (disposición y colores de estado), con fondos Mix y azul en vez de lila |

| Elemento | Decisión |
| --- | --- |
| Colores del panel | Los de las maquetas Mix: fondos #111214 / #16171A / #1A1B1E, bordes #2B2D31, texto #E7E8EA, secundario #9EA3AB, acento azul #4C8DFF (claro #7AA8FF), ítem activo #1F2A44, estados verde #3DD68C, ámbar #F5B942, rojo #F06A6A. Fuente Inter (también en las IP). Los valores exactos, los de la maqueta |
| Menú lateral | Como MixGeneral: barra de 72 px solo con iconos (nombre al pasar el ratón): Vista general, Clientes, Equipos, Pendientes de asignar (con número), Alertas, Ajustes; selector de organización si hay más de una |
| Barra superior | Como las maquetas Mix: logo de Guaitiq, ruta (organización / sección / página), buscador global (cliente, equipo o IP; cada resultado lleva a la ficha del equipo o a la página del cliente) y usuario; sin campana |
| Favicon e iconos | Favicon del símbolo de Guaitiq (16, 32 y 48 px), `icon.png` 512 px y `apple-icon.png` 180 px |
| Ancho del contenido | Vista general y `/clientes`: contenedor de 1680 px como máximo, centrado, con 32 px de margen lateral; en la vista general, el panel lateral derecho mide 380 px y las tarjetas ocupan el resto; por debajo de 1280 px el panel lateral pasa debajo. Vista de cliente: a todo el ancho, pegada al menú, con el padding de la maqueta (24px 32px). Ficha del equipo: centrada con el ancho de la maqueta (\~1180 px) |
| Vista general | Resumen (equipos, en línea, sin reportar, pendientes), clientes como tarjetas con opción de lista, gráfica de equipos en línea, anillo de actualizaciones al día, discos con menos espacio |
| Vista de cliente | Como MixCliente: título bajo la barra con la flecha de volver, botón "+ Añadir equipo" (solo administrador), pestañas (Equipos, Sedes, Tokens de alta, Ajustes), filtros Todos / Con avisos / Servidores / PCs / Portátiles (selector de sede solo si hay más de una), tabla a todo el ancho y panel de detalle como columna propia que empieza a la altura del título |
| Panel lateral del equipo | Fabricante · tipo · SO bajo el nombre; estado; anillos de seguridad y rendimiento en dos columnas que no desbordan, con lo que falla debajo o "Sin incidencias"; filas IP (con velocidad), Usuario, CPU·RAM (con RAM total), Antivirus, Actualizaciones, Agente; volúmenes con etiqueta; últimos eventos; "Abrir ficha completa" y "Copiar IP" |
| Ficha del equipo | Como Equipo.dc.html: cabecera sin recuadro (enlace "← cliente · sede" encima; nombre con etiquetas al lado: estado, en línea/sin reportar · hace…, tipo en gris neutro; una línea "SO (build) · fabricante · CPU · RAM · Usuario · Agente"); tarjetas "Seguridad" y "Rendimiento y discos" con anillo "x/y correctas" y filas nombre–valor con color, incluida "Salud de discos (SMART)"; dos tarjetas de gráficas (CPU en azul y Memoria en verde), cada una con su desplegable 24 horas / 7 días, valor grande y "media · máx."; volúmenes a todo el ancho con barra, detalle, "se llena en X días" y leyenda de umbrales; discos físicos; sistema y red; historial del agente; servicios parados; consumo del agente; bloque "Acciones" al final (solo administrador) |
| Formato | Números en formato español (coma decimal: "11,9 GB"); "hace 1 día" en singular. Tamaños como Windows (GiB, mostrados como "GB") |

## Decisiones del paso 5a (acceso, estructura y vista general; terminado el 23/11/2026)

Detalle completo en `docs/plan-paso5a.md` del repositorio.

**Acceso y 2FA**

- Correo + contraseña (argon2id con `@node-rs/argon2`). Tras 5 intentos fallidos, bloqueo de 15 min. Mismo mensaje y tiempo si el correo no existe (se calcula un hash ficticio); el contador vuelve a 0 tras un login correcto. Correos siempre con espacios quitados y en minúsculas.
- **El bloqueo no revela qué cuentas existen:** con la cuenta bloqueada, una contraseña incorrecta recibe la misma respuesta que cualquier fallo (401, "Correo o contraseña incorrectos"); el aviso de bloqueo solo aparece si la contraseña es correcta.
- 2FA obligatorio. **Administradores: solo app de autenticación (TOTP).** Técnicos: app (recomendada) o código por correo; el método correo solo queda activo tras verificar el primer código.
- TOTP: secreto cifrado con AES-256-GCM (clave de 32 bytes en `VYLAX_ENCRYPTION_KEY`, error claro si falta), no se acepta dos veces el mismo código (`totp_last_step`), 8 códigos de recuperación de un solo uso guardados como hash. Emisor "Guaitiq" desde el 26/11/2026 (las cuentas añadidas antes siguen funcionando con el nombre antiguo hasta que se vuelvan a añadir). Probado con Microsoft Authenticator el 23/11/2026.
- Código por correo: 6 dígitos guardados como hash, caduca en 10 min, reenvío tras 60 s; en desarrollo sin SMTP se muestra en la consola del servidor. Envío con nodemailer (variables `SMTP_*`).
- Máximo 5 intentos de 2FA por sesión parcial; al superarlos hay que volver a iniciar sesión.
- El servidor rechaza reconfigurar el 2FA si ya está activo (409), el método correo para administradores (403) y los reenvíos de código antes de 60 s (429). Para cambiar de método, `user:reset-2fa`.

**Sesiones**

- En base de datos, sin iron-session: la cookie lleva un token aleatorio y la tabla su hash SHA-256. Cookie httpOnly, Secure en producción, SameSite=Strict.
- Tras la contraseña, sesión parcial de 10 min sin acceso al panel; se completa al verificar el 2FA. Caducidad por inactividad: 8 h.
- "Recordar este dispositivo 30 días" solo se salta el 2FA, ligado al usuario.
- Cambiar la contraseña o reiniciar el 2FA revoca todas las sesiones y dispositivos de confianza del usuario.
- Tras el login, el panel está en `/` (el grupo de rutas `(panel)` no forma parte de la URL).

**Organizaciones, roles y aislamiento**

- El rol (admin | technician) va por organización, en `user_organizations` (restringido a esos dos valores; al borrar un usuario se borran sus pertenencias).
- Organización activa guardada en la sesión: si el usuario tiene una sola, se asigna automáticamente al completar la sesión (también con dispositivo de confianza) y no se muestra el selector; si tiene varias, se elige en `/login/organizacion`. `org/select` exige sesión completa y valida la pertenencia en el servidor.
- Aislamiento: toda página y ruta pasa por la capa de acceso a datos (`lib/dal`), que exige sesión completa y organización activa (redirige en páginas, 401 en API); probado con tests (sesión parcial y organización ajena rechazadas). El proxy de Next.js (`proxy.ts`) solo comprueba que exista la cookie y excluye `/v1/*`, `/api/auth/*` y los estáticos.
- Auditoría de accesos en `audit_log`: login correcto y fallido, bloqueo, 2FA, cierre de sesión, cambio de organización, cambio de contraseña, reinicio de 2FA, alta de usuario (`user_created`) y alta en una organización (`membership_added`). Lo que se hace desde los scripts lleva `{"source": "cli"}`.

**Usuarios**

- Sin pantalla de gestión de usuarios en la V1: scripts `npm run user:create` (crea un usuario o, si ya existe, lo añade a otra organización sin tocar su contraseña), `user:set-password <correo>` (también desbloquea la cuenta) y `user:reset-2fa <correo>`, ejecutados desde la carpeta `web`. Cada script hace sus cambios en una sola transacción.
- Contraseñas de **12 caracteres como mínimo**, escritas por Pepe en la terminal, sin eco.
- El seed mantiene la organización Global-Link y ya no crea ningún usuario con contraseña por defecto.
- Usuario de desarrollo: alex@whosnext.es, admin en Global-Link, con 2FA por app configurado. Su contraseña inicial se mostró en el chat; Pepe decide mantenerla en desarrollo. **Cambiarla antes de desplegar en un servidor accesible desde internet.**

**Base de datos (partes 1 y 2, 23/11/2026)**

- Migraciones versionadas de Drizzle `0003_paso5a_auth` y `0004` (sin `db push`): campos de 2FA y bloqueo en `users`, `organization_memberships` renombrada a `user_organizations`, tablas `sessions`, `trusted_devices` y `audit_log`, `devices.last_seen_at`.
- Índices únicos en `token_hash` de `sessions` y `trusted_devices`; índice en `audit_log (org_id, created_at)`.
- `devices.last_seen_at` se actualiza en cada `/v1/reports` y se inicializó con `device_current_state.last_report_at`.
- Consultas con listas de identificadores: usar `inArray` de Drizzle (un `sql.join` sin separador rompió la vista general con más de un cliente; corregido y con test).

**Layout y buscador (parte 5)**

- Layout del panel en `app/(panel)/layout.tsx`, protegido con `getSession()`.
- Buscador `GET /api/search?q=…` (por `lib/dal`, organización activa): clientes por nombre; equipos por hostname, IP pública e IPv4 local. Mínimo 2 caracteres, 300 ms de espera, máximo 5 resultados por grupo, consulta parametrizada; probado con caracteres especiales y con otra organización. Cada resultado lleva a la ficha del equipo o a la página del cliente.

**Estados del equipo** (`lib/device-status.ts`; se evalúan en este orden)

| Estado | Condición |
| --- | --- |
| En línea | Ha reportado hace menos de 15 min (aunque su último evento fuera `suspend`) |
| Sin reportar | Superado el umbral de su tipo: servidor y NAS 10 min, sobremesa 3 días, portátil 15 días |
| Suspendido | Último evento `suspend` y dentro del umbral |
| Desconectado | Dentro del umbral, sin `suspend` (apagado normal) |

Los desinstalados no cuentan; los pendientes de asignar van aparte.

**Vista general (parte 6)**

- `lib/dashboard.ts` (`getOverviewData()`) con componentes de servidor que leen la base a través de `lib/dal`; sin rutas `/api/dashboard/*`.
- Semáforo provisional hasta el paso 6: rojo si algún servidor o NAS está sin reportar o algún volumen tiene <5 % libre; ámbar si otro equipo está sin reportar o algún volumen <15 %; gris sin equipos; verde el resto. Sin "alertas abiertas" hasta el paso 6.
- Anillo de actualizaciones: equipos con última actualización en los últimos 45 días; los equipos sin informe diario no cuentan.
- "En línea · 7 días": equipos distintos que enviaron algún informe cada día.
- Discos con menos espacio: los 5 volúmenes con menos espacio libre del último informe de métricas, en GiB mostrados como "GB".
- Datos de prueba: `npm run dev:seed-demo` (solo desarrollo; no lo ejecuta `db:reset`). Se puede repetir: borra y recrea los tres clientes de demostración (Clínica Serra, Despacho Martí, Transportes Vall; 16 equipos) y 2 equipos pendientes de asignar (PC-NUEVO-RECEPCION y SRV-NUEVO-SERVIDOR), con informes recientes de métricas, estado, inventario (con fabricante), diario y eventos, y problemas preparados a propósito (antivirus, discos críticos, actualizaciones atrasadas). No toca los clientes creados a mano.

## Decisiones del paso 5b (cliente, ficha y gestión; terminado el 26/11/2026)

Detalle completo en `docs/plan-paso5b.md` del repositorio (commit e6a779d), en 9 partes.

**Permisos (decidido por Pepe el 24/11/2026)**

- **Todas las acciones que modifican algo son solo del administrador**, con 403 en el servidor para técnicos: crear, editar y borrar clientes y sedes; crear, regenerar y revocar tokens; asignar pendientes; cambiar el tipo, mover, editar servicios críticos y revocar la credencial de un equipo.
- Los técnicos solo ven: clientes, equipos, fichas, sedes y la lista de tokens (sin el token completo). No ven los botones de acción, la pestaña Ajustes del cliente, el bloque "Acciones" de la ficha ni el token general de `/pendientes`.
- Todos los técnicos ven todos los clientes de su organización; la asignación de técnicos a clientes concretos queda para más adelante.

**Pantallas y rutas**

- `/clientes` (lista con `ClientGrid` y "+ Nuevo cliente"), `/clientes/[clientId]` (pestañas Equipos, Sedes, Tokens de alta y Ajustes), `/equipos` (todos los equipos de la organización con columna Cliente, filtros, selector de cliente, buscador por nombre o IP, paginados de 50 en 50; cada fila lleva a la ficha), `/equipos/[deviceId]` (ficha del equipo; otra organización o inexistente → 404) y `/pendientes`.
- Mutaciones por rutas `/api/clientes/…`, `/api/equipos/…` y `/api/pendientes/…`; cada parte implementa sus propias funciones en `lib/dal`.

**Clientes, sedes y tokens**

- Crear un cliente crea también su primera sede y un token de alta, en una sola transacción; el token completo se muestra una vez con "Copiar comando de instalación".
- Cada sede guarda las IP públicas de la oficina (separadas por comas o una por línea, validadas); `/v1/enroll` con token de cliente asigna la sede por IP o, si no coincide, "Remotos / sin sede". Esa opción aparece siempre al final de la lista de sedes.
- Pestaña Ajustes del cliente (solo administrador): renombrar (se actualiza en todo el panel) y eliminar con confirmación escribiendo el nombre. Borrar una sede con equipos: bloqueado (409). Borrar un cliente: bloqueado si tiene **cualquier** equipo, incluidos los desinstalados ("tiene N equipos"), para no perder historial.
- Tokens por cliente o por sede (sin sede = asignación por IP). La lista muestra etiqueta, prefijo, sede, estado y fechas de creación y último uso. El token completo se muestra **una sola vez** al crearlo, con "Copiar comando de instalación"; se guarda como hash. **"Regenerar"** (antes "Rotar") crea uno nuevo y anula el antiguo al momento, con la confirmación "Se creará un token nuevo y el actual dejará de funcionar para instalar equipos nuevos. Los equipos ya instalados no se ven afectados." Revocar no afecta a los equipos ya registrados; un token revocado o regenerado ya no da de alta (`/v1/enroll` → 401). Prefijo `gq_enr_` desde el cambio de nombre.
- "+ Añadir equipo" en la cabecera del cliente usa el token activo del cliente; si no hay ninguno, lleva a crear uno.
- `/pendientes`: lista de equipos en `pending_assignment` (nombre, fecha de alta, IP pública, sistema, último contacto) y, solo para el administrador, el token general de la organización (crear, regenerar, revocar, copiar comando). "Asignar" (solo administrador) a un cliente y sede existentes o creando un cliente nuevo en ese momento; el equipo pasa a `active` y el número del menú baja.

**Equipos**

- Tipo efectivo: el que fija el administrador (`device_type`) o, si no hay, el que deduce el agente (`device_type_hint`). Una sola función, `effectiveDeviceType()`, usada por estados, semáforo, vista general, buscador y filtros.
- Acciones de la ficha (solo administrador, en modales; la página se actualiza al guardar): cambiar tipo (servidor, sobremesa, portátil, NAS, SAI), mover a otro cliente o sede conservando el historial, servicios críticos con el nombre interno del servicio (sube el `config_version` de ese equipo) y revocar la credencial (con aviso de que el agente dejará de enviar datos hasta reinstalarse).
- Revocar la credencial marca `credential_revoked_at` y el agente recibe 401. Un nuevo alta con token válido desde el mismo hardware genera una credencial nueva, limpia la revocación, conserva el historial y registra `device_reenrolled`.

**Anillos de la ficha y del panel lateral** (`lib/device-checks.ts`)

- Seguridad: antivirus activo con firmas al día, última actualización en los últimos 45 días y SO con soporte.
- Rendimiento: CPU media <90 %, RAM media <90 %, cada volumen con más del 5 % libre (crítico) y del 15 % (aviso), y SMART correcto en todos los discos.
- Rojo si falla algo crítico, ámbar si solo avisos, verde si todo pasa. Sin datos para una comprobación: cuenta como no superada y se muestra como "sin datos". Se nombra lo que falla (campo `failLabel`: "Antivirus desactualizado", "SO sin soporte", "Disco C: crítico"…) o "Sin incidencias".
- SO con soporte: tabla de versiones con su fecha de fin de soporte en `lib/os-support.ts`, que tiene en cuenta la edición (Home/Pro frente a Enterprise/Education).

**Auditoría:** nuevos eventos `client_created`, `client_updated`, `client_deleted`, `site_created`, `site_updated`, `site_deleted`, `token_created`, `token_rotated` (regenerar), `token_revoked`, `device_type_changed`, `device_moved`, `device_services_updated`, `device_credential_revoked`, `device_assigned` y `device_reenrolled`.

**Base de datos:** migración `0005_paso5b_devices` (aplicada sin `db:reset`): `device_type`, `critical_services` y `credential_revoked_at` en `devices`.

**Tests:** las suites de integración cierran la conexión a la base de datos al terminar (`closeDb()` con timeout), para que el proceso no se quede colgado.

## Decisiones del paso 7 (instalador MSI; plan cerrado el 26/11/2026, ampliado el 27/11/2026)

Detalle completo en `docs/plan-paso7.md` del repositorio (commit 12bc367, actualizado con los nombres de Guaitiq; pendiente de actualizar con las decisiones del 27/11/2026).

**Herramienta (27/11/2026):**

- **WiX Toolset 5.0.2, con la versión fijada** (última de la v5; licencia MS-RL sin la OSMF, comprobado en nuget.org el 27/11/2026). Herramienta `wix` y extensiones (`WixToolset.Util.wixext`, `WixToolset.UI.wixext`) en la misma versión, instalada con `dotnet tool install --global wix --version 5.0.2` (requiere el SDK de .NET 8).
- Motivo: desde la **v6.0.0** WiX tiene la "Open Source Maintenance Fee" (OSMF): el código sigue siendo libre, pero usar los binarios publicados para algo que genera ingresos exige pagar una cuota (patrocinio en GitHub), y desde la v7 hay que aceptar un EULA. Guaitiq lo usará Global-Link con clientes que pagan, así que se considera que aplica. La v5 no tiene la cuota.
- Por qué v5 y no v4: misma forma de trabajar (`wix build`, mismo `.wxs`, mismas extensiones), pero un año más reciente (fin de parches de seguridad: v4 en feb. 2025, v5 en feb. 2026). Que WiX no reciba parches importa poco: solo se usa en el equipo de desarrollo para generar el MSI.
- Descartados: compilar WiX desde el código (mantenimiento sin beneficio) y msitools/wixl (sin acciones personalizadas, de las que depende el instalador).
- Antes de instalar, comprobar en nuget.org que la licencia de esa versión exacta es la Microsoft Reciprocal License sin el EULA de la OSMF. Dejar en `build.ps1` y en el README de `installer/` la nota "No subir a v6 o superior sin pagar la OSMF".
- **Al comercializar:** pasar a la versión actual de WiX y pagar la cuota, igual que la firma de código.

**Instalador (27/11/2026):**

- **Dos formas de instalar con el mismo MSI:** doble clic con pantallas (bienvenida con logo → condiciones de uso y privacidad con "Acepto" obligatorio → token con botón "Comprobar" → instalar → finalizar) o por comando silencioso para Intune y scripts. Detalle en "Instalador MSI" y en "Texto de condiciones del instalador".
- **Comprobación del token:** nuevo `POST /v1/enroll/check` en la API (contrato v1.3) y un subcomando del agente que lo llama (p. ej. `guaitiq-agent.exe check-token --token … --server …`), ejecutado por el instalador al pulsar "Comprobar" y antes de instalar en modo silencioso.
- **Token por cliente o por sede**, no por equipo (confirmado por Pepe).
- **Versión del texto de condiciones** guardada por el instalador y enviada en el evento `installed` (`terms_version`, `install_mode`).
- **Editor "Guaitiq"**, nombre "Guaitiq Agent", icono `guaitiq-icono-app.png` y enlace de soporte en Configuración → Aplicaciones.
- **Servicio gestionado por el propio MSI (30/11/2026):** `ServiceInstall` y `ServiceControl` nativos de WiX, con inicio automático retrasado y recuperación tras fallo configurados en el `.wxs`. Solo quedan como acciones personalizadas el alta con `TOKEN` y `--notify-uninstall`, ejecutadas como SYSTEM (la credencial cifrada con DPAPI tiene que poder leerla el servicio). El agente ya no instala su propio servicio. Motivo: con acciones personalizadas, una instalación fallida dejó el servicio registrado y sin ejecutable (error 1603 del 30/11/2026: el MSI arrancaba el servicio y el agente se cerraba al no tener `config.json`).
- **Agente sin alta todavía:** el servicio arranca igualmente y espera; cuando aparece `config.json`, la carga y empieza a trabajar en el mismo proceso, sin pararse (una parada limpia no la reinicia Windows).
- **Pantallas con la imagen de Guaitiq** (banner y fondo de la bienvenida a partir de los logos de `docs/marca/`), sin calcar ninguna maqueta: Claude Code propone y Pepe lo revisa instalando.

**Decisiones del 26/11/2026 que siguen vigentes:**

- **Dirección del servidor (`SERVER`):** el panel la añade sola al comando de instalación, con su propia URL, junto al `TOKEN`. Para el doble clic, el MSI lleva un valor por defecto opcional que se fija al compilar (`build.ps1`) y que el técnico puede cambiar en la pantalla del token; el `SERVER` del comando siempre tiene prioridad. Así el mismo MSI vale para desarrollo (`http://192.168.1.51:3000`) y para el servidor definitivo.
- **Distribución (opción A):** un MSI único para todos los clientes. En el panel, botón "Descargar instalador (MSI)" junto a "Copiar token" y "Copiar comando de instalación" (pestaña Tokens de alta, "+ Añadir equipo" y `/pendientes`).
- **Versión del agente:** 0.1.0 para las primeras pruebas; para probar actualizaciones habrá que subirla.
- **Pruebas previstas:** instalar en una máquina virtual o un segundo PC de la red (con doble clic y por comando), y en el sobremesa (antes, quitar el servicio antiguo VylaxAgent).

**Decidido por Pepe (9/12/2026): el token de alta no se muestra en pantalla, pero se puede copiar siempre con un clic** (para instalar muchos equipos seguidos sin regenerarlo). Se guarda también cifrado y recuperable (AES-256-GCM con `VYLAX_ENCRYPTION_KEY`, como el secreto TOTP), además del hash para validarlo. En el panel se ve solo el prefijo enmascarado (`gq_enr_XXXX••••••`) con los botones "Copiar token", "Copiar comando" (con `SERVER=` la URL del panel) y "Descargar instalador (MSI)". Solo administradores; el token completo se pide a una ruta API al pulsar copiar (nunca va en el HTML) y cada copia queda en la auditoría (`token_copied`). Los tokens antiguos, guardados solo como hash, hay que regenerarlos para poder copiarlos.

## Plan de trabajo

Se avanza un paso cada vez y cada paso se confirma antes del siguiente. Marcar cada uno al terminarlo.

- [x] **Paso 0 – Contrato de datos:** formato JSON de registro, métricas, estado, inventario y eventos del ciclo de vida. Cerrado (v1.1) el 16/11/2026.
- [x] **Paso 1 – Estructura del proyecto:** repositorio `vylax` (GitHub, privado) en `C:\Users\Enigma\proyectos\vylax`, con `agent/`, `web/`, `docs/`, `CLAUDE.md`. Hecho el 16/11/2026.
- [x] **Paso 2 – Agente mínimo:** prototipo que recoge metrics, status, daily e inventory y los vuelca en JSON (`--quick`, `--out`). Validado como administrador el 16/11/2026: 14 MB de RAM, 0,6 % de CPU. Problema conocido: el historial COM de Windows Update devuelve fechas no válidas; se usa Win32\_QuickFixEngineering como alternativa.
- [x] **Paso 3 – API:** Next.js 16 + Drizzle + PostgreSQL 17 local (base `vylax`, usuario `vylax`). `/v1/enroll`, `/v1/reports`, `/v1/config` según contrato v1.1. Tokens y credenciales guardados como hash; reenvíos idempotentes. `npm run db:reset` para desarrollo (no usarlo sin que Pepe lo pida). Validado con el JSON real del agente el 16/11/2026.
- [x] **Paso 4 – Agente completo:** 4a (comunicación) HECHA el 17/11/2026: subcomandos enroll/run/dump, alta con reinstalación, carpeta de datos con ACL por SID, calendario de envíos (--fast para pruebas), request\_inventory, caché sin conexión, comprobación de permisos de administrador. 4b (servicio) HECHA el 18/11/2026: servicio de Windows (inicio automático retrasado, recuperación), eventos service\_stopped / shutdown / uninstall / suspend / resume, 410 para equipos desinstalados, daily no repetido en reinicios, hash de inventario estable, tiempos máximos por colector y recogida pesada en segundo plano. Desde el 26/11/2026 el agente se llama Guaitiq Agent (servicio `GuaitiqAgent`). Pendiente solo comprobar el shutdown en un reinicio real (Reiniciar, no Apagar).
- [x] **Paso 5 – Panel** (terminado el 26/11/2026):
  - [x] **5a – Acceso, estructura y vista general** (plan en `docs/plan-paso5a.md`; terminado el 23/11/2026).
  - [x] **5b – Cliente, ficha y gestión** (plan en `docs/plan-paso5b.md`; terminado el 26/11/2026): `/clientes`, vista de cliente con panel lateral, sedes, tokens de alta, ajustes del cliente, ficha del equipo calcada de Equipo.dc.html, acciones de la ficha, `/equipos` y `/pendientes` con token general y asignación.
- [x] **Cambio de nombre a Guaitiq** (26-27/11/2026; commit 0cc11e8 y correcciones): textos, logos, favicon, login y 2FA con colores Mix, agente y servicio renombrados, prefijo de tokens `gq_enr_`.
- [ ] **Paso 7 – Instalador MSI (adelantado al 26/11/2026, antes del paso 6; ampliado el 27/11/2026):** WiX v5 fijada, instalación con doble clic (bienvenida, condiciones y privacidad, token comprobado con el servidor) y por comando (`TOKEN` y `SERVER`), `POST /v1/enroll/check` y subcomando del agente, versión de condiciones en el evento `installed`, aviso de desinstalación, exclusiones ESET, botones "Descargar instalador (MSI)", "Copiar token" y "Copiar comando de instalación" en el panel. Plan en `docs/plan-paso7.md` (reescrito el 27/11/2026), en 8 partes: 1) entorno y carpeta `installer/` (`build.ps1`, `guaitiq-agent.wxs` base, `smoke.wxs`; el MSI se copia a `web/public/agent/`); 2) `.wxs` silencioso completo con servicio, desinstalación con aviso y actualización; 3) `/v1/enroll/check` y subcomando `check-token`; 4) comprobación del token en la instalación silenciosa; 5) pantallas; 6) evento `installed` ampliado; 7) panel (descargar MSI, copiar token y comando); 8) pruebas completas en máquina virtual y sobremesa. **Parte 1 terminada el 27/11/2026:** en el sobremesa, SDK de .NET 8.0.428 (con winget; hubo que añadir la fuente nuget.org con `dotnet nuget add source https://api.nuget.org/v3/index.json -n nuget.org`) y WiX 5.0.2; `smoke.wxs` compila sin errores. .NET y WiX solo hacen falta en el equipo donde se compila, nunca en los equipos de los clientes. **Parte 2 terminada el 30/11/2026 (tarde)** (commits hasta 5bf6988): instalación con token (alta como SYSTEM con `WixQuietExec64`), desinstalación con aviso (el equipo pasa a "Desinstalado" y sale de `/pendientes`), reinstalación que recupera el mismo equipo por su huella, actualización encima sin token (una sola copia, el equipo sigue activo) y token oculto en los registros. Corregido por el camino: tres copias instaladas a la vez (cada compilación tenía un ProductCode nuevo con la misma versión → `AllowSameVersionUpgrades="yes"`); UpgradeCode y GUID de componente de ejemplo sustituidos por GUID reales (UpgradeCode `8260E882-13DB-46D3-8C97-C37F179DD380`, **no cambiar nunca**, documentado en `installer/README.md`); un aviso `uninstall` guardado en caché volvía a marcar el equipo como desinstalado tras reinstalar (el servidor ignora eventos duplicados y el alta limpia la caché del agente); `device_reenrolled` no se registraba tras una desinstalación. **Pendientes menores:** que el servidor ignore un `uninstall` con `occurred_at` anterior a la última alta; IP `::1` mostrada como IP pública al conectar por `localhost` (no mostrar direcciones locales o de loopback como IP pública); permitir `http://` en la red local solo en desarrollo; acentos en el registro del alta; comprobar en la primera prueba real con un equipo Windows 11 (paso 8 o piloto) que no se muestra como "Windows 10" (el registro de Windows sigue diciendo "Windows 10" en Windows 11; hay que mirar el build ≥ 22000). El sobremesa es Windows 10. **Parte 3 probada el 30/11/2026:** `/v1/enroll/check` (tests A-G; el E estaba mal planteado: un token válido de otra organización es válido, lo que importa es no revelar el nombre de la organización) y `check-token` sin permisos de administrador (salida 0 válido, 1 inválido o revocado, 2 sin conexión). El agente se compila sin consola: para ver su salida a mano, `| Out-String`. Pendiente: el límite de intentos no debe fiarse de `X-Forwarded-For` salvo detrás de un proxy propio configurado; en las pantallas (parte 5), mensajes claros en vez del error técnico. **Parte 4 terminada el 30/11/2026:** instalación silenciosa con token inválido → falla (1603) y no deja nada; con token válido → instala y aparece en `/pendientes` (IP pública "—" al conectar por localhost); con el servidor caído → instala, guarda un **alta pendiente** cifrada (`C:\ProgramData\Guaitiq\pending-enroll.bin`) y el servicio reintenta el alta con espera creciente (1 min, 2 min… hasta ~30 min) sin usar credenciales viejas; al volver el servidor se da de alta solo y borra el archivo (probado). Token rechazado en un reintento → se cancela. Hechas también: ignorar `uninstall` anterior a la última alta, no tratar IP locales o de loopback como IP pública, `X-Forwarded-For` solo con `TRUST_PROXY=1` (añadirlo en producción si hay proxy delante). Pendiente menor: los errores de red de Windows siguen saliendo con acentos mal en los logs. Para desinstalar en pruebas, siempre por identificador: `Get-ItemProperty HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\* | Where-Object DisplayName -like "Guaitiq*" | ForEach-Object { Start-Process msiexec -ArgumentList "/x $($_.PSChildName) /qn" -Wait }`. **Parte 5 terminada el 9/12/2026** (commit 5143832): recorrido con doble clic Bienvenida → Condiciones (LicenseAgreementDlg) → Token (`GqTokenDlg`: Token de alta arriba, Servidor debajo, botón Comprobar) → instalación → Finalizar. **Cambio de enfoque (9/12/2026):** la acción en C# (DTF) nunca llegó a ejecutar su código y se eliminó junto con los diálogos gemelos; ahora el propio agente, guardado en la tabla Binary del MSI, muestra el resultado en una ventana de Windows (MessageBoxW): "Comprobar" lanza `check-token --ui-info` (solo informativo, botón Aceptar) y "Instalar" lanza la confirmación Sí/No ("Token válido: … ¿Instalar Guaitiq Agent en este equipo?"); con No o un token inválido no se instala nada y la pantalla sigue abierta. Sin pantalla intermedia "Listo para instalar" (Instalar con escudo de elevación). La comprobación de la fase de ejecución (`CA_CheckToken`) queda solo para la instalación silenciosa. Probado por Pepe: Comprobar con token inventado y bueno, Instalar con No y con Sí, servicio en marcha. **Parte 6 terminada el 9/12/2026** (commits 334f74e a 1a7a33c): el evento `installed` lleva `install_mode` y `terms_version`, y la ficha lo muestra ("Instalación · con pantallas · condiciones v1 aceptadas" / "Instalación · modo silencioso"). Probado con pantallas y en silencioso. Corregido por el camino: `TERMS_VERSION` (propiedad segura) se fija en la fase de ejecución cuando `UILevel >= 5`, porque `LicenseAccepted` no pasa de la interfaz a la ejecución; la CA de alta pasa siempre los valores entre comillas (un flag sin valor hacía que el agente se cerrara sin dar de alta); el agente registra en el log cualquier error al leer parámetros; la ficha del equipo fallaba con datos reales (`services` con el formato del contrato, no una lista) y ahora `dev:seed-demo` usa el formato real; las filas de `/pendientes` llevan a la ficha; eventos traducidos ("Agente iniciado", "Desinstalación"); servicios críticos comparados sin distinguir mayúsculas. **Parte 7 terminada el 9/12/2026:** tokens guardados también cifrados (columna `token_encrypted`, migración 0007) y componente `TokenCopyPanel` con prefijo enmascarado, "Copiar token", "Copiar comando" (con `SERVER=`) y "Descargar instalador (MSI)" en `/pendientes`, "+ Añadir equipo" y Tokens de alta; ruta `POST /api/tokens/[tokenId]/reveal` solo para administradores, con `token_copied` en la auditoría (tests 5/5, incluido técnico → 403). Los tokens anteriores hay que regenerarlos una vez para poder copiarlos (el token general se regeneró el 9/12/2026). Corregido: migraciones 0006 y 0007 creadas a mano fuera del journal de Drizzle (registrarlas siempre en el journal; nada de scripts paralelos) y aviso de estilos en la consola. **Recorrido de uso:** entrar en el cliente → "+ Añadir equipo" → descargar el MSI (uno para todos los clientes; se puede guardar en un USB) → copiar el token del cliente → en cada equipo, doble clic, condiciones, pegar token, Instalar → Sí; o "Copiar comando" para script o Intune. **Siguiente: parte 8** (prueba completa en otro equipo o máquina virtual). **Historial de la parte 5 (30/11/2026, tarde):** Texto de condiciones v1 aprobado por Pepe para las pruebas. Decidido: nada de VBScript (Microsoft lo está retirando); el botón "Comprobar" será una acción personalizada en C# (DTF, .NET Framework 4.8 de Windows) que llama ella misma a `/v1/enroll/check` (en la fase de pantallas el agente aún no está instalado); IDs de diálogo propios (`GqWelcomeDlg`, `GqTermsDlg`, `GqTokenDlg`). Primera prueba de pantallas (5a) con problemas: bienvenida en inglés con el texto negro encima del logo, banner oscuro con títulos negros ilegibles, cuadro de condiciones vacío (RTF) y error 2804 al pasar a la pantalla del token. **Diseño decidido por Pepe:** fondo **blanco**; bienvenida con `guaitiq-logo-oscuro.png` arriba a la izquierda y título y texto debajo en oscuro, sin superponer; banner blanco con título y subtítulo a la izquierda y el símbolo a la derecha; todo en castellano ("Instalación de Guaitiq Agent"). **Avance del 1/12/2026:** **5a terminada**: bienvenida en blanco con el logo oscuro, condiciones con el diálogo estándar `LicenseAgreementDlg` de WixUI (RTF con acentos escapados en `installer/terms/condiciones-v1.rtf`, textos propios en `installer/es-ES.wxl`, Siguiente desactivado hasta aceptar, botón Imprimir de serie), todo en castellano. Lecciones: imágenes BMP de 24 bits (las de 32 bits dan error 2804); en las condiciones de Windows Installer, **siempre comillas dobles** (`LicenseAccepted = "1"`; con comillas simples, error 2804); no se pueden redefinir los diálogos de WixUI (WIX0091) y queda el doble NewDialog de `WixUI_InstallDir` en Siguiente (funciona; limpiarlo más adelante con una UI propia); no se puede reabrir el mismo diálogo (error 2856). **5b en curso:** pantalla del token con campos TOKEN y SERVER (altura 18), botón Comprobar con acción en C# (`installer/CustomActions`, net48, `WixToolset.Dtf.CustomAction` 5.0.2 y `Microsoft.NETFramework.ReferenceAssemblies`; VBScript eliminado) e Instalar activado solo con `CHECK_OK = "1"`; diálogos gemelos `GqTokenDlg` / `GqTokenDlgB` (definidos una vez en `installer/gq-token-dlg.wxi`) para que se redibuje. **Problema pendiente:** al pulsar Comprobar la pantalla "salta" pero no muestra el mensaje. **Para el 2/12/2026:** que Claude Code lea `C:\Temp\guaitiq-ui10.log` y diga si la acción C# llega a poner `CHECK_MSG` y `CHECK_OK` (puede fallar en silencio por `Return="ignore"`: excepción de HttpClient, TLS, referencia a System.Net.Http…). Si la acción funciona y aun así no se ve, alternativa más sencilla: tras Comprobar, abrir una ventana emergente pequeña (`SpawnDialog`) que muestre `[CHECK_MSG]` con un botón Aceptar; al crearse nueva, siempre muestra el valor actual. Pepe quiere que el instalador quede mucho mejor estéticamente. **Estado de la parte 2 a 30/11/2026 (mediodía):** compila (MSI de 2,6 MB con el agente dentro, `EmbedCab="yes"`; icono fijo en `installer/assets/guaitiq-agent.ico`); instalación y desinstalación sin token correctas; servicio nativo de WiX que arranca como SYSTEM aunque no haya alta. Corregido: el agente no reconocía a SYSTEM como administrador, salía como si fuera servicio al recibir subcomandos y la acción de alta se lanzaba sin argumentos (ahora con `WixQuietExec64`). Registro del alta en `C:\Windows\Temp\guaitiq-enroll.log` (sin el token). La llamada a `/v1/enroll` ya se hace; se paró porque el agente solo admite `http://` con `localhost` (correcto para producción). **Siguiente: repetir la instalación con `SERVER=http://localhost:3000`**, ver el equipo en `/pendientes`, desinstalar (debe quedar "Desinstalado") y reinstalar con el mismo token. **Para más adelante:** cómo permitir `http://` en la red local durante el desarrollo (pruebas en máquina virtual u otro PC); acentos mal codificados en el registro del alta; el comando que copia el panel aún no incluye `SERVER=` (parte 7); regenerar el token general tras las pruebas (se pegó en el chat). Para probar, usar `Start-Process msiexec -ArgumentList '…' -Wait` y desinstalar con el MSI viejo antes de compilar uno nuevo. **Parte 2 programada el 27/11/2026** (commits 4f0e97a y f8b90c3 para la parte 1 y el README; `.msi` de `web/public/agent/` en `.gitignore`). **Pendiente para el 28/11/2026: que Pepe pruebe la parte 2 en el sobremesa:** extensiones con `wix extension add -g WixToolset.Util.wixext/5.0.2` y `WixToolset.UI.wixext/5.0.2`; crear `C:\Temp`; quitar VylaxAgent; `.\installer\build.ps1`; instalar y desinstalar sin token; comprobar que el token no aparece en el registro de instalación; **instalar con el token general real de `/pendientes`, ver el equipo en `/pendientes` y desinstalar para comprobar que queda "Desinstalado" con su evento**; reinstalar con el mismo token para ver si vuelve a darse de alta. **Duda abierta para Claude Code:** al desinstalar se conserva `C:\ProgramData\Guaitiq` con la credencial; si al reinstalar el agente usa la credencial antigua y recibe 410, se quedaría parado sin volver a darse de alta (posible corrección: que una instalación con `TOKEN` fuerce un alta nueva, o borrar la credencial al desinstalar y conservar los logs).
- [ ] **Paso 6b – Captura de datos P0** (antes del piloto; ver "Visión final y fases" y la sección 19 del plan maestro). Empezar por la auditoría acotada del repositorio (AUD-01 del plan maestro) para esos puntos.
- [ ] **Paso 6 – Alertas:** motor de reglas por tipo, condiciones sostenidas (no alertar por una sola medida), "sin reportar", correo y webhook n8n, puntuación de salud (sustituye al semáforo provisional del 5a). Servicios parados con exit\_code 0 no alertan. **Modo mantenimiento** (decidido el 9/12/2026): desde el panel, solo administradores, silenciar las alertas de un equipo durante un tiempo elegido (reparación, cambio de disco, reinstalación), con fin automático y registro en la auditoría. Es la única "pausa": el usuario del equipo no puede pausar ni desinstalar el agente.
- [ ] **Registro de días facturables** (antes del piloto): tabla organización-equipo-día rellenada desde `/v1/reports`.
- [ ] **Paso 8 – Piloto:** un cliente con oficina, un portátil en remoto y (para V2) un NAS. Medir el consumo real del agente.

El código se desarrollará con Claude Code sobre el repositorio; el diseño y las revisiones, en el chat.

## Decisiones pendientes y próximo paso

Próximo paso: **desplegar para pruebas internas en el VPS de Hetzner** (`guaitiq.whosnext.es`, DNS en DonDominio, registro A creado por Pepe) y después la parte 8 del paso 7 con el portátil contra el VPS (ya no hace falta permitir `http://` en la red local). Pendiente de responder: desplegar con Claude Code conectado al VPS o a mano por SSH; en el plan, pasar el acceso SSH a clave sin contraseña y usuario no root. **Antes de nada, en el sobremesa: `git push`** (los commits de las partes 5 a 7 del 9/12/2026 no estaban subidos). Partes 1 a 7 terminadas y probadas (9/12/2026). Partes 1 a 4 terminadas y probadas en el sobremesa (30/11/2026).

- [x] Confirmar el stack: agente en Go; panel y API en Next.js (TypeScript) con PostgreSQL.
- [x] Nombre del producto: **Guaitiq** (decidido por Pepe el 26/11/2026; antes Vylax).
- [x] Herramienta del instalador: WiX v5 con versión fijada (27/11/2026).
- [x] Facturación: pago por uso, por día; día facturable = día en que el equipo reportó (27/11/2026).
- [ ] Token completo visible en cualquier momento para el administrador (guardado cifrado) o solo al crearlo (ver "Decisiones del paso 7").
- [ ] Buscar "Guaitiq" en TMview y comprobar dominios libres.
- [ ] Alojamiento del servidor: VPS (Hetzner, OVH…) o servidor propio. (También completa el texto de condiciones: dónde se guardan los datos.)
- [ ] Dominio del portal y de la API (independiente de Global-Link, al ser un producto propio). (También da el enlace a la política completa.)
- [ ] Puntuación del cliente: media de sus equipos o la del peor equipo.
- [ ] Cliente para el piloto (con oficina, portátil en remoto y NAS).
- [ ] Precio definitivo (orientativo: 0,60 € por equipo y mes, cobrado como 0,02 € por equipo y día) y forma de cobro (tarjeta, pasarela, facturas).
- [ ] Antes de vender: revisión legal del texto de condiciones del instalador, condiciones del SaaS y acuerdo de encargado del tratamiento; plazos concretos en lugar de "indefinido" en la retención.
- [ ] Asignar técnicos a clientes concretos (en la V1 todos ven todo, en solo lectura).
- [ ] Acceso remoto (después de la V1): empezar por la opción 1 (ID de AnyDesk/Supremo y botón "Conectar") y valorar la 2 (RustDesk con servidor propio). Ver "Acceso remoto".
- [ ] Resolver dudas de Pepe sobre el uso de tokens, sedes y el resto del flujo (se verá en la práctica con el instalador; resumen en "Alta del equipo y asignación a cliente").
- [ ] Probar con un usuario técnico de prueba: 2FA por correo (código en la consola de `npm run dev`) y que no ve botones de acción, Ajustes, "Acciones" ni el token general.
- [ ] Aclarar por qué el total de tests bajó de 161 a 157 al rehacer la ficha (client-devices 15→12, device-detail 9→7).
- [ ] Renombrar más adelante, si se quiere, los nombres internos (repositorio, base de datos `vylax`, `VYLAX_ENCRYPTION_KEY`).
- [ ] Antes de desplegar en un servidor accesible desde internet: cambiar la contraseña del usuario de desarrollo alex@whosnext.es.
