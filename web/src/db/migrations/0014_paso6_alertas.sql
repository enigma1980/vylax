-- paso 6: motor de alertas
-- Enums
CREATE TYPE "alert_type" AS ENUM (
  'no_report', 'volume', 'disk_bad', 'antivirus', 'update', 'os_eol',
  'service_stopped', 'cpu_sustained', 'ram_sustained', 'reboot_pending', 'battery_bad'
);
--> statement-breakpoint
CREATE TYPE "alert_status" AS ENUM ('open', 'annotated', 'resolved');
--> statement-breakpoint
CREATE TYPE "alert_notification_kind" AS ENUM (
  'opened', 'escalated', 'resolved', 'annotated', 'digest', 'test'
);
--> statement-breakpoint
-- Tabla principal de alertas
CREATE TABLE "alerts" (
  "id"          uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "org_id"      uuid NOT NULL REFERENCES "organizations"("id"),
  "device_id"   uuid NOT NULL REFERENCES "devices"("id"),
  "type"        "alert_type" NOT NULL,
  "subject"     text NOT NULL DEFAULT '',
  "severity"    text NOT NULL,
  "status"      "alert_status" NOT NULL DEFAULT 'open',
  "opened_at"   timestamptz NOT NULL DEFAULT now(),
  "resolved_at" timestamptz,
  "metadata"    jsonb,
  CONSTRAINT "alerts_severity_chk" CHECK (severity IN ('critico', 'aviso'))
);
--> statement-breakpoint
-- Índice único parcial: una sola alerta activa por (equipo, tipo, subject).
-- NULLS NOT DISTINCT es redundante con subject NOT NULL DEFAULT '' pero lo declaramos por claridad.
CREATE UNIQUE INDEX "alerts_active_idx"
  ON "alerts" ("device_id", "type", "subject")
  WHERE (status <> 'resolved');
--> statement-breakpoint
CREATE INDEX "alerts_org_status_idx"  ON "alerts" ("org_id", "status");
--> statement-breakpoint
CREATE INDEX "alerts_device_idx"      ON "alerts" ("device_id");
--> statement-breakpoint
-- Historial de cambios de gravedad
CREATE TABLE "alert_severity_log" (
  "id"           uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "alert_id"     uuid NOT NULL REFERENCES "alerts"("id") ON DELETE CASCADE,
  "old_severity" text NOT NULL,
  "new_severity" text NOT NULL,
  "changed_at"   timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
-- Anotaciones manuales (quién, cuándo, nota)
CREATE TABLE "alert_annotations" (
  "id"         uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "alert_id"   uuid NOT NULL REFERENCES "alerts"("id") ON DELETE CASCADE,
  "user_id"    uuid NOT NULL REFERENCES "users"("id"),
  "note"       text,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
-- Bandeja de salida: correos y webhooks pendientes/enviados/fallidos
CREATE TABLE "alert_notifications" (
  "id"              uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "alert_id"        uuid REFERENCES "alerts"("id") ON DELETE SET NULL,
  "org_id"          uuid NOT NULL REFERENCES "organizations"("id"),
  "kind"            "alert_notification_kind" NOT NULL,
  "channel"         text NOT NULL,
  "status"          text NOT NULL DEFAULT 'pending',
  "attempts"        smallint NOT NULL DEFAULT 0,
  "next_attempt_at" timestamptz NOT NULL DEFAULT now(),
  "payload"         jsonb,
  "error"           text,
  "created_at"      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "alert_notifications_channel_chk" CHECK (channel IN ('email', 'webhook')),
  CONSTRAINT "alert_notifications_status_chk"  CHECK (status  IN ('pending', 'sent', 'failed'))
);
--> statement-breakpoint
CREATE INDEX "alert_notifications_pending_idx"
  ON "alert_notifications" ("next_attempt_at")
  WHERE (status = 'pending');
--> statement-breakpoint
-- Configuración de alertas por organización
CREATE TABLE "org_alert_config" (
  "org_id"                   uuid PRIMARY KEY NOT NULL REFERENCES "organizations"("id"),
  "email_recipients"         text[]      NOT NULL DEFAULT '{}',
  "digest_hour"              smallint    NOT NULL DEFAULT 8,
  "digest_tz"                text        NOT NULL DEFAULT 'Europe/Madrid',
  "last_digest_sent_date"    date,
  "alerts_initialized_at"    timestamptz,
  "webhook_url"              text,
  "webhook_secret_encrypted" text,
  "updated_at"               timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
-- Ventanas de mantenimiento por equipo
CREATE TABLE "maintenance_windows" (
  "id"                  uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "device_id"           uuid NOT NULL REFERENCES "devices"("id"),
  "org_id"              uuid NOT NULL REFERENCES "organizations"("id"),
  "starts_at"           timestamptz NOT NULL,
  "ends_at"             timestamptz NOT NULL,
  "reason"              text,
  "created_by_user_id"  uuid NOT NULL REFERENCES "users"("id"),
  "created_at"          timestamptz NOT NULL DEFAULT now(),
  "ended_early_at"      timestamptz
);
--> statement-breakpoint
CREATE INDEX "maintenance_windows_device_active_idx"
  ON "maintenance_windows" ("device_id", "starts_at", "ends_at");
