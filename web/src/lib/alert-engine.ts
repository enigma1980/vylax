/**
 * Motor de alertas – parte 3.
 *
 * evaluateOrgAlerts   → evalúa todos los equipos activos de una organización.
 * evaluateAllOrgs     → itera sobre todas las organizaciones.
 * resolveDeviceAlerts → resuelve alertas abiertas/anotadas de un equipo que sale.
 */

import { and, eq, ne, isNull, isNotNull, sql, inArray, desc, lte, gte } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import {
  alerts as alertsTable,
  alertSeverityLog,
  alertNotifications,
  orgAlertConfig,
  maintenanceWindows,
  devices,
  deviceCurrentState,
  metrics5min,
  agentEvents,
  organizations,
  clients,
} from '@/db/schema';
import type * as schema from '@/db/schema';
import { computeAlertConditions, type AlertCondition } from './alert-conditions';
import { classifyDevice, effectiveDeviceType } from './device-status';
import { appUrl } from './app-url';

// ---------------------------------------------------------------------------
// Tipos
// ---------------------------------------------------------------------------

export interface EvalOrgResult {
  orgId:     string;
  devices:   number;
  opened:    number;
  escalated: number;
  downgraded: number;
  resolved:  number;
  skipped:   number;  // en mantenimiento o sin estado
  lockSkipped: boolean; // otra instancia ya ejecutándose
}

type DB = PostgresJsDatabase<typeof schema>;

// ---------------------------------------------------------------------------
// Advisory lock (par de int4 derivado del UUID de la organización)
// ---------------------------------------------------------------------------

function orgLockPair(orgId: string): [number, number] {
  const hex = orgId.replace(/-/g, '');
  // Usamos parseInt con | 0 para garantizar int32 con signo (rango de pg_advisory_lock)
  const classid = parseInt(hex.slice(0, 8), 16) | 0;
  const objid   = parseInt(hex.slice(8, 16), 16) | 0;
  return [classid, objid];
}

// ---------------------------------------------------------------------------
// Histéresis de volumen
// ---------------------------------------------------------------------------

function volumeCloseThreshold(severity: 'critico' | 'aviso'): number {
  return severity === 'critico' ? 0.06 : 0.16;
}

// Decide si una alerta de volumen debe permanecer abierta a pesar de que
// la condición estándar ya no existe (hysteresis).
function keepVolumeAlertOpen(
  alert: { type: string; subject: string; severity: string; metadata: unknown },
  volumes: Array<{ mount?: string; free_bytes?: number; total_bytes?: number }>,
): boolean {
  if (alert.type !== 'volume') return false;
  const meta          = alert.metadata as { close_threshold?: number } | null;
  const closeThreshold = meta?.close_threshold ?? volumeCloseThreshold(alert.severity as 'critico' | 'aviso');
  const vol           = volumes.find(v => v.mount === alert.subject);
  if (!vol || !vol.total_bytes) return false;
  const freePct = (vol.free_bytes ?? 0) / vol.total_bytes;
  return freePct < closeThreshold;
}

// ---------------------------------------------------------------------------
// Encolado de notificaciones (nunca enviar aquí; solo insertar en la bandeja)
// ---------------------------------------------------------------------------

async function enqueueNotification(
  db:         DB,
  alertId:    string | null,
  orgId:      string,
  kind:       'opened' | 'escalated' | 'resolved',
  payload:    Record<string, unknown>,
  webhookUrl: string | null | undefined = undefined,
): Promise<void> {
  await db.insert(alertNotifications).values({
    alertId,
    orgId,
    kind,
    channel:       'email',
    status:        'pending',
    attempts:      0,
    nextAttemptAt: new Date(),
    payload,
  });
  if (webhookUrl) {
    await db.insert(alertNotifications).values({
      alertId,
      orgId,
      kind,
      channel:       'webhook',
      status:        'pending',
      attempts:      0,
      nextAttemptAt: new Date(),
      payload,
    });
  }
}

// ---------------------------------------------------------------------------
// Procesado de alertas de un equipo
// ---------------------------------------------------------------------------

