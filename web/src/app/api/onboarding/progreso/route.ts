import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { db } from '@/db';
import { organizations } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { getSession, UnauthenticatedError } from '@/lib/dal';

const schema = z.union([
  z.object({ step: z.literal(2), clientId: z.string().uuid(), tokenId: z.string().uuid() }),
  z.object({ step: z.literal(3) }),
]);

/** PATCH /api/onboarding/progreso
 *  Guarda el paso actual del asistente en la organización (lado servidor).
 *  Solo para administradores con onboarding pendiente.
 */
export async function PATCH(req: NextRequest) {
  try {
    const session = await getSession('route');
    if (session.role !== 'admin') {
      return NextResponse.json({ error: 'Sin acceso' }, { status: 403 });
    }

    let body: unknown;
    try { body = await req.json(); } catch {
      return NextResponse.json({ error: 'Body inválido' }, { status: 400 });
    }

    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Datos incorrectos' }, { status: 400 });
    }

    const values: Record<string, unknown> = { onboardingStep: parsed.data.step };
    if (parsed.data.step === 2) {
      values.onboardingClientId = parsed.data.clientId;
      values.onboardingTokenId  = parsed.data.tokenId;
    }

    await db.update(organizations)
      .set(values)
      .where(eq(organizations.id, session.orgId));

    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof UnauthenticatedError) {
      return NextResponse.json({ error: 'Sin acceso' }, { status: err.reason === 'forbidden' ? 403 : 401 });
    }
    console.error('[onboarding/progreso PATCH]', err);
    return NextResponse.json({ error: 'Error interno' }, { status: 500 });
  }
}
