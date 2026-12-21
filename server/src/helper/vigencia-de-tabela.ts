import { zonedDate } from "./business-days";
import { temCaractereDeControle } from "./tabela-de-aliquotas";

/**
 * O que as tabelas das ferramentas de RH têm em comum (fase 1A): o dia de
 * hoje em São Paulo, a data em que a tabela passa a valer e o nome. [F1A]
 */

/** Hoje em São Paulo, à meia-noite UTC — como as datas sem hora. */
export function hojeEmSaoPaulo(agora: Date): Date {
  const { year, month, day } = zonedDate(agora);
  return new Date(Date.UTC(year, month - 1, day));
}

/**
 * "AAAA-MM-DD" válido → a data à meia-noite UTC; qualquer outra coisa → null.
 * Data inválida transborda: dia fora do mês muda o dia (30/02 vira 02/03) e
 * mês 00 ou 13 muda o ano. Conferir o ano e o dia basta.
 */
export function dia(raw: unknown): Date | null {
  if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const [y, m, d] = raw.split("-").map(Number);
  const data = new Date(Date.UTC(y, m - 1, d));
  return data.getUTCFullYear() === y && data.getUTCDate() === d ? data : null;
}

/** Nome de 1 a 120 caracteres, sem caractere de controle. */
export function nomeDaTabela(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const nome = raw.trim();
  return nome.length >= 1 && nome.length <= 120 && !temCaractereDeControle(nome) ? nome : null;
}
