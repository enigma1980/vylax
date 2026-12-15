import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { db } from '@/db';
import { invitationTokens, organizations } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { requireOrgAdmin, UnauthenticatedError } from '@/lib/dal';
import { sha256hex } from '@/lib/crypto';
import { sendEmail } from '@/lib/mail';
import { appUrl } from '@/lib/app-url';

const schema = z.object({ token: z.string().length(64) });

/** POST /api/invitaciones/[id]/enviar — envía el enlace de invitación por correo */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;

    let body: unknown;
    try { body = await req.json(); } catch { return NextResponse.json({ error: 'Body inválido' }, { status: 400 }); }
    const parsed = schema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: 'Token inválido' }, { status: 400 });

    const { token } = parsed.data;

    const inv = await db.query.invitationTokens.findFirst({
      where: eq(invitationTokens.id, id),
    });
    if (!inv) return NextResponse.json({ error: 'Invitación no encontrada' }, { status: 404 });
    if (inv.usedAt)    return NextResponse.json({ error: 'La invitación ya fue usada' }, { status: 409 });
    if (inv.revokedAt) return NextResponse.json({ error: 'La invitación ha sido anulada' }, { status: 409 });
    if (inv.expiresAt < new Date()) return NextResponse.json({ error: 'La invitación ha caducado' }, { status: 409 });

    // Verificar que el token coincide con el hash almacenado
    if (sha256hex(token) !== inv.tokenHash) {
      return NextResponse.json({ error: 'Token no coincide' }, { status: 400 });
    }

    await requireOrgAdmin(inv.orgId);

    const org = await db.query.organizations.findFirst({ where: eq(organizations.id, inv.orgId) });
    const orgName = org?.name ?? 'Guaitiq';

    const link = `${appUrl()}/activar#${token}`;
    const expiresStr = inv.expiresAt.toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' });
    const greeting = inv.inviteeName ? `Hola, ${inv.inviteeName}:` : 'Hola:';
    const roleLabel = inv.role === 'admin' ? 'administrador/a' : 'técnico/a';

    await sendEmail({
      to:      inv.email,
      subject: `Invitación para unirte a ${orgName} en Guaitiq`,
      text: [
        greeting,
        `Has sido invitado/a a unirte a ${orgName} en Guaitiq RMM como ${roleLabel}.`,
        `Accede al enlace de activación (válido hasta el ${expiresStr}):`,
        link,
        'Si no esperabas esta invitación, puedes ignorar este correo.',
      ].join('\n\n'),
      html: `<!DOCTYPE html>
<html lang="es">
<body style="font-family:sans-serif;max-width:560px;margin:0 auto;color:#111">
  <p>${greeting}</p>
  <p>Has sido invitado/a a unirte a <strong>${orgName}</strong> en Guaitiq RMM como <strong>${roleLabel}</strong>.</p>
  <p>Accede al enlace de activación (válido hasta el ${expiresStr}):</p>
  <p><a href="${link}" style="background:#4f46e5;color:#fff;padding:10px 20px;text-decoration:none;border-radius:6px;display:inline-block">Activar cuenta</a></p>
  <p style="font-size:12px;color:#666">Si el botón no funciona, copia esta dirección en tu navegador:<br>${link}</p>
  <p style="font-size:12px;color:#666">Si no esperabas esta invitación, puedes ignorar este correo.</p>
</body>
</html>`,
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof UnauthenticatedError) {
      return NextResponse.json({ error: 'Sin acceso' }, { status: err.reason === 'forbidden' ? 403 : 401 });
    }
    console.error('[invitaciones enviar]', err);
    return NextResponse.json({ error: 'Error interno' }, { status: 500 });
  }
}
