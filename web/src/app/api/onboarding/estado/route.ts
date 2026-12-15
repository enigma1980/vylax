import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { devices } from '@/db/schema';
import { eq, and } from 'drizzle-orm';
import { getSession, UnauthenticatedError } from '@/lib/dal';

/** GET /api/onboarding/estado?clientId=xxx
 *  Devuelve si el cliente ya tiene algún equipo registrado.
 */
export async function GET(req: NextRequest) {
  try {
    const session  = await getSession('route');
    if (session.role !== 'admin') {
      return NextResponse.json({ error: 'Sin acceso' }, { status: 403 });
    }

    const clientId = req.nextUrl.searchParams.get('clientId');
    if (!clientId) return NextResponse.json({ error: 'Falta clientId' }, { status: 400 });

    const device = await db.query.devices.findFirst({
      columns: { id: true, hostname: true },
      where: and(
        eq(devices.clientId,       clientId),
        eq(devices.organizationId, session.orgId),
      ),
    });

    if (device) {
      return NextResponse.json({ done: true, deviceId: device.id, hostname: device.hostname });
    }
    return NextResponse.json({ done: false });
  } catch (err) {
    if (err instanceof UnauthenticatedError) {
      return NextResponse.json({ error: 'Sin acceso' }, { status: err.reason === 'forbidden' ? 403 : 401 });
    }
    console.error('[onboarding/estado GET]', err);
    return NextResponse.json({ error: 'Error interno' }, { status: 500 });
  }
}
