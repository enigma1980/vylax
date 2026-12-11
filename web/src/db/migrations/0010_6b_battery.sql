-- Migración 6b parte 3: lecturas diarias de batería y columna en estado actual

CREATE TABLE IF NOT EXISTS "battery_daily_readings" (
  "id"                        uuid        PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "device_id"                 uuid        NOT NULL REFERENCES "devices"("id"),
  "organization_id"           uuid        NOT NULL REFERENCES "organizations"("id"),
  "collected_date"            date        NOT NULL,
  "name"                      text        NOT NULL,
  "manufacturer"              text,
  "chemistry"                 text,
  "serial"                    text,
  "unique_id"                 text,
  "identity_source"           text,
  "design_capacity_mwh"       jsonb,
  "full_charge_capacity_mwh"  jsonb,
  "cycle_count"               jsonb,
  "voltage_now_mv"            jsonb,
  "manufacture_date"          jsonb,
  "charging_status"           text,
  "source"                    text,
  "possible_replacement"      boolean     NOT NULL DEFAULT false,
  "created_at"                timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "bdr_device_name_date_idx"
  ON "battery_daily_readings"("device_id", "name", "collected_date");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bdr_device_date_idx"
  ON "battery_daily_readings"("device_id", "collected_date");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bdr_org_idx"
  ON "battery_daily_readings"("organization_id");
--> statement-breakpoint
ALTER TABLE "device_current_state" ADD COLUMN IF NOT EXISTS "batteries" jsonb;
