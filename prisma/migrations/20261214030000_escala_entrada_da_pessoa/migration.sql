-- Escala, incluir pessoa: o dia em que a pessoa entra na escala, quando não é
-- o começo do mês. Vazio: desde o começo do mês, como todas as linhas de hoje.
-- Só uma coluna nova. Idempotente. [5x2-4C]
ALTER TABLE "ScheduleMember" ADD COLUMN IF NOT EXISTS "startsOn" TIMESTAMP(3);
