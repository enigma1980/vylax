import { redirect } from 'next/navigation';
import { db } from '@/db';
import { userOrganizations, users, invitationTokens } from '@/db/schema';
import { eq, and, ne, inArray, count, isNull } from 'drizzle-orm';
import { getSession } from '@/lib/dal';
import { UsuariosView } from './UsuariosView';

export const metadata = { title: 'Usuarios – Ajustes' };

function tokenPending(t: { usedAt: Date | null; revokedAt: Date | null; expiresAt: Date }) {
  return !t.usedAt && !t.revokedAt && t.expiresAt > new Date();
}

export default async function UsuariosPage() {
  const session = await getSession('page');

  if (session.role !== 'admin') redirect('/ajustes');

  // ── Miembros de la org ────────────────────────────────────────────────────
  const rows = await db
    .select({
      userId:  userOrganizations.userId,
      role:    userOrganizations.role,
      active:  userOrganizations.active,
      email:   users.email,
      name:    users.name,
      hasMfa:  users.twoFaMethod,
    })
    .from(userOrganizations)
    .innerJoin(users, eq(userOrganizations.userId, users.id))
    .where(eq(userOrganizations.orgId, session.orgId));

  // Detectar usuarios con membresías activas en más de una org (limita reset-2FA)
  const userIds = rows.map(r => r.userId);
  const multiOrg = userIds.length > 0
    ? await db
        .select({ userId: userOrganizations.userId, n: count() })
        .from(userOrganizations)
        .where(and(
          inArray(userOrganizations.userId, userIds),
          eq(userOrganizations.active, true),
        ))
        .groupBy(userOrganizations.userId)
    : [];

  const multiOrgSet = new Set(multiOrg.filter(r => Number(r.n) > 1).map(r => r.userId));

  const members = rows.map(r => ({
    id:          r.userId,
    email:       r.email,
    name:        r.name ?? null,
    role:        r.role as 'admin' | 'tecnico',
    active:      r.active,
    hasMfa:      !!r.hasMfa,
    canResetMfa: !multiOrgSet.has(r.userId),
    isYou:       r.userId === session.userId,
  }));

  // ── Invitaciones pendientes ───────────────────────────────────────────────
  const invRows = await db
    .select({
      id:          invitationTokens.id,
      email:       invitationTokens.email,
      inviteeName: invitationTokens.inviteeName,
      role:        invitationTokens.role,
      tokenPrefix: invitationTokens.tokenPrefix,
      expiresAt:   invitationTokens.expiresAt,
      createdAt:   invitationTokens.createdAt,
      usedAt:      invitationTokens.usedAt,
      revokedAt:   invitationTokens.revokedAt,
    })
    .from(invitationTokens)
    .where(and(
      eq(invitationTokens.orgId, session.orgId),
      isNull(invitationTokens.usedAt),
      isNull(invitationTokens.revokedAt),
    ))
    .orderBy(invitationTokens.createdAt);

  const invitations = invRows
    .filter(tokenPending)
    .map(r => ({
      id:          r.id,
      email:       r.email,
      inviteeName: r.inviteeName ?? null,
      role:        r.role as 'admin' | 'tecnico',
      tokenPrefix: r.tokenPrefix,
      expiresAt:   r.expiresAt.toISOString(),
      createdAt:   r.createdAt.toISOString(),
    }));

  const hasSmtp = !!process.env.SMTP_HOST;

  return (
    <UsuariosView
      members={members}
      invitations={invitations}
      orgId={session.orgId}
      myUserId={session.userId}
      hasSmtp={hasSmtp}
    />
  );
}
