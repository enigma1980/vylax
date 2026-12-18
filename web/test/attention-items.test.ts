/**
 * Tests de computeAttentionItems / computeAlertConditions.
 *
 * Verifica que la función devuelve el tipo y la gravedad correctos para cada
 * condición, y en especial que la batería siempre es 'aviso' (nunca 'critico').
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeAttentionItems, type AttentionDevice } from '../src/lib/attention-items';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function base(overrides: Partial<AttentionDevice> = {}): AttentionDevice {
  return {
    id:            'dev-1',
    hostname:      'TEST-PC',
    clientName:    'Cliente A',
    status:        'online' as const,
    effType:       'pc',
    lastSeenAt:    null,
    antivirus:     [{ product: 'Windows Defender', enabled: true, up_to_date: true }],
    windowsUpdate: { last_installed_at: new Date(NOW.getTime() - 10 * 86_400_000).toISOString() }, // 10 días antes
    osInfo:        { build: '26200', name: 'Windows 11 Pro 25H2', installation_type: 'Client' }, // EOL oct-2027
    volumes:       [{ mount: 'C:', free_bytes: 100_000_000_000, total_bytes: 500_000_000_000 }], // 20%
    physicalDisks: [],
    batteries:     null,
    ...overrides,
  };
}

/** Ahora fijado a un punto en el tiempo para que las fechas relativas sean estables. */
const NOW = new Date('2026-12-18T12:00:00Z');

// ---------------------------------------------------------------------------
// Equipo sano: sin alertas
// ---------------------------------------------------------------------------

test('equipo sano: sin ítems de atención', () => {
  const items = computeAttentionItems([base()], NOW);
  assert.equal(items.length, 0, 'No debería haber ítems para un equipo sano');
});

// ---------------------------------------------------------------------------
// Sin reportar
// ---------------------------------------------------------------------------

test('sin reportar – servidor: critico', () => {
  const d = base({
    status:     'no_report',
    effType:    'server',
    lastSeenAt: new Date(NOW.getTime() - 15 * 60 * 1000), // 15 min atrás
  });
  const items = computeAttentionItems([d], NOW);
  assert.equal(items.length, 1);
  assert.equal(items[0].category, 'sin_reportar');
  assert.equal(items[0].severity, 'critico');
});

test('sin reportar – portátil: aviso', () => {
  const d = base({
    status:     'no_report',
    effType:    'laptop',
    lastSeenAt: new Date(NOW.getTime() - 20 * 24 * 60 * 60 * 1000), // 20 días atrás
  });
  const items = computeAttentionItems([d], NOW);
  assert.equal(items.length, 1);
  assert.equal(items[0].category, 'sin_reportar');
  assert.equal(items[0].severity, 'aviso');
});

// ---------------------------------------------------------------------------
// Volumen
// ---------------------------------------------------------------------------

test('volumen <5% libre: critico', () => {
  const d = base({
    volumes: [{ mount: 'C:', free_bytes: 2_000_000_000, total_bytes: 500_000_000_000 }],
  });
  const items = computeAttentionItems([d], NOW);
  const vol = items.find(i => i.category === 'espacio');
  assert.ok(vol, 'Debe haber ítem de espacio');
  assert.equal(vol!.severity, 'critico');
});

test('volumen entre 5% y 15% libre: aviso', () => {
  const d = base({
    volumes: [{ mount: 'C:', free_bytes: 50_000_000_000, total_bytes: 500_000_000_000 }], // 10%
  });
  const items = computeAttentionItems([d], NOW);
  const vol = items.find(i => i.category === 'espacio');
  assert.ok(vol, 'Debe haber ítem de espacio');
  assert.equal(vol!.severity, 'aviso');
});

test('volumen ≥15% libre: sin alerta', () => {
  const d = base({
    volumes: [{ mount: 'C:', free_bytes: 100_000_000_000, total_bytes: 500_000_000_000 }], // 20%
  });
  const items = computeAttentionItems([d], NOW);
  assert.ok(!items.find(i => i.category === 'espacio'), 'No debe haber ítem de espacio');
});

// ---------------------------------------------------------------------------
// Disco físico
// ---------------------------------------------------------------------------

test('disco físico con predict_failure: critico', () => {
  const d = base({
    physicalDisks: [{ predict_failure: true, predict_failure_attr: 'Reallocated_Sector_Ct' }],
  });
  const items = computeAttentionItems([d], NOW);
  const disk = items.find(i => i.category === 'hardware' && i.what.includes('Disco'));
  assert.ok(disk, 'Debe haber ítem de disco');
  assert.equal(disk!.severity, 'critico');
});

// ---------------------------------------------------------------------------
// Batería – siempre aviso (nunca critico)
// ---------------------------------------------------------------------------

