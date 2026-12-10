/**
 * Rellena physical_disk_registry y disk_daily_readings a partir de los
 * daily_reports ya guardados.  Idempotente: ON CONFLICT DO NOTHING / DO UPDATE.
 *
 * Uso (tras aplicar la migración 0008):
 *   npm run backfill:disks
 */
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq, and, asc, sql as dsql } from 'drizzle-orm';
import * as schema from '../src/db/schema.js';
import {
  normalizeSerial,
  normalizeModel,
  normalizeMeasuredValue,
  isGenericSerial,
  parseJsonbArray,
} from '../src/lib/disk-identity.js';
import type { MeasuredValue } from '../src/lib/disk-identity.js';

const pgClient = postgres(process.env.DATABASE_URL!);
const db       = drizzle(pgClient, { schema });

type DiskPayload = {
  serial?:                    string;
  serial_windows?:            string;
  nvme_model?:                string;
  model?:                     string;
  health?:                    string;
  predict_failure?:           boolean;
  temperature_c?:             MeasuredValue;
  wear_pct?:                  MeasuredValue;
  power_on_hours?:            MeasuredValue;
  power_cycles?:              MeasuredValue;
  available_spare?:           MeasuredValue;
  available_spare_threshold?: MeasuredValue;
  critical_warning?:          MeasuredValue;
  unsafe_shutdowns?:          MeasuredValue;
  media_errors?:              MeasuredValue;
  data_units_read_gb?:        MeasuredValue;
  data_units_written_gb?:     MeasuredValue;
  smart_source?:              string;
};

async function upsertRegistry(
  orgId:         string,
  devId:         string,
  serial:        string | null,
  serialWindows: string | null,
  model:         string | null,
  seenAt:        Date,
): Promise<string | null> {
  if (serial === null && serialWindows === null) return null;

  // Buscar por serial real
  if (serial !== null) {
    const existing = await db
      .select({ id: schema.physicalDiskRegistry.id })
      .from(schema.physicalDiskRegistry)
      .where(and(
        eq(schema.physicalDiskRegistry.organizationId, orgId),
        eq(schema.physicalDiskRegistry.serial, serial),
      ))
      .limit(1);

    if (existing.length > 0) {
      await db.update(schema.physicalDiskRegistry)
        .set({
          lastSeenAt:   seenAt,
          deviceId:     devId,
          serialWindows: dsql`COALESCE(serial_windows, ${serialWindows})`,
        })
        .where(eq(schema.physicalDiskRegistry.id, existing[0].id));
      return existing[0].id;
    }

    // Fusión: existe provisional (solo serial_windows, sin serial)?
    if (serialWindows !== null) {
      const prov = await db
        .select({ id: schema.physicalDiskRegistry.id })
        .from(schema.physicalDiskRegistry)
        .where(and(
          eq(schema.physicalDiskRegistry.organizationId, orgId),
          eq(schema.physicalDiskRegistry.serialWindows, serialWindows),
          dsql`${schema.physicalDiskRegistry.serial} IS NULL`,
        ))
        .limit(1);

      if (prov.length > 0) {
        await db.update(schema.physicalDiskRegistry)
          .set({ serial: serial, lastSeenAt: seenAt, deviceId: devId })
          .where(eq(schema.physicalDiskRegistry.id, prov[0].id));
        return prov[0].id;
      }
    }
  }

  // Buscar por serial_windows
  if (serialWindows !== null) {
    const existing = await db
      .select({ id: schema.physicalDiskRegistry.id })
      .from(schema.physicalDiskRegistry)
      .where(and(
        eq(schema.physicalDiskRegistry.organizationId, orgId),
        eq(schema.physicalDiskRegistry.serialWindows, serialWindows),
      ))
      .limit(1);

    if (existing.length > 0) {
      await db.update(schema.physicalDiskRegistry)
        .set({
          lastSeenAt: seenAt,
          deviceId:   devId,
          serial:     dsql`COALESCE(serial, ${serial})`,
        })
        .where(eq(schema.physicalDiskRegistry.id, existing[0].id));
      return existing[0].id;
    }
  }

  // Insertar nuevo
  const inserted = await db.insert(schema.physicalDiskRegistry)
    .values({
      organizationId: orgId,
      deviceId:       devId,
      serial,
      serialWindows,
      model,
      firstSeenAt: seenAt,
      lastSeenAt:  seenAt,
    })
    .onConflictDoNothing()
    .returning({ id: schema.physicalDiskRegistry.id });

  if (inserted.length > 0) return inserted[0].id;

  // Conflict (carrera): leer id
  if (serial !== null) {
    const r = await db.select({ id: schema.physicalDiskRegistry.id })
      .from(schema.physicalDiskRegistry)
      .where(and(
        eq(schema.physicalDiskRegistry.organizationId, orgId),
        eq(schema.physicalDiskRegistry.serial, serial),
      ))
      .limit(1);
    if (r.length > 0) return r[0].id;
  }
  if (serialWindows !== null) {
    const r = await db.select({ id: schema.physicalDiskRegistry.id })
      .from(schema.physicalDiskRegistry)
      .where(and(
        eq(schema.physicalDiskRegistry.organizationId, orgId),
        eq(schema.physicalDiskRegistry.serialWindows, serialWindows),
      ))
      .limit(1);
    if (r.length > 0) return r[0].id;
  }
  return null;
}

