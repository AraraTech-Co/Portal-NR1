-- Escala 5x2, cadastro (fatia 5x2-1): turnos da loja, folga por função e
-- ficha de escala. Dois enums e três tabelas novas; o ScheduleRuleSet ganha
-- quatro colunas opcionais. Nada do que existe muda. Idempotente. [5x2-1]
DO $$ BEGIN
  CREATE TYPE "SundayMode" AS ENUM ('FIXED_OFF', 'ALTERNATE', 'WORKS');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "SundayGroup" AS ENUM ('A', 'B');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "ScheduleRuleSet" ADD COLUMN IF NOT EXISTS "minRestBetweenShiftsMinutes" INTEGER;
ALTER TABLE "ScheduleRuleSet" ADD COLUMN IF NOT EXISTS "minWeeklyRestMinutes" INTEGER;
ALTER TABLE "ScheduleRuleSet" ADD COLUMN IF NOT EXISTS "dailyMinutes" INTEGER;
ALTER TABLE "ScheduleRuleSet" ADD COLUMN IF NOT EXISTS "sundayAnchor" TIMESTAMP(3);

CREATE TABLE IF NOT EXISTS "ShiftDefinition" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "establishmentId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "start" TEXT NOT NULL,
    "end" TEXT NOT NULL,
    "breakMinutes" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT NOT NULL,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ShiftDefinition_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "DayOffRule" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "jobRoleId" TEXT NOT NULL,
    "fixedDayOff" INTEGER,
    "sundayMode" "SundayMode" NOT NULL,
    "complementDays" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "createdById" TEXT NOT NULL,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "DayOffRule_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "ScheduleProfile" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "weeklyMinutes" INTEGER,
    "shiftId" TEXT,
    "fixedDayOff" INTEGER,
    "sundayGroup" "SundayGroup",
    "restrictions" TEXT,
    "createdById" TEXT NOT NULL,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ScheduleProfile_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "ShiftDefinition_organizationId_establishmentId_idx" ON "ShiftDefinition"("organizationId", "establishmentId");
CREATE UNIQUE INDEX IF NOT EXISTS "DayOffRule_jobRoleId_key" ON "DayOffRule"("jobRoleId");
CREATE INDEX IF NOT EXISTS "DayOffRule_organizationId_idx" ON "DayOffRule"("organizationId");
CREATE UNIQUE INDEX IF NOT EXISTS "ScheduleProfile_profileId_key" ON "ScheduleProfile"("profileId");
CREATE INDEX IF NOT EXISTS "ScheduleProfile_organizationId_idx" ON "ScheduleProfile"("organizationId");
CREATE INDEX IF NOT EXISTS "ScheduleProfile_shiftId_idx" ON "ScheduleProfile"("shiftId");

DO $$ BEGIN
  ALTER TABLE "ShiftDefinition" ADD CONSTRAINT "ShiftDefinition_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ShiftDefinition" ADD CONSTRAINT "ShiftDefinition_establishmentId_fkey" FOREIGN KEY ("establishmentId") REFERENCES "Establishment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "DayOffRule" ADD CONSTRAINT "DayOffRule_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "DayOffRule" ADD CONSTRAINT "DayOffRule_jobRoleId_fkey" FOREIGN KEY ("jobRoleId") REFERENCES "JobRole"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ScheduleProfile" ADD CONSTRAINT "ScheduleProfile_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ScheduleProfile" ADD CONSTRAINT "ScheduleProfile_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "EmployeeProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ScheduleProfile" ADD CONSTRAINT "ScheduleProfile_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "ShiftDefinition"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
