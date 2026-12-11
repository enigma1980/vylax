import { getEolDate, normalizeWindowsName } from './os-support';
import { diskVerdict } from './disk-verdict';
import type { DiskReading } from './disk-verdict';
import { batteryVerdict } from './battery-verdict';
import type { BatteryVerdictInput } from './battery-verdict';

export type CheckStatus = 'ok' | 'warn' | 'crit' | 'no-data';

export interface CheckDetail {
  label:     string;
  failLabel: string; // nombre del problema para mostrar bajo el anillo
  status:    CheckStatus;
}

export interface CheckResult {
  ok:    number;
  total: number;
  color: 'ok' | 'warn' | 'crit';
}

export interface CheckRing {
  result:  CheckResult;
  details: CheckDetail[];
}

// ---------------------------------------------------------------------------
// Helpers internos
// ---------------------------------------------------------------------------

function computeColor(details: CheckDetail[]): 'ok' | 'warn' | 'crit' {
  if (details.some(d => d.status === 'crit')) return 'crit';
  if (details.some(d => d.status === 'warn' || d.status === 'no-data')) return 'warn';
  return 'ok';
}

function buildRing(details: CheckDetail[]): CheckRing {
  const ok = details.filter(d => d.status === 'ok').length;
  return { result: { ok, total: details.length, color: computeColor(details) }, details };
}

// ---------------------------------------------------------------------------
// Anillo de seguridad (3 comprobaciones fijas)
// ---------------------------------------------------------------------------

/** Formato del agente: { product, enabled, up_to_date } */
function checkAntivirus(antivirus: unknown): CheckStatus {
  if (!Array.isArray(antivirus) || antivirus.length === 0) return 'no-data';
  const hasActive = (antivirus as Array<{ enabled?: boolean; up_to_date?: boolean }>)
    .some(av => av?.enabled === true && av?.up_to_date === true);
  return hasActive ? 'ok' : 'crit';
}

/** windowsUpdate: { last_installed_at?: string } — OK si ≤ 45 días */
function checkWindowsUpdate(windowsUpdate: unknown, now: Date): CheckStatus {
  if (!windowsUpdate || typeof windowsUpdate !== 'object') return 'no-data';
  const wu = windowsUpdate as { last_installed_at?: string };
  if (!wu.last_installed_at) return 'no-data';
  const daysSince = (now.getTime() - new Date(wu.last_installed_at).getTime()) / 86_400_000;
  return daysSince <= 45 ? 'ok' : 'warn';
}

/** osInfo: { build?, name?, installation_type? } — comprueba contra la tabla de EOL según edición.
 *  Versión desconocida (sin datos de EOL) → 'no-data'; no marca como "sin soporte". */
function checkOs(osInfo: unknown, now: Date): CheckStatus {
  if (!osInfo || typeof osInfo !== 'object') return 'no-data';
  const os = osInfo as { build?: string; name?: string; installation_type?: string };
  if (!os.build) return 'no-data';
  const name = normalizeWindowsName(os.name, os.build, os.installation_type);
  const eol = getEolDate(os.build, name ?? undefined);
  if (!eol) return 'no-data';
  return now < eol ? 'ok' : 'warn';
}

export function securityChecks(
  state: {
    antivirus?:    unknown;
    windowsUpdate?: unknown;
    osInfo?:       unknown;
  },
  now: Date = new Date(),
): CheckRing {
  return buildRing([
    { label: 'Antivirus activo y al día',    failLabel: 'Antivirus desactualizado',    status: checkAntivirus(state.antivirus) },
    { label: 'Actualizaciones (≤ 45 días)',  failLabel: 'Actualizaciones pendientes',  status: checkWindowsUpdate(state.windowsUpdate, now) },
    { label: 'Sistema operativo con soporte',failLabel: 'SO sin soporte',              status: checkOs(state.osInfo, now) },
  ]);
}

// ---------------------------------------------------------------------------
// Anillo de rendimiento (variable según datos disponibles)
// ---------------------------------------------------------------------------

function checkCpu(cpuAvgPct: unknown): CheckDetail {
  if (typeof cpuAvgPct !== 'number') return { label: 'CPU (media)', failLabel: 'CPU saturada', status: 'no-data' };
  return { label: 'CPU (media)', failLabel: 'CPU saturada', status: cpuAvgPct < 90 ? 'ok' : 'warn' };
}

