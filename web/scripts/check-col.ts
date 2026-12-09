import { db } from '../src/db';
import { sql } from 'drizzle-orm';

async function main() {
  // Aplica las columnas si no existen
  await db.execute(sql`
    ALTER TABLE "devices"
      ADD COLUMN IF NOT EXISTS "enrolled_at" timestamp with time zone
  `);
  console.log('enrolled_at: OK');

  await db.execute(sql`
    ALTER TABLE "enrollment_tokens"
      ADD COLUMN IF NOT EXISTS "token_encrypted" text
  `);
  console.log('token_encrypted: OK');

  // Verificar
  const cols = await db.execute(sql`
    SELECT column_name FROM information_schema.columns
    WHERE table_name = 'enrollment_tokens' AND column_name = 'token_encrypted'
  `);
  console.log(cols.length ? 'VERIFICADO: columna token_encrypted existe' : 'ERROR: columna sigue sin existir');
  process.exit(0);
}
main();
