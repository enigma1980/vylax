'use client';
import { useEffect, useState } from 'react';
import { useBreadcrumb } from '@/lib/breadcrumb';

// ── Estilos base ─────────────────────────────────────────────────────────────

const card: React.CSSProperties = {
  background: '#0F172A', border: '1px solid #1E293B', borderRadius: '12px',
  padding: '24px', marginBottom: '20px',
};
const sectionTitle: React.CSSProperties = {
  fontSize: '16px', fontWeight: 600, color: '#E2E8F0', margin: '0 0 4px',
};
const sectionDesc: React.CSSProperties = {
  fontSize: '13px', color: '#64748B', margin: '0 0 16px',
};
const labelStyle: React.CSSProperties = {
  display: 'block', fontSize: '13px', color: '#94A3B8', marginBottom: '6px',
};
const inputStyle: React.CSSProperties = {
  width: '100%', padding: '8px 12px', borderRadius: '8px',
  border: '1px solid #1E293B', background: '#0A0F1E', color: '#E2E8F0',
  fontSize: '14px', boxSizing: 'border-box',
};
const btnBase: React.CSSProperties = {
  padding: '8px 16px', borderRadius: '8px', fontSize: '14px', fontWeight: 500,
  cursor: 'pointer', border: '1px solid #1E293B', background: '#0F172A',
  color: '#E2E8F0', lineHeight: '1.4',
};
const btnPrimary: React.CSSProperties = {
  ...btnBase, background: '#1E3A5F', borderColor: '#4C8DFF', color: '#E2E8F0',
};
const btnSecondary: React.CSSProperties = {
  ...btnBase, background: '#1E293B', borderColor: '#334155',
};
const errorStyle: React.CSSProperties = {
  fontSize: '13px', color: '#F87171', padding: '8px 12px',
  background: '#2D0F0F', borderRadius: '6px', border: '1px solid #F87171',
};
const successStyle: React.CSSProperties = {
  fontSize: '13px', color: '#34D399', padding: '8px 12px',
  background: '#0A2A1A', borderRadius: '6px', border: '1px solid #34D399',
};

const HOURS = Array.from({ length: 24 }, (_, i) => i);

function fmtHour(h: number) {
  return `${h.toString().padStart(2, '0')}:00`;
}

interface Props {
  initialRecipients:  string[];
  initialDigestHour:  number;
  initialWebhookUrl:  string | null;
  webhookConfigured:  boolean;
  isAdmin:            boolean;
}

