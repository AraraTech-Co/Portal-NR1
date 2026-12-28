/**
 * Prazo de ação para os testes, contado a partir de hoje.
 *
 * O servidor recusa prazo no passado [CB-21]. Data fixa no teste vira passado
 * com o tempo e derruba a suíte inteira de uma vez; por isso o prazo é sempre
 * relativo. 20 dias cabe no limite de todos os níveis de risco, menos o
 * intolerável (7 dias), que pede justificativa.
 */
export function prazoDaqui(dias = 20, agora = new Date()): string {
  /* Dia de hoje em Brasília, como o servidor compara. */
  const brasilia = new Date(agora.getTime() - 3 * 3_600_000);
  const dia = Date.UTC(brasilia.getUTCFullYear(), brasilia.getUTCMonth(), brasilia.getUTCDate());
  return new Date(dia + dias * 86_400_000).toISOString().slice(0, 10);
}

/** "2027-01-17" → "17/01/2027", como o aviso escreve. */
export function diaNoAviso(iso: string): string {
  const [ano, mes, dia] = iso.split("-");
  return `${dia}/${mes}/${ano}`;
}
