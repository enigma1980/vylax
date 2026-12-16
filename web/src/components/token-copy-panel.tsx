'use client';
import { useState, useEffect } from 'react';

// Cache de módulo: comprobamos el MSI una sola vez
let msiOkCache: boolean | null = null;
async function checkMsi(): Promise<boolean> {
  if (msiOkCache !== null) return msiOkCache;
  try {
    const r = await fetch('/agent/guaitiq-agent.msi', { method: 'HEAD' });
    msiOkCache = r.ok;
  } catch { msiOkCache = false; }
  return msiOkCache;
}

interface Props {
  tokenId:           string;
  tokenPrefix:       string; // 8 chars almacenados en BD
  hasEncryptedToken: boolean;
  agentServerUrl:    string;
}

export function TokenCopyPanel({ tokenId, tokenPrefix, hasEncryptedToken, agentServerUrl }: Props) {
  const [msiOk,  setMsiOk]  = useState<boolean | null>(null);
  const [copied, setCopied] = useState<'token' | 'cmd' | null>(null);
  const [err,    setErr]    = useState<string | null>(null);

  useEffect(() => { checkMsi().then(setMsiOk); }, []);

  const masked = `gq_enr_${tokenPrefix}••••••`;

  async function fetchFull(): Promise<string | null> {
    const res = await fetch(`/api/tokens/${tokenId}/reveal`, { method: 'POST' });
    if (!res.ok) {
      const d = await res.json() as { error?: string };
      throw new Error(d.error ?? 'Error al obtener el token');
    }
    const d = await res.json() as { token?: string; noToken?: boolean };
    return d.noToken ? null : (d.token ?? null);
  }

  async function copyToken() {
    setErr(null);
    try {
      const t = await fetchFull();
      if (!t) { setErr('Token no recuperable. Regenera el token para poder copiarlo.'); return; }
      await navigator.clipboard.writeText(t);
      setCopied('token'); setTimeout(() => setCopied(null), 2000);
    } catch (e) { setErr(e instanceof Error ? e.message : 'Error'); }
  }

  async function copyCmd() {
    setErr(null);
    try {
      const t = await fetchFull();
      if (!t) { setErr('Token no recuperable. Regenera el token para poder copiarlo.'); return; }
      await navigator.clipboard.writeText(`msiexec /i guaitiq-agent.msi TOKEN=${t} SERVER=${agentServerUrl} /qn`);
      setCopied('cmd'); setTimeout(() => setCopied(null), 2000);
    } catch (e) { setErr(e instanceof Error ? e.message : 'Error'); }
  }

  const btn: React.CSSProperties = {
    borderWidth: '1px', borderStyle: 'solid', borderColor: 'var(--border)',
    background: 'none', color: 'var(--text)',
    borderRadius: '6px', padding: '4px 10px', font: 'inherit', fontSize: '12px',
    cursor: 'pointer', whiteSpace: 'nowrap',
  };
  const btnOk: React.CSSProperties = { ...btn, color: 'var(--green)', borderColor: 'var(--green)' };
  const btnOff: React.CSSProperties = {
    ...btn, opacity: 0.5, cursor: 'not-allowed',
    borderStyle: 'dashed', color: 'var(--text-sec)', fontSize: '11px',
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
      <code style={{ fontFamily: 'monospace', fontSize: '12px', color: 'var(--accent)' }}>
        {masked}
      </code>
      <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap', alignItems: 'center' }}>
        {!hasEncryptedToken ? (
          <span style={btnOff}>Regenera el token para poder copiarlo</span>
        ) : (
          <>
            <button type="button" onClick={copyToken} style={copied === 'token' ? btnOk : btn}>
              {copied === 'token' ? '✓ Copiado' : 'Copiar token'}
            </button>
            <button type="button" onClick={copyCmd} style={copied === 'cmd' ? btnOk : btn}>
              {copied === 'cmd' ? '✓ Copiado' : 'Copiar comando'}
            </button>
          </>
        )}
        {msiOk === null ? null : msiOk ? (
          <a href="/agent/guaitiq-agent.msi" download
            style={{ ...btn, textDecoration: 'none', display: 'inline-block' }}>
            Descargar instalador (MSI)
          </a>
        ) : (
          <span style={{ ...btnOff }} title="Compila el MSI con build.ps1 y cópialo a web/public/agent/">
            Falta compilar el instalador
          </span>
        )}
      </div>
      {err && <p style={{ margin: 0, fontSize: '11px', color: 'var(--red)' }}>{err}</p>}
    </div>
  );
}
