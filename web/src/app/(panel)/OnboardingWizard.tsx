'use client';
import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';

// ── Tipos ─────────────────────────────────────────────────────────────────────

interface StepOneData {
  clientId:  string;
  fullToken: string;
}

interface DeviceFound {
  deviceId:  string;
  hostname:  string;
}

// ── MSI check (módulo-level cache) ────────────────────────────────────────────

let msiCache: boolean | null = null;
async function probeMsi(): Promise<boolean> {
  if (msiCache !== null) return msiCache;
  try {
    const r = await fetch('/agent/guaitiq-agent.msi', { method: 'HEAD' });
    msiCache = r.ok;
  } catch { msiCache = false; }
  return msiCache;
}

// ── Componente ────────────────────────────────────────────────────────────────

export function OnboardingWizard({ orgId, hasClients }: { orgId: string; hasClients: boolean }) {
  const router  = useRouter();
  const wizKey  = `gq_wiz_${orgId}`;

  const [visible,    setVisible]    = useState(false);   // evita mismatch SSR/CSR
  const [step,       setStep]       = useState<1 | 2 | 3>(1);
  const [dismissed,  setDismissed]  = useState(false);
  const [loading,    setLoading]    = useState(false);
  const [err,        setErr]        = useState('');

  // Paso 1
  const [clientName, setClientName] = useState('');
  const [siteName,   setSiteName]   = useState('');
  const [publicIp,   setPublicIp]   = useState('');

  // Paso 2
  const [stepOne,    setStepOne]    = useState<StepOneData | null>(null);
  const [msiOk,      setMsiOk]      = useState<boolean | null>(null);
  const [revealed,   setRevealed]   = useState(false);
  const [copied,     setCopied]     = useState<'token' | 'cmd' | null>(null);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Paso 3
  const [device,     setDevice]     = useState<DeviceFound | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Restaurar progreso guardado (y decidir si mostrar el wizard)
  useEffect(() => {
    const stored = localStorage.getItem(wizKey);
    if (stored) {
      try {
        const s = JSON.parse(stored) as { step: 2 | 3; clientId: string; fullToken: string };
        setStep(s.step);
        setStepOne({ clientId: s.clientId, fullToken: s.fullToken });
        setVisible(true);
      } catch {
        localStorage.removeItem(wizKey);
        if (!hasClients) setVisible(true);
      }
    } else if (!hasClients) {
      setVisible(true);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (step === 2) probeMsi().then(setMsiOk);
  }, [step]);

  useEffect(() => {
    if (step === 3 && stepOne?.clientId && !device) {
      pollRef.current = setInterval(async () => {
        try {
          const r = await fetch(`/api/onboarding/estado?clientId=${stepOne.clientId}`);
          if (!r.ok) return;
          const d = await r.json() as { done: boolean; deviceId?: string; hostname?: string };
          if (d.done && d.deviceId) {
            setDevice({ deviceId: d.deviceId, hostname: d.hostname ?? 'Equipo' });
            if (pollRef.current) clearInterval(pollRef.current);
          }
        } catch { /* network error, retry next tick */ }
      }, 3000);
    }
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [step, stepOne?.clientId, device]);

  if (!visible || dismissed) return null;

  // ── Acciones ───────────────────────────────────────────────────────────────

  async function skip() {
    setLoading(true);
    localStorage.removeItem(wizKey);
    try {
      await fetch('/api/onboarding/completar', { method: 'POST' });
    } finally {
      setDismissed(true);
      router.refresh();
    }
  }

  async function submitStep1(e: React.FormEvent) {
    e.preventDefault();
    setErr(''); setLoading(true);
    try {
      const res = await fetch('/api/onboarding/cliente', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ clientName, siteName: siteName.trim() || 'Sede principal', publicIp: publicIp.trim() || undefined }),
      });
      const data = await res.json() as { clientId?: string; fullToken?: string; error?: string };
      if (!res.ok) { setErr(data.error ?? 'Error al crear el cliente.'); return; }
      setStepOne({ clientId: data.clientId!, fullToken: data.fullToken! });
      localStorage.setItem(wizKey, JSON.stringify({ step: 2, clientId: data.clientId!, fullToken: data.fullToken! }));
      setStep(2);
    } catch {
      setErr('Error de red. Inténtalo de nuevo.');
    } finally {
      setLoading(false);
    }
  }

  function copy(type: 'token' | 'cmd') {
    if (!stepOne) return;
    const text = type === 'token'
      ? stepOne.fullToken
      : `msiexec /i guaitiq-agent.msi TOKEN=${stepOne.fullToken} SERVER=${window.location.origin} /qn`;
    navigator.clipboard.writeText(text).catch(() => {});
    setCopied(type);
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(() => setCopied(null), 2500);
  }

  async function completeOnboarding() {
    localStorage.removeItem(wizKey);
    await fetch('/api/onboarding/completar', { method: 'POST' });
    setDismissed(true);
    router.refresh();
  }

  // ── Render ─────────────────────────────────────────────────────────────────

  const tokenDisplay = stepOne
    ? (revealed ? stepOne.fullToken : `gq_enr_${stepOne.fullToken.slice(7, 15)}${'•'.repeat(20)}`)
    : '';

  return (
    <div className="wizard-card" role="region" aria-label="Asistente de primeros pasos">
      {/* Cabecera */}
      <div className="wizard-header">
        <div className="wizard-header-left">
          <div>
            <h2 className="wizard-title">Primeros pasos</h2>
            <p className="wizard-subtitle">Te guiamos para conectar tu primer equipo.</p>
          </div>
        </div>
        <button className="wizard-skip" onClick={skip} disabled={loading} aria-label="Saltar asistente">
          Saltar
        </button>
      </div>

      {/* Indicador de paso */}
      <div className="wizard-steps" aria-label="Progreso">
        {([1, 2, 3] as const).map((n, i) => (
          <span key={n} className="wizard-step-wrap">
            <span className={`wizard-step-dot${step === n ? ' active' : step > n ? ' done' : ''}`}>
              {step > n ? '✓' : n}
            </span>
            <span className={`wizard-step-label${step === n ? ' active' : ''}`}>
              {n === 1 ? 'Tu primer cliente' : n === 2 ? 'Instala el agente' : 'Esperar el equipo'}
            </span>
            {i < 2 && <span className="wizard-step-line" aria-hidden="true" />}
          </span>
        ))}
      </div>

      {/* Contenido por paso */}
      <div className="wizard-body">

        {/* ── Paso 1 ──────────────────────────────────────────────── */}
        {step === 1 && (
          <form onSubmit={submitStep1} className="wizard-form">
            <p className="wizard-desc">
              Crea el primer cliente de tu organización. Generaremos automáticamente su sede y el token de instalación del agente.
            </p>
            <div className="wizard-fields">
              <div className="form-field">
                <label htmlFor="wiz-client">Nombre del cliente</label>
                <input
                  id="wiz-client" type="text" className="inp" required
                  maxLength={200} placeholder="Empresa Ejemplo S.L."
                  value={clientName} onChange={e => setClientName(e.target.value)}
                  autoFocus
                />
              </div>
              <div className="form-field">
                <label htmlFor="wiz-site">Nombre de la oficina <span className="form-optional">(opcional)</span></label>
                <input
                  id="wiz-site" type="text" className="inp"
                  maxLength={200} placeholder="Sede principal"
                  value={siteName} onChange={e => setSiteName(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label htmlFor="wiz-ip">
                  IP pública de la oficina <span className="form-optional">(opcional)</span>
                </label>
                <input
                  id="wiz-ip" type="text" className="inp"
                  placeholder="203.0.113.10"
                  value={publicIp} onChange={e => setPublicIp(e.target.value)}
                />
                <span className="form-hint">Los equipos que se conecten desde esta IP se asignarán automáticamente a esta oficina; los demás (por ejemplo, portátiles en casa) irán a &lsquo;Remotos / sin sede&rsquo;.</span>
              </div>
            </div>
            {err && <p className="form-error">{err}</p>}
            <div className="wizard-actions">
              <button type="submit" className="btn btn-primary" disabled={loading}>
                {loading ? 'Creando…' : 'Crear cliente →'}
              </button>
            </div>
          </form>
        )}

        {/* ── Paso 2 ──────────────────────────────────────────────── */}
        {step === 2 && stepOne && (
          <div className="wizard-install">
            <p className="wizard-desc">
              Instala el agente en los equipos de este cliente. Hay dos opciones:
            </p>

            {/* Opción A: doble clic */}
            <div className="install-option">
              <div className="install-option-title">
                <span className="install-badge">A</span>
                Instalación manual (doble clic)
              </div>
              <p className="install-desc">
                Descarga el instalador y ejecútalo. Te pedirá el token durante la instalación.
              </p>
              <div className="install-row">
                {/* Token display */}
                <div className="token-reveal-wrap">
                  <code className="token-reveal-code">
                    {tokenDisplay}
                  </code>
                  <button
                    type="button" className="btn btn-xs btn-secondary"
                    onClick={() => setRevealed(v => !v)}
                    aria-label={revealed ? 'Ocultar token' : 'Mostrar token completo'}
                  >
                    {revealed ? 'Ocultar' : 'Mostrar'}
                  </button>
                  <button
                    type="button" className={`btn btn-xs ${copied === 'token' ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={() => copy('token')}
                  >
                    {copied === 'token' ? '✓ Copiado' : 'Copiar token'}
                  </button>
                </div>
                {/* MSI download */}
                {msiOk === null ? null : msiOk ? (
                  <a href="/agent/guaitiq-agent.msi" download className="btn btn-secondary">
                    Descargar instalador (MSI)
                  </a>
                ) : (
                  <span className="btn btn-secondary btn-disabled" title="Compila el agente y copia guaitiq-agent.msi a web/public/agent/">
                    Instalador no disponible
                  </span>
                )}
              </div>
            </div>

            {/* Opción B: comando */}
            <div className="install-option">
              <div className="install-option-title">
                <span className="install-badge">B</span>
                Desatendida — Intune, scripts
              </div>
              <p className="install-desc">
                Despliega el agente en silencio con un solo comando de PowerShell o desde tu MDM.
              </p>
              <div className="install-row">
                <code className="cmd-preview">
                  msiexec /i guaitiq-agent.msi TOKEN=<span className="cmd-token">{stepOne.fullToken.slice(0, 15)}…</span> SERVER=… /qn
                </code>
                <button
                  type="button" className={`btn btn-xs ${copied === 'cmd' ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => copy('cmd')}
                >
                  {copied === 'cmd' ? '✓ Copiado' : 'Copiar comando completo'}
                </button>
              </div>
            </div>

            <p className="install-note">
              También puedes encontrar el token en la ficha del cliente en cualquier momento.
            </p>

            <div className="wizard-actions">
              <button className="btn btn-primary" onClick={() => {
                if (stepOne) localStorage.setItem(wizKey, JSON.stringify({ step: 3, clientId: stepOne.clientId, fullToken: stepOne.fullToken }));
                setStep(3);
              }}>
                Ya lo tengo instalado →
              </button>
            </div>
          </div>
        )}

        {/* ── Paso 3 ──────────────────────────────────────────────── */}
        {step === 3 && (
          <div className="wizard-waiting">
            {!device ? (
              <>
                <div className="waiting-anim" aria-hidden="true">
                  <span className="waiting-dot" style={{ animationDelay: '0s' }} />
                  <span className="waiting-dot" style={{ animationDelay: '.2s' }} />
                  <span className="waiting-dot" style={{ animationDelay: '.4s' }} />
                </div>
                <p className="wizard-desc">
                  Esperando que el primer equipo se conecte…
                  <br />
                  <span className="form-hint">La página se actualiza sola cada pocos segundos.</span>
                </p>
              </>
            ) : (
              <div className="device-connected">
                <span className="device-check" aria-hidden="true">✓</span>
                <div>
                  <p className="device-connected-title">¡{device.hostname} conectado!</p>
                  <p className="device-connected-sub">El agente se ha inscrito correctamente.</p>
                </div>
                <a href={`/equipos/${device.deviceId}`} className="btn btn-primary">
                  Ver ficha del equipo →
                </a>
              </div>
            )}

            {stepOne && (
              <div className="wiz-token-row">
                <span className="form-hint">Token:</span>
                <code className="token-reveal-code" style={{ flex: 1 }}>
                  {revealed ? stepOne.fullToken : `gq_enr_${stepOne.fullToken.slice(7, 15)}${'•'.repeat(16)}`}
                </code>
                <button type="button" className="btn btn-xs btn-secondary"
                  onClick={() => setRevealed(v => !v)} aria-label={revealed ? 'Ocultar token' : 'Mostrar token'}>
                  {revealed ? 'Ocultar' : 'Mostrar'}
                </button>
                <button type="button" className={`btn btn-xs ${copied === 'token' ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => copy('token')}>
                  {copied === 'token' ? '✓ Copiado' : 'Copiar token'}
                </button>
              </div>
            )}

            <div className="wizard-actions">
              {device ? (
                <button className="btn btn-secondary" onClick={completeOnboarding}>
                  Terminar asistente
                </button>
              ) : (
                <button className="btn btn-secondary" onClick={skip}>
                  Terminar más tarde
                </button>
              )}
            </div>
          </div>
        )}

      </div>
    </div>
  );
}

function IconFlag() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" />
      <line x1="4" y1="22" x2="4" y2="15" />
    </svg>
  );
}
