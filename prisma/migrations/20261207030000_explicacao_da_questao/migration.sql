-- A explicação de cada questão, copiada da trilha (fase 4, fatia 3). Aditiva e idempotente.
ALTER TABLE "TrainingQuestion" ADD COLUMN IF NOT EXISTS "explanation" TEXT;
