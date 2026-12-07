-- Ferramentas de RH, fatia 4-2: o curso copiado da trilha-base guarda o
-- módulo e a versão de origem. Só cria: duas colunas anuláveis e um índice
-- único. Os cursos de hoje ficam com as duas nulas, e o Postgres não compara
-- nulos no índice único. [F4-2]

ALTER TABLE "Training" ADD COLUMN IF NOT EXISTS "baseKey" TEXT;
ALTER TABLE "Training" ADD COLUMN IF NOT EXISTS "baseVersion" INTEGER;

CREATE UNIQUE INDEX IF NOT EXISTS "Training_organizationId_baseKey_baseVersion_key" ON "Training"("organizationId", "baseKey", "baseVersion");