interface DeviceAlertRow {
  id:        string;
  type:      string;
  subject:   string;
  severity:  string;
  status:    string;
  openedAt:  Date;
  metadata:  unknown;
  orgId:     string;
}

async function processDeviceAlerts(opts: {
  db:           DB;
  deviceId:     string;
  orgId:        string;
  hostname:     string;
  clientName:   string | null;
  conditions:   AlertCondition[];
  activeAlerts: DeviceAlertRow[];
  isFirstEval:  boolean;
  volumes:      Array<{ mount?: string; free_bytes?: number; total_bytes?: number }>;
  now:          Date;
  webhookUrl:   string | null | undefined;
}): Promise<{ opened: number; escalated: number; downgraded: number; resolved: number }> {
  const { db, deviceId, orgId, hostname, clientName, conditions, activeAlerts, isFirstEval, volumes, now, webhookUrl } = opts;

  const condMap  = new Map(conditions.map(c => [`${c.type}:${c.subject}`, c]));
  const alertMap = new Map(activeAlerts.map(a => [`${a.type}:${a.subject}`, a]));

  let opened = 0, escalated = 0, downgraded = 0, resolved = 0;

  const basePayload = { deviceId, hostname, clientName, url: `${appUrl()}/alertas` };

  // 1. Abrir o actualizar alertas para cada condición activa
  for (const [key, cond] of condMap) {
    const existing = alertMap.get(key);

    if (!existing) {
      // Abrir nueva alerta
      const closeThreshold = cond.type === 'volume'
        ? volumeCloseThreshold(cond.severity)
        : null;

      const alertMeta = {
        detail: cond.detail,
        ...(cond.meta ?? {}),
        ...(cond.since != null ? { condition_since: cond.since } : {}),
        ...(closeThreshold != null ? { close_threshold: closeThreshold } : {}),
      };

      const [inserted] = await db.insert(alertsTable).values({
        orgId,
        deviceId,
        type:     cond.type as typeof alertsTable.$inferInsert['type'],
        subject:  cond.subject,
        severity: cond.severity,
        status:   'open',
        openedAt: now,
        metadata: alertMeta,
      }).returning({ id: alertsTable.id });

      if (!isFirstEval && cond.severity === 'critico') {
        await enqueueNotification(db, inserted.id, orgId, 'opened', {
          ...basePayload,
          alertId:  inserted.id,
          type:     cond.type,
          subject:  cond.subject,
          severity: cond.severity,
          detail:   cond.detail,
          ...(cond.meta ?? {}),
          openedAt: now.toISOString(),
          url:      `${appUrl()}/alertas/${inserted.id}`,
        }, webhookUrl);
      }
      opened++;
      continue;
    }

    // Alerta existente: refrescar metadata con valores actuales (sin notificar)
    if (cond.severity === existing.severity) {
      const existingMeta = (existing.metadata as Record<string, unknown> | null) ?? {};
      await db.update(alertsTable)
        .set({ metadata: {
          ...existingMeta,
          detail: cond.detail,
          ...(cond.meta ?? {}),
          ...(cond.since != null ? { condition_since: cond.since } : {}),
        }})
        .where(eq(alertsTable.id, existing.id));
      continue;
    }

    const isEscalation = cond.severity === 'critico' && existing.severity === 'aviso';
    const newStatus    = isEscalation && existing.status === 'annotated' ? 'open' : existing.status;

    await db.update(alertsTable)
      .set({ severity: cond.severity, status: newStatus as typeof alertsTable.$inferInsert['status'] })
      .where(eq(alertsTable.id, existing.id));

    await db.insert(alertSeverityLog).values({
      alertId:     existing.id,
      oldSeverity: existing.severity,
      newSeverity: cond.severity,
      changedAt:   now,
    });

    if (isEscalation) {
      await enqueueNotification(db, existing.id, orgId, 'escalated', {
        ...basePayload,
        alertId:  existing.id,
        type:     cond.type,
        subject:  cond.subject,
        severity: cond.severity,
        detail:   cond.detail,
        ...(cond.meta ?? {}),
        openedAt: existing.openedAt.toISOString(),
        url:      `${appUrl()}/alertas/${existing.id}`,
      }, webhookUrl);
      escalated++;
    } else {
      downgraded++;
    }
  }

  // 2. Resolver alertas cuya condición desapareció
  for (const [key, alert] of alertMap) {
    if (condMap.has(key)) continue;

    // Histéresis para volúmenes
    if (alert.type === 'volume' && keepVolumeAlertOpen(alert, volumes)) continue;

    await db.update(alertsTable)
      .set({ status: 'resolved', resolvedAt: now })
      .where(eq(alertsTable.id, alert.id));

    // Solo notificar si era crítica (las de aviso solo salen en el digest)
    if (alert.severity === 'critico' && !isFirstEval) {
      const storedMeta  = (alert.metadata as Record<string, unknown> | null) ?? {};
      // Para volúmenes: incluir estado actual en el payload de resolución
      const resolvedVolMeta: Record<string, unknown> = {};
      if (alert.type === 'volume') {
        const vol = volumes.find(v => v.mount === alert.subject);
        if (vol?.total_bytes) {
          resolvedVolMeta.resolved_free_pct = Math.round((vol.free_bytes ?? 0) / vol.total_bytes * 100);
          resolvedVolMeta.resolved_free_gb  = (vol.free_bytes ?? 0) / (1024 ** 3);
        }
      }
      await enqueueNotification(db, alert.id, orgId, 'resolved', {
        ...basePayload,
        alertId:    alert.id,
        type:       alert.type,
        subject:    alert.subject,
        severity:   alert.severity,
        ...storedMeta,
        ...resolvedVolMeta,
        openedAt:   alert.openedAt instanceof Date ? alert.openedAt.toISOString() : String(alert.openedAt),
        resolvedAt: now.toISOString(),
        url:        `${appUrl()}/alertas/${alert.id}`,
      }, webhookUrl);
    }
    resolved++;
  }

  return { opened, escalated, downgraded, resolved };
}

