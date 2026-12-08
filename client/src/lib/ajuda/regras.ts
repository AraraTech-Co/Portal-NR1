/**
 * O que o texto do "i" não pode dizer: percentual e prazo. Limite do próprio
 * sistema entra só como exceção de um trecho exato de uma chave, com motivo.
 */
export const TAMANHO_MAXIMO_DA_AJUDA = 280;

export const PRAZO =
  /(?<![\p{L}\d])\d+(?:[.,]\d+)?\s*(?:a\s*\d+\s*)?(?:dias?|semanas?|m[eê]s|meses|anos?|horas?|minutos?)(?![\p{L}])/iu;
export const PRAZO_POR_EXTENSO =
  /(?<!\p{L})(?:um|uma|dois|duas|tr[eê]s|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|quinze|vinte|trinta|sessenta|noventa)\s+(?:dias?|semanas?|m[eê]s|meses|anos?|horas?)(?!\p{L})/iu;
export const PERCENTUAL = /%|por\s*cento/iu;

export type ExcecaoDePrazo = { chave: string; trecho: string; motivo: string };

/** Hoje nenhuma: os limites do sistema seguem visíveis na tela, fora do catálogo. */
export const EXCECOES_DE_PRAZO: ExcecaoDePrazo[] = [];

export function temPrazoOuPercentual(texto: string): boolean {
  return PRAZO.test(texto) || PRAZO_POR_EXTENSO.test(texto) || PERCENTUAL.test(texto);
}

/** Cada problema numa linha legível; lista vazia é catálogo aceito. */
export function problemasDoCatalogo(catalogo: Record<string, string>, excecoes: ExcecaoDePrazo[]): string[] {
  const problemas: string[] = [];
  const porChave = new Map<string, ExcecaoDePrazo[]>();
  for (const x of excecoes) {
    const texto = catalogo[x.chave];
    if (texto === undefined) problemas.push(`${x.chave}: exceção para chave que não existe`);
    else if (!texto.includes(x.trecho)) problemas.push(`${x.chave}: exceção desnecessária, o texto não tem mais "${x.trecho}"`);
    else if (!temPrazoOuPercentual(x.trecho)) problemas.push(`${x.chave}: exceção desnecessária, "${x.trecho}" não casa com as regras`);
    if (!x.motivo.trim()) problemas.push(`${x.chave}: exceção sem motivo`);
    porChave.set(x.chave, [...(porChave.get(x.chave) ?? []), x]);
  }
  for (const [chave, texto] of Object.entries(catalogo)) {
    if (texto.trim() === "") problemas.push(`${chave}: texto vazio`);
    if (texto.length > TAMANHO_MAXIMO_DA_AJUDA) problemas.push(`${chave}: ${texto.length} caracteres`);
    let resto = texto;
    for (const x of porChave.get(chave) ?? []) resto = resto.split(x.trecho).join(" ");
    if (temPrazoOuPercentual(resto)) problemas.push(`${chave}: prazo ou percentual no texto`);
  }
  return problemas;
}
