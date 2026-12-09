# Guaitiq — Plan maestro de producto, arquitectura e inteligencia colectiva

**Versión:** 1.0 · 9 de diciembre de 2026  
**Estado:** visión aprobada por el propietario el 9/12/2026 como objetivo final; se construye por fases (ver sección 19)  
**Audiencia:** propietario, equipo de desarrollo y Claude Code  
**Principio rector:** un equipo aprende de miles.

## 0. Cómo utilizar este documento

Este documento establece la visión, los requisitos, las prioridades y las decisiones propuestas para evolucionar Guaitiq. No acredita que una funcionalidad esté implementada. La descripción del MVP procede del propietario; no se ha inspeccionado el repositorio ni se han verificado las cifras de rendimiento. Los nombres de módulos, tecnologías, frecuencias, precios y umbrales propuestos son candidatos, no decisiones irreversibles.

Claude Code debe auditar primero el código y contrastar el estado real con este plan. Mantener el stack existente salvo justificación técnica. No reescribir el agente, migrar la base de datos, activar exportaciones de datos ni implementar todas las fases de una vez. Priorizar el lanzamiento y la captura de datos útiles para el futuro. Documentar desviaciones y solicitar aprobación antes de cambios destructivos, de seguridad o de tratamiento de datos.

## 1. Visión y estrategia

Guaitiq nace como RMM ligero, multimarca y multiempresa para MSP (empresas de servicios informáticos), inicialmente en España y Cataluña. Su finalidad es detectar incidencias antes de que el cliente llame al técnico.

Evolución: de monitorización reactiva a diagnóstico preventivo, inteligencia estadística colectiva y, finalmente, mantenimiento predictivo basado en evidencias. Guaitiq RMM proporciona valor inmediato e ingresos; Guaitiq Intelligence convierte el histórico longitudinal de dispositivos y componentes en conocimiento difícil de replicar. La ventaja competitiva no es disponer de millones de filas, sino tener mediciones comparables, exposición temporal, resultados de intervenciones y fallos confirmados, obtenidos legítimamente.

La clusterización relevante aquí consiste en agrupar experiencia de funcionamiento y, eventualmente, aprendizaje entre instalaciones independientes. No implica sumar RAM de los PCs ni ejecutar cargas externas en ellos. No es requisito inicial construir un clúster de computación, blockchain o criptomoneda.

### 1.1 Posicionamiento y mercado

Intersección entre RMM, DEX (Digital Employee Experience) y Predictive IT. Diferenciación propuesta: independencia de fabricante y dominio, facilidad para MSP, aislamiento entre clientes, agente ligero, castellano/catalán, modalidad local y conocimiento colectivo autorizado. Esta diferenciación es una hipótesis pendiente de validación comercial; existen competidores en cada línea.

### 1.2 Familias de producto (nombres provisionales)

| Familia | Finalidad |
|---|---|
| Guaitiq Cloud | RMM SaaS, facturación por día de uso |
| Guaitiq Server | Instalación privada; funcionamiento sin transferencia externa de telemetría por defecto |
| Guaitiq Analytics | Tendencias, referencias, anomalías y diagnósticos explicables |
| Guaitiq Intelligence | Riesgo de fallo y conocimiento colectivo validado |
| Guaitiq Disk Intelligence | Salud y fiabilidad de HDD, SATA SSD y NVMe |
| Guaitiq Battery Intelligence | Degradación y sustitución de baterías |
| Guaitiq Update Intelligence | Incidencias emergentes por actualizaciones, drivers y firmware |
| Guaitiq Benchmark | Comparación con equipos de características y cargas similares |
| Guaitiq Lifecycle | Plan de mantenimiento y renovación tecnológica |
| Guaitiq Hardware Index | Estadísticas agregadas de fiabilidad por modelo |
| Guaitiq Intelligence Network | Participación autorizada de instalaciones Cloud/Server |
| Guaitiq Data API | Acceso futuro a estadísticas agregadas, sujeto a contratos y privacidad |

## 2. Baseline funcional del MVP (declarado por el propietario)

### 2.1 Agente Windows

- PC, portátil y servidor; funciona desde oficina o casa, sin VPN ni puertos entrantes; dominio AD, Entra ID o grupo de trabajo.
- Servicio de Windows que inicia sin sesión de usuario. Agente de solo lectura: observa y envía; no ejecuta órdenes remotas.
- Objetivos/consumo declarado: <1 % CPU, <40 MB RAM y <1 MB de tráfico diario. Medir antes y después de cada ampliación en equipos representativos; definir ventanas, percentiles y condiciones de medida.
- Espacio libre por volumen, estimación de días hasta llenado, salud SMART, CPU/RAM media y máxima, estado y firmas de antivirus, última actualización Windows y reinicio pendiente, versión y soporte de Windows, servicios críticos configurables.
- Inventario: fabricante, modelo, serie, CPU, RAM, discos, usuario conectado e IP.
- Instalador único; token de alta para cliente/sede; flujo interactivo con condiciones, privacidad y validación de token; instalación silenciosa por comando/Intune; alta diferida si servidor no responde. Aviso de desinstalación cuando la conectividad y permisos lo permitan; ausencia de aviso no prueba avería ni desinstalación.

### 2.2 Panel y seguridad

