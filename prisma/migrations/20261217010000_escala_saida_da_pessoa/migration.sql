-- Escala, "Sai a partir de": o primeiro dia em que a pessoa não está mais na
-- escala, como na transferência entre lojas. Vazio: até o fim do mês, como
-- todas as linhas de hoje. Só uma coluna nova. Idempotente.
ALTER TABLE "ScheduleMember" ADD COLUMN IF NOT EXISTS "leavesOn" TIMESTAMP(3);
