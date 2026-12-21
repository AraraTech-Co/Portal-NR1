import type { CorpoDoPadrao, TipoDeDia } from "@/api/ferramenta-escala";

/** Rótulos do gerador de escalas. [F2] */
export const AVISO_DE_APOIO = "Modelo de apoio. Revise com seu contador/advogado antes de usar.";
export const AVISO_DAS_REGRAS = "Limites dos alertas A VALIDAR JURIDICAMENTE. Os alertas nunca impedem salvar; ao publicar, a escala é conferida.";

export const TIPOS: { id: TipoDeDia; rotulo: string; sigla: string }[] = [
  { id: "WORK", rotulo: "Trabalho", sigla: "T" },
  { id: "OFF", rotulo: "Folga", sigla: "F" },
  { id: "HOLIDAY", rotulo: "Feriado (folga)", sigla: "FE" },
  { id: "HOLIDAY_WORKED", rotulo: "Feriado trabalhado", sigla: "FT" },
  { id: "COMP_OFF", rotulo: "Folga compensatória", sigla: "FC" },
  { id: "LEAVE", rotulo: "Afastamento", sigla: "A" },
];
export const rotuloDoTipo = (t: TipoDeDia) => TIPOS.find((x) => x.id === t)?.rotulo ?? t;

/** Na publicada, o afastamento é só "Ausente", sem o tipo. [E3] */
export const rotuloNaLegenda = (t: TipoDeDia, semTipo: boolean) => (semTipo && t === "LEAVE" ? "Ausente" : rotuloDoTipo(t));

/** O rótulo da célula: o tipo do afastamento lido do pedido ou, na publicada e para quem não o vê, "Ausente". [E3] [5x2-4B] */
export function rotuloDaCelula(c: { tipo: TipoDeDia; afastamento?: string }, semTipo: boolean): string {
  if (c.tipo === "LEAVE") return semTipo ? "Ausente" : (c.afastamento ?? rotuloDoTipo(c.tipo));
  return rotuloDoTipo(c.tipo);
}
export const siglaDoTipo = (t: TipoDeDia) => TIPOS.find((x) => x.id === t)?.sigla ?? "?";

export const DIAS_DA_SEMANA = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
export const INICIAL_DO_DIA = ["D", "S", "T", "Q", "Q", "S", "S"];

const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

/** "2027-03" → "março de 2027". */
export function mesPorExtenso(mes: string): string {
  const [a, m] = mes.split("-").map(Number);
  return `${MESES[m - 1] ?? mes} de ${a}`;
}