- Jerarquía MSP → cliente → sede → equipo. Vista general, semáforos, equipos sin reportar, discos con poco espacio, fichas con gráficas e historial, buscador de clientes/equipos/IP.
- Asignación por IP de oficina, limitada al ámbito del cliente y con manejo de IP superpuestas, ambiguas o cambiantes; bandeja de pendientes de asignar.
- MFA obligatorio en panel, bloqueo de intentos, aislamiento de MSP, administradores y técnicos (solo consulta en MVP), HTTPS, credencial revocable por equipo, auditoría de accesos/cambios/instalaciones.
- Alertas en desarrollo: correo y n8n (Telegram, Teams, tickets), condiciones sostenidas, modo mantenimiento, deduplicación, recuperación y control de ruido.

### 2.3 Backlog RMM ya previsto

NAS Synology/QNAP y SAI mediante SNMP (preferentemente v3), estado RAID/discos/temperatura/batería; copias de seguridad y antigüedad de última copia; BSOD, apagados, SSD, baterías, BitLocker, firewall, certificados y software; Linux; diagnóstico de CPU/RAM y diagnóstico de memoria programado; catálogo cerrado de acciones futuras (reiniciar servicio, cola de impresión, liberar espacio); informes mensuales bilingües; informe de seguridad inspirado en ENS (no certificación automática); renovación y presupuestos; explicación mediante IA; portal cliente, móvil, integración M365/Entra; Guaitiq Probe para descubrimiento autorizado de red; Guaitiq Server. Las acciones remotas requieren una fase separada de diseño de seguridad y autorización explícita, MFA reforzado, auditoría, límites y rollback cuando proceda.

## 3. Principios no negociables

1. No retrasar el MVP por entrenar IA. Completar alertas y estabilidad; introducir solo cambios de captura de alto valor y bajo riesgo antes de lanzamiento.
2. Mantener agente ligero, de solo lectura, saliente y seguro. Capturar en lotes, con jitter, límites de tiempo, cola local acotada, backoff y prioridad a telemetría operativa.
3. Conservar observaciones longitudinales: una actualización no debe sobrescribir el único valor histórico disponible.
4. Separar equipo, componente, instalación y tenant. Una reinstalación no equivale a componente nuevo; una sustitución no equivale a fallo.
5. Diferenciar cero, no soportado, no accesible, ausente, inválido y obsoleto. No inventar métricas.
6. Separar RMM privado de inteligencia colectiva; no transferir datos sin habilitación contractual y técnica.
7. Empezar por reglas y estadística; ML solo si mejora resultados medidos. LLM únicamente para explicación contextual con datos verificados, no como estimador de probabilidad.
8. Cada alerta debe explicar evidencia, confianza, limitaciones, acción y seguimiento. Nunca prometer detección de todos los fallos.
9. Seguridad por diseño, compatibilidad de agentes antiguos, migraciones reversibles, observabilidad, pruebas y documentación.
10. No publicar rankings de hardware sin muestra, tiempo de exposición, incertidumbre, sesgos y controles de privacidad adecuados.

## 4. Auditoría inicial del repositorio (primera tarea de Claude Code)

Sin modificar código de producción, localizar y documentar con rutas reales:

- Stack, estructura, versiones, servicios, CI/CD, despliegue, tests, configuración y contratos API.
- Colectores Windows: interfaces, privilegios, frecuencia, formatos, cobertura SATA/NVMe/RAID/USB y qué significa actualmente SMART.
- Esquema y migraciones: último estado vs histórico, claves, timestamps, índices, particiones, retención, tamaño, backups y recuperación.
- Identidad del dispositivo, credencial, token de alta, reasignación, reinstalación y sustitución de componentes.
- Flujo completo agente → API → persistencia → panel → alertas; deduplicación, idempotencia, funcionamiento offline.
- Aislamiento tenant en consultas, API, trabajos asíncronos, cache, exportaciones, roles y auditoría.
- Implementación Cloud/Server real frente a la prevista; mecanismos de actualización y firma del agente.
- Medidas reales de CPU/RAM/red, plataformas soportadas, restricciones del instalador y compatibilidad.
- Capacidades actuales de alertas, mantenimiento, n8n e historial de intervenciones.

**Entregable:** `docs/GAP_ANALYSIS.md` (o ruta equivalente ya existente), tabla requisito → estado (implementado/parcial/ausente/no verificable) → evidencia → riesgo → propuesta → prioridad; incluir preguntas abiertas y plan incremental. No presentar suposiciones como hallazgos. No ejecutar pruebas contra producción sin permiso. Tras auditoría, proponer el primer PR pequeño.

## 5. Contrato de telemetría y modelo de datos conceptual

Adaptar nombres y tipos a la arquitectura real. No crear automáticamente todas estas tablas. Identificadores opacos, timestamps UTC, unidades explícitas y versionado del esquema. Preservar datos originales relevantes y valores normalizados por separado.

| Entidad conceptual | Campos/relaciones principales |
|---|---|
| Tenant/MSP, customer, site | Identidad, relación jerárquica, políticas, permisos |
| Device | device_id, tenant_id, cliente/sede, modelo normalizado y bruto, tipo, primera/última observación, estado, versión agente |
| AgentEnrollment | instalación, dispositivo, credencial revocable, alta/baja, historial de rotaciones; secretos fuera de logs |
| Component | component_id, tenant_id, tipo, fabricante, modelo bruto/normalizado, serie privada si disponible, identidad y confianza |
| ComponentInstallation | device_id, component_id, installed/first_seen, removed/last_seen, origen y certeza; fecha de observación no implica fecha real de instalación |
| ComponentObservation | componente, observed_at, received_at, métricas tipadas, unidad, origen, quality/status, versión colector y firmware observado |
| DeviceObservation | métricas de rendimiento, contexto de carga, versión SO, estado conexión y cobertura |
| SoftwareChange | KB/build/driver/BIOS/firmware, versión anterior/nueva, fecha real o estimada, fuente, resultado |
| ReliabilityEvent | categoría, severidad, fecha, fuente, código de evento, componente si conocido, campos permitidos |
| Intervention | tipo, motivo, causa, confirmación, evidencia, componente, fecha, acción, resultado, alerta vinculada |
| Alert/Prediction | evidencia, score, versión modelo/regla, horizonte, estado, resolución, mantenimiento |
| ContributionPolicy | finalidad, ámbito, autorización, versión de política/contrato, vigencia, retirada |
| IntelligenceObservation | identificador seudónimo específico de finalidad, métricas permitidas, cohorte, calidad, tiempo minimizado |
| CohortAggregate | definición/versionado, n, exposición, eventos, cuantiles, incertidumbre, ventana y controles de publicación |
| ModelRegistry | versión, dataset, features, horizonte, validación, fecha, restricciones, rollback |

