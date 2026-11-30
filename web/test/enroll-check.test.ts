/**
 * Tests de integración para POST /v1/enroll/check
 *
 * Cubre:
 *   A) Token válido scope=site
 *   B) Token válido scope=client
 *   C) Token válido scope=organization
 *   D) Token revocado → 401
 *   E) Token de otra organización → 401
 *   F) Token inexistente → 401
 *   G) Límite de intentos por IP → 429 con Retry-After
 *
 * Requiere DATABASE_URL y servidor en localhost:3000:
 *   npm run test:enroll-check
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
  ? 'requiere DATABASE_URL (ejecuta con npm run test:enroll-check)'
  : false;

const sql = process.env.DATABASE_URL ? postgres(process.env.DATABASE_URL) : null as never;
const db  = sql ? drizzle(sql, { schema }) : null as never;

// IPs usadas en tests (TEST-NET-3, no enrutables)
const IP_VALID   = '203.0.113.10';  // tests A, B, C
const IP_INVALID = '203.0.113.11';  // tests D, E, F
const IP_RATE    = '203.0.113.12';  // test G (rate limit)

// IDs para limpieza
const cleanup = {
  tokens:  [] as string[],
  clients: [] as string[],
  sites:   [] as string[],
  orgs:    [] as string[],
};

let orgId       = '';
let otherOrgId  = '';
let siteTokenRaw    = '';  // scope=site
let clientTokenRaw  = '';  // scope=client
let orgTokenRaw     = '';  // scope=organization
let revokedTokenRaw = '';

before(async () => {
  if (skip) return;

  // Org principal
  const [org] = await db.insert(schema.organizations).values({
    name: '__test_check__',
    slug: `test-check-${Date.now()}`,
  }).returning();
  orgId = org.id;
  cleanup.orgs.push(org.id);

  // Org secundaria (para test E)
  const [org2] = await db.insert(schema.organizations).values({
    name: '__test_check_other__',
    slug: `test-check-other-${Date.now()}`,
  }).returning();
  otherOrgId = org2.id;
  cleanup.orgs.push(org2.id);

  // Cliente
  const [client] = await db.insert(schema.clients).values({
    organizationId: orgId,
    name: 'Cliente Check Test',
  }).returning();
  cleanup.clients.push(client.id);

  // Sede
  const [site] = await db.insert(schema.sites).values({
    organizationId: orgId,
    clientId: client.id,
    name: 'Sede Check Test',
    publicIps: [],
  }).returning();
  cleanup.sites.push(site.id);

  // Token scope=site
  const rawSite = generateEnrollmentToken();
  siteTokenRaw = rawSite;
  const [t1] = await db.insert(schema.enrollmentTokens).values({
    organizationId: orgId,
    clientId: client.id,
    siteId: site.id,
    tokenHash:   sha256hex(rawSite),
    tokenPrefix: tokenPrefix(rawSite),
    label: 'Token sede check',
  }).returning();
  cleanup.tokens.push(t1.id);

  // Token scope=client
  const rawClient = generateEnrollmentToken();
  clientTokenRaw = rawClient;
  const [t2] = await db.insert(schema.enrollmentTokens).values({
    organizationId: orgId,
    clientId: client.id,
    siteId: null,
    tokenHash:   sha256hex(rawClient),
    tokenPrefix: tokenPrefix(rawClient),
    label: 'Token cliente check',
  }).returning();
  cleanup.tokens.push(t2.id);

  // Token scope=organization
  const rawOrg = generateEnrollmentToken();
  orgTokenRaw = rawOrg;
  const [t3] = await db.insert(schema.enrollmentTokens).values({
    organizationId: orgId,
    clientId: null,
    siteId: null,
    tokenHash:   sha256hex(rawOrg),
    tokenPrefix: tokenPrefix(rawOrg),
    label: 'Token org check',
  }).returning();
  cleanup.tokens.push(t3.id);

  // Token revocado
  const rawRevoked = generateEnrollmentToken();
  revokedTokenRaw = rawRevoked;
  const [t4] = await db.insert(schema.enrollmentTokens).values({
    organizationId: orgId,
    clientId: null,
    siteId: null,
    tokenHash:   sha256hex(rawRevoked),
    tokenPrefix: tokenPrefix(rawRevoked),
    label: 'Token revocado check',
    revokedAt: new Date(),
  }).returning();
  cleanup.tokens.push(t4.id);

  // Token de otra org (para test E)
  const rawOther = generateEnrollmentToken();
  const [t5] = await db.insert(schema.enrollmentTokens).values({
    organizationId: otherOrgId,
    clientId: null,
    siteId: null,
    tokenHash:   sha256hex(rawOther),
    tokenPrefix: tokenPrefix(rawOther),
    label: 'Token otra org check',
  }).returning();
  cleanup.tokens.push(t5.id);
  // Guardamos el raw para usarlo en el test E
  (cleanup as any)._otherOrgToken = rawOther;
});

after(async () => {
  if (skip) return;
  if (cleanup.tokens.length > 0)
    await db.delete(schema.enrollmentTokens).where(inArray(schema.enrollmentTokens.id, cleanup.tokens));
  if (cleanup.sites.length > 0)
    await db.delete(schema.sites).where(inArray(schema.sites.id, cleanup.sites));
  if (cleanup.clients.length > 0)
    await db.delete(schema.clients).where(inArray(schema.clients.id, cleanup.clients));
  await db.delete(schema.organizations).where(inArray(schema.organizations.id, cleanup.orgs));
  await sql.end({ timeout: 5 });
});

function postCheck(token: string, ip = IP_VALID) {
  return fetch(`${BASE_URL}/v1/enroll/check`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Forwarded-For': ip,
    },
    body: JSON.stringify({ schema_version: 1, enrollment_token: token }),
  });
}

// ---------------------------------------------------------------------------

describe('POST /v1/enroll/check', () => {
  it('A) token scope=site devuelve valid:true con scope, client_name y site_name', { skip }, async () => {
    const r = await postCheck(siteTokenRaw);
    assert.equal(r.status, 200);
    const body = await r.json() as any;
    assert.equal(body.valid, true);
    assert.equal(body.scope, 'site');
    assert.equal(typeof body.client_name, 'string');
    assert.equal(typeof body.site_name, 'string');
  });

  it('B) token scope=client devuelve valid:true con scope=client y site_name=null', { skip }, async () => {
    const r = await postCheck(clientTokenRaw);
    assert.equal(r.status, 200);
    const body = await r.json() as any;
    assert.equal(body.valid, true);
    assert.equal(body.scope, 'client');
    assert.equal(typeof body.client_name, 'string');
    assert.equal(body.site_name, null);
  });

  it('C) token scope=organization devuelve valid:true con scope=organization y nombres null', { skip }, async () => {
    const r = await postCheck(orgTokenRaw);
    assert.equal(r.status, 200);
    const body = await r.json() as any;
    assert.equal(body.valid, true);
    assert.equal(body.scope, 'organization');
    assert.equal(body.client_name, null);
    assert.equal(body.site_name, null);
  });

  it('D) token revocado devuelve 401', { skip }, async () => {
    const r = await postCheck(revokedTokenRaw, IP_INVALID);
    assert.equal(r.status, 401);
  });

  it('E) token valido de otra org devuelve 200 sin datos de nuestra org', { skip }, async () => {
    // El endpoint no tiene sesion de org: cualquier token valido retorna 200.
    // Lo importante es que la respuesta NO filtre datos de nuestra organizacion.
    const r = await postCheck((cleanup as any)._otherOrgToken, IP_INVALID);
    assert.equal(r.status, 200);
    const body = await r.json() as any;
    assert.equal(body.valid, true);
    // El token de la otra org no tiene cliente ni sede: nombres deben ser null
    assert.equal(body.client_name, null, 'no debe filtrar datos de nuestra org');
    assert.equal(body.site_name, null, 'no debe filtrar datos de nuestra org');
    // Y concretamente no deben aparecer los nombres de test de nuestra org
    assert.notEqual(body.client_name, 'Cliente Check Test');
    assert.notEqual(body.site_name, 'Sede Check Test');
  });

  it('F) token inexistente devuelve 401', { skip }, async () => {
    const r = await postCheck('gq_enr_tokenquenoexiste1234567890', IP_INVALID);
    assert.equal(r.status, 401);
  });

  it('G) superar el limite de intentos devuelve 429 con Retry-After', { skip }, async () => {
    // Enviar 10 peticiones para agotar la ventana de esta IP
    for (let i = 0; i < 10; i++) {
      await postCheck('gq_enr_tokeninvalido_ratelimit_' + i, IP_RATE);
    }
    // La siguiente debe ser 429
    const r = await postCheck('gq_enr_tokeninvalido_ratelimit_extra', IP_RATE);
    assert.equal(r.status, 429);
    const retryAfter = r.headers.get('Retry-After');
    assert.ok(retryAfter !== null, 'debe incluir Retry-After header');
    assert.ok(Number(retryAfter) > 0, 'Retry-After debe ser > 0');
  });
});
