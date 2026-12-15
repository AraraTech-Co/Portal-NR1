-- Escala, enviar e aprovar: quem enviou, quem aprovou (com a justificativa e a
-- lista que ela liberou) e a última devolução. Só colunas novas, todas vazias
-- nas escalas de hoje. Idempotente. [5x2-4B]
ALTER TABLE "Schedule" ADD COLUMN IF NOT EXISTS "submittedAt" TIMESTAMP(3);
ALTER TABLE "Schedule" ADD COLUMN IF NOT EXISTS "submittedById" TEXT;
ALTER TABLE "Schedule" ADD COLUMN IF NOT EXISTS "approvedAt" TIMESTAMP(3);
ALTER TABLE "Schedule" ADD COLUMN IF NOT EXISTS "approvedById" TEXT;
ALTER TABLE "Schedule" ADD COLUMN IF NOT EXISTS "approvalJustification" TEXT;
ALTER TABLE "Schedule" ADD COLUMN IF NOT EXISTS "approvalSignature" TEXT;
ALTER TABLE "Schedule" ADD COLUMN IF NOT EXISTS "returnedAt" TIMESTAMP(3);
ALTER TABLE "Schedule" ADD COLUMN IF NOT EXISTS "returnedById" TEXT;
ALTER TABLE "Schedule" ADD COLUMN IF NOT EXISTS "returnReason" TEXT;
