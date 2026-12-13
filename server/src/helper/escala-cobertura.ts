import { foraDaEscala, trabalha, type CelulaDaGrade, type PessoaDaGrade } from "./escala";
import { minutosDoHorario, presencaDoTurno } from "./escala-5x2";
import { trechoDoAlmoco } from "./escala-5x2-gerar";

/**
 * Cobertura da loja (fatia 5x2-3A). Funções puras: não leem banco nem
 * relógio. O dia é cortado em cada momento em que alguém entra, sai, começa
 * ou termina o almoço, e cada trecho conta as pessoas disponíveis da função.
 * Os mínimos vêm da empresa; nenhum número nasce aqui. [5x2-3]
 */

const DIA_MS = 86_400_000;

export type FaixaDaLoja = {
  id: string;
  nome: string;
  inicio: string;
  fim: string;
  diasDaSemana: number[];
  minimos: { funcao: string; minimo: number }[];
};

export type PessoaDaLoja = Pick<PessoaDaGrade, "profileId" | "desligadoEm" | "admitidoEm"> & { funcao: string | null };

export type Ausencia = { profileId: string; inicio: Date; fim: Date };

export type TrechoEmFalta = {
  faixa: string;
  funcao: string;
  inicio: string;
  fim: string;
  minimo: number;
  disponiveis: number;
  faltam: number;
  /** Quantas pessoas da função estão no almoço neste trecho. */
  noAlmoco: number;
};

type Trecho = { inicio: number; fim: number };
type Presenca = { profileId: string; trabalho: Trecho; almoco: Trecho | null };

const horario = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const dentro = (t: Trecho | null, m: number) => t !== null && t.inicio <= m && m < t.fim;
const mover = (t: Trecho, minutos: number): Trecho => ({ inicio: t.inicio + minutos, fim: t.fim + minutos });

