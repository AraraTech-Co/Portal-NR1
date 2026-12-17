import { isHoliday, type HolidayCalendar } from "./business-days";
import { Recusa, temControleEmTextoLongo } from "./checklist-de-desligamento";
import { escaparMarkdown, linhaUnica } from "./markdown";

/**
 * Gerador de escalas (ferramentas de RH, fase 2). Funções puras: não leem
 * banco nem relógio. Nenhum número legal aqui: os limites dos alertas vêm da
 * empresa (`ScheduleRuleSet`), vazios por padrão. [F2]
 */

export const MAX_PESSOAS = 200;
export const MAX_CELULAS = 500;
export const MAX_NOME_DO_PADRAO = 80;
export const MAX_OBSERVACAO_DO_PADRAO = 500;
export const MAX_OBSERVACAO = 200;
export const MAX_LIMITE = 10000;
export const MIN_CICLO = 2;
export const MAX_CICLO = 28;
export const NOME_DAS_REGRAS = "Regras — A VALIDAR JURIDICAMENTE";

export const TIPOS_DE_DIA = ["WORK", "OFF", "HOLIDAY", "HOLIDAY_WORKED", "COMP_OFF", "LEAVE"] as const;
export type TipoDeDia = (typeof TIPOS_DE_DIA)[number];

/** Trabalho, para cobertura, horas e sequências. */
export const trabalha = (t: TipoDeDia | null | undefined) => t === "WORK" || t === "HOLIDAY_WORKED";
/** Folga, para o resumo. */
export const folga = (t: TipoDeDia | null | undefined) => t === "OFF" || t === "HOLIDAY" || t === "COMP_OFF";

export type Padrao = {
  nome: string;
  tipo: "WEEKLY" | "CYCLE";
  diasDaSemana: number[];
  ciclo: string | null;
  minutosPorDia: number | null;
};

/** Tamanho do ciclo do padrão: o semanal não tem defasagem (1). */
export const tamanhoDoCiclo = (p: Pick<Padrao, "tipo" | "ciclo">) => (p.tipo === "CYCLE" && p.ciclo ? p.ciclo.length : 1);

// ------------------------------------------------------------------ datas

const DIA_MS = 86_400_000;

/** "AAAA-MM" de 2000 a 2100, ou null. */
export function lerMes(raw: unknown): { ano: number; mes: number } | null {
  if (typeof raw !== "string" || !/^\d{4}-\d{2}$/.test(raw)) return null;
  const ano = Number(raw.slice(0, 4));
  const mes = Number(raw.slice(5, 7));
  if (ano < 2000 || ano > 2100 || mes < 1 || mes > 12) return null;
  return { ano, mes };
}

/** Os dias do mês, à meia-noite UTC. */
export function diasDoMes(mes: string): Date[] {
  const m = lerMes(mes);
  if (!m) throw new Error(`mês inválido: ${mes}`);
  const dias: Date[] = [];
  for (let d = 1; ; d++) {
    const dia = new Date(Date.UTC(m.ano, m.mes - 1, d));
    if (dia.getUTCMonth() !== m.mes - 1) break;
    dias.push(dia);
  }
  return dias;
}

/** "AAAA-MM-DD" válido, à meia-noite UTC, ou null. */
export function lerDia(raw: unknown): Date | null {
  if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const [a, m, d] = raw.split("-").map(Number);
  const dia = new Date(Date.UTC(a, m - 1, d));
  if (dia.getUTCFullYear() !== a || dia.getUTCMonth() !== m - 1 || dia.getUTCDate() !== d) return null;
  return dia;
}

export const diaTexto = (d: Date) => d.toISOString().slice(0, 10);
const chave = (profileId: string, dia: Date) => `${profileId}|${diaTexto(dia)}`;

/** Mod sempre de 0 a t − 1, também com número negativo. */
export const modPositivo = (n: number, t: number) => ((n % t) + t) % t;

/**
 * A posição do dia no ciclo: (dias desde 1970-01-01 + defasagem) mod tamanho.
 * Com a mesma defasagem, o ciclo de um mês continua no seguinte. [F2]
 */
export function posicaoNoCiclo(dia: Date, defasagem: number, tamanho: number): number {
  return modPositivo(Math.floor(dia.getTime() / DIA_MS) + defasagem, tamanho);
}

function feriado(dia: Date, calendario: HolidayCalendar): boolean {
  return isHoliday({ year: dia.getUTCFullYear(), month: dia.getUTCMonth() + 1, day: dia.getUTCDate() }, calendario);
}

/** Os feriados do mês, pelo calendário da filial. */
export function feriadosDoMes(mes: string, calendario: HolidayCalendar): Set<string> {
  return new Set(diasDoMes(mes).filter((d) => feriado(d, calendario)).map(diaTexto));
}

// ------------------------------------------------------------------ gerar

export type PessoaDaGrade = {
  profileId: string;
  defasagem: number;
  /** O dia do desligamento ([D4]); os dias depois dele ficam fora da escala. [E4] */
  desligadoEm: Date | null;
  /**
   * O dia em que a pessoa começa: a admissão ou, se for depois, o dia em que
   * entrou na escala. Os dias antes dele ficam fora. Vazio: sem data. [5x2-3] [5x2-4C]
   */
  admitidoEm?: Date | null;
  /** O primeiro dia em que a pessoa não está mais na escala ("Sai a partir de"). Vazio: até o fim do mês. */
  saiEm?: Date | null;
};

