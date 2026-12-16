'use client';
import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';

// ── Tipos ─────────────────────────────────────────────────────────────────────

interface StepOneData {
  clientId: string;
  tokenId:  string;
  prefix:   string;   // "gq_enr_XXXXXXXX" (solo display, no secreto)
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

interface WizardProps {
  orgId:          string;
  hasClients:     boolean;
  savedStep?:     2 | 3;
  savedClientId?: string;
  savedTokenId?:  string;
  savedPrefix?:   string;
  agentServerUrl: string;
}

export function OnboardingWizard({ orgId, hasClients, savedStep, savedClientId, savedTokenId, savedPrefix, agentServerUrl }: WizardProps) {
  const router = useRouter();

  // Inicializar desde el estado guardado en servidor
  const initStepOne: StepOneData | null =
    savedStep && savedClientId && savedTokenId && savedPrefix
      ? { clientId: savedClientId, tokenId: savedTokenId, prefix: savedPrefix }
      : null;

  const [step,       setStep]       = useState<1 | 2 | 3>(savedStep ?? 1);
  const [dismissed,  setDismissed]  = useState(false);
  const [loading,    setLoading]    = useState(false);
  const [err,        setErr]        = useState('');

  // Paso 1
  const [clientName, setClientName] = useState('');
  const [siteName,   setSiteName]   = useState('');
  const [publicIp,   setPublicIp]   = useState('');

  // Paso 2
  const [stepOne,    setStepOne]    = useState<StepOneData | null>(initStepOne);
  const [msiOk,      setMsiOk]      = useState<boolean | null>(null);
  const [copied,     setCopied]     = useState<'token' | 'cmd' | null>(null);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Paso 3
  const [device,     setDevice]     = useState<DeviceFound | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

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

  if (dismissed) return null;

  // ── Acciones ───────────────────────────────────────────────────────────────

  async function skip() {
    setLoading(true);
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
      const data = await res.json() as { clientId?: string; tokenId?: string; prefix?: string; error?: string };
      if (!res.ok) { setErr(data.error ?? 'Error al crear el cliente.'); return; }

      const newStepOne: StepOneData = {
        clientId: data.clientId!,
        tokenId:  data.tokenId!,
        prefix:   `gq_enr_${data.prefix!}`,
      };

      // Guardar progreso en servidor (sin fullToken)
      await fetch('/api/onboarding/progreso', {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ step: 2, clientId: data.clientId!, tokenId: data.tokenId! }),
      });

      setStepOne(newStepOne);
      setStep(2);
    } catch {
      setErr('Error de red. Inténtalo de nuevo.');
    } finally {
      setLoading(false);
    }
  }

  // Copia el token (o el comando completo) pidiendo el valor real al servidor en el momento
  async function copy(type: 'token' | 'cmd') {
    if (!stepOne) return;
    setLoading(true);
    try {
      const r = await fetch(`/api/tokens/${stepOne.tokenId}/reveal`, { method: 'POST' });
      if (!r.ok) return;
      const d = await r.json() as { token?: string; noToken?: boolean };
      if (!d.token) return;
      const text = type === 'token'
        ? d.token
        : `msiexec /i guaitiq-agent.msi TOKEN=${d.token} SERVER=${agentServerUrl} /qn`;
      navigator.clipboard.writeText(text).catch(() => {});
      setCopied(type);
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopied(null), 2500);
    } catch { /* ignore */ } finally {
      setLoading(false);
    }
  }

  async function completeOnboarding() {
    await fetch('/api/onboarding/completar', { method: 'POST' });
    setDismissed(true);
    router.refresh();
  }

  async function goToStep3() {
    await fetch('/api/onboarding/progreso', {
      method:  'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ step: 3 }),
    });
    setStep(3);
  }

  // ── Render ─────────────────────────────────────────────────────────────────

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
                <div className="token-reveal-wrap">
                  <code className="token-reveal-code">
                    {stepOne.prefix}{'•'.repeat(16)}
                  </code>
                  <button
                    type="button" className={`btn btn-xs ${copied === 'token' ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={() => copy('token')} disabled={loading}
                  >
                    {copied === 'token' ? '✓ Copiado' : 'Copiar token'}
                  </button>
                </div>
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
                  msiexec /i guaitiq-agent.msi TOKEN=<span className="cmd-token">{stepOne.prefix}…</span> SERVER=… /qn
                </code>
                <button
                  type="button" className={`btn btn-xs ${copied === 'cmd' ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => copy('cmd')} disabled={loading}
                >
                  {copied === 'cmd' ? '✓ Copiado' : 'Copiar comando completo'}
                </button>
              </div>
            </div>

            <p className="install-note">
              También puedes encontrar el token en la ficha del cliente en cualquier momento.
            </p>

            <div className="wizard-actions">
              <button className="btn btn-primary" onClick={goToStep3} disabled={loading}>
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
                  {stepOne.prefix}{'•'.repeat(16)}
                </code>
                <button type="button" className={`btn btn-xs ${copied === 'token' ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => copy('token')} disabled={loading}>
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
