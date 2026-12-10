-- Migración 0009: convierte columnas JSONB con doble codificación (string_json)
-- a JSON real. Solo afecta filas donde jsonb_typeof(col) = 'string'.
-- Causa: seed-demo.ts llamaba JSON.stringify() antes de insertar en Drizzle ORM;
-- Drizzle volvía a serializarlo, almacenando un string JSON en vez de un objeto/array.
-- Esta migración es idempotente: si ya es un objeto/array, no la toca.

UPDATE daily_reports
   SET physical_disks = (physical_disks #>> '{}')::jsonb
 WHERE jsonb_typeof(physical_disks) = 'string';
--> statement-breakpoint

UPDATE daily_reports
   SET windows_update = (windows_update #>> '{}')::jsonb
 WHERE jsonb_typeof(windows_update) = 'string';
--> statement-breakpoint

UPDATE device_current_state
   SET physical_disks = (physical_disks #>> '{}')::jsonb
 WHERE jsonb_typeof(physical_disks) = 'string';
--> statement-breakpoint

UPDATE device_current_state
   SET windows_update = (windows_update #>> '{}')::jsonb
 WHERE jsonb_typeof(windows_update) = 'string';
--> statement-breakpoint

UPDATE device_current_state
   SET antivirus = (antivirus #>> '{}')::jsonb
 WHERE jsonb_typeof(antivirus) = 'string';
--> statement-breakpoint

UPDATE device_current_state
   SET os_info = (os_info #>> '{}')::jsonb
 WHERE jsonb_typeof(os_info) = 'string';
--> statement-breakpoint

UPDATE device_current_state
   SET volumes = (volumes #>> '{}')::jsonb
 WHERE jsonb_typeof(volumes) = 'string';
--> statement-breakpoint

UPDATE device_current_state
   SET services = (services #>> '{}')::jsonb
 WHERE jsonb_typeof(services) = 'string';
--> statement-breakpoint

UPDATE device_current_state
   SET network = (network #>> '{}')::jsonb
 WHERE jsonb_typeof(network) = 'string';
--> statement-breakpoint

UPDATE agent_events
   SET data = (data #>> '{}')::jsonb
 WHERE jsonb_typeof(data) = 'string';
