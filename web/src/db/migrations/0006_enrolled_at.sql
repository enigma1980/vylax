-- Migración paso 7: enrolled_at para detectar eventos uninstall obsoletos
ALTER TABLE "devices" ADD COLUMN IF NOT EXISTS "enrolled_at" timestamp with time zone;
