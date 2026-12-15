import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { db } from '@/db';
import { invitationTokens, organizations, auditLog } from '@/db/schema';
import { eq, and, desc } from 'drizzle-orm';
import { requireOrgAdmin, UnauthenticatedError } from '@/lib/dal';
import { generateInvitationToken, invitationTokenPrefix, sha256hex } from '@/lib/crypto';
import { appUrl } from '@/lib/app-url';

function tokenStatus(t: { usedAt: Date | null; revokedAt: Date | null; expiresAt: Date }): string {
  if (t.usedAt)    return 'used';
  if (t.revokedAt) return 'revoked';
  if (t.expiresAt < new Date()) return 'expired';
  return 'pending';
}

/** GET /api/invitaciones?orgId=xxx — lista invitaciones de una organización */
export async function GET(req: NextRequest) {
  try {
    const orgId = req.nextUrl.searchParams.get('orgId');
    if (!orgId) return NextResponse.json({ error: 'Falta orgId' }, { status: 400 });

    await requireOrgAdmin(orgId);

    const rows = await db
      .select()
      .from(invitationTokens)
      .where(eq(invitationTokens.orgId, orgId))
      .orderBy(desc(invitationTokens.createdAt));

    const tokens = rows.map(r => ({
      id:           r.id,
      email:        r.email,
      inviteeName:  r.inviteeName,
      role:         r.role,
      tokenPrefix:  r.tokenPrefix,
      expiresAt:    r.expiresAt,
      createdAt:    r.createdAt,
      usedAt:       r.usedAt,
      revokedAt:    r.revokedAt,
      status:       tokenStatus(r),
    }));

    return NextResponse.json({ tokens });
  } catch (err) {
    if (err instanceof UnauthenticatedError) {
      return NextResponse.json({ error: 'Sin acceso' }, { status: err.reason === 'forbidden' ? 403 : 401 });
    }
    console.error('[invitaciones GET]', err);
    return NextResponse.json({ error: 'Error interno' }, { status: 500 });
  }
}

const createSchema = z.object({
  orgId:       z.string().uuid(),
  email:       z.string().email(),
  role:        z.enum(['admin', 'tecnico']),
  inviteeName: z.string().max(120).optional(),
});

/** POST /api/invitaciones — crea un token de invitación */
export async function POST(req: NextRequest) {
  try {
    let body: unknown;
    try { body = await req.json(); } catch { return NextResponse.json({ error: 'Body inválido' }, { status: 400 }); }

    const parsed = createSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: 'Datos incorrectos', details: parsed.error.flatten() }, { status: 400 });

    const { orgId, email, role, inviteeName } = parsed.data;
    const { userId } = await requireOrgAdmin(orgId);

    // Verificar que la organización existe
    const org = await db.query.organizations.findFirst({ where: eq(organizations.id, orgId) });
    if (!org) return NextResponse.json({ error: 'Organización no encontrada' }, { status: 404 });

    const rawToken   = generateInvitationToken();
    const tokenHash  = sha256hex(rawToken);
    const prefix     = invitationTokenPrefix(rawToken);
    const expiresAt  = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 días

    const [inv] = await db.transaction(async tx => {
      const inserted = await tx
        .insert(invitationTokens)
        .values({
          tokenHash,
          tokenPrefix:     prefix,
          orgId,
          role,
          email:           email.toLowerCase(),
          inviteeName:     inviteeName ?? null,
          invitedByUserId: userId,
          expiresAt,
        })
        .returning();

      await tx.insert(auditLog).values({
        userId,
        orgId,
        event:    'invitation_created',
        metadata: { email: email.toLowerCase(), role, inviteeName: inviteeName ?? null },
      });

      return inserted;
    });

    const link = `${appUrl()}/activar#${rawToken}`;

    return NextResponse.json({ id: inv.id, token: rawToken, link, expiresAt: inv.expiresAt }, { status: 201 });
  } catch (err) {
    if (err instanceof UnauthenticatedError) {
      return NextResponse.json({ error: 'Sin acceso' }, { status: err.reason === 'forbidden' ? 403 : 401 });
    }
    console.error('[invitaciones POST]', err);
    return NextResponse.json({ error: 'Error interno' }, { status: 500 });
  }
}
