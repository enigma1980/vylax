'use client';

import { diskVerdict, type DiskReading } from '@/lib/disk-verdict';
import type { HardwareHealth } from '@/lib/dashboard';

const HW_COLOR: Record<string, string> = {
  cambiar:   'var(--red)',
  vigilar:   'var(--amber)',
  sano:      'var(--green)',
  sin_datos: 'var(--text-sec)',
};

function DiskSVG() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <ellipse cx="8" cy="4" rx="5.5" ry="2" stroke="currentColor" strokeWidth="1.5"/>
      <line x1="2.5" y1="4" x2="2.5" y2="12" stroke="currentColor" strokeWidth="1.5"/>
      <line x1="13.5" y1="4" x2="13.5" y2="12" stroke="currentColor" strokeWidth="1.5"/>
      <ellipse cx="8" cy="12" rx="5.5" ry="2" stroke="currentColor" strokeWidth="1.5"/>
    </svg>
  );
}

function BatterySVG() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="1" y="4.5" width="11" height="7" rx="1.5" stroke="currentColor" strokeWidth="1.5"/>
      <rect x="13" y="6.75" width="2.5" height="2.5" rx="0.75" fill="currentColor"/>
    </svg>
  );
}

type DiskRaw = { model?: string; serial?: string } & Record<string, unknown>;

function formatDiskLine(label: string, level: string, reasons: string[]): string {
  if (level === 'vigilar') return `${label}: vigilar${reasons[0] ? ` · ${reasons[0]}` : ''}`;
  if (level === 'cambiar') return `${label}: cambiar${reasons[0] ? ` · ${reasons[0]}` : ''}`;
  if (level === 'sano')    return `${label}: correcto`;
  return `${label}: sin datos suficientes`;
}

function buildDiskTooltip(physicalDisks: Array<unknown> | null, hw: HardwareHealth | null): string {
  const disks = physicalDisks as DiskRaw[] | null;
  if (!disks?.length) return 'Disco: sin datos suficientes';

  if (disks.length === 1) {
    const summary = hw?.disk;
    if (!summary) return 'Disco: sin datos suficientes';
    return formatDiskLine('Disco', summary.level, summary.reasons);
  }

  return disks.map((d, i) => {
    const verdict = diskVerdict(d as DiskReading);
    const label   = d.model?.slice(0, 25) || d.serial?.slice(0, 15) || `Disco ${i + 1}`;
    return formatDiskLine(label, verdict.level, verdict.reasons);
  }).join('\n');
}

function buildBattTooltip(hw: HardwareHealth): string {
  const b = hw.battery;
  if (!b) return 'Batería: sin datos suficientes';
  if (b.level === 'sano') {
    return b.healthPct != null
      ? `Batería: correcta (${Math.round(b.healthPct)} %)`
      : 'Batería: correcta';
  }
  const verb = b.level === 'vigilar' ? 'vigilar' : 'cambiar';
  return `Batería: ${verb}${b.reasons[0] ? ` · ${b.reasons[0]}` : ''}`;
}

export function HardwareCell({
  hw,
  physicalDisks,
}: {
  hw:            HardwareHealth | null;
  physicalDisks?: Array<unknown> | null;
}) {
  const hasDisk    = (physicalDisks?.length ?? 0) > 0;
  const hasBattery = hw?.battery != null;

  if (!hasDisk && !hasBattery) return <span style={{ color: 'var(--text-sec)' }}>—</span>;

  const diskLevel   = hw?.disk?.level ?? 'sin_datos';
  const diskColor   = HW_COLOR[diskLevel] ?? HW_COLOR.sin_datos;
  const diskTooltip = buildDiskTooltip(physicalDisks ?? null, hw);
  const battTooltip = hw ? buildBattTooltip(hw) : '';

  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
      {hasDisk && (
        <span
          title={diskTooltip}
          aria-label={diskTooltip}
          style={{ color: diskColor, lineHeight: 0, cursor: 'default', display: 'inline-flex' }}
        >
          <DiskSVG />
        </span>
      )}
      {hasBattery && (
        <span
          title={battTooltip}
          aria-label={battTooltip}
          style={{ color: HW_COLOR[hw!.battery!.level] ?? HW_COLOR.sin_datos, lineHeight: 0, cursor: 'default', display: 'inline-flex' }}
        >
          <BatterySVG />
        </span>
      )}
    </span>
  );
}
