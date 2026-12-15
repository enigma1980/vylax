import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { z } from 'zod';
import { db } from '@/db';
import { invitationTokens, users, userOrganizations, auditLog, sessions } from '@/db/schema';
import { eq, and } from 'drizzle-orm';
import { sha256hex, encryptValue, decryptValue } from '@/lib/crypto';
import { hashPassword, verifyPassword, getDummyHash } from '@/lib/auth/argon2';
import { createPartialSession, upgradeToFull, SESSION_COOKIE, hashToken } from '@/lib/auth/session';
import { decryptTotpSecret, verifyTotpCode, consumeRecoveryCode } from '@/lib/auth/totp';

// ---------------------------------------------------------------------------
// Helpers: cookie de invitación pendiente (válida 10 min, cifrada AES-256-GCM)
// ---------------------------------------------------------------------------
const PI_COOKIE  = 'pi_tok';
const PI_TTL_MS  = 10 * 60 * 1000;
const TERMS_VER  = '1.0';

function encodePiCookie(invId: string, userId: string): string {
  return encryptValue(JSON.stringify({ invId, userId, iat: Date.now() }));
}

function decodePiCookie(val: string): { invId: string; userId: string } | null {
  try {
    const obj = JSON.parse(decryptValue(val)) as { invId: string; userId: string; iat: number };
    if (Date.now() - obj.iat > PI_TTL_MS) return null;
    return { invId: obj.invId, userId: obj.userId };
  } catch { return null; }
}

function cookieOpts(secure: boolean, maxAge = 600) {
  return { httpOnly: true, secure, sameSite: 'strict' as const, path: '/', maxAge };
}

function getIp(req: NextRequest) {
  if (process.env.TRUST_PROXY === 'true') {
    const fwd = req.headers.get('x-forwarded-for');
    if (fwd) return fwd.split(',')[0].trim();
  }
  return req.headers.get('x-real-ip') ?? null;
}

// ---------------------------------------------------------------------------
// Validación del token de invitación (reutilizado en varios pasos)
// ---------------------------------------------------------------------------
async function loadValidInvitation(token: string) {
  const inv = await db.query.invitationTokens.findFirst({
    where: eq(invitationTokens.tokenHash, sha256hex(token)),
  });
  if (!inv || inv.usedAt || inv.revokedAt || inv.expiresAt < new Date()) return null;
  return inv;
}

// ---------------------------------------------------------------------------
// Schemas Zod
// ---------------------------------------------------------------------------
const stepNewSchema = z.object({
  step:        z.literal('new'),
  token:       z.string().length(64),
  name:        z.string().min(1).max(120).trim(),
  password:    z.string().min(12, 'La contraseña debe tener al menos 12 caracteres.'),
  acceptTerms: z.literal(true, { error: 'Debes aceptar las condiciones.' }),
});

const stepPasswordSchema = z.object({
  step:     z.literal('password'),
  token:    z.string().length(64),
  password: z.string().min(1),
});

const stepTotpSchema = z.object({
  step: z.literal('totp'),
  code: z.string().min(6).max(10),
});

const bodySchema = z.discriminatedUnion('step', [stepNewSchema, stepPasswordSchema, stepTotpSchema]);

