import type { HolidayCalendar } from "./business-days";
import {
  chaveDaCelula,
  diaTexto,
  diasDoMes,
  feriadosDoMes,
  foraDaEscala,
  lerDia,
  minutosDoDia,
  modPositivo,
  trabalha,
  type Afastamento,
  type Alerta,
  type CelulaDaGrade,
  type PessoaDaGrade,
  type TipoDeDia,
} from "./escala";
import { minutosDoHorario, presencaDoTurno, type ModoDeDomingo } from "./escala-5x2";

/**
 * Escala 5x2, geração (fatia 5x2-2). Funções puras: não leem banco nem
 * relógio. A semana vai de domingo a sábado e tem duas folgas: o domingo
 * (pela regra da função e o grupo A/B), a folga fixa e, para o que faltar,
 * os dias permitidos da folga complementar. Nenhum número legal aqui. [5x2-2]
 */

const DIA_MS = 86_400_000;
const SEMANA_MS = 7 * DIA_MS;
export const FOLGAS_POR_SEMANA = 2;
const SEGUNDA_A_SABADO = [1, 2, 3, 4, 5, 6];

export const NOME_DO_5X2 = "5x2 pelas regras de folga";

export type TurnoDaPessoa = {
  nome: string;
  entrada: string;
  saida: string;
  almocoMinutos: number;
  /** Os horários em que o almoço pode começar; ausente nas escalas de antes das turmas. [5x2-3] */
  almocos?: string[];
};

/** O que a geração usa de cada pessoa, lido do cadastro e guardado no snapshot. */
export type Regra5x2DaPessoa = {
  funcao: string | null;
  temFicha: boolean;
  /** null: a função não tem regra de folga. */
  domingo: ModoDeDomingo | null;
  folgaFixa: number | null;
  complementares: number[];
  grupo: "A" | "B" | null;
  turno: TurnoDaPessoa | null;
  cargaSemanal: number | null;
  /** A turma fixa do almoço, pelo horário. [5x2-3] */
  turma?: string | null;
};

export type Padrao5x2 = {
  nome: string;
  tipo: "FIVE_TWO";
  diasDaSemana: number[];
  ciclo: null;
  minutosPorDia: null;
  /** "AAAA-MM-DD" do domingo em que o grupo A folga, ou null. */
  ancora: string | null;
  pessoas: Record<string, Regra5x2DaPessoa>;
};

export const e5x2 = (p: { tipo: string }): boolean => p.tipo === "FIVE_TWO";

/** O domingo da semana do dia, à meia-noite UTC. */
export const domingoDaSemana = (dia: Date) => new Date(dia.getTime() - dia.getUTCDay() * DIA_MS);

/** Os domingos das semanas que tocam o mês. */
export function semanasDoMes(mes: string): Date[] {
  const dias = diasDoMes(mes);
  const semanas: Date[] = [];
  for (let s = domingoDaSemana(dias[0]); s.getTime() <= dias[dias.length - 1].getTime(); s = new Date(s.getTime() + SEMANA_MS)) {
    semanas.push(s);
  }
  return semanas;
}

/** O modo do domingo que vale: alternado sem âncora ou sem grupo vira folga todo domingo. */
export function domingoQueVale(r: Regra5x2DaPessoa, ancora: string | null): ModoDeDomingo {
  const modo = r.domingo ?? "FIXED_OFF";
  if (modo === "ALTERNATE" && (ancora === null || r.grupo === null)) return "FIXED_OFF";
  return modo;
}

/** O grupo A folga nos domingos a um número par de semanas da âncora; o B, nos ímpares. */
export function folgaNoDomingo(r: Regra5x2DaPessoa, ancora: string | null, domingo: Date): boolean {
  const modo = domingoQueVale(r, ancora);
  if (modo === "FIXED_OFF") return true;
  if (modo === "WORKS") return false;
  const semanas = Math.round((domingo.getTime() - lerDia(ancora)!.getTime()) / SEMANA_MS);
  const par = modPositivo(semanas, 2) === 0;
  return r.grupo === "A" ? par : !par;
}

const regraVazia: Regra5x2DaPessoa = {
  funcao: null,
  temFicha: false,
  domingo: null,
  folgaFixa: null,
  complementares: [],
  grupo: null,
  turno: null,
  cargaSemanal: null,
};

