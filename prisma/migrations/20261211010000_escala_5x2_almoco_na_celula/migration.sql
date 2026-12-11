-- Escala 5x2, geração (fatia 5x2-2): a célula guarda o almoço do turno, para
-- as horas do dia serem a presença menos o almoço. Coluna opcional; nada do
-- que existe muda. Idempotente. [5x2-2]
ALTER TABLE "ScheduleAssignment" ADD COLUMN IF NOT EXISTS "breakMinutes" INTEGER;
