/**
 * Tests unitarios (sin BD) de lib/device-health-summary.ts
 * Uso: npm run test:checks  (o node --test test/device-health-summary.test.ts)
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { deviceHardwareHealth, worstHardwareLevel } from '../src/lib/device-health-summary.js';

// ─── Fixtures ────────────────────────────────────────────────────────────────

const DISK_HEALTHY_SMART  = { health: 'Healthy', temperature_c: { status: 'ok', value: 40 } };
const DISK_HEALTHY_NO_SMART = { health: 'Healthy' };
const DISK_UNHEALTHY      = { health: 'Unhealthy' };
const DISK_WARNING        = { health: 'Warning' };
const DISK_PREDICT_FAIL   = { predict_failure: true };

const BAT_OK = {
  status: 'ok',
  items: [{ design_capacity_mwh: { status: 'ok', value: 50_000 }, full_charge_capacity_mwh: { status: 'ok', value: 45_000 } }],
};
const BAT_VIGILAR = {
  status: 'ok',
  items: [{ design_capacity_mwh: { status: 'ok', value: 50_000 }, full_charge_capacity_mwh: { status: 'ok', value: 32_000 } }],
};
const BAT_CAMBIAR = {
  status: 'ok',
  items: [{ design_capacity_mwh: { status: 'ok', value: 50_000 }, full_charge_capacity_mwh: { status: 'ok', value: 10_000 } }],
};
const BAT_ABSENT  = { status: 'absent' };
const BAT_NO_SUPP = { status: 'not_supported' };

// ─── deviceHardwareHealth ─────────────────────────────────────────────────────

describe('deviceHardwareHealth', () => {

  it('sin discos ni batería → ambos null', () => {
    const r = deviceHardwareHealth(null, null);
    assert.strictEqual(r.disk,    null);
    assert.strictEqual(r.battery, null);
  });

  it('disco Healthy con SMART → disk sano', () => {
    const r = deviceHardwareHealth([DISK_HEALTHY_SMART], null);
    assert.strictEqual(r.disk?.level, 'sano');
    assert.strictEqual(r.battery, null);
  });

  it('disco Healthy sin SMART → disk null (nunca verde sin datos)', () => {
    const r = deviceHardwareHealth([DISK_HEALTHY_NO_SMART], null);
    assert.strictEqual(r.disk, null);
  });

  it('disco Unhealthy sin SMART → disk cambiar', () => {
    const r = deviceHardwareHealth([DISK_UNHEALTHY], null);
    assert.strictEqual(r.disk?.level, 'cambiar');
  });

  it('disco Warning sin SMART → disk vigilar', () => {
    const r = deviceHardwareHealth([DISK_WARNING], null);
    assert.strictEqual(r.disk?.level, 'vigilar');
  });

  it('predict_failure=true sin SMART → disk cambiar', () => {
    const r = deviceHardwareHealth([DISK_PREDICT_FAIL], null);
    assert.strictEqual(r.disk?.level, 'cambiar');
  });

  it('múltiples discos: peor gana (Warning + Unhealthy → cambiar)', () => {
    const r = deviceHardwareHealth([DISK_WARNING, DISK_UNHEALTHY], null);
    assert.strictEqual(r.disk?.level, 'cambiar');
  });

  it('batería ausente → battery null', () => {
    const r = deviceHardwareHealth(null, BAT_ABSENT);
    assert.strictEqual(r.battery, null);
  });

  it('batería not_supported → battery null', () => {
    const r = deviceHardwareHealth(null, BAT_NO_SUPP);
    assert.strictEqual(r.battery, null);
  });

  it('batería OK → battery sano', () => {
    const r = deviceHardwareHealth(null, BAT_OK);
    assert.strictEqual(r.battery?.level, 'sano');
  });

  it('batería degradada → battery vigilar', () => {
    const r = deviceHardwareHealth(null, BAT_VIGILAR);
    assert.strictEqual(r.battery?.level, 'vigilar');
  });

  it('batería muy degradada → battery cambiar', () => {
    const r = deviceHardwareHealth(null, BAT_CAMBIAR);
    assert.strictEqual(r.battery?.level, 'cambiar');
  });

  it('disco mal + batería bien → disk cambiar, battery sano', () => {
    const r = deviceHardwareHealth([DISK_UNHEALTHY], BAT_OK);
    assert.strictEqual(r.disk?.level,    'cambiar');
    assert.strictEqual(r.battery?.level, 'sano');
  });
});

// ─── worstHardwareLevel ───────────────────────────────────────────────────────

describe('worstHardwareLevel', () => {
  it('ambos null → null', () => {
    assert.strictEqual(worstHardwareLevel({ disk: null, battery: null }), null);
  });

  it('disk cambiar, battery null → cambiar', () => {
    assert.strictEqual(
      worstHardwareLevel({ disk: { level: 'cambiar', reasons: [] }, battery: null }),
      'cambiar',
    );
  });

  it('disk sano, battery vigilar → vigilar', () => {
    assert.strictEqual(
      worstHardwareLevel({ disk: { level: 'sano', reasons: [] }, battery: { level: 'vigilar', reasons: [] } }),
      'vigilar',
    );
  });

  it('disk vigilar, battery cambiar → cambiar', () => {
    assert.strictEqual(
      worstHardwareLevel({ disk: { level: 'vigilar', reasons: [] }, battery: { level: 'cambiar', reasons: [] } }),
      'cambiar',
    );
  });

  it('ambos sano → sano', () => {
    assert.strictEqual(
      worstHardwareLevel({ disk: { level: 'sano', reasons: [] }, battery: { level: 'sano', reasons: [] } }),
      'sano',
    );
  });
});