export type Afastamento = { profileId: string; inicio: Date; fim: Date };

export type CelulaGerada = { profileId: string; dia: Date; tipo: TipoDeDia };

export const antesDaAdmissao = (p: Pick<PessoaDaGrade, "admitidoEm">, dia: Date) => p.admitidoEm != null && dia.getTime() < p.admitidoEm.getTime();

/** O dia está fora da escala da pessoa: depois do desligamento, antes da admissão ou da entrada na escala, ou a partir da saída dela. [E4] [5x2-3] [5x2-4C] */
export const foraDaEscala = (p: Pick<PessoaDaGrade, "desligadoEm" | "admitidoEm" | "saiEm">, dia: Date) =>
  antesDaAdmissao(p, dia) || (p.desligadoEm !== null && dia.getTime() > p.desligadoEm.getTime()) || (p.saiEm != null && dia.getTime() >= p.saiEm.getTime());

/**
 * A grade gerada, sem as células manuais e sem os dias fora da escala.
 * Precedência: fora da escala > manual > afastamento > feriado > padrão.
 * O afastamento não leva o tipo: a célula não guarda se é férias ou licença. [E3]
 */
export function gerarGrade(e: {
  mes: string;
  padrao: Padrao;
  pessoas: PessoaDaGrade[];
  calendario: HolidayCalendar;
  afastamentos: Afastamento[];
  trabalhaFeriado: boolean;
  manuais?: ReadonlySet<string>;
}): CelulaGerada[] {
  const dias = diasDoMes(e.mes);
  const feriados = new Set(dias.filter((d) => feriado(d, e.calendario)).map(diaTexto));
  const tamanho = tamanhoDoCiclo(e.padrao);
  const celulas: CelulaGerada[] = [];
  for (const p of e.pessoas) {
    const meus = e.afastamentos.filter((a) => a.profileId === p.profileId);
    for (const dia of dias) {
      if (foraDaEscala(p, dia)) continue;
      if (e.manuais?.has(chave(p.profileId, dia))) continue;
      const t = dia.getTime();
      let tipo: TipoDeDia;
      if (meus.some((a) => a.inicio.getTime() <= t && t <= a.fim.getTime())) {
        tipo = "LEAVE";
      } else {
        const doPadrao =
          e.padrao.tipo === "WEEKLY"
            ? e.padrao.diasDaSemana.includes(dia.getUTCDay())
            : e.padrao.ciclo![posicaoNoCiclo(dia, p.defasagem, tamanho)] === "T";
        if (!doPadrao) tipo = "OFF";
        else if (feriados.has(diaTexto(dia))) tipo = e.trabalhaFeriado ? "HOLIDAY_WORKED" : "HOLIDAY";
        else tipo = "WORK";
      }
      celulas.push({ profileId: p.profileId, dia, tipo });
    }
  }
  return celulas;
}

export const chaveDaCelula = chave;

// ------------------------------------------------------------- avaliar

export type CelulaDaGrade = {
  profileId: string;
  dia: Date;
  tipo: TipoDeDia;
  inicio: string | null;
  fim: string | null;
  /** O almoço do turno, em minutos; sai das horas do dia. [5x2-2] */
  intervalo?: number | null;
  /** "HH:MM" em que o almoço começa. [5x2-3] */
  almoco?: string | null;
};

export type Regras = {
  maxDiasSeguidos: number | null;
  maxDomingosSeguidos: number | null;
  maxMinutosNaSemana: number | null;
};

export type Alerta = { tipo: string; pessoa: string | null; dia: string | null; mensagem: string };

const minutosDoHorario = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));

/**
 * Os minutos de um dia de trabalho. Com início e fim, a duração da célula,
 * atravessando a meia-noite quando o fim vem antes do início, menos o almoço
 * guardado na célula; sem horário, o padrão; sem os dois, null ("sem
 * horas"). [E5] [5x2-2]
 */
export function minutosDoDia(c: Pick<CelulaDaGrade, "inicio" | "fim" | "intervalo">, minutosDoPadrao: number | null): number | null {
  if (c.inicio && c.fim) {
    const d = minutosDoHorario(c.fim) - minutosDoHorario(c.inicio);
    return (d > 0 ? d : d + 1440) - (c.intervalo ?? 0);
  }
  return minutosDoPadrao;
}

const ddmm = (d: Date) => `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}`;

/**
 * Resumo e alertas, contados só dentro do mês. Os dias fora da escala de quem
 * foi desligado não contam em nada, mesmo que tenha sobrado célula. Os alertas
 * são avisos, nunca bloqueios, e cada um só existe com o limite preenchido.
 */