### 5.1 Identidad de componentes

El número de serie puede faltar, repetirse, estar oculto por el controlador o ser sensible. Crear identidad persistente dentro del tenant con atributos estables disponibles y un mecanismo de resolución de conflictos. No usar letra de unidad como identidad física. Mantener relación muchos volúmenes → disco físico cuando sea posible; considerar RAID, Storage Spaces y virtualización. No inferir fabricante ni firmware sin evidencia. Guardar identificadores originales solo en RMM privado cuando sean necesarios. Para inteligencia, generar ID opaco específico de finalidad (por ejemplo HMAC con clave gestionada y separación de dominios), con reglas de rotación y eliminación. Un hash simple no anonimiza. No diseñar seguimiento de un equipo entre clientes sin base legítima y autorización.

### 5.2 Ejemplo de observación conceptual (no contrato final)

```json
{
  "schema_version": 1,
  "event_id": "opaque-id",
  "device_id": "private-device-id",
  "component_id": "private-component-id",
  "observed_at": "2026-12-09T12:00:00Z",
  "collector": {"name": "disk-health", "version": "1.0", "source": "windows-storage"},
  "component_type": "nvme",
  "metrics": {
    "power_on_hours": {"value": 18420, "unit": "h", "status": "ok"},
    "temperature": {"value": 42, "unit": "C", "status": "ok"},
    "percentage_used": {"value": null, "unit": "%", "status": "not_supported"}
  }
}
```

El servidor determina el tenant a partir de la credencial autenticada, nunca de un campo arbitrario enviado por el agente. Validar tamaños, unidades, rangos, versiones, cardinalidad, timestamps, duplicados y replay. Conservar diferencia observed_at/received_at para envíos offline. Prever reset y rollover de contadores; no interpretar delta negativo como mejora automática. Los ejemplos no contienen datos reales.

## 6. Catálogo de captura priorizado

P0 = revisar ahora para no perder historial, sin bloquear lanzamiento si la implementación es costosa; P1 = siguiente fase; P2 = posterior. Frecuencias orientativas, ajustables con benchmarks; conservar la política operativa actual si es mejor.

| Dato | Frecuencia candidata | Prioridad |
|---|---|---|
| CPU/RAM media, máximo, percentiles si disponibles | 5 min | Actual/P1 |
| Espacio total/libre por volumen | 15–30 min | Actual |
| Inventario físico y cambios | Alta y cambio; revisión periódica | P0 |
| SMART detallado, firmware, horas, desgaste SSD | 6–24 h, firmware al cambio | P0 |
| KB, build Windows, reinicio pendiente | Cambio/revisión diaria | P0 |
| Eventos de estabilidad seleccionados | Lotes o eventos | P0 |
| Intervenciones y sustituciones | Evento | P0 |
| BIOS y drivers | Cambio/revisión diaria | P1 |
| Batería (capacidad, ciclos, etc.) | Diaria | P1 |
| Latencia de disco, temperatura y carga | Resumen cada 15 min si disponible | P1 |
| Software instalado | Cambio, si autorizado | P2 |

No aumentar volumen de red arbitrariamente. Para métricas de alta frecuencia almacenar resúmenes (n, mínimo, máximo, media, percentiles aproximados) con ventana, cobertura y unidades. Separar señal no disponible de señal saludable. Captura pasiva; no realizar benchmarks intensivos, tests SMART largos ni diagnósticos disruptivos sin autorización específica.

### 6.1 Discos

Capturar fabricante/modelo exactos, tipo/interfaz, firmware, capacidad, identificador estable, horas de funcionamiento, ciclos de encendido, temperatura, sectores reasignados/pendientes/no corregibles (HDD), errores de lectura/escritura, errores de integridad de datos y advertencias críticas NVMe, desgaste/percentage used, spare disponible, lecturas/escrituras acumuladas, apagados inseguros, latencia y errores de E/S cuando estén disponibles. Registrar raw values y atributos específicos del fabricante sin asumir equivalencia semántica entre modelos. Para NVMe, convertir data units según especificación aplicable; no confundir porcentaje usado con porcentaje de salud. Mantener versión de normalización.

Investigar APIs Windows Storage (Get-PhysicalDisk/Get-StorageReliabilityCounter, MSFT_StorageReliabilityCounter), WMI y opcionalmente smartmontools. Verificar compatibilidad/licencia/distribución y permisos; no introducir binarios externos sin revisar firma y actualización. SMART OK no excluye fallo. RAID y adaptadores pueden ocultar datos; marcar cobertura. No prometer detección con semanas de antelación sin validación.

### 6.2 Baterías