export type FolgasDaSemana = Map<string, { dias: Set<number>; faltou: number }>;

/**
 * As folgas de cada pessoa numa semana (0 = domingo … 6 = sábado). Primeiro
 * entram o domingo e a folga fixa de todos; depois, na ordem das pessoas, o
 * que falta para as duas folgas: o dia permitido com menos gente da mesma
 * função de folga, depois menos gente no total, e o empate gira pela ordem.
 * Só regras e ordem entram na conta: a semana que atravessa o mês sai igual
 * nos dois meses.
 */
export function folgasDaSemana(domingo: Date, ordem: string[], padrao: Padrao5x2): FolgasDaSemana {
  const total = Array(7).fill(0) as number[];
  const porFuncao = new Map<string, number[]>();
  const daFuncao = (f: string | null) => {
    const k = f ?? "";
    if (!porFuncao.has(k)) porFuncao.set(k, Array(7).fill(0));
    return porFuncao.get(k)!;
  };
  const r = (id: string) => padrao.pessoas[id] ?? regraVazia;
  const saida: FolgasDaSemana = new Map();
  for (const id of ordem) {
    const regra = r(id);
    const dias = new Set<number>();
    if (folgaNoDomingo(regra, padrao.ancora, domingo)) dias.add(0);
    if (regra.folgaFixa !== null) dias.add(regra.folgaFixa);
    for (const d of dias) {
      total[d]++;
      daFuncao(regra.funcao)[d]++;
    }
    saida.set(id, { dias, faltou: 0 });
  }
  ordem.forEach((id, i) => {
    const regra = r(id);
    const minhas = saida.get(id)!;
    const permitidos = (regra.complementares.length > 0 ? regra.complementares : SEGUNDA_A_SABADO).filter((d) => !minhas.dias.has(d));
    let falta = Math.max(0, FOLGAS_POR_SEMANA - minhas.dias.size);
    const contagem = daFuncao(regra.funcao);
    while (falta > 0 && permitidos.length > 0) {
      permitidos.sort((a, b) => contagem[a] - contagem[b] || total[a] - total[b] || modPositivo(a - 1 - i, 6) - modPositivo(b - 1 - i, 6));
      const d = permitidos.shift()!;
      minhas.dias.add(d);
      total[d]++;
      contagem[d]++;
      falta--;
    }
    minhas.faltou = falta;
  });
  return saida;
}

export type CelulaGerada5x2 = {
  profileId: string;
  dia: Date;
  tipo: TipoDeDia;
  inicio: string | null;
  fim: string | null;
  intervalo: number | null;
  almoco: string | null;
};

/** Os minutos, a partir da meia-noite do dia da célula, em que o almoço acontece. [5x2-3] */
export function trechoDoAlmoco(c: { inicio: string | null; almoco?: string | null; intervalo?: number | null }): { inicio: number; fim: number } | null {
  if (!c.inicio || !c.almoco || !c.intervalo) return null;
  const inicio = minutosDoHorario(c.inicio)! + presencaDoTurno(c.inicio, c.almoco);
  return { inicio, fim: inicio + c.intervalo };
}

type CelulaComAlmoco = { profileId: string; dia: Date; tipo: TipoDeDia; inicio: string | null; intervalo?: number | null; almoco?: string | null };

/**
 * O almoço em turmas, dia a dia: primeiro quem tem turma fixa; depois, na
 * ordem das pessoas, o horário do turno com menos gente da mesma função em
 * almoço ao mesmo tempo, depois com menos gente no total, e o empate gira
 * pela ordem. Os almoços das células manuais entram na conta. [5x2-3]
 */
