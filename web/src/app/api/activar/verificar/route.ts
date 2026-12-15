import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { db } from '@/db';
import { invitationTokens, organizations, users } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { sha256hex } from '@/lib/crypto';

const schema = z.object({ token: z.string().length(64) });

/**
 * POST /api/activar/verificar — valida el token de invitación y devuelve metadatos.
 * Sin efectos en la BD. El token viene del fragmento # de la URL.
 */
export async function POST(req: NextRequest) {
  let body: unknown;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'Body inválido' }, { status: 400 }); }

  const parsed = schema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'Token inválido' }, { status: 400 });

  const { token } = parsed.data;
  const tokenHash  = sha256hex(token);

  const inv = await db.query.invitationTokens.findFirst({
    where: eq(invitationTokens.tokenHash, tokenHash),
  });

  if (!inv)        return NextResponse.json({ error: 'Invitación no válida.' }, { status: 404 });
  if (inv.usedAt)  return NextResponse.json({ error: 'Esta invitación ya fue utilizada.' }, { status: 409 });
  if (inv.revokedAt) return NextResponse.json({ error: 'Esta invitación ha sido anulada.' }, { status: 410 });
  if (inv.expiresAt < new Date()) return NextResponse.json({ error: 'Esta invitación ha caducado.' }, { status: 410 });

  const org = await db.query.organizations.findFirst({ where: eq(organizations.id, inv.orgId) });

  // ¿Ya existe una cuenta con este correo?
  const existingUser = await db.query.users.findFirst({
    columns: { id: true },
    where: eq(users.email, inv.email),
  });

  return NextResponse.json({
    invId:       inv.id,
    email:       inv.email,
    inviteeName: inv.inviteeName,
    role:        inv.role,
    orgName:     org?.name ?? 'Desconocida',
    expiresAt:   inv.expiresAt,
    exists:      !!existingUser,
  });
}
