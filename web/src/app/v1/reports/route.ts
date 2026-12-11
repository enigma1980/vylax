import { NextRequest, NextResponse } from 'next/server';
import { promisify } from 'util';
import { gunzip } from 'zlib';
import { db } from '@/db';
import {
  devices,
  deviceCurrentState,
  metrics5min,
  dailyReports,
  inventorySnapshots,
  agentEvents,
  physicalDiskRegistry,
  diskDailyReadings,
  batteryDailyReadings,
} from '@/db/schema';
import { eq, sql, desc, and, inArray, ne } from 'drizzle-orm';
import { authenticateDevice } from '@/lib/device-auth';
import { isUsbBus } from '@/lib/disk-verdict';
import { publicIpOrNull, getClientIp } from '@/lib/net-utils';
import {
  reportEnvelopeSchema,
  MetricsReport,
  StatusReport,
  DailyReport,
  InventoryReport,
  EventReport,
} from '@/validators/reports';
import {
  normalizeSerial,
  normalizeModel,
  normalizeMeasuredValue,
  isGenericSerial,
} from '@/lib/disk-identity';
import {
  normalizeBatteriesBlock,
  type BatteryItem,
} from '@/lib/battery-identity';

const gunzipAsync = promisify(gunzip);

async function readBody(req: NextRequest): Promise<unknown> {
  const encoding = req.headers.get('content-encoding');
  if (encoding === 'gzip') {
    const buf = Buffer.from(await req.arrayBuffer());
    const decompressed = await gunzipAsync(buf);
    return JSON.parse(decompressed.toString('utf8'));
  }
  return req.json();
}

// ---------------------------------------------------------------------------
// Procesadores por tipo de informe
// ---------------------------------------------------------------------------

async function processMetrics(deviceId: string, orgId: string, r: MetricsReport) {
  await db
    .insert(metrics5min)
    .values({
      deviceId,
      organizationId: orgId,
      periodStart:        new Date(r.period_start),
      periodEnd:          new Date(r.period_end),
      samples:            r.samples,
      cpuAvgPct:          r.cpu.avg_pct,
      cpuMaxPct:          r.cpu.max_pct,
      memoryUsedAvgPct:   r.memory.used_avg_pct,
      memoryUsedMaxPct:   r.memory.used_max_pct,
      ramTotalBytes:      r.memory.total_bytes,
      volumes:            r.volumes ?? null,
      services:           r.services ?? null,
      uptimeSecs:         r.uptime_seconds ?? null,     // campo real del agente
      agentCpuPct:        r.agent?.cpu_avg_pct ?? null, // campo real del agente
      agentMemBytes:      r.agent?.mem_bytes ?? null,
    })
    .onConflictDoNothing();

  await db
    .insert(deviceCurrentState)
    .values({
      deviceId,
      organizationId:   orgId,
      cpuAvgPct:        r.cpu.avg_pct,
      cpuMaxPct:        r.cpu.max_pct,
      memoryUsedAvgPct: r.memory.used_avg_pct,
      memoryUsedMaxPct: r.memory.used_max_pct,
      ramTotalBytes:    r.memory.total_bytes,
      volumes:          r.volumes ?? null,
      services:         r.services ?? null,
      uptimeSecs:       r.uptime_seconds ?? null,
      agentCpuPct:      r.agent?.cpu_avg_pct ?? null,
      agentMemBytes:    r.agent?.mem_bytes ?? null,
      lastMetricsAt:    new Date(r.period_end),
      lastReportAt:     new Date(),
      updatedAt:        new Date(),
    })
    .onConflictDoUpdate({
      target: deviceCurrentState.deviceId,
      set: {
        cpuAvgPct:        sql`excluded.cpu_avg_pct`,
        cpuMaxPct:        sql`excluded.cpu_max_pct`,
        memoryUsedAvgPct: sql`excluded.memory_used_avg_pct`,
        memoryUsedMaxPct: sql`excluded.memory_used_max_pct`,
        ramTotalBytes:    sql`excluded.ram_total_bytes`,
        volumes:          sql`excluded.volumes`,
        services:         sql`excluded.services`,
        uptimeSecs:       sql`excluded.uptime_secs`,
        agentCpuPct:      sql`excluded.agent_cpu_pct`,
        agentMemBytes:    sql`excluded.agent_mem_bytes`,
        lastMetricsAt:    sql`excluded.last_metrics_at`,
        lastReportAt:     sql`excluded.last_report_at`,
        updatedAt:        sql`excluded.updated_at`,
      },
    });
}