export function marcarAlmocos(celulas: CelulaGerada5x2[], ordem: string[], padrao: Padrao5x2, manuais: CelulaComAlmoco[] = []): CelulaGerada5x2[] {
  const posicao = new Map(ordem.map((id, i) => [id, i]));
  const porDia = new Map<number, { funcao: string; inicio: number; fim: number }[]>();
  const doDia = (dia: Date) => {
    const t = dia.getTime();
    if (!porDia.has(t)) porDia.set(t, []);
    return porDia.get(t)!;
  };
  const funcaoDe = (id: string) => padrao.pessoas[id]?.funcao ?? "";
  const ocupar = (c: CelulaComAlmoco) => {
    const t = trechoDoAlmoco(c);
    if (t) doDia(c.dia).push({ funcao: funcaoDe(c.profileId), ...t });
  };
  for (const c of manuais) if (trabalha(c.tipo)) ocupar(c);
  const prontas = new Map<CelulaGerada5x2, string | null>();
  const livres: CelulaGerada5x2[] = [];
  for (const c of celulas) {
    const r = padrao.pessoas[c.profileId];
    const almocos = r?.turno?.almocos ?? [];
    if (!trabalha(c.tipo) || !c.inicio || !c.intervalo || almocos.length === 0) continue;
    if (r!.turma && almocos.includes(r!.turma)) {
      prontas.set(c, r!.turma);
      ocupar({ ...c, almoco: r!.turma });
    } else livres.push(c);
  }
  livres.sort((a, b) => a.dia.getTime() - b.dia.getTime() || posicao.get(a.profileId)! - posicao.get(b.profileId)!);
  for (const c of livres) {
    const almocos = padrao.pessoas[c.profileId].turno!.almocos!;
    const i = posicao.get(c.profileId)!;
    const ocupados = doDia(c.dia);
    const opcoes = almocos.map((almoco, k) => {
      const t = trechoDoAlmoco({ ...c, almoco })!;
      const juntos = ocupados.filter((o) => o.inicio < t.fim && t.inicio < o.fim);
      return { almoco, naFuncao: juntos.filter((o) => o.funcao === funcaoDe(c.profileId)).length, total: juntos.length, giro: modPositivo(k - i, almocos.length) };
    });
    opcoes.sort((a, b) => a.naFuncao - b.naFuncao || a.total - b.total || a.giro - b.giro);
    prontas.set(c, opcoes[0].almoco);
    ocupar({ ...c, almoco: opcoes[0].almoco });
  }
  return celulas.map((c) => (prontas.has(c) ? { ...c, almoco: prontas.get(c)! } : c));
}

/**
 * A grade 5x2, sem as células manuais e sem os dias fora da escala.
 * Precedência: fora da escala > manual > ausência > folga > feriado > trabalho.
 * O dia de trabalho leva o horário e o almoço do turno da pessoa. [5x2-2]
 * O começo do almoço sai das turmas do turno. [5x2-3]
 */
export function gerarGrade5x2(e: {
  mes: string;
  padrao: Padrao5x2;
  pessoas: PessoaDaGrade[];
  calendario: HolidayCalendar;
  afastamentos: Afastamento[];
  trabalhaFeriado: boolean;
  manuais?: ReadonlySet<string>;
  /** As células manuais, para a turma contar quem já almoça naquela hora. [5x2-3] */
  celulasManuais?: CelulaComAlmoco[];
}): CelulaGerada5x2[] {
  const feriados = feriadosDoMes(e.mes, e.calendario);
  const ordem = e.pessoas.map((p) => p.profileId);
  const folgas = new Map(semanasDoMes(e.mes).map((s) => [diaTexto(s), folgasDaSemana(s, ordem, e.padrao)]));
  const celulas: CelulaGerada5x2[] = [];
  for (const p of e.pessoas) {
    const turno = e.padrao.pessoas[p.profileId]?.turno ?? null;
    const meus = e.afastamentos.filter((a) => a.profileId === p.profileId);
    for (const dia of diasDoMes(e.mes)) {
      if (foraDaEscala(p, dia)) continue;
      if (e.manuais?.has(chaveDaCelula(p.profileId, dia))) continue;
      const t = dia.getTime();
      const semHorario = { inicio: null, fim: null, intervalo: null, almoco: null };
      const comHorario = turno ? { inicio: turno.entrada, fim: turno.saida, intervalo: turno.almocoMinutos, almoco: null } : semHorario;
      let celula: Omit<CelulaGerada5x2, "profileId" | "dia">;
      if (meus.some((a) => a.inicio.getTime() <= t && t <= a.fim.getTime())) {
        celula = { tipo: "LEAVE", ...semHorario };
      } else if (folgas.get(diaTexto(domingoDaSemana(dia)))!.get(p.profileId)!.dias.has(dia.getUTCDay())) {
        celula = { tipo: "OFF", ...semHorario };
      } else if (feriados.has(diaTexto(dia))) {
        celula = e.trabalhaFeriado ? { tipo: "HOLIDAY_WORKED", ...comHorario } : { tipo: "HOLIDAY", ...semHorario };
      } else {
        celula = { tipo: "WORK", ...comHorario };
      }
      celulas.push({ profileId: p.profileId, dia, ...celula });
    }
  }
  return marcarAlmocos(celulas, ordem, e.padrao, e.celulasManuais);
}

