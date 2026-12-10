import { Recusa, temControleEmTextoLongo } from "./checklist-de-desligamento";

/**
 * Escala 5x2, cadastro (fatia 5x2-1): turnos da loja, folga por função, ficha
 * de escala e parâmetros da jornada. Funções puras: não leem banco nem
 * relógio. Nenhum número legal aqui: carga, descanso e almoço vêm do RH. Os
 * horários dos turnos de referência são os que o cliente mandou no PRD, para
 * o RH revisar. [5x2-1]
 */

export const MAX_NOME_DO_TURNO = 60;
export const MAX_RESTRICOES = 500;
export const MAX_MINUTOS = 10000;
export const FICHAS_POR_PAGINA = 50;
export const MAX_FUNCOES = 500;

export const MODOS_DE_DOMINGO = ["FIXED_OFF", "ALTERNATE", "WORKS"] as const;
export type ModoDeDomingo = (typeof MODOS_DE_DOMINGO)[number];
export const GRUPOS_DE_DOMINGO = ["A", "B"] as const;
export type GrupoDeDomingo = (typeof GRUPOS_DE_DOMINGO)[number];

/** Segunda (1) a sábado (6): o domingo tem regra própria. */
const SEGUNDA = 1;
const SABADO = 6;

export const TURNOS_DE_REFERENCIA = [
  { nome: "T1 abertura", entrada: "08:00", saida: "17:24", almocoMinutos: 60 },
  { nome: "T2 intermediário", entrada: "10:00", saida: "19:24", almocoMinutos: 60 },
  { nome: "T3 pico", entrada: "12:00", saida: "21:24", almocoMinutos: 60 },
  { nome: "T4 fechamento", entrada: "13:00", saida: "22:24", almocoMinutos: 60 },
] as const;

const objeto = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function semCamposEstranhos(raw: Record<string, unknown>, chaves: readonly string[]) {
  const estranha = Object.keys(raw).find((k) => !chaves.includes(k));
  if (estranha !== undefined) throw new Recusa(`Campo desconhecido: ${estranha}.`);
}

function exigirTodos(raw: Record<string, unknown>, chaves: readonly string[]) {
  const falta = chaves.find((k) => !(k in raw));
  if (falta !== undefined) throw new Recusa(`Informe ${falta} (um valor ou vazio).`);
}

const inteiroEntre = (v: unknown, min: number, max: number) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