export function avaliarGrade(e: {
  mes: string;
  pessoas: (PessoaDaGrade & { outrasEscalas?: string[] })[];
  celulas: CelulaDaGrade[];
  minutosDoPadrao: number | null;
  regras: Regras;
  coberturaMinima: number | null;
  /** As células das outras escalas da mesma pessoa, até 14 dias antes e depois do mês. [5x2-2] */
  vizinhas?: CelulaDaGrade[];
}) {
  const dias = diasDoMes(e.mes);
  const porChave = new Map(e.celulas.map((c) => [chave(c.profileId, c.dia), c]));
  const alertas: Alerta[] = [];
  const celulaDe = (p: PessoaDaGrade, dia: Date) => (foraDaEscala(p, dia) ? undefined : porChave.get(chave(p.profileId, dia)));

  const porPessoa = e.pessoas.map((p) => {
    let folgas = 0;
    let domingosTrabalhados = 0;
    let minutos = 0;
    let diasSemHoras = 0;
    for (const dia of dias) {
      const c = celulaDe(p, dia);
      if (!c) continue;
      if (folga(c.tipo)) folgas++;
      if (trabalha(c.tipo)) {
        if (dia.getUTCDay() === 0) domingosTrabalhados++;
        const m = minutosDoDia(c, e.minutosDoPadrao);
        if (m === null) diasSemHoras++;
        else minutos += m;
      }
    }
    return { pessoa: p.profileId, folgas, domingos_trabalhados: domingosTrabalhados, minutos, dias_sem_horas: diasSemHoras };
  });

  const porDia = dias.map((dia) => ({
    dia: diaTexto(dia),
    trabalhando: e.pessoas.filter((p) => trabalha(celulaDe(p, dia)?.tipo)).length,
  }));

  for (const p of e.pessoas) {
    // Dias seguidos de trabalho: dia sem célula, folga e afastamento interrompem. Com as
    // escalas vizinhas, a sequência atravessa o mês. [5x2-2]
    if (e.regras.maxDiasSeguidos !== null) {
      alertas.push(...diasSeguidos({ mes: e.mes, pessoa: p, celulas: e.celulas, vizinhas: e.vizinhas ?? [], max: e.regras.maxDiasSeguidos }));
    }
    // Domingos trabalhados seguidos.
    if (e.regras.maxDomingosSeguidos !== null) {
      let seguidos = 0;
      let avisado = false;
      for (const dia of dias.filter((d) => d.getUTCDay() === 0)) {
        if (trabalha(celulaDe(p, dia)?.tipo)) {
          seguidos++;
          if (seguidos > e.regras.maxDomingosSeguidos && !avisado) {
            avisado = true;
            alertas.push({
              tipo: "DOMINGOS_SEGUIDOS",
              pessoa: p.profileId,
              dia: diaTexto(dia),
              mensagem: `Mais de ${e.regras.maxDomingosSeguidos} domingos trabalhados seguidos, até ${ddmm(dia)}.`,
            });
          }
        } else {
          seguidos = 0;
          avisado = false;
        }
      }
    }
    // Minutos por semana (domingo a sábado, só os dias do mês). [E5]
    if (e.regras.maxMinutosNaSemana !== null) {
      const semanas = new Map<string, Date[]>();
      for (const dia of dias) {
        const domingo = new Date(dia.getTime() - dia.getUTCDay() * DIA_MS);
        const k = diaTexto(domingo);
        semanas.set(k, [...(semanas.get(k) ?? []), dia]);
      }
      for (const diasDaSemana of semanas.values()) {
        let minutos = 0;
        let semHoras = 0;
        for (const dia of diasDaSemana) {
          const c = celulaDe(p, dia);
          if (!c || !trabalha(c.tipo)) continue;
          const m = minutosDoDia(c, e.minutosDoPadrao);
          if (m === null) semHoras++;
          else minutos += m;
        }
        const primeiro = diasDaSemana[0];
        if (semHoras > 0) {
          alertas.push({
            tipo: "SEM_HORAS",
            pessoa: p.profileId,
            dia: diaTexto(primeiro),
            mensagem: `Semana de ${ddmm(primeiro)}: sem horas em ${semHoras} dia(s); a jornada da semana não foi calculada.`,
          });
        } else if (minutos > e.regras.maxMinutosNaSemana) {
          alertas.push({
            tipo: "MINUTOS_NA_SEMANA",
            pessoa: p.profileId,
            dia: diaTexto(primeiro),
            mensagem: `Semana de ${ddmm(primeiro)}: ${minutos} minutos, acima de ${e.regras.maxMinutosNaSemana}.`,
          });
        }
      }
    }
    for (const outra of p.outrasEscalas ?? []) {
      alertas.push({ tipo: "OUTRA_ESCALA", pessoa: p.profileId, dia: null, mensagem: `Também está na escala ${outra}, do mesmo mês.` });
    }
  }

  if (e.coberturaMinima !== null) {
    for (const d of porDia) {
      if (d.trabalhando < e.coberturaMinima) {
        alertas.push({
          tipo: "COBERTURA",
          pessoa: null,
          dia: d.dia,
          mensagem: `${ddmm(lerDia(d.dia)!)}: ${d.trabalhando} pessoa(s) trabalhando, abaixo da cobertura mínima de ${e.coberturaMinima}.`,
        });
      }
    }
  }

  return { resumo: { pessoas: e.pessoas.length, dias: dias.length, por_pessoa: porPessoa, por_dia: porDia }, alertas };
}

