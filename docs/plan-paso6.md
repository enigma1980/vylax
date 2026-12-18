# Plan del paso 6 – Motor de alertas

---

## Tests pendientes preexistentes (no introducidos en paso 6)

Ambos fallaban desde antes del commit `1ed7b99` (verificado con git worktree). No tocar hasta el paso dedicado al agente.

- **`agent-report.json pasa la validación del contrato v1.1`**: el fixture `test/fixtures/agent-report.json` envía `temperature_c` y `wear_pct` como `number`, pero el validador Zod los espera como objeto `{ value, unit }`. El fixture no se actualizó cuando el schema cambió de escalar a objeto.
- **`daily: physical_disks con campos opcionales (temperature_c, wear_pct)`**: misma causa raíz; subcaso del mismo fixture.

---

## Ajustes finales (aprobados)

1. **Primera evaluación sin avalancha**: la primera vez que el motor evalúa una organización (o tras activar el paso 6), abre las alertas existentes SIN encolar correos ni webhooks; aparecerán en el próximo resumen diario. `org_alert_config.alerts_initialized_at` guarda cuándo ocurrió. Los equipos dados de alta después notifican con normalidad.
2. **Equipos que salen**: si un equipo pasa a "Pendientes de asignar", se le revoca la credencial o se borra, sus alertas abiertas o anotadas se resuelven con `metadata.resolved_reason` y sin correo.
3. **`alert_notifications`**: `alert_id` nullable (digest y test no referencian una alerta concreta). Campo `kind` ('opened'|'escalated'|'resolved'|'annotated'|'digest'|'test').
4. **Agregación `metrics_daily`**: el proceso periódico la ejecuta una vez al día (comprueba si ya existe la fila del día anterior antes de agregar), no en cada ciclo de 2 minutos.
5. **`INTERNAL_SECRET`**: añadir a `.env.example` y a `docs/DEPLOY.md` (en producción, en `/etc/guaitiq/guaitiq.env`).
6. **Test del resumen diario**: verificar que incluye avisos nuevos, avisos abiertos no anotados, críticas abiertas no anotadas (recordatorio) y línea "N anotadas en seguimiento"; y que no se envía dos veces el mismo día.

---

## Parte 1: Esquema de BD (migración)

Tablas nuevas; `when` creciente y no futuro; sólo `db:migrate-direct`.

**`alert_type`** (enum PostgreSQL)  
`no_report | volume | disk_bad | antivirus | update | os_eol | service_stopped | cpu_sustained | ram_sustained | reboot_pending | battery_bad`

> `volume` cubre tanto el porcentaje libre como la tasa de llenado de un mismo punto de montaje;
> la severidad de la alerta refleja la peor condición activa en ese momento.

**`alert_status`** (enum PostgreSQL)  
`open | annotated | resolved`

**`alerts`**  
- `id` UUID PK · `org_id` FK · `device_id` FK  
- `type alert_type` · `subject text NOT NULL DEFAULT ''`
  (volumen: punto de montaje "C:"; disco físico: `physical_disk_registry`; batería: su identificador si hay varias; servicio: nombre interno; resto: `''`)  
- `severity` ('critico'|'aviso') · `status alert_status`  
- `opened_at` TSTZ · `resolved_at` TSTZ nullable  
- `metadata` JSONB (razón y detalles del momento de apertura; `close_threshold` para volúmenes)  
- Índice único `(device_id, type, subject)` filtrado `WHERE status <> 'resolved'`  
  con `NULLS NOT DISTINCT` (PG 17; innecesario con `NOT NULL DEFAULT ''`, pero se declara por claridad)

**`alert_severity_log`**  
- `id` UUID PK · `alert_id` FK · `old_severity` · `new_severity` · `changed_at` TSTZ

**`alert_annotations`**  
- `id` UUID PK · `alert_id` FK · `user_id` FK  
- `note text` nullable · `created_at` TSTZ

**`alert_notifications`** (bandeja de salida)  
- `id` UUID PK · `alert_id` UUID nullable FK (NULL para digest y test) · `org_id` FK  
- `kind` ('opened'|'escalated'|'resolved'|'annotated'|'digest'|'test')  
- `channel` ('email'|'webhook') · `status` ('pending'|'sent'|'failed')  
- `attempts` smallint default 0 · `next_attempt_at` TSTZ  
- `payload` JSONB (datos en el momento del envío) · `error` text nullable · `created_at` TSTZ  
- El proceso periódico lee las pendientes y las procesa; nunca se crea dentro de la evaluación

**`org_alert_config`** (una fila por organización)  
- `org_id` UUID PK FK · `email_recipients` text[] default `'{}'`  
  (si está vacío, el motor usa los administradores activos de la organización como destinatarios)  
