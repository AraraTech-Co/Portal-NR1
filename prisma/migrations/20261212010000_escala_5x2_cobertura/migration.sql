-- Escala 5x2, cobertura (fatia 5x2-3A): as faixas de horário da loja, o
-- mínimo de cada função em cada faixa e o almoço em turmas. Duas tabelas
-- novas e três colunas: a do turno nasce vazia e as outras são opcionais.
-- Nada do que existe muda. Idempotente. [5x2-3]
ALTER TABLE "ShiftDefinition" ADD COLUMN IF NOT EXISTS "breakStarts" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "ScheduleProfile" ADD COLUMN IF NOT EXISTS "breakStart" TEXT;
ALTER TABLE "ScheduleAssignment" ADD COLUMN IF NOT EXISTS "breakStart" TEXT;

CREATE TABLE IF NOT EXISTS "CoverageBand" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "establishmentId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "start" TEXT NOT NULL,
    "end" TEXT NOT NULL,
    "weekDays" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT NOT NULL,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CoverageBand_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "CoverageMinimum" (
    "id" TEXT NOT NULL,
    "bandId" TEXT NOT NULL,
    "jobRoleId" TEXT NOT NULL,
    "minimum" INTEGER NOT NULL,
    "createdById" TEXT NOT NULL,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CoverageMinimum_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "CoverageBand_organizationId_establishmentId_idx" ON "CoverageBand"("organizationId", "establishmentId");
CREATE UNIQUE INDEX IF NOT EXISTS "CoverageMinimum_bandId_jobRoleId_key" ON "CoverageMinimum"("bandId", "jobRoleId");
CREATE INDEX IF NOT EXISTS "CoverageMinimum_jobRoleId_idx" ON "CoverageMinimum"("jobRoleId");

DO $$ BEGIN
  ALTER TABLE "CoverageBand" ADD CONSTRAINT "CoverageBand_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "CoverageBand" ADD CONSTRAINT "CoverageBand_establishmentId_fkey" FOREIGN KEY ("establishmentId") REFERENCES "Establishment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "CoverageMinimum" ADD CONSTRAINT "CoverageMinimum_bandId_fkey" FOREIGN KEY ("bandId") REFERENCES "CoverageBand"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "CoverageMinimum" ADD CONSTRAINT "CoverageMinimum_jobRoleId_fkey" FOREIGN KEY ("jobRoleId") REFERENCES "JobRole"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
