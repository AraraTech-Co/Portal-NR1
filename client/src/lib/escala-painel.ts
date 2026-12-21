import type { EscalaNoPainel, PainelDasLojas, PontosNoPainel, SituacaoNoPainel } from "@/api/ferramenta-escala";
import { SITUACAO } from "./escala-caminho";

/** O painel do RH, como a tela o mostra. Sem rede e sem React. [5x2-5A] */

export const SITUACAO_NO_PAINEL: Record<SituacaoNoPainel, { rotulo: string; tom: "info" | "warning" | "success" | "danger" }> = {
  ...SITUACAO,
  RETURNED: { rotulo: "Devolvida", tom: "danger" },
};

/** A ordem do caminho, que é a da tela. */
export const ORDEM_NO_PAINEL: readonly SituacaoNoPainel[] = ["DRAFT", "RETURNED", "IN_REVIEW", "APPROVED", "PUBLISHED"];

export type FiltroDoPainel = "TODAS" | "SEM_ESCALA" | "IMPEDE" | SituacaoNoPainel;

export const ROTULO_DO_FILTRO: Record<FiltroDoPainel, string> = {
  TODAS: "Todas as lojas",
  SEM_ESCALA: "Sem escala",
  IMPEDE: "Com pontos que impedem",
  ...(Object.fromEntries(ORDEM_NO_PAINEL.map((s) => [s, SITUACAO_NO_PAINEL[s].rotulo])) as Record<SituacaoNoPainel, string>),
};

const impede = (p: PontosNoPainel) => p !== null && "impede" in p && p.impede > 0;

const escalaPassa = (e: EscalaNoPainel, filtro: FiltroDoPainel) => (filtro === "IMPEDE" ? impede(e.pontos) : e.situacao === filtro);

/**
 * As lojas que o filtro mostra, cada uma só com as escalas que passam. "Sem
 * escala" mostra a loja sem nenhuma; os outros filtros escondem essa loja.
 */
export function filtrarPainel(lojas: PainelDasLojas["lojas"], filtro: FiltroDoPainel): PainelDasLojas["lojas"] {
  if (filtro === "TODAS") return lojas;
  if (filtro === "SEM_ESCALA") return lojas.filter((l) => l.escalas.length === 0);
  return lojas.map((l) => ({ ...l, escalas: l.escalas.filter((e) => escalaPassa(e, filtro)) })).filter((l) => l.escalas.length > 0);
}

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/** O que a conferência apontou, em palavras; nulo na publicada. */
export function textoDosPontos(p: PontosNoPainel): { texto: string; tom: "danger" | "warning" | "success" | "neutral" } | null {
  if (p === null) return null;
  if ("falhou" in p) return { texto: "Não foi possível conferir", tom: "neutral" };
  if (p.impede === 0 && p.libera === 0) return { texto: "Nada apontado", tom: "success" };
  const partes = [
    p.impede > 0 ? plural(p.impede, "impede a publicação", "impedem a publicação") : null,
    p.libera > 0 ? plural(p.libera, "pede justificativa do RH", "pedem justificativa do RH") : null,
  ].filter((x): x is string => x !== null);
  return { texto: partes.join(" · "), tom: p.impede > 0 ? "danger" : "warning" };
}

/** A linha de totais no topo: as lojas, as sem escala e cada situação que aparece. */
export function resumoDoPainel(t: PainelDasLojas["totais"]): string[] {
  const linhas = [plural(t.lojas, "loja", "lojas")];
  if (t.sem_escala > 0) linhas.push(`Sem escala: ${t.sem_escala}`);
  for (const s of ORDEM_NO_PAINEL) if (t.situacoes[s] > 0) linhas.push(`${SITUACAO_NO_PAINEL[s].rotulo}: ${t.situacoes[s]}`);
  if (t.com_impedimento > 0) linhas.push(`Com ponto que impede: ${t.com_impedimento}`);
  if (t.sem_conferir > 0) linhas.push(`Sem conferir: ${t.sem_conferir}`);
  return linhas;
}
