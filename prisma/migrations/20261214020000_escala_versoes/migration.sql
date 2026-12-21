-- Escala, versões publicadas (fatia 5x2-4A): cada publicação guarda o que foi
-- publicado, o que o RH liberou e por quê. Só uma tabela nova; nada do que
-- existe muda. A chave da escala não apaga em cascata: a versão fica.
-- Idempotente. [5x2-4A]
CREATE TABLE IF NOT EXISTS "ScheduleVersion" (
  "id"             TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "scheduleId"     TEXT NOT NULL,
  "number"         INTEGER NOT NULL,
  "content"        JSONB NOT NULL,
  "released"       JSONB NOT NULL,
  "justification"  TEXT,
  "approvedById"   TEXT NOT NULL,
  "publishedById"  TEXT NOT NULL,
  "publishedAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ScheduleVersion_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ScheduleVersion_scheduleId_number_key" ON "ScheduleVersion"("scheduleId", "number");
CREATE INDEX IF NOT EXISTS "ScheduleVersion_organizationId_idx" ON "ScheduleVersion"("organizationId");

DO $$ BEGIN
  ALTER TABLE "ScheduleVersion" ADD CONSTRAINT "ScheduleVersion_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ScheduleVersion" ADD CONSTRAINT "ScheduleVersion_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "Schedule"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
