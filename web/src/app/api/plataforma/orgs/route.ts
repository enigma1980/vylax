import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { db } from '@/db';
import { organizations, users, userOrganizations, auditLog, devices } from '@/db/schema';
import { eq, desc, count, inArray, and } from 'drizzle-orm';
import { getPlatformSession, UnauthenticatedError } from '@/lib/dal';

function slugify(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

/** GET /api/plataforma/orgs — lista de organizaciones con admins y nº de equipos */
export async function GET() {
  try {
    await getPlatformSession('route');

    const orgs = await db.select().from(organizations).orderBy(desc(organizations.createdAt));
    if (orgs.length === 0) return NextResponse.json({ orgs: [] });

    const orgIds = orgs.map(o => o.id);

    // Admins de cada organización (role = 'admin')
    const adminRows = await db
      .select({
        orgId: userOrganizations.orgId,
        email: users.email,
        name:  users.name,
      })
      .from(userOrganizations)
      .innerJoin(users, eq(userOrganizations.userId, users.id))
      .where(and(
        inArray(userOrganizations.orgId, orgIds),
        eq(userOrganizations.role, 'admin'),
      ));

    // Conteo de equipos activos por organización
    const countRows = await db
      .select({ orgId: devices.organizationId, n: count() })
      .from(devices)
      .where(inArray(devices.organizationId, orgIds))
      .groupBy(devices.organizationId);

    const countMap = new Map(countRows.map(r => [r.orgId, Number(r.n)]));
    const adminMap = new Map<string, { email: string; name: string | null }[]>();
    for (const r of adminRows) {
      if (!adminMap.has(r.orgId)) adminMap.set(r.orgId, []);
      adminMap.get(r.orgId)!.push({ email: r.email, name: r.name });
    }

    const result = orgs.map(o => ({
      id:          o.id,
      name:        o.name,
      slug:        o.slug,
      maxDevices:  o.maxDevices,
      createdAt:   o.createdAt,
      deviceCount: countMap.get(o.id) ?? 0,
      admins:      adminMap.get(o.id) ?? [],
    }));

    return NextResponse.json({ orgs: result });
  } catch (err) {
    if (err instanceof UnauthenticatedError) {
      return NextResponse.json({ error: 'Sin acceso' }, { status: err.reason === 'forbidden' ? 403 : 401 });
    }
    console.error('[plataforma/orgs GET]', err);
    return NextResponse.json({ error: 'Error interno' }, { status: 500 });
  }
}

const createSchema = z.object({
  name:         z.string().min(1).max(120),
  maxDevices:   z.number().int().positive().nullable().optional(),
  addMeAsAdmin: z.boolean().optional(),
});

/** POST /api/plataforma/orgs — crea una nueva organización */
export async function POST(req: NextRequest) {
  try {
    const session = await getPlatformSession('route');

    let body: unknown;
    try { body = await req.json(); } catch { return NextResponse.json({ error: 'Body inválido' }, { status: 400 }); }

    const parsed = createSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: 'Datos incorrectos' }, { status: 400 });

    const { name, maxDevices = null, addMeAsAdmin = false } = parsed.data;

    const base   = slugify(name) || 'org';
    const suffix = Math.random().toString(36).slice(2, 6);
    const slug   = `${base}-${suffix}`;

    const [org] = await db.transaction(async (tx) => {
      const inserted = await tx
        .insert(organizations)
        .values({ name, slug, maxDevices: maxDevices ?? null })
        .returning();

      if (addMeAsAdmin) {
        await tx.insert(userOrganizations).values({
          userId: session.userId,
          orgId:  inserted[0].id,
          role:   'admin',
        });
      }

      await tx.insert(auditLog).values({
        userId:   session.userId,
        orgId:    inserted[0].id,
        event:    'org_created',
        metadata: { name, addMeAsAdmin },
      });

      return inserted;
    });

    return NextResponse.json({ org: { id: org.id, name: org.name, slug: org.slug } }, { status: 201 });
  } catch (err) {
    if (err instanceof UnauthenticatedError) {
      return NextResponse.json({ error: 'Sin acceso' }, { status: err.reason === 'forbidden' ? 403 : 401 });
    }
    console.error('[plataforma/orgs POST]', err);
    return NextResponse.json({ error: 'Error interno' }, { status: 500 });
  }
}