/**
 * Dias seguidos de trabalho de uma pessoa. Fora do mês, só contam os dias com
 * célula de escala vizinha; o alerta sai só para a sequência que tem dia no
 * mês, uma vez por sequência. [5x2-2]
 */
export function diasSeguidos(e: { mes: string; pessoa: PessoaDaGrade; celulas: CelulaDaGrade[]; vizinhas: CelulaDaGrade[]; max: number }): Alerta[] {
  const dias = diasDoMes(e.mes);
  const primeiro = dias[0].getTime();
  const ultimo = dias[dias.length - 1].getTime();
  const p = e.pessoa;
  const tipoDe = new Map<number, TipoDeDia>();
  for (const c of e.vizinhas) {
    const t = c.dia.getTime();
    if (c.profileId === p.profileId && (t < primeiro || t > ultimo)) tipoDe.set(t, c.tipo);
  }
  for (const c of e.celulas) if (c.profileId === p.profileId && !foraDaEscala(p, c.dia)) tipoDe.set(c.dia.getTime(), c.tipo);
  const comVizinhas = e.vizinhas.some((c) => c.profileId === p.profileId);
  const alertas: Alerta[] = [];
  let seguidos = 0;
  let inicio = 0;
  let avisado = false;
  for (let t = primeiro - 14 * DIA_MS; t <= ultimo + 14 * DIA_MS; t += DIA_MS) {
    if (!trabalha(tipoDe.get(t))) {
      seguidos = 0;
      continue;
    }
    if (seguidos === 0) {
      inicio = t;
      avisado = false;
    }
    seguidos++;
    if (seguidos > e.max && !avisado && t >= primeiro && inicio <= ultimo) {
      avisado = true;
      const d = new Date(inicio);
      alertas.push({
        tipo: "DIAS_SEGUIDOS",
        pessoa: p.profileId,
        dia: diaTexto(d),
        mensagem: `Mais de ${e.max} dias seguidos de trabalho a partir de ${ddmm(d)} (${comVizinhas ? "contando as escalas dos meses vizinhos" : "contados só dentro do mês"}).`,
      });
    }
  }
  return alertas;
}

// ---------------------------------------------------------------- validar

const objeto = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function semCamposEstranhos(raw: Record<string, unknown>, chaves: readonly string[], onde = "") {
  const estranha = Object.keys(raw).find((k) => !chaves.includes(k));
  if (estranha !== undefined) throw new Recusa(`Campo desconhecido${onde}: ${estranha}.`);
}

const inteiroEntre = (v: unknown, min: number, max: number) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

function texto(raw: unknown, max: number, campo: string, obrigatorio: boolean): string | null {
  if (raw === undefined || raw === null) {
    if (obrigatorio) throw new Recusa(`Informe ${campo}.`);
    return null;
  }
  if (typeof raw !== "string") throw new Recusa(`${campo} tem de ser texto.`);
  if (temControleEmTextoLongo(raw) || (obrigatorio && /[\n\r\t]/.test(raw))) throw new Recusa(`${campo} não pode ter caractere de controle.`);
  const t = raw.trim();
  if (t.length > max) throw new Recusa(`${campo}: até ${max} caracteres.`);
  if (obrigatorio && !t) throw new Recusa(`Informe ${campo}.`);
  return t || null;
}

const CHAVES_DO_PADRAO = ["nome", "tipo", "dias_da_semana", "ciclo", "minutos_por_dia", "observacao", "ativo"] as const;

export type PadraoValidado = Padrao & { observacao: string | null; ativo: boolean };

/** O padrão inteiro. Na edição, quem chama junta o atual com o que mudou e valida o todo. [E6] */
export function validarPadrao(raw: unknown): PadraoValidado {
  if (!objeto(raw)) throw new Recusa("Corpo inválido.");
  semCamposEstranhos(raw, CHAVES_DO_PADRAO);
  const nome = texto(raw.nome, MAX_NOME_DO_PADRAO, "o nome do padrão", true)!;
  if (raw.tipo !== "WEEKLY" && raw.tipo !== "CYCLE") throw new Recusa("Tipo do padrão: WEEKLY ou CYCLE.");
  let diasDaSemana: number[] = [];
  let ciclo: string | null = null;
  if (raw.tipo === "WEEKLY") {
    const d = raw.dias_da_semana;
    if (!Array.isArray(d) || d.length < 1 || d.length > 7 || !d.every((x) => inteiroEntre(x, 0, 6)) || new Set(d).size !== d.length) {
      throw new Recusa("Dias da semana: de 1 a 7 dias, inteiros de 0 (domingo) a 6, sem repetir.");
    }
    if (raw.ciclo !== undefined && raw.ciclo !== null) throw new Recusa("O padrão semanal não tem ciclo.");
    diasDaSemana = [...(d as number[])].sort((a, b) => a - b);
  } else {
    const c = raw.ciclo;
    if (typeof c !== "string" || c.length < MIN_CICLO || c.length > MAX_CICLO || !/^[TF]+$/.test(c) || !c.includes("T") || !c.includes("F")) {
      throw new Recusa(`Ciclo: de ${MIN_CICLO} a ${MAX_CICLO} posições, só T (trabalha) e F (folga), com pelo menos uma de cada.`);
    }
    if (raw.dias_da_semana !== undefined && !(Array.isArray(raw.dias_da_semana) && raw.dias_da_semana.length === 0)) {
      throw new Recusa("O padrão em ciclo não tem dias da semana.");
    }
    ciclo = c;
  }
  const m = raw.minutos_por_dia;
  if (m !== undefined && m !== null && !inteiroEntre(m, 1, 1440)) throw new Recusa("Minutos por dia: inteiro de 1 a 1440, ou vazio.");
  if (raw.ativo !== undefined && typeof raw.ativo !== "boolean") throw new Recusa("Ativo tem de ser verdadeiro ou falso.");
  return {
    nome,
    tipo: raw.tipo,
    diasDaSemana,
    ciclo,
    minutosPorDia: (m ?? null) as number | null,
    observacao: texto(raw.observacao, MAX_OBSERVACAO_DO_PADRAO, "A observação", false),
    ativo: raw.ativo === undefined ? true : raw.ativo,
  };
}

