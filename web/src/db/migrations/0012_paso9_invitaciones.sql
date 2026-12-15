-- users: nombre visible, platform admin y aceptación de condiciones
ALTER TABLE "users" ADD COLUMN "name" text;
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "is_platform_admin" boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "terms_accepted_version" text;
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "terms_accepted_at" timestamp with time zone;
--> statement-breakpoint

-- organizations: límite de equipos de prueba y control del asistente
ALTER TABLE "organizations" ADD COLUMN "max_devices" integer;
--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "onboarding_completed_at" timestamp with time zone;
--> statement-breakpoint

-- user_organizations: estado de la membresía (desactivar sin borrar)
ALTER TABLE "user_organizations" ADD COLUMN "active" boolean NOT NULL DEFAULT true;
--> statement-breakpoint

-- Tabla de tokens de invitación (un solo uso, 7 días)
CREATE TABLE "invitation_tokens" (
  "id"                  uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "token_hash"          text NOT NULL,
  "token_prefix"        varchar(8) NOT NULL,
  "org_id"              uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "role"                text NOT NULL,
  "email"               text NOT NULL,
  "invitee_name"        text,
  "invited_by_user_id"  uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "used_at"             timestamp with time zone,
  "used_by_user_id"     uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "revoked_at"          timestamp with time zone,
  "expires_at"          timestamp with time zone NOT NULL,
  "created_at"          timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "inv_tokens_org_idx"    ON "invitation_tokens" ("org_id");
--> statement-breakpoint
CREATE INDEX "inv_tokens_prefix_idx" ON "invitation_tokens" ("token_prefix");
--> statement-breakpoint
CREATE INDEX "inv_tokens_email_idx"  ON "invitation_tokens" ("email");
