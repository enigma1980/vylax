/**
 * Diagnóstico de solo lectura: analiza daily_reports.physical_disks
 * usando las MISMAS funciones que processDaily y backfill:disks.
 * No muestra valores reales (solo categorías y nombres de campo).
 *
 * Uso: npm run diag:disk-serials
 */
import postgres from 'postgres';
import {
  isGenericSerial,
  normalizeSerial,
  parseJsonbArray,
} from '../src/lib/disk-identity.js';

const sql = postgres(process.env.DATABASE_URL!);

type PhysicalDisksValue = unknown; // lo que devuelve postgres.js para jsonb

function classifyRow(raw: PhysicalDisksValue): string {
  if (raw === null || raw === undefined) return 'null';
  if (typeof raw === 'string')           return 'string_json';   // JSONB guardado como texto
  if (!Array.isArray(raw))               return 'objeto_no_array';
  if (raw.length === 0)                  return 'array_vacío';
  return 'array_discos';
}

/** Decisión idéntica al backfill y a processDaily. */
function diskWouldBeSkipped(d: Record<string, unknown>): { skip: boolean; why: string } {
  const serial = normalizeSerial(d.serial as string | undefined);

  const rawWin = d.serial_windows as string | undefined;
  const serialWindows = isGenericSerial(rawWin) ? null : (rawWin?.trim() ?? null);

  if (serial !== null || serialWindows !== null) return { skip: false, why: '' };

  // Determinar motivo exacto
  const rawS = (d.serial as string | undefined) ?? null;
  const rawW = (d.serial_windows as string | undefined) ?? null;
  if (rawS === null && rawW === null)   return { skip: true, why: 'campo_ausente_en_payload' };
  if (rawS !== null && rawW !== null)   return { skip: true, why: 'ambos_genéricos' };
  if (rawS !== null)                    return { skip: true, why: 'serial_genérico_sin_win' };
  return { skip: true, why: 'serial_ausente_win_genérico' };
}

async function main() {
  // ── 1. Contar todas las filas por tipo de physical_disks ──────────────────
  const allRows = await sql<{ id: string; physical_disks: PhysicalDisksValue }[]>`
    SELECT id, physical_disks
    FROM   daily_reports
    ORDER  BY collected_at
  `;

  console.log(`\n=== daily_reports total: ${allRows.length} ===\n`);

  const byRowType: Record<string, number> = {};
  for (const row of allRows) {
    const t = classifyRow(row.physical_disks);
    byRowType[t] = (byRowType[t] ?? 0) + 1;
  }

  console.log('--- filas por tipo de physical_disks ---');
  for (const [t, n] of Object.entries(byRowType)) {
    console.log(`  ${t.padEnd(25)}: ${n}`);
  }

  // ── 2. Analizar discos (incluye string_json y array_discos) ─────────────
  // parseJsonbArray tolera string_json (doble codificación) igual que el backfill
  const diskRows = allRows.filter(r => {
    const t = classifyRow(r.physical_disks);
    return t === 'array_discos' || t === 'string_json';
  });
  console.log(`\n=== filas con discos analizables (array + string_json): ${diskRows.length} ===\n`);

  let totalDisks = 0;
  let wouldProcess = 0;
  let wouldSkip    = 0;
  const skipReasons: Record<string, number> = {};
  const fieldSets: Set<string>[] = [];

  // Para muestra: 1 disco por combinación (skip/no-skip × categoría serial)
  const samples: { label: string; fields: string[] }[] = [];
  const seenSamples = new Set<string>();

  for (const row of diskRows) {
    const disks = parseJsonbArray(row.physical_disks) as Record<string, unknown>[];
    for (const d of disks) {
      totalDisks++;
      const fields = new Set(Object.keys(d));
      fieldSets.push(fields);

      const { skip, why } = diskWouldBeSkipped(d);
      if (skip) {
        wouldSkip++;
        skipReasons[why] = (skipReasons[why] ?? 0) + 1;
      } else {
        wouldProcess++;
      }

      // Muestra de campos (1 por combinación skip×categoría-serial)
      const rawS = (d.serial as string | undefined) ?? null;
      const catS = isGenericSerial(rawS) ? (rawS === null ? 'ausente' : rawS.trim() === '' ? 'vacío' : 'genérico') : 'válido';
      const sampleKey = `${skip ? 'skip' : 'ok'}_serial_${catS}`;
      if (!seenSamples.has(sampleKey)) {
        seenSamples.add(sampleKey);
        const presentFields = Object.entries(d)
          .filter(([, v]) => v !== null && v !== undefined && v !== '')
          .map(([k]) => k)
          .sort();
        samples.push({ label: sampleKey, fields: presentFields });
      }
    }
  }

  console.log(`Total discos en arrays: ${totalDisks}`);
  console.log(`  → se procesarían: ${wouldProcess}`);
  console.log(`  → se saltarían:   ${wouldSkip}`);

  if (wouldSkip > 0) {
    console.log('\n--- motivos de salto (misma lógica que backfill y API) ---');
    for (const [r, n] of Object.entries(skipReasons)) {
      console.log(`  ${r.padEnd(35)}: ${n}`);
    }
  }

  if (fieldSets.length > 0) {
    const allFields = [...fieldSets.reduce((a, b) => {
      const r = new Set<string>();
      for (const k of a) if (b.has(k)) r.add(k);
      return r;
    })].sort();
    const anyField = [...new Set(fieldSets.flatMap(s => [...s]))].sort();

    console.log('\n--- campos presentes en TODOS los discos ---');
    console.log(' ', allFields.join(', ') || '(ninguno)');
    console.log('\n--- campos presentes en AL MENOS UN disco ---');
    console.log(' ', anyField.join(', ') || '(ninguno)');
  }

  console.log('\n--- muestra de campos por categoría ---');
  for (const { label, fields } of samples) {
    console.log(`  [${label}] → [${fields.join(', ')}]`);
  }

  // ── 3. Resumen de filas no-array ──────────────────────────────────────────
  const nonArray = allRows.filter(r => classifyRow(r.physical_disks) !== 'array_discos');
  if (nonArray.length > 0) {
    console.log(`\n=== filas sin array_discos: ${nonArray.length} ===`);
    // 1 ejemplo de cada tipo no-array: qué tipo y qué contiene (sin exponer valores)
    const shownTypes = new Set<string>();
    for (const row of nonArray) {
      const t = classifyRow(row.physical_disks);
      if (!shownTypes.has(t)) {
        shownTypes.add(t);
        let preview = t;
        if (typeof row.physical_disks === 'string') {
          // No mostrar el valor; solo longitud y si parece JSON array
          const s = row.physical_disks as string;
          preview = `string_json (${s.length} chars, empieza con '${s.slice(0, 1)}')`;
        } else if (typeof row.physical_disks === 'object' && row.physical_disks !== null) {
          preview = `objeto_no_array (claves: ${Object.keys(row.physical_disks as object).join(', ')})`;
        }
        console.log(`  ejemplo tipo=${t}: ${preview}`);
      }
    }
  }

  await sql.end();
}

main().catch(err => { console.error(err); process.exit(1); });