const CHAVES_DAS_REGRAS = ["max_dias_seguidos", "max_domingos_seguidos", "max_minutos_na_semana"] as const;

/** As três chaves são obrigatórias; cada uma é inteira de 1 a 10.000 ou null (alerta desligado). */
export function validarRegras(raw: unknown): Regras {
  if (!objeto(raw)) throw new Recusa("Corpo inválido.");
  semCamposEstranhos(raw, CHAVES_DAS_REGRAS);
  for (const k of CHAVES_DAS_REGRAS) {
    if (!(k in raw)) throw new Recusa(`Informe ${k} (um número ou vazio).`);
    const v = raw[k];
    if (v !== null && !inteiroEntre(v, 1, MAX_LIMITE)) throw new Recusa(`${k}: inteiro de 1 a ${MAX_LIMITE}, ou vazio.`);
  }
  return {
    maxDiasSeguidos: raw.max_dias_seguidos as number | null,
    maxDomingosSeguidos: raw.max_domingos_seguidos as number | null,
    maxMinutosNaSemana: raw.max_minutos_na_semana as number | null,
  };
}

const CHAVES_DA_ESCALA = ["filial", "setor", "mes", "padrao", "geracao", "pessoas", "trabalha_feriado", "cobertura_minima"] as const;

export type PedidoDeEscala = {
  filial: string;
  setor: string | null;
  mes: string;
  /** null quando a geração é a 5x2 pelas regras de folga. [5x2-2] */
  padrao: string | null;
  geracao: "5X2" | null;
  pessoas: { id: string; defasagem: number | null }[];
  trabalhaFeriado: boolean;
  coberturaMinima: number | null;
};

const id = (v: unknown) => typeof v === "string" && v.length > 0 && v.length <= 64;

/** De 1 a 200 pessoas, ids únicos, defasagem inteira ou vazia. [E6] */
function validarPessoas(p: unknown): { id: string; defasagem: number | null }[] {
  if (!Array.isArray(p) || p.length < 1 || p.length > MAX_PESSOAS) throw new Recusa(`Escolha de 1 a ${MAX_PESSOAS} pessoas.`);
  const pessoas = p.map((x, i) => {
    if (!objeto(x)) throw new Recusa(`Pessoa ${i + 1} inválida.`);
    semCamposEstranhos(x, ["id", "defasagem"], ` na pessoa ${i + 1}`);
    if (!id(x.id)) throw new Recusa(`Pessoa ${i + 1} inválida.`);
    if (x.defasagem !== undefined && x.defasagem !== null && !Number.isInteger(x.defasagem)) {
      throw new Recusa(`Defasagem da pessoa ${i + 1}: número inteiro.`);
    }
    return { id: x.id as string, defasagem: (x.defasagem ?? null) as number | null };
  });
  if (new Set(pessoas.map((x) => x.id)).size !== pessoas.length) throw new Recusa("A mesma pessoa aparece mais de uma vez.");
  return pessoas;
}

function validarCobertura(cob: unknown): number | null {
  if (cob !== undefined && cob !== null && !inteiroEntre(cob, 1, MAX_PESSOAS)) {
    throw new Recusa(`Cobertura mínima: inteiro de 1 a ${MAX_PESSOAS}, ou vazio.`);
  }
  return (cob ?? null) as number | null;
}

