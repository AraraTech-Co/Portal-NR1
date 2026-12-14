import { Recusa } from "./checklist-de-desligamento";
import { e5x2, gerarGrade5x2, type Padrao5x2 } from "./escala-5x2-gerar";
import {
  antesDaAdmissao,
  chaveDaCelula,
  diasDoMes,
  foraDaEscala,
  gerarGrade,
  lerDia,
  type Afastamento,
  type Padrao,
  type PessoaDaGrade,
  type TipoDeDia,
} from "./escala";
import type { HolidayCalendar } from "./business-days";

/**
 * Incluir uma pessoa numa escala que já existe: só as células dela nascem, e
 * as dos outros entram na conta como estão. [5x2-4C]
 */

export type PedidoDeInclusao = { pessoa: string; entraEm: Date; defasagem: number | null };

const CHAVES = ["pessoa", "entra_em", "defasagem"];

export function validarInclusao(raw: unknown): PedidoDeInclusao {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Recusa("Corpo inválido.");
  const r = raw as Record<string, unknown>;
  const estranho = Object.keys(r).find((k) => !CHAVES.includes(k));
  if (estranho) throw new Recusa(`Campo desconhecido: ${estranho}.`);
  if (typeof r.pessoa !== "string" || r.pessoa.length === 0 || r.pessoa.length > 64) throw new Recusa("Escolha a pessoa.");
  const entraEm = lerDia(r.entra_em);
  if (!entraEm) throw new Recusa("Informe o dia em que a pessoa entra na escala.");
  const defasagem = r.defasagem ?? null;
  if (defasagem !== null && !Number.isInteger(defasagem)) throw new Recusa("Defasagem: número inteiro.");
  return { pessoa: r.pessoa, entraEm, defasagem: defasagem as number | null };
}

/** O dia de entrada é do mês da escala e não é antes da admissão. */
export function conferirEntrada(mes: string, entraEm: Date, admitidoEm: Date | null) {
  const dias = diasDoMes(mes);
  if (entraEm.getTime() < dias[0].getTime() || entraEm.getTime() > dias[dias.length - 1].getTime()) {
    throw new Recusa("O dia de entrada não é do mês da escala.");
  }
  if (antesDaAdmissao({ admitidoEm }, entraEm)) throw new Recusa("O dia de entrada é antes da admissão.");
}

/** A defasagem pedida ou, sem pedido, a posição do ciclo com menos gente; no empate, a menor. */
export function defasagemDaNova(pedida: number | null, usadas: number[], tamanho: number): number {
  if (pedida !== null) {
    if (pedida < 0 || pedida >= tamanho) throw new Recusa(`Defasagem: de 0 a ${tamanho - 1} neste padrão.`);
    return pedida;
  }
  const gente = Array.from({ length: tamanho }, (_, i) => usadas.filter((u) => u === i).length);
  return gente.indexOf(Math.min(...gente));
}

export type CelulaNaGrade = { profileId: string; dia: Date; tipo: TipoDeDia; inicio: string | null; intervalo: number | null; almoco: string | null };

/**
 * O cadastro congelado com a linha da pessoa nova. O resto não muda: os
 * outros seguem com o cadastro da geração, e o domingo de referência é o da
 * escala, para o grupo A/B dela bater com o dos colegas.
 */
export const comALinhaDela = (congelado: Padrao5x2, deAgora: Padrao5x2, pessoa: string): Padrao5x2 => ({
  ...congelado,
  pessoas: { ...congelado.pessoas, [pessoa]: deAgora.pessoas[pessoa] },
});

/**
 * As células da pessoa nova, pela mesma conta de "Gerar de novo". Na 5x2, a
 * folga que falta na semana sai das regras de todos, com ela no fim da ordem,
 * e o almoço olha os almoços que já estão na grade.
 */
export function celulasDaNova(e: {
  mes: string;
  padrao: Padrao | Padrao5x2;
  /** Quem já está na escala, na ordem. */
  membros: PessoaDaGrade[];
  nova: PessoaDaGrade;
  naGrade: CelulaNaGrade[];
  calendario: HolidayCalendar;
  afastamentos: Afastamento[];
  trabalhaFeriado: boolean;
}) {
  const comum = { mes: e.mes, calendario: e.calendario, afastamentos: e.afastamentos, trabalhaFeriado: e.trabalhaFeriado };
  if (!e5x2(e.padrao)) return gerarGrade({ ...comum, padrao: e.padrao as Padrao, pessoas: [e.nova] });
  const membroDe = new Map(e.membros.map((m) => [m.profileId, m]));
  const dias = diasDoMes(e.mes);
  return gerarGrade5x2({
    ...comum,
    padrao: e.padrao as Padrao5x2,
    pessoas: [...e.membros, e.nova],
    // Todos os dias dos outros ficam de fora da geração, mesmo os sem célula.
    manuais: new Set(e.membros.flatMap((m) => dias.map((d) => chaveDaCelula(m.profileId, d)))),
    celulasManuais: e.naGrade.filter((c) => !foraDaEscala(membroDe.get(c.profileId)!, c.dia)),
  });
}
