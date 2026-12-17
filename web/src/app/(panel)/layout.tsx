import { getSession } from '@/lib/dal';
import { db } from '@/db';
import { organizations, users, userOrganizations, devices } from '@/db/schema';
import { eq, and, count } from 'drizzle-orm';
import { PanelNav } from './PanelNav';
import { SearchBar } from './SearchBar';
import { AvatarMenu } from './AvatarMenu';
import { HeaderBreadcrumb } from './HeaderBreadcrumb';
import { BreadcrumbProvider } from '@/lib/breadcrumb';

export default async function PanelLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession('page');

  const [user, org, pendingResult, userOrgsResult] = await Promise.all([
    db.query.users.findFirst({ columns: { email: true, isPlatformAdmin: true }, where: eq(users.id, session.userId) }),
    db.query.organizations.findFirst({ where: eq(organizations.id, session.orgId) }),
    db
      .select({ n: count() })
      .from(devices)
      .where(and(eq(devices.organizationId, session.orgId), eq(devices.status, 'pending_assignment'))),
    db
      .select({ id: organizations.id, name: organizations.name })
      .from(userOrganizations)
      .innerJoin(organizations, eq(userOrganizations.orgId, organizations.id))
      .where(and(eq(userOrganizations.userId, session.userId), eq(userOrganizations.active, true))),
  ]);

  const pendingCount = Number(pendingResult[0]?.n ?? 0);
  const userOrgs = userOrgsResult ?? [];

  return (
    <BreadcrumbProvider>
      <div className="panel-wrap">
        <header className="panel-header">
          <a href="/" className="panel-header-logo" aria-label="Inicio">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/guaitiq-logo-blanco.png" alt="Guaitiq" height={28} style={{ display: 'block' }} />
          </a>

          <HeaderBreadcrumb
            orgs={userOrgs}
            currentOrgId={session.orgId}
          />

          <SearchBar />

          <div className="panel-header-right">
            <AvatarMenu
              email={user?.email ?? session.userId}
              orgs={userOrgs}
              currentOrgId={session.orgId}
              isPlatformAdmin={user?.isPlatformAdmin ?? false}
            />
          </div>
        </header>

        <div className="panel-body">
          <PanelNav pendingCount={pendingCount} isPlatformAdmin={user?.isPlatformAdmin ?? false} />
          <main className="panel-content">
            {children}
          </main>
        </div>
      </div>
    </BreadcrumbProvider>
  );
}
