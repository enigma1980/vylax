import {
  pgTable,
  pgEnum,
  uuid,
  text,
  boolean,
  integer,
  smallint,
  real,
  jsonb,
  timestamp,
  bigint,
  date,
  varchar,
  index,
  uniqueIndex,
  primaryKey,
} from 'drizzle-orm/pg-core';
import { relations } from 'drizzle-orm';

// ---------------------------------------------------------------------------
// Sesiones de usuario
// ---------------------------------------------------------------------------
export const sessions = pgTable(
  'sessions',
  {
    id:            uuid('id').primaryKey().defaultRandom(),
    tokenHash:     text('token_hash').notNull(),
    userId:        uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    orgId:         uuid('org_id').references(() => organizations.id, { onDelete: 'set null' }),
    mfaVerifiedAt: timestamp('mfa_verified_at', { withTimezone: true }),
    lastActiveAt:  timestamp('last_active_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt:     timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt:     timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    ip:            text('ip'),
    userAgent:     text('user_agent'),
  },
  (t) => [uniqueIndex('sessions_token_hash_idx').on(t.tokenHash)],
);

// ---------------------------------------------------------------------------
// Dispositivos de confianza (cookie "recordar 30 días")
// ---------------------------------------------------------------------------
export const trustedDevices = pgTable('trusted_devices', {
  id:        uuid('id').primaryKey().defaultRandom(),
  tokenHash: text('token_hash').notNull(),
  userId:    uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  userAgent: text('user_agent'),
});

// ---------------------------------------------------------------------------
// Registro de auditoría de accesos y cambios de configuración
// ---------------------------------------------------------------------------
export const auditLog = pgTable(
  'audit_log',
  {
    id:        uuid('id').primaryKey().defaultRandom(),
    userId:    uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    orgId:     uuid('org_id').references(() => organizations.id, { onDelete: 'set null' }),
    event:     text('event').notNull(),
    // 'login_ok' | 'login_failed' | 'lockout' | '2fa_ok' | '2fa_failed'
    // | 'logout' | 'org_changed' | 'password_changed' | '2fa_reset'
    ip:        text('ip'),
    userAgent: text('user_agent'),
    metadata:  jsonb('metadata'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('audit_log_user_idx').on(t.userId)],
);

// ---------------------------------------------------------------------------
// Timestamps UTC
// ---------------------------------------------------------------------------
const tstz = (name: string) => timestamp(name, { withTimezone: true });

// ---------------------------------------------------------------------------
// Organizaciones (inquilinos del SaaS)
// ---------------------------------------------------------------------------
export const organizations = pgTable('organizations', {
  id:                     uuid('id').primaryKey().defaultRandom(),
  name:                   text('name').notNull(),
  slug:                   text('slug').notNull().unique(),
  maxDevices:             integer('max_devices'),
  onboardingCompletedAt:  tstz('onboarding_completed_at'),
  onboardingStep:         integer('onboarding_step'),
  onboardingClientId:     uuid('onboarding_client_id'),
  onboardingTokenId:      uuid('onboarding_token_id'),
  createdAt:              tstz('created_at').notNull().defaultNow(),
});

// ---------------------------------------------------------------------------
// Usuarios de la plataforma
// ---------------------------------------------------------------------------
export const users = pgTable('users', {
  id:                    uuid('id').primaryKey().defaultRandom(),
  email:                 text('email').notNull().unique(),
  passwordHash:          text('password_hash').notNull(),
  twoFaMethod:           text('two_fa_method'),          // null | 'totp' | 'email'
  totpVerified:          boolean('totp_verified').notNull().default(false),
  totpSecretEncrypted:   text('totp_secret_encrypted'),  // AES-256-GCM, clave en VYLAX_ENCRYPTION_KEY
  totpLastStep:          integer('totp_last_step'),      // paso de tiempo del último código TOTP aceptado
  recoveryCodes:         jsonb('recovery_codes'),        // array de hashes argon2id
  emailCodeHash:         text('email_code_hash'),
  emailCodeExpiresAt:    tstz('email_code_expires_at'),
  emailCodeAttempts:     integer('email_code_attempts').notNull().default(0),
  passwordAttempts:      integer('password_attempts').notNull().default(0),
  passwordLockedUntil:   tstz('password_locked_until'),
  name:                  text('name'),
  isPlatformAdmin:       boolean('is_platform_admin').notNull().default(false),
  termsAcceptedVersion:  text('terms_accepted_version'),
  termsAcceptedAt:       tstz('terms_accepted_at'),
  createdAt:             tstz('created_at').notNull().defaultNow(),
  updatedAt:             tstz('updated_at').notNull().defaultNow(),
});

// ---------------------------------------------------------------------------
// Relación M:N usuario ↔ organización
// ---------------------------------------------------------------------------
export const userOrganizations = pgTable(
  'user_organizations',
  {
    userId:    uuid('user_id').notNull().references(() => users.id),
    orgId:     uuid('org_id').notNull().references(() => organizations.id),
    role:      text('role').notNull(), // 'admin' | 'technician'
    active:    boolean('active').notNull().default(true),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.orgId] })],
);

