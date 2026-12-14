-- Escala, enviar e aprovar: as duas situações entre o rascunho e a publicada, e
-- os avisos no sino. Só valores novos, numa migration só deles: um valor de
-- enum não pode ser usado na transação que o cria. Idempotente. [5x2-4B]
ALTER TYPE "ScheduleStatus" ADD VALUE IF NOT EXISTS 'IN_REVIEW';
ALTER TYPE "ScheduleStatus" ADD VALUE IF NOT EXISTS 'APPROVED';
ALTER TYPE "NotificationKind" ADD VALUE IF NOT EXISTS 'SCHEDULE_SUBMITTED';
ALTER TYPE "NotificationKind" ADD VALUE IF NOT EXISTS 'SCHEDULE_RETURNED';
ALTER TYPE "NotificationKind" ADD VALUE IF NOT EXISTS 'SCHEDULE_PUBLISHED';
