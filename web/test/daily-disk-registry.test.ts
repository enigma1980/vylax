/**
 * Tests de integración: ingesta de daily + physical_disk_registry.
 * Requiere DATABASE_URL y servidor Next.js en BASE_URL.
 * Ejecutar: npm run test:disk-registry
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq, and, desc } from 'drizzle-orm';
import * as schema from '../src/db/schema.js';
import { sha256hex, generateDeviceSecret, generateEnrollmentToken, tokenPrefix } from '../src/lib/crypto.js';
import rstFixture  from './fixtures/daily-intel-rst.json' assert { type: 'json' };
import msftFixture from './fixtures/daily-msft.json'      assert { type: 'json' };
import corruptFixture from './fixtures/daily-corrupt.json' assert { type: 'json' };

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000';
const skip = !process.env.DATABASE_URL
  ? 'requiere DATABASE_URL (ejecuta con npm run test:disk-registry)'
  : false;

let pgClient: ReturnType<typeof postgres>;
let db: ReturnType<typeof drizzle<typeof schema>>;

// Org A y org B para aislamiento
let orgIdA: string;
let orgIdB: string;
let deviceIdA: string;
let deviceIdB: string;
let secretA: string;
let secretB: string;

before(async () => {
  if (skip) return;
  pgClient = postgres(process.env.DATABASE_URL!);
  db = drizzle(pgClient, { schema });

  // Org A
  const [orgA] = await db.insert(schema.organizations).values({
    name: `Test-DiskReg-A-${Date.now()}`,
    slug: `test-diskreg-a-${randomUUID().slice(0, 8)}`,
  }).returning();
  orgIdA = orgA.id;

  // Org B
  const [orgB] = await db.insert(schema.organizations).values({
    name: `Test-DiskReg-B-${Date.now()}`,
    slug: `test-diskreg-b-${randomUUID().slice(0, 8)}`,
  }).returning();
  orgIdB = orgB.id;

  async function makeDevice(orgId: string): Promise<{ deviceId: string; secret: string }> {
    const rawToken  = generateEnrollmentToken();
    const tokenHash = sha256hex(rawToken);
    const tokenPfx  = tokenPrefix(rawToken);
    const [tok] = await db.insert(schema.enrollmentTokens).values({
      organizationId: orgId, tokenHash, tokenPrefix: tokenPfx, label: 'test',
    }).returning();

    const secret   = generateDeviceSecret();
    const credHash = sha256hex(secret);
    const [dev] = await db.insert(schema.devices).values({
      organizationId: orgId,
      hostname:       `test-host-${randomUUID().slice(0, 6)}`,
      credentialHash: credHash,
      status:         'active',
      enrollmentTokenId: tok.id,
    }).returning();
    return { deviceId: dev.id, secret };
  }

  ({ deviceId: deviceIdA, secret: secretA } = await makeDevice(orgIdA));
  ({ deviceId: deviceIdB, secret: secretB } = await makeDevice(orgIdB));
});

after(async () => {
  if (skip || !pgClient) return;
  // Limpiar datos de test
  for (const orgId of [orgIdA, orgIdB].filter(Boolean)) {
    const devIds = (await db.select({ id: schema.devices.id }).from(schema.devices)
      .where(eq(schema.devices.organizationId, orgId))).map(d => d.id);
    if (devIds.length > 0) {
      await db.delete(schema.diskDailyReadings).where(eq(schema.diskDailyReadings.organizationId, orgId));
      await db.delete(schema.physicalDiskRegistry).where(eq(schema.physicalDiskRegistry.organizationId, orgId));
      await db.delete(schema.dailyReports).where(eq(schema.dailyReports.organizationId, orgId));
      await db.delete(schema.deviceCurrentState).where(eq(schema.deviceCurrentState.organizationId, orgId));
      await db.delete(schema.agentEvents).where(eq(schema.agentEvents.organizationId, orgId));
      await db.delete(schema.devices).where(eq(schema.devices.organizationId, orgId));
    }
    await db.delete(schema.enrollmentTokens).where(eq(schema.enrollmentTokens.organizationId, orgId));
    await db.delete(schema.organizations).where(eq(schema.organizations.id, orgId));
  }
  await pgClient.end();
});

async function sendReport(secret: string, payload: unknown): Promise<Response> {
  return fetch(`${BASE_URL}/v1/reports`, {
    method:  'POST',
    headers: {
      'Content-Type':  'application/json',
      'Authorization': `Bearer ${secret}`,
    },
    body: JSON.stringify(payload),
  });
}

// ---------------------------------------------------------------------------
// Fixture Intel RST: ingesta correcta
// ---------------------------------------------------------------------------
describe('ingesta fixture Intel RST', { skip }, () => {
  test('POST /v1/reports → 200', async () => {
    const res = await sendReport(secretA, rstFixture);
    assert.equal(res.status, 200);
  });

  test('se crea un registro en physical_disk_registry', async () => {
    const rows = await db.select().from(schema.physicalDiskRegistry)
      .where(eq(schema.physicalDiskRegistry.organizationId, orgIdA));
    assert.equal(rows.length, 1);
    assert.equal(rows[0].serial, 'TEST-SERIAL-RST-01');
    assert.equal(rows[0].serialWindows, '0000_0000_0100_1234_5678_9ABC_DEF0_1234');
  });

  test('se crea una lectura en disk_daily_readings', async () => {
    const rows = await db.select().from(schema.diskDailyReadings)
      .where(eq(schema.diskDailyReadings.organizationId, orgIdA));
    assert.equal(rows.length, 1);
    assert.equal(rows[0].collectedDate, '2026-11-20');
    assert.equal(rows[0].health, 'Healthy');
  });
});

// ---------------------------------------------------------------------------
// Idempotencia: segunda ingesta no duplica
// ---------------------------------------------------------------------------
describe('idempotencia', { skip }, () => {
  test('segunda ingesta idéntica → sigue siendo 1 registro y 1 lectura', async () => {
    await sendReport(secretA, rstFixture);

    const regs = await db.select().from(schema.physicalDiskRegistry)
      .where(eq(schema.physicalDiskRegistry.organizationId, orgIdA));
    const reads = await db.select().from(schema.diskDailyReadings)
      .where(eq(schema.diskDailyReadings.organizationId, orgIdA));
    assert.equal(regs.length, 1);
    assert.equal(reads.length, 1);
  });
});

// ---------------------------------------------------------------------------
// Fusión: serial_windows solo → luego llega serial real
// ---------------------------------------------------------------------------
describe('fusión de registro provisional', { skip }, () => {
  let fusionDevId: string;
  let fusionSecret: string;

  before(async () => {
    if (skip) return;
    const { deviceId, secret } = await (async () => {
      const rawToken  = generateEnrollmentToken();
      const tokenHash = sha256hex(rawToken);
      const tokenPfx  = tokenPrefix(rawToken);
      const [tok] = await db.insert(schema.enrollmentTokens).values({
        organizationId: orgIdA, tokenHash, tokenPrefix: tokenPfx, label: 'fusion-test',
      }).returning();
      const secret   = generateDeviceSecret();
      const credHash = sha256hex(secret);
      const [dev] = await db.insert(schema.devices).values({
        organizationId: orgIdA,
        hostname:       'test-fusion',
        credentialHash: credHash,
        status:         'active',
        enrollmentTokenId: tok.id,
      }).returning();
      return { deviceId: dev.id, secret };
    })();
    fusionDevId = deviceId;
    fusionSecret = secret;
  });

  test('ingesta solo con serial_windows (sin serial real) → provisional', async () => {
    const payload = {
      schema_version: 12,
      agent_version: '1.0.0',
      sent_at: '2026-11-21T08:00:00Z',
      reports: [{
        type: 'daily',
        collected_at: '2026-11-21T08:00:00Z',
        physical_disks: [{
          serial_windows: 'FUSION_WIN_SERIAL',
          nvme_model: 'Test NVMe',
          health: 'Healthy',
          predict_failure: false,
          power_on_hours: { value: 100, status: 'ok' },
          smart_source: 'MSFT',
        }],
      }],
    };
    const res = await sendReport(fusionSecret, payload);
    assert.equal(res.status, 200);

    const regs = await db.select().from(schema.physicalDiskRegistry)
      .where(and(
        eq(schema.physicalDiskRegistry.organizationId, orgIdA),
        eq(schema.physicalDiskRegistry.serialWindows, 'FUSION_WIN_SERIAL'),
      ));
    assert.equal(regs.length, 1);
    assert.equal(regs[0].serial, null, 'serial real debe ser null en provisional');
  });

  test('ingesta con serial real + mismo serial_windows → fusión en un solo registro', async () => {
    const payload = {
      schema_version: 12,
      agent_version: '1.0.0',
      sent_at: '2026-11-22T08:00:00Z',
      reports: [{
        type: 'daily',
        collected_at: '2026-11-22T08:00:00Z',
        physical_disks: [{
          serial: 'FUSION-REAL-SERIAL-01',
          serial_windows: 'FUSION_WIN_SERIAL',
          nvme_model: 'Test NVMe',
          health: 'Healthy',
          predict_failure: false,
          power_on_hours: { value: 110, status: 'ok' },
          smart_source: 'Intel RST',
        }],
      }],
    };
    const res = await sendReport(fusionSecret, payload);
    assert.equal(res.status, 200);

    const regs = await db.select().from(schema.physicalDiskRegistry)
      .where(and(
        eq(schema.physicalDiskRegistry.organizationId, orgIdA),
        eq(schema.physicalDiskRegistry.serialWindows, 'FUSION_WIN_SERIAL'),
      ));
    assert.equal(regs.length, 1, 'debe haber exactamente un registro (fusionado)');
    assert.equal(regs[0].serial, 'FUSION-REAL-SERIAL-01', 'serial real incorporado tras fusión');

    const reads = await db.select().from(schema.diskDailyReadings)
      .where(eq(schema.diskDailyReadings.registryId, regs[0].id));
    assert.equal(reads.length, 2, 'ambas lecturas conservadas en el único registro');
  });
});

// ---------------------------------------------------------------------------
// Aislamiento de organización
// ---------------------------------------------------------------------------
describe('aislamiento de organización', { skip }, () => {
  test('mismo serial en dos organizaciones → dos registros distintos', async () => {
    const sharedSerial = 'SHARED-SERIAL-ISO-01';
    const payload = {
      schema_version: 12,
      agent_version: '1.0.0',
      sent_at: '2026-11-20T11:00:00Z',
      reports: [{
        type: 'daily',
        collected_at: '2026-11-20T11:00:00Z',
        physical_disks: [{
          serial: sharedSerial,
          serial_windows: 'SHARED_WIN_ISO',
          nvme_model: 'Shared Test Disk',
          health: 'Healthy',
          predict_failure: false,
          temperature_c: { value: 35, status: 'ok' },
          smart_source: 'test',
        }],
      }],
    };

    // Enviar a org A
    const resA = await sendReport(secretA, payload);
    assert.equal(resA.status, 200);

    // Enviar a org B
    const resB = await sendReport(secretB, payload);
    assert.equal(resB.status, 200);

    const regA = await db.select().from(schema.physicalDiskRegistry)
      .where(and(
        eq(schema.physicalDiskRegistry.organizationId, orgIdA),
        eq(schema.physicalDiskRegistry.serial, sharedSerial),
      ));
    const regB = await db.select().from(schema.physicalDiskRegistry)
      .where(and(
        eq(schema.physicalDiskRegistry.organizationId, orgIdB),
        eq(schema.physicalDiskRegistry.serial, sharedSerial),
      ));

    assert.equal(regA.length, 1);
    assert.equal(regB.length, 1);
    assert.notEqual(regA[0].id, regB[0].id, 'los registros deben ser distintos entre organizaciones');
  });
});

// ---------------------------------------------------------------------------
// Datos corruptos
// ---------------------------------------------------------------------------
describe('datos corruptos', { skip }, () => {
  test('POST con fixture corrupto → 200 (no excepción)', async () => {
    const res = await sendReport(secretA, corruptFixture);
    assert.equal(res.status, 200);
  });

  test('temperatura 9999 → guardada con status invalid', async () => {
    const rows = await db.select().from(schema.diskDailyReadings)
      .where(eq(schema.diskDailyReadings.organizationId, orgIdA))
      .orderBy(desc(schema.diskDailyReadings.createdAt))
      .limit(1);
    assert.ok(rows.length > 0);
    const temp = rows[0].temperatureC as { value: number; status: string } | null;
    assert.ok(temp != null, 'temperatureC no debe ser null');
    assert.equal(temp.status, 'invalid');
    assert.equal(temp.value, 9999);
  });

  test('critical_warning con status GARBAGE → invalid', async () => {
    const rows = await db.select().from(schema.diskDailyReadings)
      .where(eq(schema.diskDailyReadings.organizationId, orgIdA))
      .orderBy(desc(schema.diskDailyReadings.createdAt))
      .limit(1);
    const cw = rows[0].criticalWarning as { value: number; status: string } | null;
    assert.ok(cw != null);
    assert.equal(cw.status, 'invalid');
  });
});

// ---------------------------------------------------------------------------
// Disco sin serial válido → omitido del registro
// ---------------------------------------------------------------------------
describe('disco sin serial', { skip }, () => {
  test('disco con serial genérico y sin serial_windows → no crea registro', async () => {
    const countBefore = (await db.select().from(schema.physicalDiskRegistry)
      .where(eq(schema.physicalDiskRegistry.organizationId, orgIdA))).length;

    const payload = {
      schema_version: 12,
      agent_version: '1.0.0',
      sent_at: '2026-11-25T08:00:00Z',
      reports: [{
        type: 'daily',
        collected_at: '2026-11-25T08:00:00Z',
        physical_disks: [{
          serial: '0000000000',      // genérico
          serial_windows: '',        // genérico
          health: 'Healthy',
          predict_failure: false,
          temperature_c: { value: 35, status: 'ok' },
          smart_source: 'MSFT',
        }],
      }],
    };

    await sendReport(secretA, payload);

    const countAfter = (await db.select().from(schema.physicalDiskRegistry)
      .where(eq(schema.physicalDiskRegistry.organizationId, orgIdA))).length;
    assert.equal(countAfter, countBefore, 'no debe crearse ningún registro nuevo');
  });
});
