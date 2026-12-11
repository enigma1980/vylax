ALTER TABLE "disk_daily_readings" ADD COLUMN "bus" text;
--> statement-breakpoint
ALTER TABLE "disk_daily_readings" ADD COLUMN "model" text;
--> statement-breakpoint
ALTER TABLE "disk_daily_readings" ADD COLUMN "predict_failure_attr" text;
--> statement-breakpoint
ALTER TABLE "disk_daily_readings" ADD COLUMN "reallocated_sectors" jsonb;
--> statement-breakpoint
ALTER TABLE "disk_daily_readings" ADD COLUMN "reallocated_events" jsonb;
--> statement-breakpoint
ALTER TABLE "disk_daily_readings" ADD COLUMN "pending_sectors" jsonb;
--> statement-breakpoint
ALTER TABLE "disk_daily_readings" ADD COLUMN "uncorrectable_sectors" jsonb;
--> statement-breakpoint
ALTER TABLE "disk_daily_readings" ADD COLUMN "crc_errors" jsonb;
--> statement-breakpoint
ALTER TABLE "disk_daily_readings" ADD COLUMN "health_pct" jsonb;
--> statement-breakpoint
ALTER TABLE "disk_daily_readings" ADD COLUMN "ata_attributes" jsonb;