Capacidad de diseño y última carga completa (misma unidad), ciclos cuando existan, fabricante/modelo, identificador persistente, condición de carga, tendencia y recambios. Salud = capacidad carga completa / capacidad diseño, con validación de denominador y recalibraciones. Powercfg y clases WMI de batería como fuentes candidatas. No interpretar autonomía sin contexto de carga/energía; distinguir desgaste de fallo súbito.

### 6.3 Windows, actualizaciones y estabilidad

KB y fecha, build/UBR, edición, canal, BIOS/firmware/drivers (versiones y cambios), reinicios, BSOD, WHEA, eventos de disco y almacenamiento, errores de servicio relevantes. Proveedores/event IDs deben verificarse en el colector. No exportar mensajes de eventos completos, rutas, nombres de usuario, volcados o cadenas arbitrarias al motor colectivo. Preferir códigos y categorías allowlist. Kernel-Power 41 indica apagado no limpio, no causa confirmada. Diferenciar ausencia de reporte de fallo.

### 6.4 Rendimiento y térmica

Tiempo de arranque, CPU y memoria, presión de memoria/paginación, latencia/cola de disco, utilización y contexto de carga, temperatura/ventiladores/throttling si soportados, plan de energía, tipo de equipo y RAM/CPU. No comparar uso alto de CPU entre cargas diferentes como si fuera rendimiento inferior. Medir cobertura y evitar sensores inexistentes. RAM utilizada no predice fallo físico; WHEA/diagnósticos aportan evidencia, no certeza.

## 7. Registro de intervenciones: requisito crítico

Introducir registro estructurado, asociado a componente/equipo y opcionalmente alerta/ticket. Flujo rápido (idealmente pocos clics). Mantener permisos del MVP: solo rol autorizado escribe; técnico de consulta no adquiere permiso implícito. Registrar auditoría y correcciones sin perder trazabilidad.

Campos: tipo de componente, fecha de detección/intervención, categoría de motivo, síntomas, diagnóstico confirmado/probable/desconocido, fuente de evidencia, acción, componente anterior/nuevo, resultado, estado de seguimiento, alerta asociada y notas privadas opcionales.

Motivos: avería confirmada; sustitución preventiva; ampliación; renovación por edad; reparación software/driver; falsa alarma; retirada sin fallo; desconocido. Diferenciar fallo físico, problema lógico y fallo de conectividad. El sistema puede sugerir cambio observado pero no etiquetarlo automáticamente como avería. Permitir cierre con confirmación posterior. No compartir texto libre en inteligencia colectiva.

Para ML registrar último instante conocido sano, primer fallo observado y tiempo de exposición. Una retirada, pérdida de contacto o sustitución preventiva no es automáticamente un negativo definitivo: considerar censura, eventos competidores y sesgo de intervención. Medir cobertura de etiquetado y calidad. Si no existen fallos verificados suficientes, no entrenar un predictor comercial.

## 8. Funcionalidades de inteligencia y criterios de aceptación

### 8.1 Disk Intelligence — primera vertical

Tendencias SMART y desgaste, crecimiento de errores, comparación por modelo/firmware/edad/carga, alertas explicables; estimar riesgo en horizontes definidos (p.ej. 30/90 días) solo tras validación y calibración. Mostrar cobertura, incertidumbre y recomendación: verificar backups, revisar diagnóstico, valorar sustitución. No ordenar automáticamente reemplazo. Aceptación: historial de componente persiste al reinstalar agente cuando identidad verificable; cambio de disco crea nueva trayectoria; valores no soportados no generan falsa salud; alertas sostenidas, deduplicadas y trazables; ningún score se presenta como probabilidad sin calibración.

### 8.2 Battery Intelligence

Curva salud/ciclos, degradación frente a cohorte comparable, alerta de caída sostenida y estimación de umbral de sustitución configurable. Aceptación: capacidad de diseño válida, recambio reinicia trayectoria, recalibración detectada o marcada, ausencia de ciclos no se convierte en cero, recomendación explica incertidumbre.

### 8.3 Update Intelligence

Agrupar incidencias por KB/build/modelo/driver/BIOS, comparar tasas antes/después y con controles equivalentes aún no actualizados, ventanas de exposición definidas, corregir sesgos de despliegue y multiplicidad de pruebas. Alertas de asociación emergente, no causalidad demostrada. Mostrar n expuestos, afectados, tasas de referencia, ventana y equipos propios potencialmente expuestos. Aceptación: no alertar por un caso aislado sin evidencias adicionales; no confundir múltiples eventos de un equipo con múltiples afectados; no bloquear actualizaciones ni aplicar rollback automáticamente.

### 8.4 Benchmark

Cohortes por CPU/RAM, modelo, SO, tipo de dispositivo, carga y configuración; cuantiles y comparación con historial propio. Mostrar tamaño de muestra y ventana. No crear percentil global de rendimiento a partir de CPU media sin definir métrica y sentido. Aceptación: coherencia de unidades, cobertura, segmentación, umbral mínimo y fallback a histórico propio cuando no haya cohorte válida.

### 8.5 Hardware Reliability Index

Ficha por modelo/firmware, muestra, horas o días de exposición, fallos confirmados, tasa anualizada y supervivencia con intervalos de confianza. Diferenciar tasas por dispositivo y por componente. Ajustar por edad/carga y heterogeneidad de empresas; controlar sesgo de selección, flotas no representativas y observaciones censuradas. No publicar ranking cuando incertidumbre sea grande. Aceptación: metodología reproducible, filtros de privacidad, denominadores correctos, revisión técnica previa y sin datos individuales. Informe anual futuro y API agregada.

### 8.6 Thermal/RAM/Board Intelligence