async function main() {
  console.log('Leyendo daily_reports ordenados por collected_at…');

  const rows = await db
    .select({
      id:             schema.dailyReports.id,
      deviceId:       schema.dailyReports.deviceId,
      organizationId: schema.dailyReports.organizationId,
      collectedAt:    schema.dailyReports.collectedAt,
      physicalDisks:  schema.dailyReports.physicalDisks,
    })
    .from(schema.dailyReports)
    .orderBy(asc(schema.dailyReports.collectedAt));

  console.log(`  ${rows.length} daily_reports a procesar`);

  let skipped = 0; let processed = 0;

  for (const row of rows) {
    const disks = parseJsonbArray(row.physicalDisks) as DiskPayload[];
    if (disks.length === 0) continue;

    const collectedDate = row.collectedAt.toISOString().slice(0, 10);

    for (const d of disks) {
      const serial        = normalizeSerial(d.serial);
      const serialWindows = isGenericSerial(d.serial_windows) ? null : d.serial_windows?.trim() ?? null;
      const model         = normalizeModel(d.nvme_model ?? d.model);

      if (serial === null && serialWindows === null) {
        // Determinar motivo exacto para diagnóstico
        const rawSerial    = (d.serial    ?? null) as string | null;
        const rawSerialWin = (d.serial_windows ?? null) as string | null;
        let why: string;
        if (rawSerial === null && rawSerialWin === null) {
          why = 'campo ausente en payload';
        } else if (rawSerial !== null && rawSerialWin !== null) {
          why = `ambos genéricos (serial="${rawSerial?.slice(0,8) ?? ''}…", serial_windows="${rawSerialWin?.slice(0,8) ?? ''}…")`;
        } else if (rawSerial !== null) {
          why = `serial genérico ("${rawSerial.slice(0,8)}…"), serial_windows ausente`;
        } else {
          why = `serial ausente, serial_windows genérico ("${rawSerialWin!.slice(0,8)}…")`;
        }
        console.warn(`  ⚠  daily ${row.id.slice(0, 8)} | ${collectedDate}: disco ${skipped + 1} omitido — ${why}`);
        skipped++;
        continue;
      }

      const registryId = await upsertRegistry(
        row.organizationId,
        row.deviceId,
        serial,
        serialWindows,
        model,
        row.collectedAt,
      );
      if (!registryId) { skipped++; continue; }

      await db.insert(schema.diskDailyReadings).values({
        registryId,
        deviceId:               row.deviceId,
        organizationId:         row.organizationId,
        collectedDate,
        health:                  d.health ?? null,
        predictFailure:          d.predict_failure ?? null,
        temperatureC:            d.temperature_c             ? normalizeMeasuredValue('temperature_c',             d.temperature_c)             : null,
        wearPct:                 d.wear_pct                  ? normalizeMeasuredValue('wear_pct',                  d.wear_pct)                  : null,
        powerOnHours:            d.power_on_hours            ? normalizeMeasuredValue('power_on_hours',            d.power_on_hours)            : null,
        powerCycles:             d.power_cycles              ? normalizeMeasuredValue('power_cycles',              d.power_cycles)              : null,
        availableSpare:          d.available_spare           ? normalizeMeasuredValue('available_spare',           d.available_spare)           : null,
        availableSpareThreshold: d.available_spare_threshold ? normalizeMeasuredValue('available_spare_threshold', d.available_spare_threshold) : null,
        criticalWarning:         d.critical_warning          ? normalizeMeasuredValue('critical_warning',          d.critical_warning)          : null,
        unsafeShutdowns:         d.unsafe_shutdowns          ? normalizeMeasuredValue('unsafe_shutdowns',          d.unsafe_shutdowns)          : null,
        mediaErrors:             d.media_errors              ? normalizeMeasuredValue('media_errors',              d.media_errors)              : null,
        dataUnitsReadGb:         d.data_units_read_gb        ? normalizeMeasuredValue('data_units_read_gb',        d.data_units_read_gb)        : null,
        dataUnitsWrittenGb:      d.data_units_written_gb     ? normalizeMeasuredValue('data_units_written_gb',     d.data_units_written_gb)     : null,
        smartSource:             d.smart_source ?? null,
      }).onConflictDoUpdate({
        target: [schema.diskDailyReadings.registryId, schema.diskDailyReadings.collectedDate],
        set: {
          health:                  dsql`excluded.health`,
          predictFailure:          dsql`excluded.predict_failure`,
          temperatureC:            dsql`excluded.temperature_c`,
          wearPct:                 dsql`excluded.wear_pct`,
          powerOnHours:            dsql`excluded.power_on_hours`,
          powerCycles:             dsql`excluded.power_cycles`,
          availableSpare:          dsql`excluded.available_spare`,
          availableSpareThreshold: dsql`excluded.available_spare_threshold`,
          criticalWarning:         dsql`excluded.critical_warning`,
          unsafeShutdowns:         dsql`excluded.unsafe_shutdowns`,
          mediaErrors:             dsql`excluded.media_errors`,
          dataUnitsReadGb:         dsql`excluded.data_units_read_gb`,
          dataUnitsWrittenGb:      dsql`excluded.data_units_written_gb`,
          smartSource:             dsql`excluded.smart_source`,
        },
      });

      processed++;
    }
  }

  console.log(`\n✅  Backfill completado:`);
  console.log(`    registros procesados: ${processed}`);
  console.log(`    omitidos (sin serial): ${skipped}`);

  await pgClient.end();
}

main().catch(err => {
  console.error('Error:', err);
  process.exit(1);
});
