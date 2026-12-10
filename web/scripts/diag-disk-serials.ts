/**
 * Diagnóstico de solo lectura: clasifica seriales en daily_reports.physical_disks
 * SIN mostrar valores reales (solo nombres de campo y categorías).
 *
 * Uso: npm run diag:disk-serials
 */
import postgres from 'postgres';

const sql = postgres(process.env.DATABASE_URL!);

const GENERIC_RE = /^[0\-_. ]*$/;
const GENERIC_LITERALS = new Set(['to be filled', 'default string']);

function serialCategory(v: unknown): string {
  if (v === undefined || v === null) return 'ausente';
  if (typeof v !== 'string') return `tipo_inesperado(${typeof v})`;
  const t = v.trim();
  if (!t) return 'vacío';
  if (GENERIC_RE.test(t)) return 'genérico_ceros_guiones';
  if (GENERIC_LITERALS.has(t.toLowerCase())) return 'genérico_literal';
  return 'válido';
}

type DiskRow = Record<string, unknown>;

async function main() {
  const rows = await sql<{ id: string; physical_disks: DiskRow[] | null }[]>`
    SELECT id, physical_disks
    FROM   daily_reports
    WHERE  physical_disks IS NOT NULL
    ORDER  BY collected_at
  `;

  if (rows.length === 0) {
    console.log('No hay filas con physical_disks.');
    await sql.end();
    return;
  }

  console.log(`\n=== daily_reports con physical_disks: ${rows.length} filas ===\n`);

  // Contadores globales
  const catSerial:    Record<string, number> = {};
  const catSerialWin: Record<string, number> = {};
  const fieldSets: Set<string>[] = [];
  let totalDisks = 0;

  for (const row of rows) {
    const disks = Array.isArray(row.physical_disks) ? row.physical_disks : [];
    if (disks.length === 0) continue;

    for (const d of disks) {
      totalDisks++;

      // Categorizar serial y serial_windows
      const cs  = serialCategory(d.serial);
      const csw = serialCategory(d.serial_windows);
      catSerial[cs]    = (catSerial[cs]    ?? 0) + 1;
      catSerialWin[csw] = (catSerialWin[csw] ?? 0) + 1;

      // Recoger nombres de campo presentes
      const fields = new Set(Object.keys(d));
      fieldSets.push(fields);
    }
  }

  // Campos presentes en TODOS los discos
  const allFields = fieldSets.length > 0
    ? [...fieldSets.reduce((a, b) => { const r = new Set<string>(); for (const k of a) if (b.has(k)) r.add(k); return r; })]
    : [];

  // Campos presentes en AL MENOS UN disco
  const anyField = new Set<string>();
  for (const s of fieldSets) for (const k of s) anyField.add(k);

  console.log(`Total discos analizados: ${totalDisks}\n`);

  console.log('--- campo "serial" ---');
  for (const [cat, n] of Object.entries(catSerial)) {
    console.log(`  ${cat.padEnd(30)} : ${n}`);
  }

  console.log('\n--- campo "serial_windows" ---');
  for (const [cat, n] of Object.entries(catSerialWin)) {
    console.log(`  ${cat.padEnd(30)} : ${n}`);
  }

  console.log('\n--- campos presentes en TODOS los discos ---');
  console.log(' ', allFields.sort().join(', ') || '(ninguno)');

  console.log('\n--- campos presentes en AL MENOS UN disco ---');
  console.log(' ', [...anyField].sort().join(', ') || '(ninguno)');

  // Mostrar una muestra: para un disco de cada categoría, qué campos tienen valor no vacío
  console.log('\n--- muestra: 1 disco por categoría de serial (campo "serial") ---');
  const seen = new Set<string>();
  for (const row of rows) {
    const disks = Array.isArray(row.physical_disks) ? row.physical_disks : [];
    for (const d of disks) {
      const cs = serialCategory(d.serial);
      if (!seen.has(cs)) {
        seen.add(cs);
        const presentFields = Object.entries(d)
          .filter(([, v]) => v !== null && v !== undefined && v !== '')
          .map(([k]) => k);
        console.log(`  serial=${cs}: campos con valor → [${presentFields.sort().join(', ')}]`);
      }
    }
  }

  await sql.end();
}

main().catch(err => { console.error(err); process.exit(1); });
