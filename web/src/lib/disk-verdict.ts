import type { MeasuredValue } from './disk-identity';

// ---------------------------------------------------------------------------
// Umbrales (configurables en un único sitio)
// ---------------------------------------------------------------------------
export const WEAR_CHANGE  = 90;  // % → Cambiar
export const WEAR_WATCH   = 80;  // % → Vigilar
export const TEMP_WATCH   = 70;  // °C → Vigilar
export const SPARE_MARGIN = 10;  // puntos sobre el umbral para Vigilar

// Bits del campo critical_warning (NVMe) ordenados de menor a mayor
export const CW_BIT_TEXT: [number, string][] = [
  [0, 'reservas por debajo del mínimo'],
  [1, 'temperatura fuera de rango'],
  [2, 'fiabilidad degradada'],
  [3, 'disco en solo lectura'],
  [4, 'fallo de la copia de seguridad de la memoria volátil'],
];

// ---------------------------------------------------------------------------
// Tipos
// ---------------------------------------------------------------------------

export interface DiskReading {
  health?:                    string;
  predict_failure?:           boolean;
  temperature_c?:             MeasuredValue | null;
  wear_pct?:                  MeasuredValue | null;
  power_on_hours?:            MeasuredValue | null;
  power_cycles?:              MeasuredValue | null;
  available_spare?:           MeasuredValue | null;
  available_spare_threshold?: MeasuredValue | null;
  critical_warning?:          MeasuredValue | null;
  unsafe_shutdowns?:          MeasuredValue | null;
  media_errors?:              MeasuredValue | null;
  data_units_read_gb?:        MeasuredValue | null;
  data_units_written_gb?:     MeasuredValue | null;
}

export type VerdictLevel = 'cambiar' | 'vigilar' | 'sano' | 'sin_datos';

export interface DiskVerdict {
  level:   VerdictLevel;
  reasons: string[];
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function okVal(mv: MeasuredValue | null | undefined): number | null {
  return (mv?.status === 'ok' && mv.value != null) ? mv.value : null;
}

function hasSufficientData(reading: DiskReading): boolean {
  // Al menos un campo (excepto health) tiene status 'ok' con valor no nulo
  return [
    reading.temperature_c,
    reading.wear_pct,
    reading.power_on_hours,
    reading.power_cycles,
    reading.available_spare,
    reading.available_spare_threshold,
    reading.critical_warning,
    reading.unsafe_shutdowns,
    reading.media_errors,
    reading.data_units_read_gb,
    reading.data_units_written_gb,
  ].some(mv => mv?.status === 'ok' && mv.value != null);
}

// ---------------------------------------------------------------------------
// Función principal
// ---------------------------------------------------------------------------

/**
 * Calcula el veredicto de un disco a partir de su lectura más reciente y,
 * opcionalmente, la lectura anterior (para detectar errores en aumento).
 * Función pura: no accede a la BD.
 */
export function diskVerdict(
  reading:     DiskReading,
  prevReading?: DiskReading | null,
): DiskVerdict {
  if (!hasSufficientData(reading)) {
    return { level: 'sin_datos', reasons: ['Sin datos suficientes para evaluar el disco'] };
  }

  const cambiar: string[] = [];
  const vigilar: string[] = [];

  // ── Reglas Cambiar ────────────────────────────────────────────────────────
  const critWarn = okVal(reading.critical_warning);
  if (critWarn !== null && critWarn !== 0) {
    const bits = CW_BIT_TEXT.filter(([b]) => (critWarn >> b) & 1).map(([, t]) => t);
    cambiar.push(`El disco avisa: ${bits.length > 0 ? bits.join('; ') : String(critWarn)}`);
  }

  const spare      = okVal(reading.available_spare);
  const spareThres = okVal(reading.available_spare_threshold);
  if (spare !== null && spareThres !== null && spare < spareThres) {
    cambiar.push(`Reservas insuficientes (${spare} % < umbral ${spareThres} %)`);
  }

  const wear = okVal(reading.wear_pct);
  if (wear !== null && wear >= WEAR_CHANGE) {
    cambiar.push(`Desgaste crítico (${wear} %)`);
  }

  const h = reading.health;
  if (h != null && h !== '' && h !== 'Healthy' && h !== 'Warning') {
    cambiar.push(`Estado de salud: ${h}`);
  }

  if (reading.predict_failure === true) {
    cambiar.push('El disco predice un fallo inminente');
  }

  // ── Reglas Vigilar ────────────────────────────────────────────────────────
  if (wear !== null && wear >= WEAR_WATCH && wear < WEAR_CHANGE) {
    vigilar.push(`Desgaste elevado (${wear} %)`);
  }

  const mediaErrors = okVal(reading.media_errors);
  if (mediaErrors !== null) {
    const prevErr = prevReading ? okVal(prevReading.media_errors) : null;
    if (prevErr !== null && mediaErrors > prevErr) {
      vigilar.push(`Errores de medios en aumento (${prevErr} → ${mediaErrors})`);
    } else if (mediaErrors > 0) {
      vigilar.push(`Errores de medios: ${mediaErrors}`);
    }
  }

  const temp = okVal(reading.temperature_c);
  if (temp !== null && temp >= TEMP_WATCH) {
    vigilar.push(`Temperatura elevada (${temp} °C)`);
  }

  if (h === 'Warning') {
    vigilar.push('Estado de salud: Warning');
  }

  if (spare !== null && spareThres !== null && spare >= spareThres && spare <= spareThres + SPARE_MARGIN) {
    vigilar.push(`Reservas bajas (${spare} %, umbral + margen: ${spareThres + SPARE_MARGIN} %)`);
  }

  // ── Nivel = el peor; motivos = todos ─────────────────────────────────────
  if (cambiar.length > 0) {
    return { level: 'cambiar', reasons: [...cambiar, ...vigilar] };
  }
  if (vigilar.length > 0) {
    return { level: 'vigilar', reasons: vigilar };
  }
  return { level: 'sano', reasons: [] };
}
