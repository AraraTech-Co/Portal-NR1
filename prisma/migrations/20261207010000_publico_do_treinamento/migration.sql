-- Ferramentas de RH, fatia 4-1: o treinamento diz para quem ele é. Só cria:
-- um tipo e uma coluna com default constante, então toda linha existente
-- fica ALL e o Postgres não reescreve a tabela. [F4-1]

DO $$ BEGIN
  CREATE TYPE "TrainingAudience" AS ENUM ('ALL', 'MANAGEMENT');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "Training" ADD COLUMN IF NOT EXISTS "audience" "TrainingAudience" NOT NULL DEFAULT 'ALL';