test('batería <50% salud: AVISO (nunca critico)', () => {
  const d = base({
    batteries: {
      status: 'ok',
      items: [{
        design_capacity_mwh:      { status: 'ok', value: 50000 },
        full_charge_capacity_mwh: { status: 'ok', value: 20000 }, // 40% → nivel 'cambiar'
      }],
    },
  });
  const items = computeAttentionItems([d], NOW);
  const bat = items.find(i => i.category === 'hardware' && i.what.toLowerCase().includes('batería'));
  assert.ok(bat, 'Debe haber ítem de batería');
  assert.equal(bat!.severity, 'aviso',
    'La batería siempre debe ser aviso, nunca critico');
});

test('batería entre 50-70% salud: aviso', () => {
  const d = base({
    batteries: {
      status: 'ok',
      items: [{
        design_capacity_mwh:      { status: 'ok', value: 50000 },
        full_charge_capacity_mwh: { status: 'ok', value: 30000 }, // 60% → nivel 'vigilar'
      }],
    },
  });
  const items = computeAttentionItems([d], NOW);
  const bat = items.find(i => i.category === 'hardware' && i.what.toLowerCase().includes('batería'));
  assert.ok(bat, 'Debe haber ítem de batería');
  assert.equal(bat!.severity, 'aviso');
});

test('batería >70% salud: sin alerta', () => {
  const d = base({
    batteries: {
      status: 'ok',
      items: [{
        design_capacity_mwh:      { status: 'ok', value: 50000 },
        full_charge_capacity_mwh: { status: 'ok', value: 40000 }, // 80% → sano
      }],
    },
  });
  const items = computeAttentionItems([d], NOW);
  assert.ok(!items.find(i => i.what.toLowerCase().includes('batería')),
    'No debe haber ítem de batería sana');
});

// ---------------------------------------------------------------------------
// Antivirus
// ---------------------------------------------------------------------------

test('antivirus desactivado: critico', () => {
  const d = base({
    antivirus: [{ product: 'AV Corp', enabled: false, up_to_date: true }],
  });
  const items = computeAttentionItems([d], NOW);
  const av = items.find(i => i.category === 'seguridad' && i.what.includes('Antivirus'));
  assert.ok(av, 'Debe haber ítem de antivirus');
  assert.equal(av!.severity, 'critico');
});

test('antivirus sin datos: sin alerta de antivirus', () => {
  const d = base({ antivirus: [] });
  const items = computeAttentionItems([d], NOW);
  assert.ok(!items.find(i => i.what.includes('Antivirus')),
    'Sin datos de antivirus no debe generar alerta');
});

// ---------------------------------------------------------------------------
// SO sin soporte
// ---------------------------------------------------------------------------

test('SO sin soporte (EOL): aviso', () => {
  const d = base({
    osInfo: { build: '17763', name: 'Windows Server 2019', installation_type: 'Server' },
  });
  // Windows Server 2019 build 17763 tiene EOL en 2029; fijamos NOW en 2030
  const future = new Date('2030-01-01T00:00:00Z');
  const items = computeAttentionItems([d], future);
  const os = items.find(i => i.category === 'seguridad' && i.what.includes('SO'));
  assert.ok(os, 'Debe haber ítem de SO sin soporte');
  assert.equal(os!.severity, 'aviso');
});

// ---------------------------------------------------------------------------
// Orden de resultados: critico antes que aviso
// ---------------------------------------------------------------------------

test('los ítems críticos aparecen antes que los avisos', () => {
  const d = base({
    antivirus:     [{ product: 'AV Corp', enabled: false, up_to_date: true }], // critico
    volumes:       [{ mount: 'C:', free_bytes: 50_000_000_000, total_bytes: 500_000_000_000 }], // aviso
  });
  const items = computeAttentionItems([d], NOW);
  assert.ok(items.length >= 2, 'Debe haber al menos 2 ítems');
  const firstCrit = items.findIndex(i => i.severity === 'critico');
  const firstAviso = items.findIndex(i => i.severity === 'aviso');
  assert.ok(firstCrit < firstAviso, 'Los críticos deben preceder a los avisos');
});

// ---------------------------------------------------------------------------
// Múltiples equipos
// ---------------------------------------------------------------------------

test('dos equipos: solo el problemático genera ítem', () => {
  const good = base({ id: 'dev-good', hostname: 'GOOD-PC' });
  const bad  = base({
    id: 'dev-bad', hostname: 'BAD-PC',
    antivirus: [{ product: 'AV Corp', enabled: false, up_to_date: true }],
  });
  const items = computeAttentionItems([good, bad], NOW);
  assert.ok(items.every(i => i.deviceId === 'dev-bad'),
    'Solo el equipo problemático debe generar ítems');
});
