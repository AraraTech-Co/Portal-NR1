-- Escala 5x2, responsável da loja (fatia 5x2-3B): por qual filial a pessoa
-- pode responder. Uma coluna opcional, vazia para todos: ninguém é presumido
-- pela função. Nada do que existe muda. Idempotente. [5x2-3B]
ALTER TABLE "ScheduleProfile" ADD COLUMN IF NOT EXISTS "leadsStoreId" TEXT;

CREATE INDEX IF NOT EXISTS "ScheduleProfile_leadsStoreId_idx" ON "ScheduleProfile"("leadsStoreId");

DO $$ BEGIN
  ALTER TABLE "ScheduleProfile" ADD CONSTRAINT "ScheduleProfile_leadsStoreId_fkey" FOREIGN KEY ("leadsStoreId") REFERENCES "Establishment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
