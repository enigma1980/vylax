'use client';
import { useState, useEffect, useCallback } from 'react';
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

interface InviteToken {
  id:          string;
  email:       string;
  inviteeName: string | null;
  role:        string;
  tokenPrefix: string;
  expiresAt:   string;
  status:      'pending' | 'used' | 'revoked' | 'expired';
}

interface NewTokenData {
  id:        string;
  token:     string;
  link:      string;
  expiresAt: string;
  email:     string;
}

type InviteView = 'list' | 'token_display';

const CARD: React.CSSProperties = {
  background: 'var(--card)', border: '1px solid var(--border)',
  borderRadius: '16px', padding: '32px', width: '100%', maxWidth: '500px',
  display: 'flex', flexDirection: 'column', gap: '20px',
};

const MODAL_WRAP: React.CSSProperties = {
  position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)',
  display: 'flex', alignItems: 'center', justifyContent: 'center',
  zIndex: 100,
};

export function PlataformaView({ orgs, hasSmtp }: { orgs: OrgRow[]; hasSmtp: boolean }) {
  const router = useRouter();

  // --- Modal Nueva empresa ---
  const [modal,   setModal]   = useState(false);
  const [name,    setName]    = useState('');
  const [maxDev,  setMaxDev]  = useState('');
  const [addMe,   setAddMe]   = useState(false);
  const [loading, setLoading] = useState(false);
  const [error,   setError]   = useState('');

  function openNewOrgModal() {
    setName(''); setMaxDev(''); setAddMe(false); setError('');
    setModal(true);
  }

  async function submitNewOrg(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) { setError('El nombre es obligatorio.'); return; }
    setLoading(true); setError('');
    try {
      const res  = await fetch('/api/plataforma/orgs', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), maxDevices: maxDev ? parseInt(maxDev, 10) : null, addMeAsAdmin: addMe }),
      });
      const data = await res.json() as { error?: string };
      if (!res.ok) { setError(data.error ?? 'Error al crear la organización.'); return; }
      setModal(false);
      router.refresh();
    } catch { setError('Error de red.'); }
    finally { setLoading(false); }
  }

  // --- Modal Invitaciones ---
  const [inviteOrg,     setInviteOrg]     = useState<OrgRow | null>(null);
  const [inviteView,    setInviteView]    = useState<InviteView>('list');
  const [inviteTokens,  setInviteTokens]  = useState<InviteToken[] | null>(null);
  const [newToken,      setNewToken]      = useState<NewTokenData | null>(null);
  const [copied,        setCopied]        = useState(false);
  const [sending,       setSending]       = useState(false);
  const [sendOk,        setSendOk]        = useState(false);
  const [iEmail,        setIEmail]        = useState('');
  const [iName,         setIName]         = useState('');
  const [iRole,         setIRole]         = useState<'admin' | 'tecnico'>('admin');
  const [iLoading,      setILoading]      = useState(false);
  const [iError,        setIError]        = useState('');
  const [revoking,      setRevoking]      = useState<string | null>(null);

  const loadTokens = useCallback(async (orgId: string) => {
    setInviteTokens(null);
    try {
      const res  = await fetch(`/api/invitaciones?orgId=${orgId}`);
      const data = await res.json() as { tokens?: InviteToken[] };
      setInviteTokens(data.tokens ?? []);
    } catch {
      setInviteTokens([]);
    }
  }, []);

  function openInviteModal(org: OrgRow) {
    setInviteOrg(org);
    setInviteView('list');
    setNewToken(null);
    setIEmail(''); setIName(''); setIRole('admin'); setIError('');
    loadTokens(org.id);
  }

  function closeInviteModal() {
    setInviteOrg(null);
    setInviteTokens(null);
    setNewToken(null);
    setCopied(false); setSendOk(false);
  }

  async function createInvite(e: React.FormEvent) {
    e.preventDefault();
    if (!inviteOrg || !iEmail.trim()) { setIError('El correo es obligatorio.'); return; }
    setILoading(true); setIError('');
    try {
      const res  = await fetch('/api/invitaciones', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orgId: inviteOrg.id, email: iEmail.trim(), role: iRole, inviteeName: iName.trim() || undefined }),
      });
      const data = await res.json() as { id?: string; token?: string; link?: string; expiresAt?: string; error?: string };
      if (!res.ok) { setIError(data.error ?? 'Error al generar la invitación.'); return; }
      setNewToken({ id: data.id!, token: data.token!, link: data.link!, expiresAt: data.expiresAt!, email: iEmail.trim() });
      setCopied(false); setSendOk(false);
      setInviteView('token_display');
    } catch { setIError('Error de red.'); }
    finally { setILoading(false); }
  }

  async function regenerate(tok: InviteToken) {
    if (!inviteOrg) return;
    setILoading(true); setIError('');
    try {
      const res  = await fetch(`/api/invitaciones/${tok.id}/regenerar`, { method: 'POST' });
      const data = await res.json() as { id?: string; token?: string; link?: string; expiresAt?: string; error?: string };
      if (!res.ok) { setIError(data.error ?? 'Error al regenerar.'); return; }
      setNewToken({ id: data.id!, token: data.token!, link: data.link!, expiresAt: data.expiresAt!, email: tok.email });
      setCopied(false); setSendOk(false);
      setInviteView('token_display');
      loadTokens(inviteOrg.id);
    } catch { setIError('Error de red.'); }
    finally { setILoading(false); }
  }

  async function revoke(id: string) {
    if (!inviteOrg) return;
    setRevoking(id);
    try {
      const res = await fetch(`/api/invitaciones/${id}`, { method: 'DELETE' });
      if (!res.ok) { const d = await res.json() as { error?: string }; setIError(d.error ?? 'Error al anular.'); return; }
      loadTokens(inviteOrg.id);
    } catch { setIError('Error de red.'); }
    finally { setRevoking(null); }
  }

  async function copyLink() {
    if (!newToken) return;
    try {
      await navigator.clipboard.writeText(newToken.link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* fallback: show link */ }
  }

  async function sendEmail() {
    if (!newToken) return;
    setSending(true); setSendOk(false);
    try {
      const res = await fetch(`/api/invitaciones/${newToken.id}/enviar`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ token: newToken.token }),
      });
      if (res.ok) setSendOk(true);
      else { const d = await res.json() as { error?: string }; setIError(d.error ?? 'Error al enviar.'); }
    } catch { setIError('Error de red.'); }
    finally { setSending(false); }
  }

  function dismissTokenDisplay() {
    setInviteView('list');
    setNewToken(null);
    setCopied(false); setSendOk(false);
    if (inviteOrg) loadTokens(inviteOrg.id);
  }

  const pendingTokens = (inviteTokens ?? []).filter(t => t.status === 'pending');
  const expiresStr = newToken
    ? new Date(newToken.expiresAt).toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' })
    : '';

  return (
    <div style={{ maxWidth: '1200px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '20px' }}>

      {/* Cabecera */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h1 style={{ margin: 0, fontSize: '22px', fontWeight: 600 }}>Organizaciones</h1>
        <button className="btn btn-primary" style={{ width: 'auto', paddingInline: '20px' }} onClick={openNewOrgModal}>
          + Nueva empresa
        </button>
      </div>

      {/* Tabla */}
      {orgs.length === 0 ? (
        <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', padding: '48px', textAlign: 'center', color: 'var(--text-sec)' }}>
          <p style={{ marginBottom: '16px' }}>No hay organizaciones todavía.</p>
          <button className="btn btn-primary" style={{ width: 'auto', paddingInline: '20px' }} onClick={openNewOrgModal}>
            Crear primera empresa
          </button>
        </div>
      ) : (
        <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', overflow: 'hidden' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ borderBottom: '1px solid var(--border)' }}>
                {['Nombre', 'Administradores', 'Equipos', 'Límite', 'Alta', ''].map(h => (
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
                  <td style={{ padding: '14px 16px' }}>
                    <button
                      onClick={() => openInviteModal(org)}
                      style={{ background: 'none', border: '1px solid var(--border)', color: 'var(--accent)', borderRadius: '6px', padding: '4px 12px', fontSize: '13px', cursor: 'pointer' }}
                    >
                      Invitar
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Modal Nueva empresa */}
      {modal && (
        <div style={MODAL_WRAP} onClick={e => { if (e.target === e.currentTarget) setModal(false); }}>
          <div style={CARD}>
            <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 600 }}>Nueva empresa</h2>
            <form onSubmit={submitNewOrg} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div className="form-field">
                <label htmlFor="org-name">Nombre de la empresa</label>
                <input id="org-name" className="inp" value={name} onChange={e => setName(e.target.value)} placeholder="Ej. Informática Pérez SL" autoFocus required />
              </div>
              <div className="form-field">
                <label htmlFor="org-maxdev">Límite de equipos (opcional)</label>
                <input id="org-maxdev" className="inp" type="number" min="1" value={maxDev} onChange={e => setMaxDev(e.target.value)} placeholder="Sin límite" />
              </div>
              <div className="check-row">
                <input id="add-me" type="checkbox" checked={addMe} onChange={e => setAddMe(e.target.checked)} />
                <label htmlFor="add-me">Añadirme como administrador de esta empresa</label>
              </div>
              {error && <p className="form-error">{error}</p>}
              <div style={{ display: 'flex', gap: '10px', marginTop: '4px' }}>
                <button type="button" className="btn-ghost btn" onClick={() => setModal(false)} style={{ flex: 1 }}>Cancelar</button>
                <button type="submit" className="btn btn-primary" disabled={loading} style={{ flex: 2 }}>{loading ? 'Creando…' : 'Crear empresa'}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Invitaciones */}
      {inviteOrg && (
        <div style={MODAL_WRAP} onClick={e => { if (e.target === e.currentTarget) closeInviteModal(); }}>
          <div style={{ ...CARD, maxWidth: '540px', maxHeight: '90vh', overflowY: 'auto' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 600 }}>Invitaciones — {inviteOrg.name}</h2>
              <button onClick={closeInviteModal} aria-label="Cerrar" style={{ background: 'none', border: 0, fontSize: '20px', color: 'var(--text-sec)', cursor: 'pointer', lineHeight: 1 }}>✕</button>
            </div>

            {inviteView === 'token_display' && newToken ? (
              /* Vista: enlace generado */
              <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                <div style={{ background: 'color-mix(in srgb, var(--accent) 10%, transparent)', border: '1px solid var(--accent)', borderRadius: '8px', padding: '16px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <div style={{ fontSize: '13px', color: 'var(--accent)', fontWeight: 600 }}>✓ Enlace generado para {newToken.email}</div>
                  <div style={{ fontSize: '12px', wordBreak: 'break-all', color: 'var(--text-sec)', fontFamily: 'monospace' }}>
                    {newToken.link}
                  </div>
                  <div style={{ fontSize: '12px', color: 'var(--text-sec)' }}>Caduca el {expiresStr}</div>
                </div>
                <p style={{ margin: 0, fontSize: '13px', color: 'var(--text-sec)' }}>
                  Copia el enlace ahora. No podrás recuperarlo sin regenerarlo.
                </p>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <button className="btn btn-primary" style={{ flex: '1 1 140px' }} onClick={copyLink}>
                    {copied ? '¡Copiado! ✓' : 'Copiar enlace'}
                  </button>
                  {hasSmtp && (
                    <button
                      className="btn-ghost btn"
                      style={{ flex: '1 1 140px' }}
                      disabled={sending || sendOk}
                      onClick={sendEmail}
                    >
                      {sendOk ? 'Enviado ✓' : sending ? 'Enviando…' : 'Enviar por correo'}
                    </button>
                  )}
                </div>
                {iError && <p className="form-error">{iError}</p>}
                <button className="btn-ghost btn" onClick={dismissTokenDisplay}>
                  He copiado el enlace
                </button>
              </div>
            ) : (
              /* Vista: lista + nueva invitación */
              <>
                {/* Nueva invitación */}
                <div style={{ borderBottom: '1px solid var(--border)', paddingBottom: '20px' }}>
                  <h3 style={{ margin: '0 0 12px', fontSize: '14px', fontWeight: 600 }}>Nueva invitación</h3>
                  <form onSubmit={createInvite} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    <div className="form-field">
                      <label htmlFor="i-email">Correo electrónico</label>
                      <input id="i-email" className="inp" type="email" value={iEmail} onChange={e => setIEmail(e.target.value)} placeholder="usuario@empresa.com" required />
                    </div>
                    <div className="form-field">
                      <label htmlFor="i-name">Nombre (opcional)</label>
                      <input id="i-name" className="inp" value={iName} onChange={e => setIName(e.target.value)} placeholder="María García" />
                    </div>
                    <div style={{ display: 'flex', gap: '8px' }}>
                      {(['admin', 'tecnico'] as const).map(r => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => setIRole(r)}
                          style={{
                            flex: 1, padding: '8px', borderRadius: '8px', cursor: 'pointer', fontSize: '13px',
                            border: `2px solid ${iRole === r ? 'var(--accent)' : 'var(--border)'}`,
                            background: iRole === r ? 'color-mix(in srgb, var(--accent) 12%, transparent)' : 'var(--bg)',
                            color: iRole === r ? 'var(--accent)' : 'var(--text-sec)',
                            fontWeight: iRole === r ? 600 : 400,
                          }}
                        >
                          {r === 'admin' ? 'Administrador' : 'Técnico'}
                        </button>
                      ))}
                    </div>
                    {iError && <p className="form-error">{iError}</p>}
                    <button type="submit" className="btn btn-primary" disabled={iLoading}>
                      {iLoading ? 'Generando…' : 'Generar enlace'}
                    </button>
                  </form>
                </div>

                {/* Invitaciones pendientes */}
                <div>
                  <h3 style={{ margin: '0 0 12px', fontSize: '14px', fontWeight: 600 }}>
                    Pendientes {inviteTokens === null ? '' : `(${pendingTokens.length})`}
                  </h3>
                  {inviteTokens === null ? (
                    <p style={{ color: 'var(--text-sec)', fontSize: '13px' }}>Cargando…</p>
                  ) : pendingTokens.length === 0 ? (
                    <p style={{ color: 'var(--text-sec)', fontSize: '13px' }}>No hay invitaciones pendientes.</p>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                      {pendingTokens.map(t => (
                        <div key={t.id} style={{
                          background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: '8px',
                          padding: '10px 14px', display: 'flex', alignItems: 'center', gap: '12px',
                        }}>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontWeight: 500, fontSize: '13px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.email}</div>
                            <div style={{ fontSize: '12px', color: 'var(--text-sec)' }}>
                              {t.role === 'admin' ? 'Administrador' : 'Técnico'} · caduca {new Date(t.expiresAt).toLocaleDateString('es-ES')}
                            </div>
                          </div>
                          <div style={{ display: 'flex', gap: '6px' }}>
                            <button
                              onClick={() => regenerate(t)}
                              disabled={iLoading}
                              title="Regenerar"
                              style={{ background: 'none', border: '1px solid var(--border)', borderRadius: '6px', padding: '4px 8px', fontSize: '12px', cursor: 'pointer', color: 'var(--accent)' }}
                            >Regenerar</button>
                            <button
                              onClick={() => revoke(t.id)}
                              disabled={revoking === t.id}
                              title="Anular"
                              style={{ background: 'none', border: '1px solid var(--border)', borderRadius: '6px', padding: '4px 8px', fontSize: '12px', cursor: 'pointer', color: 'var(--red, #ef4444)' }}
                            >{revoking === t.id ? '…' : 'Anular'}</button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
