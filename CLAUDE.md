# Guaitiq – Instrucciones para Claude Code

Guaitiq es un RMM propio (monitorización proactiva) para empresas de servicios informáticos:
un agente en cada equipo Windows envía métricas por HTTPS a un servidor central, con un portal
multiempresa (organización → cliente → sede → equipo), alertas e informes.

## Referencia principal

Fuente de verdad de las decisiones firmes: `docs/GUAITIQ_SPEC.md`. Leer también `docs/GUAITIQ_MASTER_PLAN.md` (visión final y fases; ver su sección 19) antes de planificar cambios de producto, telemetría, arquitectura o inteligencia colectiva. El plan es una propuesta aprobable, no evidencia de funcionalidades existentes.

## Misión

Mantener y lanzar Guaitiq RMM (Windows, multi-MSP, ligero, bilingüe, seguro) y preparar su evolución hacia mantenimiento predictivo e inteligencia colectiva. Prioridad: capturar datos longitudinales fiables y fallos/intervenciones confirmados sin rediseñar ni retrasar injustificadamente el MVP.

## Primera sesión: auditoría, no implementación masiva

1. Inspecciona repositorio, documentación, stack, esquema, migraciones, agente, API, panel, alertas, tests y seguridad. No leas ni expongas secretos; no accedas a producción.
2. Contrasta cada requisito P0 del plan con evidencia de código (ruta y símbolo). Identifica qué SMART/NVMe se recoge, si hay histórico, identidad de componentes, eventos de sustitución e intervenciones, y aislamiento tenant.
3. Crea o actualiza `docs/GAP_ANALYSIS.md` con estado implementado/parcial/ausente/no verificable, evidencia, ruta, riesgo, propuesta y prioridad. Incluye consumo del agente medido o pendiente, preguntas abiertas y dependencias.
4. Propón un backlog incremental y el primer PR pequeño, con criterios de aceptación, riesgos y pruebas. Detente antes de ejecutar cambios arquitectónicos o de producción no aprobados. No implementes todo el roadmap de una vez.

## Reglas permanentes

- Respeta stack, convenciones y arquitectura existentes; justifica dependencias nuevas. No reescribas por anticipación.
- Agente en Go con `gopsutil`; llamadas nativas de Windows. **Nunca lanzar PowerShell en los ciclos frecuentes.** **Nunca usar `Win32_Product`** (software instalado: leer del registro).
- Agente de solo lectura; HTTPS saliente, sin órdenes remotas en MVP. Objetivos declarados: <1 % CPU, <40 MB RAM, <1 MB red/día; mide regresiones con metodología explícita.
- El agente solo recoge y envía; **las alertas se evalúan en el servidor**.
- Preserva aislamiento de MSP/clientes y roles actuales; servidor deriva tenant de credencial. No habilites escrituras para técnicos de solo consulta sin aprobación.
- Separa estado actual e histórico; identifica componentes físicos, instalaciones y cambios. Mantén valores brutos y normalizados, unidad, timestamps UTC, fuente, calidad y versión. No conviertas ausencia de métrica en cero. No etiquetes ausencia de reporte o recambio como fallo.
- Captura P0 proporcional: SMART/NVMe, modelo/firmware, horas/desgaste, identidad/cambios, KB/build, eventos estructurados y registro de intervención. No envíes logs completos al motor colectivo.
- No exportes datos a inteligencia ni proveedores de IA por defecto. RMM privado separado; allowlist, política autorizada, minimización y seudonimización. No compartas serie, IP, hostname, usuario, empresa o notas libres. Server Private no exporta telemetría colectiva.
- Reglas y estadística antes de ML; IA predictiva solo con etiquetas, validación temporal/por equipo y comparación con baseline. LLM explica evidencia, no inventa probabilidad. No prometas fallos evitados sin evidencia.
- No desarrolles blockchain, token negociable, federación avanzada ni marketplace hasta aprobación de fase y necesidad demostrada.
- Versiona API/esquema; conserva compatibilidad; migraciones y rollback documentados. Contrato de datos actualmente en v1.1; próxima versión v1.4 (estados explícitos, campos P0). No borres históricos, alteres credenciales ni hagas cambios destructivos sin permiso explícito.
- Pruebas automatizadas solo para lo crítico (permisos, tokens, credenciales, aislamiento entre organizaciones) y para los datos de inteligencia (identidad y sustitución de componentes, datos faltantes frente a cero, duplicados/idempotencia, reinstalación). En cambios visuales no se hacen capturas ni tests: compila, sin avisos en consola, y el propietario lo revisa en el navegador. **Antes de declarar cualquier cambio del panel como terminado, ejecutar `npm run build` en `web/` y confirmar que no hay errores de compilación.** Las suites completas se ejecutan al cerrar cada paso. No declares pruebas ejecutadas si no lo están.
- Mantén castellano y catalán en UI y mensajes según convenciones existentes; incluye accesibilidad y estados desconocidos.
- Antivirus genérico (no solo ESET): Centro de Seguridad de Windows en PCs, detectores por producto en servidores.
- Nombre del producto en un único sitio de configuración (puede cambiar).
- Multiempresa: cada organización es privada; nunca mezclar datos entre organizaciones.

