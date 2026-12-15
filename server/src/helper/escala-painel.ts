import type { ScheduleStatus } from "@prisma/client";
import type { Conferencia } from "./escala-conferencia";

/**
 * O painel do RH (fatia 5x2-5A): todas as lojas do alcance num mês, inclusive
 * a que ainda não tem escala, com a situação de cada escala e quantos pontos
 * impedem a publicação ou pedem a justificativa do RH. Só leitura. [5x2-5A]
 */

/** A situação na tela: a devolvida é o rascunho com o motivo da devolução. */
export type SituacaoNoPainel = ScheduleStatus | "RETURNED";
export const SITUACOES_NO_PAINEL: readonly SituacaoNoPainel[] = ["DRAFT", "RETURNED", "IN_REVIEW", "APPROVED", "PUBLISHED"];

export const situacaoNoPainel = (e: { status: ScheduleStatus; returnReason: string | null }): SituacaoNoPainel =>
  e.status === "DRAFT" && e.returnReason ? "RETURNED" : e.status;

/** Quantos itens: cada pessoa e dia apontado conta um. */
export const contarPontos = (grupos: Conferencia["impede"]) => grupos.reduce((n, g) => n + g.itens.length, 0);

/** A conferência resumida; nula na publicada, que não é conferida de novo. */
export type PontosNoPainel = { impede: number; libera: number } | { falhou: true } | null;

export const pontosDa = (c: Conferencia): PontosNoPainel => ({ impede: contarPontos(c.impede), libera: contarPontos(c.libera) });

export type EscalaNoPainel = {
  id: string;
  loja: string;
  setor: { id: string; nome: string } | null;
  situacao: SituacaoNoPainel;
  pontos: PontosNoPainel;
};

export type LojaNoPainel<T extends EscalaNoPainel> = { id: string; nome: string; escalas: T[] };

/**
 * Junta as escalas às lojas, na ordem das lojas, e conta. A loja sem escala
 * conta em `sem_escala`; as outras contam cada escala na sua situação, porque
 * uma loja com escalas por setor pode ter uma publicada e outra em rascunho.
 */
export function montarPainel<T extends EscalaNoPainel>(lojas: { id: string; nome: string }[], escalas: T[]) {
  const porLoja = new Map<string, T[]>(lojas.map((l) => [l.id, []]));
  for (const e of escalas) porLoja.get(e.loja)?.push(e);
  const linhas: LojaNoPainel<T>[] = lojas.map((l) => ({
    id: l.id,
    nome: l.nome,
    escalas: [...porLoja.get(l.id)!].sort((a, b) => (a.setor === null ? -1 : b.setor === null ? 1 : a.setor.nome.localeCompare(b.setor.nome, "pt-BR"))),
  }));
  const naTela = linhas.flatMap((l) => l.escalas);
  const situacoes = Object.fromEntries(SITUACOES_NO_PAINEL.map((s) => [s, naTela.filter((e) => e.situacao === s).length])) as Record<SituacaoNoPainel, number>;
  return {
    lojas: linhas,
    totais: {
      lojas: linhas.length,
      sem_escala: linhas.filter((l) => l.escalas.length === 0).length,
      situacoes,
      com_impedimento: naTela.filter((e) => e.pontos !== null && "impede" in e.pontos && e.pontos.impede > 0).length,
      sem_conferir: naTela.filter((e) => e.pontos !== null && "falhou" in e.pontos).length,
    },
  };
}

/** Roda `fazer` em cada item, no máximo `quantas` de cada vez, na ordem de entrada. */
export async function emLotes<T, R>(itens: T[], quantas: number, fazer: (item: T) => Promise<R>): Promise<R[]> {
  const saida: R[] = new Array(itens.length);
  let proximo = 0;
  const trabalhador = async () => {
    while (proximo < itens.length) {
      const i = proximo++;
      saida[i] = await fazer(itens[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(quantas, itens.length) }, trabalhador));
  return saida;
}
