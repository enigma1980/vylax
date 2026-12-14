/**
 * Tests unitarios (sin BD) de lib/attention-items.ts → computeAttentionItems
 * Uso: npm run test:attention
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeAttentionItems } from '../src/lib/attention-items.js';
import type { AttentionDevice } from '../src/lib/attention-items.js';

// Fecha de referencia fija para todos los tests
const NOW = new Date('2026-12-14T12:00:00Z');

// ─── Helpers ──────────────────────────────────────────────────────────────────

function mv(value: number) { return { value, status: 'ok' as const }; }

/** Dispositivo base: online, limpio, sin datos de hardware */
const BASE: AttentionDevice = {
  id:            'dev-1',
  hostname:      'PC-TEST',
  clientName:    'Cliente Test',
  status:        'online',
  effType:       'pc',
  lastSeenAt:    new Date('2026-12-14T11:00:00Z'),
  antivirus:     [],
  windowsUpdate: null,
  osInfo:        null,
  volumes:       [],
  physicalDisks: [],
  batteries:     null,
};

function dev(overrides: Partial<AttentionDevice>): AttentionDevice {
  return { ...BASE, ...overrides };
}

// ─── Disco ────────────────────────────────────────────────────────────────────

describe('computeAttentionItems – disco', () => {
  it('disco con predict_failure=true → critico hardware', () => {
    const disk = {
      health: 'Healthy', predict_failure: true,
      temperature_c: mv(40), wear_pct: mv(10), power_on_hours: mv(1000),
    };
    const items = computeAttentionItems([dev({ physicalDisks: [disk] })], NOW);
    const hw = items.filter(i => i.category === 'hardware');
    assert.equal(hw.length, 1, 'debe haber un item de hardware');
    assert.equal(hw[0].severity, 'critico');
    assert.match(hw[0].what, /cambiar/);
  });

  it('disco con wear_pct=85 → aviso hardware', () => {
    const disk = {
      health: 'Healthy', predict_failure: false,
      temperature_c: mv(40), wear_pct: mv(85), power_on_hours: mv(1000),
    };
    const items = computeAttentionItems([dev({ physicalDisks: [disk] })], NOW);
    const hw = items.filter(i => i.category === 'hardware');
    assert.equal(hw.length, 1);
    assert.equal(hw[0].severity, 'aviso');
    assert.match(hw[0].what, /vigilar/);
  });
});

// ─── Batería ──────────────────────────────────────────────────────────────────

describe('computeAttentionItems – batería', () => {
  it('batería al 60 % → aviso hardware', () => {
    const batteries = {
      status: 'ok',
      items: [{
        design_capacity_mwh:      mv(10_000),
        full_charge_capacity_mwh: mv(6_000), // 60 % → vigilar
      }],
    };
    const items = computeAttentionItems([dev({ batteries })], NOW);
    const hw = items.filter(i => i.category === 'hardware');
    assert.equal(hw.length, 1);
    assert.equal(hw[0].severity, 'aviso');
    assert.match(hw[0].what, /[Bb]ater/);
  });

  it('batería al 40 % → critico hardware', () => {
    const batteries = {
      status: 'ok',
      items: [{
        design_capacity_mwh:      mv(10_000),
        full_charge_capacity_mwh: mv(4_000), // 40 % → cambiar
      }],
    };
    const items = computeAttentionItems([dev({ batteries })], NOW);
    const hw = items.filter(i => i.category === 'hardware');
    assert.equal(hw.length, 1);
    assert.equal(hw[0].severity, 'critico');
  });
});

// ─── Espacio ──────────────────────────────────────────────────────────────────

describe('computeAttentionItems – espacio', () => {
  it('volumen con 3 % libre → critico espacio', () => {
    const volumes = [{ mount: 'C:', free_bytes: 3_000_000, total_bytes: 100_000_000 }];
    const items   = computeAttentionItems([dev({ volumes })], NOW);
    const esp = items.filter(i => i.category === 'espacio');
    assert.equal(esp.length, 1);
    assert.equal(esp[0].severity, 'critico');
    assert.match(esp[0].what, /crítico/);
  });

  it('volumen con 10 % libre → aviso espacio', () => {
    const volumes = [{ mount: 'D:', free_bytes: 10_000_000, total_bytes: 100_000_000 }];
    const items   = computeAttentionItems([dev({ volumes })], NOW);
    const esp = items.filter(i => i.category === 'espacio');
    assert.equal(esp.length, 1);
    assert.equal(esp[0].severity, 'aviso');
    assert.match(esp[0].what, /lleno/);
  });

  it('volumen con 20 % libre → sin item de espacio', () => {
    const volumes = [{ mount: 'E:', free_bytes: 20_000_000, total_bytes: 100_000_000 }];
    const items   = computeAttentionItems([dev({ volumes })], NOW);
    assert.equal(items.filter(i => i.category === 'espacio').length, 0);
  });
});

