/**
 * Tests de la función revealToken (y por extensión la ruta POST /api/tokens/[tokenId]/reveal).
 * Requisitos: token copiado coincide, audit_log registra la copia, token legacy devuelve null,
 * token de otra org lanza error.
 *
 * Ejecutar con: npm run test:token-reveal
 */
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq, and, desc, inArray } from 'drizzle-orm';
import * as schema from '../src/db/schema.js';
import { hash as argon2Hash } from '@node-rs/argon2';
import { sha256hex, encryptValue } from '../src/lib/crypto.js';
import { revealToken } from '../src/lib/sites-tokens.js';
import { closeDb } from '../src/db/index.js';

const skip = !process.env.DATABASE_URL
  ? 'requiere DATABASE_URL (ejecuta con npm run test:token-reveal)'
  : false;

const sql = process.env.DATABASE_URL ? postgres(process.env.DATABASE_URL) : null as never;
const db  = sql ? drizzle(sql, { schema }) : null as never;

// ─── Fixtures ────────────────────────────────────────────────────────────────

let orgId       = '';
let orgOtherId  = '';
let adminId     = '';
let otherAdminId = '';
let clientId    = '';
let tokenId     = '';
let legacyTokenId = '';

const FULL_TOKEN   = `gq_enr_REVTEST_${randomUUID().replace(/-/g, '').slice(0,16)}`;
const TOKEN_HASH   = sha256hex(FULL_TOKEN);
const TOKEN_PREFIX = FULL_TOKEN.slice(7, 15);

const cleanup = { users: [] as string[], orgs: [] as string[], clients: [] as string[] };

before(async () => {
  if (skip) return;

  const passwordHash = await argon2Hash('TestPass2026!!');

  const [org] = await db.insert(schema.organizations).values({
    name: '__test_reveal__', slug: `test-reveal-${Date.now()}`,
  }).returning();
  orgId = org.id;
  cleanup.orgs.push(org.id);

  const [orgOther] = await db.insert(schema.organizations).values({
    name: '__test_reveal_other__', slug: `test-reveal-other-${Date.now()}`,
  }).returning();
  orgOtherId = orgOther.id;
  cleanup.orgs.push(orgOther.id);

  // Admin principal
  const [admin] = await db.insert(schema.users).values({
    email: `reveal_admin_${Date.now()}@test.vylax`, passwordHash,
  }).returning({ id: schema.users.id });
  adminId = admin.id;
  cleanup.users.push(admin.id);
  await db.insert(schema.userOrganizations).values({ userId: adminId, orgId, role: 'admin' });

  // Admin de otra org
  const [oAdmin] = await db.insert(schema.users).values({
    email: `reveal_other_${Date.now()}@test.vylax`, passwordHash,
  }).returning({ id: schema.users.id });
  otherAdminId = oAdmin.id;
  cleanup.users.push(oAdmin.id);
  await db.insert(schema.userOrganizations).values({ userId: otherAdminId, orgId: orgOtherId, role: 'admin' });

  // Cliente
  const [client] = await db.insert(schema.clients).values({
    organizationId: orgId, name: 'Cliente Reveal Test',
  }).returning({ id: schema.clients.id });
  clientId = client.id;
  cleanup.clients.push(client.id);

  // Token con cifrado (nuevo estilo)
  const encrypted = encryptValue(FULL_TOKEN);
  const [t] = await db.insert(schema.enrollmentTokens).values({
    organizationId:  orgId,
    clientId,
    tokenHash:       TOKEN_HASH,
    tokenPrefix:     TOKEN_PREFIX,
    tokenEncrypted:  encrypted,
    label:           'Token reveal test',
  }).returning({ id: schema.enrollmentTokens.id });
  tokenId = t.id;

  // Token legacy (sin cifrado)
  const [lt] = await db.insert(schema.enrollmentTokens).values({
    organizationId: orgId,
    clientId,
    tokenHash:      sha256hex('legacy-reveal-token'),
    tokenPrefix:    'LEGACYRV',
    label:          'Token legacy reveal',
  }).returning({ id: schema.enrollmentTokens.id });
  legacyTokenId = lt.id;
});

after(async () => {
  if (skip) return;

  await db.delete(schema.auditLog).where(eq(schema.auditLog.orgId, orgId));
  await db.delete(schema.enrollmentTokens).where(eq(schema.enrollmentTokens.organizationId, orgId));
  if (cleanup.clients.length)
    await db.delete(schema.clients).where(inArray(schema.clients.id, cleanup.clients));
  for (const uid of cleanup.users) {
    await db.delete(schema.sessions).where(eq(schema.sessions.userId, uid));
    await db.delete(schema.auditLog).where(eq(schema.auditLog.userId, uid));
    await db.delete(schema.userOrganizations).where(eq(schema.userOrganizations.userId, uid));
    await db.delete(schema.users).where(eq(schema.users.id, uid));
  }
  if (cleanup.orgs.length)
    await db.delete(schema.organizations).where(inArray(schema.organizations.id, cleanup.orgs));
  await sql.end({ timeout: 5 });
  await closeDb();
});

// ─── Tests ───────────────────────────────────────────────────────────────────

describe('revealToken', () => {
  test('admin obtiene el token completo correcto', { skip }, async () => {
    const result = await revealToken(orgId, adminId, tokenId);
    assert.equal(result, FULL_TOKEN);
  });

  test('el audit_log registra la copia sin el token', { skip }, async () => {
    const [entry] = await db.select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.orgId, orgId), eq(schema.auditLog.event, 'token_copied')))
      .orderBy(desc(schema.auditLog.createdAt))
      .limit(1);

    assert.ok(entry, 'debe existir entrada en audit_log');
    assert.equal(entry.userId, adminId);
    const meta = entry.metadata as Record<string, unknown>;
    assert.equal(meta.tokenId, tokenId);
    assert.ok(!('token' in meta), 'el token no debe aparecer en metadata');
    assert.ok(!('fullToken' in meta), 'fullToken no debe aparecer en metadata');
  });

  test('token legacy (sin cifrado) devuelve null', { skip }, async () => {
    const result = await revealToken(orgId, adminId, legacyTokenId);
    assert.equal(result, null);
  });

  test('token de otra organización lanza error', { skip }, async () => {
    await assert.rejects(
      () => revealToken(orgOtherId, otherAdminId, tokenId),
      (err: unknown) => {
        const e = err as { message?: string; httpStatus?: number };
        assert.ok(
          (e.message ?? '').toLowerCase().includes('encontrado') || e.httpStatus === 404,
          `Se esperaba error 404, recibido: ${e.message}`,
        );
        return true;
      },
    );
  });
});