async function processStatus(
  deviceId: string,
  orgId: string,
  r: StatusReport,
  storedHash: string | null,
): Promise<boolean> {
  const hashChanged =
    r.inventory_hash != null && r.inventory_hash !== storedHash;

  await db
    .insert(deviceCurrentState)
    .values({
      deviceId,
      organizationId:       orgId,
      lastBootAt:           r.last_boot_at ? new Date(r.last_boot_at) : null,
      rebootPending:        r.reboot_pending ?? null,
      rebootPendingReasons: r.reboot_pending_reasons ?? null,
      antivirus:            r.antivirus ?? null,
      loggedOnUser:         r.logged_on_user ?? null,
      network:              r.network ?? null,
      meteredConnection:    r.metered_connection ?? null,
      onBattery:            r.on_battery ?? null,
      inventoryHash:        r.inventory_hash ?? null,
      lastStatusAt:         new Date(r.collected_at),
      lastReportAt:         new Date(),
      updatedAt:            new Date(),
    })
    .onConflictDoUpdate({
      target: deviceCurrentState.deviceId,
      set: {
        lastBootAt:           sql`excluded.last_boot_at`,
        rebootPending:        sql`excluded.reboot_pending`,
        rebootPendingReasons: sql`excluded.reboot_pending_reasons`,
        antivirus:            sql`excluded.antivirus`,
        loggedOnUser:         sql`excluded.logged_on_user`,
        network:              sql`excluded.network`,
        meteredConnection:    sql`excluded.metered_connection`,
        onBattery:            sql`excluded.on_battery`,
        inventoryHash:        sql`excluded.inventory_hash`,
        lastStatusAt:         sql`excluded.last_status_at`,
        lastReportAt:         sql`excluded.last_report_at`,
        updatedAt:            sql`excluded.updated_at`,
      },
    });

  return hashChanged;
}

// ---------------------------------------------------------------------------
// Normaliza un array de discos del payload diario
// ---------------------------------------------------------------------------
function normalizeDisks(
  disks: DailyReport['physical_disks'],
): NonNullable<DailyReport['physical_disks']> {
  if (!disks) return [];
  return disks.map(d => ({
    ...d,
    temperature_c:             normalizeMeasuredValue('temperature_c',             d.temperature_c) ?? undefined,
    wear_pct:                  normalizeMeasuredValue('wear_pct',                  d.wear_pct) ?? undefined,
    power_on_hours:            normalizeMeasuredValue('power_on_hours',            d.power_on_hours) ?? undefined,
    power_cycles:              normalizeMeasuredValue('power_cycles',              d.power_cycles) ?? undefined,
    available_spare:           normalizeMeasuredValue('available_spare',           d.available_spare) ?? undefined,
    available_spare_threshold: normalizeMeasuredValue('available_spare_threshold', d.available_spare_threshold) ?? undefined,
    critical_warning:          normalizeMeasuredValue('critical_warning',          d.critical_warning) ?? undefined,
    unsafe_shutdowns:          normalizeMeasuredValue('unsafe_shutdowns',          d.unsafe_shutdowns) ?? undefined,
    media_errors:              normalizeMeasuredValue('media_errors',              d.media_errors) ?? undefined,
    data_units_read_gb:        normalizeMeasuredValue('data_units_read_gb',        d.data_units_read_gb) ?? undefined,
    data_units_written_gb:     normalizeMeasuredValue('data_units_written_gb',     d.data_units_written_gb) ?? undefined,
  }));
}

