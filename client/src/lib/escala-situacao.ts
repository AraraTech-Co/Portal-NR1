import type { CoberturaDoMes, Escala } from "@/api/ferramenta-escala";
import { avisosDaCobertura, diasDaFaixa, listaDeNomes } from "./escala-cobertura";

/**
 * A situação da escala (fatia 5x2-3B): junta os alertas da escala com a
 * cobertura da loja. "Regular" só existe com tudo preenchido; o que falta
 * preencher sai escrito. Sem rede e sem React. [5x2-3B]
 */

export type NivelDaEscala = "CRITICO" | "ATENCAO" | "NAO_CONFERIDO" | "REGULAR";

export const ROTULO_DO_NIVEL: Record<NivelDaEscala, string> = { CRITICO: "Crítico", ATENCAO: "Atenção", NAO_CONFERIDO: "Não conferido", REGULAR: "Regular" };

export type Situacao = { nivel: NivelDaEscala; criticos: number; atencoes: number; naoConferido: string[] };

/** O que a cobertura deixou sem conferir por falta de cadastro. */
function coberturaSemConferir(c: CoberturaDoMes): string[] {
  if (!c.tem_faixas) return ["A loja não tem faixas de horário: nem a cobertura nem o responsável foram conferidos."];
  const lista: string[] = [];
  if (!c.tem_minimos) lista.push("A loja não tem mínimo de pessoas por função.");
  if (c.responsavel === "NINGUEM_MARCADO") lista.push('Ninguém da loja está marcado em "Pode responder pela loja", na ficha de escala.');
  for (const h of c.horarios_sem_faixa) lista.push(`Das ${h.inicio} às ${h.fim} não há faixa (${diasDaFaixa(h.dias_da_semana)}).`);
  if (c.dias_sem_faixa.length) lista.push(`Dia com gente trabalhando e sem nenhuma faixa: ${diasDaFaixa(c.dias_sem_faixa)}.`);
  return lista;
}

/** Nulo na cobertura: ela não carregou, e isso também é não conferido. */
export function situacaoDaEscala(e: Pick<Escala, "alertas" | "nao_conferido">, c: CoberturaDoMes | null): Situacao {
  const naoConferido: string[] = [];
  const { limites, sem_carga } = e.nao_conferido;
  if (limites.length) naoConferido.push(`Sem limite cadastrado: ${listaDeNomes(limites)}.`);
  if (sem_carga.length) naoConferido.push(`Sem carga semanal na ficha usada nesta escala: ${listaDeNomes(sem_carga)}.`);
  naoConferido.push(...(c ? coberturaSemConferir(c) : ["A cobertura da loja não carregou."]));

  let criticos = e.alertas.filter((a) => a.nivel === "CRITICO").length;
  let atencoes = e.alertas.filter((a) => a.nivel === "ATENCAO").length;
  if (c?.tem_faixas) {
    criticos += c.responsavel === "FORA_DA_ESCALA" ? 1 : c.sem_responsavel.length;
    atencoes += c.dias.length + avisosDaCobertura(c).length;
  }
  const nivel = criticos > 0 ? "CRITICO" : atencoes > 0 ? "ATENCAO" : naoConferido.length > 0 ? "NAO_CONFERIDO" : "REGULAR";
  return { nivel, criticos, atencoes, naoConferido };
}

const contar = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/** "2 pontos críticos e 5 de atenção"; vazio quando não há nenhum. */
export function resumoDaSituacao(s: Situacao): string {
  if (s.criticos && s.atencoes) return `${contar(s.criticos, "ponto crítico", "pontos críticos")} e ${s.atencoes} de atenção`;
  if (s.criticos) return contar(s.criticos, "ponto crítico", "pontos críticos");
  return s.atencoes ? contar(s.atencoes, "ponto de atenção", "pontos de atenção") : "";
}

export type DiaApontado = { dia: string; semResponsavel: boolean; funcoes: string[]; maiorFalta: number };

/** Os dias com falta de gente e os sem responsável, numa lista só, na ordem do mês. */
export function diasApontados(c: Pick<CoberturaDoMes, "dias" | "sem_responsavel">): DiaApontado[] {
  const porDia = new Map<string, DiaApontado>(c.dias.map((d) => [d.dia, { dia: d.dia, semResponsavel: false, funcoes: d.funcoes, maiorFalta: d.maior_falta }]));
  for (const { dia } of c.sem_responsavel) porDia.set(dia, { ...(porDia.get(dia) ?? { dia, funcoes: [], maiorFalta: 0 }), semResponsavel: true });
  return [...porDia.values()].sort((a, b) => a.dia.localeCompare(b.dia));
}
