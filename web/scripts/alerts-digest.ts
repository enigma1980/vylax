/**
 * Desarrollo: encola resúmenes diarios de alerta y procesa la bandeja de salida.
 *
 * Uso: npm run alerts:digest
 *      npm run alerts:digest -- --force   (omite la comprobación de "ya enviado hoy")
 *
 * --force solo funciona fuera de producción.
 */
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../src/db/schema';
import { enqueueDigests } from '../src/lib/alert-outbox';
import { processOutbox } from '../src/lib/alert-outbox';

const force = process.argv.includes('--force') || process.argv.includes('--forzar');

async function main() {
  if (force && process.env.NODE_ENV === 'production') {
    console.error('ERROR: --force no está permitido en producción.');
    process.exit(1);
  }

  const sql = postgres(process.env.DATABASE_URL!, { max: 2 });
  const db  = drizzle(sql, { schema });
  const now = new Date();

  console.log(`\n=== alerts:digest ${now.toISOString()}${force ? ' [--force]' : ''} ===\n`);

  const enqueued = await enqueueDigests(db, now, { forceAll: force });
  console.log(`  Resúmenes encolados: ${enqueued}\n`);

  if (enqueued > 0 || force) {
    console.log('=== alerts:outbox ===');
    const outbox = await processOutbox(db, now);
    console.log(`  procesadas=${outbox.processed}  enviadas=${outbox.sent}  fallidas=${outbox.failed}\n`);
  }

  await sql.end();
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
