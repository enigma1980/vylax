/**
 * Lógica compartida de identidad de disco: normalización de serial y modelo,
 * detección de seriales genéricos, y normalización de MeasuredValue.
 */

// ---------------------------------------------------------------------------
// Serial genérico
// Genérico = vacío/nulo o formado SOLO por ceros, guiones, guiones bajos,
// puntos y espacios, o las cadenas literales "To be filled" / "Default string".
// ---------------------------------------------------------------------------
const GENERIC_SERIAL_RE = /^[0\-_. ]*$/;
const GENERIC_LITERALS  = new Set(['to be filled', 'default string']);

export function isGenericSerial(s: string | null | undefined): boolean {
  if (s == null) return true;
  const t = s.trim();
  if (!t) return true;
  if (GENERIC_SERIAL_RE.test(t)) return true;
  if (GENERIC_LITERALS.has(t.toLowerCase())) return true;
  return false;
}

/** Normaliza un serial: trim + mayúsculas. Devuelve null si es genérico. */
export function normalizeSerial(s: string | null | undefined): string | null {
  if (isGenericSerial(s)) return null;
  return s!.trim().toUpperCase();
}

/** Normaliza un modelo: trim + mayúsculas + elimina sufijos de relleno. */
export function normalizeModel(s: string | null | undefined): string | null {
  if (!s) return null;
  const t = s.trim().toUpperCase();
  if (!t) return null;
  return t;
}

// ---------------------------------------------------------------------------
// Normalización de MeasuredValue
// ---------------------------------------------------------------------------

export interface MeasuredValue {
  value?:  number;
  status:  string;
}

type FieldName =
  | 'temperature_c'
  | 'wear_pct'
  | 'power_on_hours'
  | 'power_cycles'
  | 'available_spare'
  | 'available_spare_threshold'
  | 'critical_warning'
  | 'unsafe_shutdowns'
  | 'media_errors'
  | 'data_units_read_gb'
  | 'data_units_written_gb'
  | 'reallocated_sectors'
  | 'reallocated_events'
  | 'pending_sectors'
  | 'uncorrectable_sectors'
  | 'crc_errors'
  | 'health_pct';

const VALID_STATUSES = new Set([
  'ok', 'not_supported', 'inaccessible', 'absent', 'invalid',
]);

/** Rangos plausibles [min, max] por campo (inclusive). */
const PLAUSIBLE_RANGE: Partial<Record<FieldName, [number, number]>> = {
  temperature_c:             [-20, 130],
  wear_pct:                  [0,   100],
  power_on_hours:            [0,   1_000_000],
  power_cycles:              [0,   10_000_000],
  available_spare:           [0,   100],
  available_spare_threshold: [0,   100],
  critical_warning:          [0,   255],
  reallocated_sectors:       [0,   10_000_000],
  reallocated_events:        [0,   10_000_000],
  pending_sectors:           [0,   10_000_000],
  uncorrectable_sectors:     [0,   10_000_000],
  crc_errors:                [0,   10_000_000],
  health_pct:                [0,   100],
};

export function normalizeMeasuredValue(
  field: FieldName,
  raw:   MeasuredValue | null | undefined,
): MeasuredValue | null {
  if (raw == null) return null;

  const status = raw.status;
  if (!VALID_STATUSES.has(status)) {
    return { value: raw.value, status: 'invalid' };
  }

  if (status === 'ok' && raw.value != null) {
    const range = PLAUSIBLE_RANGE[field];
    if (range) {
      const [lo, hi] = range;
      if (!Number.isFinite(raw.value) || raw.value < lo || raw.value > hi) {
        return { value: raw.value, status: 'invalid' };
      }
    } else {
      // campos sin rango definido (unsafe_shutdowns, media_errors, GB): solo debe ser >= 0
      if (!Number.isFinite(raw.value) || raw.value < 0) {
        return { value: raw.value, status: 'invalid' };
      }
    }
  }

  return raw;
}

// ---------------------------------------------------------------------------
// Tolerancia a doble codificación JSONB (string_json)
// Si PostgreSQL devuelve un string en vez de un array (doble codificación
// histórica), lo parsea y devuelve el array. Devuelve [] si no es parseable.
// ---------------------------------------------------------------------------
export function parseJsonbArray(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    } catch {
      // ignorar — no era JSON válido
    }
  }
  return [];
}