// ─── Sin reportar ─────────────────────────────────────────────────────────────

describe('computeAttentionItems – sin reportar', () => {
  it('servidor sin reportar → critico sin_reportar', () => {
    const items = computeAttentionItems([
      dev({ status: 'no_report', effType: 'server' }),
    ], NOW);
    assert.equal(items.length, 1);
    assert.equal(items[0].severity, 'critico');
    assert.equal(items[0].category, 'sin_reportar');
    assert.match(items[0].what, /servidor/);
  });

  it('portátil sin reportar → aviso sin_reportar', () => {
    const items = computeAttentionItems([
      dev({ status: 'no_report', effType: 'laptop' }),
    ], NOW);
    assert.equal(items.length, 1);
    assert.equal(items[0].severity, 'aviso');
    assert.equal(items[0].category, 'sin_reportar');
  });

  it('NAS sin reportar → critico sin_reportar', () => {
    const items = computeAttentionItems([
      dev({ status: 'no_report', effType: 'nas' }),
    ], NOW);
    assert.equal(items[0].severity, 'critico');
  });

  it('dispositivo sin reportar no genera items de hardware ni seguridad', () => {
    const disk = {
      health: 'Healthy', predict_failure: true,
      temperature_c: mv(40), wear_pct: mv(10), power_on_hours: mv(1000),
    };
    const items = computeAttentionItems([
      dev({ status: 'no_report', physicalDisks: [disk] }),
    ], NOW);
    assert.equal(items.filter(i => i.category !== 'sin_reportar').length, 0);
  });
});

// ─── Seguridad ────────────────────────────────────────────────────────────────

describe('computeAttentionItems – seguridad', () => {
  it('antivirus desactivado → critico seguridad', () => {
    const antivirus = [{ product: 'TestAV', enabled: true, up_to_date: false }];
    const items = computeAttentionItems([dev({ antivirus })], NOW);
    const seg = items.filter(i => i.category === 'seguridad');
    assert.ok(seg.some(i => i.severity === 'critico' && i.what === 'Antivirus desactualizado'));
  });

  it('actualizaciones con 60 días → aviso seguridad', () => {
    // 2026-10-15 → 60 días antes de 2026-12-14
    const windowsUpdate = { last_installed_at: '2026-10-15T00:00:00Z' };
    const items = computeAttentionItems([dev({ windowsUpdate })], NOW);
    const seg = items.filter(i => i.category === 'seguridad');
    assert.ok(seg.some(i => i.severity === 'aviso' && i.what === 'Actualizaciones pendientes'));
  });

  it('SO sin soporte (W10 19045, EOL oct-2025) → aviso seguridad', () => {
    const osInfo = { build: '19045', name: 'Windows 10 Pro' };
    const items  = computeAttentionItems([dev({ osInfo })], NOW);
    const seg = items.filter(i => i.category === 'seguridad');
    assert.ok(seg.some(i => i.what === 'SO sin soporte'), 'debe haber item de SO sin soporte');
  });

  it('antivirus activo y al día → sin item de antivirus', () => {
    const antivirus = [{ product: 'TestAV', enabled: true, up_to_date: true }];
    const items = computeAttentionItems([dev({ antivirus })], NOW);
    assert.equal(items.filter(i => i.what === 'Antivirus desactualizado').length, 0);
  });
});

// ─── Dispositivo limpio ───────────────────────────────────────────────────────

describe('computeAttentionItems – sin incidencias', () => {
  it('dispositivo online sin problemas → sin items', () => {
    const items = computeAttentionItems([BASE], NOW);
    assert.equal(items.length, 0, 'no debe haber items para un dispositivo limpio');
  });

  it('lista vacía → sin items', () => {
    const items = computeAttentionItems([], NOW);
    assert.equal(items.length, 0);
  });
});

// ─── Ordenación ──────────────────────────────────────────────────────────────

describe('computeAttentionItems – ordenación', () => {
  it('críticos antes que avisos', () => {
    const disk = { health: 'Healthy', predict_failure: true, temperature_c: mv(40), wear_pct: mv(10), power_on_hours: mv(1000) };
    const dCrit = dev({ id: 'critico', physicalDisks: [disk] });
    const dWarn = dev({ id: 'aviso', status: 'no_report', effType: 'laptop' });
    const items = computeAttentionItems([dWarn, dCrit], NOW);
    assert.equal(items[0].severity, 'critico', 'el primer item debe ser crítico');
  });
});
