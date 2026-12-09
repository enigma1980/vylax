# Guaitiq — Análisis de brechas (AUD-01)

**Fecha:** 9 de diciembre de 2026  
**Alcance:** captura P0, sección 19 del plan maestro (`docs/GUAITIQ_MASTER_PLAN.md`), puntos 1 a 7  
**Método:** solo lectura de código; sin PostgreSQL en este portátil (no se ejecutaron consultas)  
**Versión de contrato actual:** v1.1 (`web/src/validators/reports.ts`)

---

## Resumen ejecutivo

| # | Requisito P0 | Estado |
|---|---|---|
| 1 | Historial del inventario | ✅ Implementado (parcial: fecha usa sent_at) |
| 2 | Contadores de fiabilidad de discos diarios | ⚠️ Parcial (faltan horas, errores, firmware) |
| 3 | Estados explícitos en contrato (v1.4) | ❌ Ausente |
| 4 | Historial de compilación Windows y KB | ⚠️ Parcial (solo última KB, no historial) |
| 5 | Hora de recepción en el servidor | ✅ Implementado (vía `created_at` en BD) |
| 6 | Registro de intervenciones básico | ❌ Ausente |
| 7 | Batería diaria (capacidad diseño y última carga) | ❌ Ausente |

---

## Punto 1 — Historial del inventario

**Requisito:** guardar cada versión cuando cambia el hash (hoy solo se guarda la última).

### Qué existe hoy

- **Tabla:** `web/src/db/schema.ts` → `inventorySnapshots` (línea 322)
  - Columnas: `id`, `deviceId`, `organizationId`, `collectedAt`, `hash`, `systemInfo`, `cpuInfo`, `memoryTotalBytes`, `osInfo`, `physicalDisks`, `createdAt`
- **Lógica de deduplicación:** `web/src/app/v1/reports/route.ts` → `processInventory()` (línea 183)
  - Consulta el hash del último snapshot; si difiere, inserta uno nuevo → el historial SÍ se acumula fila a fila.
- **Disparador de envío:** el servidor devuelve `request_inventory: true` cuando el hash del `status` difiere del almacenado, o no existe estado previo.

### Qué falta

- `collectedAt` del snapshot usa `sentAt` del sobre (`envelope.sent_at`), no un timestamp propio del agente. No hay campo `collected_at` en el tipo `Inventory` del agente (`agent/report/contract.go` línea 133).
- El índice `inventory_snapshots_device_hash_idx` (device, hash) no garantiza orden temporal; la consulta usa `orderBy desc createdAt`, correcto.
- No hay retención explícita definida para esta tabla (el plan propone 5 años).

### Riesgo

**Bajo.** La funcionalidad esencial está. La desviación en fecha (sent_at vs collected_at) es menor; el agente envía casi en tiempo real.

### Propuesta

Añadir `CollectedAt string` al tipo `Inventory` del agente (campo `collected_at` en JSON), rellenarlo con la hora de colección real, y usarlo en `processInventory` en lugar de `sentAt`. Cambio de contrato v1.1 → v1.2 (campo optativo con retrocompatibilidad).

---

## Punto 2 — Contadores de fiabilidad de discos diarios

**Requisito:** horas de funcionamiento, temperatura, desgaste, errores de lectura/escritura, modelo y firmware, diarios como historial.

### Qué existe hoy — qué lee el agente como "SMART"

El agente usa tres fuentes WMI (`agent/collector/daily.go`):

1. **`MSFT_PhysicalDisk`** (ROOT\Microsoft\Windows\Storage) — campos leídos: `ObjectId`, `SerialNumber`, `HealthStatus`.  
   _No se lee_: `Model`, `FirmwareVersion`, `MediaType`, `BusType` (esos sí se leen en inventario, `collector/inventory.go`, pero no en el daily).

2. **`MSStorageDriver_FailurePredictStatus`** (ROOT\WMI) — campo leído: `PredictFailure`.  
   Fuente: SMART attribute 05/197/198 vía controlador miniport (HDD/SATA). No funciona en NVMe puro.

3. **`MSFT_StorageReliabilityCounter`** (ROOT\Microsoft\Windows\Storage) — struct `msftReliabilityCounter` (línea 41):
   ```go
   type msftReliabilityCounter struct {
       Temperature uint32   // °C; 0 = no soportado (USB, etc.)
       Wear        uint32   // % desgaste NVMe / SSD
   }
   ```
   _No se leen_: `PowerOnHours`, `ReadErrorsTotal`, `WriteErrorsTotal`, `LoadUnloadCycleCount`, `ManufactureDate`.

