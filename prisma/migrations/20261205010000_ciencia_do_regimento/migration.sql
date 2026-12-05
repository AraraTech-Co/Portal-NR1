-- Ferramentas de RH, fatia 3-3: o documento gerado guarda a data da validação
-- jurídica do texto-base e o vínculo com a publicação para ciência. Só cria:
-- duas colunas anuláveis, um índice único e uma FK. [C3] [C4]

ALTER TABLE "GeneratedDocument" ADD COLUMN IF NOT EXISTS "legalReviewedAt" DATE;
ALTER TABLE "GeneratedDocument" ADD COLUMN IF NOT EXISTS "hrDocumentId" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "GeneratedDocument_hrDocumentId_key" ON "GeneratedDocument"("hrDocumentId");

DO $$ BEGIN
  ALTER TABLE "GeneratedDocument" ADD CONSTRAINT "GeneratedDocument_hrDocumentId_fkey" FOREIGN KEY ("hrDocumentId") REFERENCES "HrDocument"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
