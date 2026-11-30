import { type NextRequest } from 'next/server';

/**
 * Devuelve la IP real del cliente.
 * Solo lee X-Forwarded-For si TRUST_PROXY=1 o TRUST_PROXY=true,
 * para evitar que un cliente externo falsifique su IP.
 */
export function getClientIp(req: NextRequest): string | null {
  const trusted = process.env.TRUST_PROXY === '1' || process.env.TRUST_PROXY === 'true';
  if (trusted) {
    const fwd = req.headers.get('x-forwarded-for');
    if (fwd) return fwd.split(',')[0].trim();
  }
  return null;
}

/**
 * Devuelve null si la IP es de loopback, privada o link-local.
 * Se usa para guardar solo IPs públicas reales en la BD.
 */
export function publicIpOrNull(ip: string | null): string | null {
  if (!ip) return null;
  const s = ip.trim();

  // IPv6 loopback y link-local
  if (s === '::1') return null;
  if (s.toLowerCase().startsWith('fe80:')) return null;
  if (s.toLowerCase().startsWith('fc') || s.toLowerCase().startsWith('fd')) return null;

  // IPv4-mapped IPv6 (::ffff:x.x.x.x) → extraer la parte IPv4
  const v4mapped = s.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  const v4 = v4mapped ? v4mapped[1] : (s.includes(':') ? null : s);

  if (v4) {
    const parts = v4.split('.').map(Number);
    if (parts.length !== 4 || parts.some(p => isNaN(p) || p < 0 || p > 255)) return null;
    const [a, b] = parts;
    if (a === 127) return null;                        // loopback
    if (a === 10)  return null;                        // RFC1918 10/8
    if (a === 172 && b >= 16 && b <= 31) return null;  // RFC1918 172.16-31/12
    if (a === 192 && b === 168) return null;            // RFC1918 192.168/16
    if (a === 169 && b === 254) return null;            // link-local
    if (a === 0)   return null;                        // 0.0.0.0/8
  }

  return s;
}