**Contrato enviado** (`report/contract.go` → `DiskHealth`, línea 118):
```go
type DiskHealth struct {
    Serial         string  `json:"serial"`
    Health         string  `json:"health"`            // Healthy/Warning/Unhealthy/Unknown
    PredictFailure  bool    `json:"predict_failure"`
    TemperatureC   *int    `json:"temperature_c,omitempty"`
    WearPct        *int    `json:"wear_pct,omitempty"`
}
```
Faltan: `power_on_hours`, `read_errors`, `write_errors`, `model`, `firmware_version`.

**Almacenamiento:** `web/src/db/schema.ts` → `dailyReports.physicalDisks` (JSONB, línea 289).  
La tabla acumula una fila por equipo y día (`unique(deviceId, collectedAt)`), lo que sí es historial sin sobrescribir. ✅

### Qué falta

- Struct `msftReliabilityCounter` incompleto: sin `PowerOnHours`, `ReadErrorsTotal`, `WriteErrorsTotal`.
- No se recoge `FirmwareVersion` ni `Model` en el daily (solo en inventario).
- `PredictFailure` vía `MSStorageDriver_FailurePredictStatus` no funciona en NVMe puro; usar `MSFT_StorageReliabilityCounter.ReadErrorsTotal` como alternativa.
- El valor `Wear==0` se trata como "no soportado" junto con `Temperature==0`; con NVMe el desgaste puede llegar legítimamente a 0 %.

### Riesgo

**Alto.** Sin `power_on_hours`, el modelo de fiabilidad longitudinal no tiene el tiempo de exposición necesario. Es el contador más importante para Disk Intelligence.

### Propuesta

1. Ampliar `msftReliabilityCounter` con `PowerOnHours uint32`, `ReadErrorsTotal uint64`, `WriteErrorsTotal uint64`.
2. Añadir `FirmwareVersion` a `msftPhysicalDisk` (ya disponible en la misma WMI).
3. Extender `DiskHealth` en contrato con los campos nuevos (marcados `omitempty`).
4. Separar la condición de "no soportado": `Temperature==0 && Wear==0` no implica que `PowerOnHours` sea cero.
5. Cambio de contrato v1.x → incluir en v1.4.

---

## Punto 3 — Estados explícitos en el contrato (v1.4)

**Requisito:** valor, no_soportado, no_accesible, ausente, inválido; nunca convertir ausencia en cero.

### Qué existe hoy

El contrato actual (v1.1) usa punteros Go (`*int`) y `omitempty` para los campos opcionales:

- `TemperatureC *int`: `nil` = no enviado. El cliente no distingue "no soportado" (USB) de "lectura fallida" o "aún no medido".
- `WearPct *int`: igual.
- En el agente: si `rc.Temperature == 0`, se omite el campo — se trata `0°C` como ausencia.
- No hay campo `quality` ni enum de estado para ningún valor del contrato.

Validación del servidor: `web/src/validators/reports.ts` acepta los campos como `z.number().optional()`, sin ningún tipo de estado.

### Qué falta

- Semántica de estado para campos de salud de disco, batería y Windows Update.
- Distinción entre: (a) valor medido, (b) no soportado por el hardware, (c) fallo de lectura, (d) no aplicable (p.ej. HDD sin desgaste NVMe), (e) inválido (valor fuera de rango).
- Versión explícita `schema_version` aumentada a v1.4 en `Envelope.SchemaVersion` y en validadores del servidor.

### Riesgo

**Alto para inteligencia.** Sin esta distinción, el servidor puede interpretar ausencia como cero, ensuciando los datos longitudinales. Bloquea Analytics y el modelo de fiabilidad.

### Propuesta

Definir un tipo Go genérico para valores con estado:
```go
// en report/contract.go
type MeasuredInt struct {
    Value  *int   `json:"value,omitempty"`
    Status string `json:"status,omitempty"` // "ok"|"not_supported"|"inaccessible"|"absent"|"invalid"
}
```
Aplicar progresivamente: primero en `DiskHealth` (temperatura, desgaste, horas), luego batería y Windows Update. El servidor valida que `status != ""` cuando `value == nil`.

---

## Punto 4 — Historial de compilación de Windows y KB instaladas

**Requisito:** cambios de compilación y KB con fecha y fuente, como historial.

