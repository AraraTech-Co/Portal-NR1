/** Incluir pessoa na escala: as datas do formulário, sem tela. [5x2-4C] */

/** O dia de hoje no relógio de quem usa, em AAAA-MM-DD. */
export function hojeLocal(agora = new Date()): string {
  const dois = (n: number) => String(n).padStart(2, "0");
  return `${agora.getFullYear()}-${dois(agora.getMonth() + 1)}-${dois(agora.getDate())}`;
}

/**
 * O dia de entrada que vem preenchido: hoje, se o mês está em andamento, ou o
 * dia 1; a admissão, quando é depois. Null: a pessoa só começa depois do mês.
 */
export function entradaSugerida(mes: string, ultimoDia: string, hoje: string, admitidoEm: string | null): string | null {
  const base = hoje.slice(0, 7) === mes ? hoje : `${mes}-01`;
  const dia = admitidoEm && admitidoEm > base ? admitidoEm : base;
  return dia > ultimoDia ? null : dia;
}

/** O que falta ou está errado no dia escolhido; null: pode incluir. */
export function problemaDaEntrada(dia: string, mes: string, admitidoEm: string | null): string | null {
  if (!dia) return "Escolha o dia em que a pessoa entra.";
  if (dia.slice(0, 7) !== mes) return "O dia de entrada tem de ser do mês da escala.";
  if (admitidoEm && dia < admitidoEm) return `A admissão é ${admitidoEm.slice(8, 10)}/${admitidoEm.slice(5, 7)}: a entrada não pode ser antes.`;
  return null;
}
