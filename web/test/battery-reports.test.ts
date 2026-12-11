/**
 * Tests de integración: ingesta de daily + battery_daily_readings.
 * Requiere DATABASE_URL y servidor Next.js en BASE_URL.
 * Ejecutar: npm run test:battery-reports
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq } from 'drizzle-orm';
import * as schema from '../src/db/schema.js';
import { sha256hex, generateDeviceSecret, generateEnrollmentToken, tokenPrefix } from '../src/lib/crypto.js';
import batOkFixture      from './fixtures/daily-battery-ok.json'      assert { type: 'json' };
import batAbsentFixture  from './fixtures/daily-battery-absent.json'  assert { type: 'json' };
import noBatteryFixture  from './fixtures/daily-no-batteries.json'    assert { type: 'json' };

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000';
const skip = !process.env.DATABASE_URL
  ? 'requiere DATABASE_URL (ejecuta con npm run test:battery-reports)'
  : false;

let pgClient: ReturnType<typeof postgres>;
let db: ReturnType<typeof drizzle<typeof schema>>;

let orgId: string;
let deviceId: string;
let secret: string;

before(async () => {
  if (skip) return;
  pgClient = postgres(process.env.DATABASE_URL!);
  db = drizzle(pgClient, { schema });

  const [org] = await db.insert(schema.organizations).values({
    name: `Test-BatReports-${Date.now()}`,
    slug: `test-bat-${randomUUID().slice(0, 8)}`,
  }).returning();
  orgId = org.id;

  const rawToken  = generateEnrollmentToken();
  const tokenHash = sha256hex(rawToken);
  const tokenPfx  = tokenPrefix(rawToken);
  const [tok] = await db.insert(schema.enrollmentTokens).values({
    organizationId: orgId, tokenHash, tokenPrefix: tokenPfx, label: 'test',
  }).returning();

  secret = generateDeviceSecret();
  const credHash = sha256hex(secret);
  const [dev] = await db.insert(schema.devices).values({
    organizationId: orgId,
    hostname:       `test-bat-${randomUUID().slice(0, 6)}`,
    credentialHash: credHash,
    status:         'active',
    enrollmentTokenId: tok.id,
  }).returning();
  deviceId = dev.id;
});

after(async () => {
  if (skip || !pgClient) return;
  await db.delete(schema.batteryDailyReadings).where(eq(schema.batteryDailyReadings.organizationId, orgId));
  await db.delete(schema.dailyReports).where(eq(schema.dailyReports.organizationId, orgId));
  await db.delete(schema.deviceCurrentState).where(eq(schema.deviceCurrentState.organizationId, orgId));
  await db.delete(schema.agentEvents).where(eq(schema.agentEvents.organizationId, orgId));
  await db.delete(schema.devices).where(eq(schema.devices.organizationId, orgId));
  await db.delete(schema.enrollmentTokens).where(eq(schema.enrollmentTokens.organizationId, orgId));
  await db.delete(schema.organizations).where(eq(schema.organizations.id, orgId));
  await pgClient.end();
});

async function sendReport(payload: unknown): Promise<Response> {
  return fetch(`${BASE_URL}/v1/reports`, {
    method:  'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${secret}` },
    body: JSON.stringify(payload),
  });
}

// ---------------------------------------------------------------------------
describe('batteries.status = ok', { skip }, () => {
  test('POST /v1/reports → 200', async () => {
    const res = await sendReport(batOkFixture);
    assert.equal(res.status, 200, await res.text());
  });

  test('se crea una fila en battery_daily_readings', async () => {
    const rows = await db.select().from(schema.batteryDailyReadings)
      .where(eq(schema.batteryDailyReadings.deviceId, deviceId));
    assert.ok(rows.length >= 1, 'se esperaba al menos 1 fila en battery_daily_readings');
  });

  test('la fila tiene los campos correctos', async () => {
    const rows = await db.select().from(schema.batteryDailyReadings)
      .where(eq(schema.batteryDailyReadings.deviceId, deviceId));
    const row = rows[0]!;
    assert.equal(row.name, 'Batería 0');
    assert.equal(row.manufacturer, 'SMP');
    assert.equal(row.chargingStatus, 'ac');
    assert.deepEqual(row.designCapacityMwh,     { value: 60000, status: 'ok' });
    assert.deepEqual(row.fullChargeCapacityMwh, { value: 55000, status: 'ok' });
    assert.equal(row.possibleReplacement, false);
  });

  test('deviceCurrentState.batteries se actualiza', async () => {
    const rows = await db.select({ batteries: schema.deviceCurrentState.batteries })
      .from(schema.deviceCurrentState)
      .where(eq(schema.deviceCurrentState.deviceId, deviceId));
    assert.ok(rows.length === 1);
    const bats = rows[0]!.batteries as { status: string; items?: unknown[] };
    assert.equal(bats.status, 'ok');
    assert.ok(Array.isArray(bats.items) && bats.items.length === 1);
  });
});

// ---------------------------------------------------------------------------
describe('batteries.status = absent', { skip }, () => {
  test('POST /v1/reports absent → 200', async () => {
    const res = await sendReport(batAbsentFixture);
    assert.equal(res.status, 200, await res.text());
  });

  test('no se crea nueva fila en battery_daily_readings (sigue habiendo 1 de antes)', async () => {
    const rows = await db.select().from(schema.batteryDailyReadings)
      .where(eq(schema.batteryDailyReadings.deviceId, deviceId));
    assert.equal(rows.length, 1, 'no deben crearse filas para absent');
  });

  test('deviceCurrentState.batteries.status = absent', async () => {
    const rows = await db.select({ batteries: schema.deviceCurrentState.batteries })
      .from(schema.deviceCurrentState)
      .where(eq(schema.deviceCurrentState.deviceId, deviceId));
    const bats = rows[0]!.batteries as { status: string };
    assert.equal(bats.status, 'absent');
  });
});

// ---------------------------------------------------------------------------
describe('daily sin bloque batteries (agente antiguo)', { skip }, () => {
  test('POST /v1/reports sin batteries → 200', async () => {
    const res = await sendReport(noBatteryFixture);
    assert.equal(res.status, 200, await res.text());
  });

  test('battery_daily_readings sigue con 1 fila (no se toca)', async () => {
    const rows = await db.select().from(schema.batteryDailyReadings)
      .where(eq(schema.batteryDailyReadings.deviceId, deviceId));
    assert.equal(rows.length, 1, 'el agente antiguo no debe tocar battery_daily_readings');
  });

  test('deviceCurrentState.batteries se conserva (COALESCE)', async () => {
    const rows = await db.select({ batteries: schema.deviceCurrentState.batteries })
      .from(schema.deviceCurrentState)
      .where(eq(schema.deviceCurrentState.deviceId, deviceId));
    // El valor debe ser absent (el último que se envió), no null
    const bats = rows[0]!.batteries as { status: string } | null;
    assert.ok(bats !== null, 'batteries no debe ser null tras COALESCE');
    assert.equal(bats.status, 'absent');
  });
});
