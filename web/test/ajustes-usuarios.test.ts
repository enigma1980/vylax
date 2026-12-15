/**
 * Test: API de ajustes de usuarios (/api/ajustes/usuarios)
 *
 * Verifica permisos, cambio de rol, desactivación, cierre de sesiones
 * y reinicio de 2FA con restricción de organización exclusiva.
 * Requiere DATABASE_URL y servidor en localhost:3000.
 *   npm run test:ajustes-usuarios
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
  ? 'requiere DATABASE_URL (ejecuta con npm run test:ajustes-usuarios)'
  : false;

const sql = process.env.DATABASE_URL ? postgres(process.env.DATABASE_URL) : null as never;
const db  = sql ? drizzle(sql, { schema }) : null as never;

function hashToken(t: string) {
  return createHash('sha256').update(t).digest('hex');
}
function makeSessionToken() {
  return randomBytes(32).toString('base64url');
}
function auth(tok: string) {
  return { Cookie: `session_token=${tok}` };
}

const created = {
  orgA:        '',
  orgB:        '',
  adminA:      '',
  adminB:      '',
  techA:       '',  // se desactiva en un test; su sesión se invalida
  techPerm:    '',  // nunca se desactiva; sesión estable para pruebas de permisos
  multiUser:   '',  // pertenece a orgA y orgB (limita reset-2FA)
  mfaUser:     '',  // tiene 2FA, solo en orgA
  sessions:    [] as string[],
};

let sessAdminA = '';
let sessAdminB = '';
let sessTech   = '';
let sessPermTech = '';  // sesión de techPerm, nunca borrada por desactivación

before(async () => {
  if (skip) return;

  const now  = new Date();
  const exp  = new Date(now.getTime() + 8 * 60 * 60 * 1000);
  const fake = 'test-no-login';

  const [orgA] = await db.insert(schema.organizations).values({
    name: '__test_ajust_orgA__', slug: `adj-a-${Date.now()}`,
  }).returning();
  const [orgB] = await db.insert(schema.organizations).values({
    name: '__test_ajust_orgB__', slug: `adj-b-${Date.now()}`,
  }).returning();
  created.orgA = orgA.id;
  created.orgB = orgB.id;

  const [adminA] = await db.insert(schema.users).values({
    email: `test-adj-admin-a-${Date.now()}@test.invalid`, passwordHash: fake,
  }).returning();
  const [adminB] = await db.insert(schema.users).values({
    email: `test-adj-admin-b-${Date.now()}@test.invalid`, passwordHash: fake,
  }).returning();
  const [techA] = await db.insert(schema.users).values({
    email: `test-adj-tech-a-${Date.now()}@test.invalid`, passwordHash: fake,
  }).returning();
  const [multiUser] = await db.insert(schema.users).values({
    email: `test-adj-multi-${Date.now()}@test.invalid`, passwordHash: fake,
    twoFaMethod: 'totp', totpVerified: true,
  }).returning();
  const [mfaUser] = await db.insert(schema.users).values({
    email: `test-adj-mfa-${Date.now()}@test.invalid`, passwordHash: fake,
    twoFaMethod: 'totp', totpSecretEncrypted: 'fake-enc', totpVerified: true,
  }).returning();

  // techPerm: técnico que nunca se desactiva; sesión estable para pruebas de permiso
  const [techPerm] = await db.insert(schema.users).values({
    email: `test-adj-tech-perm-${Date.now()}@test.invalid`, passwordHash: fake,
  }).returning();

  created.adminA    = adminA.id;
  created.adminB    = adminB.id;
  created.techA     = techA.id;
  created.techPerm  = techPerm.id;
  created.multiUser = multiUser.id;
  created.mfaUser   = mfaUser.id;

  await db.insert(schema.userOrganizations).values([
    { userId: adminA.id,    orgId: orgA.id, role: 'admin' },
    { userId: adminB.id,    orgId: orgB.id, role: 'admin' },
    { userId: techA.id,     orgId: orgA.id, role: 'tecnico' },
    { userId: techPerm.id,  orgId: orgA.id, role: 'tecnico' },
    { userId: multiUser.id, orgId: orgA.id, role: 'tecnico' },
    { userId: multiUser.id, orgId: orgB.id, role: 'tecnico' },
    { userId: mfaUser.id,   orgId: orgA.id, role: 'tecnico' },
  ]);

  const makeSession = async (userId: string, orgId: string | null) => {
    const tok  = makeSessionToken();
    const hash = hashToken(tok);
    const [sess] = await db.insert(schema.sessions).values({
      tokenHash: hash, userId, orgId,
      mfaVerifiedAt: now, lastActiveAt: now, expiresAt: exp,
      ip: null, userAgent: null,
    }).returning();
    created.sessions.push(sess.id);
    return tok;
  };

  sessAdminA   = await makeSession(adminA.id,   orgA.id);
  sessAdminB   = await makeSession(adminB.id,   orgB.id);
  sessTech     = await makeSession(techA.id,    orgA.id);
  sessPermTech = await makeSession(techPerm.id, orgA.id);
});

after(async () => {
  if (skip) return;
  if (created.sessions.length)
    await db.delete(schema.sessions).where(inArray(schema.sessions.id, created.sessions));
  const userIds = [created.adminA, created.adminB, created.techA, created.techPerm, created.multiUser, created.mfaUser].filter(Boolean);
  if (userIds.length)
    await db.delete(schema.userOrganizations).where(inArray(schema.userOrganizations.userId, userIds));
  if (userIds.length)
    await db.delete(schema.users).where(inArray(schema.users.id, userIds));
  if (created.orgA)
    await db.delete(schema.organizations).where(eq(schema.organizations.id, created.orgA));
  if (created.orgB)
    await db.delete(schema.organizations).where(eq(schema.organizations.id, created.orgB));
  await sql.end();
});

// ── Casos ────────────────────────────────────────────────────────────────────

describe('GET /api/ajustes/usuarios', () => {
  it('sin sesión → 401', { skip }, async () => {
    const r = await fetch(`${BASE_URL}/api/ajustes/usuarios`);
    assert.equal(r.status, 401);
  });

  it('técnico → 403', { skip }, async () => {
    const r = await fetch(`${BASE_URL}/api/ajustes/usuarios`, {
      headers: auth(sessTech),
    });
    assert.equal(r.status, 403);
  });

  it('admin → lista usuarios de su org', { skip }, async () => {
    const r = await fetch(`${BASE_URL}/api/ajustes/usuarios`, {
      headers: auth(sessAdminA),
    });
    assert.equal(r.status, 200);
    const body = await r.json() as { users: Array<{ id: string; canResetMfa: boolean }> };
    const ids = body.users.map(u => u.id);
    // La org A tiene: adminA, techA, multiUser, mfaUser
    assert.ok(ids.includes(created.adminA));
    assert.ok(ids.includes(created.techA));
    // No debe incluir usuarios de org B
    assert.ok(!ids.includes(created.adminB));
  });

  it('multiUser tiene canResetMfa = false (está en dos orgs)', { skip }, async () => {
    const r = await fetch(`${BASE_URL}/api/ajustes/usuarios`, {
      headers: auth(sessAdminA),
    });
    assert.equal(r.status, 200);
    const body = await r.json() as { users: Array<{ id: string; canResetMfa: boolean }> };
    const mu   = body.users.find(u => u.id === created.multiUser);
    assert.ok(mu, 'multiUser debe aparecer en la lista');
    assert.equal(mu!.canResetMfa, false);
  });

  it('mfaUser tiene canResetMfa = true (solo en orgA)', { skip }, async () => {
    const r = await fetch(`${BASE_URL}/api/ajustes/usuarios`, {
      headers: auth(sessAdminA),
    });
    const body = await r.json() as { users: Array<{ id: string; canResetMfa: boolean }> };
    const mu   = body.users.find(u => u.id === created.mfaUser);
    assert.ok(mu, 'mfaUser debe aparecer en la lista');
    assert.equal(mu!.canResetMfa, true);
  });
});

describe('PATCH /api/ajustes/usuarios/[userId]', () => {
  it('técnico no puede cambiar rol', { skip }, async () => {
    const r = await fetch(`${BASE_URL}/api/ajustes/usuarios/${created.techA}`, {
      method: 'PATCH', headers: { ...auth(sessTech), 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'admin' }),
    });
    assert.equal(r.status, 403);
  });

  it('admin de orgB no puede cambiar usuario de orgA', { skip }, async () => {
    const r = await fetch(`${BASE_URL}/api/ajustes/usuarios/${created.techA}`, {
      method: 'PATCH', headers: { ...auth(sessAdminB), 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'admin' }),
    });
    // sessAdminB tiene orgId = orgB; techA no existe en orgB
    assert.ok([403, 404].includes(r.status));
  });

  it('admin puede cambiar rol de técnico', { skip }, async () => {
    const r = await fetch(`${BASE_URL}/api/ajustes/usuarios/${created.techA}`, {
      method: 'PATCH', headers: { ...auth(sessAdminA), 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'admin' }),
    });
    assert.equal(r.status, 200);
    // Restaurar
    await fetch(`${BASE_URL}/api/ajustes/usuarios/${created.techA}`, {
      method: 'PATCH', headers: { ...auth(sessAdminA), 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'tecnico' }),
    });
  });

  it('admin no puede modificarse a sí mismo', { skip }, async () => {
    const r = await fetch(`${BASE_URL}/api/ajustes/usuarios/${created.adminA}`, {
      method: 'PATCH', headers: { ...auth(sessAdminA), 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'tecnico' }),
    });
    assert.equal(r.status, 400);
  });

  it('desactivar cierra las sesiones del usuario en la org', { skip }, async () => {
    // Crear sesión para techA en orgA
    const targTok  = makeSessionToken();
    const targHash = hashToken(targTok);
    const now = new Date();
    const [targSess] = await db.insert(schema.sessions).values({
      tokenHash: targHash, userId: created.techA, orgId: created.orgA,
      mfaVerifiedAt: now, lastActiveAt: now,
      expiresAt: new Date(now.getTime() + 60 * 60 * 1000),
      ip: null, userAgent: null,
    }).returning();
    created.sessions.push(targSess.id);

    // Desactivar
    const r = await fetch(`${BASE_URL}/api/ajustes/usuarios/${created.techA}`, {
      method: 'PATCH', headers: { ...auth(sessAdminA), 'Content-Type': 'application/json' },
      body: JSON.stringify({ active: false }),
    });
    assert.equal(r.status, 200);

    // La sesión debe haber sido eliminada
    const remaining = await db.query.sessions.findFirst({
      where: eq(schema.sessions.id, targSess.id),
    });
    assert.equal(remaining, undefined, 'La sesión del usuario desactivado debe haberse cerrado');

    // Reactivar para limpiar
    await fetch(`${BASE_URL}/api/ajustes/usuarios/${created.techA}`, {
      method: 'PATCH', headers: { ...auth(sessAdminA), 'Content-Type': 'application/json' },
      body: JSON.stringify({ active: true }),
    });
  });
});

describe('POST /api/ajustes/usuarios/[userId]/reset-2fa', () => {
  it('no puede reiniciar 2FA de usuario en múltiples orgs', { skip }, async () => {
    const r = await fetch(`${BASE_URL}/api/ajustes/usuarios/${created.multiUser}/reset-2fa`, {
      method: 'POST', headers: auth(sessAdminA),
    });
    assert.equal(r.status, 403);
    const body = await r.json() as { error: string };
    assert.ok(body.error.includes('más de una organización'));
  });

  it('puede reiniciar 2FA de usuario exclusivo de la org', { skip }, async () => {
    const r = await fetch(`${BASE_URL}/api/ajustes/usuarios/${created.mfaUser}/reset-2fa`, {
      method: 'POST', headers: auth(sessAdminA),
    });
    assert.equal(r.status, 200);

    // Verificar que el 2FA fue eliminado en la BD
    const u = await db.query.users.findFirst({
      where: eq(schema.users.id, created.mfaUser),
      columns: { twoFaMethod: true, totpVerified: true, totpSecretEncrypted: true },
    });
    assert.equal(u?.twoFaMethod, null);
    assert.equal(u?.totpVerified, false);
    assert.equal(u?.totpSecretEncrypted, null);
  });

  it('técnico no puede reiniciar 2FA', { skip }, async () => {
    // Usa sessPermTech: sesión de techPerm, nunca afectada por el test de desactivación
    const r = await fetch(`${BASE_URL}/api/ajustes/usuarios/${created.mfaUser}/reset-2fa`, {
      method: 'POST', headers: auth(sessPermTech),
    });
    assert.equal(r.status, 403);
  });

  it('admin de otra org no puede reiniciar 2FA de usuario de orgA', { skip }, async () => {
    const r = await fetch(`${BASE_URL}/api/ajustes/usuarios/${created.mfaUser}/reset-2fa`, {
      method: 'POST', headers: auth(sessAdminB),
    });
    assert.ok([403, 404].includes(r.status));
  });
});
