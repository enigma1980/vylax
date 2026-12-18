/**
 * Procesamiento de la bandeja de salida de notificaciones y encolado de resúmenes diarios.
 *
 * processOutbox  → lee alert_notifications pendientes, envía correos/webhooks y actualiza estado.
 * enqueueDigests → comprueba qué organizaciones necesitan resumen y los encola.
 */
import { and, eq, ne, lte, inArray } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type * as schema from '@/db/schema';
import {
  alertNotifications, orgAlertConfig, organizations,
  alerts as alertsTable, devices, clients,
  users, userOrganizations,
} from '@/db/schema';
import {
  sendAlertEmail, sendDigestEmail,
  type AlertEmailPayload, type DigestEmailPayload,
  type DigestAlertItem, type DigestClientGroup, type DigestDeviceGroup,
} from './alert-mailer';
import { formatAlertText, deviceTypeLabel, type AlertMeta } from './alert-text';
import { effectiveDeviceType } from './device-status';
import { sendWebhook } from './alert-webhook';
import { decryptValue } from './crypto';
import { appUrl } from './app-url';

type DB = PostgresJsDatabase<typeof schema>;

// Delays para los reintentos (after attempt 1 → +1 min; after attempt 2 → +5 min; attempt 3 → failed)
const RETRY_DELAYS_MS = [60_000, 5 * 60_000] as const;

export interface OutboxResult {
  processed: number;
  sent:      number;
  failed:    number;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function getCurrentDateInTz(date: Date, tz: string): string {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(date);
}

function getCurrentHourInTz(date: Date, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hour: 'numeric', hour12: false,
  }).formatToParts(date);
  return parseInt(parts.find(p => p.type === 'hour')?.value ?? '0', 10);
}

function sinceDateFromLastDigest(lastDigestSentDate: string | null | undefined): Date {
  if (!lastDigestSentDate) return new Date(0);
  const [y, m, d] = lastDigestSentDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1));
}

function toWebhookPayload(kind: string, p: Record<string, unknown>): Record<string, unknown> {
  const eventMap: Record<string, string> = {
    opened:    'alert.opened',
    escalated: 'alert.escalated',
    resolved:  'alert.resolved',
  };
  return {
    event:           eventMap[kind] ?? 'alert.event',
    alert_id:        p.alertId   ?? null,
    device_id:       p.deviceId  ?? null,
    device_hostname: p.hostname,
    client_name:     p.clientName ?? null,
    type:            p.type,
    severity:        p.severity,
    subject:         p.subject   ?? '',
    detail:          p.detail    ?? '',
    opened_at:       p.openedAt,
    resolved_at:     p.resolvedAt ?? null,
    url:             p.url,
  };
}

// ---------------------------------------------------------------------------
// processOutbox
// ---------------------------------------------------------------------------

export async function processOutbox(db: DB, now: Date = new Date()): Promise<OutboxResult> {
  const pending = await db
    .select()
    .from(alertNotifications)
    .where(and(
      eq(alertNotifications.status, 'pending'),
      lte(alertNotifications.nextAttemptAt, now),
    ))
    .orderBy(alertNotifications.nextAttemptAt)
    .limit(100);

  if (pending.length === 0) return { processed: 0, sent: 0, failed: 0 };

  const orgIds = [...new Set(pending.map(n => n.orgId))];

  const configs = await db.select().from(orgAlertConfig)
    .where(inArray(orgAlertConfig.orgId, orgIds));
  const cfgMap  = new Map(configs.map(c => [c.orgId, c]));

  // Buscar correos de administradores en orgs sin destinatarios configurados
  const orgsNeedingAdmins = orgIds.filter(id => {
    const cfg = cfgMap.get(id);
    return !cfg?.emailRecipients?.length;
  });
  const adminEmailMap = new Map<string, string[]>();
  if (orgsNeedingAdmins.length > 0) {
    const adminRows = await db
      .select({ orgId: userOrganizations.orgId, email: users.email })
      .from(userOrganizations)
      .innerJoin(users, eq(users.id, userOrganizations.userId))
      .where(and(
        inArray(userOrganizations.orgId, orgsNeedingAdmins),
        eq(userOrganizations.role, 'admin'),
        eq(userOrganizations.active, true),
      ));
    for (const row of adminRows) {
      const arr = adminEmailMap.get(row.orgId) ?? [];
      arr.push(row.email);
      adminEmailMap.set(row.orgId, arr);
    }
  }

  let sent = 0, failed = 0;

  for (const notif of pending) {
    const cfg        = cfgMap.get(notif.orgId);
    const recipients = cfg?.emailRecipients?.length
      ? cfg.emailRecipients
      : (adminEmailMap.get(notif.orgId) ?? []);

    try {
      if (notif.channel === 'email') {
        if (notif.kind === 'digest') {
          await sendDigestEmail(recipients, notif.payload as unknown as DigestEmailPayload);
        } else {
          await sendAlertEmail(
            recipients,
            notif.kind as 'opened' | 'escalated' | 'resolved',
            notif.payload as unknown as AlertEmailPayload,
          );
        }
      } else if (notif.channel === 'webhook') {
        if (!cfg?.webhookUrl) throw new Error('Webhook no configurado para esta organización');
        const secret = cfg.webhookSecretEncrypted ? decryptValue(cfg.webhookSecretEncrypted) : '';
        await sendWebhook(cfg.webhookUrl, secret, toWebhookPayload(notif.kind, notif.payload as Record<string, unknown>));
      } else {
        throw new Error(`Canal desconocido: ${notif.channel}`);
      }

      await db.update(alertNotifications)
        .set({ status: 'sent' })
        .where(eq(alertNotifications.id, notif.id));
      sent++;

    } catch (err) {
      const newAttempts = (notif.attempts ?? 0) + 1;
      const errMsg      = err instanceof Error ? err.message : String(err);

      if (newAttempts >= 3) {
        await db.update(alertNotifications)
          .set({ status: 'failed', attempts: newAttempts, error: errMsg })
          .where(eq(alertNotifications.id, notif.id));
      } else {
        const delay  = RETRY_DELAYS_MS[newAttempts - 1] ?? RETRY_DELAYS_MS[RETRY_DELAYS_MS.length - 1];
        const nextAt = new Date(now.getTime() + delay);
        await db.update(alertNotifications)
          .set({ attempts: newAttempts, error: errMsg, nextAttemptAt: nextAt })
          .where(eq(alertNotifications.id, notif.id));
      }
      failed++;
    }
  }

  return { processed: pending.length, sent, failed };
}

