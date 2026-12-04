-- Tabela de alíquotas da calculadora de custo (ferramentas de RH). Tipo e
-- tabela novos; nada do que existe muda. [F1A]
DO $$ BEGIN
  CREATE TYPE "TaxRegime" AS ENUM ('SIMPLES', 'PRESUMIDO', 'REAL');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "CostRateTable" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "regime" "TaxRegime" NOT NULL,
    "validFrom" TIMESTAMP(3) NOT NULL,
    "rates" JSONB NOT NULL,
    "createdById" TEXT NOT NULL,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CostRateTable_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "CostRateTable_organizationId_regime_validFrom_key" ON "CostRateTable"("organizationId", "regime", "validFrom");

DO $$ BEGIN
  ALTER TABLE "CostRateTable" ADD CONSTRAINT "CostRateTable_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
