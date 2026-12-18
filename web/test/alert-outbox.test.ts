/**
 * Tests de integración de la bandeja de salida.
 *
 * Requiere DB de desarrollo (DATABASE_URL en .env.local).
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq, and, inArray } from 'drizzle-orm';
import * as schema from '../src/db/schema';
import {
  alertNotifications, orgAlertConfig,
  clients, organizations, devices, alerts as alertsTable,
} from '../src/db/schema';
import { processOutbox } from '../src/lib/alert-outbox';

const pgClient = postgres(process.env.DATABASE_URL!, { max: 2 });
const db       = drizzle(pgClient, { schema });

let testOrgId    = '';
let testClientId = '';
let testDeviceId = '';

const TEST_TAG = 'OUTBOX_TEST_' + Date.now();

async function cleanupTest() {
  if (!testOrgId) return;
  // Eliminar notificaciones de prueba (por org)
  await db.delete(alertNotifications).where(eq(alertNotifications.orgId, testOrgId)).catch(() => {});
  // Eliminar alertas de prueba
  if (testDeviceId) {
    await db.delete(alertsTable).where(eq(alertsTable.deviceId, testDeviceId)).catch(() => {});
    await db.delete(devices).where(eq(devices.id, testDeviceId)).catch(() => {});
  }
  if (testClientId) {
    await db.delete(schema.enrollmentTokens).where(eq(schema.enrollmentTokens.clientId, testClientId)).catch(() => {});
    await db.delete(clients).where(eq(clients.id, testClientId)).catch(() => {});
  }
  await db.delete(orgAlertConfig).where(eq(orgAlertConfig.orgId, testOrgId)).catch(() => {});
  await db.delete(schema.userOrganizations).where(eq(schema.userOrganizations.orgId, testOrgId)).catch(() => {});
  await db.delete(organizations).where(eq(organizations.id, testOrgId)).catch(() => {});
}

before(async () => {
  const [org] = await db.insert(organizations).values({
    name: TEST_TAG,
    slug: 'test-ob-' + Date.now(),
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
    hostname:       'TEST-OUTBOX',
    status:         'active',
    credentialHash: 'testhash_ob',
    lastSeenAt:     new Date(),
  }).returning({ id: devices.id });
  testDeviceId = device.id;

  // Configurar destinatarios de correo
  await db.insert(orgAlertConfig).values({
    orgId:            testOrgId,
    emailRecipients:  ['test-outbox@guaitiq.dev'],
    webhookUrl:       null,
  }).onConflictDoUpdate({
    target: orgAlertConfig.orgId,
    set:    { emailRecipients: ['test-outbox@guaitiq.dev'] },
  });
});

after(async () => {
  await cleanupTest();
  await pgClient.end();
});

// ---------------------------------------------------------------------------

function sampleAlertPayload() {
  return {
    deviceId:   testDeviceId,
    hostname:   'TEST-OUTBOX',
    clientName: TEST_TAG + '_client',
    alertId:    '00000000-0000-0000-0000-000000000001',
    type:       'volume',
    subject:    'C:',
    severity:   'critico',
    detail:     '3 % libre',
    openedAt:   new Date().toISOString(),
    url:        'http://localhost:3000/alertas/test',
  };
}

test('bandeja: correo pendiente → status=sent tras processOutbox', async () => {
  const [inserted] = await db.insert(alertNotifications).values({
    alertId:       null,
    orgId:         testOrgId,
    kind:          'opened',
    channel:       'email',
    status:        'pending',
    attempts:      0,
    nextAttemptAt: new Date(),
    payload:       sampleAlertPayload(),
  }).returning({ id: alertNotifications.id });

  const result = await processOutbox(db, new Date());
  assert.ok(result.processed >= 1, 'debe procesar al menos 1 notificación');
  assert.ok(result.sent >= 1,      'debe enviar al menos 1 correo');

  const [row] = await db.select({ status: alertNotifications.status })
    .from(alertNotifications)
    .where(eq(alertNotifications.id, inserted.id));
  assert.equal(row?.status, 'sent');

  await db.delete(alertNotifications).where(eq(alertNotifications.id, inserted.id));
});

test('bandeja webhook SSRF: 3 intentos → status=failed', async () => {
  // Configurar webhook con IP privada (siempre falla SSRF)
  await db.update(orgAlertConfig)
    .set({ webhookUrl: 'http://192.168.0.1/webhook' })
    .where(eq(orgAlertConfig.orgId, testOrgId));

  const [notif] = await db.insert(alertNotifications).values({
    alertId:       null,
    orgId:         testOrgId,
    kind:          'opened',
    channel:       'webhook',
    status:        'pending',
    attempts:      0,
    nextAttemptAt: new Date(),
    payload:       sampleAlertPayload(),
  }).returning({ id: alertNotifications.id });

  const now = new Date();

  // Intento 1
  await processOutbox(db, now);
  let [row] = await db.select({ status: alertNotifications.status, attempts: alertNotifications.attempts })
    .from(alertNotifications).where(eq(alertNotifications.id, notif.id));
  assert.equal(row?.status, 'pending');
  assert.equal(row?.attempts, 1);

  // Forzar next_attempt_at al pasado para el intento 2
  await db.update(alertNotifications)
    .set({ nextAttemptAt: new Date(now.getTime() - 1000) })
    .where(eq(alertNotifications.id, notif.id));

  await processOutbox(db, now);
  [row] = await db.select({ status: alertNotifications.status, attempts: alertNotifications.attempts })
    .from(alertNotifications).where(eq(alertNotifications.id, notif.id));
  assert.equal(row?.status, 'pending');
  assert.equal(row?.attempts, 2);

  // Forzar next_attempt_at al pasado para el intento 3
  await db.update(alertNotifications)
    .set({ nextAttemptAt: new Date(now.getTime() - 1000) })
    .where(eq(alertNotifications.id, notif.id));

  await processOutbox(db, now);
  [row] = await db.select({ status: alertNotifications.status, attempts: alertNotifications.attempts })
    .from(alertNotifications).where(eq(alertNotifications.id, notif.id));
  assert.equal(row?.status, 'failed', 'tras 3 fallos debe quedar como failed');
  assert.equal(row?.attempts, 3);

  // Limpiar
  await db.delete(alertNotifications).where(eq(alertNotifications.id, notif.id));
  await db.update(orgAlertConfig)
    .set({ webhookUrl: null })
    .where(eq(orgAlertConfig.orgId, testOrgId));
});

test('bandeja: notificación futura no se procesa hasta su momento', async () => {
  const future = new Date(Date.now() + 60_000);
  const [notif] = await db.insert(alertNotifications).values({
    alertId:       null,
    orgId:         testOrgId,
    kind:          'opened',
    channel:       'email',
    status:        'pending',
    attempts:      0,
    nextAttemptAt: future,
    payload:       sampleAlertPayload(),
  }).returning({ id: alertNotifications.id });

  const result = await processOutbox(db, new Date());
  // La notificación futura no debe haberse procesado
  const [row] = await db.select({ status: alertNotifications.status })
    .from(alertNotifications).where(eq(alertNotifications.id, notif.id));
  assert.equal(row?.status, 'pending', 'notificación futura debe seguir pendiente');

  await db.delete(alertNotifications).where(eq(alertNotifications.id, notif.id));
  void result; // consumed to avoid unused warning
});