const ddmm = (d: Date) => `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}`;

/** Os alertas do cadastro: o que a geração não achou e o que fez no lugar. [5x2-2] */
export function alertasDoCadastro(mes: string, ordem: string[], padrao: Padrao5x2): Alerta[] {
  const alertas: Alerta[] = [];
  const semanas = semanasDoMes(mes).map((s) => [s, folgasDaSemana(s, ordem, padrao)] as const);
  let alternaSemAncora = false;
  for (const id of ordem) {
    const r = padrao.pessoas[id] ?? regraVazia;
    const aviso = (tipo: string, mensagem: string, dia: string | null = null) => alertas.push({ tipo, pessoa: id, dia, mensagem });
    if (!r.temFicha) aviso("SEM_FICHA", "Sem ficha de escala: sem turno, sem folga fixa própria e sem grupo de domingo.");
    // Sem folga fixa com regra é escolha do cadastro (as folgas saem dos dias permitidos): não é aviso.
    if (r.domingo === null) aviso("SEM_REGRA", "A função não tem regra de folga: folga todo domingo e uma folga escolhida na semana.");
    if (r.domingo === "ALTERNATE" && r.grupo === null) aviso("SEM_GRUPO", "Alterna domingos sem grupo A ou B na ficha: ficou com folga todo domingo.");
    if (r.domingo === "ALTERNATE" && padrao.ancora === null) alternaSemAncora = true;
    if (r.turno === null) aviso("SEM_TURNO", "Sem turno na ficha: os dias de trabalho ficaram sem horário.");
    if (r.turma && r.turno && !(r.turno.almocos ?? []).includes(r.turma)) {
      aviso("TURMA_FORA_DO_TURNO", `A turma de almoço da ficha (${r.turma}) não está nos horários do turno: a pessoa entrou na distribuição.`);
    }
    const curta = semanas.find(([, f]) => (f.get(id)?.faltou ?? 0) > 0);
    if (curta) {
      aviso("FOLGA_INSUFICIENTE", `Semana de ${ddmm(curta[0])}: os dias permitidos não dão as duas folgas da semana.`, diaTexto(curta[0]));
    }
  }
  if (alternaSemAncora) {
    alertas.push({
      tipo: "SEM_ANCORA",
      pessoa: null,
      dia: null,
      mensagem: "Sem domingo de referência do grupo A em Parâmetros da jornada: quem alterna domingos ficou com folga todo domingo.",
    });
  }
  return alertas;
}

// ------------------------------------------------- jornada que atravessa o mês

export type CelulaComIntervalo = CelulaDaGrade & { intervalo?: number | null };

const minutos = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));

/** O trecho de trabalho da célula, em ms desde 1970, ou null sem horário. */
function trecho(c: CelulaComIntervalo): { inicio: number; fim: number } | null {
  if (!trabalha(c.tipo) || !c.inicio || !c.fim) return null;
  const inicio = c.dia.getTime() + minutos(c.inicio) * 60_000;
  const duracao = (minutos(c.fim) - minutos(c.inicio) + 1440) % 1440 || 1440;
  return { inicio, fim: inicio + duracao * 60_000 };
}

export type Jornada = {
  descansoEntreJornadas: number | null;
  descansoSemanal: number | null;
};

/**
 * Os alertas de descanso e de carga, com as células da escala e as das
 * escalas vizinhas da mesma pessoa (até 14 dias antes e depois do mês). Uma
 * semana com dia sem célula ou dia de trabalho sem horário não é julgada. [5x2-2]
 */