/** O corpo da criação. A defasagem é conferida contra o padrão depois que ele é lido. [E6] */
export function validarPedidoDeEscala(raw: unknown): PedidoDeEscala {
  if (!objeto(raw)) throw new Recusa("Corpo inválido.");
  semCamposEstranhos(raw, CHAVES_DA_ESCALA);
  if (!id(raw.filial)) throw new Recusa("Escolha a filial.");
  if (raw.setor !== undefined && raw.setor !== null && !id(raw.setor)) throw new Recusa("Setor inválido.");
  if (!lerMes(raw.mes)) throw new Recusa("Mês inválido: use AAAA-MM.");
  const geracao = raw.geracao === undefined || raw.geracao === null ? null : raw.geracao;
  if (geracao !== null && geracao !== "5X2") throw new Recusa("Geração inválida: use 5X2, ou nada.");
  if (geracao === "5X2") {
    if (raw.padrao !== undefined && raw.padrao !== null) throw new Recusa("A 5x2 pelas regras de folga não usa padrão.");
  } else if (!id(raw.padrao)) throw new Recusa("Escolha o padrão.");
  if (typeof raw.trabalha_feriado !== "boolean") throw new Recusa("Diga se a filial trabalha em feriado.");
  const cob = validarCobertura(raw.cobertura_minima);
  const pessoas = validarPessoas(raw.pessoas);
  return {
    filial: raw.filial as string,
    setor: (raw.setor ?? null) as string | null,
    mes: raw.mes as string,
    padrao: geracao === "5X2" ? null : (raw.padrao as string),
    geracao,
    pessoas,
    trabalhaFeriado: raw.trabalha_feriado,
    coberturaMinima: cob,
  };
}

/** Duplicar para outro mês: o mês, as pessoas e a cobertura. O resto vem da origem. [F2-2] */
export function validarDuplicacao(raw: unknown): {
  mes: string;
  pessoas: { id: string; defasagem: number | null }[];
  /** Ausente: a da origem. */
  coberturaMinima: number | null | undefined;
} {
  if (!objeto(raw)) throw new Recusa("Corpo inválido.");
  semCamposEstranhos(raw, ["mes", "pessoas", "cobertura_minima"]);
  if (!lerMes(raw.mes)) throw new Recusa("Mês inválido: use AAAA-MM.");
  const pessoas = validarPessoas(raw.pessoas);
  return {
    mes: raw.mes as string,
    pessoas,
    coberturaMinima: raw.cobertura_minima === undefined ? undefined : validarCobertura(raw.cobertura_minima),
  };
}

export const MIN_JUSTIFICATIVA = 10;
export const MAX_JUSTIFICATIVA = 500;

/**
 * Publicar: se vai para o mural e, quando há o que liberar, o motivo e a
 * assinatura da lista que a pessoa viu. [F2-2] [5x2-4A]
 */
export function validarPublicacao(raw: unknown): { mural: boolean; justificativa: string | null; assinatura: string | null } {
  if (!objeto(raw)) throw new Recusa("Corpo inválido.");
  const { mural, ...resto } = raw;
  if (typeof mural !== "boolean") throw new Recusa("Diga se a escala vai para o mural.");
  return { mural, ...validarAprovacao(resto) };
}

/** Aprovar: o motivo e a assinatura da lista, quando há o que liberar. [5x2-4B] */
export function validarAprovacao(raw: unknown): { justificativa: string | null; assinatura: string | null } {
  if (!objeto(raw)) throw new Recusa("Corpo inválido.");
  semCamposEstranhos(raw, ["justificativa", "assinatura"]);
  const justificativa = texto(raw.justificativa, MAX_JUSTIFICATIVA, "A justificativa", false);
  if (justificativa !== null && justificativa.length < MIN_JUSTIFICATIVA) throw new Recusa(`A justificativa precisa de pelo menos ${MIN_JUSTIFICATIVA} caracteres.`);
  const assinatura = raw.assinatura ?? null;
  if (assinatura !== null && (typeof assinatura !== "string" || !/^[0-9a-f]{64}$/.test(assinatura))) throw new Recusa("Assinatura da lista inválida.");
  if (justificativa !== null && assinatura === null) throw new Recusa("A justificativa vale para uma lista: envie a assinatura dela.");
  return { justificativa, assinatura };
}

/** Devolver: o motivo é obrigatório, do mesmo tamanho da justificativa. [5x2-4B] */
export function validarDevolucao(raw: unknown): { motivo: string } {
  if (!objeto(raw)) throw new Recusa("Corpo inválido.");
  semCamposEstranhos(raw, ["motivo"]);
  const motivo = texto(raw.motivo, MAX_JUSTIFICATIVA, "O motivo", false);
  if (motivo === null || motivo.length < MIN_JUSTIFICATIVA) throw new Recusa(`Escreva o motivo da devolução, com pelo menos ${MIN_JUSTIFICATIVA} caracteres.`);
  return { motivo };
}

/** Defasagem de cada pessoa: a informada, de 0 a tamanho − 1, ou i mod tamanho. */
export function defasagens(pessoas: { defasagem: number | null }[], tamanho: number): number[] {
  return pessoas.map((p, i) => {
    if (p.defasagem === null) return i % tamanho;
    if (!inteiroEntre(p.defasagem, 0, tamanho - 1)) {
      throw new Recusa(`Defasagem da pessoa ${i + 1}: de 0 a ${tamanho - 1} neste padrão.`);
    }
    return p.defasagem;
  });
}

const HORARIO = /^([01]\d|2[0-3]):[0-5]\d$/;

export type CelulaPedida = {
  pessoa: string;
  dia: Date;
  tipo: TipoDeDia;
  inicio: string | null;
  fim: string | null;
  observacao: string | null;
  /** O início do almoço. Ausente: fica o da célula, se ainda couber. [5x2-3] */
  almoco?: string | null;
};