- `digest_hour` smallint (0–23, default 8) · `digest_tz` text (default 'Europe/Madrid')  
- `last_digest_sent_date` date nullable (evita enviar el resumen dos veces el mismo día)  
- `alerts_initialized_at` TSTZ nullable (NULL = primera evaluación aún no ejecutada)  
- `webhook_url` text nullable · `webhook_secret_encrypted` text nullable  
  (cifrado con `VYLAX_ENCRYPTION_KEY`, igual que el TOTP) · `updated_at` TSTZ

**`maintenance_windows`**  
- `id` UUID PK · `device_id` FK · `org_id` FK  
- `starts_at` TSTZ · `ends_at` TSTZ · `reason` text nullable  
- `created_by_user_id` FK · `created_at` TSTZ · `ended_early_at` TSTZ nullable

Criterio de aceptación: migración aplica sin errores; rollback documentado.

---

## Parte 2: Función de condiciones compartida (refactorización)

Hoy `computeAttentionItems` y el motor de alertas necesitan los mismos criterios.  
Solución: extraer `computeAlertConditions(device, now, context?)` como función pura;  
`computeAttentionItems` pasa a ser un wrapper fino que formatea su salida.

```
AlertCondition { type, subject, severity, detail, since? }
```

**Batería**: se cambia a `aviso` (no `critico`) en `computeAlertConditions`  
**y también en `attention-items.ts`** para mantener una única fuente de verdad.

Condiciones nuevas que añadir (no están en attention-items.ts):

- **Volumen – porcentaje libre**: ya existe; se une con la siguiente en un único tipo `volume`.  
  Umbral: <5 % → crítico, <15 % → aviso.
- **Volumen – tasa de llenado**: reutiliza exactamente el cálculo que ya muestra la ficha del equipo  
  (una sola fuente). Datos: `metricsDaily.volumesMinFree`, mínimo 3 puntos de los últimos 7 días.  
  Si ese proceso diario aún no existe, se implementa en la parte del proceso periódico (Parte 5).  
  Sin datos suficientes → no alertar. Umbral: <7 d hasta lleno → crítico, <30 d → aviso.  
  La severidad de la alerta `volume` refleja la peor de las dos condiciones activas.
- **Servicio crítico parado**: `services.critical` donde `state !== 'running'`.  
  Alerta siempre que el servicio no esté corriendo; sin comprobación de exit_code  
  (la lista la elige el administrador conscientemente). La lista general de servicios automáticos  
  (`auto_not_running`) no genera alertas en el MVP.
- **CPU/RAM sostenida >90 % durante 15 min**: 3 registros consecutivos de `metrics_5min` con `avg_pct > 90`.
- **Reinicio pendiente >7 días**: `rebootPending = true` AND `lastBootAt < now − 7 d`.

Criterio de aceptación: `computeAttentionItems` devuelve resultados idénticos a antes  
(salvo la corrección de batería a aviso); test unitario con fixture.

---

## Parte 3: Motor de alertas – evaluación y ciclo de vida

**`evaluateDeviceAlerts(device, conditions, now, db)`** (función de servidor, no pura):

1. Para cada condición activa: busca alerta abierta/anotada con la misma clave `(device_id, type, subject)`.
   - No existe → abrir nueva alerta; encolar notificación si es crítica.
   - Existe con misma severidad → no hacer nada.
   - Existe con severidad menor (aviso→crítico):  
     · Actualizar `severity`, registrar en `alert_severity_log`.  
     · Si estaba `annotated` → volver a `open`.  
     · Encolar notificación de escalada al momento.
   - Existe con severidad mayor (crítico→aviso):  
     · Actualizar `severity`, registrar en `alert_severity_log`. Sin notificación.
2. Para cada alerta abierta/anotada sin condición activa correspondiente → `status = 'resolved'`,  
   `resolved_at = now`; si era crítica, encolar notificación de resolución.
3. Saltarse el dispositivo entero si hay una `maintenance_window` activa.
4. Saltarse dispositivos en "Pendientes de asignar" (sin `clientId`) o con credencial revocada.
5. "Encolar notificación" = insertar una fila en `alert_notifications` con `status = 'pending'`;  
   nunca llamar a nodemailer ni al webhook dentro de esta función.

**Anti-rebote e histéresis**:
- Volumen porcentual: abre cuando baja del umbral; cierra cuando supera umbral + 1 punto  
  (aviso: abre <15 %, cierra ≥16 %; crítico: abre <5 %, cierra ≥6 %).  
  `metadata.close_threshold` guardado en la alerta al abrirla.
