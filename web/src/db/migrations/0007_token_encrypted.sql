-- Migración parte 7: token de alta cifrado y recuperable
ALTER TABLE "enrollment_tokens" ADD COLUMN "token_encrypted" text;