## Flujo de trabajo por tarea

Antes: identifica fase, ID de backlog y objetivo; revisa docs/código; declara supuestos y dependencias. Durante: cambios pequeños, tests, sin ampliar alcance innecesariamente. Después: resume archivos, comportamiento, pruebas y resultados reales, migraciones/rollback, impacto de seguridad/recursos, pendientes y siguiente paso. Actualiza documentación pertinente y `docs/DEV_STATUS.md` o equivalente.

## Reglas del propietario (prevalecen)

- Se trabaja paso a paso: cada fase se confirma antes de pasar a la siguiente.
- Idioma de trabajo y de la interfaz: castellano y catalán; textos claros, sin jerga.
- Nunca `npm run db:reset` sin que el propietario lo pida; migraciones siempre registradas en el journal de Drizzle (nada de scripts paralelos).
- Las contraseñas no se fijan ni se muestran en el chat: las escribe el propietario en la terminal.
- Las decisiones de `docs/GUAITIQ_SPEC.md` son firmes; solo cambian si el propietario lo pide, y entonces se actualiza la especificación.
- El diseño del panel calca las maquetas (`docs/maquetas/`), salvo excepciones anotadas en la especificación.
- Al terminar cada sesión, `git push`.
- Al explicar cambios, muestra solo los fragmentos modificados, no archivos completos.
- No añadas funciones fuera del alcance de la V1 sin preguntar.
- Desarrollo en Windows (PowerShell). Los comandos que propongas deben funcionar ahí.
- Tras cada cambio en `agent/`, recompila con: `go build -o guaitiq-agent.exe .`

## Documentación viva

Reutiliza archivos existentes o crea cuando sean necesarios: GAP_ANALYSIS, ROADMAP, DATA_DICTIONARY, ARCHITECTURE, SECURITY_PRIVACY, ADRs y DEV_STATUS. No duplicar fuentes de verdad. Marca decisiones como propuestas, aceptadas o sustituidas. Si un requisito del plan contradice código o instrucción explícita del propietario, informa y solicita decisión cuando sea material.

## Estructura del repositorio

```
agent/   Agente en Go (servicio de Windows, un único .exe)
web/     API + panel en Next.js (TypeScript) + PostgreSQL
docs/    Especificación y documentación
```

## Orden estratégico

0. Auditoría y MVP estable; históricos e intervenciones.
1. Analytics: tendencias disco/batería, benchmark, estabilidad y actualizaciones.
2. Intelligence: experimentos, predicción validada y shadow mode.
3. Network: participación autorizada Cloud/Server y alertas colectivas.
4. Hardware Index, Lifecycle/API, ampliación de dispositivos y federación si procede.

**No sacrificar estabilidad, privacidad ni calidad de datos por acelerar la IA.**

## Estado actual

- Pasos 0 a 7 terminados (agente como servicio Windows, API, panel completo con 2FA, gestión de clientes/sedes/tokens, ficha del equipo, instalador MSI con pantallas y validación de token).
- Renombrado Vylax → Guaitiq completado (26/11/2026).
- Plan maestro aprobado el 9/12/2026: `docs/GUAITIQ_MASTER_PLAN.md`.
- Siguiente: captura P0 (fase 0B, sección 19 del plan maestro) — ver `docs/GAP_ANALYSIS.md`.
