/**
 * Tests unitarios de disk-identity.ts
 * Ejecutar: npm run test:disk-identity
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { isGenericSerial, normalizeSerial, normalizeMeasuredValue } from '../src/lib/disk-identity.js';

describe('isGenericSerial', () => {
  test('null → genérico', () => assert.ok(isGenericSerial(null)));
  test('undefined → genérico', () => assert.ok(isGenericSerial(undefined)));
  test('cadena vacía → genérico', () => assert.ok(isGenericSerial('')));
  test('solo espacios → genérico', () => assert.ok(isGenericSerial('   ')));
  test('todo ceros → genérico', () => assert.ok(isGenericSerial('000000000')));
  test('ceros con guiones → genérico', () => assert.ok(isGenericSerial('0000-0000-0000')));
  test('ceros con guiones bajos → genérico', () => assert.ok(isGenericSerial('0000_0000')));
  test('ceros con puntos → genérico', () => assert.ok(isGenericSerial('00.00.00')));
  test('"To be filled" → genérico', () => assert.ok(isGenericSerial('To be filled')));
  test('"to be filled" (minúsculas) → genérico', () => assert.ok(isGenericSerial('to be filled')));
  test('"Default string" → genérico', () => assert.ok(isGenericSerial('Default string')));
  test('"DEFAULT STRING" → genérico', () => assert.ok(isGenericSerial('DEFAULT STRING')));

  // Serial real del portátil Intel RST — empieza por 0000_ pero tiene más caracteres alfanuméricos
  test('serial_windows Intel RST real (no genérico)', () => {
    assert.ok(!isGenericSerial('0000_0000_0100_1234_5678_9ABC_DEF0_1234'));
  });

  test('serial real cualquiera (no genérico)', () => assert.ok(!isGenericSerial('S3EVNX0R123456')));
  test('serial numérico sin ceros extra (no genérico)', () => assert.ok(!isGenericSerial('12345678')));
});

describe('normalizeSerial', () => {
  test('serial real → trim + mayúsculas', () => {
    assert.equal(normalizeSerial('  s3evnx0r123456  '), 'S3EVNX0R123456');
  });
  test('serial genérico → null', () => {
    assert.equal(normalizeSerial('000000'), null);
  });
});

describe('normalizeMeasuredValue', () => {
  test('status ok, temperatura en rango → sin cambios', () => {
    const r = normalizeMeasuredValue('temperature_c', { value: 50, status: 'ok' });
    assert.deepEqual(r, { value: 50, status: 'ok' });
  });

  test('temperatura 9999 → invalid', () => {
    const r = normalizeMeasuredValue('temperature_c', { value: 9999, status: 'ok' });
    assert.equal(r?.status, 'invalid');
    assert.equal(r?.value, 9999);
  });

  test('temperatura -25 (< -20) → invalid', () => {
    const r = normalizeMeasuredValue('temperature_c', { value: -25, status: 'ok' });
    assert.equal(r?.status, 'invalid');
  });

  test('temperatura 105°C (en rango -20..130) → ok', () => {
    const r = normalizeMeasuredValue('temperature_c', { value: 105, status: 'ok' });
    assert.equal(r?.status, 'ok');
  });

  test('wear_pct -1 → invalid', () => {
    const r = normalizeMeasuredValue('wear_pct', { value: -1, status: 'ok' });
    assert.equal(r?.status, 'invalid');
  });

  test('status GARBAGE → invalid', () => {
    const r = normalizeMeasuredValue('critical_warning', { value: 0, status: 'GARBAGE' });
    assert.equal(r?.status, 'invalid');
  });

  test('status not_supported sin valor → se mantiene', () => {
    const r = normalizeMeasuredValue('temperature_c', { status: 'not_supported' });
    assert.deepEqual(r, { status: 'not_supported' });
  });

  test('null → null', () => {
    assert.equal(normalizeMeasuredValue('temperature_c', null), null);
  });

  test('media_errors negativo → invalid', () => {
    const r = normalizeMeasuredValue('media_errors', { value: -5, status: 'ok' });
    assert.equal(r?.status, 'invalid');
  });
});
