-- Gerador de escalas (ferramentas de RH, fase 2). Três enums e cinco tabelas
-- novas; nada do que existe muda. Idempotente. [F2]
DO $$ BEGIN
  CREATE TYPE "ShiftPatternKind" AS ENUM ('WEEKLY', 'CYCLE');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "ScheduleDayType" AS ENUM ('WORK', 'OFF', 'HOLIDAY', 'HOLIDAY_WORKED', 'COMP_OFF', 'LEAVE');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "ScheduleStatus" AS ENUM ('DRAFT');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "ShiftPattern" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "ShiftPatternKind" NOT NULL,
    "weekDays" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "cycle" TEXT,
    "minutesPerDay" INTEGER,
    "notes" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT NOT NULL,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ShiftPattern_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "ScheduleRuleSet" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "maxConsecutiveWorkDays" INTEGER,
    "maxConsecutiveSundaysWorked" INTEGER,
    "maxWeeklyMinutes" INTEGER,
    "updatedById" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ScheduleRuleSet_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "Schedule" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "establishmentId" TEXT NOT NULL,
    "sectorId" TEXT,
    "month" TEXT NOT NULL,
    "patternId" TEXT,
    "patternSnapshot" JSONB NOT NULL,
    "worksHolidays" BOOLEAN NOT NULL,
    "minCoverage" INTEGER,
    "status" "ScheduleStatus" NOT NULL DEFAULT 'DRAFT',
    "slot" TEXT NOT NULL,
    "copiedFromId" TEXT,
    "createdById" TEXT NOT NULL,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Schedule_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "ScheduleMember" (
    "id" TEXT NOT NULL,
    "scheduleId" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "cycleOffset" INTEGER NOT NULL,
    CONSTRAINT "ScheduleMember_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "ScheduleAssignment" (
    "id" TEXT NOT NULL,
    "scheduleId" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "day" TIMESTAMP(3) NOT NULL,
    "type" "ScheduleDayType" NOT NULL,
    "startTime" TEXT,
    "endTime" TEXT,
    "note" TEXT,
    "manual" BOOLEAN NOT NULL DEFAULT false,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ScheduleAssignment_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "ShiftPattern_organizationId_idx" ON "ShiftPattern"("organizationId");
CREATE UNIQUE INDEX IF NOT EXISTS "ScheduleRuleSet_organizationId_key" ON "ScheduleRuleSet"("organizationId");
CREATE UNIQUE INDEX IF NOT EXISTS "Schedule_slot_key" ON "Schedule"("slot");
CREATE INDEX IF NOT EXISTS "Schedule_organizationId_month_idx" ON "Schedule"("organizationId", "month");
CREATE INDEX IF NOT EXISTS "ScheduleMember_profileId_idx" ON "ScheduleMember"("profileId");
CREATE UNIQUE INDEX IF NOT EXISTS "ScheduleMember_scheduleId_profileId_key" ON "ScheduleMember"("scheduleId", "profileId");
CREATE UNIQUE INDEX IF NOT EXISTS "ScheduleAssignment_scheduleId_profileId_day_key" ON "ScheduleAssignment"("scheduleId", "profileId", "day");

DO $$ BEGIN
  ALTER TABLE "ShiftPattern" ADD CONSTRAINT "ShiftPattern_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ScheduleRuleSet" ADD CONSTRAINT "ScheduleRuleSet_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "Schedule" ADD CONSTRAINT "Schedule_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "Schedule" ADD CONSTRAINT "Schedule_establishmentId_fkey" FOREIGN KEY ("establishmentId") REFERENCES "Establishment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "Schedule" ADD CONSTRAINT "Schedule_sectorId_fkey" FOREIGN KEY ("sectorId") REFERENCES "Sector"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "Schedule" ADD CONSTRAINT "Schedule_patternId_fkey" FOREIGN KEY ("patternId") REFERENCES "ShiftPattern"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ScheduleMember" ADD CONSTRAINT "ScheduleMember_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "Schedule"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ScheduleMember" ADD CONSTRAINT "ScheduleMember_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "EmployeeProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- A célula pertence ao membro: sem membro, não há célula. [E2]
DO $$ BEGIN
  ALTER TABLE "ScheduleAssignment" ADD CONSTRAINT "ScheduleAssignment_scheduleId_profileId_fkey" FOREIGN KEY ("scheduleId", "profileId") REFERENCES "ScheduleMember"("scheduleId", "profileId") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