/**
 * O lote de células: de 1 a 500, sem repetir pessoa e dia. Membro da escala,
 * mês e desligamento são conferidos depois da trava. [E1]
 */
export function validarCelulas(raw: unknown): CelulaPedida[] {
  if (!objeto(raw)) throw new Recusa("Corpo inválido.");
  semCamposEstranhos(raw, ["celulas"]);
  const lista = raw.celulas;
  if (!Array.isArray(lista) || lista.length < 1 || lista.length > MAX_CELULAS) throw new Recusa(`Envie de 1 a ${MAX_CELULAS} células.`);
  const vistas = new Set<string>();
  return lista.map((x, i) => {
    const onde = ` na célula ${i + 1}`;
    if (!objeto(x)) throw new Recusa(`Célula ${i + 1} inválida.`);
    semCamposEstranhos(x, ["pessoa", "dia", "tipo", "inicio", "fim", "almoco", "observacao"], onde);
    if (!id(x.pessoa)) throw new Recusa(`Pessoa inválida${onde}.`);
    const dia = lerDia(x.dia);
    if (!dia) throw new Recusa(`Dia inválido${onde}: use AAAA-MM-DD.`);
    if (!TIPOS_DE_DIA.includes(x.tipo as TipoDeDia)) throw new Recusa(`Tipo inválido${onde}.`);
    const inicio = x.inicio ?? null;
    const fim = x.fim ?? null;
    if ((inicio === null) !== (fim === null)) throw new Recusa(`Informe início e fim${onde}, ou nenhum dos dois.`);
    if (inicio !== null && (typeof inicio !== "string" || typeof fim !== "string" || !HORARIO.test(inicio) || !HORARIO.test(fim) || inicio === fim)) {
      throw new Recusa(`Horário inválido${onde}: HH:MM, com o fim diferente do início.`);
    }
    const almoco = x.almoco;
    if (almoco !== undefined && almoco !== null) {
      if (typeof almoco !== "string" || !HORARIO.test(almoco)) throw new Recusa(`Almoço inválido${onde}: use HH:MM, ou vazio.`);
      if (inicio === null || !trabalha(x.tipo as TipoDeDia)) throw new Recusa(`O almoço${onde} depende de um dia de trabalho com início e fim.`);
    }
    const k = chave(x.pessoa as string, dia);
    if (vistas.has(k)) throw new Recusa(`A mesma pessoa e o mesmo dia aparecem duas vezes no lote${onde}.`);
    vistas.add(k);
    return {
      pessoa: x.pessoa as string,
      dia,
      tipo: x.tipo as TipoDeDia,
      inicio: inicio as string | null,
      fim: fim as string | null,
      observacao: texto(x.observacao, MAX_OBSERVACAO, `A observação${onde}`, false),
      ...(almoco === undefined ? {} : { almoco: almoco as string | null }),
    };
  });
}

/** Os padrões iniciais: formatos de ciclo, sem horas. As horas ficam com o RH. */
export const PADROES_INICIAIS: Padrao[] = [
  { nome: "5x2 (segunda a sexta)", tipo: "WEEKLY", diasDaSemana: [1, 2, 3, 4, 5], ciclo: null, minutosPorDia: null },
  { nome: "6x1", tipo: "CYCLE", diasDaSemana: [], ciclo: "TTTTTTF", minutosPorDia: null },
  { nome: "12x36", tipo: "CYCLE", diasDaSemana: [], ciclo: "TF", minutosPorDia: null },
  { nome: "4x2", tipo: "CYCLE", diasDaSemana: [], ciclo: "TTTTFF", minutosPorDia: null },
];

/**
 * Quais padrões iniciais criar. Sem `nomes`, os quatro, como sempre foi; com
 * `nomes`, só os escolhidos, na ordem da lista acima. [U1]
 */
export function iniciaisEscolhidos(corpo: unknown): Padrao[] {
  if (corpo === undefined || corpo === null) return PADROES_INICIAIS;
  if (typeof corpo !== "object" || Array.isArray(corpo)) throw new Recusa("Corpo inválido.");
  const nomes = (corpo as Record<string, unknown>).nomes;
  if (nomes === undefined) return PADROES_INICIAIS;
  if (!Array.isArray(nomes) || nomes.length === 0) throw new Recusa("Escolha ao menos um padrão.");
  const vistos = new Set<string>();
  for (const n of nomes) {
    if (typeof n !== "string" || !PADROES_INICIAIS.some((p) => p.nome === n)) throw new Recusa("Padrão inicial desconhecido.");
    if (vistos.has(n)) throw new Recusa("Padrão repetido na lista.");
    vistos.add(n);
  }
  return PADROES_INICIAIS.filter((p) => vistos.has(p.nome));
}

// ------------------------------------------------------------ aviso [F2-2]

const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

/** "2027-03" → "março de 2027". */
export function mesPorExtenso(mes: string): string {
  const m = lerMes(mes);
  if (!m) throw new Error(`mês inválido: ${mes}`);
  return `${MESES[m.mes - 1]} de ${m.ano}`;
}

/* O escape mora em helper/markdown.ts, que o contrato também usa. [B1] */
export { escaparMarkdown, linhaUnica };

