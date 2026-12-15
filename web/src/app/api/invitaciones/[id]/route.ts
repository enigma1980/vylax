import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { invitationTokens, auditLog } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { requireOrgAdmin, UnauthenticatedError } from '@/lib/dal';

/** DELETE /api/invitaciones/[id] — revoca un token de invitación */
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;

    const inv = await db.query.invitationTokens.findFirst({
      where: eq(invitationTokens.id, id),
    });
    if (!inv) return NextResponse.json({ error: 'Invitación no encontrada' }, { status: 404 });
    if (inv.usedAt)    return NextResponse.json({ error: 'La invitación ya fue usada' }, { status: 409 });
    if (inv.revokedAt) return NextResponse.json({ error: 'La invitación ya estaba anulada' }, { status: 409 });

    const { userId } = await requireOrgAdmin(inv.orgId);

    await db.transaction(async tx => {
      await tx
        .update(invitationTokens)
        .set({ revokedAt: new Date() })
        .where(eq(invitationTokens.id, id));

      await tx.insert(auditLog).values({
        userId,
        orgId: inv.orgId,
        event:    'invitation_revoked',
        metadata: { invitationId: id, email: inv.email },
      });
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof UnauthenticatedError) {
      return NextResponse.json({ error: 'Sin acceso' }, { status: err.reason === 'forbidden' ? 403 : 401 });
    }
    console.error('[invitaciones DELETE]', err);
    return NextResponse.json({ error: 'Error interno' }, { status: 500 });
  }
}
