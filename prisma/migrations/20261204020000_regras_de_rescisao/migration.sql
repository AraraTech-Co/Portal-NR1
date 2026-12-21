-- Regras da simulação de rescisão (ferramentas de RH). Tabela nova; nada do
-- que existe muda. [F1A-2]
CREATE TABLE IF NOT EXISTS "TerminationRuleSet" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "validFrom" TIMESTAMP(3) NOT NULL,
    "rules" JSONB NOT NULL,
    "createdById" TEXT NOT NULL,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "TerminationRuleSet_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "TerminationRuleSet_organizationId_validFrom_key" ON "TerminationRuleSet"("organizationId", "validFrom");

DO $$ BEGIN
  ALTER TABLE "TerminationRuleSet" ADD CONSTRAINT "TerminationRuleSet_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
