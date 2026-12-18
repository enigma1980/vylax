import { computeAlertConditions, type AlertDevice } from './alert-conditions';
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
  since:      string | null;
}

export interface AttentionDevice extends AlertDevice {
  clientName: string | null;
  // Alias para mantener compatibilidad con los callers existentes
  status:     DeviceStatus;
  effType:    string | null;
  lastSeenAt: Date | null;
}

const TYPE_LABEL: Record<string, string> = {
  server: 'servidor', pc: 'sobremesa', laptop: 'portátil', nas: 'NAS', sai: 'SAI',
};

function conditionCategory(type: string): AttentionCategory {
  if (type === 'sin_reportar' || type === 'no_report') return 'sin_reportar';
  if (type === 'disk_bad' || type === 'battery_bad')   return 'hardware';
  if (type === 'volume')                                return 'espacio';
  return 'seguridad';
}

function conditionWhat(
  type: string,
  subject: string,
  severity: AttentionSeverity,
  effType:  string | null,
): string {
  const tLabel = effType ? (TYPE_LABEL[effType] ?? effType) : '';
  switch (type) {
    case 'no_report':
      return tLabel ? `Sin reportar · ${tLabel}` : 'Sin reportar';
    case 'volume':
      return severity === 'critico'
        ? `Disco ${subject}: crítico`
        : `Disco ${subject}: casi lleno`;
    case 'disk_bad':
      return severity === 'critico' ? 'Disco: cambiar' : 'Disco: vigilar';
    case 'battery_bad':
      return severity === 'critico' ? 'Batería: cambiar' : 'Batería: vigilar';
    case 'antivirus':
      return 'Antivirus desactualizado';
    case 'update':
      return 'Actualizaciones pendientes';
    case 'os_eol':
      return 'SO sin soporte';
    case 'service_stopped':
      return `Servicio parado: ${subject}`;
    case 'reboot_pending':
      return 'Reinicio pendiente';
    case 'cpu_sustained':
      return 'CPU saturada';
    case 'ram_sustained':
      return 'RAM saturada';
    default:
      return type;
  }
}

export function computeAttentionItems(
  devices: AttentionDevice[],
  now:     Date = new Date(),
): AttentionItem[] {
  const items: AttentionItem[] = [];

  for (const d of devices) {
    const conds = computeAlertConditions(d, now);
    for (const c of conds) {
      items.push({
        deviceId:   d.id,
        hostname:   d.hostname,
        clientName: d.clientName,
        severity:   c.severity,
        category:   conditionCategory(c.type),
        what:       conditionWhat(c.type, c.subject, c.severity, d.effType),
        detail:     c.detail,
        since:      c.since,
      });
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
