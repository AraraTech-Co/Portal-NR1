import type { EscalaNaLista, EscalaParaImprimir, PadraoDaImpressao, SituacaoDaEscala } from "@/api/ferramenta-escala";
import { mesPorExtenso } from "./escala";
import { SITUACAO } from "./escala-caminho";
import { diaDaSemana } from "./escala-recorte";

/**
 * O mês vizinho que a semana ou a quinzena mostra (fatia 5x2-5B): qual escala
 * buscar, de onde vem cada coluna e a frase acima da grade. Sem rede e sem
 * React. [5x2-5B]
 */

export type EscalaBase = Pick<EscalaParaImprimir, "id" | "mes" | "filial" | "setor" | "padrao" | "dias" | "pessoas" | "celulas" | "situacao">;

/** O turno da pessoa na 5x2, como ficou guardado; nulo nos outros padrões. */
export const turnoDaPessoa = (padrao: PadraoDaImpressao, pessoa: string) => (padrao.tipo === "FIVE_TWO" ? padrao.pessoas?.[pessoa]?.turno ?? null : null);

/** O mês vizinho que o recorte mostra: a escala dele, ou por que não aparece. */
export type Vizinha<E> =
  | { mes: string; estado: "carregando" | "sem_escala" | "nao_publicada" | "falhou"; situacao?: SituacaoDaEscala }
  | { mes: string; estado: "ok"; escala: E };

/**
 * Na lista do mês vizinho (já no alcance de quem pede), a escala da mesma
 * filial e setor. Na impressão, só a publicada conta.
 */
export function acharVizinha(
  lista: Pick<EscalaNaLista, "id" | "situacao" | "filial" | "setor">[],
  filial: string,
  setor: string | null,
  paraImprimir: boolean,
): { estado: "sem_escala" } | { estado: "nao_publicada"; situacao: SituacaoDaEscala } | { estado: "buscar"; id: string } {
  const achada = lista.find((e) => e.filial.id === filial && (e.setor?.id ?? null) === setor);
  if (!achada) return { estado: "sem_escala" };
  if (paraImprimir && achada.situacao !== "PUBLISHED") return { estado: "nao_publicada", situacao: achada.situacao };
  return { estado: "buscar", id: achada.id };
}

/** De onde vem cada coluna: desta escala, da vizinha ou de mês sem escala. */
export type Coluna<E> = { dia: string; dia_da_semana: number; feriado: boolean; de: "esta" } | { dia: string; dia_da_semana: number; feriado: boolean; de: "vizinha"; escala: E } | { dia: string; dia_da_semana: number; feriado: boolean; de: "sem" };

export function colunasDoRecorte<E extends EscalaBase>(escala: EscalaBase, dias: string[], vizinha: Vizinha<E> | null): Coluna<E>[] {
  const daEsta = new Map(escala.dias.map((d) => [d.dia, d]));
  const daVizinha = vizinha?.estado === "ok" ? new Map(vizinha.escala.dias.map((d) => [d.dia, d])) : null;
  return dias.map((dia) => {
    const d = daEsta.get(dia);
    if (d) return { ...d, de: "esta" as const };
    const v = daVizinha?.get(dia);
    if (v && vizinha?.estado === "ok") return { ...v, de: "vizinha" as const, escala: vizinha.escala };
    return { dia, dia_da_semana: diaDaSemana(dia), feriado: false, de: "sem" as const };
  });
}

/** A frase sobre o mês vizinho, acima da grade. */
export function avisoDaVizinha(v: Vizinha<EscalaBase> | null, paraImprimir: boolean): string | null {
  if (!v) return null;
  const mes = mesPorExtenso(v.mes);
  switch (v.estado) {
    case "carregando":
      return `Carregando ${mes}…`;
    case "sem_escala":
      return paraImprimir ? `Não há escala publicada de ${mes} desta filial e setor.` : `Não há escala de ${mes} desta filial e setor para mostrar.`;
    case "nao_publicada":
      return `A escala de ${mes} ainda não foi publicada.`;
    case "falhou":
      return `Não foi possível carregar ${mes}.`;
    case "ok":
      return paraImprimir ? null : `Os dias de ${mes} vêm da escala daquele mês (${SITUACAO[v.escala.situacao].rotulo.toLowerCase()}), só para leitura.`;
  }
}

