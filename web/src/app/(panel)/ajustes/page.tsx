import Link from 'next/link';
import { getSession } from '@/lib/dal';

export const metadata = { title: 'Ajustes' };

export default async function AjustesPage() {
  const session   = await getSession('page');
  const isAdmin   = session.role === 'admin';

  return (
    <div className="settings-wrap">
      <h1 className="page-title">Ajustes</h1>
      <div className="settings-grid">
        {isAdmin && (
          <Link href="/ajustes/usuarios" className="settings-card">
            <span className="settings-icon" aria-hidden="true">
              <IconUsers />
            </span>
            <div>
              <div className="settings-name">Usuarios</div>
              <div className="settings-desc">Gestiona los miembros, roles e invitaciones de la organización.</div>
            </div>
          </Link>
        )}
        {isAdmin && (
          <Link href="/ajustes/alertas" className="settings-card">
            <span className="settings-icon" aria-hidden="true">
              <IconBell />
            </span>
            <div>
              <div className="settings-name">Alertas</div>
              <div className="settings-desc">Destinatarios, hora del resumen diario y webhook de notificaciones.</div>
            </div>
          </Link>
        )}
      </div>
    </div>
  );
}

function IconUsers() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <circle cx="9" cy="7" r="4" />
      <path d="M3 21v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75M21 21v-2a4 4 0 0 0-3-3.87" />
    </svg>
  );
}

function IconBell() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
      <path d="M13.73 21a2 2 0 0 1-3.46 0" />
    </svg>
  );
}