export const tituloDoAviso = (mes: string, filial: string, setor: string | null) =>
  linhaUnica(`Escala de ${mesPorExtenso(mes)} — ${filial}${setor ? `, ${setor}` : ""}`);

/** [3, 10, 15, 16, 17] → "03, 10 e 15 a 17". Três ou mais dias seguidos viram faixa. */
export function diasPorExtenso(dias: number[]): string {
  const d = [...dias].sort((a, b) => a - b);
  const partes: string[] = [];
  const dd = (n: number) => String(n).padStart(2, "0");
  for (let i = 0; i < d.length; ) {
    let j = i;
    while (j + 1 < d.length && d[j + 1] === d[j] + 1) j++;
    if (j - i >= 2) {
      partes.push(`${dd(d[i])} a ${dd(d[j])}`);
    } else {
      for (let k = i; k <= j; k++) partes.push(dd(d[k]));
    }
    i = j + 1;
  }
  return partes.length <= 1 ? (partes[0] ?? "") : `${partes.slice(0, -1).join(", ")} e ${partes[partes.length - 1]}`;
}

/** Os rótulos do aviso. O afastamento é só "ausente", sem o tipo. [E3] */
const ROTULO_NO_AVISO: [TipoDeDia, string][] = [
  ["OFF", "folga"],
  ["HOLIDAY", "feriado"],
  ["HOLIDAY_WORKED", "feriado trabalhado"],
  ["COMP_OFF", "folga compensatória"],
  ["LEAVE", "ausente"],
];

/**
 * O corpo do aviso da escala publicada, em Markdown sem tabela (o mural não
 * tem GFM): uma linha por pessoa. Nunca leva o tipo do afastamento nem
 * observação livre, de nenhuma célula. Quem está desligado não entra. [E3] [P3]
 */
export function corpoDoAviso(e: {
  mes: string;
  filial: string;
  setor: string | null;
  padrao: string;
  pessoas: { profileId: string; nome: string; desligadoEm: Date | null; admitidoEm?: Date | null; saiEm?: Date | null }[];
  celulas: Pick<CelulaDaGrade, "profileId" | "dia" | "tipo" | "inicio" | "fim">[];
  /** O turno de cada pessoa (5x2): dito uma vez, e o horário dele não vira "horário especial". [5x2-2] */
  turnos?: Record<string, { entrada: string; saida: string } | null>;
}): string {
  const linhas: string[] = [];
  const onde = `${escaparMarkdown(e.filial)}${e.setor ? `, setor ${escaparMarkdown(e.setor)}` : ""}`;
  linhas.push(`**Escala de ${mesPorExtenso(e.mes)}** — ${onde}. Padrão ${escaparMarkdown(e.padrao)}.`, "");
  for (const p of e.pessoas) {
    if (p.desligadoEm !== null) continue;
    // Quem entra no meio do mês aparece com o dia em que começa; quem entra depois do mês não aparece. [5x2-3]
    const admissao = p.admitidoEm ?? null;
    const dias = diasDoMes(e.mes);
    if (admissao !== null && admissao.getTime() > dias[dias.length - 1].getTime()) continue;
    /* Quem sai da escala antes de ter um dia nela não aparece; quem sai no meio, aparece "até o dia" do último. */
    const saida = p.saiEm ?? null;
    if (saida !== null && saida.getTime() <= Math.max(dias[0].getTime(), admissao?.getTime() ?? 0)) continue;
    const minhas = e.celulas.filter((c) => c.profileId === p.profileId && !foraDaEscala(p, c.dia));
    const partes: string[] = [];
    for (const [tipo, rotulo] of ROTULO_NO_AVISO) {
      const dias = minhas.filter((c) => c.tipo === tipo).map((c) => c.dia.getUTCDate());
      if (dias.length > 0) partes.push(`${rotulo} ${diasPorExtenso(dias)}`);
    }
    if (saida !== null) partes.unshift(`até o dia ${String(new Date(saida.getTime() - 86_400_000).getUTCDate()).padStart(2, "0")}`);
    if (admissao !== null && admissao.getTime() > dias[0].getTime()) partes.unshift(`começa no dia ${String(admissao.getUTCDate()).padStart(2, "0")}`);
    const turno = e.turnos?.[p.profileId] ?? null;
    if (turno) partes.unshift(`turno ${turno.entrada}–${turno.saida}`);
    const especiais = minhas
      .filter((c) => c.inicio && c.fim && !(turno && c.inicio === turno.entrada && c.fim === turno.saida))
      .sort((a, b) => a.dia.getTime() - b.dia.getTime())
      .map((c) => `${String(c.dia.getUTCDate()).padStart(2, "0")} (${c.inicio}–${c.fim})`);
    if (especiais.length > 0) partes.push(`horário especial ${especiais.join(", ")}`);
    linhas.push(`- **${escaparMarkdown(p.nome)}**: ${partes.length > 0 ? partes.join("; ") : "trabalho todos os dias do mês"}.`);
  }
  linhas.push("", "Nos demais dias, trabalho. Dúvidas, fale com o RH.", "", "_Modelo de apoio. Revise com seu contador/advogado antes de usar._");
  return linhas.join("\n");
}