/** A loja do mês, pronta para perguntar dia a dia. As células podem vir de mais de uma escala. */
export function cobertura(e: { faixas: FaixaDaLoja[]; pessoas: PessoaDaLoja[]; celulas: CelulaDaGrade[]; ausencias?: Ausencia[] }) {
  const pessoaDe = new Map(e.pessoas.map((p) => [p.profileId, p]));
  const comMinimo = new Set(e.faixas.flatMap((f) => f.minimos.map((m) => m.funcao)));
  const ausente = (id: string, dia: Date) =>
    (e.ausencias ?? []).some((a) => a.profileId === id && a.inicio.getTime() <= dia.getTime() && dia.getTime() <= a.fim.getTime());

  // As células que valem, por dia: dentro da escala da pessoa e sem ausência em nenhuma das escalas dela.
  const naGrade = e.celulas.filter((c) => {
    const p = pessoaDe.get(c.profileId);
    return p !== undefined && !foraDaEscala(p, c.dia);
  });
  const afastada = new Set(naGrade.filter((c) => c.tipo === "LEAVE").map((c) => `${c.profileId}|${c.dia.getTime()}`));
  const trabalhando = naGrade.filter((c) => trabalha(c.tipo) && !afastada.has(`${c.profileId}|${c.dia.getTime()}`));
  const porDia = new Map<number, CelulaDaGrade[]>();
  for (const c of trabalhando) {
    if (ausente(c.profileId, c.dia)) continue;
    const t = c.dia.getTime();
    porDia.set(t, [...(porDia.get(t) ?? []), c]);
  }

  /** As presenças que tocam o dia, por função: as do dia e as da véspera que viraram a meia-noite. */
  function presencas(dia: Date): Map<string, Presenca[]> {
    const saida = new Map<string, Presenca[]>();
    for (const [t, minutos] of [
      [dia.getTime(), 0],
      [dia.getTime() - DIA_MS, -1440],
    ] as const) {
      for (const c of porDia.get(t) ?? []) {
        const funcao = pessoaDe.get(c.profileId)!.funcao;
        if (!funcao || !comMinimo.has(funcao) || !c.inicio || !c.fim) continue;
        const inicio = minutosDoHorario(c.inicio)!;
        const trabalho = mover({ inicio, fim: inicio + (presencaDoTurno(c.inicio, c.fim) || 1440) }, minutos);
        if (trabalho.fim <= 0) continue;
        const almoco = trechoDoAlmoco(c);
        saida.set(funcao, [...(saida.get(funcao) ?? []), { profileId: c.profileId, trabalho, almoco: almoco ? mover(almoco, minutos) : null }]);
      }
    }
    return saida;
  }

  function trechosDoDia(dia: Date): TrechoEmFalta[] {
    const faixas = e.faixas.filter((f) => f.diasDaSemana.includes(dia.getUTCDay()) && f.minimos.length > 0);
    if (faixas.length === 0) return [];
    const daFuncao = presencas(dia);
    const faltas: TrechoEmFalta[] = [];
    for (const f of faixas) {
      const [de, ate] = [minutosDoHorario(f.inicio)!, minutosDoHorario(f.fim)!];
      for (const { funcao, minimo } of f.minimos) {
        const lista = daFuncao.get(funcao) ?? [];
        const cortes = new Set([de, ate]);
        for (const p of lista) {
          for (const m of [p.trabalho.inicio, p.trabalho.fim, p.almoco?.inicio, p.almoco?.fim]) if (m !== undefined && m > de && m < ate) cortes.add(m);
        }
        const pontos = [...cortes].sort((a, b) => a - b);
        let aberto: { inicio: number; fim: number; disponiveis: number; noAlmoco: number } | null = null;
        const fechar = () => {
          if (aberto && aberto.disponiveis < minimo) {
            faltas.push({
              faixa: f.nome,
              funcao,
              inicio: horario(aberto.inicio),
              fim: horario(aberto.fim),
              minimo,
              disponiveis: aberto.disponiveis,
              faltam: minimo - aberto.disponiveis,
              noAlmoco: aberto.noAlmoco,
            });
          }
        };
        for (let i = 0; i + 1 < pontos.length; i++) {
          const m = pontos[i];
          const presentes = lista.filter((p) => dentro(p.trabalho, m));
          // A pessoa em duas escalas conta uma vez, e o almoço de uma vale para as duas.
          const almocando = new Set(presentes.filter((p) => dentro(p.almoco, m)).map((p) => p.profileId));
          const disponiveis = new Set(presentes.map((p) => p.profileId).filter((id) => !almocando.has(id))).size;
          if (aberto && aberto.disponiveis === disponiveis && aberto.noAlmoco === almocando.size) aberto.fim = pontos[i + 1];
          else {
            fechar();
            aberto = { inicio: m, fim: pontos[i + 1], disponiveis, noAlmoco: almocando.size };
          }
        }
        fechar();
      }
    }
    return faltas;
  }

  /** Quem ficou fora da conta, ou entrou sem desconto, só entre as funções com mínimo. */
  function pendencias(dias: Date[]) {
    const doMes = new Set(dias.map((d) => d.getTime()));
    const relevantes = trabalhando.filter((c) => doMes.has(c.dia.getTime()) && comMinimo.has(pessoaDe.get(c.profileId)!.funcao ?? ""));
    const ids = (filtro: (c: CelulaDaGrade) => boolean) => [...new Set(relevantes.filter(filtro).map((c) => c.profileId))];
    const presente = (c: CelulaDaGrade) => !ausente(c.profileId, c.dia);
    return {
      semHorario: ids((c) => presente(c) && (!c.inicio || !c.fim)),
      // Almoço zero é turno sem almoço; vazio é almoço que ninguém informou.
      semAlmoco: ids((c) => presente(c) && Boolean(c.inicio && c.fim) && c.intervalo !== 0 && trechoDoAlmoco(c) === null),
      ausentesNaGrade: ids((c) => !presente(c)),
      semNinguem: [...comMinimo].filter((f) => !naGrade.some((c) => doMes.has(c.dia.getTime()) && pessoaDe.get(c.profileId)!.funcao === f)),
    };
  }

  return { trechosDoDia, pendencias, alguemTrabalha: (dia: Date) => (porDia.get(dia.getTime()) ?? []).length > 0 };
}
