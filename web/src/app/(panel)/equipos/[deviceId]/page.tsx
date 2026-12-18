import { Suspense } from 'react';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import { getSession }                              from '@/lib/dal';
import { getDevice, getDeviceMetrics, getClientsWithSites } from '@/lib/dashboard';
import type { DeviceDetail, MetricPoint }            from '@/lib/dashboard';
import { securityChecks, performanceChecks }         from '@/lib/device-checks';
import { normalizeWindowsName, getEolDate }          from '@/lib/os-support';
import { diskVerdict, WEAR_CHANGE, WEAR_WATCH, TEMP_WATCH, SPARE_MARGIN, CW_BIT_TEXT, isAtaBus, isUsbBus } from '@/lib/disk-verdict';
import type { DiskReading }                          from '@/lib/disk-verdict';
import { batteryVerdict, BATTERY_HEALTH_CHANGE, BATTERY_HEALTH_WATCH } from '@/lib/battery-verdict';
import { BreadcrumbSetter }                          from './BreadcrumbSetter';
import { PeriodSelect }                              from './PeriodSelect';
import { DeviceActions }                             from './DeviceActions';
import { db }                                        from '@/db';
import { maintenanceWindows }                        from '@/db/schema';
import { and, eq, lte, gte, isNull }                 from 'drizzle-orm';

// ─── Colores y etiquetas ────────────────────────────────────────────────────

const BLUE  = '#4C8DFF';
const GREEN = '#34D399';

// Paleta Mix (discos y tarjetas)
const MIX = {
  bg:     '#16171A',
  bgAlt:  '#1A1B1E',
  border: '#2B2D31',
  text:   '#E7E8EA',
  sec:    '#9EA3AB',
  green:  '#3DD68C',
  amber:  '#F5B942',
  red:    '#F06A6A',
} as const;

const VERDICT_COLOR: Record<string, string> = {
  cambiar:   MIX.red,
  vigilar:   MIX.amber,
  sano:      MIX.green,
  sin_datos: MIX.sec,
};

const VERDICT_LABEL: Record<string, string> = {
  cambiar:   'Cambiar',
  vigilar:   'Vigilar',
  sano:      'Sano',
  sin_datos: 'Sin datos',
};

const TYPE_LABEL: Record<string, string> = {
  server: 'Servidor',
  pc:     'Sobremesa',
  laptop: 'Portátil',
  nas:    'NAS',
  ups:    'SAI',
};

const EVENT_LABEL: Record<string, string> = {
  installed:         'Instalación',
  device_enrolled:   'Alta del equipo',
  device_reenrolled: 'Re-alta del equipo',
  system_boot:       'Arranque del sistema',
  system_shutdown:   'Apagado del sistema',
  system_sleep:      'Suspensión',
  system_resume:     'Reanudación',
  suspend:           'Suspensión',
  resume:            'Reanudación',
  shutdown:          'Apagado',
  boot:              'Arranque',
  service_stopped:   'Servicio detenido',
  service_started:   'Servicio iniciado',
  started:           'Agente iniciado',
  uninstall:                   'Desinstalación',
  battery_possible_replacement: 'Posible sustitución de batería',
};

const EVENT_DOT: Record<string, string> = {
  installed:         BLUE,
  device_enrolled:   BLUE,
  device_reenrolled: BLUE,
  system_boot:       GREEN,
  boot:              GREEN,
  service_started:   GREEN,
  system_shutdown:   '#94A3B8',
  shutdown:          '#94A3B8',
  system_sleep:      '#94A3B8',
  suspend:           '#94A3B8',
  system_resume:     BLUE,
  resume:            BLUE,
  service_stopped:   '#FBBF24',
  started:           GREEN,
  uninstall:                    '#F87171',
  battery_possible_replacement: '#FBBF24',
};

const CHECK_COLOR: Record<string, string> = {
  ok:      GREEN,
  warn:    '#FBBF24',
  crit:    '#F87171',
  'no-data': '#94A3B8',
};

// ─── Helpers de formato ─────────────────────────────────────────────────────

