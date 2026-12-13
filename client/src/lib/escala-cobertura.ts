import { DIAS_DA_SEMANA } from "./escala";

/**
 * Cobertura da loja (fatia 5x2-3A): textos e o que a tabela de mínimos manda
 * ao servidor. Sem rede e sem React, para o teste do servidor exercitar. [5x2-3]
 */

/** Os mínimos que o cliente mandou no PRD. Só texto de apoio: nada é gravado por ele. */
export const REFERENCIA_DE_MINIMOS =
  "Referência do cliente, abertura e fechamento: Fiscal de caixa 2 e 2; Operador de caixa 4 e 4; Repositor 1 e 2. Confira antes de salvar.";

const HORARIO = /^([01]?\d|2[0-3]):([0-5]\d)$/;

/** "12:00, 13:00" em lista; undefined quando algum não é horário. */
export function horariosDoTexto(texto: string): string[] | undefined {
  const partes = texto.split(/[,;\s]+/).filter(Boolean);
  if (partes.some((p) => !HORARIO.test(p))) return undefined;
  return partes.map((p) => p.padStart(5, "0"));
}

/** [0..6] → "todos os dias"; [1, 2, 6] → "Seg, Ter, Sáb". */
export const diasDaFaixa = (dias: number[]) => (dias.length === 7 ? "todos os dias" : dias.map((d) => DIAS_DA_SEMANA[d]).join(", "));

export const chaveDoMinimo = (faixa: string, funcao: string) => `${faixa}|${funcao}`;

export type MudancaDeMinimo = { faixa: string; funcao: string; minimo: number | null };

/**
 * Só o que mudou em relação ao gravado. `edicoes` guarda o texto de cada
 * quadro mexido; texto vazio apaga. Texto inválido vira `erro`.
 */
export function mudancasDosMinimos(
  gravados: { faixa: string; funcao: string; minimo: number }[],
  edicoes: Record<string, string>,
): { mudancas: MudancaDeMinimo[]; erro: string | null } {
  const atual = new Map(gravados.map((m) => [chaveDoMinimo(m.faixa, m.funcao), m.minimo]));
  const mudancas: MudancaDeMinimo[] = [];
  for (const [chave, texto] of Object.entries(edicoes)) {
    const t = texto.trim();
    const minimo = t === "" ? null : Number(t);
    if (minimo !== null && (!/^\d+$/.test(t) || minimo < 1 || minimo > 200)) return { mudancas: [], erro: "Mínimo: número inteiro de 1 a 200, ou vazio." };
    if (minimo === (atual.get(chave) ?? null)) continue;
    const corte = chave.indexOf("|");
    mudancas.push({ faixa: chave.slice(0, corte), funcao: chave.slice(corte + 1), minimo });
  }
  return { mudancas, erro: null };
}

const MAX_NOMES = 8;

/** "Ana, Beto e Caio", e com muita gente "Ana, Beto … e mais 4". */
export function listaDeNomes(nomes: string[], max = MAX_NOMES): string {
  if (nomes.length > max) return `${nomes.slice(0, max).join(", ")} e mais ${nomes.length - max}`;
  return nomes.length < 2 ? (nomes[0] ?? "") : `${nomes.slice(0, -1).join(", ")} e ${nomes[nomes.length - 1]}`;
}

const ddmm = (dia: string) => `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;

/** O que ficou fora da conta ou entrou sem desconto, em frases. Vazio: tudo conferido. */
export function avisosDaCobertura(c: {
  funcoes_sem_ninguem: { funcao: string; setor: string }[];
  funcoes_arquivadas: { funcao: string; setor: string }[];
  funcoes_repetidas: string[];
  sem_horario: string[];
  sem_almoco: string[];
  ausentes_na_grade: string[];
}): string[] {
  const avisos: string[] = [];
  const funcoes = (l: { funcao: string; setor: string }[]) => listaDeNomes(l.map((f) => `${f.funcao} (${f.setor})`));
  if (c.funcoes_sem_ninguem.length) avisos.push(`Não conferido: ninguém nas escalas deste mês tem a função ${funcoes(c.funcoes_sem_ninguem)}.`);
  if (c.sem_horario.length) avisos.push(`Fora da conta, com dia de trabalho sem horário: ${listaDeNomes(c.sem_horario)}.`);
  if (c.sem_almoco.length) avisos.push(`Almoço não descontado, porque não tem hora marcada: ${listaDeNomes(c.sem_almoco)}.`);
  if (c.ausentes_na_grade.length) avisos.push(`Ausência aprovada em dia que a escala mostra como trabalho (a conta já tirou; gere de novo para acertar a grade): ${listaDeNomes(c.ausentes_na_grade)}.`);
  if (c.funcoes_repetidas.length) avisos.push(`Função cadastrada mais de uma vez na loja, e cada uma conta separada: ${listaDeNomes(c.funcoes_repetidas)}. Confira em Operação, "Todas as funções".`);
  if (c.funcoes_arquivadas.length) avisos.push(`Mínimo de função arquivada não é conferido: ${funcoes(c.funcoes_arquivadas)}.`);
  return avisos;
}

export const feriadosSemTrabalho = (dias: string[]) => (dias.length ? `Feriado em que ninguém trabalha não é conferido: ${listaDeNomes(dias.map(ddmm), 31)}.` : null);
