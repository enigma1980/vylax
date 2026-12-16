/**
 * Crea datos de demostración en la organización Global-Link.
 * Clientes: Clínica Serra, Despacho Martí, Transportes Vall.
 * Re-ejecutable sin db:reset (limpia datos de demo anteriores).
 *
 * Uso: npm run dev:seed-demo
 */
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq, and, inArray, or } from 'drizzle-orm';
import * as schema from '../src/db/schema.js';
import { normalizeSerial, normalizeModel, normalizeMeasuredValue, isGenericSerial } from '../src/lib/disk-identity.js';

if (process.env.NODE_ENV === 'production') {
  console.error('dev:seed-demo no está permitido en producción (NODE_ENV=production)');
  process.exit(1);
}

const sql = postgres(process.env.DATABASE_URL!);
const db  = drizzle(sql, { schema });

const DEMO_CLIENTS = ['Clínica Serra', 'Despacho Martí', 'Transportes Vall'];

function gb(n: number) { return Math.round(n * 1_073_741_824); }
function mb(n: number) { return Math.round(n * 1_048_576); }

function vol(mount: string, label: string, totalGb: number, usedPct: number) {
  const total = gb(totalGb);
  const used  = Math.round(total * usedPct / 100);
  return { mount, label, total_bytes: total, used_bytes: used, free_bytes: total - used, filesystem: 'NTFS' };
}

function minsAgo(n: number) { return new Date(Date.now() - n * 60_000); }
function daysAgo(n: number) { return new Date(Date.now() - n * 86_400_000); }
function isoDate(daysBack = 0) { return new Date(Date.now() - daysBack * 86_400_000).toISOString().slice(0, 10); }

function wuState(daysSince: number, pending = 0) {
  return { last_installed_at: daysAgo(daysSince).toISOString(), pending_count: pending };
}

function avState(product: string, enabled: boolean, upToDate: boolean) {
  return [{ product, enabled, up_to_date: upToDate, real_time: enabled, last_update: daysAgo(upToDate ? 1 : 10).toISOString() }];
}

function osInfoState(name: string, build: string, manufacturer?: string) {
  return { name, build, edition: 'Pro', arch: 'x64', ...(manufacturer ? { manufacturer } : {}) };
}

function networkState(ip: string, speedMbps: number) {
  return { adapters: [{ name: 'Ethernet0', ipv4: [ip], mac: 'AA:BB:CC:DD:EE:FF', link_speed_mbps: speedMbps }] };
}

function servicesState(autoNotRunning: { name: string; display_name: string }[] = []) {
  return {
    critical:         [],
    auto_not_running: autoNotRunning.map(s => ({ ...s, start: 'auto', exit_code: 1 })),
  };
}

function mv(value: number) { return { status: 'ok', value }; }

function basicDisk(serial: string, model: string, type: string, opts: {
  tempC?: number; wearPct?: number; hours?: number;
} = {}) {
  const { tempC = 36, wearPct = 5, hours = 4320 } = opts;
  return {
    serial, model, type, health: 'Healthy', predict_failure: false, smart_source: 'msft',
    temperature_c: mv(tempC), wear_pct: mv(wearPct), power_on_hours: mv(hours),
  };
}

function nvmeDisk(serial: string, model: string, opts: {
  tempC?: number; wearPct?: number; hours?: number; spare?: number; source?: string;
} = {}) {
  const { tempC = 42, wearPct = 8, hours = 2100, spare = 100, source = 'nvme' } = opts;
  return {
    serial, nvme_model: model, model, type: 'NVMe', health: 'Healthy', predict_failure: false,
    smart_source: source,
    temperature_c: mv(tempC), wear_pct: mv(wearPct), power_on_hours: mv(hours),
    available_spare: mv(spare), available_spare_threshold: mv(10),
    critical_warning: mv(0), power_cycles: mv(Math.floor(hours / 200)), media_errors: mv(0),
  };
}

