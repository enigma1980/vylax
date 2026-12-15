-- organizations: progreso del asistente guardado en el servidor
ALTER TABLE "organizations" ADD COLUMN "onboarding_step" integer;
--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "onboarding_client_id" uuid;
--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "onboarding_token_id" uuid;
