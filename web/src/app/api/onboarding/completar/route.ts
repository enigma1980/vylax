import { NextResponse } from 'next/server';
import { db } from '@/db';
import { organizations } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { getSession, UnauthenticatedError } from '@/lib/dal';

/** POST /api/onboarding/completar
 *  Marca el asistente de primeros pasos como terminado para esta org.
 */
export async function POST() {
  try {
    const session = await getSession('route');
    if (session.role !== 'admin') {
      return NextResponse.json({ error: 'Sin acceso' }, { status: 403 });
    }

    await db.update(organizations)
      .set({ onboardingCompletedAt: new Date() })
      .where(eq(organizations.id, session.orgId));

    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof UnauthenticatedError) {
      return NextResponse.json({ error: 'Sin acceso' }, { status: err.reason === 'forbidden' ? 403 : 401 });
    }
    console.error('[onboarding/completar POST]', err);
    return NextResponse.json({ error: 'Error interno' }, { status: 500 });
  }
}
