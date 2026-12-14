import { securityChecks } from './device-checks';
import { diskVerdict, type DiskReading } from './disk-verdict';
import { batteryVerdict, type BatteryVerdictInput } from './battery-verdict';
import { parseJsonbArray } from './disk-identity';
import type { DeviceStatus } from './device-status';

export type AttentionSeverity = 'critico' | 'aviso';
export type AttentionCategory = 'hardware' | 'espacio' | 'seguridad' | 'sin_reportar';

export interface AttentionItem {
  deviceId:   string;
  hostname:   string;
  clientName: string | null;
  severity:   AttentionSeverity;
  category:   AttentionCategory;
  what:       string;
  detail:     string;
  since:      string | null; // ISO cuando se conoce; null si no
}

export interface AttentionDevice {
  id:            string;
  hostname:      string;
  clientName:    string | null;
  status:        DeviceStatus;
  effType:       string | null;
  lastSeenAt:    Date | null;
  antivirus:     unknown;
  windowsUpdate: unknown;
  osInfo:        unknown;
  volumes:       unknown;
  physicalDisks: unknown;
  batteries:     unknown;
}

const CRIT_TYPES = new Set(['server', 'nas', 'sai']);

const TYPE_LABEL: Record<string, string> = {
  server: 'servidor', pc: 'sobremesa', laptop: 'portátil', nas: 'NAS', sai: 'SAI',
};

function timeAgoText(d: Date, now: Date): string {
  const ms   = now.getTime() - d.getTime();
  const mins = Math.floor(ms / 60_000);
  if (mins < 60) return `hace ${mins} min`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24)  return `hace ${hrs} h`;
  return `hace ${Math.floor(hrs / 24)} días`;
}