// ---------------------------------------------------------------------------
// buildDigestPayload
// ---------------------------------------------------------------------------

async function buildDigestPayload(
  db:      DB,
  orgId:   string,
  orgName: string,
  cfg:     typeof orgAlertConfig.$inferSelect | undefined,
  now:     Date,
): Promise<DigestEmailPayload> {
  const tz      = cfg?.digestTz ?? 'Europe/Madrid';
  const dateStr = now.toLocaleDateString('es-ES', {
    timeZone: tz, day: '2-digit', month: '2-digit', year: 'numeric',
  });

  const alertRows = await db
    .select({
      id:          alertsTable.id,
      type:        alertsTable.type,
      subject:     alertsTable.subject,
      severity:    alertsTable.severity,
      status:      alertsTable.status,
      openedAt:    alertsTable.openedAt,
      metadata:    alertsTable.metadata,
      hostname:        devices.hostname,
      deviceId:        devices.id,
      deviceType:      devices.deviceType,
      deviceTypeHint:  devices.deviceTypeHint,
      clientId:        clients.id,
      clientName:      clients.name,
    })
    .from(alertsTable)
    .innerJoin(devices, eq(devices.id, alertsTable.deviceId))
    .leftJoin(clients, eq(clients.id, devices.clientId))
    .where(and(
      eq(alertsTable.orgId, orgId),
      ne(alertsTable.status, 'resolved'),
    ))
    .orderBy(alertsTable.openedAt);

  const since        = sinceDateFromLastDigest(cfg?.lastDigestSentDate);
  const criticalCount = alertRows.filter(a => a.severity === 'critico' && a.status !== 'annotated').length;
  const warningCount  = alertRows.filter(a => a.severity === 'aviso'   && a.status !== 'annotated').length;
  const annotatedCount = alertRows.filter(a => a.status === 'annotated').length;

  // Agrupar por cliente → equipo (sólo alertas no resueltas y no anotadas para secciones visibles)
  type ClientKey = string;
  type DevKey    = string;

  const clientOrder = new Map<ClientKey, string>(); // clientKey → clientName
  const clientAlerts = new Map<ClientKey, Map<DevKey, { deviceId: string; deviceType: string | null; alerts: DigestAlertItem[] }>>();

  for (const a of alertRows) {
    const meta       = (a.metadata as AlertMeta | null) ?? {};
    const clientKey  = a.clientId ?? '__sin_cliente__';
    const clientName = a.clientName ?? '(sin cliente)';
    const isNew      = a.openedAt >= since;
    const condSince  = typeof (meta as Record<string, unknown>).condition_since === 'string'
      ? (meta as Record<string, unknown>).condition_since as string
      : null;

    if (!clientOrder.has(clientKey)) {
      clientOrder.set(clientKey, clientName);
      clientAlerts.set(clientKey, new Map());
    }
    const devMap = clientAlerts.get(clientKey)!;
    if (!devMap.has(a.hostname)) {
      devMap.set(a.hostname, {
        deviceId:   a.deviceId,
        deviceType: effectiveDeviceType({ deviceType: a.deviceType, deviceTypeHint: a.deviceTypeHint }),
        alerts:     [],
      });
    }
    devMap.get(a.hostname)!.alerts.push({
      alertId:  a.id,
      type:     a.type,
      subject:  a.subject,
      severity: a.severity,
      text:     formatAlertText(a.type, a.subject, meta),
      openedAt: a.openedAt.toISOString(),
      // no_report ya incluye la fecha en el texto; no repetir "— desde el"
      sinceAt:  a.type === 'no_report' ? '' : (condSince ?? a.openedAt.toISOString()),
      isNew,
      url:      `${appUrl()}/alertas/${a.id}`,
    });
  }

  // Construir array de grupos de clientes
  const clientGroups: DigestClientGroup[] = [];
  for (const [clientKey, clientName] of clientOrder.entries()) {
    const devMap = clientAlerts.get(clientKey)!;
    const deviceGroups: DigestDeviceGroup[] = [];

    for (const [hostname, dGroup] of devMap.entries()) {
      // Críticas primero dentro de cada equipo
      dGroup.alerts.sort((a, b) => {
        if (a.severity === 'critico' && b.severity !== 'critico') return -1;
        if (b.severity === 'critico' && a.severity !== 'critico') return 1;
        return 0;
      });
      deviceGroups.push({
        hostname,
        deviceType:  deviceTypeLabel(dGroup.deviceType),
        deviceUrl:   `${appUrl()}/equipos/${dGroup.deviceId}`,
        alerts:      dGroup.alerts,
      });
    }

    // Equipos con críticas primero, luego alfabético
    deviceGroups.sort((a, b) => {
      const aHasCrit = a.alerts.some(x => x.severity === 'critico');
      const bHasCrit = b.alerts.some(x => x.severity === 'critico');
      if (aHasCrit && !bHasCrit) return -1;
      if (!aHasCrit && bHasCrit) return 1;
      return a.hostname.localeCompare(b.hostname, 'es');
    });

    const allAlerts      = deviceGroups.flatMap(d => d.alerts);
    const clientCritical = allAlerts.filter(a => a.severity === 'critico').length;
    const clientWarning  = allAlerts.filter(a => a.severity === 'aviso').length;
    const clientAlertsUrl = clientKey !== '__sin_cliente__'
      ? `${appUrl()}/clientes/${clientKey}`
      : `${appUrl()}/alertas`;

    clientGroups.push({ clientName, clientAlertsUrl, criticalCount: clientCritical, warningCount: clientWarning, devices: deviceGroups });
  }

  // Clientes con críticas primero, luego orden alfabético
  clientGroups.sort((a, b) => {
    if (a.criticalCount > 0 && b.criticalCount === 0) return -1;
    if (b.criticalCount > 0 && a.criticalCount === 0) return 1;
    return a.clientName.localeCompare(b.clientName, 'es');
  });

  return { orgName, date: dateStr, criticalCount, warningCount, annotatedCount, clients: clientGroups };
}

