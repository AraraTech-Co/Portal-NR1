import { NotificationKind } from "@prisma/client";
import prisma from "../model/prisma";
import { notify } from "./notify";
import { canChangePersonnelRecord } from "./module-access";
import { managesPerson, type UnitScope } from "./unit-scope";
import type { AuthRequest } from "../types/auth";

/**
 * Publicar um documento do RH: o destino conferido e o aviso a quem recebe.
 * Uma regra só para a publicação manual (`HrDocumentController.create`) e
 * para o envio do regimento à ciência (ferramentas de RH, fatia 3-3). [A3]
 */

export type DestinoDoDocumento = { targetUserId: string | null; establishmentId: string | null };

const recusa = (status: number, message: string) => Object.assign(new Error(message), { status });

/**
 * Quem publica para onde:
 * - Pessoal e de toda a empresa: só RH, Master e Dono. O ADM loja publica
 *   só o geral de uma filial que gere — o "geral" sem filial chegaria a
 *   todas as filiais, o alcance mais largo para quem tem o mais estreito.
 * - A pessoa tem de ser da empresa e estar na gestão de quem publica; a
 *   filial, da empresa, ativa e no alcance de quem publica.
 * Lança um erro com `status` (400 ou 403) e a mensagem que a tela mostra.
 */
export async function conferirDestino(
  auth: AuthRequest,
  escopo: UnitScope,
  organizationId: string,
  { targetUserId, establishmentId }: DestinoDoDocumento,
): Promise<void> {
  if (targetUserId && establishmentId) throw recusa(400, "Escolha uma pessoa ou uma filial, não as duas.");
  const daEmpresaInteira = Boolean(auth.actor && canChangePersonnelRecord(auth.actor.permission));
  if (targetUserId && !daEmpresaInteira) throw recusa(403, "Documento pessoal só o RH, o Master ou o Dono publicam.");
  if (!targetUserId && !establishmentId && !(daEmpresaInteira && escopo.wholeOrg)) {
    throw recusa(403, "Escolha a filial: você publica só para as filiais que gere.");
  }
  if (targetUserId) {
    const m = await prisma.membership.findFirst({ where: { userId: targetUserId, organizationId } });
    /* Fora da gestão de quem publica responde como destinatário inexistente. [C2-13] */
    if (!m || !(await managesPerson(escopo, targetUserId))) throw recusa(400, "Destinatário inválido.");
  }
  if (establishmentId) {
    const filial = await prisma.establishment.findFirst({
      where: { id: establishmentId, organizationId, archivedAt: null },
      select: { id: true },
    });
    if (!filial || !(escopo.wholeOrg || escopo.managed.includes(filial.id))) throw recusa(400, "Filial inválida.");
  }
}

/**
 * Quem recebe é avisado: a pessoa, ou quem tem ficha ativa na filial ou na
 * empresa — de uma vez, sem quem publicou. O aviso ao geral que falha não
 * desfaz a publicação.
 */
export async function avisarDestinatarios(
  organizationId: string,
  publicadoPor: string,
  documento: { id: string; title: string; requiresAck: boolean },
  { targetUserId, establishmentId }: DestinoDoDocumento,
): Promise<void> {
  const aviso = {
    organizationId,
    kind: NotificationKind.HR_DOCUMENT_PUBLISHED,
    title: documento.requiresAck ? "Documento do RH para dar ciência" : "Documento novo do RH",
    body: documento.title,
    link: "/documentos-rh",
    entityType: "HrDocument",
    entityId: documento.id,
  };
  if (targetUserId) {
    if (targetUserId !== publicadoPor) await notify({ ...aviso, userId: targetUserId });
    return;
  }
  try {
    const fichas = await prisma.employeeProfile.findMany({
      where: {
        organizationId,
        dismissedAt: null,
        userId: { not: publicadoPor },
        ...(establishmentId ? { establishmentId } : {}),
        user: { memberships: { some: { organizationId } } },
      },
      select: { userId: true },
    });
    await prisma.notification.createMany({
      data: [...new Set(fichas.map((f) => f.userId))].map((uid) => ({ ...aviso, userId: uid })),
      skipDuplicates: true,
    });
  } catch {
    /* um aviso que falha não desfaz a publicação */
  }
}
