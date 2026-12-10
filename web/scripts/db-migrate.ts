/**
 * Diagnóstico de migraciones + aplicación directa con drizzle-orm/migrator.
 * Bypasa drizzle-kit y lee __drizzle_migrations directamente.
 *
 * Uso: npm run db:migrate-direct
 *
 * Imprime:
 *  1. ¿Existe physical_disk_registry?
 *  2. Filas en drizzle.__drizzle_migrations (hash + created_at)
 *  3. Comparación con journal (_journal.json)
 *  4. Resultado de migrate() — imprime el error real si falla
 */
import path from 'path';
import { fileURLToPath } from 'url';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_FOLDER = path.join(__dirname, '../src/db/migrations');

const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
const db  = drizzle(sql);

async function main() {
  console.log('=== DIAGNÓSTICO DE MIGRACIONES ===\n');

  // 1. ¿Existe physical_disk_registry?
  const tableCheck = await sql<{ exists: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name   = 'physical_disk_registry'
    ) AS exists
  `;
  console.log(`1. physical_disk_registry existe: ${tableCheck[0].exists}`);

  // 2. Leer __drizzle_migrations (puede estar en schema "drizzle" o "public")
  let migsRows: { hash: string; created_at: string }[] = [];
  for (const schema of ['drizzle', 'public']) {
    try {
      const rows = await sql<{ hash: string; created_at: string }[]>`
        SELECT hash, created_at::text
        FROM   ${sql.unsafe(`"${schema}"."__drizzle_migrations"`)}
        ORDER  BY created_at
      `;
      console.log(`\n2. Schema "${schema}".__drizzle_migrations: ${rows.length} filas`);
      rows.forEach((r, i) => {
        const hash = r.hash.slice(0, 16) + '…';
        console.log(`   [${i}] created_at=${r.created_at}  hash=${hash}`);
      });
      migsRows = rows;
      break;
    } catch {
      // schema no existe o tabla no existe — probar el siguiente
    }
  }

  if (migsRows.length === 0) {
    console.log('\n   ⚠  No se encontró __drizzle_migrations en ningún schema.');
  }

  // 3. Leer journal y comparar
  const { readFile } = await import('fs/promises');
  const journal = JSON.parse(
    await readFile(path.join(MIGRATIONS_FOLDER, 'meta/_journal.json'), 'utf8'),
  ) as { entries: { idx: number; tag: string; when: number }[] };

  console.log(`\n3. Entradas en journal: ${journal.entries.length}`);
  const appliedCount = migsRows.length;
  journal.entries.forEach(e => {
    const applied = e.idx < appliedCount ? '✔' : '✘ PENDIENTE';
    console.log(`   [${e.idx}] ${e.tag}  when=${e.when}  ${applied}`);
  });

  // 4. Aplicar con drizzle-orm/migrator
  console.log('\n4. Ejecutando migrate()…\n');
  try {
    await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
    console.log('\n✅  migrate() completado sin errores.');
  } catch (err) {
    console.error('\n❌  migrate() falló con el error:');
    console.error(err);
    process.exit(1);
  }

  // 5. Verificar de nuevo
  const tableCheck2 = await sql<{ exists: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name   = 'physical_disk_registry'
    ) AS exists
  `;
  console.log(`\n5. physical_disk_registry existe ahora: ${tableCheck2[0].exists}`);

  await sql.end();
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
