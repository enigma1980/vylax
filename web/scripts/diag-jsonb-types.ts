/**
 * Auditoría de solo lectura: cuenta filas donde jsonb_typeof = 'string'
 * en todas las columnas JSONB relevantes de la base de datos.
 *
 * Uso: npm run diag:jsonb-types
 */
import postgres from 'postgres';

const sql = postgres(process.env.DATABASE_URL!);

const COLUMNS: Array<{ table: string; col: string }> = [
  { table: 'daily_reports',       col: 'physical_disks'   },
  { table: 'daily_reports',       col: 'windows_update'   },
  { table: 'device_current_state', col: 'physical_disks'  },
  { table: 'device_current_state', col: 'windows_update'  },
  { table: 'device_current_state', col: 'antivirus'       },
  { table: 'device_current_state', col: 'os_info'         },
  { table: 'device_current_state', col: 'volumes'         },
  { table: 'device_current_state', col: 'services'        },
  { table: 'device_current_state', col: 'network'         },
  { table: 'inventory_snapshots',  col: 'physical_disks'  },
  { table: 'inventory_snapshots',  col: 'system_info'     },
  { table: 'inventory_snapshots',  col: 'cpu_info'        },
  { table: 'inventory_snapshots',  col: 'os_info'         },
  { table: 'agent_events',         col: 'data'            },
];

async function main() {
  console.log('\n=== Auditoría JSONB: filas con jsonb_typeof = \'string\' ===\n');
  console.log('tabla.columna'.padEnd(45) + '  total_no_null  string_json');
  console.log('-'.repeat(72));

  for (const { table, col } of COLUMNS) {
    try {
      const rows = await sql<{ total: string; string_count: string }[]>`
        SELECT
          count(*) FILTER (WHERE ${sql.unsafe(`"${col}"`)} IS NOT NULL)            AS total,
          count(*) FILTER (WHERE jsonb_typeof(${sql.unsafe(`"${col}"`)}) = 'string') AS string_count
        FROM ${sql.unsafe(`"${table}"`)}
      `;
      const { total, string_count } = rows[0];
      const marker = Number(string_count) > 0 ? ' ← PROBLEMA' : '';
      console.log(
        `${table}.${col}`.padEnd(45) +
        `  ${String(total).padStart(13)}  ${String(string_count).padStart(11)}${marker}`
      );
    } catch (err) {
      console.log(`${table}.${col}`.padEnd(45) + '  ERROR: ' + (err as Error).message.split('\n')[0]);
    }
  }

  console.log('\n✔ Auditoría completada.');
  await sql.end();
}

main().catch(err => { console.error(err); process.exit(1); });
