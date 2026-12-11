import type { MeasuredValue } from './disk-identity';

// ---------------------------------------------------------------------------
// Umbrales (configurables en un único sitio)
// ---------------------------------------------------------------------------
export const WEAR_CHANGE       = 90;  // % → Cambiar
export const WEAR_WATCH        = 80;  // % → Vigilar
export const TEMP_WATCH        = 70;  // °C → Vigilar
export const SPARE_MARGIN      = 10;  // puntos sobre el umbral para Vigilar
export const HEALTH_PCT_CHANGE = 20;  // % vida restante → Cambiar
export const HEALTH_PCT_WATCH  = 30;  // % vida restante → Vigilar
export const TEMP_ATA_CHANGE   = 60;  // °C disco ATA → Vigilar (HDD/SSD sin rango de spare)

/** Valores de "bus" que envía el agente: sata, sata_raid, usb, usb_sat, usb_prolific, nvme… */
export function isUsbBus(bus: string | null | undefined): boolean {
  return bus === 'usb' || bus?.startsWith('usb_') === true;
}
export function isAtaBus(bus: string | null | undefined): boolean {
  return bus === 'sata' || bus === 'sata_raid' || isUsbBus(bus);
}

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
  predict_failure_attr?:      string | null;
  bus?:                       string | null;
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
  // Campos ATA SMART (SATA/USB)
  reallocated_sectors?:       MeasuredValue | null;
  reallocated_events?:        MeasuredValue | null;
  pending_sectors?:           MeasuredValue | null;
  uncorrectable_sectors?:     MeasuredValue | null;
  crc_errors?:                MeasuredValue | null;
  health_pct?:                MeasuredValue | null;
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
  // Un estado problemático explícito (Unhealthy, Warning…) o predict_failure=true
  // son suficientes aunque no haya SMART. "Healthy" solo NO es suficiente: sin
  // ningún campo medido el disco debe quedar en "Sin datos" (nunca verde sin datos).
  if (reading.predict_failure === true) return true;
  if (reading.health != null && reading.health !== '' && reading.health !== 'Healthy') return true;
  // Al menos un campo medido tiene status 'ok' con valor no nulo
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
    reading.reallocated_sectors,
    reading.reallocated_events,
    reading.pending_sectors,
    reading.uncorrectable_sectors,
    reading.crc_errors,
    reading.health_pct,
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

  const predictFailAttr = reading.predict_failure_attr;
  if (reading.predict_failure === true) {
    const motivo = predictFailAttr
      ? `El disco predice un fallo inminente (${predictFailAttr})`
      : 'El disco predice un fallo inminente';
    cambiar.push(motivo);
  }

  // ── Reglas Cambiar ATA ────────────────────────────────────────────────────
  const uncorrectable = okVal(reading.uncorrectable_sectors);
  if (uncorrectable !== null && uncorrectable > 0) {
    cambiar.push(`Sectores incorregibles: ${uncorrectable}`);
  }

  const healthPct = okVal(reading.health_pct);
  if (healthPct !== null && healthPct <= HEALTH_PCT_CHANGE) {
    cambiar.push(`Vida restante crítica (${healthPct} %)`);
  }

  const pendNow = okVal(reading.pending_sectors);
  const pendPrev = prevReading ? okVal(prevReading.pending_sectors) : null;
  if (pendNow !== null && pendPrev !== null && pendNow > pendPrev) {
    cambiar.push(`Sectores pendientes en aumento (${pendPrev} → ${pendNow})`);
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
  const tempThreshold = isAtaBus(reading.bus) ? TEMP_ATA_CHANGE : TEMP_WATCH;
  if (temp !== null && temp >= tempThreshold) {
    vigilar.push(`Temperatura elevada (${temp} °C)`);
  }

  if (h === 'Warning') {
    vigilar.push('Estado de salud: Warning');
  }

  if (spare !== null && spareThres !== null && spare >= spareThres && spare <= spareThres + SPARE_MARGIN) {
    vigilar.push(`Reservas bajas (${spare} %, umbral + margen: ${spareThres + SPARE_MARGIN} %)`);
  }

  // ── Reglas Vigilar ATA ────────────────────────────────────────────────────
  const reallocated = okVal(reading.reallocated_sectors);
  if (reallocated !== null && reallocated > 0) {
    vigilar.push(`Sectores reasignados: ${reallocated}`);
  }

  if (pendNow !== null && pendNow > 0 && !(pendPrev !== null && pendNow > pendPrev)) {
    // Solo vigilar si no ha subido (si ha subido ya está en Cambiar)
    vigilar.push(`Sectores pendientes: ${pendNow}`);
  }

  if (healthPct !== null && healthPct > HEALTH_PCT_CHANGE && healthPct <= HEALTH_PCT_WATCH) {
    vigilar.push(`Vida restante baja (${healthPct} %)`);
  }

  const crcNow = okVal(reading.crc_errors);
  const crcPrev = prevReading ? okVal(prevReading.crc_errors) : null;
  if (crcNow !== null && crcPrev !== null && crcNow > crcPrev) {
    vigilar.push(`Errores CRC en aumento (${crcPrev} → ${crcNow}) — revisar cable SATA`);
  } else if (crcNow !== null && crcNow > 0 && crcPrev === null) {
    vigilar.push(`Errores CRC: ${crcNow} — revisar cable SATA`);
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