// ---------------------------------------------------------------------------
// Tokens de invitación (un solo uso, 7 días)
// ---------------------------------------------------------------------------
export const invitationTokens = pgTable(
  'invitation_tokens',
  {
    id:                uuid('id').primaryKey().defaultRandom(),
    tokenHash:         text('token_hash').notNull(),
    tokenPrefix:       varchar('token_prefix', { length: 8 }).notNull(),
    orgId:             uuid('org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    role:              text('role').notNull(), // 'admin' | 'technician'
    email:             text('email').notNull(),
    inviteeName:       text('invitee_name'),
    invitedByUserId:   uuid('invited_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    usedAt:            tstz('used_at'),
    usedByUserId:      uuid('used_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    revokedAt:         tstz('revoked_at'),
    expiresAt:         tstz('expires_at').notNull(),
    createdAt:         tstz('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('inv_tokens_org_idx').on(t.orgId),
    index('inv_tokens_prefix_idx').on(t.tokenPrefix),
    index('inv_tokens_email_idx').on(t.email),
  ],
);

// ---------------------------------------------------------------------------
// Clientes (empresas gestionadas por la organización)
// ---------------------------------------------------------------------------
export const clients = pgTable('clients', {
  id:             uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id),
  name:           text('name').notNull(),
  createdAt:      tstz('created_at').notNull().defaultNow(),
});

// ---------------------------------------------------------------------------
// Sedes
// ---------------------------------------------------------------------------
export const sites = pgTable('sites', {
  id:             uuid('id').primaryKey().defaultRandom(),
  clientId:       uuid('client_id').notNull().references(() => clients.id),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id),
  name:           text('name').notNull(),
  publicIps:      text('public_ips').array().notNull().default([]),
  createdAt:      tstz('created_at').notNull().defaultNow(),
});

// ---------------------------------------------------------------------------
// Tokens de alta
// Solo se guarda el hash SHA-256 y los 8 primeros caracteres del token completo.
// El token completo solo se muestra en el momento de creación.
// ---------------------------------------------------------------------------
export const enrollmentTokens = pgTable(
  'enrollment_tokens',
  {
    id:             uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    clientId:       uuid('client_id').references(() => clients.id),   // null → token de org (bandeja)
    siteId:         uuid('site_id').references(() => sites.id),       // null → sin sede asignada
    tokenHash:       text('token_hash').notNull(),                      // SHA-256 hex del token completo
    tokenPrefix:     varchar('token_prefix', { length: 8 }).notNull(), // primeros 8 chars (visualización)
    tokenEncrypted:  text('token_encrypted'),                          // AES-256-GCM cifrado; null en tokens legacy
    label:           text('label').notNull(),
    revokedAt:      tstz('revoked_at'),
    createdAt:      tstz('created_at').notNull().defaultNow(),
  },
  (t) => [index('enrollment_tokens_prefix_idx').on(t.tokenPrefix)],
);

// ---------------------------------------------------------------------------
// Dispositivos
// ---------------------------------------------------------------------------
export const devices = pgTable(
  'devices',
  {
    id:                 uuid('id').primaryKey().defaultRandom(),
    organizationId:     uuid('organization_id').notNull().references(() => organizations.id),
    clientId:           uuid('client_id').references(() => clients.id),
    siteId:             uuid('site_id').references(() => sites.id),
    origin:             text('origin').notNull().default('agent'), // 'agent' | 'probe'
    status:             text('status').notNull().default('pending_assignment'),
    // 'active' | 'pending_assignment' | 'pending_approval' | 'uninstalled'
    hostname:           text('hostname').notNull(),
    deviceTypeHint:     text('device_type_hint'),
    hardwareSmbiousUuid: text('hardware_smbios_uuid'), // null si es placeholder o no disponible
    hardwareSerial:     text('hardware_serial'),
    publicIp:           text('public_ip'),
    credentialHash:     text('credential_hash').notNull(), // SHA-256 hex del device_secret
    configVersion:      integer('config_version').notNull().default(1),
    enrollmentTokenId:  uuid('enrollment_token_id').references(() => enrollmentTokens.id),
    agentVersion:         text('agent_version'),
    deviceType:           text('device_type'),          // 'server'|'desktop'|'laptop'|'nas'|'ups'|null — confirmado por admin
    criticalServices:     jsonb('critical_services'),   // string[] de nombres internos de servicio (MSSQLSERVER…)
    credentialRevokedAt:  tstz('credential_revoked_at'), // non-null → el agente recibe 401
    createdAt:            tstz('created_at').notNull().defaultNow(),
    enrolledAt:           tstz('enrolled_at'),           // actualizado en cada enroll/re-enroll
    uninstalledAt:        tstz('uninstalled_at'),
    lastSeenAt:           tstz('last_seen_at'),
  },
  (t) => [
    index('devices_org_idx').on(t.organizationId),
    index('devices_smbios_idx').on(t.organizationId, t.hardwareSmbiousUuid),
  ],
);

// ---------------------------------------------------------------------------
// Estado actual del dispositivo (una fila por dispositivo, se sobrescribe)
// ---------------------------------------------------------------------------
export const deviceCurrentState = pgTable('device_current_state', {
  deviceId:       uuid('device_id').primaryKey().references(() => devices.id),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id),

  // De metrics
  cpuAvgPct:          real('cpu_avg_pct'),
  cpuMaxPct:          real('cpu_max_pct'),
  memoryUsedAvgPct:   real('memory_used_avg_pct'),
  memoryUsedMaxPct:   real('memory_used_max_pct'),
  ramTotalBytes:      bigint('ram_total_bytes', { mode: 'number' }),
  volumes:            jsonb('volumes'),
  services:           jsonb('services'),
  uptimeSecs:         integer('uptime_secs'),
  agentCpuPct:        real('agent_cpu_pct'),
  agentMemBytes:      bigint('agent_mem_bytes', { mode: 'number' }),

  // De status
  lastBootAt:            tstz('last_boot_at'),
  rebootPending:         boolean('reboot_pending'),
  rebootPendingReasons:  jsonb('reboot_pending_reasons'),
  antivirus:             jsonb('antivirus'),
  loggedOnUser:          text('logged_on_user'),
  network:               jsonb('network'),
  meteredConnection:     boolean('metered_connection'),
  onBattery:             boolean('on_battery'),
  inventoryHash:         text('inventory_hash'),

  // De daily
  physicalDisks:   jsonb('physical_disks'),
  windowsUpdate:   jsonb('windows_update'),
  batteries:       jsonb('batteries'),

  // De inventory
  osInfo:          jsonb('os_info'),

  // Meta
  lastReportAt:    tstz('last_report_at'),
  lastMetricsAt:   tstz('last_metrics_at'),
  lastStatusAt:    tstz('last_status_at'),
  lastDailyAt:     tstz('last_daily_at'),
  lastInventoryAt: tstz('last_inventory_at'),
  publicIp:        text('public_ip'),
  agentVersion:    text('agent_version'),
  updatedAt:       tstz('updated_at').notNull().defaultNow(),
});

// ---------------------------------------------------------------------------
// Métricas de 5 minutos (retención 7 días)
// ---------------------------------------------------------------------------
export const metrics5min = pgTable(
  'metrics_5min',
  {
    id:                 uuid('id').primaryKey().defaultRandom(),
    deviceId:           uuid('device_id').notNull().references(() => devices.id),
    organizationId:     uuid('organization_id').notNull().references(() => organizations.id),
    periodStart:        tstz('period_start').notNull(),
    periodEnd:          tstz('period_end').notNull(),
    samples:            integer('samples').notNull(),
    cpuAvgPct:          real('cpu_avg_pct'),
    cpuMaxPct:          real('cpu_max_pct'),
    memoryUsedAvgPct:   real('memory_used_avg_pct'),
    memoryUsedMaxPct:   real('memory_used_max_pct'),
    ramTotalBytes:      bigint('ram_total_bytes', { mode: 'number' }),
    volumes:            jsonb('volumes'),
    services:           jsonb('services'),
    uptimeSecs:         integer('uptime_secs'),
    agentCpuPct:        real('agent_cpu_pct'),
    agentMemBytes:      bigint('agent_mem_bytes', { mode: 'number' }),
    createdAt:          tstz('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('metrics_5min_device_period_idx').on(t.deviceId, t.periodStart),
    index('metrics_5min_org_idx').on(t.organizationId),
  ],
);

// ---------------------------------------------------------------------------
// Informes diarios SMART + Windows Update (retención 13 meses)
// ---------------------------------------------------------------------------
export const dailyReports = pgTable(
  'daily_reports',
  {
    id:             uuid('id').primaryKey().defaultRandom(),
    deviceId:       uuid('device_id').notNull().references(() => devices.id),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    collectedAt:    tstz('collected_at').notNull(),
    physicalDisks:  jsonb('physical_disks'),
    windowsUpdate:  jsonb('windows_update'),
    createdAt:      tstz('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('daily_reports_device_idx').on(t.deviceId),
    uniqueIndex('daily_reports_device_collected_at_idx').on(t.deviceId, t.collectedAt),
  ],
);

// ---------------------------------------------------------------------------
// Resumen diario de métricas — se llenará por proceso separado (reservado V1)
// ---------------------------------------------------------------------------
export const metricsDaily = pgTable(
  'metrics_daily',
  {
    deviceId:         uuid('device_id').notNull().references(() => devices.id),
    organizationId:   uuid('organization_id').notNull().references(() => organizations.id),
    day:              date('day').notNull(), // 'YYYY-MM-DD'
    cpuAvgPct:        real('cpu_avg_pct'),
    cpuMaxPct:        real('cpu_max_pct'),
    memoryUsedAvgPct: real('memory_used_avg_pct'),
    memoryUsedMaxPct: real('memory_used_max_pct'),
    volumesMinFree:   jsonb('volumes_min_free'), // { "C:": bytes_libres_mínimos }
    createdAt:        tstz('created_at').notNull().defaultNow(),
    updatedAt:        tstz('updated_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.deviceId, t.day] })],
);

// ---------------------------------------------------------------------------
// Instantáneas de inventario
// ---------------------------------------------------------------------------
export const inventorySnapshots = pgTable(
  'inventory_snapshots',
  {
    id:               uuid('id').primaryKey().defaultRandom(),
    deviceId:         uuid('device_id').notNull().references(() => devices.id),
    organizationId:   uuid('organization_id').notNull().references(() => organizations.id),
    collectedAt:      tstz('collected_at').notNull(),
    hash:             text('hash').notNull(),
    systemInfo:       jsonb('system_info'),
    cpuInfo:          jsonb('cpu_info'),
    memoryTotalBytes: bigint('memory_total_bytes', { mode: 'number' }),
    osInfo:           jsonb('os_info'),
    physicalDisks:    jsonb('physical_disks'),
    createdAt:        tstz('created_at').notNull().defaultNow(),
  },
  (t) => [index('inventory_snapshots_device_hash_idx').on(t.deviceId, t.hash)],
);

// ---------------------------------------------------------------------------
// Eventos del ciclo de vida del agente (auditoría indefinida)
// ---------------------------------------------------------------------------
export const agentEvents = pgTable(
  'agent_events',
  {
    id:             uuid('id').primaryKey().defaultRandom(),
    deviceId:       uuid('device_id').notNull().references(() => devices.id),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    eventType:      text('event_type').notNull(),
    occurredAt:     tstz('occurred_at').notNull(),
    data:           jsonb('data'),
    receivedAt:     tstz('received_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('agent_events_unique_idx').on(t.deviceId, t.eventType, t.occurredAt),
    index('agent_events_org_idx').on(t.organizationId),
  ],
);

// ---------------------------------------------------------------------------
// Registro de discos físicos (identidad longitudinal)
// ---------------------------------------------------------------------------
export const physicalDiskRegistry = pgTable(
  'physical_disk_registry',
  {
    id:               uuid('id').primaryKey().defaultRandom(),
    organizationId:   uuid('organization_id').notNull().references(() => organizations.id),
    deviceId:         uuid('device_id').references(() => devices.id),
    previousDeviceId: uuid('previous_device_id').references(() => devices.id),
    serial:           text('serial'),           // serial real normalizado; null si genérico
    serialWindows:    text('serial_windows'),   // serial_windows WMI; null si genérico
    model:            text('model'),
    firstSeenAt:      tstz('first_seen_at').notNull(),
    lastSeenAt:       tstz('last_seen_at').notNull(),
    replacedAt:       tstz('replaced_at'),
    createdAt:        tstz('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('pdr_device_idx').on(t.deviceId),
    index('pdr_org_idx').on(t.organizationId),
  ],
);

// ---------------------------------------------------------------------------
// Lecturas diarias por disco físico
// ---------------------------------------------------------------------------
export const diskDailyReadings = pgTable(
  'disk_daily_readings',
  {
    id:                     uuid('id').primaryKey().defaultRandom(),
    registryId:             uuid('registry_id').notNull().references(() => physicalDiskRegistry.id),
    deviceId:               uuid('device_id').notNull().references(() => devices.id),
    organizationId:         uuid('organization_id').notNull().references(() => organizations.id),
    collectedDate:          date('collected_date').notNull(), // 'YYYY-MM-DD' UTC
    health:                 text('health'),
    predictFailure:         boolean('predict_failure'),
    predictFailureAttr:     text('predict_failure_attr'),
    temperatureC:           jsonb('temperature_c'),
    wearPct:                jsonb('wear_pct'),
    powerOnHours:           jsonb('power_on_hours'),
    powerCycles:            jsonb('power_cycles'),
    availableSpare:         jsonb('available_spare'),
    availableSpareThreshold:jsonb('available_spare_threshold'),
    criticalWarning:        jsonb('critical_warning'),
    unsafeShutdowns:        jsonb('unsafe_shutdowns'),
    mediaErrors:            jsonb('media_errors'),
    dataUnitsReadGb:        jsonb('data_units_read_gb'),
    dataUnitsWrittenGb:     jsonb('data_units_written_gb'),
    smartSource:            text('smart_source'),
    bus:                    text('bus'),
    model:                  text('model'),
    reallocatedSectors:     jsonb('reallocated_sectors'),
    reallocatedEvents:      jsonb('reallocated_events'),
    pendingSectors:         jsonb('pending_sectors'),
    uncorrectableSectors:   jsonb('uncorrectable_sectors'),
    crcErrors:              jsonb('crc_errors'),
    healthPct:              jsonb('health_pct'),
    ataAttributes:          jsonb('ata_attributes'),
    createdAt:              tstz('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('ddr_registry_date_idx').on(t.registryId, t.collectedDate),
    index('ddr_device_date_idx').on(t.deviceId, t.collectedDate),
    index('ddr_org_idx').on(t.organizationId),
  ],
);

// ---------------------------------------------------------------------------
// Lecturas diarias de batería (retención 13 meses)
// ---------------------------------------------------------------------------
export const batteryDailyReadings = pgTable(
  'battery_daily_readings',
  {
    id:                    uuid('id').primaryKey().defaultRandom(),
    deviceId:              uuid('device_id').notNull().references(() => devices.id),
    organizationId:        uuid('organization_id').notNull().references(() => organizations.id),
    collectedDate:         date('collected_date').notNull(),
    // identidad
    name:                  text('name').notNull(),
    manufacturer:          text('manufacturer'),
    chemistry:             text('chemistry'),
    serial:                text('serial'),
    uniqueId:              text('unique_id'),
    identitySource:        text('identity_source'),
    // medidas (jsonb { value?, status })
    designCapacityMwh:     jsonb('design_capacity_mwh'),
    fullChargeCapacityMwh: jsonb('full_charge_capacity_mwh'),
    cycleCount:            jsonb('cycle_count'),
    voltageNowMv:          jsonb('voltage_now_mv'),
    manufactureDate:       jsonb('manufacture_date'), // { value?: string; status: string }
    // estado
    chargingStatus:        text('charging_status'),
    source:                text('source'),
    possibleReplacement:   boolean('possible_replacement').notNull().default(false),
    createdAt:             tstz('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('bdr_device_name_date_idx').on(t.deviceId, t.name, t.collectedDate),
    index('bdr_device_date_idx').on(t.deviceId, t.collectedDate),
    index('bdr_org_idx').on(t.organizationId),
  ],
);

// ---------------------------------------------------------------------------
// Alertas – paso 6
// ---------------------------------------------------------------------------
export const alertTypeEnum = pgEnum('alert_type', [
  'no_report', 'volume', 'disk_bad', 'antivirus', 'update', 'os_eol',
  'service_stopped', 'cpu_sustained', 'ram_sustained', 'reboot_pending', 'battery_bad',
]);

export const alertStatusEnum = pgEnum('alert_status', ['open', 'annotated', 'resolved']);

export const alertNotificationKindEnum = pgEnum('alert_notification_kind', [
  'opened', 'escalated', 'resolved', 'annotated', 'digest', 'test',
]);

export const alerts = pgTable(
  'alerts',
  {
    id:         uuid('id').primaryKey().defaultRandom(),
    orgId:      uuid('org_id').notNull().references(() => organizations.id),
    deviceId:   uuid('device_id').notNull().references(() => devices.id),
    type:       alertTypeEnum('type').notNull(),
    subject:    text('subject').notNull().default(''),
    severity:   text('severity').notNull(),
    status:     alertStatusEnum('status').notNull().default('open'),
    openedAt:   tstz('opened_at').notNull().defaultNow(),
    resolvedAt: tstz('resolved_at'),
    metadata:   jsonb('metadata'),
  },
  (t) => [
    // El índice único parcial se declara en la migración SQL (Drizzle no lo soporta nativamente).
    // Aquí añadimos solo los índices de búsqueda.
    index('alerts_org_status_idx').on(t.orgId, t.status),
    index('alerts_device_idx').on(t.deviceId),
  ],
);

export const alertSeverityLog = pgTable('alert_severity_log', {
  id:          uuid('id').primaryKey().defaultRandom(),
  alertId:     uuid('alert_id').notNull().references(() => alerts.id, { onDelete: 'cascade' }),
  oldSeverity: text('old_severity').notNull(),
  newSeverity: text('new_severity').notNull(),
  changedAt:   tstz('changed_at').notNull().defaultNow(),
});

export const alertAnnotations = pgTable('alert_annotations', {
  id:        uuid('id').primaryKey().defaultRandom(),
  alertId:   uuid('alert_id').notNull().references(() => alerts.id, { onDelete: 'cascade' }),
  userId:    uuid('user_id').notNull().references(() => users.id),
  note:      text('note'),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

export const alertNotifications = pgTable(
  'alert_notifications',
  {
    id:            uuid('id').primaryKey().defaultRandom(),
    alertId:       uuid('alert_id').references(() => alerts.id, { onDelete: 'set null' }),
    orgId:         uuid('org_id').notNull().references(() => organizations.id),
    kind:          alertNotificationKindEnum('kind').notNull(),
    channel:       text('channel').notNull(),
    status:        text('status').notNull().default('pending'),
    attempts:      smallint('attempts').notNull().default(0),
    nextAttemptAt: tstz('next_attempt_at').notNull().defaultNow(),
    payload:       jsonb('payload'),
    error:         text('error'),
    createdAt:     tstz('created_at').notNull().defaultNow(),
  },
  (t) => [index('alert_notifications_pending_idx').on(t.nextAttemptAt)],
);

export const orgAlertConfig = pgTable('org_alert_config', {
  orgId:                  uuid('org_id').primaryKey().references(() => organizations.id),
  emailRecipients:        text('email_recipients').array().notNull().default([]),
  digestHour:             smallint('digest_hour').notNull().default(8),
  digestTz:               text('digest_tz').notNull().default('Europe/Madrid'),
  lastDigestSentDate:     date('last_digest_sent_date'),
  alertsInitializedAt:    tstz('alerts_initialized_at'),
  webhookUrl:             text('webhook_url'),
  webhookSecretEncrypted: text('webhook_secret_encrypted'),
  updatedAt:              tstz('updated_at').notNull().defaultNow(),
});

export const maintenanceWindows = pgTable(
  'maintenance_windows',
  {
    id:                uuid('id').primaryKey().defaultRandom(),
    deviceId:          uuid('device_id').notNull().references(() => devices.id),
    orgId:             uuid('org_id').notNull().references(() => organizations.id),
    startsAt:          tstz('starts_at').notNull(),
    endsAt:            tstz('ends_at').notNull(),
    reason:            text('reason'),
    createdByUserId:   uuid('created_by_user_id').notNull().references(() => users.id),
    createdAt:         tstz('created_at').notNull().defaultNow(),
    endedEarlyAt:      tstz('ended_early_at'),
  },
  (t) => [index('maintenance_windows_device_idx').on(t.deviceId, t.startsAt, t.endsAt)],
);

// ---------------------------------------------------------------------------
// Hallazgos — reservado para Guaitiq Probe V3
// ---------------------------------------------------------------------------
export const findings = pgTable(
  'findings',
  {
    id:             uuid('id').primaryKey().defaultRandom(),
    deviceId:       uuid('device_id').notNull().references(() => devices.id),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id),
    severity:       text('severity').notNull(), // 'info' | 'warning' | 'critical'
    state:          text('state').notNull(),    // 'new' | 'false_positive' | 'accepted' | 'resolved'
    firstSeenAt:    tstz('first_seen_at').notNull(),
    lastSeenAt:     tstz('last_seen_at').notNull(),
    createdAt:      tstz('created_at').notNull().defaultNow(),
  },
  (t) => [index('findings_device_idx').on(t.deviceId)],
);

// ---------------------------------------------------------------------------
// Relaciones (necesarias para db.query.xxx)
// ---------------------------------------------------------------------------
export const organizationsRelations = relations(organizations, ({ many }) => ({
  memberships:       many(userOrganizations),
  clients:           many(clients),
  tokens:            many(enrollmentTokens),
  devices:           many(devices),
  invitationTokens:  many(invitationTokens),
}));

export const invitationTokensRelations = relations(invitationTokens, ({ one }) => ({
  organization: one(organizations, { fields: [invitationTokens.orgId],           references: [organizations.id] }),
  invitedBy:    one(users,         { fields: [invitationTokens.invitedByUserId],  references: [users.id] }),
  usedBy:       one(users,         { fields: [invitationTokens.usedByUserId],     references: [users.id] }),
}));

export const devicesRelations = relations(devices, ({ one, many }) => ({
  organization:  one(organizations,       { fields: [devices.organizationId], references: [organizations.id] }),
  client:        one(clients,             { fields: [devices.clientId],       references: [clients.id] }),
  site:          one(sites,               { fields: [devices.siteId],         references: [sites.id] }),
  currentState:  one(deviceCurrentState,  { fields: [devices.id],             references: [deviceCurrentState.deviceId] }),
  metrics:       many(metrics5min),
  events:        many(agentEvents),
}));

export const deviceCurrentStateRelations = relations(deviceCurrentState, ({ one }) => ({
  device: one(devices, { fields: [deviceCurrentState.deviceId], references: [devices.id] }),
}));
