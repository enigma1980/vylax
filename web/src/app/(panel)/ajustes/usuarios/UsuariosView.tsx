'use client';
import { useEffect, useState, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { useBreadcrumb } from '@/lib/breadcrumb';

// ── Tipos ─────────────────────────────────────────────────────────────────────

interface Member {
  id:          string;
  email:       string;
  name:        string | null;
  role:        'admin' | 'tecnico';
  active:      boolean;
  hasMfa:      boolean;
  canResetMfa: boolean;
  isYou:       boolean;
}

interface InviteToken {
  id:          string;
  email:       string;
  inviteeName: string | null;
  role:        'admin' | 'tecnico';
  tokenPrefix: string;
  expiresAt:   string;
  createdAt:   string;
}

interface Props {
  members:     Member[];
  invitations: InviteToken[];
  orgId:       string;
  myUserId:    string;
  hasSmtp:     boolean;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function roleLabel(r: 'admin' | 'tecnico') {
  return r === 'admin' ? 'Administrador' : 'Técnico';
}

function initials(name: string | null, email: string) {
  if (name?.trim()) return name.trim().slice(0, 2).toUpperCase();
  return email.slice(0, 2).toUpperCase();
}

function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

// ── Componente ────────────────────────────────────────────────────────────────

export function UsuariosView({ members, invitations, orgId, myUserId, hasSmtp }: Props) {
  const router           = useRouter();
  const { setCrumbs }    = useBreadcrumb();

  const [loading,    setLoading]    = useState<string | null>(null);
  const [globalErr,  setGlobalErr]  = useState<string | null>(null);
  const [confirm,    setConfirm]    = useState<{ type: 'deactivate' | 'reactivate' | 'reset2fa'; userId: string; label: string } | null>(null);

  // ── Invite modal state ────────────────────────────────────────────────────
  const [inviteOpen,  setInviteOpen]  = useState(false);
  const [inviteStep,  setInviteStep]  = useState<'form' | 'token_display'>('form');
  const [invEmail,    setInvEmail]    = useState('');
  const [invName,     setInvName]     = useState('');
  const [invRole,     setInvRole]     = useState<'tecnico' | 'admin'>('tecnico');
  const [invLoading,  setInvLoading]  = useState(false);
  const [invErr,      setInvErr]      = useState('');
  const [invToken,    setInvToken]    = useState('');
  const [invLink,     setInvLink]     = useState('');
  const [invTokenId,  setInvTokenId]  = useState('');
  const [copied,      setCopied]      = useState(false);
  const [sending,     setSending]     = useState(false);
  const [sent,        setSent]        = useState(false);

  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setCrumbs([{ label: 'Ajustes', href: '/ajustes' }, { label: 'Usuarios' }]);
    return () => setCrumbs([]);
  }, [setCrumbs]);

  // ── Acciones sobre usuarios ───────────────────────────────────────────────

  async function patchUser(userId: string, body: { role?: 'admin' | 'tecnico'; active?: boolean }) {
    setLoading(userId);
    setGlobalErr(null);
    try {
      const res = await fetch(`/api/ajustes/usuarios/${userId}`, {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify(body),
      });
      if (!res.ok) {
        const data = await res.json() as { error?: string };
        setGlobalErr(data.error ?? 'Error al actualizar usuario.');
      } else {
        router.refresh();
      }
    } catch {
      setGlobalErr('Error de red. Inténtalo de nuevo.');
    } finally {
      setLoading(null);
      setConfirm(null);
    }
  }

  async function reset2fa(userId: string) {
    setLoading(userId);
    setGlobalErr(null);
    try {
      const res = await fetch(`/api/ajustes/usuarios/${userId}/reset-2fa`, { method: 'POST' });
      if (!res.ok) {
        const data = await res.json() as { error?: string };
        setGlobalErr(data.error ?? 'Error al reiniciar 2FA.');
      } else {
        router.refresh();
      }
    } catch {
      setGlobalErr('Error de red. Inténtalo de nuevo.');
    } finally {
      setLoading(null);
      setConfirm(null);
    }
  }

  // ── Gestión de invitaciones ───────────────────────────────────────────────

  function openInviteModal() {
    setInvEmail(''); setInvName(''); setInvRole('tecnico');
    setInvErr(''); setInvToken(''); setInvLink(''); setInvTokenId('');
    setCopied(false); setSent(false); setSending(false);
    setInviteStep('form');
    setInviteOpen(true);
  }

  async function submitInvite(e: React.FormEvent) {
    e.preventDefault();
    setInvLoading(true); setInvErr('');
    try {
      const res = await fetch('/api/invitaciones', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ orgId, email: invEmail, role: invRole, inviteeName: invName || undefined }),
      });
      const data = await res.json() as { id?: string; token?: string; link?: string; error?: string };
      if (!res.ok) { setInvErr(data.error ?? 'Error al crear la invitación.'); return; }
      setInvTokenId(data.id ?? '');
      setInvToken(data.token ?? '');
      setInvLink(data.link ?? '');
      setInviteStep('token_display');
    } catch {
      setInvErr('Error de red. Inténtalo de nuevo.');
    } finally {
      setInvLoading(false);
    }
  }

  function copyLink() {
    navigator.clipboard.writeText(invLink).catch(() => {});
    setCopied(true);
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(() => setCopied(false), 2500);
  }

  async function sendEmail() {
    setSending(true); setSent(false);
    try {
      const res = await fetch(`/api/invitaciones/${invTokenId}/enviar`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ token: invToken }),
      });
      if (res.ok) setSent(true);
      else {
        const data = await res.json() as { error?: string };
        setInvErr(data.error ?? 'Error al enviar el correo.');
      }
    } catch {
      setInvErr('Error de red al enviar el correo.');
    } finally {
      setSending(false);
    }
  }

  async function revokeInvitation(id: string) {
    try {
      await fetch(`/api/invitaciones/${id}`, { method: 'DELETE' });
      router.refresh();
    } catch {
      setGlobalErr('Error al anular la invitación.');
    }
  }

  function closeInviteModal() {
    setInviteOpen(false);
    router.refresh();
  }

  // ── Render ────────────────────────────────────────────────────────────────

  const active   = members.filter(m => m.active);
  const inactive = members.filter(m => !m.active);

  return (
    <>
      {/* ── Cabecera ──────────────────────────────────────────────────── */}
      <div className="page-header">
        <div>
          <h1 className="page-title">Usuarios</h1>
          <p className="page-sub">Gestiona los miembros de esta organización.</p>
        </div>
        <button className="btn btn-primary" onClick={openInviteModal}>
          <IconPlus /> Invitar usuario
        </button>
      </div>

      {globalErr && (
        <div className="alert alert-error" role="alert">
          {globalErr}
          <button className="alert-close" onClick={() => setGlobalErr(null)} aria-label="Cerrar">×</button>
        </div>
      )}

      {/* ── Usuarios activos ──────────────────────────────────────────── */}
      <section className="card" aria-label="Usuarios activos">
        <div className="card-header">
          <h2 className="card-title">Activos <span className="badge-count">{active.length}</span></h2>
        </div>
        {active.length === 0 ? (
          <p className="empty-state">No hay usuarios activos.</p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Usuario</th>
                  <th>Rol</th>
                  <th>2FA</th>
                  <th>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {active.map(m => (
                  <tr key={m.id}>
                    <td>
                      <div className="user-cell">
                        <span className="avatar-sm">{initials(m.name, m.email)}</span>
                        <div>
                          <div className="user-name">{m.name ?? '—'}{m.isYou && <span className="you-badge">Tú</span>}</div>
                          <div className="user-email">{m.email}</div>
                        </div>
                      </div>
                    </td>
                    <td>
                      <span className={`role-badge ${m.role}`}>{roleLabel(m.role)}</span>
                    </td>
                    <td>
                      {m.hasMfa
                        ? <span className="mfa-ok">Configurado</span>
                        : <span className="mfa-no">No configurado</span>}
                    </td>
                    <td>
                      {m.isYou ? (
                        <span className="text-muted">—</span>
                      ) : (
                        <div className="action-row">
                          <button
                            className="btn btn-xs btn-secondary"
                            disabled={loading === m.id}
                            onClick={() => patchUser(m.id, { role: m.role === 'admin' ? 'tecnico' : 'admin' })}
                            title={`Cambiar a ${m.role === 'admin' ? 'técnico' : 'administrador'}`}
                          >
                            → {m.role === 'admin' ? 'Técnico' : 'Admin'}
                          </button>
                          <button
                            className="btn btn-xs btn-danger-outline"
                            disabled={loading === m.id}
                            onClick={() => setConfirm({ type: 'deactivate', userId: m.id, label: m.name ?? m.email })}
                          >
                            Desactivar
                          </button>
                          {m.hasMfa && (
                            <button
                              className={`btn btn-xs btn-secondary${!m.canResetMfa ? ' btn-disabled' : ''}`}
                              disabled={loading === m.id || !m.canResetMfa}
                              title={m.canResetMfa ? 'Reiniciar autenticación de doble factor' : 'El usuario pertenece a más de una organización; solo el administrador de plataforma puede reiniciar su 2FA'}
                              onClick={() => m.canResetMfa && setConfirm({ type: 'reset2fa', userId: m.id, label: m.name ?? m.email })}
                            >
                              Reiniciar 2FA
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* ── Usuarios inactivos ────────────────────────────────────────── */}
      {inactive.length > 0 && (
        <section className="card" aria-label="Usuarios inactivos">
          <div className="card-header">
            <h2 className="card-title">Inactivos <span className="badge-count">{inactive.length}</span></h2>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Usuario</th>
                  <th>Rol</th>
                  <th>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {inactive.map(m => (
                  <tr key={m.id} className="row-inactive">
                    <td>
                      <div className="user-cell">
                        <span className="avatar-sm avatar-inactive">{initials(m.name, m.email)}</span>
                        <div>
                          <div className="user-name">{m.name ?? '—'}</div>
                          <div className="user-email">{m.email}</div>
                        </div>
                      </div>
                    </td>
                    <td><span className={`role-badge ${m.role}`}>{roleLabel(m.role)}</span></td>
                    <td>
                      <button
                        className="btn btn-xs btn-secondary"
                        disabled={loading === m.id}
                        onClick={() => setConfirm({ type: 'reactivate', userId: m.id, label: m.name ?? m.email })}
                      >
                        Reactivar
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* ── Invitaciones pendientes ───────────────────────────────────── */}
      {invitations.length > 0 && (
        <section className="card" aria-label="Invitaciones pendientes">
          <div className="card-header">
            <h2 className="card-title">Invitaciones pendientes <span className="badge-count">{invitations.length}</span></h2>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Correo</th>
                  <th>Nombre</th>
                  <th>Rol</th>
                  <th>Caduca</th>
                  <th>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {invitations.map(inv => (
                  <tr key={inv.id}>
                    <td>{inv.email}</td>
                    <td>{inv.inviteeName ?? <span className="text-muted">—</span>}</td>
                    <td><span className={`role-badge ${inv.role}`}>{roleLabel(inv.role)}</span></td>
                    <td>{fmtDate(inv.expiresAt)}</td>
                    <td>
                      <button className="btn btn-xs btn-danger-outline" onClick={() => revokeInvitation(inv.id)}>
                        Anular
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* ── Modal de confirmación ─────────────────────────────────────── */}
      {confirm && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" onClick={() => setConfirm(null)}>
          <div className="modal-box" onClick={e => e.stopPropagation()}>
            <h3 className="modal-title">
              {confirm.type === 'deactivate' && 'Desactivar usuario'}
              {confirm.type === 'reactivate' && 'Reactivar usuario'}
              {confirm.type === 'reset2fa'   && 'Reiniciar 2FA'}
            </h3>
            <p className="modal-body">
              {confirm.type === 'deactivate' && <>¿Desactivar a <strong>{confirm.label}</strong>? Se cerrarán sus sesiones activas en esta organización.</>}
              {confirm.type === 'reactivate' && <>¿Reactivar a <strong>{confirm.label}</strong>?</>}
              {confirm.type === 'reset2fa'   && <>Se eliminará la configuración de doble factor de <strong>{confirm.label}</strong>. Tendrá que volver a configurarlo en el próximo inicio de sesión.</>}
            </p>
            <div className="modal-actions">
              <button className="btn btn-secondary" onClick={() => setConfirm(null)} disabled={loading === confirm.userId}>
                Cancelar
              </button>
              <button
                className={`btn ${confirm.type === 'reactivate' ? 'btn-primary' : 'btn-danger'}`}
                disabled={loading === confirm.userId}
                onClick={() => {
                  if (confirm.type === 'deactivate') patchUser(confirm.userId, { active: false });
                  else if (confirm.type === 'reactivate') patchUser(confirm.userId, { active: true });
                  else reset2fa(confirm.userId);
                }}
              >
                {loading === confirm.userId ? 'Procesando…' : (
                  confirm.type === 'deactivate' ? 'Desactivar' :
                  confirm.type === 'reactivate' ? 'Reactivar' : 'Reiniciar 2FA'
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Modal de invitación ───────────────────────────────────────── */}
      {inviteOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" onClick={() => inviteStep === 'form' && closeInviteModal()}>
          <div className="modal-box" onClick={e => e.stopPropagation()}>
            {inviteStep === 'form' ? (
              <>
                <h3 className="modal-title">Invitar usuario</h3>
                <form onSubmit={submitInvite}>
                  <div className="form-group">
                    <label htmlFor="inv-email">Correo electrónico</label>
                    <input
                      id="inv-email" type="email" className="form-input" required
                      value={invEmail} onChange={e => setInvEmail(e.target.value)}
                      placeholder="usuario@empresa.com"
                      autoFocus
                    />
                  </div>
                  <div className="form-group">
                    <label htmlFor="inv-name">Nombre (opcional)</label>
                    <input
                      id="inv-name" type="text" className="form-input"
                      value={invName} onChange={e => setInvName(e.target.value)}
                      placeholder="Nombre del usuario"
                      maxLength={120}
                    />
                  </div>
                  <div className="form-group">
                    <label htmlFor="inv-role">Rol</label>
                    <select id="inv-role" className="form-input" value={invRole} onChange={e => setInvRole(e.target.value as 'admin' | 'tecnico')}>
                      <option value="tecnico">Técnico</option>
                      <option value="admin">Administrador</option>
                    </select>
                  </div>
                  {invErr && <p className="form-error">{invErr}</p>}
                  <div className="modal-actions">
                    <button type="button" className="btn btn-secondary" onClick={closeInviteModal} disabled={invLoading}>
                      Cancelar
                    </button>
                    <button type="submit" className="btn btn-primary" disabled={invLoading}>
                      {invLoading ? 'Creando…' : 'Crear invitación'}
                    </button>
                  </div>
                </form>
              </>
            ) : (
              <>
                <h3 className="modal-title">Enlace de activación</h3>
                <p className="modal-body">Comparte este enlace con la persona invitada. <strong>Solo es válido una vez</strong> y caduca en 7 días.</p>
                <div className="token-box">
                  <code className="token-link">{invLink}</code>
                  <button className="btn btn-xs btn-secondary token-copy" onClick={copyLink}>
                    {copied ? '✓ Copiado' : 'Copiar'}
                  </button>
                </div>
                {invErr && <p className="form-error">{invErr}</p>}
                {hasSmtp && !sent && (
                  <button className="btn btn-secondary w-full mt-sm" onClick={sendEmail} disabled={sending}>
                    {sending ? 'Enviando…' : 'Enviar por correo'}
                  </button>
                )}
                {sent && <p className="form-ok">Correo enviado.</p>}
                <div className="modal-actions mt-md">
                  <button className="btn btn-primary" onClick={closeInviteModal}>
                    He copiado el enlace
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}

function IconPlus() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true" style={{ marginRight: 6 }}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}