### Qué existe hoy

- **Agente** (`collector/daily.go` → `collectWindowsUpdate()`): usa COM `IUpdateSearcher.QueryHistory(0, 50)` y extrae la **última** actualización con `ResultCode == 2|3`. Fallback: `Win32_QuickFixEngineering` con la última fecha.
- **Contrato** (`report/contract.go` → `WindowsUpdate`, línea 126):
  ```go
  type WindowsUpdate struct {
      LastInstalledAt string `json:"last_installed_at,omitempty"`
      LastKB          string `json:"last_kb,omitempty"`
  }
  ```
  Solo una KB (la última).
- **Almacenamiento** (`schema.ts` → `dailyReports.windowsUpdate` JSONB): guarda una fila por día, pero cada fila solo tiene la última KB.

### Qué falta

- El agente ya itera hasta 50 entradas del historial COM, pero descarta todas excepto la más reciente.
- No hay tipo `[]KBEntry { KB string; InstalledAt string; Source string }` en el contrato.
- El campo `OSInfo.Build` del inventario captura la compilación actual (ej. `22631.4751`), pero los cambios históricos de compilación no se registran.

### Riesgo

**Medio.** Para Update Intelligence se necesita saber qué KB se instaló en qué fecha en cada equipo. Sin historial, solo se puede comparar el estado actual, no la secuencia de actualizaciones.

### Propuesta

1. Añadir `RecentKBs []KBEntry` al tipo `Daily` del agente, recogiendo las últimas N entradas del historial COM (p.ej. 20), no solo la última.
2. Añadir campo `build_version` al daily para capturar cambios de compilación.
3. Extender `dailyReports` en BD con `recentKbs JSONB` (sin romper `windowsUpdate` existente).
4. Incluir en contrato v1.4.

---

## Punto 5 — Hora de recepción en el servidor

**Requisito:** timestamp de cuando el servidor recibió el informe, además del timestamp del agente.

### Qué existe hoy

Todas las tablas de BD tienen un campo `createdAt` con `defaultNow()` del servidor:

| Tabla | Campo del agente | Campo del servidor |
|---|---|---|
| `agentEvents` | `occurredAt` | `receivedAt` (explícito, línea 352) |
| `dailyReports` | `collectedAt` | `createdAt` (implícito) |
| `inventorySnapshots` | `collectedAt` (= `sent_at`) | `createdAt` (implícito) |
| `metrics5min` | `periodStart`/`periodEnd` | `createdAt` (implícito) |

Para `agentEvents` el campo se llama explícitamente `receivedAt` y está disponible. Para los demás, `createdAt` cumple la función (inserción inmediata al procesar el lote).

### Qué falta

Semánticamente `createdAt` y "recibido" son equivalentes en este caso, pero no están documentados como tal. Para el análisis de latencia (diferencia entre observación del agente y recepción del servidor), habría que usar `createdAt - collectedAt`.

### Riesgo

**Bajo.** La información está presente; es un tema de nomenclatura y documentación, no de dato perdido.

### Propuesta

Añadir comentario en el esquema Drizzle: `createdAt` en `dailyReports` e `inventorySnapshots` representa la hora de recepción en el servidor. Opcionalmente, renombrar a `receivedAt` en una migración futura para consistencia con `agentEvents`.

---

## Punto 6 — Registro de intervenciones básico

**Requisito:** registro en la ficha del equipo, solo administradores, con los motivos de la sección 7 del plan maestro.

### Qué existe hoy

No existe ninguna tabla, API ni UI para registrar intervenciones. El esquema (`schema.ts`) no tiene tabla `interventions` ni similar.

### Qué falta

Tabla `device_interventions`:
- `id`, `deviceId`, `organizationId`, `createdByUserId`
- `componentType` (disco, batería, RAM, SO, etc.)
- `detectedAt`, `interventionAt`
- `reasonCategory` (avería_confirmada, sustitución_preventiva, ampliación, renovación_por_edad, reparación_software, falsa_alarma, retirada_sin_fallo, desconocido)
- `diagnosis` (confirmed, probable, unknown)
- `evidenceSource`
- `action`
- `previousComponent`, `newComponent` (JSONB)
- `outcome`, `followUpStatus`
- `notes` (texto libre, privado, no exportar)
- `alertId` (FK opcional)
- `receivedAt`

API: `POST /api/equipos/[deviceId]/interventions`, `GET /api/equipos/[deviceId]/interventions` (admin only).

