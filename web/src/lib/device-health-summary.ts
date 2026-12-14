import { diskVerdict, type DiskReading, type VerdictLevel } from './disk-verdict';
import { batteryVerdict, type BatteryVerdictInput } from './battery-verdict';

export interface HardwareSummary {
  level:     VerdictLevel;
  reasons:   string[];
  healthPct?: number; // Para batería sana: porcentaje de salud (0–100)
}

export interface HardwareHealth {
  disk:    HardwareSummary | null;
  battery: HardwareSummary | null;
}

const LEVEL_ORDER: Record<VerdictLevel, number> = {
  cambiar: 0, vigilar: 1, sano: 2, sin_datos: 3,
};

/**
 * Peor veredicto de hardware (disco + batería) de un equipo.
 * null = todos los veredictos son sin_datos o no hay componentes.
 */
export function worstHardwareLevel(h: HardwareHealth): VerdictLevel | null {
  const levels: VerdictLevel[] = [];
  if (h.disk)    levels.push(h.disk.level);
  if (h.battery) levels.push(h.battery.level);
  if (levels.length === 0) return null;
  return levels.reduce<VerdictLevel>(
    (best, cur) => (LEVEL_ORDER[cur] < LEVEL_ORDER[best] ? cur : best),
    'sin_datos',
  );
}

/**
 * Calcula el peor veredicto de disco (entre todos los discos físicos) y el
 * peor veredicto de batería (entre todas las baterías). Función pura.
 * - disk null → no hay discos o todos son sin_datos
 * - battery null → no hay baterías, están ausentes, no soportadas, o sin_datos
 */
export function deviceHardwareHealth(
  physicalDisks: Array<unknown> | null | undefined,
  batteries:     { status?: string; items?: Array<unknown> } | null | undefined,
): HardwareHealth {
  let disk: HardwareSummary | null = null;

  if (physicalDisks?.length) {
    let best: VerdictLevel = 'sin_datos';
    let bestReasons: string[] = [];
    for (const d of physicalDisks) {
      const v = diskVerdict(d as DiskReading);
      if (LEVEL_ORDER[v.level] < LEVEL_ORDER[best]) {
        best        = v.level;
        bestReasons = v.reasons;
      }
    }
    if (best !== 'sin_datos') disk = { level: best, reasons: bestReasons };
  }

  let battery: HardwareSummary | null = null;

  if (
    batteries?.status &&
    batteries.status !== 'absent' &&
    batteries.status !== 'not_supported' &&
    Array.isArray(batteries.items) &&
    batteries.items.length > 0
  ) {
    let best: VerdictLevel = 'sin_datos';
    let bestReasons: string[] = [];
    let bestHealthPct: number | undefined;
    for (const b of batteries.items) {
      const v     = batteryVerdict(b as BatteryVerdictInput);
      const level = v.level as VerdictLevel;
      if (LEVEL_ORDER[level] < LEVEL_ORDER[best]) {
        best          = level;
        bestReasons   = v.reasons;
        bestHealthPct = v.healthPct;
      }
    }
    if (best !== 'sin_datos') battery = { level: best, reasons: bestReasons, healthPct: bestHealthPct };
  }

  return { disk, battery };
}