export function computeAttentionItems(
  devices: AttentionDevice[],
  now: Date = new Date(),
): AttentionItem[] {
  const items: AttentionItem[] = [];

  for (const d of devices) {
    // ── Sin reportar ────────────────────────────────────────────────────────
    if (d.status === 'no_report') {
      const isCrit = d.effType ? CRIT_TYPES.has(d.effType) : false;
      const tLabel = d.effType ? (TYPE_LABEL[d.effType] ?? d.effType) : '';
      const detail = d.lastSeenAt
        ? `Último contacto ${timeAgoText(d.lastSeenAt, now)}`
        : 'Sin contacto conocido';
      items.push({
        deviceId:   d.id,
        hostname:   d.hostname,
        clientName: d.clientName,
        severity:   isCrit ? 'critico' : 'aviso',
        category:   'sin_reportar',
        what:       tLabel ? `Sin reportar · ${tLabel}` : 'Sin reportar',
        detail,
        since:      d.lastSeenAt?.toISOString() ?? null,
      });
      continue; // datos potencialmente obsoletos; no comprobar más
    }

    // Suspendidos o apagados normales: sin alarma
    if (d.status === 'suspended') continue;

    // A partir de aquí: online o disconnected (datos recientes)

    // ── Hardware – disco ────────────────────────────────────────────────────
    const disks = parseJsonbArray(d.physicalDisks);
    if (disks.length > 0) {
      let worstLevel: 'cambiar' | 'vigilar' | null = null;
      let worstReason = '';
      for (const disk of disks as DiskReading[]) {
        const v = diskVerdict(disk);
        if (v.level === 'cambiar') {
          worstLevel  = 'cambiar';
          worstReason = v.reasons[0] ?? '';
          break;
        }
        if (v.level === 'vigilar') {
          worstLevel  = 'vigilar';
          worstReason = v.reasons[0] ?? '';
        }
      }
      if (worstLevel) {
        items.push({
          deviceId:   d.id,
          hostname:   d.hostname,
          clientName: d.clientName,
          severity:   worstLevel === 'cambiar' ? 'critico' : 'aviso',
          category:   'hardware',
          what:       `Disco: ${worstLevel}`,
          detail:     worstReason,
          since:      null,
        });
      }
    }

    // ── Hardware – batería ──────────────────────────────────────────────────
    const bats = d.batteries as { status?: string; items?: unknown[] } | null;
    if (bats?.status === 'ok' && Array.isArray(bats.items) && bats.items.length > 0) {
      const v = batteryVerdict(bats.items[0] as BatteryVerdictInput);
      if (v.level === 'cambiar' || v.level === 'vigilar') {
        items.push({
          deviceId:   d.id,
          hostname:   d.hostname,
          clientName: d.clientName,
          severity:   v.level === 'cambiar' ? 'critico' : 'aviso',
          category:   'hardware',
          what:       `Batería: ${v.level}`,
          detail:     v.reasons[0] ?? '',
          since:      null,
        });
      }
    }

    // ── Espacio ─────────────────────────────────────────────────────────────
    const vols = Array.isArray(d.volumes)
      ? (d.volumes as Array<{ mount?: string; free_bytes?: number; total_bytes?: number }>)
      : [];
    for (const v of vols) {
      if (!v.total_bytes || v.total_bytes <= 0) continue;
      const freePct = (v.free_bytes ?? 0) / v.total_bytes;
      if (freePct >= 0.15) continue;
      const freePctStr = Math.round(freePct * 100);
      const isCrit    = freePct < 0.05;
      items.push({
        deviceId:   d.id,
        hostname:   d.hostname,
        clientName: d.clientName,
        severity:   isCrit ? 'critico' : 'aviso',
        category:   'espacio',
        what:       isCrit
          ? `Disco ${v.mount ?? '?'}: crítico`
          : `Disco ${v.mount ?? '?'}: casi lleno`,
        detail:     `${freePctStr} % libre`,
        since:      null,
      });
    }

    // ── Seguridad ────────────────────────────────────────────────────────────
    const sec = securityChecks({
      antivirus:     d.antivirus,
      windowsUpdate: d.windowsUpdate,
      osInfo:        d.osInfo,
    }, now);

    for (const check of sec.details) {
      if (check.status !== 'crit' && check.status !== 'warn') continue;
      const severity: AttentionSeverity = check.status === 'crit' ? 'critico' : 'aviso';

      if (check.failLabel === 'Antivirus desactualizado') {
        const avList = Array.isArray(d.antivirus)
          ? (d.antivirus as Array<{ product?: string; enabled?: boolean; up_to_date?: boolean }>)
          : [];
        const bad = avList.find(av => !(av.enabled && av.up_to_date));
        items.push({
          deviceId: d.id, hostname: d.hostname, clientName: d.clientName,
          severity, category: 'seguridad',
          what:   check.failLabel,
          detail: bad?.product ?? '',
          since:  null,
        });

      } else if (check.failLabel === 'Actualizaciones pendientes') {
        const wu = d.windowsUpdate as { last_installed_at?: string; days_since_last?: number } | null;
        const days = wu?.days_since_last != null
          ? wu.days_since_last
          : (wu?.last_installed_at
              ? Math.round((now.getTime() - new Date(wu.last_installed_at).getTime()) / 86_400_000)
              : null);
        items.push({
          deviceId: d.id, hostname: d.hostname, clientName: d.clientName,
          severity: 'aviso', category: 'seguridad',
          what:   check.failLabel,
          detail: days != null ? `Hace ${days} días` : '',
          since:  null,
        });

      } else if (check.failLabel === 'SO sin soporte') {
        const os = d.osInfo as { name?: string } | null;
        items.push({
          deviceId: d.id, hostname: d.hostname, clientName: d.clientName,
          severity: 'aviso', category: 'seguridad',
          what:   check.failLabel,
          detail: os?.name ?? '',
          since:  null,
        });
      }
    }
  }

  // Crítico primero; dentro, los que tienen 'since' antes (más antiguos = más urgentes)
  items.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'critico' ? -1 : 1;
    if (a.since && b.since) return new Date(a.since).getTime() - new Date(b.since).getTime();
    if (a.since) return -1;
    if (b.since) return 1;
    return 0;
  });

  return items;
}