- CPU/RAM: abre con 3 períodos consecutivos >90 %; cierra cuando 2 períodos seguidos ≤85 %.  
  `metadata.consecutive_high_count` actualizado sin re-abrir.
- Resto de condiciones: sin histéresis adicional.

Criterio de aceptación: test de deduplicación (misma condición no abre dos alertas, subject `''` incluido);  
test de escalada (aviso→crítico envía correo y reabre la anotada); test de resolución automática.

---

## Parte 4: Notificaciones – bandeja de salida, correo y webhook

**Proceso de envío** (separado de la evaluación):  
El proceso periódico lee `alert_notifications WHERE status = 'pending' AND next_attempt_at <= now`,  
intenta el envío y actualiza `status`, `attempts`, `error`. Espera creciente: 1 min, 5 min, 15 min  
(máximo 3 intentos; tras el tercero, `status = 'failed'` y se registra el error).  
Un reinicio no pierde envíos: la bandeja persiste en BD.

**Correo (nodemailer, variables SMTP_\* existentes)**:
- `SMTP_FROM` como remitente (añadir a `.env.example`; en producción `no-reply@guaitiq.com`).
- Desarrollo sin SMTP: escribir en consola.
- Destinatarios: lista de `org_alert_config.email_recipients`; si está vacía, administradores activos de la organización.
- Contenido del correo: hostname, cliente, descripción del problema, gravedad, desde cuándo y enlace  
  `APP_URL/alertas/[id]`. Sin IP, usuario, número de serie ni datos técnicos extra.
- Críticas: correo al abrir, al escalar (aviso→crítico) y al resolver.
- Avisos: solo resumen diario (ver más abajo).
- Alerta anotada: sin correos salvo escalada a crítico.

**Resumen diario**:
- Se genera una fila en `alert_notifications` (channel `'email'`, tipo `'digest'`) cuando el proceso periódico  
  detecta que `digest_hour` ya pasó y `last_digest_sent_date < today` (en la zona horaria de la org).  
  Si el servidor estuvo caído, se envía al volver ese mismo día; nunca dos veces el mismo día.
- Contenido: avisos nuevos desde el último resumen, avisos abiertos no anotados,  
  críticas abiertas no anotadas (como recordatorio) y una línea "N alertas anotadas en seguimiento".

**Webhook** (opcional por organización):
- `webhook_secret_encrypted` descifrado con `VYLAX_ENCRYPTION_KEY` antes de usar.
- Eventos en tiempo real: apertura, cambio de gravedad, anotada y resolución (críticas y avisos).  
  No recibe el resumen diario.
- Payload: `{ event, alert_id, device_id, device_hostname, type, severity, subject, detail, opened_at, url }`.
- Cabecera `X-Guaitiq-Signature: sha256=<hmac>`.
- SSRF: resolver DNS, verificar la IP resultante antes de conectar (evitar DNS rebinding);  
  bloquear IPv4 privadas (127.0.0.0/8, 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 169.254.0.0/16)  
  e IPv6 privadas (::1, fc00::/7, fe80::/10); conectar a la IP ya verificada;  
  sin seguir redirecciones; solo HTTPS en producción; timeout 5 s.
- Botón "Enviar prueba" en Ajustes → Alertas: inserta notificación de prueba con `event: 'test'`.

Criterio de aceptación: test SSRF IPv4 e IPv6; test firma HMAC; test bandeja de salida con reintentos.

---

## Parte 5: Proceso periódico y entorno de desarrollo

Next.js no tiene tareas en segundo plano. Solución sin Docker:

**Endpoints internos protegidos** (cabecera `Authorization: Bearer $INTERNAL_SECRET`):
- `POST /api/internal/evaluate`: evalúa condiciones de todos los equipos de todas las organizaciones  
  (incluye detección de "sin reportar") y procesa la bandeja de salida (`alert_notifications`).  
  Usa `pg_advisory_lock` para evitar ejecuciones solapadas; si no obtiene el lock, responde 409 y termina.
- `POST /api/internal/digest`: comprueba qué organizaciones necesitan resumen ahora y encola los correos.

**Systemd timers** (ficheros nuevos, como los timers de copia existentes):
```
guaitiq-alerts.timer  → cada 2 minutos  (llama a /evaluate)
guaitiq-digest.timer  → cada minuto     (llama a /digest)
```
Los timers llaman a `http://127.0.0.1:3000` directamente (no al dominio público).  
Nginx deniega `/api/internal/` desde fuera → documentar en `DEPLOY.md`.  
Se instalan junto al `guaitiq-web.service`.

**Proceso diario `metricsDaily`** (si no existe aún):  
El endpoint `/evaluate` también agrega los datos de `metrics_5min` del día anterior  
en `metrics_daily.volumes_min_free`; es idempotente (upsert por `device_id + day`).