Panel: sección "Intervenciones" en la ficha del equipo, solo visible para admins.

### Riesgo

**Alto para inteligencia.** Sin etiquetas de fallo confirmado, el modelo de fiabilidad no tiene variable de respuesta. Es el dato de mayor valor y menor automatización posible.

### Propuesta

Implementar en dos fases:
1. Fase mínima: tabla, API básica y formulario simple en la ficha (tipo, fecha, categoría, notas). Sin alertas asociadas ni componente anterior/nuevo.
2. Fase completa: campos de componente, resultado y seguimiento; integración con alertas.

---

## Punto 7 — Batería diaria

**Requisito:** capacidad de diseño y de última carga completa, diariamente.

### Qué existe hoy

- **Agente** (`collector/status.go` → `collectOnBattery()`, línea 393): usa `GetSystemPowerStatus` de kernel32.dll. Solo devuelve `ACLineStatus` (en batería sí/no). No lee capacidad.
- **Contrato** (`report/contract.go` → `Status.OnBattery bool`): flag booleano, no capacidad.
- **Daily** (`report/contract.go` → `Daily`): sin ningún campo de batería.

Resumen: el agente detecta si el equipo está en batería, pero no recoge ni capacidad de diseño ni capacidad de última carga completa.

### API de Windows disponible

`DeviceIoControl` con `IOCTL_BATTERY_QUERY_INFORMATION` (kernel32/setupapi) devuelve:
- `BATTERY_INFORMATION.DesignedCapacity` (mWh)
- `BATTERY_STATUS.FullChargedCapacity` (mWh, en cada ciclo)
- `BATTERY_STATUS.Capacity` (mWh, actual)

Alternativa más sencilla: WMI `Win32_Battery` (ROOT\CIMV2):
- `DesignCapacity` (mWh)
- `FullChargeCapacity` (mWh)
- `EstimatedChargeRemaining` (%)

### Qué falta

- Nuevo colector en `agent/collector/`: `collectBatteryInfo()` → `BatteryInfo { DesignCapacityMWh, FullChargeCapacityMWh, CurrentCapacityMWh, ChargePct, CycleCount }`.
- Añadir al tipo `Daily` del agente un campo `Battery *BatteryInfo` (puntero, nil si no hay batería).
- Extender `dailyReports` en BD con `battery JSONB`.
- Incluir en contrato v1.4.

### Riesgo

**Medio-alto.** Dato esencial para Battery Intelligence. Los portátiles del piloto son el caso de uso más inmediato. `Win32_Battery` no siempre devuelve `DesignCapacity` en equipos con firmware deficiente; hay que manejar cero/ausente con estado explícito (ver punto 3).

---

## Dependencias entre puntos

```
P3 (estados explícitos) ← bloquea P2, P4, P7 (todos necesitan distinguir ausencia de cero)
P2 (contadores SMART)   ← base para Disk Intelligence
P7 (batería diaria)     ← base para Battery Intelligence
P4 (historial KBs)      ← base para Update Intelligence
P1 (historial inventario) ← ya parcialmente implementado; pequeña corrección de fecha
P5 (received_at)        ← documentación, sin impacto en funcionalidad actual
P6 (intervenciones)     ← dato de mayor valor; implementación más grande
```

## Orden de implementación recomendado

1. **P3** — estados explícitos (tipo `MeasuredInt` / equivalente): desbloquea P2 y P7.
2. **P2** — ampliar SMART (PowerOnHours, errores, firmware): valor más alto para Analytics.
3. **P7** — batería diaria: colector nuevo, cambio menor.
4. **P4** — historial KBs: ampliar lo que ya existe.
5. **P1** — corrección de fecha en inventario: pequeño.
6. **P5** — documentación de received_at: sin código.
7. **P6** — intervenciones: mayor esfuerzo, planificar aparte.

## Preguntas abiertas

- ¿`Win32_Battery` es suficiente para `DesignCapacity` en los equipos del piloto, o se necesita `IOCTL_BATTERY_QUERY_INFORMATION`? (requiere prueba en hardware real)
- ¿Se quiere `cycle_count` en la batería? WMI no siempre lo expone fiablemente.
- Retención de `inventorySnapshots`: sin política definida en BD (el plan propone 5 años). ¿Se añade a las próximas migraciones?
- El campo `Wear==0` para NVMe con 0 % de desgaste real: ¿se trata como válido o como no soportado? Requiere decisión antes de codificar P2.
