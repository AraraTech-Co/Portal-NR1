import type { AnnouncementKind, Prisma } from "@prisma/client";
import { writeAudit } from "./audit";
import { notifyMany } from "./notify";
import { announcementAudience } from "./announcement-audience";

/**
 * Criar um aviso do mural. Um código só para o `POST /api/announcements` e
 * para a escala publicada, para os dois avisos serem iguais: mesmos campos,
 * mesmas unidades, mesma auditoria e o mesmo público avisado. [CB-33] [F2-2]
 */
export type NovoAviso = {
  organizationId: string;
  userId: string;
  kind: AnnouncementKind;
  title: string;
  body: string;
  happensAt: Date | null;
  expiresAt: Date | null;
  /** Vazio: a empresa toda. As unidades já vêm conferidas por quem chama. */
  establishmentIds: string[];
};

/** O aviso e as suas unidades, na transação de quem chama. */
export async function criarAvisoNaTransacao(tx: Prisma.TransactionClient, a: NovoAviso) {
  const announcement = await tx.announcement.create({
    data: {
      organizationId: a.organizationId,
      kind: a.kind,
      title: a.title,
      body: a.body,
      happensAt: a.happensAt,
      expiresAt: a.expiresAt,
      publishedById: a.userId,
    },
  });
  if (a.establishmentIds.length > 0) {
    await tx.announcementEstablishment.createMany({
      data: a.establishmentIds.map((establishmentId) => ({ announcementId: announcement.id, establishmentId })),
    });
  }
  return announcement;
}

/**
 * Depois do commit: a auditoria e o aviso a quem é do público — e só a quem
 * é do público: nem o fiscal, nem quem foi desligado, nem as outras
 * unidades. Devolve quantas pessoas foram avisadas. [S3-G] [S4-G] [CB-33]
 */
export async function depoisDeCriarAviso(
  announcement: { id: string; kind: AnnouncementKind; title: string },
  a: Pick<NovoAviso, "organizationId" | "userId" | "establishmentIds">,
): Promise<number> {
  await writeAudit({
    organizationId: a.organizationId,
    actorId: a.userId,
    action: "announcement.create",
    entityType: "Announcement",
    entityId: announcement.id,
    after: { kind: announcement.kind, establishmentIds: a.establishmentIds },
  });
  const publico = (await announcementAudience(a.organizationId, a.establishmentIds)).filter((id) => id !== a.userId);
  await notifyMany(publico, {
    organizationId: a.organizationId,
    kind: "ANNOUNCEMENT_PUBLISHED",
    title: announcement.title,
    body: "Novo aviso no mural.",
    link: `/mural?open=${announcement.id}`,
    entityType: "Announcement",
    entityId: announcement.id,
  });
  return publico.length;
}

/**
 * Retirar um aviso do mural, na transação de quem chama: o registro fica (é
 * prova de comunicação) e o sino deixa de apontar para ele. Um código só para
 * o `POST /api/announcements/:id/retirar` e para a escala que volta a
 * rascunho. [S3-I] [F2-2]
 */
export async function retirarAvisoNaTransacao(tx: Prisma.TransactionClient, id: string, userId: string, motivo: string) {
  const row = await tx.announcement.update({
    where: { id },
    data: { withdrawnAt: new Date(), withdrawnById: userId, withdrawalReason: motivo },
  });
  await tx.notification.updateMany({
    where: { entityType: "Announcement", entityId: row.id, readAt: null },
    data: { readAt: new Date() },
  });
  return row;
}

/** Depois do commit: a auditoria da retirada, a mesma do mural. */
export async function depoisDeRetirarAviso(announcement: { id: string; withdrawalReason: string | null }, organizationId: string, userId: string) {
  await writeAudit({
    organizationId,
    actorId: userId,
    action: "announcement.withdraw",
    entityType: "Announcement",
    entityId: announcement.id,
    after: { reason: announcement.withdrawalReason },
  });
}
