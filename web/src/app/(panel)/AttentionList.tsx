'use client';

import { useState } from 'react';
import Link from 'next/link';
import type { AttentionItem, AttentionCategory } from '@/lib/attention-items';

type PillFilter = 'todo' | AttentionCategory;

const PILL_LABEL: Record<PillFilter, string> = {
  todo:         'Todo',
  hardware:     'Hardware',
  espacio:      'Espacio',
  seguridad:    'Seguridad',
  sin_reportar: 'Sin reportar',
};

const PILLS: PillFilter[] = ['todo', 'hardware', 'espacio', 'seguridad', 'sin_reportar'];

function timeAgoFromISO(iso: string): string {
  const ms   = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(ms / 60_000);
  if (mins < 60) return `hace ${mins} min`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24)  return `hace ${hrs} h`;
  return `hace ${Math.floor(hrs / 24)} días`;
}

interface Props {
  items: AttentionItem[];
}

export function AttentionList({ items }: Props) {
  const [filter, setFilter] = useState<PillFilter>('todo');

  const filtered = filter === 'todo' ? items : items.filter(i => i.category === filter);

  const counts: Record<PillFilter, number> = {
    todo:         items.length,
    hardware:     items.filter(i => i.category === 'hardware').length,
    espacio:      items.filter(i => i.category === 'espacio').length,
    seguridad:    items.filter(i => i.category === 'seguridad').length,
    sin_reportar: items.filter(i => i.category === 'sin_reportar').length,
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>

      {/* Píldoras de filtro */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
        {PILLS.map(pill => (
          <button
            key={pill}
            type="button"
            onClick={() => setFilter(pill)}
            style={{
              border:     `1px solid ${filter === pill ? 'var(--accent)' : 'var(--border)'}`,
              background: filter === pill ? 'var(--active-nav)' : 'var(--card)',
              color:      filter === pill ? 'var(--text)' : 'var(--text-sec)',
              borderRadius: '999px', padding: '5px 12px',
              font: 'inherit', fontSize: '13px', cursor: 'pointer',
            }}
          >
            {PILL_LABEL[pill]} {counts[pill]}
          </button>
        ))}
      </div>

      {/* Lista */}
      {filtered.length === 0 ? (
        <p style={{ fontSize: '13px', color: 'var(--text-sec)', margin: '8px 0 0' }}>
          Sin incidencias activas
        </p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1px' }}>
          {filtered.map((item, i) => {
            const dotColor  = item.severity === 'critico' ? 'var(--red)' : 'var(--amber)';
            const textColor = dotColor;
            return (
              <Link
                key={`${item.deviceId}-${item.category}-${i}`}
                href={`/equipos/${item.deviceId}`}
                style={{ textDecoration: 'none', color: 'inherit' }}
              >
                <div
                  className="hw-item"
                  style={{
                    display: 'grid', gridTemplateColumns: '10px 1fr',
                    gap: '10px', alignItems: 'flex-start',
                    padding: '10px 12px', borderRadius: '8px',
                  }}
                >
                  <span style={{
                    width: '8px', height: '8px', borderRadius: '50%', marginTop: '5px',
                    background: dotColor, flexShrink: 0,
                  }} />
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 }}>
                    <div style={{
                      display: 'flex', justifyContent: 'space-between',
                      gap: '8px', flexWrap: 'wrap',
                    }}>
                      <div style={{ display: 'flex', gap: '8px', alignItems: 'baseline', flexWrap: 'wrap' }}>
                        <span style={{ fontWeight: 500, fontSize: '14px' }}>{item.hostname}</span>
                        {item.clientName && (
                          <span style={{ color: 'var(--text-sec)', fontSize: '12px' }}>
                            {item.clientName}
                          </span>
                        )}
                      </div>
                      {item.since && (
                        <span style={{ color: 'var(--text-sec)', fontSize: '12px', flexShrink: 0 }}>
                          {timeAgoFromISO(item.since)}
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: '13px' }}>
                      <span style={{ color: textColor }}>{item.what}</span>
                      {item.detail && (
                        <span style={{ color: 'var(--text-sec)' }}>{' · '}{item.detail}</span>
                      )}
                    </div>
                  </div>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
