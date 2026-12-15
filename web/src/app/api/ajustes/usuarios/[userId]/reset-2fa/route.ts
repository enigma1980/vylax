import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { userOrganizations, users, sessions, auditLog } from '@/db/schema';
import { eq, and, ne, count } from 'drizzle-orm';
import { getSession, UnauthenticatedError } from '@/lib/dal';

/** POST /api/ajustes/usuarios/[userId]/reset-2fa
 *  Solo permitido si el usuario pertenece ÚNICAMENTE a esta organización.
 *  Si está en más orgs, solo el admin de plataforma puede reiniciar el 2FA.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ userId: string }> },
) {
  try {
    const session = await getSession('route');
    if (session.role !== 'admin') {
      return NextResponse.json({ error: 'Sin acceso' }, { status: 403 });
    }

    const { userId: targetId } = await params;
    if (targetId === session.userId) {
      return NextResponse.json({ error: 'No puedes reiniciar tu propio 2FA.' }, { status: 400 });
    }

    // Verificar que el objetivo pertenece a esta org
    const target = await db.query.userOrganizations.findFirst({
      where: and(
        eq(userOrganizations.userId, targetId),
        eq(userOrganizations.orgId, session.orgId),
      ),
    });
    if (!target) {
      return NextResponse.json({ error: 'Usuario no encontrado en esta organización.' }, { status: 404 });
    }

    // Solo se puede reiniciar si el usuario pertenece ÚNICAMENTE a esta org
    const otherOrgs = await db
      .select({ n: count() })
      .from(userOrganizations)
      .where(and(
        eq(userOrganizations.userId, targetId),
        ne(userOrganizations.orgId, session.orgId),
        eq(userOrganizations.active, true),
      ));

    if (Number(otherOrgs[0]?.n) > 0) {
      return NextResponse.json({
        error: 'Este usuario pertenece a más de una organización. Solo el administrador de plataforma puede reiniciar su 2FA.',
      }, { status: 403 });
    }

    // Reiniciar 2FA: eliminar secreto TOTP y datos de autenticación
    await db.update(users)
      .set({
        twoFaMethod:          null,
        totpSecretEncrypted:  null,
        totpVerified:         false,
        recoveryCodes:        null,
        emailCodeAttempts:    0,
      })
      .where(eq(users.id, targetId));

    // Cerrar sesiones del usuario en esta org para que configure el 2FA al volver a entrar
    await db.delete(sessions).where(and(
      eq(sessions.userId, targetId),
      eq(sessions.orgId,  session.orgId),
    ));

    const ip        = req.headers.get('x-forwarded-for') ?? null;
    const userAgent = req.headers.get('user-agent');
    await db.insert(auditLog).values({
      userId: session.userId, orgId: session.orgId,
      event:    'user_2fa_reset',
      ip, userAgent,
      metadata: { targetUserId: targetId },
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof UnauthenticatedError) {
      return NextResponse.json({ error: 'Sin acceso' }, { status: err.reason === 'forbidden' ? 403 : 401 });
    }
    console.error('[reset-2fa POST]', err);
    return NextResponse.json({ error: 'Error interno' }, { status: 500 });
  }
}
