'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { AuthAside } from '../../AuthAside';

interface Org { id: string; name: string; role: string }

export function OrgSelect({ orgs, isPlatformAdmin = false }: { orgs: Org[]; isPlatformAdmin?: boolean }) {
  const [error,   setError]   = useState('');
  const [loading, setLoading] = useState<string | null>(null);
  const router = useRouter();

  async function select(orgId: string) {
    setLoading(orgId); setError('');
    try {
      const res  = await fetch('/api/auth/org/select', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orgId }),
      });
      const data = await res.json() as { error?: string };
      if (!res.ok) { setError(data.error ?? 'Error al seleccionar la organización.'); return; }
      router.push('/');
    } catch { setError('Error de red.'); }
    finally { setLoading(null); }
  }

  // Admin de plataforma sin ninguna organización
  if (isPlatformAdmin && orgs.length === 0) {
    return (
      <div className="auth-split">
        <main className="auth-left">
          <div className="auth-card">
            <div className="auth-logo">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/guaitiq-logo-blanco.png" alt="Guaitiq" height={40} style={{ display: 'block' }} />
            </div>
            <div className="auth-heading-wrap">
              <h1 className="auth-heading">Consola de plataforma</h1>
              <p className="auth-sub">Tu cuenta aún no pertenece a ninguna organización</p>
            </div>
            <a href="/plataforma" className="btn btn-primary" style={{ textDecoration: 'none', textAlign: 'center' }}>
              Acceder a la consola de plataforma
            </a>
          </div>
          <div className="auth-footer">
            <a href="#">Condiciones del servicio</a>
            <a href="#">Privacidad</a>
          </div>
        </main>
        <AuthAside />
      </div>
    );
  }

  return (
    <div className="auth-split">
      <main className="auth-left">
        <div className="auth-card">
          <div className="auth-logo">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/guaitiq-logo-blanco.png" alt="Guaitiq" height={40} style={{ display: 'block' }} />
          </div>

          <div className="auth-heading-wrap">
            <h1 className="auth-heading">Selecciona una organización</h1>
            <p className="auth-sub">
              {orgs.length > 1 ? 'Tu cuenta pertenece a varias organizaciones' : 'Accede a tu organización'}
            </p>
          </div>

          <div className="org-list">
            {orgs.map(org => (
              <button
                key={org.id}
                className="org-item"
                onClick={() => select(org.id)}
                disabled={loading !== null}
              >
                <div>
                  <div style={{ fontWeight: 500 }}>{org.name}</div>
                  <div className="org-role">{org.role === 'admin' ? 'Administrador' : 'Técnico'}</div>
                </div>
                {loading === org.id
                  ? <span style={{ fontSize: '0.8rem', color: 'var(--text-sec)' }}>…</span>
                  : <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                      <path d="M6 4l4 4-4 4" stroke="var(--text-sec)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
                    </svg>
                }
              </button>
            ))}
          </div>

          {isPlatformAdmin && (
            <div style={{ borderTop: '1px solid var(--border)', paddingTop: '1rem', marginTop: '0.25rem' }}>
              <a
                href="/plataforma"
                style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', color: 'var(--accent)', textDecoration: 'none' }}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/>
                  <rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>
                </svg>
                Consola de plataforma
              </a>
            </div>
          )}

          {error && <p className="form-error">{error}</p>}
        </div>
        <div className="auth-footer">
          <a href="#">Condiciones del servicio</a>
          <a href="#">Privacidad</a>
        </div>
      </main>
      <AuthAside />
    </div>
  );
}
