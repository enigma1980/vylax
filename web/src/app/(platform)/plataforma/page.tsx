import { getPlatformSession } from '@/lib/dal';
import { db } from '@/db';
import { organizations, users, userOrganizations, devices } from '@/db/schema';
import { eq, desc, count, inArray, and } from 'drizzle-orm';
import { PlataformaView } from './PlataformaView';

export default async function PlataformaPage() {
  await getPlatformSession('page');

  const orgs = await db.select().from(organizations).orderBy(desc(organizations.createdAt));

  let orgList: React.ComponentProps<typeof PlataformaView>['orgs'] = [];

  if (orgs.length > 0) {
    const orgIds = orgs.map(o => o.id);

    const [adminRows, countRows] = await Promise.all([
      db
        .select({ orgId: userOrganizations.orgId, email: users.email, name: users.name })
        .from(userOrganizations)
        .innerJoin(users, eq(userOrganizations.userId, users.id))
        .where(and(inArray(userOrganizations.orgId, orgIds), eq(userOrganizations.role, 'admin'))),
      db
        .select({ orgId: devices.organizationId, n: count() })
        .from(devices)
        .where(inArray(devices.organizationId, orgIds))
        .groupBy(devices.organizationId),
    ]);

    const countMap  = new Map(countRows.map(r => [r.orgId, Number(r.n)]));
    const adminMap  = new Map<string, { email: string; name: string | null }[]>();
    for (const r of adminRows) {
      if (!adminMap.has(r.orgId)) adminMap.set(r.orgId, []);
      adminMap.get(r.orgId)!.push({ email: r.email, name: r.name });
    }

    orgList = orgs.map(o => ({
      id:          o.id,
      name:        o.name,
      slug:        o.slug,
      maxDevices:  o.maxDevices ?? null,
      createdAt:   o.createdAt!.toISOString(),
      deviceCount: countMap.get(o.id) ?? 0,
      admins:      adminMap.get(o.id) ?? [],
    }));
  }

  const hasSmtp = !!process.env.SMTP_HOST;
  return <PlataformaView orgs={orgList} hasSmtp={hasSmtp} />;
}
