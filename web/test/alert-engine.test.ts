/**
 * Tests de integración del motor de alertas (parte 3).
 *
 * Requiere DB de desarrollo (DATABASE_URL en .env.local).
 * Crea una organización de prueba aislada y la borra al finalizar.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq, and, ne, inArray, sql } from 'drizzle-orm';
import * as schema from '../src/db/schema';
import {
  devices, deviceCurrentState, alerts as alertsTable,
  alertSeverityLog, alertNotifications, orgAlertConfig,
  clients, organizations, userOrganizations,
} from '../src/db/schema';
import { evaluateOrgAlerts, resolveDeviceAlerts } from '../src/lib/alert-engine';

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

const pgClient = postgres(process.env.DATABASE_URL!, { max: 2 });
const db       = drizzle(pgClient, { schema });

let testOrgId    = '';
let testClientId = '';
let testDeviceId = '';

const TEST_TAG = 'ALERT_ENGINE_TEST_' + Date.now();

async function getDeviceAlertIds(): Promise<string[]> {
  const rows = await db.select({ id: alertsTable.id })
    .from(alertsTable)
    .where(eq(alertsTable.deviceId, testDeviceId));
  return rows.map(r => r.id);
}

async function cleanupTest() {
  if (!testDeviceId) return;
  const alertIds = await getDeviceAlertIds();
  if (alertIds.length > 0) {
    await db.delete(alertNotifications)
      .where(inArray(alertNotifications.alertId, alertIds)).catch(() => {});
    await db.delete(alertSeverityLog)
      .where(inArray(alertSeverityLog.alertId, alertIds)).catch(() => {});
  }
  await db.delete(alertsTable).where(eq(alertsTable.deviceId, testDeviceId)).catch(() => {});
  await db.delete(deviceCurrentState).where(eq(deviceCurrentState.deviceId, testDeviceId)).catch(() => {});
  await db.delete(schema.agentEvents).where(eq(schema.agentEvents.deviceId, testDeviceId)).catch(() => {});
  await db.delete(devices).where(eq(devices.id, testDeviceId)).catch(() => {});
  await db.delete(schema.enrollmentTokens).where(eq(schema.enrollmentTokens.clientId, testClientId)).catch(() => {});
  await db.delete(clients).where(eq(clients.id, testClientId)).catch(() => {});
  await db.delete(orgAlertConfig).where(eq(orgAlertConfig.orgId, testOrgId)).catch(() => {});
  await db.delete(userOrganizations).where(eq(userOrganizations.orgId, testOrgId)).catch(() => {});
  await db.delete(organizations).where(eq(organizations.id, testOrgId)).catch(() => {});
}

before(async () => {
  const [org] = await db.insert(organizations).values({
    name: TEST_TAG,
    slug: 'test-ae-' + Date.now(),
  }).returning({ id: organizations.id });
  testOrgId = org.id;

  const [client] = await db.insert(clients).values({
    organizationId: testOrgId,
    name:           TEST_TAG + '_client',
  }).returning({ id: clients.id });
  testClientId = client.id;

  const [device] = await db.insert(devices).values({
    organizationId: testOrgId,
    clientId:       testClientId,
    hostname:       'TEST-DEVICE',
    status:         'active',
    credentialHash: 'testhash',
    lastSeenAt:     new Date(),
  }).returning({ id: devices.id });
  testDeviceId = device.id;
});

after(async () => {
  await cleanupTest();
  await pgClient.end();
});

// Reinicia alertas y config entre tests
async function resetAlerts() {
  const alertIds = await getDeviceAlertIds();
  if (alertIds.length > 0) {
    await db.delete(alertNotifications)
      .where(inArray(alertNotifications.alertId, alertIds)).catch(() => {});
    await db.delete(alertSeverityLog)
      .where(inArray(alertSeverityLog.alertId, alertIds)).catch(() => {});
  }
  await db.delete(alertsTable).where(eq(alertsTable.deviceId, testDeviceId)).catch(() => {});
  await db.delete(orgAlertConfig).where(eq(orgAlertConfig.orgId, testOrgId)).catch(() => {});
  await db.delete(deviceCurrentState).where(eq(deviceCurrentState.deviceId, testDeviceId)).catch(() => {});
}

async function setDeviceState(opts: {
  antivirus?:     unknown;
  windowsUpdate?: unknown;
  osInfo?:        unknown;
  volumes?:       unknown;
  physicalDisks?: unknown;
  batteries?:     unknown;
}) {
  await db.delete(deviceCurrentState).where(eq(deviceCurrentState.deviceId, testDeviceId)).catch(() => {});
  await db.insert(deviceCurrentState).values({
    deviceId:       testDeviceId,
    organizationId: testOrgId,
    lastReportAt:   new Date(),
    ...opts,
  });
}

// ---------------------------------------------------------------------------
// Prueba 1: Primera evaluación sin avalancha
// ---------------------------------------------------------------------------

test('primera evaluación: alertas abiertas sin notificaciones', async () => {
  await resetAlerts();
  await setDeviceState({
    antivirus: [{ product: 'AV Corp', enabled: false, up_to_date: true }],
    volumes:   [{ mount: 'C:', free_bytes: 1_000_000_000, total_bytes: 500_000_000_000 }], // 0.2% → critico
  });

  const result = await evaluateOrgAlerts(testOrgId, db);
  assert.ok(result.opened >= 2, `Esperaba ≥2 alertas abiertas, obtuvo ${result.opened}`);

  // Sin notificaciones en primera evaluación
  const alertIds = await getDeviceAlertIds();
  assert.ok(alertIds.length > 0);
  const notifs = await db.select().from(alertNotifications)
    .where(inArray(alertNotifications.alertId, alertIds));
  assert.equal(notifs.length, 0, 'Primera evaluación no debe encolar ninguna notificación');

  // alerts_initialized_at debe quedar guardado
  const cfg = await db.query.orgAlertConfig.findFirst({
    where: eq(orgAlertConfig.orgId, testOrgId),
  });
  assert.ok(cfg?.alertsInitializedAt, 'alerts_initialized_at debe quedar definido');
});

// ---------------------------------------------------------------------------
// Prueba 2: Deduplicación (segunda evaluación no abre nuevas)
// ---------------------------------------------------------------------------

test('deduplicación: segunda evaluación no abre alertas nuevas', async () => {
  // Continúa con el estado dejado por la prueba 1
  const result = await evaluateOrgAlerts(testOrgId, db);
  assert.equal(result.opened, 0, 'Segunda evaluación con mismas condiciones no debe abrir nuevas');
  assert.equal(result.escalated, 0);
  assert.equal(result.resolved, 0);
});

// ---------------------------------------------------------------------------
// Prueba 3: Resolución automática
// ---------------------------------------------------------------------------

test('resolución automática al desaparecer la condición', async () => {
  await resetAlerts();
  await db.insert(orgAlertConfig).values({ orgId: testOrgId, alertsInitializedAt: new Date() });

  await setDeviceState({
    antivirus: [{ product: 'AV Corp', enabled: false, up_to_date: true }],
  });
  await evaluateOrgAlerts(testOrgId, db);

  const before_ = await db.select().from(alertsTable)
    .where(and(eq(alertsTable.deviceId, testDeviceId), ne(alertsTable.status, 'resolved')));
  assert.ok(before_.length > 0, 'Debe haber alertas abiertas antes');

  // Corregir: antivirus OK
  await setDeviceState({
    antivirus: [{ product: 'AV Corp', enabled: true, up_to_date: true }],
  });
  const result = await evaluateOrgAlerts(testOrgId, db);
  assert.ok(result.resolved >= 1, 'Debe haber resuelto al menos 1 alerta');

  const after_ = await db.select().from(alertsTable)
    .where(and(eq(alertsTable.deviceId, testDeviceId), ne(alertsTable.status, 'resolved')));
  assert.equal(after_.length, 0, 'No deben quedar alertas activas');
});

// ---------------------------------------------------------------------------
// Prueba 4: Escalada aviso → crítico
// ---------------------------------------------------------------------------

test('escalada aviso→critico: notifica y reabre si estaba anotada', async () => {
  await resetAlerts();
  await db.insert(orgAlertConfig).values({ orgId: testOrgId, alertsInitializedAt: new Date() });

  // Abrir como aviso (10%)
  await setDeviceState({
    volumes: [{ mount: 'C:', free_bytes: 50_000_000_000, total_bytes: 500_000_000_000 }],
  });
  await evaluateOrgAlerts(testOrgId, db);

  const [avisoAlert] = await db.select().from(alertsTable)
    .where(and(
      eq(alertsTable.deviceId, testDeviceId),
      eq(alertsTable.type, 'volume'),
      ne(alertsTable.status, 'resolved'),
    ));
  assert.ok(avisoAlert, 'Debe haberse creado una alerta de volumen como aviso');
  assert.equal(avisoAlert.severity, 'aviso');

  // Marcar como anotada
  await db.update(alertsTable)
    .set({ status: 'annotated' })
    .where(eq(alertsTable.id, avisoAlert.id));

  // Escalar a critico (0.4%)
  await setDeviceState({
    volumes: [{ mount: 'C:', free_bytes: 2_000_000_000, total_bytes: 500_000_000_000 }],
  });
  const escResult = await evaluateOrgAlerts(testOrgId, db);
  assert.ok(escResult.escalated >= 1, 'Debe haber escalado la alerta');

  const [escalated] = await db.select().from(alertsTable)
    .where(eq(alertsTable.id, avisoAlert.id));
  assert.equal(escalated.severity, 'critico');
  assert.equal(escalated.status, 'open', 'Debe haber reabierto la alerta anotada al escalar');

  // Entrada en alert_severity_log
  const sevLogs = await db.select().from(alertSeverityLog)
    .where(eq(alertSeverityLog.alertId, avisoAlert.id));
  assert.ok(sevLogs.length >= 1);
  assert.equal(sevLogs[0].oldSeverity, 'aviso');
  assert.equal(sevLogs[0].newSeverity, 'critico');

  // Notificación de escalada encolada
  const notifs = await db.select().from(alertNotifications)
    .where(eq(alertNotifications.alertId, avisoAlert.id));
  assert.ok(notifs.some(n => n.kind === 'escalated'), 'Debe haber notificación "escalated"');
});

// ---------------------------------------------------------------------------
// Prueba 5: Bajada crítico → aviso (sin notificación)
// ---------------------------------------------------------------------------

test('bajada critico→aviso: sin notificación encolada', async () => {
  await resetAlerts();
  await db.insert(orgAlertConfig).values({ orgId: testOrgId, alertsInitializedAt: new Date() });

  await setDeviceState({
    antivirus: [{ product: 'AV Corp', enabled: false, up_to_date: true }],
  });
  await evaluateOrgAlerts(testOrgId, db);

  const [critAlert] = await db.select().from(alertsTable)
    .where(and(
      eq(alertsTable.deviceId, testDeviceId),
      eq(alertsTable.type, 'antivirus'),
      ne(alertsTable.status, 'resolved'),
    ));
  assert.ok(critAlert, 'Debe existir una alerta crítica de antivirus');
  assert.equal(critAlert.severity, 'critico');

  // Cambiar la alerta a type=volume, subject=D:, severity=critico manualmente
  // para poder bajarla a aviso (antivirus no tiene aviso)
  await db.update(alertsTable)
    .set({
      type:    'volume',
      subject: 'D:',
      severity: 'critico',
      metadata: { close_threshold: 0.06 },
    })
    .where(eq(alertsTable.id, critAlert.id));

  const preNotifCount = (await db.select().from(alertNotifications)
    .where(eq(alertNotifications.alertId, critAlert.id))).length;

  // Volumen D: al 10% (aviso, no critico)
  await setDeviceState({
    antivirus: [{ product: 'AV Corp', enabled: true, up_to_date: true }],
    volumes:   [{ mount: 'D:', free_bytes: 50_000_000_000, total_bytes: 500_000_000_000 }],
  });

  const downResult = await evaluateOrgAlerts(testOrgId, db);
  assert.ok(downResult.downgraded >= 1, 'Debe registrar al menos 1 bajada de gravedad');

  const [after_] = await db.select().from(alertsTable)
    .where(eq(alertsTable.id, critAlert.id));
  assert.equal(after_.severity, 'aviso');

  const postNotifCount = (await db.select().from(alertNotifications)
    .where(eq(alertNotifications.alertId, critAlert.id))).length;
  assert.equal(postNotifCount, preNotifCount, 'Bajada de gravedad no debe encolar notificación');
});

// ---------------------------------------------------------------------------
// Prueba 6: Histéresis de volumen
// ---------------------------------------------------------------------------

test('histéresis de volumen: no cierra entre 15% y 16%', async () => {
  await resetAlerts();
  await db.insert(orgAlertConfig).values({ orgId: testOrgId, alertsInitializedAt: new Date() });

  await setDeviceState({
    volumes: [{ mount: 'C:', free_bytes: 50_000_000_000, total_bytes: 500_000_000_000 }], // 10%
  });
  await evaluateOrgAlerts(testOrgId, db);

  const [volAlert] = await db.select().from(alertsTable)
    .where(and(
      eq(alertsTable.deviceId, testDeviceId),
      eq(alertsTable.type, 'volume'),
      ne(alertsTable.status, 'resolved'),
    ));
  assert.ok(volAlert, 'Debe haber una alerta de volumen abierta');

  // 15.5%: sobre umbral de apertura (15%) pero bajo el de cierre (16%)
  await setDeviceState({
    volumes: [{ mount: 'C:', free_bytes: 77_500_000_000, total_bytes: 500_000_000_000 }],
  });
  const r1 = await evaluateOrgAlerts(testOrgId, db);
  assert.equal(r1.resolved, 0, 'No debe cerrarse con 15.5% (histéresis a 16%)');

  // 17%: sobre umbral de cierre → se resuelve
  await setDeviceState({
    volumes: [{ mount: 'C:', free_bytes: 85_000_000_000, total_bytes: 500_000_000_000 }],
  });
  const r2 = await evaluateOrgAlerts(testOrgId, db);
  assert.ok(r2.resolved >= 1, 'Debe cerrarse con 17% libre');

  const [resolved_] = await db.select().from(alertsTable)
    .where(eq(alertsTable.id, volAlert.id));
  assert.equal(resolved_.status, 'resolved');
});

// ---------------------------------------------------------------------------
// Prueba 7: Deduplicación con subject '' (antivirus, sin subject)
// ---------------------------------------------------------------------------

test('deduplicación con subject vacío: no duplica alertas de antivirus', async () => {
  await resetAlerts();
  await db.insert(orgAlertConfig).values({ orgId: testOrgId, alertsInitializedAt: new Date() });

  await setDeviceState({
    antivirus: [{ product: 'AV Corp', enabled: false, up_to_date: true }],
  });

  await evaluateOrgAlerts(testOrgId, db);
  await evaluateOrgAlerts(testOrgId, db);
  await evaluateOrgAlerts(testOrgId, db);

  const avAlerts = await db.select().from(alertsTable)
    .where(and(
      eq(alertsTable.deviceId, testDeviceId),
      eq(alertsTable.type, 'antivirus'),
      ne(alertsTable.status, 'resolved'),
    ));
  assert.equal(avAlerts.length, 1, 'Solo debe existir una alerta de antivirus activa');
});

// ---------------------------------------------------------------------------
// Prueba 8: Equipos que salen (resolveDeviceAlerts)
// ---------------------------------------------------------------------------

test('resolveDeviceAlerts: cierra alertas del equipo con motivo', async () => {
  await resetAlerts();
  await db.insert(orgAlertConfig).values({ orgId: testOrgId, alertsInitializedAt: new Date() });

  await setDeviceState({
    antivirus: [{ product: 'AV Corp', enabled: false, up_to_date: true }],
  });
  await evaluateOrgAlerts(testOrgId, db);

  const before_ = await db.select().from(alertsTable)
    .where(and(eq(alertsTable.deviceId, testDeviceId), ne(alertsTable.status, 'resolved')));
  assert.ok(before_.length > 0, 'Debe haber alertas abiertas antes de resolver');

  // Capturar notificaciones previas (evaluateOrgAlerts pudo encolar 'opened')
  const alertIdsBefore = await getDeviceAlertIds();
  const notifsBefore = alertIdsBefore.length > 0
    ? (await db.select().from(alertNotifications)
        .where(inArray(alertNotifications.alertId, alertIdsBefore))).length
    : 0;

  const count = await resolveDeviceAlerts(testDeviceId, 'revoked', db);
  assert.ok(count > 0, 'Debe haber resuelto al menos 1 alerta');

  const after_ = await db.select().from(alertsTable)
    .where(and(eq(alertsTable.deviceId, testDeviceId), ne(alertsTable.status, 'resolved')));
  assert.equal(after_.length, 0, 'No debe quedar ninguna alerta activa');

  // Verificar metadata.resolved_reason
  const resolved_ = await db.select().from(alertsTable)
    .where(eq(alertsTable.deviceId, testDeviceId));
  for (const a of resolved_) {
    const meta = a.metadata as { resolved_reason?: string } | null;
    assert.equal(meta?.resolved_reason, 'revoked');
  }

  // resolveDeviceAlerts no debe haber añadido notificaciones nuevas
  const alertIdsAfter = resolved_.map(a => a.id);
  if (alertIdsAfter.length > 0) {
    const notifsAfter = (await db.select().from(alertNotifications)
      .where(inArray(alertNotifications.alertId, alertIdsAfter))).length;
    assert.equal(notifsAfter, notifsBefore, 'resolveDeviceAlerts no debe encolar notificaciones nuevas');
  }
});

// ---------------------------------------------------------------------------
// Prueba 9: Refresco de metadata sin nueva alerta ni correo
// ---------------------------------------------------------------------------

test('metadata: volumen al 12 % → 8 % actualiza metadata sin abrir nueva alerta ni correo', async () => {
  await resetAlerts();
  await db.insert(orgAlertConfig).values({ orgId: testOrgId, alertsInitializedAt: new Date() });

  const GB = 1024 ** 3;
  const TOTAL = 100 * GB;

  // Primera evaluación: volumen al 12 % libre → aviso
  await setDeviceState({ volumes: [{ mount: 'C:', free_bytes: Math.round(12 * GB), total_bytes: TOTAL }] });
  const r1 = await evaluateOrgAlerts(testOrgId, db);
  assert.equal(r1.opened, 1, 'debe abrir 1 alerta de volumen');

  const [alertBefore] = await db.select().from(alertsTable)
    .where(and(eq(alertsTable.deviceId, testDeviceId), ne(alertsTable.status, 'resolved')));
  assert.ok(alertBefore, 'debe existir la alerta');
  assert.equal(alertBefore.type, 'volume');
  assert.equal(alertBefore.severity, 'aviso');
  assert.equal((alertBefore.metadata as Record<string, unknown>).free_pct, 12,
    'free_pct inicial debe ser 12');

  const alertIds1 = await getDeviceAlertIds();
  const notifsBefore = alertIds1.length > 0
    ? (await db.select().from(alertNotifications).where(inArray(alertNotifications.alertId, alertIds1))).length
    : 0;
  assert.equal(notifsBefore, 0, 'aviso no debe generar correo al abrirse');

  // Segunda evaluación: volumen al 8 % libre → sigue siendo aviso, se actualiza metadata
  await setDeviceState({ volumes: [{ mount: 'C:', free_bytes: Math.round(8 * GB), total_bytes: TOTAL }] });
  const r2 = await evaluateOrgAlerts(testOrgId, db, new Date(Date.now() + 60_000));
  assert.equal(r2.opened, 0, 'no debe abrir nueva alerta');

  const activeAlerts = await db.select().from(alertsTable)
    .where(and(eq(alertsTable.deviceId, testDeviceId), ne(alertsTable.status, 'resolved')));
  assert.equal(activeAlerts.length, 1, 'debe seguir siendo exactamente 1 alerta');
  assert.equal(activeAlerts[0].id, alertBefore.id, 'misma alerta (mismo id)');
  assert.equal(activeAlerts[0].severity, 'aviso', 'gravedad sigue siendo aviso');
  assert.equal((activeAlerts[0].metadata as Record<string, unknown>).free_pct, 8,
    'free_pct debe haberse actualizado a 8');

  const alertIds2 = await getDeviceAlertIds();
  const notifsAfter = alertIds2.length > 0
    ? (await db.select().from(alertNotifications).where(inArray(alertNotifications.alertId, alertIds2))).length
    : 0;
  assert.equal(notifsAfter, 0, 'no debe haberse encolado ningún correo en ningún momento');
});
