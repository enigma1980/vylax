/**
 * Desarrollo: evalúa las condiciones de alerta de todas las organizaciones.
 * En producción lo llama el timer de systemd al endpoint /api/internal/evaluate.
 *
 * Uso: npm run alerts:evaluate
 */
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../src/db/schema';
import { evaluateAllOrgs } from '../src/lib/alert-engine';
import { processOutbox } from '../src/lib/alert-outbox';

async function main() {
  const sql = postgres(process.env.DATABASE_URL!, { max: 2 });
  const db  = drizzle(sql, { schema });
  const now = new Date();

  console.log(`\n=== alerts:evaluate ${now.toISOString()} ===\n`);

  const results = await evaluateAllOrgs(db, now);

  for (const r of results) {
    if (r.lockSkipped) {
      console.log(`  [${r.orgId}] SKIP (otra instancia ejecutándose)`);
      continue;
    }
    console.log(
      `  [${r.orgId}]  equipos=${r.devices}` +
      `  abierta=${r.opened}  escalada=${r.escalated}  resuelta=${r.resolved}` +
      `  mantenimiento=${r.skipped}`,
    );
  }

  const totOpened   = results.reduce((s, r) => s + r.opened,   0);
  const totResolved = results.reduce((s, r) => s + r.resolved,  0);
  const totLock     = results.filter(r => r.lockSkipped).length;
  console.log(`\nResumen: ${results.length} orgs · ${totOpened} abiertas · ${totResolved} resueltas · ${totLock} bloqueadas\n`);

  console.log('=== alerts:outbox ===');
  const outbox = await processOutbox(db, now);
  console.log(`  procesadas=${outbox.processed}  enviadas=${outbox.sent}  fallidas=${outbox.failed}\n`);

  await sql.end();
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
