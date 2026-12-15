/**
 * Test: /v1/enroll rechaza altas nuevas cuando la org ha alcanzado max_devices.
 * Las reinstalaciones (mismo smbios_uuid) no cuentan contra el límite.
 *
 * Requiere DATABASE_URL y servidor en localhost:3000:
 *   npm run test:enroll-max-devices
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq, inArray } from 'drizzle-orm';
import * as schema from '../src/db/schema.js';
import {
  sha256hex,
  generateEnrollmentToken,
  tokenPrefix,
} from '../src/lib/crypto.js';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000';
const skip     = !process.env.DATABASE_URL
  ? 'requiere DATABASE_URL (ejecuta con npm run test:enroll-max-devices)'
  : false;

const sql = process.env.DATABASE_URL ? postgres(process.env.DATABASE_URL) : null as never;
const db  = sql ? drizzle(sql, { schema }) : null as never;

const SMBIOS_A = `test-max-smbios-a-${randomUUID()}`;
const SMBIOS_B = `test-max-smbios-b-${randomUUID()}`;

let orgId    = '';
let tokenRaw = '';

const cleanup = { devices: [] as string[], orgs: [] as string[] };

before(async () => {
  if (skip) return;

  // Org con límite de 1 equipo
  const [org] = await db.insert(schema.organizations).values({
    name:       '__test_max_devices__',
    slug:       `test-max-devices-${Date.now()}`,
    maxDevices: 1,
  }).returning();
  orgId = org.id;
  cleanup.orgs.push(org.id);

  const raw = generateEnrollmentToken();
  tokenRaw  = raw;
  await db.insert(schema.enrollmentTokens).values({
    organizationId: orgId,
    tokenHash:      sha256hex(raw),
    tokenPrefix:    tokenPrefix(raw),
    label:          'token-max-devices-test',
  });
});

after(async () => {
  if (skip || !sql) return;
  const devIds = cleanup.devices;
  if (devIds.length) {
    await db.delete(schema.deviceCurrentState).where(inArray(schema.deviceCurrentState.deviceId, devIds));
    await db.delete(schema.agentEvents).where(inArray(schema.agentEvents.deviceId, devIds));
    await db.delete(schema.devices).where(inArray(schema.devices.id, devIds));
  }
  await db.delete(schema.enrollmentTokens).where(eq(schema.enrollmentTokens.organizationId, orgId));
  if (cleanup.orgs.length) {
    await db.delete(schema.organizations).where(inArray(schema.organizations.id, cleanup.orgs));
  }
  await sql.end({ timeout: 5 });
});

describe('enroll max_devices', { skip: skip || false }, () => {

  it('primer alta: 200 OK', async () => {
    const res = await fetch(`${BASE_URL}/v1/enroll`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        enrollment_token:  tokenRaw,
        hostname:          'pc-test-1',
        hardware_id:       { smbios_uuid: SMBIOS_A },
        agent_version:     '0.0.1-test',
      }),
    });
    assert.equal(res.status, 200, `esperado 200, got ${res.status}`);
    const body = await res.json();
    assert.ok(body.device_id, 'falta device_id');
    cleanup.devices.push(body.device_id);
  });

  it('segunda alta con smbios distinto: 403 límite alcanzado', async () => {
    const res = await fetch(`${BASE_URL}/v1/enroll`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        enrollment_token:  tokenRaw,
        hostname:          'pc-test-2',
        hardware_id:       { smbios_uuid: SMBIOS_B },
        agent_version:     '0.0.1-test',
      }),
    });
    assert.equal(res.status, 403, `esperado 403, got ${res.status}`);
    const body = await res.json();
    assert.ok(typeof body.error === 'string' && body.error.length > 0, 'falta mensaje de error');
  });

  it('reinstalación del equipo ya registrado (mismo smbios): 200 OK', async () => {
    const res = await fetch(`${BASE_URL}/v1/enroll`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        enrollment_token:  tokenRaw,
        hostname:          'pc-test-1-reinstalado',
        hardware_id:       { smbios_uuid: SMBIOS_A },
        agent_version:     '0.0.2-test',
      }),
    });
    assert.equal(res.status, 200, `esperado 200 en reinstalación, got ${res.status}`);
  });

});