/** O mês seguinte ao de hoje, "AAAA-MM", no relógio do navegador. */
export function proximoMes(hoje = new Date()): string {
  const d = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** "2027-12" → "2028-01". */
export function mesSeguinte(mes: string): string {
  const [a, m] = mes.split("-").map(Number);
  return m === 12 ? `${a + 1}-01` : `${a}-${String(m + 1).padStart(2, "0")}`;
}

/** 480 → "8h"; 450 → "7h30". */
export function horas(minutos: number): string {
  const h = Math.floor(minutos / 60);
  const m = minutos % 60;
  return m ? `${h}h${String(m).padStart(2, "0")}` : `${h}h`;
}

// ------------------------------------------------- editor do padrão [U1]

export const MIN_CICLO = 2;
export const MAX_CICLO = 28;

/** Os modelos que o servidor sabe criar (`PADROES_INICIAIS`). Um teste confere que os nomes batem. */
export const MODELOS_INICIAIS: { nome: string; resumo: string; tipo: "WEEKLY" | "CYCLE"; dias_da_semana: number[]; ciclo: string | null }[] = [
  { nome: "5x2 (segunda a sexta)", resumo: "Segunda a sexta; folga no sábado e no domingo.", tipo: "WEEKLY", dias_da_semana: [1, 2, 3, 4, 5], ciclo: null },
  { nome: "6x1", resumo: "Seis dias de trabalho e um de folga.", tipo: "CYCLE", dias_da_semana: [], ciclo: "TTTTTTF" },
  { nome: "12x36", resumo: "Um dia de trabalho e um de folga.", tipo: "CYCLE", dias_da_semana: [], ciclo: "TF" },
  { nome: "4x2", resumo: "Quatro dias de trabalho e dois de folga.", tipo: "CYCLE", dias_da_semana: [], ciclo: "TTTTFF" },
];

/** Troca a posição `i` entre trabalha (T) e folga (F). Fora do ciclo, devolve igual. */
export function alternarPosicao(ciclo: string, i: number): string {
  if (!Number.isInteger(i) || i < 0 || i >= ciclo.length) return ciclo;
  return ciclo.slice(0, i) + (ciclo[i] === "T" ? "F" : "T") + ciclo.slice(i + 1);
}

/** Um dia a mais no fim (folga), até o máximo. */
export const crescerCiclo = (ciclo: string) => (ciclo.length >= MAX_CICLO ? ciclo : `${ciclo}F`);

/** Um dia a menos no fim, até o mínimo. */
export const encolherCiclo = (ciclo: string) => (ciclo.length <= MIN_CICLO ? ciclo : ciclo.slice(0, -1));

/** O que falta para o servidor aceitar o ciclo; null quando está bom. */
export function problemaDoCiclo(ciclo: string): string | null {
  if (ciclo.length < MIN_CICLO || ciclo.length > MAX_CICLO) return `O ciclo tem de ${MIN_CICLO} a ${MAX_CICLO} dias.`;
  if (!ciclo.includes("T")) return "O ciclo precisa de ao menos um dia de trabalho.";
  if (!ciclo.includes("F")) return "O ciclo precisa de ao menos um dia de folga.";
  return null;
}

/** Os próximos `n` dias do ciclo, a partir do primeiro. */
export function previaDoCiclo(ciclo: string, n = 14): ("T" | "F")[] {
  if (!ciclo) return [];
  return Array.from({ length: n }, (_, i) => (ciclo[i % ciclo.length] === "T" ? "T" : "F"));
}

/** O que a janela do padrão tem na mão. */
export type FormularioDoPadrao = {
  nome: string;
  tipo: "WEEKLY" | "CYCLE";
  dias: number[];
  ciclo: string;
  horario: string;
  observacao: string;
};

/** O que impede salvar, na mesma regra do servidor (`validarPadrao`); null quando dá para salvar. */
export function problemaDoPadrao(f: FormularioDoPadrao): string | null {
  if (!f.nome.trim()) return "Dê um nome ao padrão.";
  if (minutosDoHorario(f.horario) === undefined) return "Horas por dia: use o formato 08:00, de 00:01 a 24:00, ou deixe vazio.";
  if (f.tipo === "WEEKLY") return f.dias.length === 0 ? "Marque ao menos um dia de trabalho." : null;
  return problemaDoCiclo(f.ciclo);
}

/**
 * O corpo que vai ao servidor. Na edição não leva `ativo`: quem liga e
 * desliga é o interruptor da linha, e uma janela aberta antes do clique não
 * pode desfazê-lo. O padrão novo nasce ativo. [U1]
 */
export function corpoDoPadrao(f: FormularioDoPadrao, edicao: boolean): Partial<CorpoDoPadrao> {
  const corpo: Partial<CorpoDoPadrao> = {
    nome: f.nome.trim(),
    tipo: f.tipo,
    ...(f.tipo === "WEEKLY" ? { dias_da_semana: f.dias, ciclo: null } : { ciclo: f.ciclo, dias_da_semana: [] }),
    minutos_por_dia: minutosDoHorario(f.horario) ?? null,
    observacao: f.observacao.trim() || null,
  };
  return edicao ? corpo : { ...corpo, ativo: true };
}

/** "08:00" → 480; vazio → null; fora de 00:01 a 24:00 ou malformado → undefined. */
export function minutosDoHorario(texto: string): number | null | undefined {
  const t = texto.trim();
  if (t === "") return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(t);
  if (!m) return undefined;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (min > 59) return undefined;
  const total = h * 60 + min;
  return total >= 1 && total <= 1440 ? total : undefined;
}

/** 480 → "08:00"; null → "". */
export function horarioDosMinutos(minutos: number | null): string {
  if (minutos === null) return "";
  return `${String(Math.floor(minutos / 60)).padStart(2, "0")}:${String(minutos % 60).padStart(2, "0")}`;
}

/** Descrição curta do padrão: "seg a sex" ou "ciclo TTTTTTF". */
export function descricaoDoPadrao(p: { tipo: "WEEKLY" | "CYCLE" | "FIVE_TWO"; dias_da_semana?: number[]; diasDaSemana?: number[]; ciclo: string | null }): string {
  if (p.tipo === "FIVE_TWO") return DESCRICAO_DO_5X2;
  if (p.tipo === "CYCLE") return `ciclo ${p.ciclo} (T trabalha, F folga)`;
  const dias = p.dias_da_semana ?? p.diasDaSemana ?? [];
  return `toda semana: ${dias.map((d) => DIAS_DA_SEMANA[d]).join(", ")}`;
}

/** A opção da criação que gera pela folga de cada pessoa, sem padrão. [5x2-2] */
export const OPCAO_5X2 = "5X2";
export const NOME_DO_5X2 = "5x2 pelas regras de folga";
export const DESCRICAO_DO_5X2 = "duas folgas por semana, pelo domingo, a folga fixa e a complementar de cada pessoa; horário do turno da ficha";

/**
 * O horário da célula é "especial" quando difere do turno da pessoa na 5x2;
 * nos outros padrões, todo horário é especial. [5x2-2]
 */
export function horarioEspecial(
  c: { pessoa: string; inicio: string | null; fim: string | null },
  padrao: { tipo: string; pessoas?: Record<string, { turno: { entrada: string; saida: string } | null }> },
): boolean {
  if (!c.inicio || !c.fim) return false;
  const turno = padrao.tipo === "FIVE_TWO" ? padrao.pessoas?.[c.pessoa]?.turno ?? null : null;
  return !(turno && turno.entrada === c.inicio && turno.saida === c.fim);
}

/** Quem recebe o aviso é a filial inteira e quem atende todas as filiais, não só as pessoas da escala. */
export function mensagemDePublicada(avisados: number): string {
  const quantos = avisados === 1 ? "1 pessoa" : `${avisados} pessoas`;
  return `Escala publicada. O aviso foi para ${quantos} no mural: a filial inteira e quem atende todas as filiais.`;
}
