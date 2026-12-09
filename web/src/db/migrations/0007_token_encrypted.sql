-- Migración parte 7: token de alta cifrado y recuperable
ALTER TABLE "enrollment_tokens" ADD COLUMN IF NOT EXISTS "token_encrypted" text;