export function alertasDaJornada(e: {
  mes: string;
  pessoas: PessoaDaGrade[];
  celulas: CelulaComIntervalo[];
  vizinhas: CelulaComIntervalo[];
  jornada: Jornada;
  cargaSemanal: (profileId: string) => number | null;
  /** Aponta também o descanso entre o último dia do mês e o seguinte. É como a publicação confere. [5x2-4A] */
  comSaida?: boolean;
}): Alerta[] {
  const dias = diasDoMes(e.mes);
  const primeiro = dias[0].getTime();
  const ultimo = dias[dias.length - 1].getTime();
  const noMes = (t: number) => t >= primeiro && t <= ultimo;
  const alertas: Alerta[] = [];
  for (const p of e.pessoas) {
    const daPessoa = new Map<number, CelulaComIntervalo>();
    for (const c of e.vizinhas) if (c.profileId === p.profileId && !noMes(c.dia.getTime())) daPessoa.set(c.dia.getTime(), c);
    for (const c of e.celulas) if (c.profileId === p.profileId && !foraDaEscala(p, c.dia)) daPessoa.set(c.dia.getTime(), c);
    const trechos = [...daPessoa.values()]
      .map((c) => ({ c, t: trecho(c) }))
      .filter((x): x is { c: CelulaComIntervalo; t: { inicio: number; fim: number } } => x.t !== null)
      .sort((a, b) => a.t.inicio - b.t.inicio);

    if (e.jornada.descansoEntreJornadas !== null) {
      for (let i = 1; i < trechos.length; i++) {
        const antes = trechos[i - 1];
        const depois = trechos[i];
        const pausa = (depois.t.inicio - antes.t.fim) / 60_000;
        if (pausa < e.jornada.descansoEntreJornadas && pausa < 1440 && (noMes(depois.c.dia.getTime()) || (e.comSaida && noMes(antes.c.dia.getTime())))) {
          alertas.push({
            tipo: "DESCANSO_ENTRE_JORNADAS",
            pessoa: p.profileId,
            dia: diaTexto(depois.c.dia),
            mensagem: `${ddmm(depois.c.dia)}: ${Math.max(0, pausa)} minutos de descanso desde a jornada anterior, abaixo de ${e.jornada.descansoEntreJornadas}.`,
          });
        }
      }
    }

    for (const domingo of semanasDoMes(e.mes)) {
      const inicioDaSemana = domingo.getTime();
      const fimDaSemana = inicioDaSemana + SEMANA_MS;
      const daSemana = Array.from({ length: 7 }, (_, i) => daPessoa.get(inicioDaSemana + i * DIA_MS));
      const completa = daSemana.every((c) => c !== undefined) && daSemana.every((c) => !trabalha(c!.tipo) || (c!.inicio && c!.fim));
      if (!completa) continue;

      if (e.jornada.descansoSemanal !== null) {
        // A maior pausa que começa na semana; a que termina depois só conta se a próxima jornada é conhecida.
        let maior = 0;
        let incerta = false;
        const naSemana = trechos.filter((x) => x.t.fim >= inicioDaSemana && x.t.fim < fimDaSemana);
        const anterior = [...trechos].reverse().find((x) => x.t.fim < inicioDaSemana);
        const comeco = anterior ? anterior.t.fim : null;
        const primeiroNaSemana = trechos.find((x) => x.t.inicio >= inicioDaSemana);
        if (comeco !== null && primeiroNaSemana) maior = Math.max(maior, primeiroNaSemana.t.inicio - comeco);
        else if (comeco === null) incerta = true;
        for (const x of naSemana) {
          const proximo = trechos.find((y) => y.t.inicio > x.t.fim);
          if (proximo) maior = Math.max(maior, proximo.t.inicio - x.t.fim);
          else incerta = true;
        }
        const maiorEmMinutos = maior / 60_000;
        if (!incerta && naSemana.length > 0 && maiorEmMinutos < e.jornada.descansoSemanal) {
          alertas.push({
            tipo: "DESCANSO_SEMANAL",
            pessoa: p.profileId,
            dia: diaTexto(domingo),
            mensagem: `Semana de ${ddmm(domingo)}: o maior descanso seguido foi de ${maiorEmMinutos} minutos, abaixo de ${e.jornada.descansoSemanal}.`,
          });
        }
      }

      const carga = e.cargaSemanal(p.profileId);
      if (carga !== null) {
        const trabalhados = daSemana.reduce((soma, c) => {
          if (!trabalha(c!.tipo)) return soma;
          return soma + (minutosDoDia(c!, null) ?? 0);
        }, 0);
        if (trabalhados > carga) {
          alertas.push({
            tipo: "CARGA_SEMANAL",
            pessoa: p.profileId,
            dia: diaTexto(domingo),
            mensagem: `Semana de ${ddmm(domingo)}: ${trabalhados} minutos trabalhados, acima da carga da ficha (${carga}).`,
          });
        }
      }
    }
  }
  return alertas;
}
