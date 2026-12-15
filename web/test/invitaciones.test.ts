/**
 * Test: API de invitaciones (/api/invitaciones)
 *
 * Verifica permisos, creación, revocación, regeneración y envío de enlace.
 * Requiere DATABASE_URL y servidor en localhost:3000.
 *   npm run test:invitaciones
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, createHash } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq, inArray } from 'drizzle-orm';
import * as schema from '../src/db/schema.js';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000';
const skip     = !process.env.DATABASE_URL
  ? 'requiere DATABASE_URL (ejecuta con npm run test:invitaciones)'
  : false;

const sql = process.env.DATABASE_URL ? postgres(process.env.DATABASE_URL) : null as never;
const db  = sql ? drizzle(sql, { schema }) : null as never;

function hashToken(t: string) {
  return createHash('sha256').update(t).digest('hex');
}

function makeSessionToken() {
  return randomBytes(32).toString('base64url');
}

// IDs de objetos creados en el test
const created = {
  orgA:         '',
  orgB:         '',
  adminA:       '',
  adminB:       '',
  platformUser: '',
  techUser:     '',
  sessions:     [] as string[],
  invitations:  [] as string[],
};

// Tokens de sesión en texto plano (para las cookies)
let sessionPlatform = '';
let sessionAdminA   = '';
let sessionAdminB   = '';
let sessionTech     = '';

function authHeader(tok: string) {
  return { Cookie: `session_token=${tok}` };
}

before(async () => {
  if (skip) return;

  const now = new Date();
  const exp = new Date(now.getTime() + 8 * 60 * 60 * 1000);

  // Dos organizaciones
  const [orgA] = await db.insert(schema.organizations).values({ name: '__test_inv_orgA__', slug: `inv-a-${Date.now()}` }).returning();
  const [orgB] = await db.insert(schema.organizations).values({ name: '__test_inv_orgB__', slug: `inv-b-${Date.now()}` }).returning();
  created.orgA = orgA.id;
  created.orgB = orgB.id;

  // Usuarios
  const fakeHash = 'test-no-login';

  const [platformUser] = await db.insert(schema.users).values({
    email: `test-inv-platform-${Date.now()}@test.invalid`,
    passwordHash: fakeHash,
    isPlatformAdmin: true,
  }).returning();
  created.platformUser = platformUser.id;

  const [adminAUser] = await db.insert(schema.users).values({
    email: `test-inv-admin-a-${Date.now()}@test.invalid`,
    passwordHash: fakeHash,
  }).returning();
  created.adminA = adminAUser.id;

  const [adminBUser] = await db.insert(schema.users).values({
    email: `test-inv-admin-b-${Date.now()}@test.invalid`,
    passwordHash: fakeHash,
  }).returning();
  created.adminB = adminBUser.id;

  const [techUser] = await db.insert(schema.users).values({
    email: `test-inv-tech-${Date.now()}@test.invalid`,
    passwordHash: fakeHash,
  }).returning();
  created.techUser = techUser.id;

  // Membresías
  await db.insert(schema.userOrganizations).values([
    { userId: adminAUser.id, orgId: orgA.id, role: 'admin' },
    { userId: adminBUser.id, orgId: orgB.id, role: 'admin' },
    { userId: techUser.id,   orgId: orgA.id, role: 'tecnico' },
  ]);

  // Sesiones (MFA verificada)
  const makeSession = async (userId: string, orgId: string | null) => {
    const tok  = makeSessionToken();
    const hash = hashToken(tok);
    await db.insert(schema.sessions).values({
      tokenHash:    hash,
      userId,
      orgId:        orgId,
      mfaVerifiedAt: now,
      lastActiveAt: now,
      expiresAt:    exp,
      ip:           null,
      userAgent:    null,
    });
    return tok;
  };

  sessionPlatform = await makeSession(platformUser.id, null);
  sessionAdminA   = await makeSession(adminAUser.id, orgA.id);
  sessionAdminB   = await makeSession(adminBUser.id, orgB.id);
  sessionTech     = await makeSession(techUser.id,   orgA.id);
});

after(async () => {
  if (skip || !sql) return;

  if (created.invitations.length) {
    await db.delete(schema.invitationTokens).where(inArray(schema.invitationTokens.id, created.invitations));
  }
  // Limpiar todas las invitaciones de las orgs de test (por si quedó alguna de regeneraciones)
  for (const orgId of [created.orgA, created.orgB].filter(Boolean)) {
    await db.delete(schema.invitationTokens).where(eq(schema.invitationTokens.orgId, orgId));
  }
  await db.delete(schema.userOrganizations).where(inArray(schema.userOrganizations.userId,
    [created.platformUser, created.adminA, created.adminB, created.techUser].filter(Boolean),
  ));
  await db.delete(schema.sessions).where(inArray(schema.sessions.userId,
    [created.platformUser, created.adminA, created.adminB, created.techUser].filter(Boolean),
  ));
  await db.delete(schema.users).where(inArray(schema.users.id,
    [created.platformUser, created.adminA, created.adminB, created.techUser].filter(Boolean),
  ));
  if (created.orgA) await db.delete(schema.organizations).where(eq(schema.organizations.id, created.orgA));
  if (created.orgB) await db.delete(schema.organizations).where(eq(schema.organizations.id, created.orgB));

  await sql.end({ timeout: 5 });
});

describe('invitaciones API', { skip: skip || false }, () => {

  it('sin autenticación → 401', async () => {
    const res = await fetch(`${BASE_URL}/api/invitaciones`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ orgId: created.orgA, email: 'x@test.invalid', role: 'admin' }),
    });
    assert.equal(res.status, 401, `esperado 401, got ${res.status}`);
  });

  it('técnico → 403', async () => {
    const res = await fetch(`${BASE_URL}/api/invitaciones`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json', ...authHeader(sessionTech) },
      body:    JSON.stringify({ orgId: created.orgA, email: 'x@test.invalid', role: 'admin' }),
    });
    assert.equal(res.status, 403, `técnico no debería poder invitar, got ${res.status}`);
  });

  it('admin de A no puede invitar a org B → 403', async () => {
    const res = await fetch(`${BASE_URL}/api/invitaciones`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json', ...authHeader(sessionAdminA) },
      body:    JSON.stringify({ orgId: created.orgB, email: 'x@test.invalid', role: 'admin' }),
    });
    assert.equal(res.status, 403, `admin de A no debería poder invitar a B, got ${res.status}`);
  });

  let invIdAdminA = '';
  let invTokenAdminA = '';
  let invLinkAdminA = '';

  it('admin de A crea invitación para su org → 201', async () => {
    const res = await fetch(`${BASE_URL}/api/invitaciones`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json', ...authHeader(sessionAdminA) },
      body:    JSON.stringify({ orgId: created.orgA, email: 'invitado@test.invalid', role: 'tecnico', inviteeName: 'Invitado Test' }),
    });
    assert.equal(res.status, 201, `esperado 201, got ${res.status}`);
    const data = await res.json() as { id: string; token: string; link: string; expiresAt: string };
    assert.ok(data.id,       'falta id');
    assert.ok(data.token,    'falta token');
    assert.ok(data.link,     'falta link');
    assert.ok(data.expiresAt, 'falta expiresAt');
    assert.ok(data.link.includes('#'), 'el link debe usar fragmento #');
    assert.ok(data.link.endsWith(data.token), 'el token debe estar al final del fragmento');
    // Caduca en ~7 días
    const expires = new Date(data.expiresAt).getTime();
    const diff    = expires - Date.now();
    assert.ok(diff > 6.9 * 24 * 60 * 60 * 1000, 'expiry debe ser ~7 días');
    assert.ok(diff < 7.1 * 24 * 60 * 60 * 1000, 'expiry debe ser ~7 días');

    invIdAdminA    = data.id;
    invTokenAdminA = data.token;
    invLinkAdminA  = data.link;
    created.invitations.push(data.id);
  });

  it('platform admin crea invitación para cualquier org → 201', async () => {
    const res = await fetch(`${BASE_URL}/api/invitaciones`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json', ...authHeader(sessionPlatform) },
      body:    JSON.stringify({ orgId: created.orgB, email: 'otra@test.invalid', role: 'admin' }),
    });
    assert.equal(res.status, 201, `esperado 201, got ${res.status}`);
    const data = await res.json() as { id: string };
    created.invitations.push(data.id);
  });

  it('GET lista invitaciones de org A → incluye la creada', async () => {
    const res = await fetch(`${BASE_URL}/api/invitaciones?orgId=${created.orgA}`, {
      headers: authHeader(sessionAdminA),
    });
    assert.equal(res.status, 200, `esperado 200, got ${res.status}`);
    const data = await res.json() as { tokens: Array<{ id: string; status: string }> };
    const found = data.tokens.find(t => t.id === invIdAdminA);
    assert.ok(found, 'la invitación debe aparecer en la lista');
    assert.equal(found.status, 'pending', 'debe estar pendiente');
  });

  it('enviar email (dev mode): 200 con token correcto', async () => {
    const res = await fetch(`${BASE_URL}/api/invitaciones/${invIdAdminA}/enviar`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json', ...authHeader(sessionAdminA) },
      body:    JSON.stringify({ token: invTokenAdminA }),
    });
    assert.equal(res.status, 200, `esperado 200, got ${res.status}`);
  });

  it('enviar email con token incorrecto → 400', async () => {
    const fakeToken = 'a'.repeat(64);
    const res = await fetch(`${BASE_URL}/api/invitaciones/${invIdAdminA}/enviar`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json', ...authHeader(sessionAdminA) },
      body:    JSON.stringify({ token: fakeToken }),
    });
    assert.equal(res.status, 400, `esperado 400, got ${res.status}`);
  });

  let regenId = '';
  let regenToken = '';

  it('regenerar invitación → 200, nuevo token; antigua queda revocada', async () => {
    const res = await fetch(`${BASE_URL}/api/invitaciones/${invIdAdminA}/regenerar`, {
      method:  'POST',
      headers: authHeader(sessionAdminA),
    });
    assert.equal(res.status, 200, `esperado 200, got ${res.status}`);
    const data = await res.json() as { id: string; token: string; link: string };
    assert.ok(data.id !== invIdAdminA,    'el nuevo id debe ser distinto');
    assert.ok(data.token !== invTokenAdminA, 'el nuevo token debe ser distinto');
    assert.ok(data.link.endsWith(data.token), 'el nuevo link debe tener el nuevo token');

    regenId    = data.id;
    regenToken = data.token;
    created.invitations.push(data.id);

    // La invitación antigua debe estar revocada en la BD
    const old = await db.query.invitationTokens.findFirst({ where: eq(schema.invitationTokens.id, invIdAdminA) });
    assert.ok(old?.revokedAt, 'la invitación anterior debe quedar revocada');
  });

  it('admin de B no puede revocar invitación de A → 403', async () => {
    const res = await fetch(`${BASE_URL}/api/invitaciones/${regenId}`, {
      method:  'DELETE',
      headers: authHeader(sessionAdminB),
    });
    assert.equal(res.status, 403, `admin de B no debería poder revocar invitación de A, got ${res.status}`);
  });

  it('revocar invitación propia → 200; queda revocada en BD', async () => {
    const res = await fetch(`${BASE_URL}/api/invitaciones/${regenId}`, {
      method:  'DELETE',
      headers: authHeader(sessionAdminA),
    });
    assert.equal(res.status, 200, `esperado 200, got ${res.status}`);

    const inv = await db.query.invitationTokens.findFirst({ where: eq(schema.invitationTokens.id, regenId) });
    assert.ok(inv?.revokedAt, 'la invitación debe quedar revocada en la BD');
  });

  it('enviar email con token de invitación revocada → 409', async () => {
    const res = await fetch(`${BASE_URL}/api/invitaciones/${regenId}/enviar`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json', ...authHeader(sessionAdminA) },
      body:    JSON.stringify({ token: regenToken }),
    });
    assert.equal(res.status, 409, `esperado 409 (revocada), got ${res.status}`);
  });

});
