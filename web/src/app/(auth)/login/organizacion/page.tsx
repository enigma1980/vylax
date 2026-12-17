import { db } from '@/db';
import { userOrganizations, organizations, users } from '@/db/schema';
import { eq, and, inArray } from 'drizzle-orm';
import { getPostMfaSession } from '@/lib/dal';
import { OrgSelect } from './OrgSelect';

export default async function OrganizacionPage() {
  const session = await getPostMfaSession();

  const [memberships, user] = await Promise.all([
    db.query.userOrganizations.findMany({
      where: and(
        eq(userOrganizations.userId, session.userId),
        eq(userOrganizations.active, true),
      ),
    }),
    db.query.users.findFirst({
      columns: { isPlatformAdmin: true },
      where: eq(users.id, session.userId),
    }),
  ]);

  const orgIds = memberships.map(m => m.orgId);
  const orgsData = orgIds.length > 0
    ? await db.select({ id: organizations.id, name: organizations.name })
        .from(organizations)
        .where(inArray(organizations.id, orgIds))
    : [];

  const orgMap = new Map(orgsData.map(o => [o.id, o.name]));
  const orgs = memberships.map(m => ({
    id:   m.orgId,
    name: orgMap.get(m.orgId) ?? m.orgId,
    role: m.role,
  }));

  return <OrgSelect orgs={orgs} isPlatformAdmin={user?.isPlatformAdmin ?? false} />;
}
