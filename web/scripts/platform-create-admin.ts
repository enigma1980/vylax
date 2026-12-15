/**
 * Crea la primera cuenta de administrador de plataforma en un servidor vacío.
 * El usuario tendrá is_platform_admin = true y NO pertenece a ninguna organización.
 * Uso: npm run platform:create-admin
 */
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq } from 'drizzle-orm';
import { hash } from '@node-rs/argon2';
import * as schema from '../src/db/schema';
import { askLine, askPassword, die } from './prompt';

const client = postgres(process.env.DATABASE_URL!);
const db = drizzle(client, { schema });

async function main() {
  console.log('\n── Crear administrador de plataforma ─────────────────────\n');

  const emailRaw = await askLine('Correo electrónico: ');
  const email = emailRaw.trim().toLowerCase();
  if (!email.includes('@')) die('Correo no válido.');

  const existing = await db.query.users.findFirst({ where: eq(schema.users.email, email) });
  if (existing) {
    if (existing.isPlatformAdmin) {
      die(`${email} ya es administrador de plataforma.`);
    }
    // Promover usuario existente
    console.log(`\nEl usuario ${email} ya existe. Se marcará como platform admin (contraseña no se toca).`);
    const confirm = await askLine('¿Continuar? (s/N): ');
    if (confirm.toLowerCase() !== 's') die('Cancelado.');

    await db.update(schema.users)
      .set({ isPlatformAdmin: true })
      .where(eq(schema.users.id, existing.id));

    await db.insert(schema.auditLog).values({
      userId:   existing.id,
      event:    'platform_admin_promoted',
      metadata: { source: 'cli' },
    });

    console.log(`\nOK  ${email} ahora es administrador de plataforma.`);
  } else {
    const nameRaw = await askLine('Nombre: ');
    const name = nameRaw.trim();
    if (!name) die('El nombre no puede estar vacío.');

    const password = await askPassword('Contraseña (sin eco, mín. 12 caracteres): ');
    if (password.length < 12) die('La contraseña debe tener al menos 12 caracteres.');
    const confirm = await askPassword('Confirmar contraseña: ');
    if (password !== confirm) die('Las contraseñas no coinciden.');

    const passwordHash = await hash(password);

    const [user] = await db
      .insert(schema.users)
      .values({ email, name, passwordHash, isPlatformAdmin: true })
      .returning({ id: schema.users.id });

    await db.insert(schema.auditLog).values({
      userId:   user.id,
      event:    'user_created',
      metadata: { source: 'cli', is_platform_admin: true },
    });

    console.log(`\nOK  Administrador de plataforma creado: ${email}`);
    console.log('    Ahora ejecuta npm run dev e inicia sesión para configurar el 2FA.');
  }

  console.log('\n───────────────────────────────────────────────────────────\n');
  await client.end();
}

main().catch((err) => { console.error('ERROR:', err); process.exit(1); });