// ---------------------------------------------------------------------------
// POST /api/activar — punto de entrada para los tres pasos de activación
// ---------------------------------------------------------------------------
export async function POST(req: NextRequest) {
  const secure    = process.env.NODE_ENV === 'production';
  const ip        = getIp(req);
  const userAgent = req.headers.get('user-agent');

  let raw: unknown;
  try { raw = await req.json(); } catch { return NextResponse.json({ error: 'Body inválido' }, { status: 400 }); }

  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) {
    const msg = parsed.error.issues[0]?.message ?? 'Datos incorrectos';
    return NextResponse.json({ error: msg }, { status: 400 });
  }

  const body = parsed.data;

  // =========================================================================
  // PASO: 'new' — nuevo usuario
  // =========================================================================
  if (body.step === 'new') {
    const inv = await loadValidInvitation(body.token);
    if (!inv) return NextResponse.json({ error: 'Invitación no válida, caducada o ya usada.' }, { status: 404 });

    // Verificar que el usuario NO existe ya (doble seguridad)
    const existing = await db.query.users.findFirst({ where: eq(users.email, inv.email) });
    if (existing) return NextResponse.json({ error: 'Ya existe una cuenta con ese correo. Usa el flujo de inicio de sesión.' }, { status: 409 });

    // Verificar que no hay miembro duplicado (edge case)
    const passwordHash = await hashPassword(body.password);
    const now = new Date();

    const [newUser] = await db.transaction(async tx => {
      const inserted = await tx.insert(users).values({
        email:                inv.email,
        passwordHash,
        name:                 body.name,
        termsAcceptedVersion: TERMS_VER,
        termsAcceptedAt:      now,
      }).returning();

      await tx.insert(userOrganizations).values({
        userId: inserted[0].id,
        orgId:  inv.orgId,
        role:   inv.role,
      });

      await tx.update(invitationTokens).set({
        usedAt:        now,
        usedByUserId:  inserted[0].id,
      }).where(eq(invitationTokens.id, inv.id));

      await tx.insert(auditLog).values({
        userId: inserted[0].id,
        orgId:  inv.orgId,
        event:  'invitation_accepted_new',
        ip, userAgent,
        metadata: { invId: inv.id, role: inv.role },
      });

      return inserted;
    });

    // Sesión parcial (aún sin MFA): irá a /login/configurar-2fa
    const { token: sessToken, expiresAt } = await createPartialSession(newUser.id, ip, userAgent);
    const cookieStore = await cookies();
    cookieStore.set(SESSION_COOKIE, sessToken, { ...cookieOpts(secure), maxAge: undefined, expires: expiresAt });

    return NextResponse.json({ next: '/login/configurar-2fa' });
  }

  // =========================================================================
  // PASO: 'password' — usuario existente, verificación de contraseña
  // =========================================================================
  if (body.step === 'password') {
    const inv = await loadValidInvitation(body.token);
    if (!inv) return NextResponse.json({ error: 'Invitación no válida, caducada o ya usada.' }, { status: 404 });

    const user = await db.query.users.findFirst({ where: eq(users.email, inv.email) });

    // Timing-safe: si el usuario no existe, igualamos tiempos pero devolvemos error genérico
    if (!user) {
      await verifyPassword(await getDummyHash(), body.password).catch(() => {});
      return NextResponse.json({ error: 'Credenciales incorrectas.' }, { status: 401 });
    }

    const now = new Date();

    // Comprobar bloqueo
    if (user.passwordLockedUntil && user.passwordLockedUntil > now) {
      await db.insert(auditLog).values({ userId: user.id, event: 'login_failed', ip, userAgent, metadata: { reason: 'locked', ctx: 'activar' } });
      return NextResponse.json({ error: 'Cuenta bloqueada temporalmente. Inténtalo de nuevo en 15 minutos.' }, { status: 429 });
    }

    const valid = await verifyPassword(user.passwordHash, body.password).catch(() => false);

    if (!valid) {
      const attempts = user.passwordAttempts + 1;
      const lock     = attempts >= 5;
      await db.update(users).set({
        passwordAttempts:    attempts,
        passwordLockedUntil: lock ? new Date(now.getTime() + 15 * 60 * 1000) : null,
        updatedAt:           now,
      }).where(eq(users.id, user.id));
      await db.insert(auditLog).values({ userId: user.id, event: lock ? 'lockout' : 'login_failed', ip, userAgent, metadata: { ctx: 'activar' } });
      if (lock) return NextResponse.json({ error: 'Demasiados intentos. Cuenta bloqueada 15 minutos.' }, { status: 429 });
      return NextResponse.json({ error: 'Credenciales incorrectas.' }, { status: 401 });
    }

    // Contraseña correcta: resetear intentos
    await db.update(users).set({ passwordAttempts: 0, updatedAt: now }).where(eq(users.id, user.id));

    // Verificar que no es ya miembro
    const membership = await db.query.userOrganizations.findFirst({
      where: and(eq(userOrganizations.userId, user.id), eq(userOrganizations.orgId, inv.orgId)),
    });
    if (membership) return NextResponse.json({ error: 'Ya eres miembro de esta organización.' }, { status: 409 });

    // Sesión parcial + cookie pi_tok
    const { token: sessToken, expiresAt } = await createPartialSession(user.id, ip, userAgent);
    const piVal = encodePiCookie(inv.id, user.id);

    const cookieStore = await cookies();
    cookieStore.set(SESSION_COOKIE, sessToken, { ...cookieOpts(secure), maxAge: undefined, expires: expiresAt });
    cookieStore.set(PI_COOKIE, piVal, cookieOpts(secure));

    // ¿Tiene 2FA configurado?
    const hasMfa = !!user.twoFaMethod;
    return NextResponse.json({ next: hasMfa ? 'totp' : '/login/configurar-2fa' });
  }

  // =========================================================================
  // PASO: 'totp' — usuario existente, verificación TOTP + aceptar invitación
  // =========================================================================
  if (body.step === 'totp') {
    const cookieStore = await cookies();
    const sessToken   = cookieStore.get(SESSION_COOKIE)?.value;
    const piVal       = cookieStore.get(PI_COOKIE)?.value;

    if (!sessToken || !piVal) return NextResponse.json({ error: 'Sesión caducada. Vuelve a introducir tu contraseña.' }, { status: 401 });

    const piData = decodePiCookie(piVal);
    if (!piData) return NextResponse.json({ error: 'Sesión caducada. Vuelve a introducir tu contraseña.' }, { status: 401 });

    const session = await db.query.sessions.findFirst({ where: eq(sessions.tokenHash, hashToken(sessToken)) });
    if (!session || session.mfaVerifiedAt || session.userId !== piData.userId) {
      return NextResponse.json({ error: 'Sesión inválida.' }, { status: 401 });
    }
    if (Date.now() - session.createdAt.getTime() > 10 * 60 * 1000) {
      return NextResponse.json({ error: 'Sesión caducada. Vuelve a introducir tu contraseña.' }, { status: 401 });
    }

    // Cargar invitación
    const inv = await db.query.invitationTokens.findFirst({ where: eq(invitationTokens.id, piData.invId) });
    if (!inv || inv.usedAt || inv.revokedAt || inv.expiresAt < new Date()) {
      return NextResponse.json({ error: 'La invitación ya no es válida.' }, { status: 410 });
    }

    // Cargar usuario
    const user = await db.query.users.findFirst({ where: eq(users.id, piData.userId) });
    if (!user) return NextResponse.json({ error: 'Usuario no encontrado.' }, { status: 404 });

    const MAX_TOTP_ATTEMPTS = 5;
    let valid = false;

    if (user.twoFaMethod === 'totp' && user.totpSecretEncrypted) {
      const base32 = decryptTotpSecret(user.totpSecretEncrypted);
      const result = verifyTotpCode(base32, body.code, user.totpLastStep);
      if (result.valid) {
        await db.update(users).set({ totpLastStep: result.step, emailCodeAttempts: 0 }).where(eq(users.id, user.id));
        valid = true;
      } else {
        // Intentar como código de recuperación
        const hashes = (user.recoveryCodes as string[] | null) ?? [];
        const idx = await consumeRecoveryCode(hashes, body.code);
        if (idx >= 0) {
          await db.update(users).set({ recoveryCodes: hashes.filter((_, i) => i !== idx), emailCodeAttempts: 0 }).where(eq(users.id, user.id));
          valid = true;
        }
      }
    } else if (user.twoFaMethod === 'email') {
      return NextResponse.json({ error: 'Tu cuenta usa verificación por correo. Inicia sesión desde la página principal y luego acepta la invitación.' }, { status: 400 });
    }

    if (!valid) {
      const newAttempts = (user.emailCodeAttempts ?? 0) + 1;
      await db.update(users).set({ emailCodeAttempts: newAttempts }).where(eq(users.id, user.id));
      if (newAttempts >= MAX_TOTP_ATTEMPTS) {
        await db.delete(sessions).where(eq(sessions.id, session.id));
        cookieStore.delete(PI_COOKIE);
        await db.insert(auditLog).values({ userId: user.id, event: '2fa_failed', ip, userAgent, metadata: { reason: 'too_many_attempts', ctx: 'activar' } });
        return NextResponse.json({ error: 'Demasiados intentos incorrectos. Vuelve a iniciar el proceso.' }, { status: 429 });
      }
      await db.insert(auditLog).values({ userId: user.id, event: '2fa_failed', ip, userAgent, metadata: { ctx: 'activar' } });
      return NextResponse.json({ error: 'Código TOTP incorrecto.' }, { status: 401 });
    }

    // Aceptar invitación: añadir a org y marcar como usada
    const now = new Date();
    await db.transaction(async tx => {
      await tx.insert(userOrganizations).values({ userId: user.id, orgId: inv.orgId, role: inv.role });
      await tx.update(invitationTokens).set({ usedAt: now, usedByUserId: user.id }).where(eq(invitationTokens.id, inv.id));
      await tx.insert(auditLog).values({
        userId: user.id, orgId: inv.orgId,
        event: 'invitation_accepted_existing', ip, userAgent,
        metadata: { invId: inv.id, role: inv.role },
      });
    });

    // Sesión completa con la org de la invitación
    await upgradeToFull(session.id, inv.orgId);
    cookieStore.delete(PI_COOKIE);

    // Si tiene más de una org ahora → elegir org; si solo una → ir a /
    const orgs = await db.query.userOrganizations.findMany({ where: eq(userOrganizations.userId, user.id) });
    const next = orgs.length === 1 ? '/' : '/login/organizacion';

    return NextResponse.json({ next });
  }

  return NextResponse.json({ error: 'Paso desconocido.' }, { status: 400 });
}
