/**
 * Tests unitarios de disk-verdict.ts
 * Ejecutar: npm run test:verdict
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { diskVerdict, WEAR_CHANGE, WEAR_WATCH, TEMP_WATCH, SPARE_MARGIN, HEALTH_PCT_CHANGE, HEALTH_PCT_WATCH, TEMP_ATA_CHANGE, isAtaBus, isUsbBus } from '../src/lib/disk-verdict.js';
import type { DiskReading } from '../src/lib/disk-verdict.js';

function ok(value: number) { return { value, status: 'ok' as const }; }
function ns()               { return { status: 'not_supported' as const }; }

const BASE: DiskReading = {
  health:         'Healthy',
  predict_failure: false,
  temperature_c:  ok(40),
  wear_pct:       ok(20),
  power_on_hours: ok(1000),
};

describe('diskVerdict — sin datos suficientes', () => {
  test('todos los campos ausentes → sin_datos', () => {
    const r = diskVerdict({});
    assert.equal(r.level, 'sin_datos');
  });

  test('solo health definido → sin_datos', () => {
    const r = diskVerdict({ health: 'Healthy' });
    assert.equal(r.level, 'sin_datos');
  });

  test('todos los campos not_supported → sin_datos', () => {
    const r = diskVerdict({
      health:         'Healthy',
      temperature_c:  ns(),
      wear_pct:       ns(),
      power_on_hours: ns(),
    });
    assert.equal(r.level, 'sin_datos');
  });
});

describe('diskVerdict — Cambiar', () => {
  test('critical_warning != 0 → cambiar', () => {
    const r = diskVerdict({ ...BASE, critical_warning: ok(1) });
    assert.equal(r.level, 'cambiar');
    assert.ok(r.reasons.some(s => s.includes('avisa')));
  });

  test('available_spare < threshold → cambiar', () => {
    const r = diskVerdict({ ...BASE, available_spare: ok(5), available_spare_threshold: ok(10) });
    assert.equal(r.level, 'cambiar');
    assert.ok(r.reasons.some(s => s.includes('Reservas insuficientes')));
  });

  test(`wear_pct >= ${WEAR_CHANGE} → cambiar`, () => {
    const r = diskVerdict({ ...BASE, wear_pct: ok(WEAR_CHANGE) });
    assert.equal(r.level, 'cambiar');
    assert.ok(r.reasons.some(s => s.includes('Desgaste crítico')));
  });

  test('health = Unhealthy → cambiar', () => {
    const r = diskVerdict({ ...BASE, health: 'Unhealthy' });
    assert.equal(r.level, 'cambiar');
    assert.ok(r.reasons.some(s => s.includes('Unhealthy')));
  });

  test('predict_failure = true → cambiar', () => {
    const r = diskVerdict({ ...BASE, predict_failure: true });
    assert.equal(r.level, 'cambiar');
    assert.ok(r.reasons.some(s => s.includes('predice un fallo')));
  });

  test('múltiples reglas Cambiar → nivel cambiar y todos los motivos', () => {
    const r = diskVerdict({ ...BASE, wear_pct: ok(95), predict_failure: true, critical_warning: ok(2) });
    assert.equal(r.level, 'cambiar');
    assert.equal(r.reasons.length, 3);
  });
});

describe('diskVerdict — Vigilar', () => {
  test(`wear_pct >= ${WEAR_WATCH} y < ${WEAR_CHANGE} → vigilar`, () => {
    const r = diskVerdict({ ...BASE, wear_pct: ok(WEAR_WATCH) });
    assert.equal(r.level, 'vigilar');
    assert.ok(r.reasons.some(s => s.includes('Desgaste elevado')));
  });

  test('media_errors > 0 → vigilar', () => {
    const r = diskVerdict({ ...BASE, media_errors: ok(1) });
    assert.equal(r.level, 'vigilar');
    assert.ok(r.reasons.some(s => s.includes('Errores de medios')));
  });

  test('media_errors en aumento respecto lectura anterior → vigilar', () => {
    const prev: DiskReading = { ...BASE, media_errors: ok(0) };
    const r = diskVerdict({ ...BASE, media_errors: ok(1) }, prev);
    assert.equal(r.level, 'vigilar');
    assert.ok(r.reasons.some(s => s.includes('aumento')));
  });

  test(`temperatura >= ${TEMP_WATCH} → vigilar`, () => {
    const r = diskVerdict({ ...BASE, temperature_c: ok(TEMP_WATCH) });
    assert.equal(r.level, 'vigilar');
    assert.ok(r.reasons.some(s => s.includes('Temperatura')));
  });

  test('health = Warning → vigilar', () => {
    const r = diskVerdict({ ...BASE, health: 'Warning' });
    assert.equal(r.level, 'vigilar');
    assert.ok(r.reasons.some(s => s.includes('Warning')));
  });

  test(`available_spare <= threshold + ${SPARE_MARGIN} → vigilar`, () => {
    const threshold = 10;
    const r = diskVerdict({ ...BASE, available_spare: ok(threshold + SPARE_MARGIN), available_spare_threshold: ok(threshold) });
    assert.equal(r.level, 'vigilar');
    assert.ok(r.reasons.some(s => s.includes('Reservas bajas')));
  });
});

describe('diskVerdict — Sano', () => {
  test('disco sano sin ninguna regla → sano', () => {
    const r = diskVerdict(BASE);
    assert.equal(r.level, 'sano');
    assert.deepEqual(r.reasons, []);
  });

  test('media_errors = 0 sin lectura previa → sano', () => {
    const r = diskVerdict({ ...BASE, media_errors: ok(0) });
    assert.equal(r.level, 'sano');
  });

  test('umbral justo por debajo del límite → sano', () => {
    const r = diskVerdict({ ...BASE, wear_pct: ok(WEAR_WATCH - 1) });
    assert.equal(r.level, 'sano');
  });
});

describe('diskVerdict — nivel peor cuando hay reglas mixtas', () => {
  test('regla Cambiar + regla Vigilar → cambiar con todos los motivos', () => {
    const r = diskVerdict({
      ...BASE,
      predict_failure: true,          // Cambiar
      temperature_c: ok(TEMP_WATCH),  // Vigilar
      wear_pct: ok(WEAR_WATCH),       // Vigilar
    });
    assert.equal(r.level, 'cambiar');
    assert.ok(r.reasons.length >= 3);
  });
});

// ---------------------------------------------------------------------------
// Tests ATA SMART (SATA/USB)
// ---------------------------------------------------------------------------

const BASE_ATA: DiskReading = {
  health:            'Healthy',
  predict_failure:   false,
  bus:               'sata',
  temperature_c:     ok(35),
  reallocated_sectors: ok(0),
  pending_sectors:   ok(0),
  uncorrectable_sectors: ok(0),
  crc_errors:        ok(0),
};

describe('diskVerdict ATA — Cambiar', () => {
  test('uncorrectable_sectors > 0 → cambiar', () => {
    const r = diskVerdict({ ...BASE_ATA, uncorrectable_sectors: ok(1) });
    assert.equal(r.level, 'cambiar');
    assert.ok(r.reasons.some(s => s.includes('incorregibles')));
  });

  test(`health_pct <= ${HEALTH_PCT_CHANGE} → cambiar`, () => {
    const r = diskVerdict({ ...BASE_ATA, health_pct: ok(HEALTH_PCT_CHANGE) });
    assert.equal(r.level, 'cambiar');
    assert.ok(r.reasons.some(s => s.includes('Vida restante crítica')));
  });

  test('pending_sectors en aumento → cambiar', () => {
    const prev: DiskReading = { ...BASE_ATA, pending_sectors: ok(2) };
    const r = diskVerdict({ ...BASE_ATA, pending_sectors: ok(5) }, prev);
    assert.equal(r.level, 'cambiar');
    assert.ok(r.reasons.some(s => s.includes('pendientes en aumento')));
  });

  test('predict_failure con atributo nombrado → motivo incluye nombre', () => {
    const r = diskVerdict({ ...BASE_ATA, predict_failure: true, predict_failure_attr: 'Atributo C5h (Current Pending Sector Count)' });
    assert.equal(r.level, 'cambiar');
    assert.ok(r.reasons.some(s => s.includes('C5h')));
  });
});

describe('diskVerdict ATA — Vigilar', () => {
  test('reallocated_sectors > 0 → vigilar', () => {
    const r = diskVerdict({ ...BASE_ATA, reallocated_sectors: ok(3) });
    assert.equal(r.level, 'vigilar');
    assert.ok(r.reasons.some(s => s.includes('reasignados')));
  });

  test(`health_pct <= ${HEALTH_PCT_WATCH} y > ${HEALTH_PCT_CHANGE} → vigilar`, () => {
    const r = diskVerdict({ ...BASE_ATA, health_pct: ok(HEALTH_PCT_WATCH) });
    assert.equal(r.level, 'vigilar');
    assert.ok(r.reasons.some(s => s.includes('Vida restante baja')));
  });

  test(`health_pct justo por encima de cambiar (${HEALTH_PCT_CHANGE + 1}) → vigilar si <= watch`, () => {
    const r = diskVerdict({ ...BASE_ATA, health_pct: ok(HEALTH_PCT_CHANGE + 1) });
    assert.equal(r.level, 'vigilar');
  });

  test('errores CRC en aumento → vigilar con motivo cable SATA', () => {
    const prev: DiskReading = { ...BASE_ATA, crc_errors: ok(0) };
    const r = diskVerdict({ ...BASE_ATA, crc_errors: ok(5) }, prev);
    assert.equal(r.level, 'vigilar');
    assert.ok(r.reasons.some(s => s.includes('cable SATA')));
  });

  test(`temperatura SATA >= ${TEMP_ATA_CHANGE} → vigilar`, () => {
    const r = diskVerdict({ ...BASE_ATA, temperature_c: ok(TEMP_ATA_CHANGE) });
    assert.equal(r.level, 'vigilar');
    assert.ok(r.reasons.some(s => s.includes('Temperatura')));
  });
});

describe('bus ATA/USB', () => {
  test('sata_raid y usb_prolific usan el umbral de temperatura ATA', () => {
    for (const bus of ['sata_raid', 'usb_prolific', 'usb_sat']) {
      const r = diskVerdict({ ...BASE_ATA, bus, temperature_c: ok(TEMP_ATA_CHANGE) });
      assert.equal(r.level, 'vigilar', bus);
    }
  });

  test('isUsbBus / isAtaBus', () => {
    assert.ok(isUsbBus('usb') && isUsbBus('usb_sat') && isUsbBus('usb_prolific'));
    assert.ok(!isUsbBus('sata') && !isUsbBus('sata_raid') && !isUsbBus(undefined));
    assert.ok(isAtaBus('sata_raid') && isAtaBus('usb_prolific'));
    assert.ok(!isAtaBus('nvme') && !isAtaBus(null));
  });
});

describe('diskVerdict ATA — Sano', () => {
  test('disco SATA sano → sano', () => {
    const r = diskVerdict({ ...BASE_ATA, health_pct: ok(95) });
    assert.equal(r.level, 'sano');
  });

  test('health_pct > HEALTH_PCT_WATCH → sano', () => {
    const r = diskVerdict({ ...BASE_ATA, health_pct: ok(HEALTH_PCT_WATCH + 1) });
    assert.equal(r.level, 'sano');
  });
});