function fmtGbEs(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return '—';
  const v = bytes / 1_073_741_824;
  return v.toLocaleString('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' GB';
}



type MV = { value?: number; status: string } | null | undefined;

// compact=true: columna principal — muestra '—' para estados no ok, texto completo en tooltip
// compact=false (defecto): texto completo visible (sección expandida)
function fmtMV(
  mv:      MV,
  format:  (v: number) => string,
  compact  = false,
): { text: string; color: string; title?: string } {
  if (mv == null || mv.status === 'absent') return { text: '\u2014', color: MIX.sec };
  if (mv.status === 'not_supported')
    return compact ? { text: '\u2014', color: MIX.sec, title: 'No disponible' }  : { text: 'No disponible',  color: MIX.sec };
  if (mv.status === 'inaccessible')
    return compact ? { text: '\u2014', color: MIX.sec, title: 'Sin acceso' }     : { text: 'Sin acceso',     color: MIX.sec };
  if (mv.status === 'invalid') {
    const hint = mv.value != null ? ` (${mv.value})` : '';
    return compact ? { text: '\u2014', color: MIX.sec, title: `Dato no válido${hint}` } : { text: 'Dato no válido', color: MIX.sec };
  }
  if (mv.status === 'ok' && mv.value != null) return { text: format(mv.value), color: MIX.text };
  return { text: '\u2014', color: MIX.sec };
}

function grpN(v: number, dec = 0): string {
  return v.toLocaleString('es-ES', { minimumFractionDigits: dec, maximumFractionDigits: dec, useGrouping: true });
}

const SOURCE_LABEL: Record<string, string> = {
  'nvme_intel_rst': 'NVMe (Intel RST)',
  'intel rst':      'NVMe (Intel RST)',
  'intel_rst':      'NVMe (Intel RST)',
  'nvme':           'NVMe',
  'msft':           'Windows (básico)',
  'windows':        'Windows (básico)',
  'wmi':            'Windows (básico)',
  'ata_smart_rcv':     'SATA (lectura directa)',
  'ata_pass_through':  'SATA (ATA pass-through)',
  'ata_sat12':         'USB (SAT)',
  'ata_sat16':         'USB (SAT)',
  'ata_prolific':      'USB (Prolific)',
  'ata_smart_direct':  'SATA (lectura directa)',
  'ata_smart_usb_sat': 'USB (SAT)',
};
function smartSourceLabel(s: string): string {
  return SOURCE_LABEL[s.toLowerCase().trim()] ?? s;
}

function fieldHighlightColor(
  field: 'temperature_c' | 'wear_pct' | 'available_spare',
  d: DiskReading,
  level: string,
): string {
  const mv = d[field] as MV;
  if (!mv || mv.status !== 'ok' || mv.value == null) return MIX.sec;
  if (level === 'sano' || level === 'sin_datos') return MIX.text;
  const v = mv.value;
  if (field === 'temperature_c' && v >= TEMP_WATCH) return MIX.amber;
  if (field === 'wear_pct') {
    if (v >= WEAR_CHANGE) return MIX.red;
    if (v >= WEAR_WATCH)  return MIX.amber;
  }
  if (field === 'available_spare') {
    const thr = (d.available_spare_threshold as MV)?.status === 'ok'
      ? (d.available_spare_threshold as MV)?.value ?? null : null;
    if (thr !== null) {
      if (v < thr)                 return MIX.red;
      if (v <= thr + SPARE_MARGIN) return MIX.amber;
    }
  }
  return MIX.text;
}

const DK_COLS = '20px 110px 1fr 72px 68px 80px 150px';

function fmtWh(mwh: number): string {
  return (mwh / 1000).toLocaleString('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

const CHARGING_STATUS_LABEL: Record<string, string> = {
  charging:    'Cargando',
  discharging: 'Con batería',
  ac:          'Conectado a corriente',
  unknown:     'Desconocido',
};

function fmtMbEs(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return '—';
  return Math.round(bytes / 1_048_576).toLocaleString('es-ES') + ' MB';
}

function fmtPct(v: number | null | undefined): string {
  if (v == null) return '—';
  return Math.round(v).toLocaleString('es-ES') + ' %';
}

function fmtPctDec(v: number | null | undefined): string {
  if (v == null) return '—';
  return v.toLocaleString('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' %';
}

function fmtDate(isoStr: string | null | undefined): string {
  if (!isoStr) return '—';
  return new Date(isoStr).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' });
}

function timeAgo(isoStr: string | null | undefined, singular = false): string {
  if (!isoStr) return 'Nunca';
  const ms   = Date.now() - new Date(isoStr).getTime();
  const mins = Math.floor(ms / 60_000);
  if (mins < 1)  return singular ? 'ahora' : 'ahora';
  if (mins < 60) return `hace ${mins} min`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24)  return `hace ${hrs} h`;
  const days = Math.floor(hrs / 24);
  return days === 1 ? 'hace 1 día' : `hace ${days} días`;
}

function fmtEventWhen(isoStr: string): string {
  const d    = new Date(isoStr);
  const now  = new Date();
  const hhmm = d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit', hour12: false });
  const dDiff = Math.floor((now.setHours(0, 0, 0, 0), now.getTime()) / 86400000)
              - Math.floor(new Date(isoStr).setHours(0, 0, 0, 0) / 86400000);
  if (dDiff === 0) return `Hoy ${hhmm}`;
  if (dDiff === 1) return `Ayer ${hhmm}`;
  return d.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function installedEventDetail(data: unknown): string {
  if (!data || typeof data !== 'object') return '';
  const d = data as Record<string, unknown>;
  const mode = d.install_mode === 'ui' ? 'con pantallas' : 'modo silencioso';
  const terms = d.terms_version ? ` · condiciones v${d.terms_version} aceptadas` : '';
  return `${mode}${terms}`;
}

function statusBadge(status: string, lastSeenAt: string | null): {
  text: string; color: string; bg: string;
} {
  const ago = lastSeenAt ? ' · ' + timeAgo(lastSeenAt) : '';
  if (status === 'online')       return { text: 'En línea' + ago,     color: '#34D399', bg: '#0D2A22' };
  if (status === 'no_report')    return { text: 'Sin reportar' + ago, color: '#FBBF24', bg: '#2A230D' };
  if (status === 'disconnected') return { text: 'Sin conexión' + ago, color: '#94A3B8', bg: '#151F30' };
  return                                { text: status + ago,          color: '#94A3B8', bg: '#151F30' };
}

// ─── Helpers de checks ──────────────────────────────────────────────────────

function secDetailRows(device: DeviceDetail): Array<{ name: string; value: string; color: string }> {
  const rows: Array<{ name: string; value: string; color: string }> = [];

  // Antivirus
  const av = device.antivirus;
  if (!av || av.length === 0) {
    rows.push({ name: 'Antivirus', value: 'No detectado', color: CHECK_COLOR.crit });
  } else {
    const allOk  = av.every(a => a.enabled && a.up_to_date);
    const names  = av.map(a => a.product).join(', ');
    if (allOk) {
      rows.push({ name: 'Antivirus', value: `${names} · activo, firmas al día`, color: CHECK_COLOR.ok });
    } else {
      rows.push({ name: 'Antivirus', value: `${names} · desactualizado o inactivo`, color: CHECK_COLOR.crit });
    }
  }

  // Actualizaciones
  const wu = device.windowsUpdate;
  if (!wu?.last_installed_at) {
    rows.push({ name: 'Actualizaciones', value: 'Sin datos', color: CHECK_COLOR['no-data'] });
  } else {
    const days = Math.floor((Date.now() - new Date(wu.last_installed_at).getTime()) / 86400000);
    const col  = days > 60 ? 'crit' : days > 45 ? 'warn' : 'ok';
    const dStr = days === 1 ? '1 día' : `${days} días`;
    rows.push({ name: 'Actualizaciones', value: `Última hace ${dStr}`, color: CHECK_COLOR[col] });
  }

  // Sistema operativo
  const os = device.osInfo as ({ name?: string; build?: string; installation_type?: string } | null);
  if (!os?.name) {
    rows.push({ name: 'Sistema operativo', value: 'Sin datos', color: CHECK_COLOR['no-data'] });
  } else {
    const displayName = normalizeWindowsName(os.name, os.build, os.installation_type) ?? os.name;
    const short = displayName.replace(/\s+\(.*\)/, '').replace(/\s+\d{4,}$/, '');
    const eol  = os.build ? getEolDate(os.build, displayName) : null;
    const now  = new Date();
    if (eol && now >= eol) {
      rows.push({ name: 'Sistema operativo', value: `${short} sin soporte`, color: CHECK_COLOR.warn });
    } else {
      rows.push({ name: 'Sistema operativo', value: short, color: CHECK_COLOR.ok });
    }
  }

  return rows;
}

function perfDetailRows(device: DeviceDetail): Array<{ name: string; value: string; color: string }> {
  const rows: Array<{ name: string; value: string; color: string }> = [];

  // CPU
  const cpu = device.cpuAvgPct;
  if (cpu != null) {
    const col = cpu >= 90 ? 'crit' : cpu >= 75 ? 'warn' : 'ok';
    rows.push({ name: 'CPU (media)', value: fmtPct(cpu), color: CHECK_COLOR[col] });
  }

  // Memoria
  const mem = device.memoryUsedAvgPct;
  if (mem != null) {
    const col = mem >= 90 ? 'crit' : mem >= 85 ? 'warn' : 'ok';
    rows.push({ name: 'Memoria', value: fmtPct(mem), color: CHECK_COLOR[col] });
  }

  // Volúmenes
  for (const v of (device.volumes ?? [])) {
    if (!v.total_bytes) continue;
    const freePct = v.free_bytes / v.total_bytes;
    const usedPct = Math.round((1 - freePct) * 100);
    const col     = freePct < 0.05 ? 'crit' : freePct < 0.15 ? 'warn' : 'ok';
    rows.push({ name: `Disco ${v.mount}`, value: `${usedPct} % usado`, color: CHECK_COLOR[col] });
  }

  // SMART
  const pd = device.physicalDisks;
  if (pd && pd.length > 0) {
    const healthy = pd.filter(d => !d.predict_failure && (d.health === 'Healthy' || d.health === 'OK' || d.health === 'Sano'));
    const col     = healthy.length === pd.length ? 'ok' : 'crit';
    const n       = healthy.length;
    rows.push({ name: 'Salud de discos (SMART)', value: `${n} sano${n !== 1 ? 's' : ''}`, color: CHECK_COLOR[col] });
  }

  // Batería
  const bats = device.batteries;
  if (bats && bats.status !== 'absent') {
    if (bats.status === 'inaccessible' || bats.status === 'not_supported') {
      rows.push({ name: 'Batería', value: 'Sin acceso', color: CHECK_COLOR['no-data'] });
    } else if (bats.status === 'ok' && Array.isArray(bats.items) && bats.items.length > 0) {
      const v   = batteryVerdict(bats.items[0]);
      const col = v.level === 'cambiar' ? 'crit' : v.level === 'vigilar' ? 'warn' : v.level === 'sin_datos' ? 'no-data' : 'ok';
      rows.push({ name: 'Batería', value: VERDICT_LABEL[v.level] ?? v.level, color: CHECK_COLOR[col] });
    }
  }

  return rows;
}

// ─── Helpers de gráficas ────────────────────────────────────────────────────

function buildChartPaths(vals: Array<number | null>): { linePath: string; areaPath: string } | null {
  if (vals.length < 2 || !vals.some(v => v != null)) return null;
  const W = 400; const BASE = 120; const TOP = 20;
  const n = vals.length;
  const pts = vals.map((v, i) => ({
    x: (i / (n - 1)) * W,
    y: BASE - ((v ?? 0) / 100) * (BASE - TOP),
  }));
  const line = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const area = `${line} L${pts[pts.length - 1].x.toFixed(1)},${BASE} L${pts[0].x.toFixed(1)},${BASE} Z`;
  return { linePath: line, areaPath: area };
}

function chartAxisLabels(points: MetricPoint[], period: '24h' | '7d'): Array<{ x: number; text: string }> {
  if (period === '24h') {
    return [
      { x: 0,   text: '0:00' },
      { x: 95,  text: '6:00' },
      { x: 190, text: '12:00' },
      { x: 290, text: '18:00' },
      { x: 368, text: 'Ahora' },
    ];
  }
  const n = points.length;
  if (n === 0) return [];
  return points.map((p, i) => ({
    x:    n > 1 ? (i / (n - 1)) * 400 : 200,
    text: new Date(p.ts).toLocaleDateString('es-ES', { weekday: 'short' }),
  }));
}

// ─── Componente anillo ───────────────────────────────────────────────────────

function Ring({ ok, total }: { ok: number; total: number }) {
  const CIRC = 302;
  const dash  = total > 0 ? (ok / total) * CIRC : 0;
  const color = total === 0 ? '#94A3B8'
    : ok === total ? GREEN
    : ok / total >= 0.5 ? '#FBBF24'
    : '#F87171';
  const ringColor = total === 0 ? '#1E293B' : color;

  return (
    <div style={{ position: 'relative', width: '140px', height: '140px', flexShrink: 0 }}>
      <svg viewBox="0 0 120 120" width="140" height="140" aria-hidden="true">
        <circle cx="60" cy="60" r="48" fill="none" stroke="#1E293B"   strokeWidth="11" />
        <circle cx="60" cy="60" r="48" fill="none" stroke={ringColor} strokeWidth="11"
          strokeDasharray={`${dash.toFixed(1)} ${CIRC}`}
          transform="rotate(-90 60 60)"
          strokeLinecap="round" />
      </svg>
      <div style={{
        position: 'absolute', inset: 0,
        display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
      }}>
        <span style={{ fontSize: '30px', fontWeight: 700 }}>{total > 0 ? `${ok}/${total}` : '—'}</span>
        <span style={{ fontSize: '12px', color: '#94A3B8' }}>correctas</span>
      </div>
    </div>
  );
}

// ─── Tarjeta de gráfica ─────────────────────────────────────────────────────

function ChartCard({
  title, gradientId, color, avgPct, subLabel, paths, axisLabels, period, paramName,
}: {
  title:       string;
  gradientId:  string;
  color:       string;
  avgPct:      number | null;
  subLabel:    string;
  paths:       { linePath: string; areaPath: string } | null;
  axisLabels:  Array<{ x: number; text: string }>;
  period:      '24h' | '7d';
  paramName:   string;
}) {
  return (
    <div style={{
      background: '#0F172A', border: '1px solid #1E293B', borderRadius: '12px',
      padding: '20px', display: 'flex', flexDirection: 'column', gap: '8px', minWidth: 0,
    }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
        <h2 style={{ margin: 0, fontSize: '16px', fontWeight: 600 }}>{title}</h2>
        <Suspense fallback={
          <select style={{ background: '#0A0F1E', color: '#E2E8F0', border: '1px solid #1E293B', borderRadius: '8px', padding: '8px', fontFamily: 'inherit', fontSize: '13px' }}>
            <option>{period === '24h' ? '24 horas' : '7 días'}</option>
          </select>
        }>
          <PeriodSelect paramName={paramName} value={period} ariaLabel={`Periodo de la gráfica de ${title}`} />
        </Suspense>
      </div>

      <div style={{ display: 'flex', alignItems: 'flex-end', gap: '16px' }}>
        <div style={{ display: 'flex', flexDirection: 'column', flexShrink: 0 }}>
          <span style={{ fontSize: '40px', fontWeight: 700, lineHeight: 1.1 }}>
            {fmtPct(avgPct)}
          </span>
          <span style={{ fontSize: '12px', color: '#94A3B8', marginTop: '2px' }}>{subLabel}</span>
        </div>

        {paths ? (
          <svg viewBox="0 0 400 140" role="img" aria-label={`Gráfica de ${title}`}
            style={{ flex: 1, minWidth: 0, height: 'auto' }}>
            <defs>
              <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor={color} stopOpacity="0.35" />
                <stop offset="1" stopColor={color} stopOpacity="0" />
              </linearGradient>
            </defs>
            <g stroke="#1E293B" strokeDasharray="4 4">
              <line x1="0" y1="20"  x2="400" y2="20" />
              <line x1="0" y1="65"  x2="400" y2="65" />
              <line x1="0" y1="110" x2="400" y2="110" />
            </g>
            <path d={paths.areaPath} fill={`url(#${gradientId})`} />
            <path d={paths.linePath} fill="none" stroke={color} strokeWidth="2.5" />
            <g fill="#94A3B8" fontSize="11" fontFamily="Inter, sans-serif">
              {axisLabels.map((l, i) => (
                <text key={i} x={l.x} y="136">{l.text}</text>
              ))}
            </g>
          </svg>
        ) : (
          <div style={{
            flex: 1, minWidth: 0, height: '90px',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            border: '1px dashed #1E293B', borderRadius: '8px',
            color: '#94A3B8', fontSize: '13px',
          }}>
            Sin métricas disponibles
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Página ─────────────────────────────────────────────────────────────────

export default async function EquipoPage({
  params,
  searchParams,
}: {
  params:       Promise<{ deviceId: string }>;
  searchParams: Promise<{ cpuPeriod?: string; memPeriod?: string }>;
}) {
  const session    = await getSession('page');
  const { deviceId } = await params;
  const sp           = await searchParams;

  const cpuPeriod: '24h' | '7d' = sp.cpuPeriod === '7d' ? '7d' : '24h';
  const memPeriod: '24h' | '7d' = sp.memPeriod === '7d' ? '7d' : '24h';

  const isAdmin = session.role === 'admin';

  const now = new Date();
  const [device, metricsCpu, metricsMem, clientsWithSites, activeMaintRow] = await Promise.all([
    getDevice(session.orgId, deviceId),
    getDeviceMetrics(session.orgId, deviceId, cpuPeriod),
    getDeviceMetrics(session.orgId, deviceId, memPeriod),
    isAdmin ? getClientsWithSites(session.orgId) : Promise.resolve([]),
    isAdmin ? db.query.maintenanceWindows.findFirst({
      where: and(
        eq(maintenanceWindows.deviceId, deviceId),
        eq(maintenanceWindows.orgId, session.orgId),
        lte(maintenanceWindows.startsAt, now),
        gte(maintenanceWindows.endsAt, now),
        isNull(maintenanceWindows.endedEarlyAt),
      ),
    }) : Promise.resolve(undefined),
  ]);

  if (!device) notFound();

  const secRing  = securityChecks({
    antivirus:    device.antivirus,
    windowsUpdate: device.windowsUpdate,
    osInfo:       device.osInfo,
  });
  const perfRing = performanceChecks({
    cpuAvgPct:        device.cpuAvgPct,
    memoryUsedAvgPct: device.memoryUsedAvgPct,
    volumes:          device.volumes,
    physicalDisks:    device.physicalDisks,
    batteries:        device.batteries,
  });

  const secRows  = secDetailRows(device);
  const perfRows = perfDetailRows(device);

  // Gráficas
  const cpuVals   = metricsCpu.map(p => p.cpuAvgPct);
  const memVals   = metricsMem.map(p => p.memoryUsedAvgPct);
  const cpuPaths  = buildChartPaths(cpuVals);
  const memPaths  = buildChartPaths(memVals);
  const cpuLabels = chartAxisLabels(metricsCpu, cpuPeriod);
  const memLabels = chartAxisLabels(metricsMem, memPeriod);

  const cpuAvg    = cpuVals.filter((v): v is number => v != null).reduce((s, v, _, a) => s + v / a.length, 0) || device.cpuAvgPct;
  const cpuMax    = metricsCpu.map(p => p.cpuMaxPct).filter((v): v is number => v != null).reduce((m, v) => Math.max(m, v), 0) || null;
  const memAvg    = memVals.filter((v): v is number => v != null).reduce((s, v, _, a) => s + v / a.length, 0) || device.memoryUsedAvgPct;
  const memMax    = metricsMem.map(p => p.memoryUsedMaxPct).filter((v): v is number => v != null).reduce((m, v) => Math.max(m, v), 0) || null;

  const ramGb = device.ramTotalBytes ?? device.memoryTotalBytes;
  const cpuSubLabel = cpuMax ? `media · máx. ${fmtPct(cpuMax)}` : 'media · sin histórico';
  const memSubLabel = ramGb
    ? (memMax ? `de ${fmtGbEs(ramGb)} · máx. ${fmtPct(memMax)}` : `de ${fmtGbEs(ramGb)} · sin histórico`)
    : (memMax ? `media · máx. ${fmtPct(memMax)}` : 'media · sin histórico');

  // Cabecera: badges
  const sBadge = statusBadge(device.status, device.lastSeenAt);
  const worstRing = secRing.result.color === 'crit' || perfRing.result.color === 'crit' ? 'crit'
    : secRing.result.color === 'warn' || perfRing.result.color === 'warn' ? 'warn' : 'ok';

  const autoStopped = device.services?.auto_not_running ?? [];
  const critStopped = (device.services?.critical ?? []).filter(s => s.state.toLowerCase() !== 'running');
  const stoppedServices: Array<{ name: string; display_name?: string }> = [
    ...autoStopped,
    ...critStopped,
  ];

  // Info line
  const infoParts: string[] = [];
  if (device.osInfo?.name) {
    const name = device.osInfo.name;
    const build = device.osInfo.build ? ` (${device.osInfo.build})` : '';
    infoParts.push(`${name}${build}`);
  }
  if (device.systemInfo?.manufacturer) {
    infoParts.push(device.systemInfo.manufacturer + (device.systemInfo.model ? ' ' + device.systemInfo.model : ''));
  }
  if (device.cpuInfo?.name) infoParts.push(device.cpuInfo.name);
  if (ramGb) infoParts.push(fmtGbEs(ramGb) + ' RAM');
  if (device.loggedOnUser) infoParts.push('Usuario: ' + device.loggedOnUser);
  if (device.agentVersion) infoParts.push('Agente ' + device.agentVersion);

  const card: React.CSSProperties = {
    background: '#0F172A', border: '1px solid #1E293B', borderRadius: '12px', padding: '20px',
  };

  return (
    <>
      <BreadcrumbSetter
        clientName={device.clientName}
        clientId={device.clientId}
        hostname={device.hostname}
      />

      <div style={{ maxWidth: '1180px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '24px' }}>

        {/* ── Cabecera ─────────────────────────────────────────────────────── */}
        <header style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <Link
            href={device.clientId ? `/clientes/${device.clientId}` : '/clientes'}
            style={{ fontSize: '13px', textDecoration: 'none', color: '#A5B4FC' }}
          >
            ← {device.clientName ?? 'Clientes'}{device.siteName ? ' · ' + device.siteName : ''}
          </Link>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '12px' }}>
            <h1 style={{ margin: 0, fontSize: '30px', fontWeight: 700 }}>{device.hostname}</h1>
            {worstRing !== 'ok' && (
              <span style={{
                padding: '4px 10px', borderRadius: '999px', fontSize: '12px', fontWeight: 600,
                color:      worstRing === 'crit' ? '#F87171' : '#FBBF24',
                background: worstRing === 'crit' ? '#2D0F0F'  : '#2A230D',
              }}>
                ● {worstRing === 'crit' ? 'Crítico' : 'Aviso'}
              </span>
            )}
            <span style={{
              padding: '4px 10px', borderRadius: '999px', fontSize: '12px', fontWeight: 600,
              color: sBadge.color, background: sBadge.bg,
            }}>
              {sBadge.text}
            </span>
            {device.effType && (
              <span style={{
                padding: '4px 10px', borderRadius: '999px', fontSize: '12px',
                color: '#CBD5E1', border: '1px solid #1E293B',
              }}>
                {TYPE_LABEL[device.effType] ?? device.effType}
              </span>
            )}
          </div>
          {infoParts.length > 0 && (
            <p style={{ margin: 0, color: '#94A3B8', fontSize: '14px' }}>
              {infoParts.join(' · ')}
            </p>
          )}
        </header>

        {/* ── Seguridad + Rendimiento + Gráficas (2×2) ─────────────────────── */}
        <section style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '16px' }}>

          {/* Seguridad */}
          <div style={{ ...card, display: 'flex', gap: '20px', alignItems: 'center', flexWrap: 'wrap' }}>
            <div style={{ flex: '1 1 100%' }}>
              <h2 style={{ margin: 0, fontSize: '16px', fontWeight: 600 }}>Seguridad</h2>
            </div>
            <Ring ok={secRing.result.ok} total={secRing.result.total} />
            <div style={{ flex: '1 1 220px', display: 'flex', flexDirection: 'column', gap: '14px', fontSize: '14px' }}>
              {secRows.map((r, i) => (
                <div key={i} style={{ display: 'flex', justifyContent: 'space-between', gap: '12px' }}>
                  <span>{r.name}</span>
                  <span style={{ color: r.color, textAlign: 'right' }}>{r.value}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Rendimiento y discos */}
          <div style={{ ...card, display: 'flex', gap: '20px', alignItems: 'center', flexWrap: 'wrap' }}>
            <div style={{ flex: '1 1 100%' }}>
              <h2 style={{ margin: 0, fontSize: '16px', fontWeight: 600 }}>Rendimiento y discos</h2>
            </div>
            <Ring ok={perfRing.result.ok} total={perfRing.result.total} />
            <div style={{ flex: '1 1 220px', display: 'flex', flexDirection: 'column', gap: '10px', fontSize: '14px' }}>
              {perfRows.map((r, i) => (
                <div key={i} style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>{r.name}</span>
                  <span style={{ color: r.color }}>{r.value}</span>
                </div>
              ))}
            </div>
          </div>

          {/* CPU */}
          <ChartCard
            title="CPU"
            gradientId="gc"
            color={BLUE}
            avgPct={cpuAvg ?? null}
            subLabel={cpuSubLabel}
            paths={cpuPaths}
            axisLabels={cpuLabels}
            period={cpuPeriod}
            paramName="cpuPeriod"
          />

          {/* Memoria */}
          <ChartCard
            title="Memoria"
            gradientId="gm"
            color={GREEN}
            avgPct={memAvg ?? null}
            subLabel={memSubLabel}
            paths={memPaths}
            axisLabels={memLabels}
            period={memPeriod}
            paramName="memPeriod"
          />
        </section>

        {/* ── Volúmenes ────────────────────────────────────────────────────── */}
        {device.volumes && device.volumes.length > 0 && (
          <section style={card}>
            <div style={{
              display: 'flex', justifyContent: 'space-between', alignItems: 'center',
              gap: '12px', flexWrap: 'wrap', marginBottom: '16px',
            }}>
              <h2 style={{ margin: 0, fontSize: '16px', fontWeight: 600 }}>Volúmenes</h2>
              <span style={{ fontSize: '12px', color: '#94A3B8' }}>
                Aviso &lt; 15&nbsp;% libre · crítico &lt; 5&nbsp;% libre
              </span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '20px' }}>
              {device.volumes.map((v, i) => {
                const freePct = v.total_bytes > 0 ? v.free_bytes / v.total_bytes : 0;
                const usedPct = Math.round((1 - freePct) * 100);
                const col     = freePct < 0.05 ? '#F87171' : freePct < 0.15 ? '#FBBF24' : GREEN;
                return (
                  <div key={i} style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '8px' }}>
                      <span style={{ fontSize: '15px', fontWeight: 600 }}>{v.mount}{v.label ? ' ' + v.label : ''}</span>
                      <span style={{ fontSize: '13px', fontWeight: 600, color: col }}>{usedPct}&nbsp;% usado</span>
                    </div>
                    <div style={{ height: '10px', background: '#1E293B', borderRadius: '999px', overflow: 'hidden' }}>
                      <div style={{ height: '100%', width: `${usedPct}%`, background: col, borderRadius: '999px' }} />
                    </div>
                    <div style={{ fontSize: '13px', color: '#94A3B8' }}>
                      {fmtGbEs(v.free_bytes)} libres de {fmtGbEs(v.total_bytes)}
                    </div>
                    <div style={{ fontSize: '12px', color: '#94A3B8' }}>
                      Tendencia: se calculará con el resumen diario
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* ── Discos físicos (ancho completo) ───────────────────────────────── */}
        {device.physicalDisks && device.physicalDisks.length > 0 && (
          <section>
            <style>{`
              .dk-chev { display: inline-block; transition: transform 0.15s; }
              details[open] .dk-chev { transform: rotate(90deg); }
            `}</style>
            <div style={card}>
              <h2 style={{ margin: '0 0 16px', fontSize: '16px', fontWeight: 600, color: MIX.text }}>Discos físicos</h2>
              {/* Cabecera de columnas */}
              <div style={{
                display: 'grid', gridTemplateColumns: DK_COLS, gap: '8px',
                padding: '0 4px 8px', fontSize: '11px', color: MIX.sec, fontWeight: 500,
                borderBottom: `1px solid ${MIX.border}`, marginBottom: '4px',
              }}>
                <span /><span>Veredicto</span><span>Modelo / Serial</span>
                <span style={{ textAlign: 'right' }}>Temp.</span>
                <span style={{ textAlign: 'right' }}>Desgaste</span>
                <span style={{ textAlign: 'right' }}>Horas</span>
                <span style={{ textAlign: 'right' }}>Reservas</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column' }}>
                {device.physicalDisks.map((d, i) => {
                  const diskKey   = d.serial ?? d.serial_windows ?? String(i);
                  const prevRead  = device.diskPrevReadings?.[diskKey] ?? null;
                  const verdict   = diskVerdict(d as DiskReading, prevRead as DiskReading | null);
                  const vColor    = VERDICT_COLOR[verdict.level] ?? MIX.sec;
                  const vLabel    = VERDICT_LABEL[verdict.level] ?? verdict.level;
                  const isLast    = i === device.physicalDisks!.length - 1;
                  const model     = d.nvme_model ?? d.model ?? '\u2014';
                  const serial    = d.serial ?? d.serial_windows ?? null;

                  const tempR  = fmtMV(d.temperature_c,            v => `${grpN(v)} °C`,                                 true);
                  const wearR  = fmtMV(d.wear_pct,                 v => `${Math.round(v)} %`,                             true);
                  const hoursR = fmtMV(d.power_on_hours,           v => `${grpN(v)} h`,                                   true);
                  const spareR = fmtMV(d.available_spare,          v => {
                    const thr = d.available_spare_threshold?.status === 'ok' && d.available_spare_threshold.value != null
                      ? d.available_spare_threshold.value : null;
                    return `${Math.round(v)} %${thr !== null ? ` (mín. ${thr} %)` : ''}`;
                  }, true);

                  const tempColor  = fieldHighlightColor('temperature_c',   d, verdict.level);
                  const wearColor  = fieldHighlightColor('wear_pct',        d, verdict.level);
                  const spareColor = fieldHighlightColor('available_spare', d, verdict.level);

                  const cyclesR  = fmtMV(d.power_cycles,          v => grpN(v));
                  const shutR    = fmtMV(d.unsafe_shutdowns,      v => grpN(v));
                  const errR     = fmtMV(d.media_errors,          v => grpN(v));
                  const readR    = fmtMV(d.data_units_read_gb,    v => grpN(v, 1) + ' GB');
                  const writtenR = fmtMV(d.data_units_written_gb, v => grpN(v, 1) + ' GB');

                  const cwMv    = d.critical_warning as MV;
                  const cwVal   = cwMv?.status === 'ok' && cwMv.value != null ? cwMv.value : null;
                  const cwBits  = cwVal !== null ? CW_BIT_TEXT.filter(([b]) => (cwVal >> b) & 1).map(([, t]) => t) : null;
                  const cwText  = cwBits === null
                    ? (cwMv ? fmtMV(cwMv, String).text : '\u2014')
                    : cwBits.length === 0 ? 'No'
                    : cwBits.map(t => t.charAt(0).toUpperCase() + t.slice(1)).join('; ');
                  const cwColor = cwBits !== null && cwBits.length > 0 ? MIX.red : MIX.text;

                  const srcLabel = d.smart_source ? smartSourceLabel(d.smart_source as string) : null;
                  const isNvme   = (srcLabel?.startsWith('NVMe') ?? false)
                                || (d as { type?: string }).type === 'NVMe';
                  const isATA    = isAtaBus(d.bus);
                  const isUSB    = isUsbBus(d.bus);
                  const ataAttrs = isATA ? (d.ata_attributes ?? []) : [];

                  const reallocR  = fmtMV(d.reallocated_sectors,   v => grpN(v));
                  const reallocEvR= fmtMV(d.reallocated_events,    v => grpN(v));
                  const pendingR  = fmtMV(d.pending_sectors,       v => grpN(v));
                  const uncorrR   = fmtMV(d.uncorrectable_sectors, v => grpN(v));
                  const crcR      = fmtMV(d.crc_errors,            v => grpN(v));
                  const hpctR     = fmtMV(d.health_pct,            v => `${v} %`);

                  const spareColR = isNvme
                    ? spareR
                    : { text: '—', color: MIX.sec, title: 'No aplica a este tipo de disco' };

                  return (
                    <details key={i} style={{ borderBottom: isLast ? undefined : `1px solid ${MIX.border}` }}>
                      <summary style={{
                        display: 'grid', gridTemplateColumns: DK_COLS, gap: '8px',
                        padding: '12px 4px', cursor: 'pointer', listStyle: 'none',
                        alignItems: 'start', fontSize: '13px', color: MIX.text,
                      }}>
                        <span className="dk-chev" style={{ color: MIX.sec, fontSize: '10px', userSelect: 'none', marginTop: '3px' }}>&#9658;</span>
                        {/* Veredicto */}
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                          <span style={{ display: 'inline-block', padding: '2px 8px', borderRadius: '999px', fontSize: '11px', fontWeight: 600, color: vColor, border: `1px solid ${vColor}`, width: 'fit-content' }}>{vLabel}</span>
                          {verdict.reasons.length > 0 && (
                            <span style={{ fontSize: '10px', color: MIX.sec, lineHeight: 1.3 }}>
                              {verdict.reasons[0]}{verdict.reasons.length > 1 ? ` +${verdict.reasons.length - 1}` : ''}
                            </span>
                          )}
                        </div>
                        {/* Modelo + serial (sin truncar) */}
                        <div style={{ minWidth: 0 }}>
                          <div style={{ wordBreak: 'break-word', display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                            <span>{model}</span>
                            {isUSB && <span style={{ fontSize: '10px', color: MIX.sec, border: `1px solid ${MIX.border}`, padding: '1px 4px', borderRadius: '3px', whiteSpace: 'nowrap' }}>USB</span>}
                          </div>
                          {serial && <div style={{ fontSize: '11px', color: MIX.sec, wordBreak: 'break-word', marginTop: '1px' }}>{serial}</div>}
                        </div>
                        <div style={{ textAlign: 'right', color: tempColor }} title={tempR.title}>{tempR.text}</div>
                        <div style={{ textAlign: 'right', color: wearColor }} title={wearR.title}>{wearR.text}</div>
                        <div style={{ textAlign: 'right', color: hoursR.color }} title={hoursR.title}>{hoursR.text}</div>
                        <div style={{ textAlign: 'right', color: spareColR.color }} title={spareColR.title}>{spareColR.text}</div>
                      </summary>

                      {/* ── Desplegable ───────────────────────────────── */}
                      <div style={{
                        padding: '8px 4px 12px',
                        display: 'grid', gridTemplateColumns: '1fr 1fr',
                        gap: '6px 24px', fontSize: '12px', color: MIX.sec,
                      }}>
                        {([
                          ['Ciclos de encendido', cyclesR],
                          ['Apagados no seguros', shutR],
                          ['Errores de medios',   errR],
                          ['Leído',          readR],
                          ['Escrito',             writtenR],
                        ] as [string, ReturnType<typeof fmtMV>][]).map(([label, r]) => (
                          <div key={label} style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
                            <span>{label}</span>
                            <span style={{ color: r.color }} title={r.title}>{r.text}</span>
                          </div>
                        ))}
                        {isNvme && (
                          <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
                            <span>Aviso crítico NVMe</span>
                            <span style={{ color: cwColor }}>{cwText}</span>
                          </div>
                        )}
                        {isATA && ([
                          ['Sect. reasignados', reallocR],
                          ['Eventos reasig.',   reallocEvR],
                          ['Sect. pendientes',  pendingR],
                          ['Sect. incorreg.',   uncorrR],
                          ['Errores CRC',       crcR],
                          ['Vida restante',     hpctR],
                        ] as [string, ReturnType<typeof fmtMV>][]).filter(([, r]) => r.text !== '—').map(([label, r]) => (
                          <div key={label} style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
                            <span>{label}</span>
                            <span style={{ color: r.color }} title={r.title}>{r.text}</span>
                          </div>
                        ))}
                        {isATA && ataAttrs.length > 0 && (
                          <details style={{ gridColumn: '1/-1', borderTop: `1px solid ${MIX.border}`, paddingTop: '6px', marginTop: '2px' }}>
                            <summary style={{ cursor: 'pointer', color: MIX.sec, fontSize: '11px', userSelect: 'none', marginBottom: '6px' }}>
                              Atributos SMART ({ataAttrs.length})
                            </summary>
                            <div style={{ overflowX: 'auto' }}>
                              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '11px', color: MIX.sec }}>
                                <thead>
                                  <tr style={{ borderBottom: `1px solid ${MIX.border}` }}>
                                    {['ID', 'Cur', 'Peo', 'Umbral', 'Raw', 'Nombre'].map(h => (
                                      <th key={h} style={{ padding: '2px 6px', textAlign: 'left', fontWeight: 500, whiteSpace: 'nowrap' }}>{h}</th>
                                    ))}
                                  </tr>
                                </thead>
                                <tbody>
                                  {ataAttrs.map(attr => {
                                    const isFail = attr.threshold > 0 && attr.current <= attr.threshold;
                                    return (
                                      <tr key={attr.id_hex} style={{ borderBottom: `1px solid ${MIX.border}22` }}>
                                        <td style={{ padding: '2px 6px', fontFamily: 'monospace', color: isFail ? MIX.red : MIX.text }}>{attr.id_hex}</td>
                                        <td style={{ padding: '2px 6px', textAlign: 'right', color: isFail ? MIX.red : MIX.text }}>{attr.current}</td>
                                        <td style={{ padding: '2px 6px', textAlign: 'right' }}>{attr.worst}</td>
                                        <td style={{ padding: '2px 6px', textAlign: 'right' }}>{attr.threshold}</td>
                                        <td style={{ padding: '2px 6px', fontFamily: 'monospace' }}>{attr.raw_hex}</td>
                                        <td style={{ padding: '2px 6px', color: isFail ? MIX.red : undefined }}>{attr.name ?? ''}</td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          </details>
                        )}
                        {srcLabel && (
                          <div style={{ gridColumn: '1/-1', display: 'flex', justifyContent: 'space-between', gap: '8px', borderTop: `1px solid ${MIX.border}`, paddingTop: '6px', marginTop: '2px' }}>
                            <span>Fuente</span>
                            <span style={{ color: MIX.text }}>{srcLabel}</span>
                          </div>
                        )}
                        {verdict.reasons.length > 0 && (
                          <div style={{ gridColumn: '1/-1', borderTop: `1px solid ${MIX.border}`, paddingTop: '6px', marginTop: '2px' }}>
                            <div style={{ marginBottom: '4px', color: MIX.text }}>Motivos:</div>
                            <ul style={{ margin: 0, paddingLeft: '16px' }}>
                              {verdict.reasons.map((reason, j) => (
                                <li key={j} style={{ color: vColor }}>{reason}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    </details>
                  );
                })}
              </div>
            </div>
          </section>
        )}

        {/* ── Batería ──────────────────────────────────────────────────────── */}
        {(() => {
          const bats = device.batteries;
          const effT  = device.effType ?? device.deviceTypeHint;

          // Sobremesa / servidor / sin datos → absent no muestra nada
          if (!bats || bats.status === 'absent') {
            if (effT === 'laptop') {
              return (
                <section>
                  <div style={{ ...card, display: 'flex', alignItems: 'center', gap: '10px', fontSize: '13px', color: '#94A3B8' }}>
                    <span style={{ fontSize: '16px' }}>⚠</span>
                    <span>No se ha detectado batería (¿quitada o tipo de equipo incorrecto?)</span>
                  </div>
                </section>
              );
            }
            return null;
          }

          if (bats.status === 'inaccessible' || bats.status === 'not_supported') {
            return (
              <section>
                <div style={card}>
                  <h2 style={{ margin: '0 0 8px', fontSize: '16px', fontWeight: 600 }}>Batería</h2>
                  <p style={{ margin: 0, fontSize: '13px', color: MIX.sec }}>No se ha podido leer la batería.</p>
                </div>
              </section>
            );
          }

          if (bats.status !== 'ok' || !bats.items?.length) return null;

          return (
            <section style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              {bats.items.map((bat, bi) => {
                const verdict    = batteryVerdict(bat);
                const vColor     = VERDICT_COLOR[verdict.level] ?? MIX.sec;
                const vLabel     = VERDICT_LABEL[verdict.level] ?? verdict.level;
                const healthPct  = verdict.healthPct ?? null;
                const barColor   = verdict.level === 'cambiar' ? MIX.red
                  : verdict.level === 'vigilar' ? MIX.amber : MIX.green;

                const designMwh = bat.design_capacity_mwh?.status === 'ok' ? bat.design_capacity_mwh.value ?? null : null;
                const fullMwh   = bat.full_charge_capacity_mwh?.status === 'ok' ? bat.full_charge_capacity_mwh.value ?? null : null;

                type MV = { value?: number; status: string } | null | undefined;
                const cyclesR   = fmtMV(bat.cycle_count as MV, v => grpN(v));
                const voltageR  = fmtMV(bat.voltage_now_mv as MV, v => (v / 1000).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' V');

                const chargingLabel = bat.charging_status
                  ? (CHARGING_STATUS_LABEL[bat.charging_status] ?? bat.charging_status)
                  : null;

                const mfgDate = bat.manufacture_date?.status === 'ok' && bat.manufacture_date.value
                  ? bat.manufacture_date.value : null;

                return (
                  <div key={bi} style={{ ...card, display: 'flex', flexDirection: 'column', gap: '16px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                      <h2 style={{ margin: 0, fontSize: '16px', fontWeight: 600 }}>Batería</h2>
                      <span style={{
                        padding: '2px 10px', borderRadius: '999px', fontSize: '12px', fontWeight: 600,
                        color: vColor, border: `1px solid ${vColor}`,
                      }}>{vLabel}</span>
                    </div>

                    {verdict.reasons.length > 0 && (
                      <ul style={{ margin: 0, paddingLeft: '18px', fontSize: '13px' }}>
                        {verdict.reasons.map((r, i) => <li key={i} style={{ color: vColor }}>{r}</li>)}
                      </ul>
                    )}

                    {/* Barra de salud */}
                    {healthPct != null && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', color: MIX.sec }}>
                          <span>Salud</span>
                          <span style={{ color: barColor, fontWeight: 600 }}>
                            {healthPct.toLocaleString('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}&nbsp;%
                          </span>
                        </div>
                        <div style={{ height: '8px', background: '#1E293B', borderRadius: '999px', overflow: 'hidden' }}>
                          <div style={{ height: '100%', width: `${Math.min(healthPct, 100)}%`, background: barColor, borderRadius: '999px' }} />
                        </div>
                        {designMwh != null && fullMwh != null && (
                          <div style={{ fontSize: '12px', color: MIX.sec, textAlign: 'right' }}>
                            {fmtWh(fullMwh)}&nbsp;/&nbsp;{fmtWh(designMwh)}&nbsp;Wh
                          </div>
                        )}
                      </div>
                    )}

                    {/* Detalles en cuadrícula */}
                    <dl style={{
                      margin: 0, display: 'grid',
                      gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                      gap: '10px 20px', fontSize: '13px',
                    }}>
                      {bat.name && (
                        <div>
                          <dt style={{ color: MIX.sec, fontSize: '12px' }}>Nombre</dt>
                          <dd style={{ margin: '2px 0 0' }}>{bat.name}</dd>
                        </div>
                      )}
                      {bat.manufacturer && (
                        <div>
                          <dt style={{ color: MIX.sec, fontSize: '12px' }}>Fabricante</dt>
                          <dd style={{ margin: '2px 0 0' }}>{bat.manufacturer}</dd>
                        </div>
                      )}
                      {bat.chemistry && (
                        <div>
                          <dt style={{ color: MIX.sec, fontSize: '12px' }}>Química</dt>
                          <dd style={{ margin: '2px 0 0' }}>{bat.chemistry}</dd>
                        </div>
                      )}
                      {chargingLabel && (
                        <div>
                          <dt style={{ color: MIX.sec, fontSize: '12px' }}>Estado de carga</dt>
                          <dd style={{ margin: '2px 0 0' }}>{chargingLabel}</dd>
                        </div>
                      )}
                      {cyclesR.text !== '—' && (
                        <div>
                          <dt style={{ color: MIX.sec, fontSize: '12px' }}>Ciclos</dt>
                          <dd style={{ margin: '2px 0 0', color: cyclesR.color }}>{cyclesR.text}</dd>
                        </div>
                      )}
                      {voltageR.text !== '—' && (
                        <div>
                          <dt style={{ color: MIX.sec, fontSize: '12px' }}>Voltaje</dt>
                          <dd style={{ margin: '2px 0 0', color: voltageR.color }}>{voltageR.text}</dd>
                        </div>
                      )}
                      {mfgDate && (
                        <div>
                          <dt style={{ color: MIX.sec, fontSize: '12px' }}>Fabricación</dt>
                          <dd style={{ margin: '2px 0 0' }}>{mfgDate}</dd>
                        </div>
                      )}
                      {bat.source && (() => {
                        const SOURCE_LABEL: Record<string, string> = {
                          ioctl_battery:  'Windows (lectura directa)',
                          wmi_root_wmi:   'Windows (WMI)',
                        };
                        return (
                          <div>
                            <dt style={{ color: MIX.sec, fontSize: '12px' }}>Fuente</dt>
                            <dd style={{ margin: '2px 0 0' }}>{SOURCE_LABEL[bat.source!] ?? bat.source}</dd>
                          </div>
                        );
                      })()}
                    </dl>
                  </div>
                );
              })}
            </section>
          );
        })()}

        {/* ── Sistema y red ─────────────────────────────────────────────────── */}
        <section>
          <div style={card}>
            <h2 style={{ margin: '0 0 12px', fontSize: '16px', fontWeight: 600 }}>Sistema y red</h2>
            <dl style={{
              margin: 0, display: 'grid',
              gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
              gap: '12px 20px', fontSize: '13px',
            }}>
              {device.osInfo?.name && (
                <div>
                  <dt style={{ color: '#94A3B8', fontSize: '12px' }}>Sistema operativo</dt>
                  <dd style={{ margin: '2px 0 0' }}>
                    {device.osInfo.name}{device.osInfo.build ? ` · ${device.osInfo.build}` : ''}
                  </dd>
                </div>
              )}
              {device.osInfo?.install_date && (
                <div>
                  <dt style={{ color: '#94A3B8', fontSize: '12px' }}>Instalado</dt>
                  <dd style={{ margin: '2px 0 0' }}>{fmtDate(device.osInfo.install_date)}</dd>
                </div>
              )}
              {(device.systemInfo?.manufacturer || device.systemInfo?.bios_version) && (
                <div>
                  <dt style={{ color: '#94A3B8', fontSize: '12px' }}>Fabricante · BIOS</dt>
                  <dd style={{ margin: '2px 0 0' }}>
                    {[device.systemInfo?.manufacturer, device.systemInfo?.bios_version].filter(Boolean).join(' · ')}
                  </dd>
                </div>
              )}
              {device.cpuInfo?.name && (
                <div>
                  <dt style={{ color: '#94A3B8', fontSize: '12px' }}>Procesador</dt>
                  <dd style={{ margin: '2px 0 0' }}>
                    {device.cpuInfo.name}{device.cpuInfo.cores ? ` · ${device.cpuInfo.cores} núcleos` : ''}
                  </dd>
                </div>
              )}
              {device.network?.adapters?.[0] && (() => {
                const a = device.network!.adapters![0];
                return (
                  <>
                    <div>
                      <dt style={{ color: '#94A3B8', fontSize: '12px' }}>Red</dt>
                      <dd style={{ margin: '2px 0 0' }}>
                        {[a.name, a.link_speed_mbps ? `${a.link_speed_mbps} Mbps` : null, a.ipv4?.[0]].filter(Boolean).join(' · ')}
                      </dd>
                    </div>
                    {(a.gateway || a.dns?.length) && (
                      <div>
                        <dt style={{ color: '#94A3B8', fontSize: '12px' }}>Puerta de enlace · DNS</dt>
                        <dd style={{ margin: '2px 0 0' }}>
                          {[a.gateway, a.dns?.[0]].filter(Boolean).join(' · ')}
                        </dd>
                      </div>
                    )}
                  </>
                );
              })()}
              {device.lastBootAt && (
                <div>
                  <dt style={{ color: '#94A3B8', fontSize: '12px' }}>Último arranque de Windows</dt>
                  <dd style={{ margin: '2px 0 0' }}>{fmtDate(device.lastBootAt)}</dd>
                </div>
              )}
              {device.rebootPending != null && (
                <div>
                  <dt style={{ color: '#94A3B8', fontSize: '12px' }}>Reinicio pendiente</dt>
                  <dd style={{ margin: '2px 0 0', color: device.rebootPending ? '#FBBF24' : undefined }}>
                    {device.rebootPending ? 'Sí' : 'No'}
                  </dd>
                </div>
              )}
            </dl>
          </div>
        </section>

        {/* ── Historial + Servicios + Agente (3 columnas) ──────────────────── */}
        <section style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '16px' }}>

          {/* Historial (span 2) */}
          <div style={{ ...card, gridColumn: 'span 2', minWidth: 0 }}>
            <h2 style={{ margin: '0 0 12px', fontSize: '16px', fontWeight: 600 }}>Historial del agente</h2>
            {device.agentEvents.length === 0 ? (
              <p style={{ margin: 0, fontSize: '13px', color: '#94A3B8' }}>Sin eventos registrados.</p>
            ) : (
              <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column' }}>
                {device.agentEvents.map((e, i) => {
                  const isLast = i === device.agentEvents.length - 1;
                  const dot = EVENT_DOT[e.eventType] ?? '#94A3B8';
                  return (
                    <li key={i} style={{
                      display: 'flex', gap: '14px', alignItems: 'flex-start',
                      padding: '10px 0',
                      borderBottom: isLast ? undefined : '1px solid #172036',
                    }}>
                      <span style={{
                        width: '10px', height: '10px', borderRadius: '50%',
                        background: dot, flexShrink: 0, marginTop: '5px',
                      }} />
                      <span style={{ width: '120px', flexShrink: 0, fontSize: '13px', color: '#94A3B8' }}>
                        {fmtEventWhen(e.occurredAt)}
                      </span>
                      <span style={{ fontSize: '14px', flex: 1 }}>
                        {EVENT_LABEL[e.eventType] ?? e.eventType}
                        {e.eventType === 'installed' && e.data != null && (
                          <span style={{ fontSize: '12px', color: '#94A3B8', marginLeft: '6px' }}>
                            {installedEventDetail(e.data)}
                          </span>
                        )}
                      </span>
                    </li>
                  );
                })}
              </ol>
            )}
          </div>

          {/* Columna derecha: Servicios + Agente */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>

            {/* Servicios parados */}
            <div style={{ ...card, display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <h2 style={{ margin: 0, fontSize: '16px', fontWeight: 600 }}>Servicios parados</h2>
              <span style={{ fontSize: '30px', fontWeight: 700 }}>{stoppedServices.length}</span>
              <span style={{ fontSize: '13px', color: '#94A3B8' }}>
                {stoppedServices.length === 0
                  ? 'Todos los servicios monitorizados están activos.'
                  : stoppedServices.slice(0, 3).map(s => s.display_name ?? s.name).join(', ')
                    + (stoppedServices.length > 3 ? ` y ${stoppedServices.length - 3} más…` : '')}
              </span>
              {stoppedServices.length > 0 && (
                <a href="#servicios" style={{ fontSize: '13px', textDecoration: 'none', color: '#A5B4FC' }}>
                  Ver lista
                </a>
              )}
            </div>

            {/* Guaitiq Agent */}
            <div style={{ ...card, display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '13px' }}>
              <h2 style={{ margin: 0, fontSize: '16px', fontWeight: 600 }}>Guaitiq Agent</h2>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: '#94A3B8' }}>Versión</span>
                <span>{device.agentVersion ?? '—'}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: '#94A3B8' }}>Consumo</span>
                <span>
                  {fmtMbEs(device.agentMemBytes)}
                  {device.agentCpuPct != null ? ` · ${fmtPctDec(device.agentCpuPct)} CPU` : ''}
                </span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: '#94A3B8' }}>Alta</span>
                <span>{fmtDate(device.createdAt)}</span>
              </div>
              {device.uptimeSecs != null && (
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#94A3B8' }}>Uptime</span>
                  <span>
                    {Math.floor(device.uptimeSecs / 86400)}d&nbsp;
                    {Math.floor((device.uptimeSecs % 86400) / 3600)}h
                  </span>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* ── Acciones admin ───────────────────────────────────────────── */}
        {isAdmin && (
          <div style={{
            background: '#0F172A', border: '1px solid #1E293B', borderRadius: '12px',
            padding: '20px', display: 'flex', flexDirection: 'column', gap: '12px',
          }}>
            <h2 style={{ margin: 0, fontSize: '16px', fontWeight: 600 }}>Acciones</h2>
            <DeviceActions
              deviceId={device.id}
              currentType={device.deviceType}
              currentServices={device.criticalServices ?? []}
              clientsWithSites={clientsWithSites}
              maintenanceEndsAt={activeMaintRow?.endsAt?.toISOString() ?? null}
              maintenanceId={activeMaintRow?.id ?? null}
            />
          </div>
        )}

      </div>
    </>
  );
}
