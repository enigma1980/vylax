import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { db } from '@/db';
import { enrollmentTokens, clients, sites } from '@/db/schema';
import { and, eq, isNull } from 'drizzle-orm';
import { sha256hex, safeCompareHex, tokenPrefix } from '@/lib/crypto';
import { getClientIp } from '@/lib/net-utils';

// ---------------------------------------------------------------------------
// Rate limiter en memoria: 10 intentos por IP por minuto
// ---------------------------------------------------------------------------
const RATE_LIMIT   = 10;
const RATE_WINDOW  = 60_000; // ms

const ipCounters = new Map<string, { count: number; resetAt: number }>();

function checkRate(ip: string): { ok: boolean; retryAfter: number } {
  const now = Date.now();
  const entry = ipCounters.get(ip);

  if (!entry || now >= entry.resetAt) {
    ipCounters.set(ip, { count: 1, resetAt: now + RATE_WINDOW });
    return { ok: true, retryAfter: 0 };
  }
  if (entry.count >= RATE_LIMIT) {
    return { ok: false, retryAfter: Math.ceil((entry.resetAt - now) / 1000) };
  }
  entry.count++;
  return { ok: true, retryAfter: 0 };
}

function getIp(req: NextRequest): string {
  return getClientIp(req) ?? req.headers.get('x-real-ip') ?? 'unknown';
}

// ---------------------------------------------------------------------------
// Validación del body
// ---------------------------------------------------------------------------
const bodySchema = z.object({
  schema_version:   z.number().optional(),
  enrollment_token: z.string(),
});

export async function POST(req: NextRequest) {
  const ip = getIp(req);
  const rl = checkRate(ip);
  if (!rl.ok) {
    return NextResponse.json(
      { error: 'demasiados intentos' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfter) } },
    );
  }

  let body: unknown;
  try { body = await req.json(); }
  catch { return NextResponse.json({ error: 'body inválido' }, { status: 400 }); }

  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'parámetros incorrectos' }, { status: 400 });
  }

  try {
    return await handleCheck(parsed.data.enrollment_token);
  } catch (err) {
    console.error('[enroll/check] error interno:', err);
    return NextResponse.json({ error: 'error interno del servidor' }, { status: 500 });
  }
}

async function handleCheck(token: string) {
  const prefix       = tokenPrefix(token);
  const submittedHash = sha256hex(token);

  const candidates = await db
    .select()
    .from(enrollmentTokens)
    .where(and(eq(enrollmentTokens.tokenPrefix, prefix), isNull(enrollmentTokens.revokedAt)));

  let matched: typeof enrollmentTokens.$inferSelect | null = null;
  for (const c of candidates) {
    if (safeCompareHex(submittedHash, c.tokenHash)) { matched = c; break; }
  }

  if (!matched) {
    return NextResponse.json({ error: 'token inválido' }, { status: 401 });
  }

  // Determinar scope, nombre de cliente y sede
  let scope: 'organization' | 'client' | 'site' = 'organization';
  let clientName: string | null = null;
  let siteName:   string | null = null;

  if (matched.siteId) {
    scope = 'site';
    const [row] = await db
      .select({ siteName: sites.name, clientName: clients.name })
      .from(sites)
      .innerJoin(clients, eq(sites.clientId, clients.id))
      .where(eq(sites.id, matched.siteId))
      .limit(1);
    siteName   = row?.siteName   ?? null;
    clientName = row?.clientName ?? null;
  } else if (matched.clientId) {
    scope = 'client';
    const [row] = await db
      .select({ name: clients.name })
      .from(clients)
      .where(eq(clients.id, matched.clientId))
      .limit(1);
    clientName = row?.name ?? null;
  }

  return NextResponse.json({ valid: true, scope, client_name: clientName, site_name: siteName });
}
