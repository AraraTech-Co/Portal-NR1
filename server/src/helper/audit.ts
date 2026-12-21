import prisma from "../model/prisma";

/** Quem grava: o cliente do Prisma ou a transação em curso (a linha de auditoria entra ou sai junto com o resto). */
type Gravador = Pick<typeof prisma, "auditEvent">;

export async function writeAudit(input: {
  organizationId: string;
  actorId?: string | null;
  action: string;
  entityType: string;
  entityId: string;
  before?: unknown;
  after?: unknown;
  context?: unknown;
}, db: Gravador = prisma) {
  await db.auditEvent.create({
    data: {
      organizationId: input.organizationId,
      actorId: input.actorId ?? null,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      before: (input.before as never) ?? undefined,
      after: (input.after as never) ?? undefined,
      context: (input.context as never) ?? undefined,
    },
  });
}
