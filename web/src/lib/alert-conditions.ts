import { securityChecks } from './device-checks';
import { diskVerdict, type DiskReading } from './disk-verdict';
import { batteryVerdict, type BatteryVerdictInput } from './battery-verdict';
import { parseJsonbArray } from './disk-identity';
import type { DeviceStatus } from './device-status';
import { getEolDate, getOsVersionName } from './os-support';

// ---------------------------------------------------------------------------
// Tipos públicos
// ---------------------------------------------------------------------------

export type AlertType =
  | 'no_report'
  | 'volume'
  | 'disk_bad'
  | 'antivirus'
  | 'update'
  | 'os_eol'
  | 'service_stopped'
  | 'cpu_sustained'
  | 'ram_sustained'
  | 'reboot_pending'
  | 'battery_bad';

export interface AlertCondition {
  type:     AlertType;
  subject:  string;        // '' para tipos sin subject; mount para volume; serial para disk; nombre para service
  severity: 'critico' | 'aviso';
  detail:   string;
  since:    string | null; // ISO cuando se conoce
  meta?:    Record<string, unknown>;
}

/** Datos extra del equipo que requieren consultas adicionales a la BD. */
export interface AlertConditionContext {
  volumeFillRates?: Record<string, number>; // mount → días estimados hasta lleno
  cpuSustained?:   boolean;
  ramSustained?:   boolean;
  cpuAvgPct?:      number | null;
  ramAvgPct?:      number | null;
}

