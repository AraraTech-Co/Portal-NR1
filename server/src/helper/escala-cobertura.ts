import { foraDaEscala, trabalha, type CelulaDaGrade, type PessoaDaGrade } from "./escala";
import { minutosDoHorario, presencaDoTurno } from "./escala-5x2";
import { trechoDoAlmoco } from "./escala-5x2-gerar";

/**
 * Cobertura da loja (fatias 5x2-3A e 5x2-3B). Funções puras: não leem banco nem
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

export type PessoaDaLoja = Pick<PessoaDaGrade, "profileId" | "desligadoEm" | "admitidoEm"> & {
  funcao: string | null;
  /** Autorizada a responder por esta loja. Ninguém é presumido pela função. [5x2-3B] */
  responde?: boolean;
};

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

export type TrechoSemResponsavel = { inicio: string; fim: string; /** Quantos autorizados estão no almoço neste trecho. */ noAlmoco: number };

type Trecho = { inicio: number; fim: number };
type Presenca = { profileId: string; trabalho: Trecho; almoco: Trecho | null };
type Contagem = Trecho & { disponiveis: number; noAlmoco: number };

const horario = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const dentro = (t: Trecho | null, m: number) => t !== null && t.inicio <= m && m < t.fim;
const mover = (t: Trecho, minutos: number): Trecho => ({ inicio: t.inicio + minutos, fim: t.fim + minutos });

/**
 * Corta o intervalo em cada entrada, saída e almoço, e conta em cada pedaço
 * quem está disponível; pedaços vizinhos iguais viram um só.
 */
function contar(lista: Presenca[], { inicio: de, fim: ate }: Trecho): Contagem[] {
  const cortes = new Set([de, ate]);
  for (const p of lista) {
    for (const m of [p.trabalho.inicio, p.trabalho.fim, p.almoco?.inicio, p.almoco?.fim]) if (m !== undefined && m > de && m < ate) cortes.add(m);
  }
  const pontos = [...cortes].sort((a, b) => a - b);
  const saida: Contagem[] = [];
  for (let i = 0; i + 1 < pontos.length; i++) {
    const m = pontos[i];
    const presentes = lista.filter((p) => dentro(p.trabalho, m));
    // A pessoa em duas escalas conta uma vez, e o almoço de uma vale para as duas.
    const almocando = new Set(presentes.filter((p) => dentro(p.almoco, m)).map((p) => p.profileId));
    const disponiveis = new Set(presentes.map((p) => p.profileId).filter((id) => !almocando.has(id))).size;
    const aberto = saida[saida.length - 1];
    if (aberto && aberto.disponiveis === disponiveis && aberto.noAlmoco === almocando.size) aberto.fim = pontos[i + 1];
    else saida.push({ inicio: m, fim: pontos[i + 1], disponiveis, noAlmoco: almocando.size });
  }
  return saida;
}

type FaixaNoTempo = Pick<FaixaDaLoja, "inicio" | "fim" | "diasDaSemana">;

/** O horário do dia coberto por alguma faixa; as que se tocam ou se sobrepõem viram uma. [5x2-3B] */
function uniaoDasFaixas(faixas: FaixaNoTempo[], diaDaSemana: number): Trecho[] {
  const doDia = faixas
    .filter((f) => f.diasDaSemana.includes(diaDaSemana))
    .map((f) => ({ inicio: minutosDoHorario(f.inicio)!, fim: minutosDoHorario(f.fim)! }))
    .sort((a, b) => a.inicio - b.inicio);
  const uniao: Trecho[] = [];
  for (const t of doDia) {
    const ultimo = uniao[uniao.length - 1];
    if (ultimo && t.inicio <= ultimo.fim) ultimo.fim = Math.max(ultimo.fim, t.fim);
    else uniao.push({ ...t });
  }
  return uniao;
}

