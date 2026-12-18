/**
 * Test de integración: /api/equipos/[deviceId]/maintenance
 *
 * Verifica permisos y aislamiento multiorganización.
 * Requiere DATABASE_URL y servidor en http://localhost:3000.
 *   npm run test:maintenance
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, createHash } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq } from 'drizzle-orm';
import * as schema from '../src/db/schema.js';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000';

const sql = postgres(process.env.DATABASE_URL!);
const db  = drizzle(sql, { schema });

function hashToken(t: string) { return createHash('sha256').update(t).digest('hex'); }
function makeToken()          { return randomBytes(32).toString('base64url'); }
function auth(tok: string)    { return { Cookie: `session_token=${tok}` }; }

const ids = { orgA: '', orgB: '', deviceA: '', deviceB: '' };
let sessAdminA = '', sessTechA = '', sessAdminB = '';

before(async () => {
  const now  = new Date();
  const exp  = new Date(now.getTime() + 2 * 60 * 60 * 1000);
  const fake = 'test-no-login';
  const ts   = Date.now();

  const [orgA] = await db.insert(schema.organizations).values({ name: '__test_maint_orgA__', slug: `maint-a-${ts}` }).returning();
  const [orgB] = await db.insert(schema.organizations).values({ name: '__test_maint_orgB__', slug: `maint-b-${ts}` }).returning();
  ids.orgA = orgA.id; ids.orgB = orgB.id;

  const [clientA] = await db.insert(schema.clients).values({ organizationId: orgA.id, name: `maint_cl_A_${ts}` }).returning();
  const [clientB] = await db.insert(schema.clients).values({ organizationId: orgB.id, name: `maint_cl_B_${ts}` }).returning();

  const [devA] = await db.insert(schema.devices).values({
    organizationId: orgA.id, clientId: clientA.id, hostname: 'MAINT-A',
    status: 'active', credentialHash: `maint_cred_a_${ts}`,
  }).returning();
  const [devB] = await db.insert(schema.devices).values({
    organizationId: orgB.id, clientId: clientB.id, hostname: 'MAINT-B',
    status: 'active', credentialHash: `maint_cred_b_${ts}`,
  }).returning();
  ids.deviceA = devA.id; ids.deviceB = devB.id;

  const [adminA] = await db.insert(schema.users).values({ email: `test-maint-admin-a-${ts}@test.invalid`, passwordHash: fake }).returning();
  const [techA]  = await db.insert(schema.users).values({ email: `test-maint-tech-a-${ts}@test.invalid`,  passwordHash: fake }).returning();
  const [adminB] = await db.insert(schema.users).values({ email: `test-maint-admin-b-${ts}@test.invalid`, passwordHash: fake }).returning();

  await db.insert(schema.userOrganizations).values([
    { userId: adminA.id, orgId: orgA.id, role: 'admin',   active: true },
    { userId: techA.id,  orgId: orgA.id, role: 'tecnico', active: true },
    { userId: adminB.id, orgId: orgB.id, role: 'admin',   active: true },
  ]);

  const tokA1 = makeToken(), tokA2 = makeToken(), tokB1 = makeToken();
  await db.insert(schema.sessions).values([
    { tokenHash: hashToken(tokA1), userId: adminA.id, orgId: orgA.id, expiresAt: exp, lastActiveAt: now },
    { tokenHash: hashToken(tokA2), userId: techA.id,  orgId: orgA.id, expiresAt: exp, lastActiveAt: now },
    { tokenHash: hashToken(tokB1), userId: adminB.id, orgId: orgB.id, expiresAt: exp, lastActiveAt: now },
  ]);
  sessAdminA = tokA1; sessTechA = tokA2; sessAdminB = tokB1;
});

after(async () => {
  for (const orgId of [ids.orgA, ids.orgB]) {
    if (!orgId) continue;
    await db.delete(schema.maintenanceWindows).where(eq(schema.maintenanceWindows.orgId, orgId)).catch(() => {});
    await db.delete(schema.sessions).where(eq(schema.sessions.orgId, orgId)).catch(() => {});
    await db.delete(schema.userOrganizations).where(eq(schema.userOrganizations.orgId, orgId)).catch(() => {});
  }
  for (const devId of [ids.deviceA, ids.deviceB]) {
    if (!devId) continue;
    await db.delete(schema.devices).where(eq(schema.devices.id, devId)).catch(() => {});
  }
  await db.delete(schema.clients).where(eq(schema.clients.organizationId, ids.orgA)).catch(() => {});
  await db.delete(schema.clients).where(eq(schema.clients.organizationId, ids.orgB)).catch(() => {});
  await db.delete(schema.organizations).where(eq(schema.organizations.id, ids.orgA)).catch(() => {});
  await db.delete(schema.organizations).where(eq(schema.organizations.id, ids.orgB)).catch(() => {});
  await sql.end();
});

test('POST maintenance: sin sesión → 401', async () => {
  const res = await fetch(`${BASE_URL}/api/equipos/${ids.deviceA}/maintenance`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ durationHours: 1 }),
  });
  assert.equal(res.status, 401);
});

test('POST maintenance: técnico → 403', async () => {
  const res = await fetch(`${BASE_URL}/api/equipos/${ids.deviceA}/maintenance`, {
    method: 'POST',
    headers: { ...auth(sessTechA), 'Content-Type': 'application/json' },
    body: JSON.stringify({ durationHours: 1 }),
  });
  assert.equal(res.status, 403);
});

test('POST maintenance: admin puede activar → 200', async () => {
  const res = await fetch(`${BASE_URL}/api/equipos/${ids.deviceA}/maintenance`, {
    method: 'POST',
    headers: { ...auth(sessAdminA), 'Content-Type': 'application/json' },
    body: JSON.stringify({ durationHours: 2, reason: 'Test mantenimiento' }),
  });
  assert.equal(res.status, 200);
  const body = await res.json() as { id: string; endsAt: string };
  assert.ok(body.id);
  assert.ok(body.endsAt);
  const endsAt = new Date(body.endsAt);
  const diff   = endsAt.getTime() - Date.now();
  assert.ok(diff > 1_700_000 && diff < 7_300_000, `endsAt debe ser ~2h desde ahora: diff=${diff}`);
});

test('GET maintenance: retorna mantenimiento activo', async () => {
  const res  = await fetch(`${BASE_URL}/api/equipos/${ids.deviceA}/maintenance`, { headers: auth(sessAdminA) });
  assert.equal(res.status, 200);
  const body = await res.json() as { active: { endsAt: string; reason: string | null } | null };
  assert.ok(body.active, 'debe haber un mantenimiento activo');
  assert.ok(body.active.endsAt);
});

test('DELETE maintenance: técnico → 403', async () => {
  const res = await fetch(`${BASE_URL}/api/equipos/${ids.deviceA}/maintenance`, {
    method: 'DELETE',
    headers: auth(sessTechA),
  });
  assert.equal(res.status, 403);
});

test('DELETE maintenance: admin puede terminar antes → 200', async () => {
  const res = await fetch(`${BASE_URL}/api/equipos/${ids.deviceA}/maintenance`, {
    method: 'DELETE',
    headers: auth(sessAdminA),
  });
  assert.equal(res.status, 200);
  const body = await res.json() as { ok: boolean };
  assert.equal(body.ok, true);

  // Ya no hay mantenimiento activo
  const get  = await fetch(`${BASE_URL}/api/equipos/${ids.deviceA}/maintenance`, { headers: auth(sessAdminA) });
  const cfg  = await get.json() as { active: null };
  assert.equal(cfg.active, null, 'no debe quedar mantenimiento activo');
});

test('POST maintenance: admin orgB no puede acceder a dispositivo de orgA → 404', async () => {
  const res = await fetch(`${BASE_URL}/api/equipos/${ids.deviceA}/maintenance`, {
    method: 'POST',
    headers: { ...auth(sessAdminB), 'Content-Type': 'application/json' },
    body: JSON.stringify({ durationHours: 1 }),
  });
  assert.equal(res.status, 404, 'cross-org debe devolver 404');
});
