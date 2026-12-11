import type { MeasuredValue } from './disk-identity';

export type { MeasuredValue };

type BatteryNumericField =
  | 'design_capacity_mwh'
  | 'full_charge_capacity_mwh'
  | 'cycle_count'
  | 'voltage_now_mv';

const VALID_STATUSES = new Set(['ok', 'not_supported', 'inaccessible', 'absent', 'invalid']);

/** Rangos plausibles [min, max] por campo (inclusive). */
const PLAUSIBLE_RANGE: Record<BatteryNumericField, [number, number]> = {
  design_capacity_mwh:      [1_000, 500_000],
  full_charge_capacity_mwh: [1,     600_000],  // validación cruzada posterior
  cycle_count:              [0,     5_000],
  voltage_now_mv:           [5_000, 25_000],
};

/**
 * Normaliza un MeasuredValue de batería.
 * Para full_charge_capacity_mwh pasa designMwh para validar que no supere el 120% del diseño.
 * Fuera de rango → {value, status:'invalid'}; nunca convierte ausencia a cero.
 */
export function normalizeBatteryMeasuredValue(
  field:      BatteryNumericField,
  raw:        MeasuredValue | null | undefined,
  designMwh?: number | null,
): MeasuredValue | null {
  if (raw == null) return null;

  const status = raw.status;
  if (!VALID_STATUSES.has(status)) return { value: raw.value, status: 'invalid' };

  if (status === 'ok' && raw.value != null) {
    const [lo, hi] = PLAUSIBLE_RANGE[field];
    if (!Number.isFinite(raw.value) || raw.value < lo || raw.value > hi) {
      return { value: raw.value, status: 'invalid' };
    }
    if (field === 'full_charge_capacity_mwh' && designMwh != null && designMwh > 0) {
      if (raw.value > designMwh * 1.2) {
        return { value: raw.value, status: 'invalid' };
      }
    }
  }

  return raw;
}

export interface BatteryItem {
  name:                      string;
  manufacturer?:             string;
  chemistry?:                string;
  serial?:                   string;
  unique_id?:                string;
  identity_source?:          string;
  manufacture_date?:         { value?: string; status: string } | null;
  design_capacity_mwh?:      MeasuredValue | null;
  full_charge_capacity_mwh?: MeasuredValue | null;
  cycle_count?:              MeasuredValue | null;
  voltage_now_mv?:           MeasuredValue | null;
  charging_status?:          string;
  source?:                   string;
  [key: string]: unknown;
}

export interface BatteriesBlock {
  status: string;
  items?: BatteryItem[];
}

export function normalizeBatteryItem(item: BatteryItem): BatteryItem {
  const design        = normalizeBatteryMeasuredValue('design_capacity_mwh', item.design_capacity_mwh);
  const designOkVal   = design?.status === 'ok' && design.value != null ? design.value : null;
  const fullCharge    = normalizeBatteryMeasuredValue('full_charge_capacity_mwh', item.full_charge_capacity_mwh, designOkVal);
  const cycleCount    = normalizeBatteryMeasuredValue('cycle_count',    item.cycle_count);
  const voltageNowMv  = normalizeBatteryMeasuredValue('voltage_now_mv', item.voltage_now_mv);

  return {
    ...item,
    design_capacity_mwh:      design     ?? undefined,
    full_charge_capacity_mwh: fullCharge ?? undefined,
    cycle_count:              cycleCount  ?? undefined,
    voltage_now_mv:           voltageNowMv ?? undefined,
  };
}

export function normalizeBatteriesBlock(block: BatteriesBlock): BatteriesBlock {
  return {
    status: block.status,
    items:  block.items?.map(normalizeBatteryItem),
  };
}
