/**
 * Texto que entra no Markdown sem virar formatação: o nome no aviso da escala
 * e o valor de variável no contrato. [P3] [F3] [B1]
 */

/**
 * Texto numa linha só: quebra, tabulação e qualquer caractere de controle
 * viram espaço, e espaços repetidos viram um. Sem isso, um nome com quebra
 * abriria um cabeçalho ou um item a mais. [P3]
 */
export function linhaUnica(t: string): string {
  return t
    .replace(/[\p{Cc}\u2028\u2029]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Escapa TODA pontuação ASCII com barra invertida. No começo de uma linha,
 * "- x", "+ x", "1. x" e "2) x" virariam lista, "===" e "---" fariam da linha
 * de cima um título, "~~~" abriria um bloco de código, e "&lt;" seria
 * decodificado; com a barra, tudo sai literal. [B1]
 */
export function escaparMarkdown(t: string): string {
  return linhaUnica(t).replace(/[!-/:-@[-`{-~]/g, (c) => `\\${c}`);
}