/** Datos del equipo que necesita computeAlertConditions. */
export interface AlertDevice {
  id:             string;
  hostname:       string;
  status:         DeviceStatus;
  effType:        string | null;
  lastSeenAt:     Date | null;
  antivirus:      unknown;
  windowsUpdate:  unknown;
  osInfo:         unknown;
  volumes:        unknown;
  physicalDisks:  unknown;
  batteries:      unknown;
  services?:      unknown;
  rebootPending?: boolean | null;
  lastBootAt?:    Date | null;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const CRIT_TYPES    = new Set(['server', 'nas', 'sai']);
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function naturalDaysMadrid(lastSeenAt: Date, now: Date): number {
  const tz  = 'Europe/Madrid';
  const fmt = (d: Date) => new Intl.DateTimeFormat('sv-SE', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(d);
  return Math.round((new Date(fmt(now)).getTime() - new Date(fmt(lastSeenAt)).getTime()) / 86_400_000);
}

function timeAgoText(d: Date, now: Date): string {
  const ms   = now.getTime() - d.getTime();
  const mins = Math.floor(ms / 60_000);
  if (mins < 60) return `hace ${mins} min`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24)  return `hace ${hrs} h`;
  return `hace ${Math.floor(hrs / 24)} días`;
}

// ---------------------------------------------------------------------------
// Función principal (pura: no accede a la BD)
// ---------------------------------------------------------------------------

/**
 * Calcula todas las condiciones de alerta activas para un equipo.
 * El motor de alertas y el panel de "Requieren atención" usan esta misma función
 * como única fuente de verdad de los umbrales.
 */
export function computeAlertConditions(
  device:  AlertDevice,
  now:     Date = new Date(),
  ctx?:    AlertConditionContext,
): AlertCondition[] {
  const conds: AlertCondition[] = [];

  // ── Sin reportar ────────────────────────────────────────────────────────────
  if (device.status === 'no_report') {
    const isCrit = device.effType ? CRIT_TYPES.has(device.effType) : false;
    const detail = device.lastSeenAt
      ? `Último contacto ${timeAgoText(device.lastSeenAt, now)}`
      : 'Sin contacto conocido';
    const noRepMeta: Record<string, unknown> = {};
    if (device.lastSeenAt) {
      noRepMeta.no_report_since = device.lastSeenAt.toISOString();
      noRepMeta.no_report_days  = naturalDaysMadrid(device.lastSeenAt, now);
    }
    conds.push({
      type:     'no_report',
      subject:  '',
      severity: isCrit ? 'critico' : 'aviso',
      detail,
      since:    device.lastSeenAt?.toISOString() ?? null,
      meta:     noRepMeta,
    });
    return conds; // datos potencialmente obsoletos; no comprobar más
  }

  // Suspendidos o apagados normales: sin alarma
  if (device.status === 'suspended') return conds;

  // ── Hardware – disco físico ──────────────────────────────────────────────────
  const disks = parseJsonbArray(device.physicalDisks);
  if (disks.length > 0) {
    let worstLevel:  'cambiar' | 'vigilar' | null = null;
    let worstReason  = '';
    let worstSubject = '';
    let worstModel   = '';
    for (const rawDisk of disks) {
      const disk    = rawDisk as DiskReading & { serial?: string; model?: string };
      const v       = diskVerdict(disk);
      const subject = disk.serial ?? '';
      if (v.level === 'cambiar') {
        worstLevel   = 'cambiar';
        worstReason  = v.reasons[0] ?? '';
        worstSubject = subject;
        worstModel   = disk.model ?? '';
        break;
      }
      if (v.level === 'vigilar' && worstLevel === null) {
        worstLevel   = 'vigilar';
        worstReason  = v.reasons[0] ?? '';
        worstSubject = subject;
        worstModel   = disk.model ?? '';
      }
    }
    if (worstLevel) {
      conds.push({
        type:     'disk_bad',
        subject:  worstSubject,
        severity: worstLevel === 'cambiar' ? 'critico' : 'aviso',
        detail:   worstReason,
        since:    null,
        meta:     { model: worstModel || undefined, disk_level: worstLevel },
      });
    }
  }

  // ── Hardware – batería ───────────────────────────────────────────────────────
  const bats = device.batteries as { status?: string; items?: unknown[] } | null;
  if (bats?.status === 'ok' && Array.isArray(bats.items) && bats.items.length > 0) {
    const v = batteryVerdict(bats.items[0] as BatteryVerdictInput);
    if (v.level === 'cambiar' || v.level === 'vigilar') {
      conds.push({
        type:     'battery_bad',
        subject:  '',
        severity: 'aviso', // ← siempre aviso (no crítico)
        detail:   v.reasons[0] ?? '',
        since:    null,
        meta:     { capacity_pct: v.healthPct },
      });
    }
  }

  // ── Espacio – volúmenes ──────────────────────────────────────────────────────
  const vols = Array.isArray(device.volumes)
    ? (device.volumes as Array<{ mount?: string; free_bytes?: number; total_bytes?: number }>)
    : [];

  const volumesWithCondition = new Set<string>();

  for (const v of vols) {
    if (!v.total_bytes || v.total_bytes <= 0) continue;
    const freePct  = (v.free_bytes ?? 0) / v.total_bytes;
    if (freePct >= 0.15) continue;
    const mount    = v.mount ?? '?';
    const pctStr   = Math.round(freePct * 100);
    let severity: 'critico' | 'aviso' = freePct < 0.05 ? 'critico' : 'aviso';
    let detail = `${pctStr} % libre`;

    // Combinar con tasa de llenado si está disponible
    const daysToFull = ctx?.volumeFillRates?.[mount];
    if (daysToFull != null) {
      if (daysToFull < 7) {
        severity = 'critico';
        detail   = `${pctStr} % libre · se llena en ~${Math.round(daysToFull)} días`;
      } else if (daysToFull < 30) {
        detail = `${pctStr} % libre · se llena en ~${Math.round(daysToFull)} días`;
      }
    }

    const freeGb  = (v.free_bytes ?? 0) / (1024 ** 3);
    const totalGb = v.total_bytes / (1024 ** 3);
    volumesWithCondition.add(mount);
    conds.push({ type: 'volume', subject: mount, severity, detail, since: null,
      meta: { free_pct: pctStr, free_gb: freeGb, total_gb: totalGb, ...(daysToFull != null ? { days_left: daysToFull } : {}) },
    });
  }

  // Volúmenes con tasa de llenado crítica aunque aún no estén por debajo del umbral
  if (ctx?.volumeFillRates) {
    for (const [mount, daysToFull] of Object.entries(ctx.volumeFillRates)) {
      if (volumesWithCondition.has(mount)) continue;
      if (daysToFull < 7) {
        conds.push({ type: 'volume', subject: mount, severity: 'critico',
          detail: `Se llena en ~${Math.round(daysToFull)} días`, since: null,
          meta: { days_left: daysToFull } });
      } else if (daysToFull < 30) {
        conds.push({ type: 'volume', subject: mount, severity: 'aviso',
          detail: `Se llena en ~${Math.round(daysToFull)} días`, since: null,
          meta: { days_left: daysToFull } });
      }
    }
  }

  // ── Seguridad – antivirus, actualizaciones, SO ───────────────────────────────
  const sec = securityChecks({
    antivirus:      device.antivirus,
    windowsUpdate:  device.windowsUpdate,
    osInfo:         device.osInfo,
  }, now);

  for (const check of sec.details) {
    if (check.status !== 'crit' && check.status !== 'warn') continue;
    const severity: 'critico' | 'aviso' = check.status === 'crit' ? 'critico' : 'aviso';

    if (check.failLabel === 'Antivirus desactualizado') {
      const avList = Array.isArray(device.antivirus)
        ? (device.antivirus as Array<{ product?: string; enabled?: boolean; up_to_date?: boolean }>)
        : [];
      const bad = avList.find(av => !(av.enabled && av.up_to_date));
      conds.push({ type: 'antivirus', subject: '', severity, detail: bad?.product ?? '', since: null,
        meta: { product: bad?.product, av_enabled: bad?.enabled ?? true, av_uptodate: bad?.up_to_date ?? true } });

    } else if (check.failLabel === 'Actualizaciones pendientes') {
      const wu   = device.windowsUpdate as { last_installed_at?: string; days_since_last?: number } | null;
      const days = wu?.days_since_last != null
        ? wu.days_since_last
        : (wu?.last_installed_at
            ? Math.round((now.getTime() - new Date(wu.last_installed_at).getTime()) / 86_400_000)
            : null);
      conds.push({ type: 'update', subject: '', severity: 'aviso',
        detail: days != null ? `Hace ${days} días` : '', since: null,
        meta:   { update_days: days ?? undefined } });

    } else if (check.failLabel === 'SO sin soporte') {
      const os      = device.osInfo as { name?: string; build?: string } | null;
      const eolDate = os?.build ? getEolDate(os.build, os.name) : null;
      const version = os?.build ? getOsVersionName(os.build) : null;
      conds.push({ type: 'os_eol', subject: '', severity: 'aviso',
        detail: os?.name ?? '', since: null,
        meta:   {
          os_name: os?.name,
          ...(version  ? { os_version: version }             : {}),
          ...(eolDate  ? { eol_date: eolDate.toISOString() } : {}),
        } });
    }
  }

  // ── Servicio crítico parado ──────────────────────────────────────────────────
  if (device.services) {
    const svc = device.services as { critical?: Array<{ name?: string; state?: string }> } | null;
    for (const s of svc?.critical ?? []) {
      if (s.name && s.state !== 'running') {
        conds.push({
          type:     'service_stopped',
          subject:  s.name,
          severity: 'critico',
          detail:   `Servicio ${s.name} no está corriendo`,
          since:    null,
          meta:     { service_name: s.name },
        });
      }
    }
  }

  // ── Reinicio pendiente >7 días ───────────────────────────────────────────────
  if (device.rebootPending && device.lastBootAt) {
    const elapsed = now.getTime() - device.lastBootAt.getTime();
    if (elapsed >= SEVEN_DAYS_MS) {
      const days = Math.floor(elapsed / 86_400_000);
      conds.push({
        type:     'reboot_pending',
        subject:  '',
        severity: 'aviso',
        detail:   `Sin reiniciar desde hace ${days} días`,
        since:    null,
        meta:     { reboot_days: days },
      });
    }
  }

  // ── CPU sostenida >90 % durante 15 min (requiere ctx) ───────────────────────
  if (ctx?.cpuSustained) {
    conds.push({ type: 'cpu_sustained', subject: '', severity: 'aviso',
      detail: 'CPU >90 % durante más de 15 min', since: null,
      meta:   ctx.cpuAvgPct != null ? { cpu_pct: ctx.cpuAvgPct } : undefined });
  }

  // ── RAM sostenida >90 % durante 15 min (requiere ctx) ───────────────────────
  if (ctx?.ramSustained) {
    conds.push({ type: 'ram_sustained', subject: '', severity: 'aviso',
      detail: 'RAM >90 % durante más de 15 min', since: null,
      meta:   ctx.ramAvgPct != null ? { ram_pct: ctx.ramAvgPct } : undefined });
  }

  return conds;
}