async function main() {
  // ── Encontrar org Global-Link ───────────────────────────────────────────────
  const org = await db.query.organizations.findFirst({
    where: (o, { eq }) => eq(o.slug, 'global-link'),
  });
  if (!org) {
    console.error('❌  No se encontró la organización Global-Link. Ejecuta npm run db:seed primero.');
    await sql.end();
    process.exit(1);
  }
  console.log('✔  Org:', org.name, org.id);

  await db.transaction(async (tx) => {
  // ── Limpiar datos de demo anteriores (orden correcto de FKs) ─────────────
  // Todos los hostnames de demo conocidos (cubre estado roto: clientes borrados pero equipos no)
  const DEMO_ALL_HOSTNAMES = [
    'SRV-CLINICA', 'PC-RECEPCION', 'PC-CONSULTA1', 'PC-CONSULTA2', 'SRV-NORTE', 'PC-NORTE1',
    'SRV-MARTI', 'PC-ADMIN', 'PC-RECEP', 'LAPTOP-MARTI',
    'DEMO-SANO', 'DEMO-VIGILAR', 'DEMO-CAMBIAR', 'DEMO-SINDATOS',
    'SRV-VALL', 'PC-OFICINA1', 'PC-OFICINA2', 'LAPTOP-VAL1', 'LAPTOP-VAL2', 'LAPTOP-VAL3', 'LAPTOP-VAL4', 'LAPTOP-VAL5',
    'PC-NUEVO-RECEPCION', 'SRV-NUEVO-SERVIDOR',
  ];

  const existingClients = await tx
    .select({ id: schema.clients.id })
    .from(schema.clients)
    .where(and(eq(schema.clients.organizationId, org.id), inArray(schema.clients.name, DEMO_CLIENTS)));

  const clientIds = existingClients.map(c => c.id);

  const clientDevRows = clientIds.length > 0
    ? await tx.select({ id: schema.devices.id }).from(schema.devices).where(inArray(schema.devices.clientId, clientIds))
    : [];

  // También por hostname para recuperar equipos huérfanos de ejecuciones incompletas
  const hostnameDevRows = await tx.select({ id: schema.devices.id })
    .from(schema.devices)
    .where(and(eq(schema.devices.organizationId, org.id), inArray(schema.devices.hostname, DEMO_ALL_HOSTNAMES)));

  const devIds = [...new Set([
    ...clientDevRows.map(d => d.id),
    ...hostnameDevRows.map(d => d.id),
  ])];

  if (devIds.length > 0) {
    // lecturas diarias de disco y batería van primero (FK → devices)
    await tx.delete(schema.diskDailyReadings).where(inArray(schema.diskDailyReadings.deviceId, devIds));
    await tx.delete(schema.physicalDiskRegistry).where(
      or(
        inArray(schema.physicalDiskRegistry.deviceId, devIds),
        inArray(schema.physicalDiskRegistry.previousDeviceId, devIds),
      ),
    );
    await tx.delete(schema.batteryDailyReadings).where(inArray(schema.batteryDailyReadings.deviceId, devIds));
    await tx.delete(schema.metrics5min).where(inArray(schema.metrics5min.deviceId, devIds));
    await tx.delete(schema.dailyReports).where(inArray(schema.dailyReports.deviceId, devIds));
    await tx.delete(schema.agentEvents).where(inArray(schema.agentEvents.deviceId, devIds));
    await tx.delete(schema.deviceCurrentState).where(inArray(schema.deviceCurrentState.deviceId, devIds));
    await tx.delete(schema.devices).where(inArray(schema.devices.id, devIds));
  }

  if (clientIds.length > 0) {
    const siteRows = await tx.select({ id: schema.sites.id }).from(schema.sites).where(inArray(schema.sites.clientId, clientIds));
    const siteIds  = siteRows.map(s => s.id);
    if (siteIds.length > 0) await tx.delete(schema.enrollmentTokens).where(inArray(schema.enrollmentTokens.siteId, siteIds));
    await tx.delete(schema.enrollmentTokens).where(inArray(schema.enrollmentTokens.clientId, clientIds));
    if (siteIds.length > 0) await tx.delete(schema.sites).where(inArray(schema.sites.id, siteIds));
    await tx.delete(schema.clients).where(inArray(schema.clients.id, clientIds));
  }

  if (devIds.length > 0 || clientIds.length > 0) console.log('🗑  Datos de demo anteriores eliminados.');

  // ── Clínica Serra ──────────────────────────────────────────────────────────
  const [serra] = await tx.insert(schema.clients)
    .values({ organizationId: org.id, name: 'Clínica Serra' }).returning();

  const [serraSede1] = await tx.insert(schema.sites)
    .values({ organizationId: org.id, clientId: serra.id, name: 'Sede Central' }).returning();
  const [serraSede2] = await tx.insert(schema.sites)
    .values({ organizationId: org.id, clientId: serra.id, name: 'Clínica Norte' }).returning();

  // Token de alta para Clínica Serra
  await tx.insert(schema.enrollmentTokens).values({
    organizationId: org.id, clientId: serra.id,
    tokenHash: 'demo_hash_serra', tokenPrefix: 'vx_demo1', label: 'Alta inicial',
  });

  const serraDevs = await tx.insert(schema.devices).values([
    { organizationId: org.id, clientId: serra.id, siteId: serraSede1.id, hostname: 'SRV-CLINICA',  status: 'active', deviceTypeHint: 'server', credentialHash: 'demo1', lastSeenAt: minsAgo(25), agentVersion: '1.0.0' },
    { organizationId: org.id, clientId: serra.id, siteId: serraSede1.id, hostname: 'PC-RECEPCION', status: 'active', deviceTypeHint: 'pc',     credentialHash: 'demo2', lastSeenAt: minsAgo(2),  agentVersion: '1.0.0' },
    { organizationId: org.id, clientId: serra.id, siteId: serraSede1.id, hostname: 'PC-CONSULTA1', status: 'active', deviceTypeHint: 'pc',     credentialHash: 'demo3', lastSeenAt: minsAgo(3),  agentVersion: '1.0.0' },
    { organizationId: org.id, clientId: serra.id, siteId: serraSede1.id, hostname: 'PC-CONSULTA2', status: 'active', deviceTypeHint: 'pc',     credentialHash: 'demo4', lastSeenAt: minsAgo(4),  agentVersion: '1.0.0' },
    { organizationId: org.id, clientId: serra.id, siteId: serraSede2.id, hostname: 'SRV-NORTE',    status: 'active', deviceTypeHint: 'server', credentialHash: 'demo5', lastSeenAt: minsAgo(7),  agentVersion: '1.0.0' },
    { organizationId: org.id, clientId: serra.id, siteId: serraSede2.id, hostname: 'PC-NORTE1',    status: 'active', deviceTypeHint: 'pc',     credentialHash: 'demo6', lastSeenAt: minsAgo(5),  agentVersion: '1.0.0' },
  ]).returning();

  const serraDcsData = [
    // SRV-CLINICA: disco crítico, AV problema, actualizaciones 51d, 2 servicios parados
    {
      cpuAvgPct: 72, memoryUsedAvgPct: 68, ramTotalBytes: gb(32),
      volumes: [vol('C:', 'Sistema', 200, 98), vol('D:', 'Datos', 2000, 60)],
      antivirus: avState('ESET Server Security', false, false),
      osInfo: osInfoState('Windows Server 2019', '17763.4252', 'HP'),
      network: networkState('192.168.1.10', 1000),
      windowsUpdate: wuState(51, 5),
      services:  servicesState([
        { name: 'wuauserv',      display_name: 'Windows Update' },
        { name: 'SQLSERVERAGENT', display_name: 'SQL Server Agent' },
      ]),
      agentVersion: '1.0.0', agentMemBytes: mb(28),
      physicalDisks: [basicDisk('S4EVNM0N1234A', 'Samsung SSD 870 EVO 1TB', 'SSD', { tempC: 44, wearPct: 72, hours: 26800 })],
    },
    // PC-RECEPCION: ok
    {
      cpuAvgPct: 20, memoryUsedAvgPct: 45, ramTotalBytes: gb(8),
      volumes: [vol('C:', 'Sistema', 500, 55), vol('E:', 'Backups', 1000, 30)],
      antivirus: avState('Windows Defender', true, true),
      osInfo: osInfoState('Windows 11 Pro', '22621.2715', 'Dell'),
      network: networkState('192.168.1.21', 100),
      windowsUpdate: wuState(10, 0),
      agentVersion: '1.0.0', agentMemBytes: mb(22),
      loggedOnUser: 'CLINICA\\recepcion',
      physicalDisks: [basicDisk('WD-WCC4N0432101', 'WDC WD10EZEX-08WN4A0', 'HDD', { tempC: 35, wearPct: 12, hours: 8640 })],
    },
    // PC-CONSULTA1: ok
    {
      cpuAvgPct: 15, memoryUsedAvgPct: 38, ramTotalBytes: gb(16),
      volumes: [vol('C:', 'Sistema', 256, 60)],
      antivirus: avState('Windows Defender', true, true),
      osInfo: osInfoState('Windows 11 Pro', '22621.2715', 'HP'),
      network: networkState('192.168.1.22', 100),
      windowsUpdate: wuState(8, 0),
      agentVersion: '1.0.0', agentMemBytes: mb(20),
      physicalDisks: [basicDisk('S4EVNM0N1234B', 'Samsung SSD 870 EVO 500GB', 'SSD', { tempC: 33, wearPct: 8, hours: 5760 })],
    },
    // PC-CONSULTA2: ok
    {
      cpuAvgPct: 10, memoryUsedAvgPct: 30, ramTotalBytes: gb(16),
      volumes: [vol('C:', 'Sistema', 256, 45)],
      antivirus: avState('Windows Defender', true, true),
      osInfo: osInfoState('Windows 11 Pro', '22621.2715', 'Lenovo'),
      network: networkState('192.168.1.23', 100),
      windowsUpdate: wuState(5, 0),
      agentVersion: '1.0.0', agentMemBytes: mb(20),
      physicalDisks: [basicDisk('S4EVNM0N1234C', 'Samsung SSD 870 EVO 500GB', 'SSD', { tempC: 31, wearPct: 6, hours: 4320 })],
    },
    // SRV-NORTE: actualizaciones 48d
    {
      cpuAvgPct: 55, memoryUsedAvgPct: 72, ramTotalBytes: gb(64),
      volumes: [vol('C:', 'Sistema', 500, 70), vol('D:', 'BBDD', 4000, 55)],
      antivirus: avState('ESET Server Security', true, true),
      osInfo: osInfoState('Windows Server 2022', '20348.2113', 'HP'),
      network: networkState('192.168.2.10', 1000),
      windowsUpdate: wuState(48, 2),
      agentVersion: '1.0.0', agentMemBytes: mb(32),
      physicalDisks: [
        basicDisk('S5EVNG0N6543A', 'Samsung SSD 870 QVO 4TB', 'SSD', { tempC: 38, wearPct: 20, hours: 14400 }),
        basicDisk('S5EVNG0N6543B', 'Samsung SSD 870 QVO 4TB', 'SSD', { tempC: 37, wearPct: 18, hours: 14400 }),
      ],
    },
    // PC-NORTE1: ok
    {
      cpuAvgPct: 25, memoryUsedAvgPct: 40, ramTotalBytes: gb(8),
      volumes: [vol('C:', 'Sistema', 256, 50)],
      antivirus: avState('Windows Defender', true, true),
      osInfo: osInfoState('Windows 10 Pro', '19045.3570', 'HP'),
      network: networkState('192.168.2.21', 100),
      windowsUpdate: wuState(12, 0),
      agentVersion: '1.0.0', agentMemBytes: mb(18),
      physicalDisks: [basicDisk('S4EVNM0N1234D', 'Samsung SSD 870 EVO 250GB', 'SSD', { tempC: 34, wearPct: 15, hours: 7200 })],
    },
  ];

  for (let i = 0; i < serraDevs.length; i++) {
    const d = serraDevs[i]; const s = serraDcsData[i];
    await tx.insert(schema.deviceCurrentState).values({
      deviceId: d.id, organizationId: org.id,
      cpuAvgPct: s.cpuAvgPct, memoryUsedAvgPct: s.memoryUsedAvgPct, ramTotalBytes: s.ramTotalBytes,
      volumes: s.volumes, antivirus: s.antivirus, osInfo: s.osInfo, network: s.network,
      windowsUpdate: s.windowsUpdate, agentVersion: s.agentVersion, agentMemBytes: s.agentMemBytes,
      services: (s as { services?: string }).services ?? null,
      loggedOnUser: (s as { loggedOnUser?: string }).loggedOnUser ?? null,
      physicalDisks: (s as { physicalDisks?: unknown[] }).physicalDisks ?? null,
      lastDailyAt: daysAgo(1), updatedAt: new Date(),
    });
    // dailyReport
    await tx.insert(schema.dailyReports).values({
      deviceId: d.id, organizationId: org.id, collectedAt: daysAgo(1),
      physicalDisks: (s as { physicalDisks?: unknown[] }).physicalDisks ?? [],
      windowsUpdate: s.windowsUpdate,
    });
    // eventos recientes
    await tx.insert(schema.agentEvents).values([
      { deviceId: d.id, organizationId: org.id, eventType: 'system_boot', occurredAt: daysAgo(1), data: {} },
    ]);
  }

  // ── Despacho Martí ─────────────────────────────────────────────────────────
  const [marti] = await tx.insert(schema.clients)
    .values({ organizationId: org.id, name: 'Despacho Martí' }).returning();

  const [martiSede] = await tx.insert(schema.sites)
    .values({ organizationId: org.id, clientId: marti.id, name: 'Oficina Central' }).returning();

  await tx.insert(schema.enrollmentTokens).values({
    organizationId: org.id, clientId: marti.id, siteId: martiSede.id,
    tokenHash: 'demo_hash_marti', tokenPrefix: 'vx_demo2', label: 'Alta inicial',
  });

  const martiDevs = await tx.insert(schema.devices).values([
    { organizationId: org.id, clientId: marti.id, siteId: martiSede.id, hostname: 'SRV-MARTI',    status: 'active', deviceTypeHint: 'server', credentialHash: 'demo7', lastSeenAt: minsAgo(8),  agentVersion: '1.0.0' },
    { organizationId: org.id, clientId: marti.id, siteId: martiSede.id, hostname: 'PC-ADMIN',     status: 'active', deviceTypeHint: 'pc',     credentialHash: 'demo8', lastSeenAt: minsAgo(6),  agentVersion: '1.0.0' },
    { organizationId: org.id, clientId: marti.id, siteId: martiSede.id, hostname: 'PC-RECEP',     status: 'active', deviceTypeHint: 'pc',     credentialHash: 'demo9', lastSeenAt: daysAgo(4),  agentVersion: '1.0.0' },
    { organizationId: org.id, clientId: marti.id, siteId: martiSede.id, hostname: 'LAPTOP-MARTI', status: 'active', deviceTypeHint: 'laptop', credentialHash: 'demoA', lastSeenAt: minsAgo(10), agentVersion: '1.0.0' },
  ]).returning();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const martiDcsData: any[] = [
    // SRV-MARTI: ok
    {
      cpuAvgPct: 35, memoryUsedAvgPct: 60, ramTotalBytes: gb(32),
      volumes: [vol('C:', 'Sistema', 500, 65), vol('D:', 'Datos', 2000, 40)],
      antivirus: avState('ESET Server Security', true, true),
      osInfo: osInfoState('Windows Server 2022', '20348.2113', 'Dell'),
      network: networkState('10.0.1.10', 1000),
      windowsUpdate: wuState(10, 0),
      agentVersion: '1.0.0', agentMemBytes: mb(30),
      physicalDisks: [basicDisk('S3R3NF0M2341A', 'Samsung SSD 860 EVO 1TB', 'SSD', { tempC: 36, wearPct: 22, hours: 11520 })],
    },
    // PC-ADMIN: ok
    {
      cpuAvgPct: 18, memoryUsedAvgPct: 50, ramTotalBytes: gb(16),
      volumes: [vol('C:', 'Sistema', 500, 50)],
      antivirus: avState('Windows Defender', true, true),
      osInfo: osInfoState('Windows 11 Pro', '22621.2715', 'Dell'),
      network: networkState('10.0.1.21', 100),
      windowsUpdate: wuState(7, 0),
      agentVersion: '1.0.0', agentMemBytes: mb(20),
      loggedOnUser: 'MARTI\\admin',
      physicalDisks: [nvmeDisk('22280HVE3TRY', 'WDC PC SN730 SDBPNTY-512G', { tempC: 40, wearPct: 15, hours: 3840, spare: 100 })],
    },
    // PC-RECEP: disco al 93 %, sin reportar 4 días
    {
      cpuAvgPct: null, memoryUsedAvgPct: null, ramTotalBytes: gb(8),
      volumes: [vol('C:', 'Sistema', 500, 93)],
      antivirus: avState('Windows Defender', true, false),
      osInfo: osInfoState('Windows 10 Pro', '19045.3570', 'Lenovo'),
      network: networkState('10.0.1.22', 100),
      windowsUpdate: wuState(60, 8),
      agentVersion: '1.0.0', agentMemBytes: mb(18),
      physicalDisks: [basicDisk('Z3015HXR', 'ST500DM002-1BD142', 'HDD', { tempC: 48, wearPct: 65, hours: 32400 })],
    },
    // LAPTOP-MARTI: batería sana (89.7 %)
    {
      cpuAvgPct: 30, memoryUsedAvgPct: 55, ramTotalBytes: gb(16),
      volumes: [vol('C:', 'Sistema', 512, 60)],
      antivirus: avState('Windows Defender', true, true),
      osInfo: osInfoState('Windows 11 Pro', '22621.2715', 'Dell'),
      network: networkState('10.0.1.30', 100),
      windowsUpdate: wuState(15, 0),
      agentVersion: '1.0.0', agentMemBytes: mb(22),
      onBattery: true, loggedOnUser: 'MARTI\\jmarti',
      physicalDisks: [nvmeDisk('S5GXNX0R7654B', 'Samsung SSD 980 Pro 1TB', { tempC: 43, wearPct: 12, hours: 2880, spare: 100 })],
      batteries: { status: 'ok', items: [{ name: 'DELL BATT01', manufacturer: 'DELL', chemistry: 'LION', serial: 'DL20240410', design_capacity_mwh: { value: 58000, status: 'ok' }, full_charge_capacity_mwh: { value: 52000, status: 'ok' }, cycle_count: { value: 95, status: 'ok' }, voltage_now_mv: { value: 11250, status: 'ok' }, charging_status: 'discharging', source: 'ioctl' }] },
    },
  ];

  for (let i = 0; i < martiDevs.length; i++) {
    const d = martiDevs[i]; const s = martiDcsData[i];
    await tx.insert(schema.deviceCurrentState).values({
      deviceId: d.id, organizationId: org.id,
      cpuAvgPct: s.cpuAvgPct ?? null, memoryUsedAvgPct: s.memoryUsedAvgPct ?? null, ramTotalBytes: s.ramTotalBytes,
      volumes: s.volumes, antivirus: s.antivirus, osInfo: s.osInfo, network: s.network,
      windowsUpdate: s.windowsUpdate, agentVersion: s.agentVersion, agentMemBytes: s.agentMemBytes,
      loggedOnUser: (s as { loggedOnUser?: string }).loggedOnUser ?? null,
      onBattery:    (s as { onBattery?: boolean }).onBattery ?? null,
      physicalDisks: (s as { physicalDisks?: unknown[] }).physicalDisks ?? null,
      batteries:    (s as { batteries?: unknown }).batteries ?? null,
      lastDailyAt: daysAgo(1), updatedAt: new Date(),
    });
    await tx.insert(schema.dailyReports).values({
      deviceId: d.id, organizationId: org.id, collectedAt: daysAgo(1),
      physicalDisks: (s as { physicalDisks?: unknown[] }).physicalDisks ?? [],
      windowsUpdate: s.windowsUpdate,
    });
    await tx.insert(schema.agentEvents).values([
      { deviceId: d.id, organizationId: org.id, eventType: 'system_boot', occurredAt: daysAgo(2), data: {} },
    ]);
    if (d.deviceTypeHint === 'laptop') {
      await tx.insert(schema.agentEvents).values({
        deviceId: d.id, organizationId: org.id, eventType: 'system_shutdown', occurredAt: d.lastSeenAt!, data: { reason: 'normal_shutdown' },
      });
    }
  }

  // ── Transportes Vall ───────────────────────────────────────────────────────
  const [vall] = await tx.insert(schema.clients)
    .values({ organizationId: org.id, name: 'Transportes Vall' }).returning();

  const [vallSede] = await tx.insert(schema.sites)
    .values({ organizationId: org.id, clientId: vall.id, name: 'Sede Logística' }).returning();

  await tx.insert(schema.enrollmentTokens).values({
    organizationId: org.id, clientId: vall.id, siteId: vallSede.id,
    tokenHash: 'demo_hash_vall', tokenPrefix: 'vx_demo3', label: 'Alta inicial',
  });

  const vallDevs = await tx.insert(schema.devices).values([
    { organizationId: org.id, clientId: vall.id, siteId: vallSede.id, hostname: 'SRV-VALL',    status: 'active', deviceTypeHint: 'server', credentialHash: 'demoB', lastSeenAt: minsAgo(5),  agentVersion: '1.0.0' },
    { organizationId: org.id, clientId: vall.id, siteId: vallSede.id, hostname: 'PC-OFICINA1', status: 'active', deviceTypeHint: 'pc',     credentialHash: 'demoC', lastSeenAt: minsAgo(3),  agentVersion: '1.0.0' },
    { organizationId: org.id, clientId: vall.id, siteId: vallSede.id, hostname: 'PC-OFICINA2', status: 'active', deviceTypeHint: 'pc',     credentialHash: 'demoD', lastSeenAt: minsAgo(4),  agentVersion: '1.0.0' },
    { organizationId: org.id, clientId: vall.id, siteId: vallSede.id, hostname: 'LAPTOP-VAL1', status: 'active', deviceTypeHint: 'laptop', credentialHash: 'demoE', lastSeenAt: daysAgo(1),  agentVersion: '1.0.0' },
    { organizationId: org.id, clientId: vall.id, siteId: vallSede.id, hostname: 'LAPTOP-VAL2', status: 'active', deviceTypeHint: 'laptop', credentialHash: 'demoF', lastSeenAt: daysAgo(2),  agentVersion: '1.0.0' },
    { organizationId: org.id, clientId: vall.id, siteId: vallSede.id, hostname: 'LAPTOP-VAL3', status: 'active', deviceTypeHint: 'laptop', credentialHash: 'demoG', lastSeenAt: daysAgo(3),  agentVersion: '1.0.0' },
    { organizationId: org.id, clientId: vall.id, siteId: vallSede.id, hostname: 'LAPTOP-VAL4', status: 'active', deviceTypeHint: 'laptop', credentialHash: 'demoH', lastSeenAt: minsAgo(15), agentVersion: '1.0.0' },
    { organizationId: org.id, clientId: vall.id, siteId: vallSede.id, hostname: 'LAPTOP-VAL5', status: 'active', deviceTypeHint: 'laptop', credentialHash: 'demoI', lastSeenAt: minsAgo(20), agentVersion: '1.0.0' },
  ]).returning();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const vallDcsData: any[] = [
    // SRV-VALL: ok
    {
      cpuAvgPct: 42, memoryUsedAvgPct: 55, ramTotalBytes: gb(64),
      volumes: [vol('C:', 'Sistema', 1000, 45), vol('D:', 'Backups', 8000, 30)],
      antivirus: avState('ESET Server Security', true, true),
      osInfo: osInfoState('Windows Server 2019', '17763.4252'),
      network: networkState('172.16.0.10', 1000),
      windowsUpdate: wuState(20, 0),
      agentVersion: '1.0.0', agentMemBytes: mb(35),
      physicalDisks: [nvmeDisk('BTPY11480MRJ1P2DGN', 'INTEL SSDPEKNW512G8', { tempC: 38, wearPct: 30, hours: 17280, spare: 95, source: 'nvme_intel_rst' })],
    },
    // PC-OFICINA1: ok
    {
      cpuAvgPct: 22, memoryUsedAvgPct: 48, ramTotalBytes: gb(8),
      volumes: [vol('C:', 'Sistema', 256, 55)],
      antivirus: avState('Windows Defender', true, true),
      osInfo: osInfoState('Windows 10 Pro', '19045.3570'),
      network: networkState('172.16.0.21', 100),
      windowsUpdate: wuState(14, 0),
      agentVersion: '1.0.0', agentMemBytes: mb(19),
      physicalDisks: [basicDisk('WD-WCC4N0432102', 'WDC WD5000AAKX-003CA0', 'HDD', { tempC: 34, wearPct: 40, hours: 21600 })],
    },
    // PC-OFICINA2: ok
    {
      cpuAvgPct: 18, memoryUsedAvgPct: 42, ramTotalBytes: gb(8),
      volumes: [vol('C:', 'Sistema', 256, 48)],
      antivirus: avState('Windows Defender', true, true),
      osInfo: osInfoState('Windows 10 Pro', '19045.3570'),
      network: networkState('172.16.0.22', 100),
      windowsUpdate: wuState(14, 0),
      agentVersion: '1.0.0', agentMemBytes: mb(19),
      physicalDisks: [basicDisk('Z8A0XBFT', 'ST500LM021-1KJ152', 'SSD', { tempC: 33, wearPct: 18, hours: 9360 })],
    },
    // LAPTOP-VAL1: batería sana (91.7 %)
    {
      cpuAvgPct: null, memoryUsedAvgPct: null, ramTotalBytes: gb(16),
      volumes: [vol('C:', 'Sistema', 512, 65)],
      antivirus: avState('Windows Defender', true, true),
      osInfo: osInfoState('Windows 11 Pro', '22621.2715'),
      network: networkState('172.16.0.30', 100),
      windowsUpdate: wuState(5, 0),
      agentVersion: '1.0.0', agentMemBytes: mb(21),
      physicalDisks: [nvmeDisk('S5GXNX0R7654C', 'Samsung SSD 980 1TB', { tempC: 41, wearPct: 9, hours: 1920, spare: 100 })],
      batteries: { status: 'ok', items: [{ name: 'Batería 0', manufacturer: 'SMP', chemistry: 'LION', serial: 'SMP20230812', design_capacity_mwh: { value: 60000, status: 'ok' }, full_charge_capacity_mwh: { value: 55000, status: 'ok' }, cycle_count: { value: 120, status: 'ok' }, voltage_now_mv: { value: 11100, status: 'ok' }, charging_status: 'discharging', source: 'ioctl' }] },
    },
    // LAPTOP-VAL2: batería a vigilar (60 %)
    {
      cpuAvgPct: null, memoryUsedAvgPct: null, ramTotalBytes: gb(16),
      volumes: [vol('C:', 'Sistema', 512, 60)],
      antivirus: avState('Windows Defender', true, true),
      osInfo: osInfoState('Windows 11 Pro', '22621.2715'),
      network: networkState('172.16.0.31', 100),
      windowsUpdate: wuState(5, 0),
      agentVersion: '1.0.0', agentMemBytes: mb(21),
      physicalDisks: [nvmeDisk('210512H400DX', 'WDC PC SN750 WDS512G1X0E', { tempC: 39, wearPct: 11, hours: 2160, spare: 100 })],
      batteries: { status: 'ok', items: [{ name: 'Batería 0', manufacturer: 'LGC', chemistry: 'LION', serial: 'LGC20210506', design_capacity_mwh: { value: 50000, status: 'ok' }, full_charge_capacity_mwh: { value: 30000, status: 'ok' }, cycle_count: { value: 420, status: 'ok' }, voltage_now_mv: { value: 11050, status: 'ok' }, charging_status: 'ac', source: 'ioctl' }] },
    },
    // LAPTOP-VAL3: batería a cambiar (41.7 %)
    {
      cpuAvgPct: null, memoryUsedAvgPct: null, ramTotalBytes: gb(16),
      volumes: [vol('C:', 'Sistema', 512, 58)],
      antivirus: avState('Windows Defender', true, true),
      osInfo: osInfoState('Windows 11 Pro', '22621.2715'),
      network: networkState('172.16.0.32', 100),
      windowsUpdate: wuState(5, 0),
      agentVersion: '1.0.0', agentMemBytes: mb(21),
      physicalDisks: [nvmeDisk('S5GXNX0R7654D', 'Samsung SSD 980 1TB', { tempC: 40, wearPct: 7, hours: 1440, spare: 100 })],
      batteries: { status: 'ok', items: [{ name: 'Batería 0', manufacturer: 'SMP', chemistry: 'LION', serial: 'SMP20190320', design_capacity_mwh: { value: 48000, status: 'ok' }, full_charge_capacity_mwh: { value: 20000, status: 'ok' }, cycle_count: { value: 710, status: 'ok' }, voltage_now_mv: { value: 10900, status: 'ok' }, charging_status: 'ac', source: 'ioctl' }] },
    },
    // LAPTOP-VAL4: batería inaccesible
    {
      cpuAvgPct: null, memoryUsedAvgPct: null, ramTotalBytes: gb(16),
      volumes: [vol('C:', 'Sistema', 512, 50)],
      antivirus: avState('Windows Defender', true, true),
      osInfo: osInfoState('Windows 11 Pro', '22621.2715'),
      network: networkState('172.16.0.33', 100),
      windowsUpdate: wuState(10, 0),
      agentVersion: '1.0.0', agentMemBytes: mb(21),
      physicalDisks: [nvmeDisk('S5GXNX0R7654E', 'Samsung SSD 980 1TB', { tempC: 38, wearPct: 5, hours: 960, spare: 100 })],
      batteries: { status: 'inaccessible' },
    },
    // LAPTOP-VAL5: batería ausente
    {
      cpuAvgPct: null, memoryUsedAvgPct: null, ramTotalBytes: gb(8),
      volumes: [vol('C:', 'Sistema', 256, 45)],
      antivirus: avState('Windows Defender', true, true),
      osInfo: osInfoState('Windows 10 Pro', '19045.3570'),
      network: networkState('172.16.0.34', 100),
      windowsUpdate: wuState(30, 2),
      agentVersion: '1.0.0', agentMemBytes: mb(20),
      physicalDisks: [basicDisk('WD-WCC4N0432103', 'WDC WD5000AAKX-003CA0', 'SSD', { tempC: 35, wearPct: 25, hours: 7200 })],
      batteries: { status: 'absent' },
    },
  ];

  for (let i = 0; i < vallDevs.length; i++) {
    const d = vallDevs[i]; const s = vallDcsData[i];
    await tx.insert(schema.deviceCurrentState).values({
      deviceId: d.id, organizationId: org.id,
      cpuAvgPct: s.cpuAvgPct ?? null, memoryUsedAvgPct: s.memoryUsedAvgPct ?? null, ramTotalBytes: s.ramTotalBytes,
      volumes: s.volumes, antivirus: s.antivirus, osInfo: s.osInfo, network: s.network,
      windowsUpdate: s.windowsUpdate, agentVersion: s.agentVersion, agentMemBytes: s.agentMemBytes,
      physicalDisks: (s as { physicalDisks?: unknown[] }).physicalDisks ?? null,
      batteries:    (s as { batteries?: unknown }).batteries ?? null,
      lastDailyAt: daysAgo(1), updatedAt: new Date(),
    });
    await tx.insert(schema.dailyReports).values({
      deviceId: d.id, organizationId: org.id, collectedAt: daysAgo(1),
      physicalDisks: (s as { physicalDisks?: unknown[] }).physicalDisks ?? [],
      windowsUpdate: s.windowsUpdate,
    });
    // Todos los dispositivos tienen boot reciente; laptops además tienen shutdown
    await tx.insert(schema.agentEvents).values({
      deviceId: d.id, organizationId: org.id, eventType: 'system_boot', occurredAt: daysAgo(d.deviceTypeHint === 'laptop' ? 1 : 0.1), data: {},
    });
    if (d.deviceTypeHint === 'laptop') {
      await tx.insert(schema.agentEvents).values({
        deviceId: d.id, organizationId: org.id, eventType: 'system_shutdown', occurredAt: d.lastSeenAt!, data: { reason: 'normal_shutdown' },
      });
    }
  }

  // ── battery_daily_readings de demo ─────────────────────────────────────────
  // Solo para laptops con batteries.status === 'ok'; insertamos los últimos 3 días
  type BatBit = { deviceId: string; orgId: string; item: { name: string; manufacturer?: string; chemistry?: string; serial?: string; design_capacity_mwh?: { value?: number; status: string }; full_charge_capacity_mwh?: { value?: number; status: string }; cycle_count?: { value?: number; status: string }; voltage_now_mv?: { value?: number; status: string }; charging_status?: string; source?: string } };
  const batBits: BatBit[] = [];
  const allLaptopsWithBat: Array<{ dev: typeof vallDevs[0]; s: typeof vallDcsData[0] }> = [
    { dev: martiDevs[3]!, s: martiDcsData[3]! },
    { dev: vallDevs[3]!,  s: vallDcsData[3]! },
    { dev: vallDevs[4]!,  s: vallDcsData[4]! },
    { dev: vallDevs[5]!,  s: vallDcsData[5]! },
  ];
  for (const { dev, s } of allLaptopsWithBat) {
    const bats = (s as { batteries?: { status: string; items?: unknown[] } }).batteries;
    if (!bats || bats.status !== 'ok' || !bats.items?.length) continue;
    batBits.push({ deviceId: dev.id, orgId: org.id, item: bats.items[0] as BatBit['item'] });
  }
  for (const { deviceId, orgId, item } of batBits) {
    for (let d = 2; d >= 0; d--) {
      await tx.insert(schema.batteryDailyReadings).values({
        deviceId, organizationId: orgId,
        collectedDate: isoDate(d),
        name:         item.name,
        manufacturer: item.manufacturer ?? null,
        chemistry:    item.chemistry    ?? null,
        serial:       item.serial       ?? null,
        designCapacityMwh:     item.design_capacity_mwh     ?? null,
        fullChargeCapacityMwh: item.full_charge_capacity_mwh ?? null,
        cycleCount:   item.cycle_count   ?? null,
        voltageNowMv: item.voltage_now_mv ?? null,
        chargingStatus: item.charging_status ?? null,
        source:        item.source        ?? null,
        possibleReplacement: false,
      }).onConflictDoNothing();
    }
  }
  console.log(`  ✓ battery_daily_readings: ${batBits.length * 3} filas`);

  // ── Métricas 5min últimos 7 días ────────────────────────────────────────────
  const allDevs = [...serraDevs, ...martiDevs, ...vallDevs];
  const activeDevs = allDevs.filter(d => d.lastSeenAt && (Date.now() - d.lastSeenAt.getTime()) < 15 * 60_000);

  for (let dayOffset = 6; dayOffset >= 0; dayOffset--) {
    for (const dev of activeDevs) {
      const periodStart = new Date(Date.now() - dayOffset * 86_400_000 - 5 * 60_000);
      const periodEnd   = new Date(periodStart.getTime() + 5 * 60_000);
      await tx.insert(schema.metrics5min).values({
        deviceId: dev.id, organizationId: org.id,
        periodStart, periodEnd, samples: 5,
        cpuAvgPct: Math.random() * 30 + 5,
        cpuMaxPct: Math.random() * 60 + 20,
        memoryUsedAvgPct: Math.random() * 40 + 20,
        memoryUsedMaxPct: Math.random() * 60 + 30,
      }).onConflictDoNothing();
    }
  }

  // ── Equipos pendientes de asignar ─────────────────────────────────────────
  const { createHash } = await import('node:crypto');
  function fakeHash(s: string) { return createHash('sha256').update(s).digest('hex'); }

  const pendingDevs = await tx.insert(schema.devices).values([
    {
      organizationId: org.id,
      hostname: 'PC-NUEVO-RECEPCION',
      credentialHash: fakeHash(`demo-pending-1-${Date.now()}`),
      status: 'pending_assignment',
      publicIp: '82.98.12.44',
      deviceTypeHint: 'desktop',
      lastSeenAt: minsAgo(3),
    },
    {
      organizationId: org.id,
      hostname: 'SRV-NUEVO-SERVIDOR',
      credentialHash: fakeHash(`demo-pending-2-${Date.now()}`),
      status: 'pending_assignment',
      publicIp: '82.98.12.45',
      deviceTypeHint: 'server',
      lastSeenAt: minsAgo(45),
    },
  ]).returning();

  for (const dev of pendingDevs) {
    await tx.insert(schema.deviceCurrentState).values({
      deviceId: dev.id, organizationId: org.id,
      osInfo: dev.deviceTypeHint === 'server'
        ? osInfoState('Windows Server 2022', '20348.2762', 'Dell Inc.')
        : osInfoState('Windows 11 Pro', '22631.4602'),
      network: networkState(dev.publicIp!, 1000),
      updatedAt: new Date(),
    });
  }

  // ── 4 equipos de demostración SMART ───────────────────────────────────────
  // Se añaden a Despacho Martí (1ª sede)
  const SMART_HOSTNAMES = ['DEMO-SANO', 'DEMO-VIGILAR', 'DEMO-CAMBIAR', 'DEMO-SINDATOS'];

  // Limpiar equipos de demo SMART anteriores
  const existingSmart = await tx.select({ id: schema.devices.id })
    .from(schema.devices)
    .where(and(eq(schema.devices.organizationId, org.id), inArray(schema.devices.hostname, SMART_HOSTNAMES)));
  if (existingSmart.length > 0) {
    const smartIds = existingSmart.map(d => d.id);
    // Limpiar lecturas y registros de disco anteriores
    await tx.delete(schema.diskDailyReadings).where(inArray(schema.diskDailyReadings.deviceId, smartIds));
    await tx.delete(schema.physicalDiskRegistry).where(inArray(schema.physicalDiskRegistry.deviceId, smartIds));
    await tx.delete(schema.dailyReports).where(inArray(schema.dailyReports.deviceId, smartIds));
    await tx.delete(schema.deviceCurrentState).where(inArray(schema.deviceCurrentState.deviceId, smartIds));
    await tx.delete(schema.devices).where(inArray(schema.devices.id, smartIds));
    console.log('🗑  Equipos SMART demo anteriores eliminados.');
  }

  // Disco sano: Intel RST, wear 12 %, temp 38 °C, spare 100 %, sin errores
  const diskSano = {
    serial: 'DEMO-SERIAL-SANO-01',
    serial_windows: '0000_0000_0100_DEMO_SANO_0001',
    nvme_model: 'INTEL SSDPEKNW512G8',
    health: 'Healthy', predict_failure: false,
    temperature_c:             normalizeMeasuredValue('temperature_c',             { value: 38,  status: 'ok' }),
    wear_pct:                  normalizeMeasuredValue('wear_pct',                  { value: 12,  status: 'ok' }),
    power_on_hours:            normalizeMeasuredValue('power_on_hours',            { value: 4320, status: 'ok' }),
    power_cycles:              normalizeMeasuredValue('power_cycles',              { value: 850, status: 'ok' }),
    available_spare:           normalizeMeasuredValue('available_spare',           { value: 100, status: 'ok' }),
    available_spare_threshold: normalizeMeasuredValue('available_spare_threshold', { value: 10,  status: 'ok' }),
    critical_warning:          normalizeMeasuredValue('critical_warning',          { value: 0,   status: 'ok' }),
    unsafe_shutdowns:          normalizeMeasuredValue('unsafe_shutdowns',          { value: 3,   status: 'ok' }),
    media_errors:              normalizeMeasuredValue('media_errors',              { value: 0,   status: 'ok' }),
    data_units_read_gb:        normalizeMeasuredValue('data_units_read_gb',        { value: 2048, status: 'ok' }),
    data_units_written_gb:     normalizeMeasuredValue('data_units_written_gb',     { value: 1024, status: 'ok' }),
    smart_source: 'Intel RST',
  };

  // Disco Vigilar: wear 83 %, temp 72 °C
  const diskVigilar = {
    serial: 'DEMO-SERIAL-VIGILAR-01',
    serial_windows: '0000_0000_0100_DEMO_VIGI_0001',
    nvme_model: 'Samsung SSD 980 Pro 1TB',
    health: 'Healthy', predict_failure: false,
    temperature_c:             normalizeMeasuredValue('temperature_c',             { value: 72, status: 'ok' }),
    wear_pct:                  normalizeMeasuredValue('wear_pct',                  { value: 83, status: 'ok' }),
    power_on_hours:            normalizeMeasuredValue('power_on_hours',            { value: 18000, status: 'ok' }),
    power_cycles:              normalizeMeasuredValue('power_cycles',              { value: 2100, status: 'ok' }),
    available_spare:           normalizeMeasuredValue('available_spare',           { value: 100, status: 'ok' }),
    available_spare_threshold: normalizeMeasuredValue('available_spare_threshold', { value: 10,  status: 'ok' }),
    critical_warning:          normalizeMeasuredValue('critical_warning',          { value: 0,   status: 'ok' }),
    media_errors:              normalizeMeasuredValue('media_errors',              { value: 0,   status: 'ok' }),
    smart_source: 'Intel RST',
  };

  // Disco Cambiar: wear 92 %, critical_warning 4 (bit 2 = fiabilidad degradada)
  const diskCambiar = {
    serial: 'DEMO-SERIAL-CAMBIAR-01',
    serial_windows: '0000_0000_0100_DEMO_CAMB_0001',
    nvme_model: 'WDC PC SN730 SDBPNTY-512G',
    health: 'Healthy', predict_failure: false,
    temperature_c:             normalizeMeasuredValue('temperature_c',             { value: 65, status: 'ok' }),
    wear_pct:                  normalizeMeasuredValue('wear_pct',                  { value: 92, status: 'ok' }),
    power_on_hours:            normalizeMeasuredValue('power_on_hours',            { value: 35000, status: 'ok' }),
    available_spare:           normalizeMeasuredValue('available_spare',           { value: 100, status: 'ok' }),
    available_spare_threshold: normalizeMeasuredValue('available_spare_threshold', { value: 10,  status: 'ok' }),
    critical_warning:          normalizeMeasuredValue('critical_warning',          { value: 4,   status: 'ok' }),
    media_errors:              normalizeMeasuredValue('media_errors',              { value: 0,   status: 'ok' }),
    smart_source: 'Intel RST',
  };

  // Disco Sin datos: MSFT, todos not_supported / inaccessible
  const diskSinDatos = {
    serial: 'DEMO-SERIAL-SINDAT-01',
    serial_windows: 'DEMO_WIN_SINDAT_01',
    nvme_model: 'WDC PC SN730',
    health: 'Healthy', predict_failure: false,
    temperature_c:             { status: 'not_supported' },
    wear_pct:                  { status: 'not_supported' },
    power_on_hours:            { status: 'inaccessible' },
    power_cycles:              { status: 'inaccessible' },
    available_spare:           { status: 'not_supported' },
    available_spare_threshold: { status: 'not_supported' },
    critical_warning:          { status: 'not_supported' },
    media_errors:              { status: 'not_supported' },
    smart_source: 'MSFT',
  };

  const smartDiskData = [
    { hostname: 'DEMO-SANO',     disk: diskSano,     label: 'Sano'               },
    { hostname: 'DEMO-VIGILAR',  disk: diskVigilar,  label: 'Vigilar'            },
    { hostname: 'DEMO-CAMBIAR',  disk: diskCambiar,  label: 'Cambiar'            },
    { hostname: 'DEMO-SINDATOS', disk: diskSinDatos, label: 'Sin datos suficientes' },
  ];

  for (const { hostname, disk, label } of smartDiskData) {
    const [dev] = await tx.insert(schema.devices).values({
      organizationId: org.id,
      clientId: marti.id,
      siteId: martiSede.id,
      hostname,
      status: 'active',
      deviceTypeHint: 'pc',
      credentialHash: `demo-smart-${hostname.toLowerCase()}`,
      lastSeenAt: minsAgo(10),
      agentVersion: '1.0.0',
    }).returning();

    const disks = [disk];
    await tx.insert(schema.deviceCurrentState).values({
      deviceId: dev.id, organizationId: org.id,
      physicalDisks: disks,
      cpuAvgPct: 20, memoryUsedAvgPct: 40, ramTotalBytes: gb(16),
      osInfo: osInfoState('Windows 11 Pro', '22631.4602'),
      antivirus: avState('Windows Defender', true, true),
      windowsUpdate: wuState(5, 0),
      agentVersion: '1.0.0', agentMemBytes: mb(20),
      lastDailyAt: daysAgo(1), updatedAt: new Date(),
    });

    // daily_reports
    const collectedAt = daysAgo(1);
    await tx.insert(schema.dailyReports).values({
      deviceId: dev.id, organizationId: org.id,
      collectedAt,
      physicalDisks: disks,
      windowsUpdate: wuState(5, 0),
    }).onConflictDoNothing();

    // physical_disk_registry + disk_daily_readings
    const diskSerial    = normalizeSerial(disk.serial ?? null);
    const diskSerialWin = isGenericSerial(disk.serial_windows) ? null : disk.serial_windows ?? null;
    const diskModel     = normalizeModel((disk as { nvme_model?: string }).nvme_model ?? null);

    if (diskSerial !== null || diskSerialWin !== null) {
      const [reg] = await tx.insert(schema.physicalDiskRegistry).values({
        organizationId: org.id,
        deviceId: dev.id,
        serial:        diskSerial,
        serialWindows: diskSerialWin,
        model:         diskModel,
        firstSeenAt:   collectedAt,
        lastSeenAt:    collectedAt,
      }).onConflictDoNothing().returning();

      if (reg) {
        await tx.insert(schema.diskDailyReadings).values({
          registryId:             reg.id,
          deviceId:               dev.id,
          organizationId:         org.id,
          collectedDate:          collectedAt.toISOString().slice(0, 10),
          health:                 (disk as { health?: string }).health ?? null,
          predictFailure:         (disk as { predict_failure?: boolean }).predict_failure ?? null,
          temperatureC:           (disk as { temperature_c?: unknown }).temperature_c   ?? null,
          wearPct:                (disk as { wear_pct?: unknown }).wear_pct             ?? null,
          powerOnHours:           (disk as { power_on_hours?: unknown }).power_on_hours ?? null,
          powerCycles:            (disk as { power_cycles?: unknown }).power_cycles     ?? null,
          availableSpare:         (disk as { available_spare?: unknown }).available_spare ?? null,
          availableSpareThreshold:(disk as { available_spare_threshold?: unknown }).available_spare_threshold ?? null,
          criticalWarning:        (disk as { critical_warning?: unknown }).critical_warning ?? null,
          unsafeShutdowns:        (disk as { unsafe_shutdowns?: unknown }).unsafe_shutdowns ?? null,
          mediaErrors:            (disk as { media_errors?: unknown }).media_errors     ?? null,
          smartSource:            (disk as { smart_source?: string }).smart_source      ?? null,
        }).onConflictDoNothing();
      }
    }

    console.log(`✔  ${hostname}: disco ${label}`);
  }

  console.log(`✔  Clínica Serra:     ${serraDevs.length} dispositivos (SRV-CLINICA: AV+discos críticos; SRV-NORTE: actualizaciones 48d)`);
  console.log(`✔  Despacho Martí:    ${martiDevs.length} dispositivos (PC-RECEP: 93 % disco, AV desactualizado)`);
  console.log(`✔  Transportes Vall:  ${vallDevs.length} dispositivos (laptops apagadas normalmente, estado ok)`);
  console.log(`✔  Pendientes:        ${pendingDevs.length} equipos nuevos sin asignar`);
  console.log('\n✅  Datos de demo creados. Ejecuta npm run dev para ver el panel.');


  }); // end transaction

  await sql.end();
}

main().catch(err => {
  console.error('Error:', err);
  process.exit(1);
});
