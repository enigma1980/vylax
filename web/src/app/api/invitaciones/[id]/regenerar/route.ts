import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { invitationTokens, auditLog } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { requireOrgAdmin, UnauthenticatedError } from '@/lib/dal';
import { generateInvitationToken, invitationTokenPrefix, sha256hex } from '@/lib/crypto';
import { appUrl } from '@/lib/app-url';

/** POST /api/invitaciones/[id]/regenerar — revoca el token actual y genera uno nuevo */
export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;

    const old = await db.query.invitationTokens.findFirst({
      where: eq(invitationTokens.id, id),
    });
    if (!old) return NextResponse.json({ error: 'Invitación no encontrada' }, { status: 404 });
    if (old.usedAt) return NextResponse.json({ error: 'La invitación ya fue usada' }, { status: 409 });

    const { userId } = await requireOrgAdmin(old.orgId);

    const rawToken  = generateInvitationToken();
    const tokenHash = sha256hex(rawToken);
    const prefix    = invitationTokenPrefix(rawToken);
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    const [inv] = await db.transaction(async tx => {
      // Revocar el anterior
      await tx
        .update(invitationTokens)
        .set({ revokedAt: new Date() })
        .where(eq(invitationTokens.id, id));

      // Crear el nuevo
      const inserted = await tx
        .insert(invitationTokens)
        .values({
          tokenHash,
          tokenPrefix:     prefix,
          orgId:           old.orgId,
          role:            old.role,
          email:           old.email,
          inviteeName:     old.inviteeName,
          invitedByUserId: userId,
          expiresAt,
        })
        .returning();

      await tx.insert(auditLog).values({
        userId,
        orgId: old.orgId,
        event:    'invitation_regenerated',
        metadata: { oldId: id, email: old.email, role: old.role },
      });

      return inserted;
    });

    const link = `${appUrl()}/activar#${rawToken}`;

    return NextResponse.json({ id: inv.id, token: rawToken, link, expiresAt: inv.expiresAt });
  } catch (err) {
    if (err instanceof UnauthenticatedError) {
      return NextResponse.json({ error: 'Sin acceso' }, { status: err.reason === 'forbidden' ? 403 : 401 });
    }
    console.error('[invitaciones regenerar]', err);
    return NextResponse.json({ error: 'Error interno' }, { status: 500 });
  }
}