Anomalías térmicas, ventiladores y throttling cuando existan sensores, WHEA, BSOD y reinicios; sugerir diagnóstico, no atribuir automáticamente a placa/RAM. Aceptación: señal ausente claramente diferenciada; correlación y nivel de certeza visibles; pruebas activas solo bajo autorización.

### 8.7 Lifecycle

Recomendaciones de mantener, ampliar RAM, sustituir disco/batería o renovar equipo; considerar soporte SO, garantías cuando verificables, rendimiento, coste y criticidad. Informes bilingües y presupuestos opcionales revisados por técnico. Aceptación: explicación por componente, fecha de evidencia, ausencia de promesas de ahorro no medido, posibilidad de editar/rechazar recomendación.

### 8.8 Ciberseguridad colectiva (línea futura separada)

Integrar Wazuh, Entra/Intune, firewalls y señales de endpoints autorizadas. Compartir indicadores de amenaza validados, no logs completos ni documentos. Proteger frente a falsos positivos y poisoning; no bloquear automáticamente en primera etapa. Evidencias ENS con alcance y limitaciones, no certificar cumplimiento por score. Esta línea no debe desplazar el foco inicial de fiabilidad de hardware.

## 9. Arquitectura de referencia

```text
Agentes Windows (lectura, HTTPS, lotes)
        |
 API autenticada -> validación/idempotencia -> RMM privado por tenant
        |                                     |-> panel / alertas / tickets
        |                                     |-> histórico / intervenciones
        v
 Exportación allowlist + política autorizada + seudonimización
        |
 Motor de inteligencia separado -> cohortes / estadística / ML
        |
 Resultados agregados o predicciones autorizadas -> API RMM
```

Separación lógica y de permisos desde el principio; separar físicamente cuando volumen, seguridad o normativa lo requieran. No conceder acceso global del panel al dataset colectivo. Trabajos asíncronos idempotentes, validación, control de cuota, DLQ o equivalente, métricas de ingesta y alertas de degradación. Usar outbox/colas solo si encajan en el stack; una implementación simple puede bastar inicialmente. El RMM funciona si Intelligence está caído; los resultados tienen versión y fecha de caducidad.

Tecnologías candidatas, no mandato: PostgreSQL, TimescaleDB si series temporales lo justifican, S3/Parquet para histórico frío, Python/Polars, scikit-learn, LightGBM/XGBoost, lifelines/scikit-survival, FastAPI, n8n, Flower para federación futura. Reutilizar tecnologías actuales antes de añadir infraestructura. No introducir microservicios, Kafka, Kubernetes o data lake complejo por anticipación.

### 9.1 Cloud / Server

- Cloud: RMM multi-tenant; módulo colectivo separado y solo con política habilitada.
- Server Private: instalación local sin exportación de telemetría de inteligencia; no depender de nube para monitorizar. Aclarar licencias/actualizaciones y cualquier tráfico saliente en documentación.
- Server Intelligence: participación voluntaria mediante estadísticas agregadas con supresión de cohortes pequeñas, contribuciones autenticadas y versionadas. El servidor local aplica el filtro antes de enviar. Modelos o referencias descargables firmados, versionados y reversibles.
- Federated learning: solo si existe necesidad real de entrenamiento descentralizado y suficiente volumen. Agregación segura, validación robusta, posibles mecanismos de privacidad diferencial, pruebas contra reconstrucción y poisoning; las actualizaciones de modelos también pueden filtrar información. No prometer anonimato por usar federación.

## 10. Ciencia de datos y validación

### 10.1 Progresión

L1 reglas/tendencias (derivadas, ventanas, persistencia, umbrales por tipo); L2 estadísticas robustas (mediana, MAD, cuantiles, cohortes, cambios de distribución); L3 ML supervisado/análisis de supervivencia; L4 federación. Un LLM puede redactar explicaciones usando evidencia estructurada y sin enviar datos identificativos a terceros por defecto. Validar outputs, evitar instrucciones procedentes de datos, indicar limitaciones y no permitir acciones autónomas.

### 10.2 Dataset y entrenamiento

- Definir evento objetivo (fallo físico confirmado) y horizontes; separar cada tipo de componente. Considerar fallos competidores y censura. Evitar etiquetas de sustitución preventiva como fallo confirmado.
- Features exclusivamente disponibles antes del instante de predicción: deltas, tendencias, variabilidad, horas, firmware, desgaste, eventos previos, calidad de observación.
- Baseline transparente antes de ML. Comparar regresión logística/modelos de supervivencia con árboles/boosting si hay datos; no imponer algoritmo.
- Dividir por tiempo y por dispositivo/componente; evitar que filas del mismo componente filtren información entre train/test. Validación adicional en MSP no vistos y modelos nuevos cuando sea posible.
- Control de desbalance, calibración (Brier/calibration curve), PR-AUC, precision/recall, sensibilidad al coste. Reportar intervalos e impacto por tipo/cohorte. No usar accuracy como métrica principal.
- Evaluar detección anticipada, falsas alertas por 1.000 componentes-mes, precisión de alertas, días de antelación, intervenciones justificadas, ahorro demostrado y cobertura de etiquetas. Separar detección de fallo ya existente de predicción.
- Despliegue inicial shadow mode sin avisos comerciales; revisión humana; comparar contra baseline y establecer umbrales según capacidad del técnico. Versionar dataset, features, modelo y decisión; monitorizar drift y revertir.
- Dataset externo Backblaze para experimentar con pipeline y HDD; no asumir transferencia directa a portátiles SSD/NVMe. Verificar licencias, metodología, cobertura y validez antes de reutilizar datos. No incorporar datos externos identificativos a producción.