// ---------------------------------------------------------------------------
// enqueueDigests
// ---------------------------------------------------------------------------

export interface EnqueueDigestsOpts {
  forceAll?: boolean;
}

export async function enqueueDigests(
  db:   DB,
  now:  Date = new Date(),
  opts: EnqueueDigestsOpts = {},
): Promise<number> {
  const orgs    = await db.select({ id: organizations.id, name: organizations.name }).from(organizations);
  const configs = await db.select().from(orgAlertConfig);
  const cfgMap  = new Map(configs.map(c => [c.orgId, c]));

  let enqueued = 0;

  for (const org of orgs) {
    const cfg         = cfgMap.get(org.id);
    const tz          = cfg?.digestTz ?? 'Europe/Madrid';
    const digestHour  = cfg?.digestHour ?? 8;
    const todayStr    = getCurrentDateInTz(now, tz);
    const currentHour = getCurrentHourInTz(now, tz);

    if (!opts.forceAll) {
      if (cfg?.lastDigestSentDate === todayStr) continue;
      if (currentHour < digestHour) continue;
    }

    const payload = await buildDigestPayload(db, org.id, org.name, cfg, now);
    // No enviar resumen vacío
    if (!payload.clients.length) continue;

    await db.insert(alertNotifications).values({
      alertId:       null,
      orgId:         org.id,
      kind:          'digest',
      channel:       'email',
      status:        'pending',
      attempts:      0,
      nextAttemptAt: now,
      payload,
    });

    // Marcar el día como enviado (upsert)
    await db.insert(orgAlertConfig)
      .values({ orgId: org.id, lastDigestSentDate: todayStr })
      .onConflictDoUpdate({
        target: orgAlertConfig.orgId,
        set:    { lastDigestSentDate: todayStr },
      });

    enqueued++;
  }

  return enqueued;
}
