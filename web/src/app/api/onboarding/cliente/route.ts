import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { db } from '@/db';
import { clients, sites, enrollmentTokens, auditLog } from '@/db/schema';
import { generateEnrollmentToken, sha256hex, tokenPrefix, encryptValue } from '@/lib/crypto';
import { getSession, UnauthenticatedError } from '@/lib/dal';

const schema = z.object({
  clientName: z.string().min(1).max(200).trim(),
  siteName:   z.string().min(1).max(200).trim(),
  publicIp:   z.string().max(45).optional().or(z.literal('')),
});

/** POST /api/onboarding/cliente
 *  Crea cliente + sede (con IP opcional) + token en un solo paso.
 *  Solo para administradores con onboarding pendiente.
 */
export async function POST(req: NextRequest) {
  try {
    const session = await getSession('route');
    if (session.role !== 'admin') {
      return NextResponse.json({ error: 'Sin acceso' }, { status: 403 });
    }

    let body: unknown;
    try { body = await req.json(); } catch {
      return NextResponse.json({ error: 'Body inválido' }, { status: 400 });
    }

    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Datos incorrectos' }, { status: 400 });
    }

    const { clientName, siteName, publicIp } = parsed.data;
    const { orgId, userId } = session;

    const rawToken  = generateEnrollmentToken();
    const hash      = sha256hex(rawToken);
    const prefix    = tokenPrefix(rawToken);
    let   encrypted: string | null = null;
    try { encrypted = encryptValue(rawToken); } catch { /* si no hay clave, queda null */ }

    const result = await db.transaction(async tx => {
      const [client] = await tx.insert(clients).values({
        organizationId: orgId,
        name: clientName,
      }).returning({ id: clients.id });

      const ips = publicIp ? [publicIp] : [];
      const [site] = await tx.insert(sites).values({
        organizationId: orgId,
        clientId: client.id,
        name: siteName,
        publicIps: ips,
      }).returning({ id: sites.id });

      const [token] = await tx.insert(enrollmentTokens).values({
        organizationId:  orgId,
        clientId:        client.id,
        siteId:          site.id,
        tokenHash:       hash,
        tokenPrefix:     prefix,
        tokenEncrypted:  encrypted,
        label:           `Alta ${clientName}`,
      }).returning({ id: enrollmentTokens.id });

      await tx.insert(auditLog).values([
        { userId, orgId, event: 'client_created',  metadata: { clientId: client.id, name: clientName } },
        { userId, orgId, event: 'site_created',    metadata: { siteId: site.id, clientId: client.id, name: siteName } },
        { userId, orgId, event: 'token_created',   metadata: { tokenId: token.id, clientId: client.id, prefix } },
      ]);

      return { clientId: client.id, siteId: site.id, tokenId: token.id };
    });

    // Devolvemos el prefix (8 chars) para display; el token completo solo se obtiene via /reveal
    return NextResponse.json({ ...result, prefix: prefix }, { status: 201 });
  } catch (err) {
    if (err instanceof UnauthenticatedError) {
      return NextResponse.json({ error: 'Sin acceso' }, { status: err.reason === 'forbidden' ? 403 : 401 });
    }
    console.error('[onboarding/cliente POST]', err);
    return NextResponse.json({ error: 'Error interno' }, { status: 500 });
  }
}
