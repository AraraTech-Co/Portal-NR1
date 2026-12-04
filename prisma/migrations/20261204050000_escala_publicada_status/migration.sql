-- Escala publicada (ferramentas de RH, fase 2-2). Sozinho nesta migration:
-- ADD VALUE dentro de transação exige Postgres 12 ou mais, e o valor novo não
-- pode ser usado na mesma transação. Idempotente. [F2] [P5]
ALTER TYPE "ScheduleStatus" ADD VALUE IF NOT EXISTS 'PUBLISHED';
