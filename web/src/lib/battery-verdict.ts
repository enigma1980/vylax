import type { MeasuredValue } from './disk-identity';

// ---------------------------------------------------------------------------
// Umbrales (configurables en un único sitio)
// ---------------------------------------------------------------------------
export const BATTERY_HEALTH_CHANGE = 0.50; // salud < 50 % → Cambiar
export const BATTERY_HEALTH_WATCH  = 0.70; // salud < 70 % → Vigilar

// ---------------------------------------------------------------------------
// Tipos
// ---------------------------------------------------------------------------

export type BatteryVerdictLevel = 'cambiar' | 'vigilar' | 'sano' | 'sin_datos';

export interface BatteryVerdictInput {
  design_capacity_mwh?:      MeasuredValue | null;
  full_charge_capacity_mwh?: MeasuredValue | null;
}

export interface BatteryVerdict {
  level:      BatteryVerdictLevel;
  reasons:    string[];
  healthPct?: number; // 0–100 con 1 decimal; presente cuando hay datos suficientes
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function okNum(mv: MeasuredValue | null | undefined): number | null {
  return mv?.status === 'ok' && mv.value != null ? mv.value : null;
}

function fmtPct(v: number): string {
  return v.toLocaleString('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' %';
}

// ---------------------------------------------------------------------------
// Función principal (pura: no accede a la BD)
// ---------------------------------------------------------------------------

export function batteryVerdict(reading: BatteryVerdictInput): BatteryVerdict {
  const design     = okNum(reading.design_capacity_mwh);
  const fullCharge = okNum(reading.full_charge_capacity_mwh);

  if (design == null || design <= 0 || fullCharge == null) {
    return { level: 'sin_datos', reasons: ['Sin datos suficientes para evaluar la batería'] };
  }

  const health    = fullCharge / design;
  const healthPct = Math.round(health * 1000) / 10;

  if (health < BATTERY_HEALTH_CHANGE) {
    return {
      level:     'cambiar',
      reasons:   [`Capacidad muy reducida (${fmtPct(healthPct)} del diseño)`],
      healthPct,
    };
  }

  if (health < BATTERY_HEALTH_WATCH) {
    return {
      level:     'vigilar',
      reasons:   [`Capacidad degradada (${fmtPct(healthPct)} del diseño)`],
      healthPct,
    };
  }

  return { level: 'sano', reasons: [], healthPct };
}
