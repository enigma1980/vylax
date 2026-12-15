import { getPlatformSession } from '@/lib/dal';
import { db } from '@/db';
import { users } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { AvatarMenu } from '@/app/(panel)/AvatarMenu';
import { PlatformNav } from './PlatformNav';

export default async function PlatformLayout({ children }: { children: React.ReactNode }) {
  const session = await getPlatformSession('page');

  const user = await db.query.users.findFirst({
    columns: { email: true },
    where: eq(users.id, session.userId),
  });

  return (
    <div className="panel-wrap">
      <header className="panel-header">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <a href="/plataforma" className="panel-header-logo" aria-label="Inicio plataforma">
          <img src="/guaitiq-logo-blanco.png" alt="Guaitiq" height={28} style={{ display: 'block' }} />
        </a>
        <span style={{
          fontSize: '11px', fontWeight: 700, letterSpacing: '0.1em',
          color: 'var(--accent)', textTransform: 'uppercase', flexShrink: 0,
        }}>
          Plataforma
        </span>
        <div className="panel-header-right">
          {session.orgId && (
            <a
              href="/"
              style={{
                fontSize: '13px', color: 'var(--text-sec)', textDecoration: 'none',
                display: 'inline-flex', alignItems: 'center', gap: '5px',
              }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M19 12H5M12 5l-7 7 7 7" />
              </svg>
              Volver al panel
            </a>
          )}
          <AvatarMenu
            email={user?.email ?? session.userId}
            orgs={[]}
            currentOrgId={session.orgId ?? ''}
            isPlatformAdmin={true}
          />
        </div>
      </header>

      <div className="panel-body">
        <PlatformNav />
        <main className="panel-content">
          {children}
        </main>
      </div>
    </div>
  );
}
