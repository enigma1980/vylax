-- Migración 6b parte 2: registro de discos físicos y lecturas diarias
CREATE TABLE IF NOT EXISTS "physical_disk_registry" (
  "id"                  uuid        PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id"     uuid        NOT NULL REFERENCES "organizations"("id"),
  "device_id"           uuid        REFERENCES "devices"("id"),
  "previous_device_id"  uuid        REFERENCES "devices"("id"),
  "serial"              text,
  "serial_windows"      text,
  "model"               text,
  "first_seen_at"       timestamptz NOT NULL,
  "last_seen_at"        timestamptz NOT NULL,
  "replaced_at"         timestamptz,
  "created_at"          timestamptz NOT NULL DEFAULT now()
);

-- Índice único parcial: (org, serial) solo donde serial no es nulo
CREATE UNIQUE INDEX IF NOT EXISTS "pdr_org_serial_idx"
  ON "physical_disk_registry"("organization_id", "serial")
  WHERE "serial" IS NOT NULL;

-- Índice único parcial: (org, serial_windows) solo donde serial_windows no es nulo
CREATE UNIQUE INDEX IF NOT EXISTS "pdr_org_serial_windows_idx"
  ON "physical_disk_registry"("organization_id", "serial_windows")
  WHERE "serial_windows" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "pdr_device_idx" ON "physical_disk_registry"("device_id");
CREATE INDEX IF NOT EXISTS "pdr_org_idx"    ON "physical_disk_registry"("organization_id");

-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS "disk_daily_readings" (
  "id"                       uuid    PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "registry_id"              uuid    NOT NULL REFERENCES "physical_disk_registry"("id"),
  "device_id"                uuid    NOT NULL REFERENCES "devices"("id"),
  "organization_id"          uuid    NOT NULL REFERENCES "organizations"("id"),
  "collected_date"           date    NOT NULL,
  "health"                   text,
  "predict_failure"          boolean,
  "temperature_c"            jsonb,
  "wear_pct"                 jsonb,
  "power_on_hours"           jsonb,
  "power_cycles"             jsonb,
  "available_spare"          jsonb,
  "available_spare_threshold"jsonb,
  "critical_warning"         jsonb,
  "unsafe_shutdowns"         jsonb,
  "media_errors"             jsonb,
  "data_units_read_gb"       jsonb,
  "data_units_written_gb"    jsonb,
  "smart_source"             text,
  "created_at"               timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "ddr_registry_date_idx"
  ON "disk_daily_readings"("registry_id", "collected_date");

CREATE INDEX IF NOT EXISTS "ddr_device_date_idx"
  ON "disk_daily_readings"("device_id", "collected_date");

CREATE INDEX IF NOT EXISTS "ddr_org_idx"
  ON "disk_daily_readings"("organization_id");