export function AlertasConfigView({
  initialRecipients,
  initialDigestHour,
  initialWebhookUrl,
  webhookConfigured,
  isAdmin,
}: Props) {
  const { setCrumbs } = useBreadcrumb();

  const [recipientsText, setRecipientsText] = useState(initialRecipients.join('\n'));
  const [digestHour,     setDigestHour]     = useState(initialDigestHour);
  const [webhookUrl,     setWebhookUrl]     = useState(initialWebhookUrl ?? '');
  const [webhookSecret,  setWebhookSecret]  = useState('');
  const [secretChanged,  setSecretChanged]  = useState(false);

  const [saving,  setSaving]  = useState(false);
  const [saveErr, setSaveErr] = useState('');
  const [saveOk,  setSaveOk]  = useState(false);

  const [testing,   setTesting]   = useState(false);
  const [testErr,   setTestErr]   = useState('');
  const [testOk,    setTestOk]    = useState(false);

  useEffect(() => {
    setCrumbs([{ label: 'Ajustes', href: '/ajustes' }, { label: 'Alertas' }]);
  }, [setCrumbs]);

  async function handleSave() {
    setSaving(true); setSaveErr(''); setSaveOk(false);
    const recipients = recipientsText
      .split('\n')
      .map(s => s.trim())
      .filter(Boolean);

    const body: Record<string, unknown> = {
      emailRecipients: recipients,
      digestHour,
    };
    if (webhookUrl.trim()) body.webhookUrl = webhookUrl.trim();
    else body.webhookUrl = null;

    if (secretChanged) body.webhookSecret = webhookSecret || null;

    try {
      const res = await fetch('/api/ajustes/alertas', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const b = await res.json() as { error?: string };
        setSaveErr(b.error ?? 'Error al guardar');
      } else {
        setSaveOk(true);
        setSecretChanged(false);
        setWebhookSecret('');
        setTimeout(() => setSaveOk(false), 3000);
      }
    } catch { setSaveErr('Error de red'); }
    finally { setSaving(false); }
  }

  async function handleTest() {
    setTesting(true); setTestErr(''); setTestOk(false);
    try {
      const res = await fetch('/api/ajustes/alertas/webhook-test', { method: 'POST' });
      if (!res.ok) {
        const b = await res.json() as { error?: string };
        setTestErr(b.error ?? 'Error al enviar prueba');
      } else {
        setTestOk(true);
        setTimeout(() => setTestOk(false), 4000);
      }
    } catch { setTestErr('Error de red'); }
    finally { setTesting(false); }
  }

  return (
    <div style={{ maxWidth: '640px' }}>

      {/* Destinatarios */}
      <div style={card}>
        <h2 style={sectionTitle}>Destinatarios del correo</h2>
        <p style={sectionDesc}>Reciben las alertas críticas y el resumen diario. Un correo por línea.</p>
        <label style={labelStyle} htmlFor="recipients">Correos electrónicos</label>
        <textarea
          id="recipients"
          rows={4}
          value={recipientsText}
          onChange={e => setRecipientsText(e.target.value)}
          disabled={!isAdmin}
          placeholder={'tecnico@empresa.com\njefe@empresa.com'}
          style={{ ...inputStyle, resize: 'vertical', fontFamily: 'inherit' }}
        />
      </div>

      {/* Resumen diario */}
      <div style={card}>
        <h2 style={sectionTitle}>Resumen diario</h2>
        <p style={sectionDesc}>Hora a la que se envía el resumen cada día (hora de Madrid).</p>
        <label style={labelStyle} htmlFor="digest-hour">Hora del resumen</label>
        <select
          id="digest-hour"
          value={digestHour}
          onChange={e => setDigestHour(Number(e.target.value))}
          disabled={!isAdmin}
          style={{ ...inputStyle, width: 'auto', minWidth: '120px' }}
        >
          {HOURS.map(h => (
            <option key={h} value={h}>{fmtHour(h)}</option>
          ))}
        </select>
      </div>

      {/* Webhook */}
      <div style={card}>
        <h2 style={sectionTitle}>Webhook</h2>
        <p style={sectionDesc}>
          Guaitiq enviará un POST firmado a esta URL al abrir, escalar o resolver alertas críticas.
        </p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div>
            <label style={labelStyle} htmlFor="webhook-url">URL del webhook</label>
            <input
              id="webhook-url"
              type="url"
              value={webhookUrl}
              onChange={e => setWebhookUrl(e.target.value)}
              disabled={!isAdmin}
              placeholder="https://mi-sistema.com/hooks/guaitiq"
              style={inputStyle}
            />
          </div>
          <div>
            <label style={labelStyle} htmlFor="webhook-secret">
              Secreto HMAC-SHA256{webhookConfigured && !secretChanged ? ' (configurado)' : ''}
            </label>
            <input
              id="webhook-secret"
              type="password"
              value={webhookSecret}
              onChange={e => { setWebhookSecret(e.target.value); setSecretChanged(true); }}
              disabled={!isAdmin}
              placeholder={webhookConfigured && !secretChanged ? '••••••••' : 'Dejar vacío para sin firma'}
              style={inputStyle}
              autoComplete="new-password"
            />
            {isAdmin && webhookConfigured && !secretChanged && (
              <p style={{ margin: '4px 0 0', fontSize: '12px', color: '#64748B' }}>
                Ya hay un secreto guardado. Escribe uno nuevo para cambiarlo, o guarda con el campo vacío para eliminarlo.
              </p>
            )}
          </div>
          {isAdmin && webhookUrl.trim() && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
              <button style={btnSecondary} onClick={handleTest} disabled={testing || saving}>
                {testing ? 'Enviando…' : 'Enviar prueba'}
              </button>
              {testOk  && <span style={{ fontSize: '13px', color: '#34D399' }}>✓ Enviado correctamente</span>}
              {testErr && <span style={{ fontSize: '13px', color: '#F87171' }}>{testErr}</span>}
            </div>
          )}
        </div>
      </div>

      {/* Acciones */}
      {isAdmin && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '16px', flexWrap: 'wrap' }}>
          <button style={btnPrimary} onClick={handleSave} disabled={saving}>
            {saving ? 'Guardando…' : 'Guardar cambios'}
          </button>
          {saveOk  && <span style={successStyle}>✓ Cambios guardados</span>}
          {saveErr && <span style={errorStyle}>{saveErr}</span>}
        </div>
      )}
      {!isAdmin && (
        <p style={{ fontSize: '13px', color: '#64748B' }}>
          Solo los administradores pueden modificar la configuración de alertas.
        </p>
      )}
    </div>
  );
}
