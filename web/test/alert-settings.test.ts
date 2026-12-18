/**
 * Test de integración: /api/ajustes/alertas y /api/ajustes/alertas/webhook-test
 *
 * Verifica permisos y aislamiento multiorganización.
 * Requiere DATABASE_URL y servidor en http://localhost:3000.
 *   npm run test:alert-settings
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

const ids = { orgA: '', orgB: '', adminA: '', techA: '' };
let sessAdminA = '', sessTechA = '', sessAdminB = '';

before(async () => {
  const now = new Date();
  const exp = new Date(now.getTime() + 2 * 60 * 60 * 1000);
  const fake = 'test-no-login';

  const [orgA] = await db.insert(schema.organizations).values({ name: '__test_alert_cfg_orgA__', slug: `alcfg-a-${Date.now()}` }).returning();
  const [orgB] = await db.insert(schema.organizations).values({ name: '__test_alert_cfg_orgB__', slug: `alcfg-b-${Date.now()}` }).returning();
  ids.orgA = orgA.id; ids.orgB = orgB.id;

  const [adminA] = await db.insert(schema.users).values({ email: `test-alcfg-admin-a-${Date.now()}@test.invalid`, passwordHash: fake }).returning();
  const [techA]  = await db.insert(schema.users).values({ email: `test-alcfg-tech-a-${Date.now()}@test.invalid`,  passwordHash: fake }).returning();
  const [adminB] = await db.insert(schema.users).values({ email: `test-alcfg-admin-b-${Date.now()}@test.invalid`, passwordHash: fake }).returning();
  ids.adminA = adminA.id; ids.techA = techA.id;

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
    await db.delete(schema.orgAlertConfig).where(eq(schema.orgAlertConfig.orgId, orgId)).catch(() => {});
    await db.delete(schema.sessions).where(eq(schema.sessions.orgId, orgId)).catch(() => {});
    await db.delete(schema.userOrganizations).where(eq(schema.userOrganizations.orgId, orgId)).catch(() => {});
  }
  for (const userId of [ids.adminA, ids.techA]) {
    if (!userId) continue;
    await db.delete(schema.users).where(eq(schema.users.id, userId)).catch(() => {});
  }
  await db.delete(schema.organizations).where(eq(schema.organizations.id, ids.orgA)).catch(() => {});
  await db.delete(schema.organizations).where(eq(schema.organizations.id, ids.orgB)).catch(() => {});
  await sql.end();
});

test('GET /api/ajustes/alertas: sin sesión → 401', async () => {
  const res = await fetch(`${BASE_URL}/api/ajustes/alertas`);
  assert.equal(res.status, 401);
});

test('GET /api/ajustes/alertas: técnico puede leer → 200', async () => {
  const res = await fetch(`${BASE_URL}/api/ajustes/alertas`, { headers: auth(sessTechA) });
  assert.equal(res.status, 200);
  const body = await res.json() as { emailRecipients: unknown; digestHour: unknown };
  assert.ok(Array.isArray(body.emailRecipients));
  assert.ok(typeof body.digestHour === 'number');
});

test('PATCH /api/ajustes/alertas: técnico → 403', async () => {
  const res = await fetch(`${BASE_URL}/api/ajustes/alertas`, {
    method: 'PATCH',
    headers: { ...auth(sessTechA), 'Content-Type': 'application/json' },
    body: JSON.stringify({ digestHour: 9 }),
  });
  assert.equal(res.status, 403);
});

test('PATCH /api/ajustes/alertas: admin puede actualizar → 200', async () => {
  const res = await fetch(`${BASE_URL}/api/ajustes/alertas`, {
    method: 'PATCH',
    headers: { ...auth(sessAdminA), 'Content-Type': 'application/json' },
    body: JSON.stringify({ emailRecipients: ['test@example.com'], digestHour: 7 }),
  });
  assert.equal(res.status, 200);
  const body = await res.json() as { ok: boolean };
  assert.equal(body.ok, true);

  // Verificar que se guardó
  const get = await fetch(`${BASE_URL}/api/ajustes/alertas`, { headers: auth(sessAdminA) });
  const cfg = await get.json() as { emailRecipients: string[]; digestHour: number };
  assert.deepEqual(cfg.emailRecipients, ['test@example.com']);
  assert.equal(cfg.digestHour, 7);
});

test('PATCH /api/ajustes/alertas: aislamiento orgA vs orgB (cada sesión solo ve su org)', async () => {
  // Actualizar orgA con hora=6
  await fetch(`${BASE_URL}/api/ajustes/alertas`, {
    method: 'PATCH',
    headers: { ...auth(sessAdminA), 'Content-Type': 'application/json' },
    body: JSON.stringify({ digestHour: 6 }),
  });
  // Actualizar orgB con hora=22
  await fetch(`${BASE_URL}/api/ajustes/alertas`, {
    method: 'PATCH',
    headers: { ...auth(sessAdminB), 'Content-Type': 'application/json' },
    body: JSON.stringify({ digestHour: 22 }),
  });

  const resA = await fetch(`${BASE_URL}/api/ajustes/alertas`, { headers: auth(sessAdminA) });
  const resB = await fetch(`${BASE_URL}/api/ajustes/alertas`, { headers: auth(sessAdminB) });
  const cfgA = await resA.json() as { digestHour: number };
  const cfgB = await resB.json() as { digestHour: number };

  assert.equal(cfgA.digestHour, 6,  'orgA debe tener hora 6');
  assert.equal(cfgB.digestHour, 22, 'orgB debe tener hora 22');
});

test('POST /api/ajustes/alertas/webhook-test: técnico → 403', async () => {
  const res = await fetch(`${BASE_URL}/api/ajustes/alertas/webhook-test`, {
    method: 'POST',
    headers: auth(sessTechA),
  });
  assert.equal(res.status, 403);
});

test('POST /api/ajustes/alertas/webhook-test: admin sin webhook → 422', async () => {
  // Asegurarse de que no hay webhook en orgA
  await fetch(`${BASE_URL}/api/ajustes/alertas`, {
    method: 'PATCH',
    headers: { ...auth(sessAdminA), 'Content-Type': 'application/json' },
    body: JSON.stringify({ webhookUrl: null }),
  });
  const res = await fetch(`${BASE_URL}/api/ajustes/alertas/webhook-test`, {
    method: 'POST',
    headers: auth(sessAdminA),
  });
  assert.equal(res.status, 422);
});
