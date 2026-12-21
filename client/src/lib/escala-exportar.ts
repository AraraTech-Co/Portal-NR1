import type { EscalaParaImprimir, TipoDeDia } from "@/api/ferramenta-escala";
import { rotuloNaLegenda } from "./escala";
import { turnoDaPessoa, type Coluna } from "./escala-vizinha";

/**
 * A escala publicada para fora (fatia 5x2-5C): o almoço de cada dia, a
 * tabela do almoço por turma e as linhas do Excel, uma por pessoa e dia.
 * Tudo sai da versão de impressão, que já vem sem observação e sem tipo de
 * afastamento. Sem rede e sem React. [5x2-5C]
 */

type Celula = Pick<EscalaParaImprimir["celulas"][number], "pessoa" | "dia" | "tipo" | "inicio" | "fim" | "intervalo" | "almoco">;

/** Trabalho e feriado trabalhado: os dias que têm horário, almoço e horas. */
export const trabalha = (t: TipoDeDia) => t === "WORK" || t === "HOLIDAY_WORKED";

const emMinutos = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));
const emHorario = (m: number) => {
  const x = ((m % 1440) + 1440) % 1440;
  return `${String(Math.floor(x / 60)).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`;
};

/** "12:00" e 60 minutos dão "12:00–13:00"; sem os minutos, só o começo. Nulo fora do dia de trabalho. */
export function almocoDoDia(c: Celula): string | null {
  if (!trabalha(c.tipo) || !c.almoco) return null;
  return c.intervalo ? `${c.almoco}–${emHorario(emMinutos(c.almoco) + c.intervalo)}` : c.almoco;
}

/**
 * Os minutos trabalhados no dia, pela mesma conta do resumo do servidor
 * (`minutosDoDia`): o horário da célula, atravessando a meia-noite, menos o
 * almoço; sem horário, os minutos do padrão; sem os dois, nulo.
 */
export function minutosTrabalhados(c: Celula, minutosDoPadrao: number | null): number | null {
  if (!trabalha(c.tipo)) return null;
  if (c.inicio && c.fim) {
    const d = emMinutos(c.fim) - emMinutos(c.inicio);
    return (d > 0 ? d : d + 1440) - (c.intervalo ?? 0);
  }
  return minutosDoPadrao;
}

export type TurmaDeAlmoco = { turma: string; pessoas: { nome: string; dias: number; todos: boolean }[] };

/**
 * No mês, 31 colunas não cabem o almoço: ele vai numa tabela abaixo, por
 * turma (o mesmo horário de almoço), em ordem de horário. Quem almoça em mais
 * de uma turma aparece em cada uma, com quantos dias. Só os dias do recorte.
 */
export function almocosPorTurma(pessoas: { id: string; nome: string }[], celulas: Celula[], dias: Set<string>): TurmaDeAlmoco[] {
  const turmas = new Map<string, Map<string, number>>();
  const comAlmoco = new Map<string, number>();
  for (const c of celulas) {
    const t = dias.has(c.dia) ? almocoDoDia(c) : null;
    if (!t) continue;
    const daTurma = turmas.get(t) ?? new Map<string, number>();
    daTurma.set(c.pessoa, (daTurma.get(c.pessoa) ?? 0) + 1);
    turmas.set(t, daTurma);
    comAlmoco.set(c.pessoa, (comAlmoco.get(c.pessoa) ?? 0) + 1);
  }
  return [...turmas.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([turma, quem]) => ({
      turma,
      pessoas: pessoas.filter((p) => quem.has(p.id)).map((p) => ({ nome: p.nome, dias: quem.get(p.id)!, todos: quem.get(p.id) === comAlmoco.get(p.id) })),
    }));
}

export const CABECALHO_DO_EXCEL = [
  "Loja",
  "Setor",
  "Pessoa",
  "Função",
  "Turno",
  "Dia",
  "Situação",
  "Entrada",
  "Saída",
  "Início do almoço",
  "Fim do almoço",
  "Horas trabalhadas",
] as const;

type Fonte = Pick<EscalaParaImprimir, "filial" | "setor" | "padrao" | "pessoas" | "celulas">;

/**
 * Uma linha por pessoa e dia do recorte, na ordem da tela; os dias do mês
 * vizinho vêm da escala dele. Fica de fora o dia sem célula (fora da escala) e
 * o de mês sem escala publicada. As horas saem em número, para somar no
 * Excel. O afastamento sai "Ausente", sem o tipo.
 */
export function linhasDoExcel<E extends Fonte>(escala: Fonte, pessoas: { id: string }[], colunas: Coluna<E>[]): (string | number)[][] {
  const linhas: (string | number)[][] = [[...CABECALHO_DO_EXCEL]];
  for (const { id } of pessoas) {
    for (const d of colunas) {
      const fonte: Fonte | null = d.de === "esta" ? escala : d.de === "vizinha" ? d.escala : null;
      const quem = fonte?.pessoas.find((p) => p.id === id);
      const c = fonte?.celulas.find((x) => x.pessoa === id && x.dia === d.dia);
      if (!fonte || !quem || !c) continue;
      const almoco = almocoDoDia(c)?.split("–") ?? [];
      const minutos = minutosTrabalhados(c, fonte.padrao.minutosPorDia);
      const comHorario = trabalha(c.tipo);
      linhas.push([
        fonte.filial.name,
        fonte.setor?.name ?? "Filial inteira",
        quem.nome,
        quem.funcao ?? "",
        turnoDaPessoa(fonte.padrao, id)?.nome ?? "",
        `${d.dia.slice(8, 10)}/${d.dia.slice(5, 7)}/${d.dia.slice(0, 4)}`,
        rotuloNaLegenda(c.tipo, true),
        comHorario ? c.inicio ?? "" : "",
        comHorario ? c.fim ?? "" : "",
        almoco[0] ?? "",
        almoco[1] ?? "",
        minutos === null ? "" : Math.round((minutos / 60) * 100) / 100,
      ]);
    }
  }
  return linhas;
}

/** "escala-loja-centro-setor-2026-12-27-a-2027-01-02.xlsx", sem acento nem espaço. */
export function nomeDoExcel(escala: Pick<Fonte, "filial" | "setor">, dias: string[]): string {
  const limpo = (s: string) =>
    s
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
  const partes = ["escala", limpo(escala.filial.name), escala.setor ? limpo(escala.setor.name) : null, `${dias[0]}-a-${dias[dias.length - 1]}`];
  return `${partes.filter(Boolean).join("-")}.xlsx`;
}
