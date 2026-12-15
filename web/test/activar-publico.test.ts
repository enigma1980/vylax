/**
 * Test: /activar y sus rutas API son públicas (no redirigen a /login sin cookie).
 *
 * Requiere servidor en localhost:3000.
 *   npm run test:activar-publico
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000';

describe('activar — rutas públicas (sin cookie)', () => {

  it('GET /activar sin cookie no redirige a /login', async () => {
    // fetch no sigue redirecciones → si el status fuera 302/307 lo veríamos aquí
    const res = await fetch(`${BASE_URL}/activar`, { redirect: 'manual' });
    assert.notEqual(res.status, 302, '/activar no debe devolver 302');
    assert.notEqual(res.status, 307, '/activar no debe devolver 307');
    // La página es estática (HTML del cliente); esperamos 200
    assert.equal(res.status, 200, `esperado 200, got ${res.status}`);
    const loc = res.headers.get('location');
    assert.ok(!loc?.includes('/login'), `no debe redirigir a /login (location: ${loc})`);
  });

  it('POST /api/activar/verificar sin cookie devuelve 400 (token inválido), no 401', async () => {
    const res = await fetch(`${BASE_URL}/api/activar/verificar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'x'.repeat(64) }),
    });
    // Debe llegar al handler (404 = no encontrado, 400 = datos inválidos).
    // Lo importante: no devuelve 401 (middleware no intercepta) ni 302/307 (no redirige).
    assert.ok(res.status !== 401, `no debe devolver 401 (middleware), got ${res.status}`);
    assert.ok(res.status !== 302 && res.status !== 307, `no debe redirigir, got ${res.status}`);
    assert.ok([200, 400, 404].includes(res.status), `esperado 400 o 404, got ${res.status}`);
  });

  it('POST /api/activar sin cookie devuelve 400 (body inválido), no 401', async () => {
    const res = await fetch(`${BASE_URL}/api/activar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.ok(res.status !== 401, `no debe devolver 401 (middleware), got ${res.status}`);
    assert.ok([400, 404].includes(res.status), `esperado 400, got ${res.status}`);
  });

});
