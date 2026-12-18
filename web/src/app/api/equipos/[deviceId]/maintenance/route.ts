import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { db } from '@/db';
import { maintenanceWindows, devices } from '@/db/schema';
import { and, eq, lte, gte, isNull } from 'drizzle-orm';
import { getSession, UnauthenticatedError } from '@/lib/dal';

function handleErr(e: unknown) {
  const err = e as { httpStatus?: number; message?: string };
  return NextResponse.json({ error: err.message ?? 'Error interno' }, { status: err.httpStatus ?? 500 });
}

async function assertDeviceOwnership(orgId: string, deviceId: string) {
  const device = await db.query.devices.findFirst({ where: eq(devices.id, deviceId) });
  if (!device || device.organizationId !== orgId) {
    const err = new Error('no encontrado') as Error & { httpStatus: number };
    err.httpStatus = 404;
    throw err;
  }
}

/** GET /api/equipos/[deviceId]/maintenance — ventana activa (si existe) */
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ deviceId: string }> },
) {
  try {
    const session = await getSession('route');
    const { deviceId } = await params;
    await assertDeviceOwnership(session.orgId, deviceId);

    const now = new Date();
    const active = await db.query.maintenanceWindows.findFirst({
      where: and(
        eq(maintenanceWindows.deviceId, deviceId),
        eq(maintenanceWindows.orgId, session.orgId),
        lte(maintenanceWindows.startsAt, now),
        gte(maintenanceWindows.endsAt, now),
        isNull(maintenanceWindows.endedEarlyAt),
      ),
    });

    if (!active) return NextResponse.json({ active: null });
    return NextResponse.json({
      active: { id: active.id, endsAt: active.endsAt.toISOString(), reason: active.reason ?? null },
    });
  } catch (e) {
    if (e instanceof UnauthenticatedError) return NextResponse.json({ error: 'no autorizado' }, { status: 401 });
    return handleErr(e);
  }
}

const postSchema = z.object({
  durationHours: z.number().int().min(1).max(168),
  reason:        z.string().max(200).optional(),
});

/** POST /api/equipos/[deviceId]/maintenance — activa mantenimiento (solo admin) */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ deviceId: string }> },
) {
  let session;
  try { session = await getSession('route'); }
  catch (e) {
    if (e instanceof UnauthenticatedError) return NextResponse.json({ error: 'no autorizado' }, { status: 401 });
    throw e;
  }
  if (session.role !== 'admin') return NextResponse.json({ error: 'prohibido' }, { status: 403 });

  const { deviceId } = await params;
  let body: unknown;
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: 'body inválido' }, { status: 400 });
  }
  const parsed = postSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'parámetros incorrectos' }, { status: 400 });

  try {
    await assertDeviceOwnership(session.orgId, deviceId);
    const now    = new Date();
    const endsAt = new Date(now.getTime() + parsed.data.durationHours * 3_600_000);
    const [row]  = await db.insert(maintenanceWindows).values({
      deviceId,
      orgId:           session.orgId,
      startsAt:        now,
      endsAt,
      reason:          parsed.data.reason ?? null,
      createdByUserId: session.userId,
    }).returning({ id: maintenanceWindows.id, endsAt: maintenanceWindows.endsAt });

    return NextResponse.json({ id: row.id, endsAt: row.endsAt.toISOString() });
  } catch (e) { return handleErr(e); }
}

/** DELETE /api/equipos/[deviceId]/maintenance — termina mantenimiento antes (solo admin) */
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ deviceId: string }> },
) {
  let session;
  try { session = await getSession('route'); }
  catch (e) {
    if (e instanceof UnauthenticatedError) return NextResponse.json({ error: 'no autorizado' }, { status: 401 });
    throw e;
  }
  if (session.role !== 'admin') return NextResponse.json({ error: 'prohibido' }, { status: 403 });

  const { deviceId } = await params;

  try {
    await assertDeviceOwnership(session.orgId, deviceId);
    const now = new Date();
    const updated = await db.update(maintenanceWindows)
      .set({ endedEarlyAt: now })
      .where(and(
        eq(maintenanceWindows.deviceId, deviceId),
        eq(maintenanceWindows.orgId, session.orgId),
        lte(maintenanceWindows.startsAt, now),
        gte(maintenanceWindows.endsAt, now),
        isNull(maintenanceWindows.endedEarlyAt),
      ))
      .returning({ id: maintenanceWindows.id });

    if (updated.length === 0) {
      return NextResponse.json({ error: 'No hay mantenimiento activo' }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  } catch (e) { return handleErr(e); }
}
