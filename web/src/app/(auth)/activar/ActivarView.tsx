'use client';
import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { AuthAside } from '../AuthAside';

// ---------------------------------------------------------------------------
// Tipos
// ---------------------------------------------------------------------------
interface InviteInfo {
  invId:       string;
  email:       string;
  inviteeName: string | null;
  role:        'admin' | 'tecnico';
  orgName:     string;
  expiresAt:   string;
  exists:      boolean;      // true = usuario ya tiene cuenta
}

type Step = 'loading' | 'invalid' | 'new-user' | 'existing-password' | 'existing-totp' | 'done';

const ROLE_LABEL: Record<string, string> = {
  admin:   'Administrador',
  tecnico: 'Técnico',
};

// ---------------------------------------------------------------------------
// ActivarView
// ---------------------------------------------------------------------------
export function ActivarView() {
  const router = useRouter();
  const [step,  setStep]  = useState<Step>('loading');
  const [info,  setInfo]  = useState<InviteInfo | null>(null);
  const [err,   setErr]   = useState('');
  const rawTokenRef = useRef('');

  // Leemos el fragmento en el cliente y verificamos el token
  useEffect(() => {
    const hash = window.location.hash.slice(1).trim();
    if (!hash || hash.length !== 64) { setStep('invalid'); setErr('Enlace de invitación no válido.'); return; }
    rawTokenRef.current = hash;

    fetch('/api/activar/verificar', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ token: hash }),
    })
      .then(r => r.json() as Promise<InviteInfo & { error?: string }>)
      .then(data => {
        if (data.error) { setStep('invalid'); setErr(data.error); return; }
        setInfo(data);
        setStep(data.exists ? 'existing-password' : 'new-user');
      })
      .catch(() => { setStep('invalid'); setErr('Error de red. Inténtalo de nuevo.'); });
  }, []);

  // -------------------------------------------------------------------------
  // Estado del formulario de NUEVO USUARIO
  // -------------------------------------------------------------------------
  const [name,    setName]    = useState('');
  const [pw,      setPw]      = useState('');
  const [pw2,     setPw2]     = useState('');
  const [showPw,  setShowPw]  = useState(false);
  const [terms,   setTerms]   = useState(false);
  const [loading, setLoading] = useState(false);
  const [formErr, setFormErr] = useState('');

  // Pre-rellenar nombre con el de la invitación
  useEffect(() => { if (info?.inviteeName) setName(info.inviteeName); }, [info]);

  async function submitNewUser(e: React.FormEvent) {
    e.preventDefault();
    if (pw.length < 12)   { setFormErr('La contraseña debe tener al menos 12 caracteres.'); return; }
    if (pw !== pw2)        { setFormErr('Las contraseñas no coinciden.'); return; }
    if (!terms)            { setFormErr('Debes aceptar las condiciones de uso.'); return; }
    setLoading(true); setFormErr('');
    try {
      const res = await fetch('/api/activar', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ step: 'new', token: rawTokenRef.current, name: name.trim(), password: pw, acceptTerms: true }),
      });
      const data = await res.json() as { next?: string; error?: string };
      if (!res.ok) { setFormErr(data.error ?? 'Error al activar.'); return; }
      setStep('done');
      router.push(data.next ?? '/login/configurar-2fa');
    } catch { setFormErr('Error de red.'); }
    finally { setLoading(false); }
  }

  // -------------------------------------------------------------------------
  // Estado del formulario de USUARIO EXISTENTE — contraseña
  // -------------------------------------------------------------------------
  const [existPw,     setExistPw]     = useState('');
  const [existShowPw, setExistShowPw] = useState(false);
  const [existLoading, setExistLoading] = useState(false);
  const [existErr,    setExistErr]    = useState('');

  async function submitPassword(e: React.FormEvent) {
    e.preventDefault();
    setExistLoading(true); setExistErr('');
    try {
      const res = await fetch('/api/activar', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ step: 'password', token: rawTokenRef.current, password: existPw }),
      });
      const data = await res.json() as { next?: string; error?: string };
      if (!res.ok) { setExistErr(data.error ?? 'Error.'); return; }
      if (data.next === 'totp') setStep('existing-totp');
      else { setStep('done'); router.push(data.next ?? '/login/configurar-2fa'); }
    } catch { setExistErr('Error de red.'); }
    finally { setExistLoading(false); }
  }

  // -------------------------------------------------------------------------
  // Estado del formulario TOTP
  // -------------------------------------------------------------------------
  const [totpCode,    setTotpCode]    = useState('');
  const [totpLoading, setTotpLoading] = useState(false);
  const [totpErr,     setTotpErr]     = useState('');

  async function submitTotp(e: React.FormEvent) {
    e.preventDefault();
    setTotpLoading(true); setTotpErr('');
    try {
      const res = await fetch('/api/activar', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ step: 'totp', code: totpCode }),
      });
      const data = await res.json() as { next?: string; error?: string };
      if (!res.ok) { setTotpErr(data.error ?? 'Código incorrecto.'); setTotpCode(''); return; }
      setStep('done');
      router.push(data.next ?? '/');
    } catch { setTotpErr('Error de red.'); }
    finally { setTotpLoading(false); }
  }

  // -------------------------------------------------------------------------
  // Render helpers
  // -------------------------------------------------------------------------
  const pwStrength = pw.length === 0 ? 0 : pw.length < 8 ? 1 : pw.length < 12 ? 2 : pw.length < 16 ? 3 : 4;
  const pwColors   = ['', 'var(--red,#ef4444)', 'var(--amber,#f59e0b)', 'var(--accent)', 'var(--green,#22c55e)'];
  const pwLabels   = ['', 'Muy corta', 'Débil', 'Aceptable', 'Segura'];

  function OrgBadge() {
    if (!info) return null;
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '10px 14px', background: 'color-mix(in srgb, var(--accent) 10%, transparent)', border: '1px solid color-mix(in srgb, var(--accent) 25%, transparent)', borderRadius: '8px', fontSize: '13px' }}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="2" aria-hidden="true">
          <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/>
          <path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>
        </svg>
        <span>
          Invitado/a a <strong>{info.orgName}</strong> como <strong>{ROLE_LABEL[info.role] ?? info.role}</strong>
        </span>
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // Loading
  // -------------------------------------------------------------------------
  if (step === 'loading') {
    return (
      <div className="auth-split">
        <main className="auth-left">
          <div className="auth-card">
            <div className="auth-logo">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/guaitiq-logo-blanco.png" alt="Guaitiq" height={40} style={{ display: 'block' }} />
            </div>
            <p style={{ color: 'var(--text-sec)', textAlign: 'center' }}>Verificando invitación…</p>
          </div>
        </main>
        <AuthAside />
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // Inválido / error
  // -------------------------------------------------------------------------
  if (step === 'invalid') {
    return (
      <div className="auth-split">
        <main className="auth-left">
          <div className="auth-card">
            <div className="auth-logo">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/guaitiq-logo-blanco.png" alt="Guaitiq" height={40} style={{ display: 'block' }} />
            </div>
            <div className="auth-heading-wrap">
              <h1 className="auth-heading">Enlace no válido</h1>
              <p className="auth-sub">{err}</p>
            </div>
            <a href="/login" className="btn btn-primary" style={{ textDecoration: 'none', textAlign: 'center' }}>Ir a inicio de sesión</a>
          </div>
        </main>
        <AuthAside />
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // Hecho (redirigiendo)
  // -------------------------------------------------------------------------
  if (step === 'done') {
    return (
      <div className="auth-split">
        <main className="auth-left">
          <div className="auth-card">
            <div className="auth-logo">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/guaitiq-logo-blanco.png" alt="Guaitiq" height={40} style={{ display: 'block' }} />
            </div>
            <p style={{ color: 'var(--text-sec)', textAlign: 'center' }}>Redirigiendo…</p>
          </div>
        </main>
        <AuthAside />
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // Nuevo usuario
  // -------------------------------------------------------------------------
  if (step === 'new-user') {
    return (
      <div className="auth-split">
        <main className="auth-left">
          <div className="auth-card">
            <div className="auth-logo">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/guaitiq-logo-blanco.png" alt="Guaitiq" height={40} style={{ display: 'block' }} />
            </div>
            <div className="auth-heading-wrap">
              <h1 className="auth-heading">Activar cuenta</h1>
              <p className="auth-sub">Crea tu cuenta para unirte a {info?.orgName}</p>
            </div>

            <OrgBadge />

            <form onSubmit={submitNewUser} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '13px', color: 'var(--text-sec)' }}>
                Nombre completo
                <input className="inp" value={name} onChange={e => setName(e.target.value)} placeholder="María García" required autoFocus />
              </label>

              <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '13px', color: 'var(--text-sec)' }}>
                Correo electrónico
                <input className="inp" type="email" value={info?.email ?? ''} readOnly
                  style={{ opacity: 0.7, cursor: 'not-allowed' }}
                  aria-description="El correo está fijado por la invitación"
                />
              </label>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <label style={{ fontSize: '13px', color: 'var(--text-sec)' }}>
                  Contraseña (mín. 12 caracteres)
                </label>
                <div style={{ position: 'relative' }}>
                  <input
                    className="inp"
                    type={showPw ? 'text' : 'password'}
                    value={pw}
                    onChange={e => setPw(e.target.value)}
                    placeholder="••••••••••••"
                    autoComplete="new-password"
                    required
                    minLength={12}
                    style={{ paddingRight: '48px' }}
                  />
                  <button type="button" aria-label={showPw ? 'Ocultar' : 'Mostrar'} onClick={() => setShowPw(v => !v)}
                    style={{ position: 'absolute', right: '4px', top: '4px', width: '40px', height: '40px', border: 0, background: 'none', color: 'var(--text-sec)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                      {showPw ? <path d="M17 17 7 7M2 12s4-7 10-7a9.5 9.5 0 0 1 5 1.5M22 12s-2 3.5-5 5.5M12 15a3 3 0 0 1-2.8-4"/>
                              : <><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></>}
                    </svg>
                  </button>
                </div>
                {pw.length > 0 && (
                  <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
                    {[1,2,3,4].map(n => (
                      <div key={n} style={{ flex: 1, height: '3px', borderRadius: '99px', background: n <= pwStrength ? pwColors[pwStrength] : 'var(--border)', transition: 'background 0.2s' }} />
                    ))}
                    <span style={{ fontSize: '11px', color: pwColors[pwStrength], whiteSpace: 'nowrap', marginLeft: '4px' }}>{pwLabels[pwStrength]}</span>
                  </div>
                )}
              </div>

              <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '13px', color: 'var(--text-sec)' }}>
                Confirmar contraseña
                <input className="inp" type="password" value={pw2} onChange={e => setPw2(e.target.value)} placeholder="••••••••••••" autoComplete="new-password" required />
                {pw2.length > 0 && pw !== pw2 && <span style={{ fontSize: '12px', color: 'var(--red,#ef4444)' }}>Las contraseñas no coinciden</span>}
              </label>

              <div className="check-row">
                <input id="terms" type="checkbox" checked={terms} onChange={e => setTerms(e.target.checked)} />
                <label htmlFor="terms" style={{ fontSize: '13px' }}>
                  Acepto las <a href="#" style={{ color: 'var(--accent)' }}>condiciones de uso</a>
                </label>
              </div>

              {formErr && <p className="form-error">{formErr}</p>}

              <button type="submit" className="btn btn-indigo" disabled={loading}>
                {loading ? 'Creando cuenta…' : 'Crear cuenta y continuar'}
              </button>
            </form>

            <p style={{ margin: 0, fontSize: '12px', color: 'var(--text-sec)', textAlign: 'center' }}>
              A continuación configurarás la verificación en dos pasos
            </p>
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

  // -------------------------------------------------------------------------
  // Usuario existente — paso contraseña
  // -------------------------------------------------------------------------
  if (step === 'existing-password') {
    return (
      <div className="auth-split">
        <main className="auth-left">
          <div className="auth-card">
            <div className="auth-logo">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/guaitiq-logo-blanco.png" alt="Guaitiq" height={40} style={{ display: 'block' }} />
            </div>
            <div className="auth-heading-wrap">
              <h1 className="auth-heading">Aceptar invitación</h1>
              <p className="auth-sub">Ya tienes una cuenta. Introduce tu contraseña para aceptar.</p>
            </div>

            <OrgBadge />

            <form onSubmit={submitPassword} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '13px', color: 'var(--text-sec)' }}>
                Correo electrónico
                <input className="inp" type="email" value={info?.email ?? ''} readOnly style={{ opacity: 0.7, cursor: 'not-allowed' }} />
              </label>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <label style={{ fontSize: '13px', color: 'var(--text-sec)' }}>Contraseña</label>
                <div style={{ position: 'relative' }}>
                  <input
                    className="inp"
                    type={existShowPw ? 'text' : 'password'}
                    value={existPw}
                    onChange={e => setExistPw(e.target.value)}
                    placeholder="••••••••"
                    autoComplete="current-password"
                    required autoFocus
                    style={{ paddingRight: '48px' }}
                  />
                  <button type="button" aria-label={existShowPw ? 'Ocultar' : 'Mostrar'} onClick={() => setExistShowPw(v => !v)}
                    style={{ position: 'absolute', right: '4px', top: '4px', width: '40px', height: '40px', border: 0, background: 'none', color: 'var(--text-sec)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                      {existShowPw ? <path d="M17 17 7 7M2 12s4-7 10-7a9.5 9.5 0 0 1 5 1.5M22 12s-2 3.5-5 5.5M12 15a3 3 0 0 1-2.8-4"/>
                                   : <><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></>}
                    </svg>
                  </button>
                </div>
              </div>

              {existErr && <p className="form-error">{existErr}</p>}

              <button type="submit" className="btn btn-indigo" disabled={existLoading}>
                {existLoading ? 'Verificando…' : 'Continuar'}
              </button>
            </form>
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

  // -------------------------------------------------------------------------
  // Usuario existente — paso TOTP
  // -------------------------------------------------------------------------
  if (step === 'existing-totp') {
    return (
      <div className="auth-split">
        <main className="auth-left">
          <div className="auth-card">
            <div className="auth-logo">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/guaitiq-logo-blanco.png" alt="Guaitiq" height={40} style={{ display: 'block' }} />
            </div>
            <div className="auth-heading-wrap">
              <h1 className="auth-heading">Verificación en dos pasos</h1>
              <p className="auth-sub">Introduce el código de tu aplicación de autenticación para confirmar la invitación a {info?.orgName}</p>
            </div>

            <form onSubmit={submitTotp} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '13px', color: 'var(--text-sec)' }}>
                Código de verificación
                <input
                  className="inp"
                  value={totpCode}
                  onChange={e => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 8))}
                  placeholder="123456"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  autoFocus
                  required
                  style={{ letterSpacing: '0.3em', fontSize: '20px', textAlign: 'center' }}
                />
              </label>

              {totpErr && <p className="form-error">{totpErr}</p>}

              <button type="submit" className="btn btn-indigo" disabled={totpLoading}>
                {totpLoading ? 'Verificando…' : 'Confirmar y unirse'}
              </button>

              <button type="button" className="btn-ghost btn" onClick={() => { setStep('existing-password'); setExistPw(''); setExistErr(''); setTotpCode(''); setTotpErr(''); }}>
                ← Volver
              </button>
            </form>

            <p style={{ margin: 0, fontSize: '12px', color: 'var(--text-sec)', textAlign: 'center' }}>
              También puedes usar un código de recuperación
            </p>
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

  return null;
}
