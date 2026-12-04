/**
 * O mesmo escape do servidor (`server/src/helper/markdown.ts`), para o salário
 * digitado na impressão, que nunca vai ao servidor. Um teste do servidor
 * compara as duas cópias. [B1] [N2]
 */

/** Texto numa linha só: controle, quebra e tabulação viram espaço. */
export function linhaUnica(t: string): string {
  return t
    .replace(/[\p{Cc}\u2028\u2029]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Toda pontuação ASCII com barra invertida: o valor sai literal no Markdown. */
export function escaparMarkdown(t: string): string {
  return linhaUnica(t).replace(/[!-/:-@[-`{-~]/g, (c) => `\\${c}`);
}

/** O único marcador do salário que o servidor grava, sem escape. [N2] */
export const MARCADOR_DO_SALARIO = "[salário informado na impressão]";

/**
 * Troca só o marcador: pelo salário digitado, escapado; sem salário, pelo
 * próprio marcador escapado, para ele nunca virar link. [N2]
 */
export function trocarSalario(conteudo: string, salario: string): string {
  const valor = linhaUnica(salario);
  return conteudo.split(MARCADOR_DO_SALARIO).join(escaparMarkdown(valor || MARCADOR_DO_SALARIO));
}
