import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { db } from '@/db';
import { orgAlertConfig } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { getSession, UnauthenticatedError } from '@/lib/dal';
import { encryptValue } from '@/lib/crypto';

function handleErr(e: unknown) {
  const err = e as { httpStatus?: number; message?: string };
  return NextResponse.json({ error: err.message ?? 'Error interno' }, { status: err.httpStatus ?? 500 });
}

/** GET /api/ajustes/alertas — configuración de alertas de la organización */
export async function GET() {
  try {
    const session = await getSession('route');
    const cfg = await db.query.orgAlertConfig.findFirst({
      where: eq(orgAlertConfig.orgId, session.orgId),
    });
    return NextResponse.json({
      emailRecipients:  cfg?.emailRecipients  ?? [],
      digestHour:       cfg?.digestHour       ?? 8,
      webhookUrl:       cfg?.webhookUrl       ?? null,
      webhookConfigured: !!(cfg?.webhookSecretEncrypted),
    });
  } catch (e) {
    if (e instanceof UnauthenticatedError) return NextResponse.json({ error: 'no autorizado' }, { status: 401 });
    return handleErr(e);
  }
}

const patchSchema = z.object({
  emailRecipients: z.array(z.string().email()).optional(),
  digestHour:      z.number().int().min(0).max(23).optional(),
  webhookUrl:      z.string().url().nullable().optional(),
  webhookSecret:   z.string().nullable().optional(),
});

/** PATCH /api/ajustes/alertas — actualiza configuración (solo admin) */
export async function PATCH(req: NextRequest) {
  let session;
  try { session = await getSession('route'); }
  catch (e) {
    if (e instanceof UnauthenticatedError) return NextResponse.json({ error: 'no autorizado' }, { status: 401 });
    throw e;
  }
  if (session.role !== 'admin') return NextResponse.json({ error: 'prohibido' }, { status: 403 });

  let body: unknown;
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: 'body inválido' }, { status: 400 });
  }
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'parámetros incorrectos' }, { status: 400 });

  const { emailRecipients, digestHour, webhookUrl, webhookSecret } = parsed.data;

  const updateSet: Partial<typeof orgAlertConfig.$inferInsert> = {};
  if (emailRecipients !== undefined) updateSet.emailRecipients = emailRecipients;
  if (digestHour      !== undefined) updateSet.digestHour      = digestHour;
  if (webhookUrl      !== undefined) updateSet.webhookUrl      = webhookUrl ?? null;
  if (webhookSecret   !== undefined) {
    updateSet.webhookSecretEncrypted = webhookSecret ? encryptValue(webhookSecret) : null;
  }

  try {
    await db.insert(orgAlertConfig)
      .values({ orgId: session.orgId, ...updateSet })
      .onConflictDoUpdate({ target: orgAlertConfig.orgId, set: { ...updateSet, updatedAt: new Date() } });
    return NextResponse.json({ ok: true });
  } catch (e) { return handleErr(e); }
}
