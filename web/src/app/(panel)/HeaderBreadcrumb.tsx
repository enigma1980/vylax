'use client';
import React, { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useBreadcrumb } from '@/lib/breadcrumb';

const SECTION_LABELS: Record<string, string> = {
  clientes:   'Clientes',
  equipos:    'Equipos',
  pendientes: 'Pendientes',
  alertas:    'Alertas',
  ajustes:    'Ajustes',
};

interface OrgItem { id: string; name: string }
interface Props { orgs: OrgItem[]; currentOrgId: string }

export function HeaderBreadcrumb({ orgs, currentOrgId }: Props) {
  const { crumbs } = useBreadcrumb();
  const pathname   = usePathname();
  const [open,        setOpen]        = useState(false);
  const [switching,   setSwitching]   = useState(false);
  const [switchError, setSwitchError] = useState('');
  const wrapRef = useRef<HTMLDivElement>(null);

  const orgName  = orgs.find(o => o.id === currentOrgId)?.name ?? '…';
  const multiOrg = orgs.length > 1;

  useEffect(() => {
    function onDown(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, []);

  async function switchOrg(orgId: string) {
    if (orgId === currentOrgId) { setOpen(false); return; }
    setSwitching(true);
    setSwitchError('');
    try {
      const res = await fetch('/api/auth/org/select', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ orgId }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({})) as { error?: string };
        setSwitchError(data.error ?? 'Error al cambiar de organización');
        setSwitching(false);
        return;
      }
      window.location.assign('/');
    } catch {
      setSwitchError('Error de red');
      setSwitching(false);
    }
  }

  const sep = (
    <span style={{ color: 'var(--border)', userSelect: 'none', margin: '0 2px' }} aria-hidden="true">/</span>
  );

  const orgEl = multiOrg ? (
    <div style={{ position: 'relative' }} ref={wrapRef}>
      <button
        onClick={() => setOpen(v => !v)}
        disabled={switching}
        aria-expanded={open}
        aria-haspopup="listbox"
        style={{
          background: 'none', border: 0, padding: 0,
          color: 'var(--text-sec)', cursor: 'pointer',
          display: 'flex', alignItems: 'center', gap: '4px',
          font: 'inherit', fontSize: '14px',
        }}
      >
        {switching ? '…' : orgName}
        <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
          <path d="M2 3.5l3 3 3-3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
      </button>

      {open && (
        <div
          className="search-dropdown"
          role="listbox"
          style={{ top: 'calc(100% + 8px)', left: 0, minWidth: '200px' }}
        >
          {orgs.map(o => (
            <button
              key={o.id}
              role="option"
              aria-selected={o.id === currentOrgId}
              className="search-result"
              onClick={() => switchOrg(o.id)}
              style={{
                width: '100%', textAlign: 'left', border: 0,
                background: 'none', cursor: 'pointer',
                display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px',
              }}
            >
              <span style={{ color: o.id === currentOrgId ? 'var(--text)' : 'var(--text-sec)' }}>{o.name}</span>
              {o.id === currentOrgId && (
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="2.5" aria-hidden="true">
                  <path d="M5 12l5 5L20 7"/>
                </svg>
              )}
            </button>
          ))}
          {switchError && (
            <p style={{ padding: '6px 12px', fontSize: '12px', color: 'var(--red)', margin: 0 }}>
              {switchError}
            </p>
          )}
        </div>
      )}
    </div>
  ) : (
    <span>{orgName}</span>
  );

  if (crumbs.length > 0) {
    return (
      <nav aria-label="Ruta" style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '14px', color: 'var(--text-sec)' }}>
        {orgEl}
        {crumbs.map((c, i) => (
          <React.Fragment key={i}>
            {sep}
            {c.href
              ? <Link href={c.href} style={{ color: 'var(--text-sec)', textDecoration: 'none' }}>{c.label}</Link>
              : <span style={{ color: 'var(--text)' }}>{c.label}</span>
            }
          </React.Fragment>
        ))}
      </nav>
    );
  }

  const segment  = pathname.split('/').filter(Boolean)[0] ?? '';
  const secLabel = SECTION_LABELS[segment];

  return (
    <nav aria-label="Ruta" style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '14px', color: 'var(--text-sec)' }}>
      {orgEl}
      {secLabel && <>{sep}<span style={{ color: 'var(--text)' }}>{secLabel}</span></>}
    </nav>
  );
}
