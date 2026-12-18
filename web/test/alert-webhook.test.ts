/**
 * Tests unitarios de alert-webhook: protección SSRF y firma HMAC.
 * No requiere base de datos.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'crypto';
import {
  isPrivateIpv4,
  isPrivateIpv6,
  checkSsrf,
  computeWebhookSignature,
  SsrfError,
} from '../src/lib/alert-webhook';

// ---------------------------------------------------------------------------
// isPrivateIpv4
// ---------------------------------------------------------------------------

test('isPrivateIpv4: 127.0.0.1 → privada', () => {
  assert.equal(isPrivateIpv4('127.0.0.1'), true);
});

test('isPrivateIpv4: 10.0.0.1 → privada', () => {
  assert.equal(isPrivateIpv4('10.0.0.1'), true);
});

test('isPrivateIpv4: 192.168.1.100 → privada', () => {
  assert.equal(isPrivateIpv4('192.168.1.100'), true);
});

test('isPrivateIpv4: 172.20.0.1 → privada', () => {
  assert.equal(isPrivateIpv4('172.20.0.1'), true);
});

test('isPrivateIpv4: 169.254.169.254 (AWS metadata) → privada', () => {
  assert.equal(isPrivateIpv4('169.254.169.254'), true);
});

test('isPrivateIpv4: 1.1.1.1 → pública', () => {
  assert.equal(isPrivateIpv4('1.1.1.1'), false);
});

test('isPrivateIpv4: 8.8.8.8 → pública', () => {
  assert.equal(isPrivateIpv4('8.8.8.8'), false);
});

// ---------------------------------------------------------------------------
// isPrivateIpv6
// ---------------------------------------------------------------------------

test('isPrivateIpv6: ::1 (loopback) → privada', () => {
  assert.equal(isPrivateIpv6('::1'), true);
});

test('isPrivateIpv6: fc00::1 (ULA) → privada', () => {
  assert.equal(isPrivateIpv6('fc00::1'), true);
});

test('isPrivateIpv6: fd00::1 (ULA) → privada', () => {
  assert.equal(isPrivateIpv6('fd00::1'), true);
});

test('isPrivateIpv6: fe80::1 (link-local) → privada', () => {
  assert.equal(isPrivateIpv6('fe80::1'), true);
});

test('isPrivateIpv6: 2001:db8::1 (documentación) → pública', () => {
  assert.equal(isPrivateIpv6('2001:db8::1'), false);
});

// ---------------------------------------------------------------------------
// checkSsrf con IPs directas (sin DNS)
// ---------------------------------------------------------------------------

test('checkSsrf rechaza URL con IPv4 privada', async () => {
  await assert.rejects(
    () => checkSsrf('http://127.0.0.1/test'),
    (err: unknown) => err instanceof SsrfError,
  );
});

test('checkSsrf rechaza URL con 192.168.x.x', async () => {
  await assert.rejects(
    () => checkSsrf('http://192.168.1.1/webhook'),
    (err: unknown) => err instanceof SsrfError,
  );
});

test('checkSsrf rechaza URL con 169.254.169.254', async () => {
  await assert.rejects(
    () => checkSsrf('http://169.254.169.254/latest/meta-data/'),
    (err: unknown) => err instanceof SsrfError,
  );
});

test('checkSsrf rechaza URL con IPv6 loopback', async () => {
  await assert.rejects(
    () => checkSsrf('http://[::1]/test'),
    (err: unknown) => err instanceof SsrfError,
  );
});

test('checkSsrf rechaza URL con IPv6 ULA (fc00::1)', async () => {
  await assert.rejects(
    () => checkSsrf('http://[fc00::1]/test'),
    (err: unknown) => err instanceof SsrfError,
  );
});

test('checkSsrf rechaza URL con IPv6 link-local (fe80::1)', async () => {
  await assert.rejects(
    () => checkSsrf('http://[fe80::1]/test'),
    (err: unknown) => err instanceof SsrfError,
  );
});

// ---------------------------------------------------------------------------
// computeWebhookSignature
// ---------------------------------------------------------------------------

test('computeWebhookSignature produce sha256=HMAC(JSON(payload), secret)', () => {
  const payload  = { event: 'alert.opened', alert_id: 'abc-123' };
  const secret   = 'clave-de-prueba';
  const sig      = computeWebhookSignature(payload, secret);
  const expected = 'sha256=' + createHmac('sha256', secret).update(JSON.stringify(payload)).digest('hex');
  assert.equal(sig, expected);
});

test('computeWebhookSignature: secreto distinto produce firma distinta', () => {
  const payload = { event: 'test' };
  const sig1    = computeWebhookSignature(payload, 'secret-a');
  const sig2    = computeWebhookSignature(payload, 'secret-b');
  assert.notEqual(sig1, sig2);
});
