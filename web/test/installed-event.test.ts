/**
 * Tests de la parte 6: evento "installed" con install_mode y terms_version.
 *   npm run test:installed          -> validaciones de esquema (sin BD)
 *   npm run test:installed:db       -> almacenamiento en BD (requiere DATABASE_URL)
 */
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'crypto';

import { reportEnvelopeSchema } from '../src/validators/reports.js';

// ---------------------------------------------------------------------------
// Validación del esquema
// ---------------------------------------------------------------------------

describe('evento installed – esquema', () => {
  test('acepta install_mode y terms_version en data', () => {
    const env = {
      schema_version: 1,
      agent_version: '0.1.0',
      sent_at: '2026-12-09T10:00:00Z',
      reports: [{
        type: 'event',
        event: 'installed',
        occurred_at: '2026-12-09T10:00:00Z',
        data: { install_mode: 'ui', terms_version: '1' },
      }],
    };
    const result = reportEnvelopeSchema.safeParse(env);
    assert.ok(result.success, `fallo de validación: ${JSON.stringify(result.error?.issues)}`);
    if (result.success) {
      const ev = result.data.reports[0];
      assert.equal(ev.type, 'event');
      if (ev.type === 'event') {
        assert.equal(ev.event, 'installed');
        assert.deepEqual(ev.data, { install_mode: 'ui', terms_version: '1' });
      }
    }
  });

  test('acepta install_mode sin terms_version (modo silencioso)', () => {
    const env = {
      schema_version: 1,
      agent_version: '0.1.0',
      sent_at: '2026-12-09T10:01:00Z',
      reports: [{
        type: 'event',
        event: 'installed',
        occurred_at: '2026-12-09T10:01:00Z',
        data: { install_mode: 'silent' },
      }],
    };
    const result = reportEnvelopeSchema.safeParse(env);
    assert.ok(result.success, `fallo de validación: ${JSON.stringify(result.error?.issues)}`);
    if (result.success) {
      const ev = result.data.reports[0];
      if (ev.type === 'event') {
        assert.equal(ev.event, 'installed');
        assert.equal((ev.data as Record<string, unknown>)?.install_mode, 'silent');
        assert.equal((ev.data as Record<string, unknown>)?.terms_version, undefined);
      }
    }
  });

  test('acepta evento installed sin data (retrocompatibilidad)', () => {
    const env = {
      schema_version: 1,
      agent_version: '0.1.0',
      sent_at: '2026-12-09T10:02:00Z',
      reports: [{
        type: 'event',
        event: 'installed',
        occurred_at: '2026-12-09T10:02:00Z',
      }],
    };
    const result = reportEnvelopeSchema.safeParse(env);
    assert.ok(result.success, `fallo de validación: ${JSON.stringify(result.error?.issues)}`);
  });
});

// ---------------------------------------------------------------------------
// Almacenamiento en BD (requiere DATABASE_URL)
// ---------------------------------------------------------------------------

const skip = !process.env.DATABASE_URL
  ? 'requiere DATABASE_URL (ejecuta con npm run test:installed:db)'
  : false;

import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq, inArray, and } from 'drizzle-orm';
import * as schema from '../src/db/schema.js';
import { closeDb } from '../src/db/index.js';

const sql  = process.env.DATABASE_URL ? postgres(process.env.DATABASE_URL) : null as never;
const db   = sql ? drizzle(sql, { schema }) : null as never;

function sha256(s: string) { return createHash('sha256').update(s).digest('hex'); }

describe('evento installed – almacenamiento en BD', { skip }, () => {
  let orgId    = '';
  let deviceId = '';
  const cleanup = {
    events:  [] as string[],
    devices: [] as string[],
    tokens:  [] as string[],
    orgs:    [] as string[],
  };

  before(async () => {
    const ts = Date.now();

    const [org] = await db.insert(schema.organizations).values({
      name: '__test_inst__', slug: `test-inst-${ts}`,
    }).returning();
    orgId = org.id;
    cleanup.orgs.push(org.id);

    const [token] = await db.insert(schema.enrollmentTokens).values({
      organizationId: orgId,
      tokenHash:   sha256(`tok-inst-${ts}`),
      tokenPrefix: `tok-inst-${ts}`.slice(0, 8),
      label:       'inst-tok',
    }).returning();
    cleanup.tokens.push(token.id);

    const [dev] = await db.insert(schema.devices).values({
      organizationId:    orgId,
      hostname:          'test-install',
      credentialHash:    sha256(`cred-inst-${ts}`),
      agentVersion:      '0.1.0',
      enrollmentTokenId: token.id,
      enrolledAt:        new Date(),
    }).returning();
    deviceId = dev.id;
    cleanup.devices.push(dev.id);
  });

  after(async () => {
    if (cleanup.events.length)  await db.delete(schema.agentEvents).where(inArray(schema.agentEvents.id, cleanup.events));
    if (cleanup.devices.length) await db.delete(schema.devices).where(inArray(schema.devices.id, cleanup.devices));
    if (cleanup.tokens.length)  await db.delete(schema.enrollmentTokens).where(inArray(schema.enrollmentTokens.id, cleanup.tokens));
    if (cleanup.orgs.length)    await db.delete(schema.organizations).where(inArray(schema.organizations.id, cleanup.orgs));
    await sql.end();
    await closeDb();
  });

  test('guarda install_mode y terms_version en agentEvents.data', async () => {
    const occurredAt = new Date('2026-12-09T10:03:00Z');
    const [ev] = await db.insert(schema.agentEvents).values({
      deviceId,
      organizationId: orgId,
      eventType:  'installed',
      occurredAt,
      data: { install_mode: 'ui', terms_version: '1' },
    }).returning();
    cleanup.events.push(ev.id);

    const rows = await db.select().from(schema.agentEvents)
      .where(and(eq(schema.agentEvents.deviceId, deviceId), eq(schema.agentEvents.eventType, 'installed')));

    assert.equal(rows.length, 1);
    const data = rows[0].data as Record<string, unknown>;
    assert.equal(data.install_mode,  'ui');
    assert.equal(data.terms_version, '1');
  });

  test('guarda install_mode sin terms_version en instalación silenciosa', async () => {
    const occurredAt = new Date('2026-12-09T10:04:00Z');
    const [ev] = await db.insert(schema.agentEvents).values({
      deviceId,
      organizationId: orgId,
      eventType:  'installed',
      occurredAt,
      data: { install_mode: 'silent' },
    }).returning();
    cleanup.events.push(ev.id);

    const rows = await db.select().from(schema.agentEvents)
      .where(and(eq(schema.agentEvents.deviceId, deviceId), eq(schema.agentEvents.eventType, 'installed')))
      .orderBy(schema.agentEvents.occurredAt);

    const silent = rows.find(r => (r.data as Record<string, unknown>)?.install_mode === 'silent');
    assert.ok(silent, 'debe existir evento con install_mode=silent');
    const data = silent!.data as Record<string, unknown>;
    assert.equal(data.install_mode, 'silent');
    assert.equal(data.terms_version, undefined);
  });
});
