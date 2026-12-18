/**
 * Envío de webhooks con protección SSRF y firma HMAC.
 */
import net from 'net';
import { resolve4, resolve6 } from 'dns/promises';
import { createHmac } from 'crypto';

export class SsrfError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SsrfError';
  }
}

export function isPrivateIpv4(addr: string): boolean {
  const p = addr.split('.').map(Number);
  if (p.length !== 4 || p.some(n => isNaN(n) || n < 0 || n > 255)) return false;
  const [a, b] = p;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||  // CGNAT 100.64/10
    (a === 169 && b === 254) ||             // link-local
    (a === 172 && b >= 16 && b <= 31) ||    // 172.16/12
    (a === 192 && b === 168) ||             // 192.168/16
    a >= 240                               // reserved / broadcast
  );
}

export function isPrivateIpv6(addr: string): boolean {
  const lower = addr.toLowerCase().replace(/^\[|\]$/g, '');
  if (lower === '::1' || lower === '::') return true;             // loopback / unspecified
  if (/^fe[89ab][0-9a-f]/i.test(lower)) return true;             // fe80::/10 link-local
  if (/^f[cd]/i.test(lower)) return true;                        // fc00::/7 ULA
  if (lower.startsWith('::ffff:')) {                             // IPv4-mapped
    const v4 = lower.slice(7);
    if (net.isIPv4(v4)) return isPrivateIpv4(v4);
  }
  return false;
}

function checkIp(addr: string): void {
  if (net.isIPv6(addr)) {
    if (isPrivateIpv6(addr)) throw new SsrfError(`IP rechazada (privada/loopback): ${addr}`);
  } else if (net.isIPv4(addr)) {
    if (isPrivateIpv4(addr)) throw new SsrfError(`IP rechazada (privada/loopback): ${addr}`);
  }
}

export async function checkSsrf(urlStr: string): Promise<void> {
  let urlObj: URL;
  try {
    urlObj = new URL(urlStr);
  } catch {
    throw new SsrfError(`URL inválida: ${urlStr}`);
  }

  if (process.env.NODE_ENV === 'production' && urlObj.protocol !== 'https:') {
    throw new SsrfError('Se requiere HTTPS en producción');
  }

  const hostname = urlObj.hostname; // URL API ya quita los corchetes de IPv6

  if (net.isIPv4(hostname) || net.isIPv6(hostname)) {
    checkIp(hostname);
    return;
  }

  // Resolución DNS; comprobamos todas las IPs para evitar DNS rebinding
  const ips4 = await resolve4(hostname).catch(() => [] as string[]);
  const ips6 = await resolve6(hostname).catch(() => [] as string[]);
  const all  = [...ips4, ...ips6];

  if (all.length === 0) {
    throw new SsrfError(`No se pudo resolver el host: ${hostname}`);
  }

  for (const ip of all) checkIp(ip);
}

export function computeWebhookSignature(payload: unknown, secret: string): string {
  const body = JSON.stringify(payload);
  return 'sha256=' + createHmac('sha256', secret).update(body).digest('hex');
}

export async function sendWebhook(
  url:     string,
  secret:  string,
  payload: Record<string, unknown>,
): Promise<void> {
  await checkSsrf(url);

  const body       = JSON.stringify(payload);
  const sig        = computeWebhookSignature(payload, secret);
  const controller = new AbortController();
  const timer      = setTimeout(() => controller.abort(), 5000);

  try {
    const resp = await fetch(url, {
      method:   'POST',
      headers: {
        'Content-Type':        'application/json',
        'X-Guaitiq-Signature': sig,
        'User-Agent':          'GuaitiqWebhook/1',
      },
      body,
      signal:   controller.signal,
      redirect: 'error',
    });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status} ${resp.statusText}`);
    }
  } finally {
    clearTimeout(timer);
  }
}

// Preparado para "Enviar prueba" (parte 6, Ajustes → Alertas)
export async function sendTestWebhook(url: string, secret: string): Promise<void> {
  await sendWebhook(url, secret, {
    event:     'webhook.test',
    message:   'Prueba de webhook de Guaitiq',
    timestamp: new Date().toISOString(),
  });
}