### 10.3 Escenarios cuantitativos (hipotéticos)

Con 10.000 discos, tasa anual supuesta 1,5 % y 70 % de fallos documentados: 150 fallos/año y 105 documentados; 315 en tres años bajo población/tasa constantes. No equivale a suficientes muestras por modelo. Un clasificador que nunca alerta acertaría el 98,5 % bajo ese supuesto: inútil como predictor.

Con 10.000 equipos y 300 KB/día: 3 GB/día, 1.095 GB/año y 3.285 GB en tres años, antes de compresión, índices y réplicas (unidades decimales). Medir volumen real y coste antes de fijar infraestructura.

Escalas orientativas: 100 equipos para observar y validar colectores; 1.000 para explorar patrones; 10.000 para explorar cohortes; 100.000 o más para estudiar eventos raros y ampliar cobertura. No son umbrales estadísticos garantizados: manda la exposición, diversidad y cantidad de eventos confirmados.

## 11. Retención y calidad

**Decidido por el propietario (9/12/2026), pendiente de validación contractual/legal y de costes:** detalle CPU/RAM 90 días; resúmenes horarios 12 meses; resúmenes diarios 5 años; SMART y desgaste longitudinal según finalidad y vida del componente; cambios e intervenciones durante periodo necesario; agregados efectivamente anónimos a largo plazo. Definir política por dataset y modalidad, borrado verificable, eliminación en backups según ciclo, exportación y finalización de contrato. No conservar indefinidamente datos personales por un posible uso futuro.

KPIs de datos: porcentaje de reportes válidos, disponibilidad por tipo de métrica, duplicados, retraso, cobertura por firmware/modelo, identidad ambigua, etiquetas confirmadas, porcentaje de eventos no atribuibles, desfase temporal y consumo agente. Tablero interno de calidad antes de panel predictivo.

## 12. Seguridad, privacidad y confianza

| Campo | RMM privado | Inteligencia colectiva autorizada |
|---|---|---|
| Hostname, usuario, IP, empresa, serie original | Solo si necesarios | Excluidos |
| ID de componente seudónimo específico | Según necesidad | Permitido si necesario y autorizado |
| Modelo, firmware, versión SO, métricas técnicas | Sí | Allowlist, minimizar granularidad |
| Categoría estructurada de avería | Sí | Permitida si autorizada |
| Notas libres, logs completos, rutas, volcados, documentos, correo | Solo notas privadas justificadas; no ampliar captura sin revisión | Excluidos |

RGPD: definir finalidades, roles responsable/encargado, base jurídica, transparencia, contrato/DPA, subencargados, derechos, transferencias, residencia, conservación y necesidad de evaluación de impacto. La participación voluntaria del MSP no sustituye automáticamente la base legal respecto a los trabajadores. Seudonimizado sigue siendo potencialmente personal. Revisar con profesional de privacidad. Política por defecto sin exportación; autorización verificable y revocable; definir qué ocurre con datos derivados/modelos y retirada; no prometer desaprendizaje instantáneo si no existe mecanismo.

Controles: credenciales por dispositivo con revocación/rotación, tokens de enrolamiento de alcance limitado y expiración según modelo operativo, MFA, RBAC, mínimo privilegio, TLS, firma de instaladores/actualizaciones, secretos fuera de logs, rate limits, validación de payload, anti-replay, aislamiento por tenant en API/DB/cache/colas, auditoría y backups/restauración probada. Revisar n8n/webhooks y mensajes para no filtrar datos. Amenazas específicas: datos fabricados, duplicados, poisoning, inferencia de pertenencia, reidentificación de cohortes raras, extracción de información comercial. Limitar contribuciones, validar procedencia, monitorizar outliers, revisión humana; publicar cohortes solo si cumplen umbrales de tamaño y diversidad definidos y evaluados (p.ej. n>=30 y >=5 organizaciones como punto de partida experimental, no garantía de anonimato). Aplicar supresión y protección de consultas repetidas.

## 13. Modelo de negocio y estrategia comercial

RMM por dispositivo/día, Intelligence como complemento de suscripción o incentivo de participación, Lifecycle como informes/planificación, Server licencia y mantenimiento, Hardware Index y API agregada como futuras líneas B2B. MSP como canal de distribución. Clientes potenciales de datos agregados: fabricantes, distribuidores, renting, reacondicionamiento, aseguradoras, investigadores y administraciones. Validar demanda y derechos de uso antes de comercializar. No vender datos brutos de clientes.

Ejemplo hipotético: 50 MSP × 200 equipos × 1,50 EUR/mes = 15.000 EUR/mes y 180.000 EUR/año brutos, sin IVA, costes ni comisiones; no es precio aprobado ni previsión. Mantener facturación diaria prevista en Cloud; equivalencia mensual solo ilustrativa.

Tokenización futura: créditos internos no transferibles, ventajas o descuentos por aportaciones útiles y verificadas; no premiar cantidad de alertas ni generar incentivos al fraude. Blockchain solo si existe necesidad de interoperabilidad y confianza entre operadores independientes. Si se plantea criptoactivo, revisar MiCA y normativa aplicable con asesoría. No desarrollar token ni prometer rentabilidad.

## 14. Roadmap, dependencias y puertas de salida

No fijar fechas sin estimación del repositorio, capacidad de equipo y pilotos. Las fases pueden solaparse en diseño, no en activación de funcionalidades sin sus requisitos.

