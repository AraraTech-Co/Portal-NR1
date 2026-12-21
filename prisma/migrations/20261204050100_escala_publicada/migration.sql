-- Escala publicada (ferramentas de RH, fase 2-2): quem publicou, quando, o
-- aviso ativo no mural e a origem da duplicação. Só a tabela Schedule, da
-- própria fase 2, ganha colunas; o mural não muda. Idempotente. [F2]
ALTER TABLE "Schedule" ADD COLUMN IF NOT EXISTS "publishedAt" TIMESTAMP(3);
ALTER TABLE "Schedule" ADD COLUMN IF NOT EXISTS "publishedById" TEXT;
ALTER TABLE "Schedule" ADD COLUMN IF NOT EXISTS "announcementId" TEXT;

DO $$ BEGIN
  ALTER TABLE "Schedule" ADD CONSTRAINT "Schedule_announcementId_fkey" FOREIGN KEY ("announcementId") REFERENCES "Announcement"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "Schedule" ADD CONSTRAINT "Schedule_copiedFromId_fkey" FOREIGN KEY ("copiedFromId") REFERENCES "Schedule"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
