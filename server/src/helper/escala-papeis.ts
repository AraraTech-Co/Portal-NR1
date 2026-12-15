import type { NextFunction, Request, Response } from "express";
import type { Prisma, ScheduleStatus } from "@prisma/client";
import type { AuthRequest } from "../types/auth";
import { scopeOfRequest } from "./unit-scope";

/**
 * Quem faz o quê na escala (fatia 5x2-4B). A matriz de acesso tem só ler e
 * gravar, e aqui gravar a grade, aprovar e mudar as regras são de pessoas
 * diferentes: cada rota declara o poder que pede, e cada passo da escala diz
 * de que situação sai. [5x2-4B]
 */

export type PoderNaEscala =
  /** Ler e imprimir a publicada. */
  | "LER_PUBLICADA"
  /** Ler em qualquer situação, com alertas, cobertura e versões. */
  | "ACOMPANHAR"
  /** Criar, ajustar, gerar de novo, duplicar e enviar. */
  | "MONTAR"
  /** Aprovar, devolver, liberar com justificativa e publicar. */
  | "APROVAR"
  /** Padrões, limites, jornada, turnos, folgas, faixas, mínimos e fichas. */
  | "REGRAS";

const LER: readonly PoderNaEscala[] = ["LER_PUBLICADA"];
const ACOMPANHA: readonly PoderNaEscala[] = [...LER, "ACOMPANHAR"];
const MONTA: readonly PoderNaEscala[] = [...ACOMPANHA, "MONTAR"];
const TUDO: readonly PoderNaEscala[] = [...MONTA, "APROVAR", "REGRAS"];

/** Papel que não está aqui não faz nada, mesmo com o módulo aberto na matriz. Decisões do Leonardo em 14/12/2026. */
const PODERES: Record<string, readonly PoderNaEscala[]> = {
  master: TUDO,
  owner: TUDO,
  rh: TUDO,
  gerente_geral: MONTA,
  gerente: MONTA,
  supervisor: ACOMPANHA,
  adm_loja: LER,
};

export const podeNaEscala = (permission: string, poder: PoderNaEscala): boolean => (Object.hasOwn(PODERES, permission) ? PODERES[permission].includes(poder) : false);

const SEM_PODER: Record<PoderNaEscala, string> = {
  LER_PUBLICADA: "Seu papel não abre as escalas.",
  ACOMPANHAR: "Seu papel só lê e imprime a escala publicada.",
  MONTAR: "Seu papel só lê as escalas.",
  APROVAR: "Só Master, Dono e RH aprovam, devolvem e publicam a escala.",
  REGRAS: "Só Master, Dono e RH abrem os padrões e as regras da escala.",
};

/** Guarda de rota, sempre depois de `verifyModule`: o papel tem o poder que a rota pede. */
export function exigirNaEscala(poder: PoderNaEscala) {
  return (req: Request, res: Response, next: NextFunction) => {
    const a = (req as AuthRequest).actor;
    if (a && podeNaEscala(a.permission, poder)) return void next();
    res.status(403).json({ message: SEM_PODER[poder] });
  };
}

export type AlcanceNaEscala = {
  organizationId: string;
  permission: string;
  /** As lojas do ator; nulo é a empresa inteira. */
  lojas: string[] | null;
};

/** As lojas de quem pede, relidas a cada requisição: tirar a loja corta na hora. */
export async function alcanceDe(req: Request): Promise<AlcanceNaEscala> {
  const a = (req as AuthRequest).actor!;
  const s = await scopeOfRequest(req as AuthRequest);
  return { organizationId: a.organizationId, permission: a.permission, lojas: s.wholeOrg ? null : s.managed };
}

/** O filtro de toda leitura de escala: a empresa, as lojas do ator e, para quem só lê a publicada, a situação. */
export const escalasDoAlcance = (a: AlcanceNaEscala): Prisma.ScheduleWhereInput => ({
  organizationId: a.organizationId,
  ...(a.lojas ? { establishmentId: { in: a.lojas } } : {}),
  ...(podeNaEscala(a.permission, "ACOMPANHAR") ? {} : { status: "PUBLISHED" as const }),
});

export const lojaNoAlcance = (a: AlcanceNaEscala, loja: string) => a.lojas === null || a.lojas.includes(loja);

// ------------------------------------------------------- o caminho da escala

export type PassoDaEscala = "EDITAR" | "ENVIAR" | "RETIRAR" | "APROVAR" | "DEVOLVER" | "PUBLICAR" | "VOLTAR";

const PASSOS: Record<PassoDaEscala, { de: readonly ScheduleStatus[]; poder: PoderNaEscala }> = {
  /* Mudar a grade, gerar de novo, incluir e tirar pessoa e excluir. */
  EDITAR: { de: ["DRAFT"], poder: "MONTAR" },
  ENVIAR: { de: ["DRAFT"], poder: "MONTAR" },
  RETIRAR: { de: ["IN_REVIEW"], poder: "MONTAR" },
  APROVAR: { de: ["IN_REVIEW"], poder: "APROVAR" },
  DEVOLVER: { de: ["IN_REVIEW"], poder: "APROVAR" },
  /* Do rascunho e da enviada, aprova e publica num passo só. */
  PUBLICAR: { de: ["DRAFT", "IN_REVIEW", "APPROVED"], poder: "APROVAR" },
  VOLTAR: { de: ["APPROVED", "PUBLISHED"], poder: "APROVAR" },
};

const PARA_MUDAR: Record<ScheduleStatus, string> = {
  DRAFT: "A escala está em rascunho.",
  IN_REVIEW: "A escala está aguardando aprovação. Para mudar, retire o envio ou devolva a escala.",
  APPROVED: "A escala está aprovada. Volte para rascunho para mudar.",
  PUBLISHED: "A escala está publicada. Volte para rascunho para mudar.",
};
const COMO_ESTA: Record<ScheduleStatus, string> = {
  DRAFT: "A escala está em rascunho.",
  IN_REVIEW: "A escala está aguardando aprovação.",
  APPROVED: "A escala já está aprovada.",
  PUBLISHED: "A escala já está publicada.",
};

/** Por que o passo não sai desta situação; nulo quando sai. */
export function recusaDoPasso(passo: PassoDaEscala, situacao: ScheduleStatus): string | null {
  if (PASSOS[passo].de.includes(situacao)) return null;
  if (passo === "EDITAR") return PARA_MUDAR[situacao];
  if (passo === "VOLTAR") return situacao === "DRAFT" ? "A escala já é um rascunho." : "A escala está aguardando aprovação. Devolva com o motivo.";
  return COMO_ESTA[situacao];
}

/** O que esta pessoa pode fazer agora com a escala: a tela só mostra isto. */
export function passosDe(permission: string, situacao: ScheduleStatus) {
  const pode = (passo: PassoDaEscala) => PASSOS[passo].de.includes(situacao) && podeNaEscala(permission, PASSOS[passo].poder);
  return {
    editar: pode("EDITAR"),
    enviar: pode("ENVIAR"),
    retirar: pode("RETIRAR"),
    aprovar: pode("APROVAR"),
    devolver: pode("DEVOLVER"),
    publicar: pode("PUBLICAR"),
    voltar: pode("VOLTAR"),
    duplicar: podeNaEscala(permission, "MONTAR"),
    acompanhar: podeNaEscala(permission, "ACOMPANHAR"),
    regras: podeNaEscala(permission, "REGRAS"),
  };
}