/** Os horários entre uma faixa e outra, que nenhuma conta confere, com os dias da semana de cada um. [5x2-3B] */
export function horariosSemFaixa(faixas: FaixaNoTempo[]): { inicio: string; fim: string; diasDaSemana: number[] }[] {
  const buracos = new Map<string, { inicio: string; fim: string; diasDaSemana: number[] }>();
  for (let d = 0; d < 7; d++) {
    const uniao = uniaoDasFaixas(faixas, d);
    for (let i = 1; i < uniao.length; i++) {
      const [inicio, fim] = [horario(uniao[i - 1].fim), horario(uniao[i].inicio)];
      const atual = buracos.get(`${inicio}|${fim}`);
      if (atual) atual.diasDaSemana.push(d);
      else buracos.set(`${inicio}|${fim}`, { inicio, fim, diasDaSemana: [d] });
    }
  }
  return [...buracos.values()].sort((a, b) => a.inicio.localeCompare(b.inicio) || a.fim.localeCompare(b.fim));
}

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

  /** As presenças que tocam o dia: as do dia e as da véspera que viraram a meia-noite. */
  function presencas(dia: Date, quem: (p: PessoaDaLoja) => boolean): Presenca[] {
    const saida: Presenca[] = [];
    for (const [t, minutos] of [
      [dia.getTime(), 0],
      [dia.getTime() - DIA_MS, -1440],
    ] as const) {
      for (const c of porDia.get(t) ?? []) {
        if (!quem(pessoaDe.get(c.profileId)!) || !c.inicio || !c.fim) continue;
        const inicio = minutosDoHorario(c.inicio)!;
        const trabalho = mover({ inicio, fim: inicio + (presencaDoTurno(c.inicio, c.fim) || 1440) }, minutos);
        if (trabalho.fim <= 0) continue;
        const almoco = trechoDoAlmoco(c);
        saida.push({ profileId: c.profileId, trabalho, almoco: almoco ? mover(almoco, minutos) : null });
      }
    }
    return saida;
  }

  function trechosDoDia(dia: Date): TrechoEmFalta[] {
    const faltas: TrechoEmFalta[] = [];
    for (const f of e.faixas.filter((x) => x.diasDaSemana.includes(dia.getUTCDay()))) {
      const janela = { inicio: minutosDoHorario(f.inicio)!, fim: minutosDoHorario(f.fim)! };
      for (const { funcao, minimo } of f.minimos) {
        for (const t of contar(presencas(dia, (p) => p.funcao === funcao), janela)) {
          if (t.disponiveis >= minimo) continue;
          faltas.push({
            faixa: f.nome,
            funcao,
            inicio: horario(t.inicio),
            fim: horario(t.fim),
            minimo,
            disponiveis: t.disponiveis,
            faltam: minimo - t.disponiveis,
            noAlmoco: t.noAlmoco,
          });
        }
      }
    }
    return faltas;
  }

  /** Os horários do dia, dentro das faixas da loja, sem nenhum autorizado disponível. [5x2-3B] */
  function semResponsavel(dia: Date): TrechoSemResponsavel[] {
    const autorizados = presencas(dia, (p) => p.responde === true);
    return uniaoDasFaixas(e.faixas, dia.getUTCDay())
      .flatMap((janela) => contar(autorizados, janela))
      .filter((t) => t.disponiveis === 0)
      .map((t) => ({ inicio: horario(t.inicio), fim: horario(t.fim), noAlmoco: t.noAlmoco }));
  }

  /** Quem ficou fora da conta, ou entrou sem desconto, entre as funções com mínimo e os autorizados. */
  function pendencias(dias: Date[]) {
    const doMes = new Set(dias.map((d) => d.getTime()));
    const conferida = (p: PessoaDaLoja) => comMinimo.has(p.funcao ?? "") || p.responde === true;
    const relevantes = trabalhando.filter((c) => doMes.has(c.dia.getTime()) && conferida(pessoaDe.get(c.profileId)!));
    const ids = (filtro: (c: CelulaDaGrade) => boolean) => [...new Set(relevantes.filter(filtro).map((c) => c.profileId))];
    const presente = (c: CelulaDaGrade) => !ausente(c.profileId, c.dia);
    return {
      semHorario: ids((c) => presente(c) && (!c.inicio || !c.fim)),
      // Almoço zero é turno sem almoço; vazio é almoço que ninguém informou.
      semAlmoco: ids((c) => presente(c) && Boolean(c.inicio && c.fim) && c.intervalo !== 0 && trechoDoAlmoco(c) === null),
      ausentesNaGrade: ids((c) => !presente(c)),
      semNinguem: [...comMinimo].filter((f) => !naGrade.some((c) => doMes.has(c.dia.getTime()) && pessoaDe.get(c.profileId)!.funcao === f)),
      /** Algum autorizado está nas escalas do mês, mesmo de folga. [5x2-3B] */
      temAutorizado: naGrade.some((c) => doMes.has(c.dia.getTime()) && pessoaDe.get(c.profileId)!.responde === true),
    };
  }

  return { trechosDoDia, semResponsavel, pendencias, alguemTrabalha: (dia: Date) => (porDia.get(dia.getTime()) ?? []).length > 0 };
}
