import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { batteryVerdict, BATTERY_HEALTH_CHANGE, BATTERY_HEALTH_WATCH } from '../src/lib/battery-verdict.js';

describe('batteryVerdict', () => {
  it('sin_datos cuando no hay design ni full_charge con status ok', () => {
    const r = batteryVerdict({ design_capacity_mwh: { status: 'not_supported' }, full_charge_capacity_mwh: { status: 'not_supported' } });
    assert.equal(r.level, 'sin_datos');
    assert.equal(r.healthPct, undefined);
  });

  it('sin_datos cuando design ok pero full_charge ausente', () => {
    const r = batteryVerdict({ design_capacity_mwh: { value: 60000, status: 'ok' } });
    assert.equal(r.level, 'sin_datos');
  });

  it('sin_datos cuando full_charge ok pero design ausente', () => {
    const r = batteryVerdict({ full_charge_capacity_mwh: { value: 55000, status: 'ok' } });
    assert.equal(r.level, 'sin_datos');
  });

  it('sin_datos con objeto vacío', () => {
    const r = batteryVerdict({});
    assert.equal(r.level, 'sin_datos');
  });

  it('sano cuando salud >= 70 %', () => {
    // 55000/60000 = 91.7 %
    const r = batteryVerdict({ design_capacity_mwh: { value: 60000, status: 'ok' }, full_charge_capacity_mwh: { value: 55000, status: 'ok' } });
    assert.equal(r.level, 'sano');
    assert.ok(r.healthPct != null && r.healthPct > 70);
  });

  it('sano en el límite exacto de 70 %', () => {
    const r = batteryVerdict({ design_capacity_mwh: { value: 100000, status: 'ok' }, full_charge_capacity_mwh: { value: 70000, status: 'ok' } });
    assert.equal(r.level, 'sano');
  });

  it(`vigilar cuando salud entre ${BATTERY_HEALTH_CHANGE * 100} % y ${BATTERY_HEALTH_WATCH * 100} %`, () => {
    // 30000/50000 = 60 %
    const r = batteryVerdict({ design_capacity_mwh: { value: 50000, status: 'ok' }, full_charge_capacity_mwh: { value: 30000, status: 'ok' } });
    assert.equal(r.level, 'vigilar');
    assert.ok(r.healthPct != null && r.healthPct >= BATTERY_HEALTH_CHANGE * 100 && r.healthPct < BATTERY_HEALTH_WATCH * 100);
  });

  it(`cambiar cuando salud < ${BATTERY_HEALTH_CHANGE * 100} %`, () => {
    // 20000/48000 = 41.7 %
    const r = batteryVerdict({ design_capacity_mwh: { value: 48000, status: 'ok' }, full_charge_capacity_mwh: { value: 20000, status: 'ok' } });
    assert.equal(r.level, 'cambiar');
    assert.ok(r.healthPct != null && r.healthPct < BATTERY_HEALTH_CHANGE * 100);
  });

  it('vigilar en el límite exacto de 50 % (el umbral cambiar es estricto < 50 %)', () => {
    const r = batteryVerdict({ design_capacity_mwh: { value: 100000, status: 'ok' }, full_charge_capacity_mwh: { value: 50000, status: 'ok' } });
    assert.equal(r.level, 'vigilar');
  });

  it('healthPct tiene 1 decimal máximo', () => {
    // 55000/60000 = 91.666... → 91.7
    const r = batteryVerdict({ design_capacity_mwh: { value: 60000, status: 'ok' }, full_charge_capacity_mwh: { value: 55000, status: 'ok' } });
    assert.ok(r.healthPct != null);
    const str = r.healthPct.toString();
    const dec = str.includes('.') ? str.split('.')[1]!.length : 0;
    assert.ok(dec <= 1, `Se esperaba ≤1 decimal, obtenido: ${str}`);
  });

  it('reasons no vacío cuando level no es sano', () => {
    const r = batteryVerdict({ design_capacity_mwh: { value: 48000, status: 'ok' }, full_charge_capacity_mwh: { value: 20000, status: 'ok' } });
    assert.ok(r.reasons.length > 0);
  });
});
