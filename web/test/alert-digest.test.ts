/**
 * Tests de integración del resumen diario.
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
import { enqueueDigests, processOutbox } from '../src/lib/alert-outbox';
import type { DigestEmailPayload } from '../src/lib/alert-mailer';

const pgClient = postgres(process.env.DATABASE_URL!, { max: 2 });
const db       = drizzle(pgClient, { schema });

let testOrgId    = '';
let testClientId = '';
let testDeviceId = '';

const TEST_TAG = 'DIGEST_TEST_' + Date.now();

async function cleanupTest() {
  if (!testOrgId) return;
  await db.delete(alertNotifications).where(eq(alertNotifications.orgId, testOrgId)).catch(() => {});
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
    slug: 'test-dg-' + Date.now(),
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
    hostname:       'TEST-DIGEST',
    status:         'active',
    credentialHash: 'testhash_dg',
    lastSeenAt:     new Date(),
  }).returning({ id: devices.id });
  testDeviceId = device.id;

  await db.insert(orgAlertConfig).values({
    orgId:            testOrgId,
    emailRecipients:  ['test-digest@guaitiq.dev'],
    alertsInitializedAt: new Date(),
  }).onConflictDoUpdate({
    target: orgAlertConfig.orgId,
    set:    { emailRecipients: ['test-digest@guaitiq.dev'] },
  });
});

after(async () => {
  await cleanupTest();
  await pgClient.end();
});

// ---------------------------------------------------------------------------

test('digest: contenido incluye críticas abiertas, avisos y anotadas', async () => {
  const now = new Date();

  // Insertar alertas de prueba directamente
  await db.insert(alertsTable).values([
    {
      orgId: testOrgId, deviceId: testDeviceId,
      type: 'volume', subject: 'C:', severity: 'critico', status: 'open',
      openedAt: now, metadata: { detail: '2 % libre' },
    },
    {
      orgId: testOrgId, deviceId: testDeviceId,
      type: 'antivirus', subject: '', severity: 'aviso', status: 'open',
      openedAt: now, metadata: { detail: 'Antivirus desactivado' },
    },
    {
      orgId: testOrgId, deviceId: testDeviceId,
      type: 'update', subject: '', severity: 'aviso', status: 'annotated',
      openedAt: new Date(now.getTime() - 86_400_000), metadata: { detail: 'Actualizaciones pendientes' },
    },
  ]);

  const enqueued = await enqueueDigests(db, now, { forceAll: true });
  assert.ok(enqueued >= 1, `debe encolar al menos 1 resumen, enqueued=${enqueued}`);

  // Cargar la notificación de digest insertada
  const [notif] = await db.select()
    .from(alertNotifications)
    .where(and(
      eq(alertNotifications.orgId, testOrgId),
      eq(alertNotifications.kind, 'digest'),
      eq(alertNotifications.status, 'pending'),
    ))
    .orderBy(alertNotifications.createdAt)
    .limit(1);

  assert.ok(notif, 'debe existir una notificación de digest pendiente');

  const payload = notif.payload as unknown as DigestEmailPayload;
  assert.ok(payload.criticalCount >= 1, 'debe incluir la alerta crítica');
  assert.ok(payload.warningCount >= 1,  'debe incluir el aviso abierto');
  assert.ok(payload.annotatedCount >= 1, 'debe contar la alerta anotada');
  assert.ok(payload.clients.length >= 1, 'debe haber al menos un cliente agrupado');
  const allAlerts = payload.clients.flatMap(c => c.devices.flatMap(d => d.alerts));
  assert.ok(allAlerts.length >= 2,       'debe incluir las alertas abiertas');
  assert.ok(allAlerts.every(a => typeof a.text === 'string' && a.text.length > 0), 'cada alerta debe tener texto legible');
  assert.ok(payload.orgName.length > 0,  'debe incluir el nombre de la org');
  assert.ok(payload.date.length > 0,     'debe incluir la fecha');

  // Limpiar
  await db.delete(alertNotifications).where(eq(alertNotifications.orgId, testOrgId));
  await db.delete(alertsTable).where(eq(alertsTable.deviceId, testDeviceId));
});

test('digest: no se envía dos veces el mismo día', async () => {
  // Poner lastDigestSentDate = hoy (en zona Europe/Madrid)
  const todayStr = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());

  await db.update(orgAlertConfig)
    .set({ lastDigestSentDate: todayStr })
    .where(eq(orgAlertConfig.orgId, testOrgId));

  // Insertar una alerta para que haya contenido
  await db.insert(alertsTable).values({
    orgId: testOrgId, deviceId: testDeviceId,
    type: 'volume', subject: 'D:', severity: 'critico', status: 'open',
    openedAt: new Date(), metadata: { detail: '1 % libre' },
  });

  const enqueued = await enqueueDigests(db, new Date());
  assert.equal(enqueued, 0, 'no debe encolar si ya se envió hoy');

  // Limpiar
  await db.delete(alertNotifications).where(eq(alertNotifications.orgId, testOrgId));
  await db.delete(alertsTable).where(eq(alertsTable.deviceId, testDeviceId));
});

test('digest: agrupación correcta por tres clientes distintos', async () => {
  const now = new Date();
  const TAG = TEST_TAG + '_3cli';

  // Crear 3 clientes con sus dispositivos y alertas en la misma org
  const clientNames = ['Cliente-A', 'Cliente-B', 'Cliente-C'];
  const clientIds: string[] = [];
  const devIds: string[] = [];

  for (const name of clientNames) {
    const [cli] = await db.insert(clients).values({
      organizationId: testOrgId, name: TAG + '_' + name,
    }).returning({ id: clients.id });
    clientIds.push(cli.id);

    const [dev] = await db.insert(devices).values({
      organizationId: testOrgId,
      clientId:       cli.id,
      hostname:       'HOST-' + name,
      status:         'active',
      credentialHash: 'hash_' + name,
      lastSeenAt:     new Date(),
    }).returning({ id: devices.id });
    devIds.push(dev.id);

    await db.insert(alertsTable).values({
      orgId: testOrgId, deviceId: dev.id,
      type: 'no_report', subject: '', severity: 'critico', status: 'open',
      openedAt: now, metadata: { detail: 'Sin contacto conocido' },
    });
  }

  const enqueued = await enqueueDigests(db, now, { forceAll: true });
  assert.ok(enqueued >= 1);

  const [notif] = await db.select()
    .from(alertNotifications)
    .where(and(
      eq(alertNotifications.orgId, testOrgId),
      eq(alertNotifications.kind, 'digest'),
      eq(alertNotifications.status, 'pending'),
    ))
    .orderBy(alertNotifications.createdAt)
    .limit(1);

  assert.ok(notif);
  const payload = notif.payload as unknown as import('../src/lib/alert-mailer').DigestEmailPayload;

  // Cada cliente debe aparecer como grupo separado
  for (let i = 0; i < 3; i++) {
    const name    = TAG + '_' + clientNames[i];
    const group   = payload.clients.find(c => c.clientName === name);
    assert.ok(group, `cliente ${clientNames[i]} debe aparecer en el digest`);
    const hosts   = group!.devices.map(d => d.hostname);
    assert.ok(hosts.includes('HOST-' + clientNames[i]),
      `HOST-${clientNames[i]} debe estar bajo su propio cliente, no bajo otro`);
    // Verificar que NO aparece bajo los otros clientes
    for (let j = 0; j < 3; j++) {
      if (j === i) continue;
      const other = payload.clients.find(c => c.clientName === TAG + '_' + clientNames[j]);
      if (other) {
        const otherHosts = other.devices.map(d => d.hostname);
        assert.ok(!otherHosts.includes('HOST-' + clientNames[i]),
          `HOST-${clientNames[i]} no debe aparecer bajo cliente ${clientNames[j]}`);
      }
    }
  }

  // Limpiar
  await db.delete(alertNotifications).where(eq(alertNotifications.orgId, testOrgId));
  await db.delete(alertsTable).where(inArray(alertsTable.deviceId, devIds));
  await db.delete(devices).where(inArray(devices.id, devIds));
  await db.delete(clients).where(inArray(clients.id, clientIds));
});

test('digest: processOutbox envía el digest encolado (modo dev → consola)', async () => {
  const now = new Date();

  await db.insert(alertsTable).values({
    orgId: testOrgId, deviceId: testDeviceId,
    type: 'no_report', subject: '', severity: 'critico', status: 'open',
    openedAt: now, metadata: { detail: 'Sin contacto conocido' },
  });

  const enqueued = await enqueueDigests(db, now, { forceAll: true });
  assert.ok(enqueued >= 1);

  const result = await processOutbox(db, now);
  assert.ok(result.sent >= 1, 'debe haber enviado al menos 1 digest');

  // Verificar que la notificación queda como 'sent'
  const [notif] = await db.select({ status: alertNotifications.status })
    .from(alertNotifications)
    .where(and(
      eq(alertNotifications.orgId, testOrgId),
      eq(alertNotifications.kind, 'digest'),
    ))
    .orderBy(alertNotifications.createdAt)
    .limit(1);
  assert.equal(notif?.status, 'sent');

  // Limpiar
  await db.delete(alertNotifications).where(eq(alertNotifications.orgId, testOrgId));
  await db.delete(alertsTable).where(eq(alertsTable.deviceId, testDeviceId));
});