| Fase | Entregables | Puerta de salida |
|---|---|---|
| 0A Auditoría | GAP_ANALYSIS, inventario de datos, pruebas base, decisiones pendientes | Propietario aprueba backlog inicial |
| 0B MVP estable | Alertas, seguridad, instalación, histórico P0 y registro de intervenciones según coste | Piloto RMM estable; aislamiento probado; presupuestos de recursos medidos; no regresiones críticas |
| 1 Analytics | Tendencias disco, batería, KB/eventos, calidad y benchmark local | Históricos correctos, diagnósticos explicables, pruebas con datos sintéticos y pilotos |
| 2 Intelligence | Experimentos externos/internos, modelos de riesgo, shadow mode | Mejora frente a baseline, métricas y umbrales aprobados, suficientes etiquetas y calibración |
| 3 Network | Políticas autorizadas, agregación multi-MSP, alertas colectivas, Lifecycle | Revisión privacidad/seguridad, cohortes suficientes, control de falsos positivos |
| 4 Data products | Hardware Index, informes/API, NAS/Linux, federación opcional | Demanda validada, metodología publicada, contratos y seguridad revisados |

### 14.1 Backlog de inicio (orden recomendado)

| ID | Prioridad | Tarea | Criterio de aceptación mínimo |
|---|---|---|---|
| AUD-01 | P0 | Auditoría de repositorio | Evidencias por archivo y GAP_ANALYSIS aprobado |
| MVP-01 | P0 | Finalizar alertas y mantenimiento | Persistencia, deduplicación, recuperación y pruebas tenant |
| DATA-01 | P0 | Inventario de métricas y diccionario | Unidad, fuente, semántica, frecuencia, null/status, cobertura y versión |
| DATA-02 | P0 | Identidad y cambios de componente | Reinstalación/sustitución/duplicados probados; no cruza tenants |
| DATA-03 | P0 | Histórico SMART/NVMe | Lecturas versionadas, idempotentes; control de carga y compatibilidad |
| DATA-04 | P0 | Intervenciones y etiquetas | Permisos, motivos, confirmación, auditoría, enlace a alertas |
| DATA-05 | P0 | Cambios KB/build y eventos permitidos | Fecha/fuente y deduplicación; no mensajes personales |
| SEC-01 | P0 | Separación y política de inteligencia | Sin exportación por defecto, pruebas de aislamiento y minimización |
| OPS-01 | P0 | Benchmarks y retención inicial | Comparación antes/después, límites, limpieza, backups |
| ANA-01 | P1 | Tendencias discos + baterías | Evidencia explicable y cobertura |
| ANA-02 | P1 | Benchmark local y luego autorizado | Cohortes, incertidumbre y fallback |
| ANA-03 | P1 | Correlación de actualizaciones | Denominadores, controles y alertas no causales |
| ML-01 | P2 | Pipeline experimental offline | Reproducible, sin fuga de datos, licencia verificada |
| ML-02 | P2 | Shadow mode | Baseline y métricas aprobados; sin automatización |
| NET-01 | P2 | Agregación Server/Cloud | Autorización, filtros, revocación y pruebas de privacidad |
| IDX-01 | P2 | Hardware Index | Metodología, muestra e incertidumbre; sin publicación prematura |

P0 significa prioridad de revisión, no obligación de implementar todo antes del MVP. Si hay impacto significativo, acordar captura mínima y aplazar el resto sin perder compatibilidad futura.

## 15. Pruebas y definición de terminado

- Unitarias de normalización, unidades, null/status, delta/reset, identidad y reglas.
- Integración de API/DB, migración y rollback, credenciales revocadas, reintentos, duplicados, eventos tardíos y compatibilidad con agentes existentes.
- Matriz Windows, HDD/SATA/NVMe, RAID/USB cuando disponibles, portátil/servidor, sin sensores, permisos insuficientes, equipo offline y sustitución de componentes. Datos sintéticos o autorizados; no simular fallo destruyendo discos de producción.
- Seguridad: acceso cruzado tenant, token inválido/reutilizado, roles, límites, payload malformado, logs, exportación sin autorización y retirada de participación.
- Rendimiento: CPU/RAM/red, latencia, cola acotada, impacto de colectores, picos de reconexión. Reportar condiciones de prueba y comparar con objetivo declarado.
- UI bilingüe, accesibilidad básica, explicaciones, fechas, estados desconocidos y trazabilidad. Alertas con mantenimiento, histéresis y recuperación.
- Para cada PR: alcance, pruebas ejecutadas/resultados reales, riesgos, migración/rollback, actualización de docs y decisiones. Si no se puede probar, indicarlo; no declarar completado por generar código.

## 16. Referencias internacionales para investigación

Referencias conocidas, no auditoría competitiva ni verificación de disponibilidad/licencia en esta edición. Consultar documentación vigente antes de adoptar código, datasets o afirmaciones comerciales.

- Backblaze Drive Stats: https://www.backblaze.com/cloud-storage/resources/hard-drive-test-data — históricos HDD, eventos de fallo y exposición.
- Google, Failure Trends in a Large Disk Drive Population: https://research.google/pubs/failure-trends-in-a-large-disk-drive-population/ — utilidad y límites de SMART.
- Microsoft MSFT_StorageReliabilityCounter: https://learn.microsoft.com/en-us/windows-hardware/drivers/storage/msft-storagereliabilitycounter — contadores Windows; verificar proveedor/hardware.
- Smartmontools: https://www.smartmontools.org/ — lectura SMART/NVMe; comprobar licencia y distribución.
- Microsoft Intune: https://learn.microsoft.com/en-us/intune/ — Endpoint Analytics, Advanced Analytics y salud de dispositivos; investigar referencias y anomalías.
- Windows Hardware Error Architecture: https://learn.microsoft.com/en-us/windows-hardware/drivers/whea/ — errores hardware.
- HP Workforce Experience Platform: https://www.hp.com/ — explorar predicción de hardware multimétrica.
- Nexthink: https://nexthink.com/ y ControlUp: https://www.controlup.com/ — DEX y lifecycle.
- CrowdSec: https://www.crowdsec.net/ — inteligencia de amenazas cooperativa.
- OpenMined: https://openmined.org/ y Flower: https://flower.ai/ — datos privados y aprendizaje federado.
- RGPD: https://eur-lex.europa.eu/eli/reg/2016/679/oj — marco de protección de datos.
- MiCA: https://eur-lex.europa.eu/eli/reg/2023/1114/oj — revisar si se plantea criptoactivo.