**Desarrollo**: solo `npm run alerts:evaluate` y `npm run alerts:digest`.  
Sin botón en la consola de plataforma.

Criterio de aceptación: timer instalable con `systemctl enable --now`; log de systemd visible;  
solapamiento de dos ejecuciones simultáneas → una sale 409 sin duplicar alertas.

---

## Parte 6: Configuración por organización (Ajustes → Alertas)

Página `/ajustes/alertas` (solo administradores).

- Lista de correos destinatarios: añadir y eliminar, con validación de formato.  
  Nota visible: "Si la lista está vacía, los avisos se envían a los administradores activos."
- Hora del resumen diario (selector 0–23 h) y zona horaria (fija Europe/Madrid, mostrarlo).
- URL del webhook (opcional) y botón "Enviar prueba".
- Guardar: `PUT /api/ajustes/alertas`.

Criterio de aceptación: solo admins acceden; cambios persistidos; prueba de webhook muestra éxito/error.

---

## Parte 7: Modo mantenimiento

Sección "Mantenimiento" en la ficha del equipo (solo administradores).

- Sin ventana activa: botón "Activar mantenimiento" → modal con duración (1 h, 4 h, 8 h, personalizada)  
  y nota opcional. `POST /api/equipos/[deviceId]/maintenance` → inserta en `maintenance_windows`, registra en `audit_log`.
- Con ventana activa: indicador con tiempo restante y botón "Finalizar" →  
  `DELETE /api/equipos/[deviceId]/maintenance/[windowId]`, pone `ended_early_at`.
- Badge "en mantenimiento" en la ficha y en la lista de equipos.

Criterio de aceptación: alertas no se abren ni notifican durante mantenimiento; al finalizar se reevalúa;  
test de aislamiento (org A no puede poner en mantenimiento un equipo de org B).

---

## Parte 8: Panel, ficha del equipo y vista general

**Página `/alertas`**:
- Tres vistas: Abiertas, Anotadas, Resueltas (últimos 30 días).
- Filtros: cliente, gravedad (crítica/aviso), tipo.
- Filas con: hostname, cliente, problema, gravedad (chip de color), desde cuándo, botón "Anotar"  
  (modal con nota opcional) → `POST /api/alertas/[id]/annotate`.
- Críticas primero; dentro, las más antiguas primero.
- Estilos iguales que las tarjetas de atención existentes.

**Ficha del equipo**:
- Sección "Alertas activas": lista las alertas abiertas/anotadas del equipo; botón "Anotar" por alerta.
- Semáforo definitivo: reemplaza el provisional (spec línea 918) basándose en alertas de la BD.  
  Las alertas anotadas aparecen como tales (chip diferenciado).

**Vista general y menú lateral**:
- La cifra de "Requieren atención", el semáforo por cliente y la lista de la vista general  
  salen de las alertas abiertas en BD (no de `computeAlertConditions` en tiempo real),  
  para que el panel y los correos digan siempre lo mismo y respeten el modo mantenimiento.
- Badge con número de alertas críticas abiertas junto al icono de Alertas en el menú.

Criterio de aceptación: `npm run build` sin errores; Pepe valida en el navegador.

---

## Parte 9: Tests

Solo lo importante; sin capturas.

- **Deduplicación**: misma condición dos veces → una sola alerta; incluyendo subject `''` (no_report, cpu…).
- **Deduplicación sin subject**: motor llamado dos veces para "sin reportar" del mismo equipo → una alerta.
- **Aislamiento de org**: org A no ve alertas de org B; `POST /api/alertas/[id_de_B]/annotate` → 404.
- **Escalada aviso→crítico**: alerta de aviso escala a crítico → correo encolado al momento;  
  si estaba anotada, vuelve a `open`.
- **Bajada crítico→aviso**: se actualiza la severidad sin encolar correo.
- **Anti-rebote de volumen**: condición que oscila entre 14,9 % y 15,1 % → la alerta no se cierra y reabre.
- **Alerta anotada**: no recibe correos; escalada la reabre y notifica.
- **Mantenimiento**: motor no abre alertas ni encola notificaciones durante la ventana activa.
- **Resumen diario**: solo avisos abiertos no anotados; no se envía dos veces el mismo día.
- **Webhook SSRF IPv4**: localhost, 192.168.x.x, 169.254.169.254 → rechazados.
- **Webhook SSRF IPv6**: ::1, dirección fc00::/7, fe80::/10 → rechazados.
- **Bandeja de salida**: fallo en el envío → reintento con espera creciente; tras 3 intentos, `failed`.
