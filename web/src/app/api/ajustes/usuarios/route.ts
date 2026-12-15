import { NextResponse } from 'next/server';
import { db } from '@/db';
import { userOrganizations, users } from '@/db/schema';
import { eq, and, inArray, count } from 'drizzle-orm';
import { getSession, UnauthenticatedError } from '@/lib/dal';

/** GET /api/ajustes/usuarios — lista de miembros de la organización activa */
export async function GET() {
  try {
    const session = await getSession('route');

    // Solo admins pueden gestionar usuarios
    if (session.role !== 'admin') {
      return NextResponse.json({ error: 'Sin acceso' }, { status: 403 });
    }

    // Todos los miembros (activos e inactivos) con su info de usuario
    const rows = await db
      .select({
        userId:    userOrganizations.userId,
        role:      userOrganizations.role,
        active:    userOrganizations.active,
        email:     users.email,
        name:      users.name,
        hasMfa:    users.twoFaMethod,
      })
      .from(userOrganizations)
      .innerJoin(users, eq(userOrganizations.userId, users.id))
      .where(eq(userOrganizations.orgId, session.orgId));

    if (rows.length === 0) return NextResponse.json({ users: [] });

    // Detectar quién está en más de una org activa (para limitar reset-2FA)
    const userIds  = rows.map(r => r.userId);
    const orgCounts = await db
      .select({ userId: userOrganizations.userId, n: count() })
      .from(userOrganizations)
      .where(and(
        inArray(userOrganizations.userId, userIds),
        eq(userOrganizations.active, true),
      ))
      .groupBy(userOrganizations.userId);

    const multiOrgSet = new Set(
      orgCounts.filter(r => Number(r.n) > 1).map(r => r.userId),
    );

    const result = rows.map(r => ({
      id:          r.userId,
      email:       r.email,
      name:        r.name,
      role:        r.role,
      active:      r.active,
      hasMfa:      !!r.hasMfa,
      canResetMfa: !multiOrgSet.has(r.userId),
      isYou:       r.userId === session.userId,
    }));

    return NextResponse.json({ users: result });
  } catch (err) {
    if (err instanceof UnauthenticatedError) {
      return NextResponse.json({ error: 'Sin acceso' }, { status: err.reason === 'forbidden' ? 403 : 401 });
    }
    console.error('[ajustes/usuarios GET]', err);
    return NextResponse.json({ error: 'Error interno' }, { status: 500 });
  }
}