## 17. Gestión continua del proyecto

Mantener este plan como referencia estratégica, no como diario de commits. Crear o reutilizar `docs/GAP_ANALYSIS.md`, `docs/ROADMAP.md`, `docs/DATA_DICTIONARY.md`, `docs/ARCHITECTURE.md`, `docs/SECURITY_PRIVACY.md`, `docs/adr/` y un `docs/DEV_STATUS.md` conciso. Evitar duplicar documentación existente: enlazar y adaptar. En cada sesión actualizar estado, evidencia de implementación, bloqueos y próximo paso. Las decisiones relevantes (retención, identidad, modalidad de exportación, proveedor externo, ML, acciones remotas) se registran como ADR con alternativas y aprobación.

### 17.1 Preguntas abiertas para resolver con el repositorio/propietario

Stack y esquema reales; cobertura SMART/NVMe; volumen y presupuesto actual; licencias Cloud/Server y cómputo de día de uso; permisos de cierre de intervención; plazo y alcance de piloto; política de privacidad y participación; modelo de hosting y jurisdicción; dispositivos y clientes piloto; umbrales y tolerancia de alertas; disponibilidad de tickets etiquetados; criterios de lanzamiento. No decidir por defecto derechos de reutilización de datos ni precios.

## 18. Cierre

La prioridad inmediata es lanzar un RMM fiable y preservar, de forma proporcionada y segura, los datos necesarios para construir inteligencia futura. La primera capacidad diferenciadora será explicar tendencias y anomalías de discos, seguida de baterías y actualizaciones. El conocimiento colectivo llegará cuando existan autorización, datos de calidad y evidencia estadística. El objetivo no es etiquetar cualquier alerta como IA, sino reducir incidencias y ayudar al técnico con resultados medibles.

## 19. Decisiones del propietario y complementos (9/12/2026)

**Decisiones**

- Este plan es la visión final de Guaitiq y se construirá completa, por fases bien definidas (sección 14), sin retrasar el MVP.
- Fuente de verdad de las decisiones firmes: `docs/GUAITIQ_SPEC.md`. Este plan = visión, fases y propuestas; el resto de documentos = detalle técnico que no esté ya en la especificación.
- Los temas legales (RGPD, condiciones, contratos con las empresas de informática) se resolverán en su momento y no frenan el desarrollo, con una condición técnica: **ningún dato sale hacia la inteligencia colectiva hasta que exista la base legal** (la exportación nace desactivada).
- Retención: la de la sección 11 (90 días / 12 meses / 5 años).
- Pruebas: automatizadas solo para lo crítico (permisos, tokens, credenciales, aislamiento entre organizaciones) **más** las de los datos para inteligencia (identidad de componentes, sustitución, valores no disponibles frente a cero, duplicados). Lo visual lo revisa el propietario en el navegador.

**Fase 0B ampliada: captura P0 antes del piloto (aprobada)**

Mínimo de alto valor y bajo coste, para no perder historial y no tener que reinstalar agentes después:

1. Historial del inventario: guardar cada versión cuando cambia el hash (hoy solo se guarda la última).
2. Contadores de fiabilidad de discos, diarios (horas, temperatura, desgaste, errores de lectura/escritura, modelo y firmware) con las APIs de almacenamiento de Windows, como historial sin sobrescribir.
3. Estados explícitos en el contrato de datos: valor, no soportado, no accesible, ausente, inválido (nunca convertir ausencia en cero). Versión de contrato v1.4.
4. Historial de compilación de Windows y KB instaladas (cambios con fecha y fuente).
5. Hora de recepción en el servidor además de la hora de observación del agente.
6. Registro de intervenciones básico en la ficha del equipo (solo administradores), con los motivos de la sección 7.
7. Batería diaria (capacidad de diseño y de última carga completa).

Fuera del MVP: eventos de estabilidad (fase siguiente), red colectiva, ML, federación, tokens.

**Complementos que faltaban en el plan**

- **Actualización automática del agente y firma de código** son requisito de la fase 1: sin ellas, cada colector nuevo obliga a reinstalar en todos los equipos. Por eso la captura P0 va antes del piloto.
- **Condiciones de uso v2:** la versión 1 del texto que acepta el usuario en el instalador solo cubre el mantenimiento del equipo. Usar datos (aunque seudonimizados) para estadísticas entre empresas es una finalidad nueva: requiere condiciones v2, acuerdo con cada empresa de informática y revisión legal antes de activar cualquier exportación.
- **Estimación de almacenamiento** con la retención decidida y la escala real del piloto antes de fijar infraestructura (el VPS de pruebas actual es pequeño: 2 vCPU, 3,7 GB de RAM).
- **Guaitiq Server:** cobro previsto con pack anual + recuento diario de equipos hacia el servidor de licencias (solo el número, sin datos); ese tráfico saliente debe documentarse junto a la ausencia de exportación de telemetría.