// ---------------------------------------------------------------------------
// Evaluación de una organización
// ---------------------------------------------------------------------------

export async function evaluateOrgAlerts(
  orgId: string,
  db:    DB,
  now:   Date = new Date(),
): Promise<EvalOrgResult> {
  const empty: EvalOrgResult = {
    orgId, devices: 0, opened: 0, escalated: 0, downgraded: 0,
    resolved: 0, skipped: 0, lockSkipped: false,
  };

  // Intentar advisory lock para evitar ejecuciones solapadas
  const [classid, objid] = orgLockPair(orgId);
  const lockRows = await db.execute<{ acquired: boolean }>(
    sql`SELECT pg_try_advisory_lock(${classid}, ${objid}) AS acquired`,
  );
  const acquired = (lockRows as Array<{ acquired: boolean }>)[0]?.acquired;
  if (!acquired) return { ...empty, lockSkipped: true };

  try {
    // Cargar dispositivos activos (asignados, credencial válida)
    const orgDevices = await db
      .select({
        id:             devices.id,
        hostname:       devices.hostname,
        deviceType:     devices.deviceType,
        deviceTypeHint: devices.deviceTypeHint,
        lastSeenAt:     devices.lastSeenAt,
        clientId:       devices.clientId,
        criticalServices: devices.criticalServices,
      })
      .from(devices)
      .where(and(
        eq(devices.organizationId, orgId),
        eq(devices.status, 'active'),
        isNull(devices.credentialRevokedAt),
      ));

    if (orgDevices.length === 0) return empty;

    const deviceIds = orgDevices.map(d => d.id);

    // Cargar estado actual de todos los dispositivos
    const stateRows = await db
      .select()
      .from(deviceCurrentState)
      .where(inArray(deviceCurrentState.deviceId, deviceIds));
    const stateMap = new Map(stateRows.map(s => [s.deviceId, s]));

    // Cargar último evento de agente por dispositivo (para classifyDevice)
    const latestEvents = await db.execute<{ device_id: string; event_type: string }>(sql`
      SELECT DISTINCT ON (device_id) device_id, event_type
      FROM agent_events
      WHERE ${inArray(agentEvents.deviceId, deviceIds)}
      ORDER BY device_id, occurred_at DESC
    `);
    const eventMap = new Map(
      (latestEvents as Array<{ device_id: string; event_type: string }>)
        .map(r => [r.device_id, r.event_type]),
    );

    // Cargar últimas 3 métricas por dispositivo (CPU/RAM sostenida)
    const recentMetricsRaw = await db.execute<{
      device_id: string; cpu_avg_pct: number | null; memory_used_avg_pct: number | null; rn: number;
    }>(sql`
      SELECT device_id, cpu_avg_pct, memory_used_avg_pct, rn FROM (
        SELECT device_id, cpu_avg_pct, memory_used_avg_pct,
               ROW_NUMBER() OVER (PARTITION BY device_id ORDER BY period_start DESC) AS rn
        FROM metrics_5min
        WHERE ${inArray(metrics5min.deviceId, deviceIds)}
      ) t WHERE rn <= 3
    `);
    type MetricRow = { device_id: string; cpu_avg_pct: number | null; memory_used_avg_pct: number | null };
    const metricsMap = new Map<string, MetricRow[]>();
    for (const r of recentMetricsRaw as MetricRow[]) {
      if (!metricsMap.has(r.device_id)) metricsMap.set(r.device_id, []);
      metricsMap.get(r.device_id)!.push(r);
    }

    // Cargar ventanas de mantenimiento activas
    const activeMaint = await db
      .select({ deviceId: maintenanceWindows.deviceId })
      .from(maintenanceWindows)
      .where(and(
        eq(maintenanceWindows.orgId, orgId),
        lte(maintenanceWindows.startsAt, now),
        gte(maintenanceWindows.endsAt, now),
        isNull(maintenanceWindows.endedEarlyAt),
      ));
    const maintSet = new Set(activeMaint.map(m => m.deviceId));

    // Cargar alertas activas de la organización
    const activeAlerts = await db
      .select({
        id:       alertsTable.id,
        deviceId: alertsTable.deviceId,
        type:     alertsTable.type,
        subject:  alertsTable.subject,
        severity: alertsTable.severity,
        status:   alertsTable.status,
        openedAt: alertsTable.openedAt,
        metadata: alertsTable.metadata,
        orgId:    alertsTable.orgId,
      })
      .from(alertsTable)
      .where(and(
        eq(alertsTable.orgId, orgId),
        ne(alertsTable.status, 'resolved'),
      ));

    // Cargar nombre de cliente por device (para el payload de notificaciones)
    const clientNameRows = await db
      .select({ id: devices.id, name: clients.name })
      .from(devices)
      .innerJoin(clients, eq(clients.id, devices.clientId))
      .where(inArray(devices.id, deviceIds));
    const clientNameMap = new Map(clientNameRows.map(r => [r.id, r.name]));

    // Cargar configuración de la organización
    const config = await db.query.orgAlertConfig.findFirst({
      where: eq(orgAlertConfig.orgId, orgId),
    });
    const isFirstEval = !config?.alertsInitializedAt;

    let totalOpened = 0, totalEscalated = 0, totalDowngraded = 0,
      totalResolved = 0, totalSkipped = 0;

    for (const device of orgDevices) {
      if (maintSet.has(device.id)) { totalSkipped++; continue; }

      const state   = stateMap.get(device.id);
      const metrics = metricsMap.get(device.id) ?? [];

      // CPU/RAM sostenida: requiere 3 períodos consecutivos > 90 %
      const cpuSustained = metrics.length >= 3
        && metrics.every(m => m.cpu_avg_pct != null && m.cpu_avg_pct > 90);
      const ramSustained = metrics.length >= 3
        && metrics.every(m => m.memory_used_avg_pct != null && m.memory_used_avg_pct > 90);
      const cpuAvgPct = cpuSustained && metrics.length > 0
        ? metrics.reduce((s, m) => s + (m.cpu_avg_pct ?? 0), 0) / metrics.length
        : null;
      const ramAvgPct = ramSustained && metrics.length > 0
        ? metrics.reduce((s, m) => s + (m.memory_used_avg_pct ?? 0), 0) / metrics.length
        : null;

      const effType     = effectiveDeviceType(device);
      const lastEventTy = eventMap.get(device.id) ?? null;
      const status      = classifyDevice(device.lastSeenAt, effType, lastEventTy, now);

      const alertDevice = {
        id:             device.id,
        hostname:       device.hostname,
        status,
        effType,
        lastSeenAt:     device.lastSeenAt,
        antivirus:      state?.antivirus   ?? null,
        windowsUpdate:  state?.windowsUpdate ?? null,
        osInfo:         state?.osInfo      ?? null,
        volumes:        state?.volumes     ?? null,
        physicalDisks:  state?.physicalDisks ?? null,
        batteries:      state?.batteries   ?? null,
        services:       state?.services    ?? null,
        rebootPending:  state?.rebootPending ?? null,
        lastBootAt:     state?.lastBootAt  ?? null,
      };

      // Inyectar servicios críticos en el format que espera computeAlertConditions
      const criticalServiceNames = Array.isArray(device.criticalServices)
        ? (device.criticalServices as string[])
        : [];
      if (criticalServiceNames.length > 0 && state?.services) {
        const svcData = state.services as { running?: string[]; stopped?: string[] } | null;
        const stoppedCrit = criticalServiceNames.filter(name => {
          const running = svcData?.running ?? [];
          return !running.includes(name);
        });
        alertDevice.services = { critical: stoppedCrit.map(name => ({ name, state: 'stopped' })) };
      }

      const conditions = computeAlertConditions(alertDevice, now, { cpuSustained, ramSustained, cpuAvgPct, ramAvgPct });
      const deviceAlerts = activeAlerts.filter(a => a.deviceId === device.id);
      const volumes = Array.isArray(state?.volumes)
        ? (state.volumes as Array<{ mount?: string; free_bytes?: number; total_bytes?: number }>)
        : [];

      const r = await processDeviceAlerts({
        db, deviceId: device.id, orgId,
        hostname:     device.hostname,
        clientName:   clientNameMap.get(device.id) ?? null,
        conditions,
        activeAlerts: deviceAlerts,
        isFirstEval,
        volumes,
        now,
        webhookUrl:   config?.webhookUrl ?? null,
      });

      totalOpened    += r.opened;
      totalEscalated += r.escalated;
      totalDowngraded += r.downgraded;
      totalResolved  += r.resolved;
    }

    // Marcar primera evaluación como completada
    if (isFirstEval) {
      await db.insert(orgAlertConfig)
        .values({ orgId, alertsInitializedAt: now })
        .onConflictDoUpdate({
          target: orgAlertConfig.orgId,
          set:    { alertsInitializedAt: now },
        });
    }

    return {
      orgId,
      devices:    orgDevices.length,
      opened:     totalOpened,
      escalated:  totalEscalated,
      downgraded: totalDowngraded,
      resolved:   totalResolved,
      skipped:    totalSkipped,
      lockSkipped: false,
    };
  } finally {
    await db.execute(sql`SELECT pg_advisory_unlock(${classid}, ${objid})`);
  }
}

// ---------------------------------------------------------------------------
// Evaluar todas las organizaciones
// ---------------------------------------------------------------------------

export async function evaluateAllOrgs(
  db:  DB,
  now: Date = new Date(),
): Promise<EvalOrgResult[]> {
  const orgs = await db.select({ id: organizations.id }).from(organizations);
  const results: EvalOrgResult[] = [];
  for (const org of orgs) {
    results.push(await evaluateOrgAlerts(org.id, db, now));
  }
  return results;
}

// ---------------------------------------------------------------------------
// Resolver alertas de un equipo que sale (sin notificaciones)
// ---------------------------------------------------------------------------

export async function resolveDeviceAlerts(
  deviceId: string,
  reason:   string,
  db:       DB,
  now:      Date = new Date(),
): Promise<number> {
  const result = await db
    .update(alertsTable)
    .set({
      status:     'resolved',
      resolvedAt: now,
      metadata:   sql`metadata || ${JSON.stringify({ resolved_reason: reason })}::jsonb`,
    })
    .where(and(
      eq(alertsTable.deviceId, deviceId),
      ne(alertsTable.status, 'resolved'),
    ))
    .returning({ id: alertsTable.id });

  return result.length;
}
