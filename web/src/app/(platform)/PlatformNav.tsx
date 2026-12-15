'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

export function PlatformNav() {
  const pathname = usePathname();

  return (
    <nav className="panel-nav" aria-label="Menú plataforma">
      <Link
        href="/plataforma"
        className={`nav-link${pathname.startsWith('/plataforma') ? ' nav-active' : ''}`}
        aria-label="Organizaciones"
        title="Organizaciones"
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" />
          <rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" />
        </svg>
        <span className="nav-label">Organizaciones</span>
      </Link>
    </nav>
  );
}