// ---------------------------------------------------------------------------
// Upsert en physical_disk_registry; devuelve el id del registro
// ---------------------------------------------------------------------------
async function upsertDiskRegistry(
  deviceId: string,
  orgId:    string,
  serial:   string | null,
  serialWindows: string | null,
  model:    string | null,
  seenAt:   Date,
): Promise<string | null> {
  if (serial === null && serialWindows === null) return null;

  // Buscar por serial real
  if (serial !== null) {
    const existing = await db
      .select({ id: physicalDiskRegistry.id })
      .from(physicalDiskRegistry)
      .where(and(
        eq(physicalDiskRegistry.organizationId, orgId),
        eq(physicalDiskRegistry.serial, serial),
      ))
      .limit(1);

    if (existing.length > 0) {
      await db.update(physicalDiskRegistry)
        .set({
          lastSeenAt:   seenAt,
          deviceId,
          serialWindows: sql`COALESCE(serial_windows, ${serialWindows})`,
        })
        .where(eq(physicalDiskRegistry.id, existing[0].id));
      return existing[0].id;
    }

    // Fusión: existe provisional (solo serial_windows, sin serial real)?
    if (serialWindows !== null) {
      const prov = await db
        .select({ id: physicalDiskRegistry.id })
        .from(physicalDiskRegistry)
        .where(and(
          eq(physicalDiskRegistry.organizationId, orgId),
          eq(physicalDiskRegistry.serialWindows, serialWindows),
          sql`${physicalDiskRegistry.serial} IS NULL`,
        ))
        .limit(1);

      if (prov.length > 0) {
        await db.update(physicalDiskRegistry)
          .set({ serial: serial, lastSeenAt: seenAt, deviceId })
          .where(eq(physicalDiskRegistry.id, prov[0].id));
        return prov[0].id;
      }
    }
  }

  // Buscar por serial_windows
  if (serialWindows !== null) {
    const existing = await db
      .select({ id: physicalDiskRegistry.id })
      .from(physicalDiskRegistry)
      .where(and(
        eq(physicalDiskRegistry.organizationId, orgId),
        eq(physicalDiskRegistry.serialWindows, serialWindows),
      ))
      .limit(1);

    if (existing.length > 0) {
      await db.update(physicalDiskRegistry)
        .set({
          lastSeenAt: seenAt,
          deviceId,
          serial: sql`COALESCE(serial, ${serial})`,
        })
        .where(eq(physicalDiskRegistry.id, existing[0].id));
      return existing[0].id;
    }
  }

  // Insertar nuevo
  const inserted = await db.insert(physicalDiskRegistry)
    .values({
      organizationId: orgId,
      deviceId,
      serial,
      serialWindows,
      model,
      firstSeenAt: seenAt,
      lastSeenAt:  seenAt,
    })
    .onConflictDoNothing()
    .returning({ id: physicalDiskRegistry.id });

  if (inserted.length > 0) return inserted[0].id;

  // Conflict (carrera): leer id
  if (serial !== null) {
    const r = await db.select({ id: physicalDiskRegistry.id })
      .from(physicalDiskRegistry)
      .where(and(eq(physicalDiskRegistry.organizationId, orgId), eq(physicalDiskRegistry.serial, serial)))
      .limit(1);
    if (r.length > 0) return r[0].id;
  }
  if (serialWindows !== null) {
    const r = await db.select({ id: physicalDiskRegistry.id })
      .from(physicalDiskRegistry)
      .where(and(eq(physicalDiskRegistry.organizationId, orgId), eq(physicalDiskRegistry.serialWindows, serialWindows)))
      .limit(1);
    if (r.length > 0) return r[0].id;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Detección de sustitución
// ---------------------------------------------------------------------------
async function checkDiskReplacement(deviceId: string, orgId: string): Promise<void> {
  // Últimas 3 fechas con alguna lectura para este equipo
  const dates = await db.execute<{ collected_date: string }>(sql`
    SELECT DISTINCT collected_date
    FROM disk_daily_readings
    WHERE device_id       = ${deviceId}
      AND organization_id = ${orgId}
    ORDER BY collected_date DESC
    LIMIT 3
  `);

  if (dates.length < 3) return;

  const last3 = (dates as Array<{ collected_date: string }>).map(r => r.collected_date);
  const oldest = last3[last3.length - 1];
  const newest = last3[0];

  // Registros que tenían lecturas en el pasado pero no en la fecha más reciente,
  // con al menos una lectura que NO sea solo-inaccesible (una lectura fallida
  // con algún campo accesible cuenta como presencia)
  const absent = await db.execute<{ id: string }>(sql`
    SELECT DISTINCT r.id
    FROM physical_disk_registry r
    WHERE r.device_id       = ${deviceId}
      AND r.organization_id = ${orgId}
      AND r.replaced_at IS NULL
      AND EXISTS (
        SELECT 1 FROM disk_daily_readings d
        WHERE d.registry_id = r.id AND d.collected_date = ${oldest}
      )
      AND NOT EXISTS (
        SELECT 1 FROM disk_daily_readings d
        WHERE d.registry_id = r.id AND d.collected_date = ${last3[1]}
      )
      AND NOT EXISTS (
        SELECT 1 FROM disk_daily_readings d
        WHERE d.registry_id = r.id AND d.collected_date = ${newest}
      )
  `);

  if (absent.length === 0) return;

  // ¿Hay algún registro NUEVO que haya aparecido en este equipo durante esas 3 fechas?
  const newDisks = await db.execute<{ id: string }>(sql`
    SELECT r.id
    FROM physical_disk_registry r
    WHERE r.device_id       = ${deviceId}
      AND r.organization_id = ${orgId}
      AND r.first_seen_at  >= (
        SELECT MIN(collected_at) FROM daily_reports
        WHERE device_id = ${deviceId} AND collected_at::date = ${oldest}
        LIMIT 1
      )
  `);

  if (newDisks.length === 0) return;

  const absentIds = (absent as Array<{ id: string }>).map(r => r.id);
  for (const id of absentIds) {
    await db.update(physicalDiskRegistry)
      .set({ replacedAt: new Date() })
      .where(eq(physicalDiskRegistry.id, id));
  }
}

// ---------------------------------------------------------------------------
// Detección de sustitución de batería
// ---------------------------------------------------------------------------

async function checkBatteryReplacement(
  deviceId: string,
  orgId:    string,
  today:    string,
  items:    BatteryItem[],
): Promise<Map<string, boolean>> {
  const result = new Map<string, boolean>();

  // ¿Había alguna batería registrada antes de hoy para este equipo?
  const anyPrevRows = await db.execute<{ name: string }>(sql`
    SELECT name FROM battery_daily_readings
    WHERE device_id       = ${deviceId}
      AND organization_id = ${orgId}
      AND collected_date  < ${today}
    ORDER BY collected_date DESC
    LIMIT 1
  `);
  const hadAnyBefore = (anyPrevRows as Array<{ name: string }>).length > 0;

  for (const item of items) {
    const prevRows = await db.execute<{
      name: string;
      manufacturer: string | null;
      design_capacity_mwh: unknown;
      full_charge_capacity_mwh: unknown;
    }>(sql`
      SELECT name, manufacturer, design_capacity_mwh, full_charge_capacity_mwh
      FROM battery_daily_readings
      WHERE device_id       = ${deviceId}
        AND organization_id = ${orgId}
        AND name            = ${item.name}
        AND collected_date  < ${today}
      ORDER BY collected_date DESC
      LIMIT 1
    `);

    if ((prevRows as unknown[]).length === 0) {
      // Nombre nuevo + el equipo tenía otra batería antes → sustitución
      result.set(item.name, hadAnyBefore);
      continue;
    }

    const p = (prevRows as Array<typeof prevRows[0]>)[0];
    let isReplacement = false;

    // ¿Cambió el fabricante?
    if (item.manufacturer && p.manufacturer && item.manufacturer !== p.manufacturer) {
      isReplacement = true;
    }

    type MV = { value?: number; status: string } | null;
    const prevDesign = (p.design_capacity_mwh as MV)?.status === 'ok'
      ? ((p.design_capacity_mwh as MV)!.value ?? null) : null;
    const curDesign  = item.design_capacity_mwh?.status === 'ok'
      ? (item.design_capacity_mwh.value ?? null) : null;
    if (!isReplacement && prevDesign !== null && curDesign !== null && prevDesign > 0) {
      if (Math.abs(curDesign - prevDesign) / prevDesign > 0.05) isReplacement = true;
    }

    const prevFull = (p.full_charge_capacity_mwh as MV)?.status === 'ok'
      ? ((p.full_charge_capacity_mwh as MV)!.value ?? null) : null;
    const curFull  = item.full_charge_capacity_mwh?.status === 'ok'
      ? (item.full_charge_capacity_mwh.value ?? null) : null;
    if (!isReplacement && prevFull !== null && curFull !== null && prevFull > 0) {
      if (curFull > prevFull * 1.10) isReplacement = true;
    }

    result.set(item.name, isReplacement);
  }

  return result;
}

// ---------------------------------------------------------------------------
// Procesador del informe diario
// ---------------------------------------------------------------------------
async function processDaily(deviceId: string, orgId: string, r: DailyReport) {
  const normalizedDisks = normalizeDisks(r.physical_disks);
  const collectedAt     = new Date(r.collected_at);
  const collectedDate   = r.collected_at.slice(0, 10); // YYYY-MM-DD

  const normalizedBatteries = r.batteries ? normalizeBatteriesBlock(r.batteries) : null;

  // Guardar en daily_reports y deviceCurrentState con datos normalizados
  await db.insert(dailyReports).values({
    deviceId,
    organizationId: orgId,
    collectedAt,
    physicalDisks:  normalizedDisks.length > 0 ? normalizedDisks : null,
    windowsUpdate:  r.windows_update ?? null,
  }).onConflictDoNothing();

  await db
    .insert(deviceCurrentState)
    .values({
      deviceId,
      organizationId: orgId,
      physicalDisks:  normalizedDisks.length > 0 ? normalizedDisks : null,
      windowsUpdate:  r.windows_update ?? null,
      batteries:      normalizedBatteries,
      lastDailyAt:    collectedAt,
      lastReportAt:   new Date(),
      updatedAt:      new Date(),
    })
    .onConflictDoUpdate({
      target: deviceCurrentState.deviceId,
      set: {
        physicalDisks: sql`excluded.physical_disks`,
        windowsUpdate: sql`excluded.windows_update`,
        // Preservar el valor anterior si el agente no envía baterías (agentes sin v1.4)
        batteries:     sql`COALESCE(excluded.batteries, device_current_state.batteries)`,
        lastDailyAt:   sql`excluded.last_daily_at`,
        lastReportAt:  sql`excluded.last_report_at`,
        updatedAt:     sql`excluded.updated_at`,
      },
    });

  // Registrar en physical_disk_registry + disk_daily_readings
  // Los discos USB externos se excluyen: pueden conectarse y desconectarse libremente
  // sin generar eventos de sustitución falsos.
  for (const d of normalizedDisks) {
    if (isUsbBus(d.bus)) continue;

    const serial       = normalizeSerial(d.serial);
    const serialWindows = isGenericSerial(d.serial_windows) ? null : d.serial_windows?.trim() ?? null;
    const model         = normalizeModel(d.nvme_model ?? d.model);

    if (serial === null && serialWindows === null) {
      console.warn(`[daily] device=${deviceId}: disco sin serial válido omitido del registro`);
      continue;
    }

    const registryId = await upsertDiskRegistry(deviceId, orgId, serial, serialWindows, model, collectedAt);
    if (!registryId) continue;

    await db.insert(diskDailyReadings).values({
      registryId,
      deviceId,
      organizationId:          orgId,
      collectedDate,
      health:                  d.health ?? null,
      predictFailure:          d.predict_failure ?? null,
      predictFailureAttr:      d.predict_failure_attr ?? null,
      temperatureC:            d.temperature_c ?? null,
      wearPct:                 d.wear_pct ?? null,
      powerOnHours:            d.power_on_hours ?? null,
      powerCycles:             d.power_cycles ?? null,
      availableSpare:          d.available_spare ?? null,
      availableSpareThreshold: d.available_spare_threshold ?? null,
      criticalWarning:         d.critical_warning ?? null,
      unsafeShutdowns:         d.unsafe_shutdowns ?? null,
      mediaErrors:             d.media_errors ?? null,
      dataUnitsReadGb:         d.data_units_read_gb ?? null,
      dataUnitsWrittenGb:      d.data_units_written_gb ?? null,
      smartSource:             d.smart_source ?? null,
      bus:                     d.bus ?? null,
      model:                   model,
      reallocatedSectors:      d.reallocated_sectors ?? null,
      reallocatedEvents:       d.reallocated_events ?? null,
      pendingSectors:          d.pending_sectors ?? null,
      uncorrectableSectors:    d.uncorrectable_sectors ?? null,
      crcErrors:               d.crc_errors ?? null,
      healthPct:               d.health_pct ?? null,
      ataAttributes:           d.ata_attributes ?? null,
    }).onConflictDoUpdate({
      target: [diskDailyReadings.registryId, diskDailyReadings.collectedDate],
      set: {
        health:                  sql`excluded.health`,
        predictFailure:          sql`excluded.predict_failure`,
        predictFailureAttr:      sql`excluded.predict_failure_attr`,
        temperatureC:            sql`excluded.temperature_c`,
        wearPct:                 sql`excluded.wear_pct`,
        powerOnHours:            sql`excluded.power_on_hours`,
        powerCycles:             sql`excluded.power_cycles`,
        availableSpare:          sql`excluded.available_spare`,
        availableSpareThreshold: sql`excluded.available_spare_threshold`,
        criticalWarning:         sql`excluded.critical_warning`,
        unsafeShutdowns:         sql`excluded.unsafe_shutdowns`,
        mediaErrors:             sql`excluded.media_errors`,
        dataUnitsReadGb:         sql`excluded.data_units_read_gb`,
        dataUnitsWrittenGb:      sql`excluded.data_units_written_gb`,
        smartSource:             sql`excluded.smart_source`,
        bus:                     sql`excluded.bus`,
        model:                   sql`excluded.model`,
        reallocatedSectors:      sql`excluded.reallocated_sectors`,
        reallocatedEvents:       sql`excluded.reallocated_events`,
        pendingSectors:          sql`excluded.pending_sectors`,
        uncorrectableSectors:    sql`excluded.uncorrectable_sectors`,
        crcErrors:               sql`excluded.crc_errors`,
        healthPct:               sql`excluded.health_pct`,
        ataAttributes:           sql`excluded.ata_attributes`,
      },
    });
  }

  // Comprobar sustitución tras procesar todos los discos del día
  await checkDiskReplacement(deviceId, orgId);

  // Guardar lecturas de batería
  if (normalizedBatteries?.status === 'ok' && normalizedBatteries.items?.length) {
    const replacementMap = await checkBatteryReplacement(
      deviceId, orgId, collectedDate, normalizedBatteries.items,
    );

    for (const item of normalizedBatteries.items) {
      const isReplacement = replacementMap.get(item.name) ?? false;

      await db.insert(batteryDailyReadings).values({
        deviceId,
        organizationId:        orgId,
        collectedDate,
        name:                  item.name,
        manufacturer:          item.manufacturer ?? null,
        chemistry:             item.chemistry ?? null,
        serial:                item.serial ?? null,
        uniqueId:              item.unique_id ?? null,
        identitySource:        item.identity_source ?? null,
        designCapacityMwh:     item.design_capacity_mwh ?? null,
        fullChargeCapacityMwh: item.full_charge_capacity_mwh ?? null,
        cycleCount:            item.cycle_count ?? null,
        voltageNowMv:          item.voltage_now_mv ?? null,
        manufactureDate:       item.manufacture_date ?? null,
        chargingStatus:        item.charging_status ?? null,
        source:                item.source ?? null,
        possibleReplacement:   isReplacement,
      }).onConflictDoUpdate({
        target: [batteryDailyReadings.deviceId, batteryDailyReadings.name, batteryDailyReadings.collectedDate],
        set: {
          manufacturer:          sql`excluded.manufacturer`,
          chemistry:             sql`excluded.chemistry`,
          serial:                sql`excluded.serial`,
          uniqueId:              sql`excluded.unique_id`,
          identitySource:        sql`excluded.identity_source`,
          designCapacityMwh:     sql`excluded.design_capacity_mwh`,
          fullChargeCapacityMwh: sql`excluded.full_charge_capacity_mwh`,
          cycleCount:            sql`excluded.cycle_count`,
          voltageNowMv:          sql`excluded.voltage_now_mv`,
          manufactureDate:       sql`excluded.manufacture_date`,
          chargingStatus:        sql`excluded.charging_status`,
          source:                sql`excluded.source`,
          possibleReplacement:   sql`excluded.possible_replacement`,
        },
      });

      if (isReplacement) {
        await db.insert(agentEvents).values({
          deviceId,
          organizationId: orgId,
          eventType:      'battery_possible_replacement',
          occurredAt:     collectedAt,
          data:           {
            source:        'server',
            battery_name:  item.name,
            manufacturer:  item.manufacturer ?? null,
          },
        }).onConflictDoNothing();
      }
    }
  }
}

// inventory no tiene collected_at propio; se usa sent_at del sobre
async function processInventory(
  deviceId: string,
  orgId: string,
  r: InventoryReport,
  sentAt: string,
) {
  // Solo guardar snapshot nuevo si el hash difiere del ÚLTIMO guardado para
  // este dispositivo. Un índice único (device_id, hash) rechazaría A→B→A,
  // así que la deduplicación se hace a nivel de aplicación.
  const latestSnapshot = await db
    .select({ hash: inventorySnapshots.hash })
    .from(inventorySnapshots)
    .where(eq(inventorySnapshots.deviceId, deviceId))
    .orderBy(desc(inventorySnapshots.createdAt))
    .limit(1);

  if (!latestSnapshot.length || latestSnapshot[0].hash !== r.hash) {
    await db.insert(inventorySnapshots).values({
      deviceId,
      organizationId:   orgId,
      collectedAt:      new Date(sentAt),
      hash:             r.hash,
      systemInfo:       r.system ?? null,
      cpuInfo:          r.cpu ?? null,
      memoryTotalBytes: r.memory_total_bytes ?? null,
      osInfo:           r.os ?? null,
      physicalDisks:    r.physical_disks ?? null,
    });
  }

  await db
    .insert(deviceCurrentState)
    .values({
      deviceId,
      organizationId:  orgId,
      osInfo:          r.os ?? null,
      inventoryHash:   r.hash,
      lastInventoryAt: new Date(sentAt),
      lastReportAt:    new Date(),
      updatedAt:       new Date(),
    })
    .onConflictDoUpdate({
      target: deviceCurrentState.deviceId,
      set: {
        osInfo:          sql`excluded.os_info`,
        inventoryHash:   sql`excluded.inventory_hash`,
        lastInventoryAt: sql`excluded.last_inventory_at`,
        lastReportAt:    sql`excluded.last_report_at`,
        updatedAt:       sql`excluded.updated_at`,
      },
    });
}

async function processEvent(
  deviceId: string,
  orgId: string,
  r: EventReport,
  enrolledAt: Date | null,
): Promise<void> {
  // Si el INSERT es un duplicado (mismo device+tipo+occurred_at ya existe),
  // el evento ya fue procesado en su momento: saltar también el UPDATE de devices.
  const inserted = await db
    .insert(agentEvents)
    .values({
      deviceId,
      organizationId: orgId,
      eventType:      r.event,
      occurredAt:     new Date(r.occurred_at),
      data:           r.data ?? null,
    })
    .onConflictDoNothing()
    .returning({ id: agentEvents.id });

  if (inserted.length === 0) return;

  const eventData = r.data as { reason?: string } | undefined;
  if (r.event === 'uninstall' && eventData?.reason === 'manual') {
    // Ignorar eventos obsoletos: si el equipo fue re-inscrito después de que
    // se generara este evento, no debe volver a marcarse como desinstalado.
    const occurredAt = new Date(r.occurred_at);
    if (enrolledAt && occurredAt < enrolledAt) return;
    await db
      .update(devices)
      .set({ status: 'uninstalled', uninstalledAt: occurredAt })
      .where(eq(devices.id, deviceId));
  }
}

// ---------------------------------------------------------------------------
// Handler principal
// ---------------------------------------------------------------------------

export async function POST(req: NextRequest) {
  const device = await authenticateDevice(req);
  if (device === 'gone') {
    return NextResponse.json({ error: 'equipo desinstalado' }, { status: 410 });
  }
  if (!device) {
    return NextResponse.json({ error: 'no autorizado' }, { status: 401 });
  }

  let rawBody: unknown;
  try {
    rawBody = await readBody(req);
  } catch {
    return NextResponse.json({ error: 'body inválido' }, { status: 400 });
  }

  const parsed = reportEnvelopeSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'esquema inválido', details: parsed.error.issues },
      { status: 422 },
    );
  }

  const envelope = parsed.data;
  const publicIp = getClientIp(req);

  // Leer estado actual para calcular request_inventory al final
  const stateRows = await db
    .select({
      lastInventoryAt: deviceCurrentState.lastInventoryAt,
      inventoryHash:   deviceCurrentState.inventoryHash,
    })
    .from(deviceCurrentState)
    .where(eq(deviceCurrentState.deviceId, device.id))
    .limit(1);

  const currentState = stateRows[0] ?? null;
  let requestInventory = !currentState || currentState.lastInventoryAt === null;
  let inventoryProcessed = false;

  for (const report of envelope.reports) {
    switch (report.type) {
      case 'metrics':
        await processMetrics(device.id, device.organizationId, report);
        break;

      case 'status': {
        const hashChanged = await processStatus(
          device.id,
          device.organizationId,
          report,
          currentState?.inventoryHash ?? null,
        );
        if (hashChanged) requestInventory = true;
        break;
      }

      case 'daily':
        await processDaily(device.id, device.organizationId, report);
        break;

      case 'inventory':
        await processInventory(device.id, device.organizationId, report, envelope.sent_at);
        inventoryProcessed = true;
        break;

      case 'event':
        await processEvent(device.id, device.organizationId, report, device.enrolledAt);
        break;
    }
  }

  // Si en este mismo lote vino un inventory, ya no hace falta pedirlo
  if (inventoryProcessed) requestInventory = false;

  // Actualizar IP pública, versión del agente y last_seen_at en el dispositivo
  await db
    .update(devices)
    .set({
      publicIp:     publicIpOrNull(publicIp),
      agentVersion: envelope.agent_version ?? null,
      lastSeenAt:   new Date(),
    })
    .where(eq(devices.id, device.id));

  return NextResponse.json({
    accepted:          envelope.reports.length,
    config_version:    device.configVersion,
    request_inventory: requestInventory,
  });
}