/** "HH:MM" de 00:00 a 23:59, em minutos; senão null. */
export function minutosDoHorario(v: unknown): number | null {
  if (typeof v !== "string") return null;
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(v);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** Da entrada à saída; a saída antes da entrada vira a meia-noite. Zero = mesma hora. */
export function presencaDoTurno(entrada: string, saida: string): number {
  return (minutosDoHorario(saida)! - minutosDoHorario(entrada)! + 1440) % 1440;
}

/** Presença e trabalho (presença menos almoço), em minutos. */
export function horasDoTurno(t: { entrada: string; saida: string; almocoMinutos: number }) {
  const presenca = presencaDoTurno(t.entrada, t.saida);
  return { presenca, trabalho: presenca - t.almocoMinutos };
}

function nome(v: unknown): string {
  if (typeof v !== "string") throw new Recusa("Informe o nome do turno.");
  if (/[\u0000-\u001f\u007f]/.test(v)) throw new Recusa("O nome do turno não pode ter caractere de controle.");
  const t = v.trim().replace(/\s+/g, " ");
  if (!t) throw new Recusa("Informe o nome do turno.");
  if (t.length > MAX_NOME_DO_TURNO) throw new Recusa(`Nome do turno: até ${MAX_NOME_DO_TURNO} caracteres.`);
  return t;
}

export const CHAVES_DO_TURNO = ["nome", "entrada", "saida", "almoco_minutos", "ativo"] as const;

export type TurnoValidado = { nome: string; entrada: string; saida: string; almocoMinutos: number; ativo: boolean };

/** O turno inteiro. Na edição, quem chama junta o atual com o que mudou. */
export function validarTurno(raw: unknown): TurnoValidado {
  if (!objeto(raw)) throw new Recusa("Corpo inválido.");
  semCamposEstranhos(raw, CHAVES_DO_TURNO);
  const n = nome(raw.nome);
  if (minutosDoHorario(raw.entrada) === null) throw new Recusa("Entrada: use HH:MM, de 00:00 a 23:59.");
  if (minutosDoHorario(raw.saida) === null) throw new Recusa("Saída: use HH:MM, de 00:00 a 23:59.");
  const entrada = raw.entrada as string;
  const saida = raw.saida as string;
  const presenca = presencaDoTurno(entrada, saida);
  if (presenca === 0) throw new Recusa("A saída não pode ser igual à entrada.");
  if (!Number.isInteger(raw.almoco_minutos) || (raw.almoco_minutos as number) < 0) {
    throw new Recusa("Almoço: minutos, número inteiro (zero sem almoço).");
  }
  const almocoMinutos = raw.almoco_minutos as number;
  if (almocoMinutos >= presenca) throw new Recusa("O almoço tem de ser menor que a jornada.");
  if (raw.ativo !== undefined && typeof raw.ativo !== "boolean") throw new Recusa("Ativo: sim ou não.");
  return { nome: n, entrada, saida, almocoMinutos, ativo: raw.ativo ?? true };
}

function diaDaFolga(v: unknown, campo: string): number | null {
  if (v === null) return null;
  if (!inteiroEntre(v, SEGUNDA, SABADO)) throw new Recusa(`${campo}: de segunda (1) a sábado (6), ou vazio.`);
  return v as number;
}

export const CHAVES_DA_REGRA_DE_FOLGA = ["folga_fixa", "domingo", "dias_complementares"] as const;

export type RegraDeFolga = { folgaFixa: number | null; domingo: ModoDeDomingo; diasComplementares: number[] };

/** A folga da função. Segunda nunca é a folga fixa de quem alterna domingo. [5x2-1] */
export function validarRegraDeFolga(raw: unknown): RegraDeFolga {
  if (!objeto(raw)) throw new Recusa("Corpo inválido.");
  semCamposEstranhos(raw, CHAVES_DA_REGRA_DE_FOLGA);
  exigirTodos(raw, CHAVES_DA_REGRA_DE_FOLGA);
  const folgaFixa = diaDaFolga(raw.folga_fixa, "Folga fixa");
  if (!MODOS_DE_DOMINGO.includes(raw.domingo as ModoDeDomingo)) throw new Recusa("Domingo: folga fixa, alternado ou trabalha.");
  const domingo = raw.domingo as ModoDeDomingo;
  const lista = raw.dias_complementares;
  if (!Array.isArray(lista) || lista.some((d) => !inteiroEntre(d, SEGUNDA, SABADO))) {
    throw new Recusa("Folga complementar: dias de segunda (1) a sábado (6).");
  }
  const dias = [...new Set(lista as number[])].sort((a, b) => a - b);
  if (dias.length !== lista.length) throw new Recusa("Folga complementar: dia repetido.");
  if (domingo === "ALTERNATE" && folgaFixa === SEGUNDA) {
    throw new Recusa("A segunda-feira não pode ser a folga fixa de quem alterna domingos.");
  }
  if (domingo === "FIXED_OFF" && dias.length > 0) throw new Recusa("Quem folga todo domingo não tem folga complementar.");
  if (domingo !== "FIXED_OFF" && dias.length === 0) throw new Recusa("Escolha ao menos um dia para a folga complementar.");
  if (folgaFixa !== null && dias.includes(folgaFixa)) throw new Recusa("A folga complementar não pode cair no dia da folga fixa.");
  return { folgaFixa, domingo, diasComplementares: dias };
}

export const CHAVES_DA_FICHA = ["carga_semanal_minutos", "turno", "folga_fixa", "grupo_domingo", "restricoes"] as const;

export type FichaDeEscala = {
  cargaSemanalMinutos: number | null;
  turno: string | null;
  folgaFixa: number | null;
  grupoDomingo: GrupoDeDomingo | null;
  restricoes: string | null;
};

/** A ficha de escala da pessoa, inteira. Sem salário e sem dado da folha. [5x2-1] */
export function validarFicha(raw: unknown): FichaDeEscala {
  if (!objeto(raw)) throw new Recusa("Corpo inválido.");
  semCamposEstranhos(raw, CHAVES_DA_FICHA);
  exigirTodos(raw, CHAVES_DA_FICHA);
  const carga = raw.carga_semanal_minutos;
  if (carga !== null && !inteiroEntre(carga, 1, MAX_MINUTOS)) throw new Recusa(`Carga semanal: minutos, de 1 a ${MAX_MINUTOS}, ou vazio.`);
  const turno = raw.turno;
  if (turno !== null && (typeof turno !== "string" || !turno || turno.length > 64)) throw new Recusa("Turno inválido.");
  const folgaFixa = diaDaFolga(raw.folga_fixa, "Folga fixa");
  const grupo = raw.grupo_domingo;
  if (grupo !== null && !GRUPOS_DE_DOMINGO.includes(grupo as GrupoDeDomingo)) throw new Recusa("Grupo de domingo: A, B ou vazio.");
  if (grupo !== null && folgaFixa === SEGUNDA) throw new Recusa("A segunda-feira não pode ser a folga fixa de quem alterna domingos.");
  let restricoes: string | null = null;
  if (raw.restricoes !== null) {
    if (typeof raw.restricoes !== "string") throw new Recusa("Restrições tem de ser texto.");
    if (temControleEmTextoLongo(raw.restricoes)) throw new Recusa("Restrições não pode ter caractere de controle.");
    const t = raw.restricoes.trim();
    if (t.length > MAX_RESTRICOES) throw new Recusa(`Restrições: até ${MAX_RESTRICOES} caracteres.`);
    restricoes = t || null;
  }
  return {
    cargaSemanalMinutos: carga as number | null,
    turno: turno as string | null,
    folgaFixa,
    grupoDomingo: grupo as GrupoDeDomingo | null,
    restricoes,
  };
}

export const CHAVES_DA_JORNADA = [
  "descanso_entre_jornadas_minutos",
  "descanso_semanal_minutos",
  "minutos_por_dia",
  "domingo_ancora",
] as const;

export type Jornada = {
  descansoEntreJornadas: number | null;
  descansoSemanal: number | null;
  minutosPorDia: number | null;
  domingoAncora: Date | null;
};

/** "AAAA-MM-DD" de um domingo, à meia-noite UTC; senão recusa. */
function domingo(v: unknown): Date | null {
  if (v === null) return null;
  const m = typeof v === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(v) : null;
  if (!m) throw new Recusa("Domingo de referência: use AAAA-MM-DD, ou vazio.");
  const [a, mes, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const data = new Date(Date.UTC(a, mes - 1, d));
  if (a < 2000 || a > 2100 || data.getUTCMonth() !== mes - 1 || data.getUTCDate() !== d) {
    throw new Recusa("Domingo de referência: data inválida.");
  }
  if (data.getUTCDay() !== 0) throw new Recusa("A data de referência tem de ser um domingo.");
  return data;
}

/** Os parâmetros da jornada, inteiros. Vazio = não usado. A VALIDAR PELO RH. [5x2-1] */
export function validarJornada(raw: unknown): Jornada {
  if (!objeto(raw)) throw new Recusa("Corpo inválido.");
  semCamposEstranhos(raw, CHAVES_DA_JORNADA);
  exigirTodos(raw, CHAVES_DA_JORNADA);
  for (const k of ["descanso_entre_jornadas_minutos", "descanso_semanal_minutos", "minutos_por_dia"] as const) {
    const v = raw[k];
    if (v !== null && !inteiroEntre(v, 1, MAX_MINUTOS)) throw new Recusa(`${k}: minutos, de 1 a ${MAX_MINUTOS}, ou vazio.`);
  }
  return {
    descansoEntreJornadas: raw.descanso_entre_jornadas_minutos as number | null,
    descansoSemanal: raw.descanso_semanal_minutos as number | null,
    minutosPorDia: raw.minutos_por_dia as number | null,
    domingoAncora: domingo(raw.domingo_ancora),
  };
}

/** A data à meia-noite UTC como "AAAA-MM-DD". */
export const dataTexto = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

/** A folga fixa que vale para a pessoa: a da ficha, senão a da função. */
export function folgaFixaQueVale(ficha: { fixedDayOff: number | null } | null, regra: { fixedDayOff: number | null } | null) {
  if (ficha?.fixedDayOff != null) return { dia: ficha.fixedDayOff, origem: "pessoa" as const };
  if (regra?.fixedDayOff != null) return { dia: regra.fixedDayOff, origem: "funcao" as const };
  return { dia: null, origem: null };
}
