'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';

interface OrgAdmin { email: string; name: string | null }

interface OrgRow {
  id:          string;
  name:        string;
  slug:        string;
  maxDevices:  number | null;
  createdAt:   string;
  deviceCount: number;
  admins:      OrgAdmin[];
}

export function PlataformaView({ orgs }: { orgs: OrgRow[] }) {
  const [modal,   setModal]   = useState(false);
  const [name,    setName]    = useState('');
  const [maxDev,  setMaxDev]  = useState('');
  const [addMe,   setAddMe]   = useState(false);
  const [loading, setLoading] = useState(false);
  const [error,   setError]   = useState('');
  const router = useRouter();

  function openModal() {
    setName(''); setMaxDev(''); setAddMe(false); setError('');
    setModal(true);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) { setError('El nombre es obligatorio.'); return; }
    setLoading(true); setError('');
    try {
      const res = await fetch('/api/plataforma/orgs', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name:         name.trim(),
          maxDevices:   maxDev ? parseInt(maxDev, 10) : null,
          addMeAsAdmin: addMe,
        }),
      });
      const data = await res.json() as { error?: string };
      if (!res.ok) { setError(data.error ?? 'Error al crear la organización.'); return; }
      setModal(false);
      router.refresh();
    } catch { setError('Error de red.'); }
    finally { setLoading(false); }
  }

  return (
    <div style={{ maxWidth: '1200px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '20px' }}>

      {/* Cabecera */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h1 style={{ margin: 0, fontSize: '22px', fontWeight: 600 }}>Organizaciones</h1>
        <button className="btn btn-primary" style={{ width: 'auto', paddingInline: '20px' }} onClick={openModal}>
          + Nueva empresa
        </button>
      </div>

      {/* Tabla */}
      {orgs.length === 0 ? (
        <div style={{
          background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 'var(--radius)',
          padding: '48px', textAlign: 'center', color: 'var(--text-sec)',
        }}>
          <p style={{ marginBottom: '16px' }}>No hay organizaciones todavía.</p>
          <button className="btn btn-primary" style={{ width: 'auto', paddingInline: '20px' }} onClick={openModal}>
            Crear primera empresa
          </button>
        </div>
      ) : (
        <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', overflow: 'hidden' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ borderBottom: '1px solid var(--border)' }}>
                {['Nombre', 'Administradores', 'Equipos', 'Límite', 'Alta'].map(h => (
                  <th key={h} style={{ padding: '12px 16px', textAlign: 'left', fontSize: '12px', fontWeight: 600, color: 'var(--text-sec)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {orgs.map((org, i) => (
                <tr key={org.id} style={{ borderBottom: i < orgs.length - 1 ? '1px solid var(--border)' : 'none' }}>
                  <td style={{ padding: '14px 16px' }}>
                    <div style={{ fontWeight: 500 }}>{org.name}</div>
                    <div style={{ fontSize: '12px', color: 'var(--text-sec)' }}>{org.slug}</div>
                  </td>
                  <td style={{ padding: '14px 16px', fontSize: '13px' }}>
                    {org.admins.length === 0
                      ? <span style={{ color: 'var(--text-sec)' }}>—</span>
                      : org.admins.map(a => (
                          <div key={a.email} style={{ color: 'var(--text-sec)' }}>
                            {a.name ? <><span style={{ color: 'var(--text)' }}>{a.name}</span> &lt;{a.email}&gt;</> : a.email}
                          </div>
                        ))
                    }
                  </td>
                  <td style={{ padding: '14px 16px', fontSize: '14px' }}>{org.deviceCount}</td>
                  <td style={{ padding: '14px 16px', fontSize: '14px' }}>
                    {org.maxDevices != null
                      ? <span style={{ color: org.deviceCount >= org.maxDevices ? 'var(--amber)' : 'var(--text)' }}>{org.maxDevices}</span>
                      : <span style={{ color: 'var(--text-sec)' }}>Sin límite</span>
                    }
                  </td>
                  <td style={{ padding: '14px 16px', fontSize: '13px', color: 'var(--text-sec)' }}>
                    {new Date(org.createdAt).toLocaleDateString('es-ES')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Modal Nueva empresa */}
      {modal && (
        <div
          style={{
            position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            zIndex: 100,
          }}
          onClick={e => { if (e.target === e.currentTarget) setModal(false); }}
        >
          <div style={{
            background: 'var(--card)', border: '1px solid var(--border)',
            borderRadius: '16px', padding: '32px', width: '100%', maxWidth: '480px',
            display: 'flex', flexDirection: 'column', gap: '20px',
          }}>
            <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 600 }}>Nueva empresa</h2>

            <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div className="form-field">
                <label htmlFor="org-name">Nombre de la empresa</label>
                <input
                  id="org-name"
                  className="inp"
                  value={name}
                  onChange={e => setName(e.target.value)}
                  placeholder="Ej. Informática Pérez SL"
                  autoFocus
                  required
                />
              </div>

              <div className="form-field">
                <label htmlFor="org-maxdev">Límite de equipos (opcional)</label>
                <input
                  id="org-maxdev"
                  className="inp"
                  type="number"
                  min="1"
                  value={maxDev}
                  onChange={e => setMaxDev(e.target.value)}
                  placeholder="Sin límite"
                />
              </div>

              <div className="check-row">
                <input
                  id="add-me"
                  type="checkbox"
                  checked={addMe}
                  onChange={e => setAddMe(e.target.checked)}
                />
                <label htmlFor="add-me">Añadirme como administrador de esta empresa</label>
              </div>

              {error && <p className="form-error">{error}</p>}

              <div style={{ display: 'flex', gap: '10px', marginTop: '4px' }}>
                <button type="button" className="btn-ghost btn" onClick={() => setModal(false)} style={{ flex: 1 }}>
                  Cancelar
                </button>
                <button type="submit" className="btn btn-primary" disabled={loading} style={{ flex: 2 }}>
                  {loading ? 'Creando…' : 'Crear empresa'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
