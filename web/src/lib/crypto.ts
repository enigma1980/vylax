import { createHash, createCipheriv, createDecipheriv, randomBytes, timingSafeEqual } from 'crypto';

// ---------------------------------------------------------------------------
// Cifrado AES-256-GCM genérico (misma clave que TOTP: VYLAX_ENCRYPTION_KEY)
// Formato: iv(12) + authTag(16) + ciphertext → base64
// ---------------------------------------------------------------------------
function getEncKey(): Buffer {
  const hex = process.env.VYLAX_ENCRYPTION_KEY;
  if (!hex) throw new Error('VYLAX_ENCRYPTION_KEY no está configurada');
  const buf = Buffer.from(hex, 'hex');
  if (buf.length !== 32) throw new Error('VYLAX_ENCRYPTION_KEY debe tener 32 bytes (64 hex chars)');
  return buf;
}

export function encryptValue(value: string): string {
  const key = getEncKey();
  const iv  = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const enc    = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  const tag    = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString('base64');
}

export function decryptValue(encrypted: string): string {
  const key  = getEncKey();
  const data = Buffer.from(encrypted, 'base64');
  const iv   = data.subarray(0, 12);
  const tag  = data.subarray(12, 28);
  const enc  = data.subarray(28);
  const dec  = createDecipheriv('aes-256-gcm', key, iv);
  dec.setAuthTag(tag);
  return Buffer.concat([dec.update(enc), dec.final()]).toString('utf8');
}

export function sha256hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

/** Genera un token de alta: gq_enr_ + 24 bytes base64url */
export function generateEnrollmentToken(): string {
  return 'gq_enr_' + randomBytes(24).toString('base64url');
}

/** Genera una credencial de dispositivo: gq_sec_ + 32 bytes base64url */
export function generateDeviceSecret(): string {
  return 'gq_sec_' + randomBytes(32).toString('base64url');
}

/** Genera un token de invitación: 32 bytes hex (64 chars) */
export function generateInvitationToken(): string {
  return randomBytes(32).toString('hex');
}

/** Extrae los 8 primeros caracteres del token de invitación */
export function invitationTokenPrefix(token: string): string {
  return token.slice(0, 8);
}

/** Extrae los 8 primeros caracteres del token (después del prefijo de 7 chars) */
export function tokenPrefix(token: string): string {
  // token = "gq_enr_<base64url>" (o legado "vx_enr_<base64url>") → prefijo = chars 7..15
  return token.slice(7, 15);
}

/** Comparación en tiempo constante de dos hashes hex (mismo tamaño garantizado) */
export function safeCompareHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}
