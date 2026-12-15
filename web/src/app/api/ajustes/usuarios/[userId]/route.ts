import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { db } from '@/db';
import { userOrganizations, sessions, auditLog } from '@/db/schema';
import { eq, and } from 'drizzle-orm';
import { getSession, UnauthenticatedError } from '@/lib/dal';

const schema = z.object({
  role:   z.enum(['admin', 'tecnico']).optional(),
  active: z.boolean().optional(),
}).refine(d => d.role !== undefined || d.active !== undefined, {
  message: 'Se requiere "role" o "active"',
});

/** PATCH /api/ajustes/usuarios/[userId] — cambia rol o estado activo */
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ userId: string }> },
) {
  try {
    const session  = await getSession('route');
    if (session.role !== 'admin') {
      return NextResponse.json({ error: 'Sin acceso' }, { status: 403 });
    }

    const { userId: targetId } = await params;
    if (targetId === session.userId) {
      return NextResponse.json({ error: 'No puedes modificarte a ti mismo.' }, { status: 400 });
    }

    let body: unknown;
    try { body = await req.json(); } catch { return NextResponse.json({ error: 'Body inválido' }, { status: 400 }); }

    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Datos incorrectos' }, { status: 400 });
    }

    // Verificar que el objetivo pertenece a esta org
    const target = await db.query.userOrganizations.findFirst({
      where: and(
        eq(userOrganizations.userId, targetId),
        eq(userOrganizations.orgId, session.orgId),
      ),
    });
    if (!target) return NextResponse.json({ error: 'Usuario no encontrado en esta organización.' }, { status: 404 });

    const { role, active } = parsed.data;
    const ip        = req.headers.get('x-forwarded-for') ?? null;
    const userAgent = req.headers.get('user-agent');

    if (role !== undefined) {
      await db.update(userOrganizations)
        .set({ role })
        .where(and(eq(userOrganizations.userId, targetId), eq(userOrganizations.orgId, session.orgId)));

      await db.insert(auditLog).values({
        userId: session.userId, orgId: session.orgId,
        event:    'user_role_changed',
        ip, userAgent,
        metadata: { targetUserId: targetId, from: target.role, to: role },
      });
    }

    if (active !== undefined) {
      await db.update(userOrganizations)
        .set({ active })
        .where(and(eq(userOrganizations.userId, targetId), eq(userOrganizations.orgId, session.orgId)));

      if (!active) {
        // Cerrar sesiones activas del usuario en esta org
        await db.delete(sessions).where(and(
          eq(sessions.userId, targetId),
          eq(sessions.orgId,  session.orgId),
        ));
      }

      await db.insert(auditLog).values({
        userId: session.userId, orgId: session.orgId,
        event:    active ? 'user_activated' : 'user_deactivated',
        ip, userAgent,
        metadata: { targetUserId: targetId },
      });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof UnauthenticatedError) {
      return NextResponse.json({ error: 'Sin acceso' }, { status: err.reason === 'forbidden' ? 403 : 401 });
    }
    console.error('[ajustes/usuarios PATCH]', err);
    return NextResponse.json({ error: 'Error interno' }, { status: 500 });
  }
}