function checkRam(memoryUsedAvgPct: unknown): CheckDetail {
  if (typeof memoryUsedAvgPct !== 'number') return { label: 'Memoria', failLabel: 'RAM saturada', status: 'no-data' };
  return { label: 'Memoria', failLabel: 'RAM saturada', status: memoryUsedAvgPct < 90 ? 'ok' : 'warn' };
}

/** Volumes: [{ mount, free_bytes, total_bytes }] */
function checkVolumes(volumes: unknown): CheckDetail[] {
  if (!Array.isArray(volumes) || volumes.length === 0) return [];
  return (volumes as Array<{ mount?: string; free_bytes?: number; total_bytes?: number }>)
    .map(v => {
      const freePct = v.total_bytes && v.total_bytes > 0
        ? (v.free_bytes ?? 0) / v.total_bytes
        : null;
      let status: CheckStatus;
      if (freePct === null)   status = 'no-data';
      else if (freePct < 0.05) status = 'crit';
      else if (freePct < 0.15) status = 'warn';
      else                      status = 'ok';
      const failLabel = status === 'crit' ? `Disco ${v.mount ?? '?'} crítico` : `Disco ${v.mount ?? '?'} lleno`;
      return { label: `Disco ${v.mount ?? '?'}`, failLabel, status };
    });
}

/** PhysicalDisks: usa diskVerdict para evaluar el peor disco */
function checkSmart(physicalDisks: unknown): CheckDetail | null {
  if (!Array.isArray(physicalDisks) || physicalDisks.length === 0) return null;
  let worst: CheckStatus = 'ok';
  for (const d of physicalDisks as DiskReading[]) {
    const v = diskVerdict(d);
    if (v.level === 'cambiar')    { worst = 'crit'; break; }
    if (v.level === 'vigilar')    worst = worst === 'crit' ? 'crit' : 'warn';
    if (v.level === 'sin_datos')  worst = worst === 'crit' ? 'crit' : 'warn';
  }
  const failLabel = worst === 'crit' ? 'Fallo SMART' : worst === 'warn' ? 'SMART con avisos' : 'SMART OK';
  return { label: 'Salud de discos (SMART)', failLabel, status: worst };
}

/** Batteries: usa batteryVerdict para evaluar la primera batería disponible */
function checkBattery(batteries: unknown): CheckDetail | null {
  if (!batteries || typeof batteries !== 'object') return null;
  const b = batteries as { status?: string; items?: unknown[] };
  if (!b.status || b.status === 'absent') return null;
  if (b.status === 'inaccessible' || b.status === 'not_supported') {
    return { label: 'Batería', failLabel: 'Batería inaccesible', status: 'no-data' };
  }
  if (b.status !== 'ok' || !Array.isArray(b.items) || b.items.length === 0) {
    return { label: 'Batería', failLabel: 'Batería sin datos', status: 'no-data' };
  }
  const item = b.items[0] as BatteryVerdictInput;
  const v    = batteryVerdict(item);
  if (v.level === 'cambiar')   return { label: 'Batería', failLabel: 'Batería: cambiar',    status: 'crit' };
  if (v.level === 'vigilar')   return { label: 'Batería', failLabel: 'Batería: vigilar',    status: 'warn' };
  if (v.level === 'sin_datos') return { label: 'Batería', failLabel: 'Batería sin datos',   status: 'no-data' };
  return { label: 'Batería', failLabel: 'Batería sana', status: 'ok' };
}

export function performanceChecks(
  state: {
    cpuAvgPct?:        unknown;
    memoryUsedAvgPct?: unknown;
    volumes?:          unknown;
    physicalDisks?:    unknown;
    batteries?:        unknown;
  },
): CheckRing {
  const details: CheckDetail[] = [
    checkCpu(state.cpuAvgPct),
    checkRam(state.memoryUsedAvgPct),
    ...checkVolumes(state.volumes),
  ];
  const smart   = checkSmart(state.physicalDisks);
  if (smart)   details.push(smart);
  const battery = checkBattery(state.batteries);
  if (battery) details.push(battery);
  return buildRing(details);
}
