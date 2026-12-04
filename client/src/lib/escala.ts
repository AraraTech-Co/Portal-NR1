import type { TipoDeDia } from "@/api/ferramenta-escala";

/** Rótulos do gerador de escalas. [F2] */
export const AVISO_DE_APOIO = "Modelo de apoio. Revise com seu contador/advogado antes de usar.";
export const AVISO_DAS_REGRAS = "Limites dos alertas A VALIDAR JURIDICAMENTE. Os alertas são avisos e nunca impedem salvar.";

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
export const rotuloNaLegenda = (t: TipoDeDia, publicada: boolean) => (publicada && t === "LEAVE" ? "Ausente" : rotuloDoTipo(t));

/** O rótulo da célula: no rascunho, o tipo do afastamento lido do pedido; na publicada, "Ausente". [E3] */
export function rotuloDaCelula(c: { tipo: TipoDeDia; afastamento?: string }, publicada: boolean): string {
  if (c.tipo === "LEAVE") return publicada ? "Ausente" : (c.afastamento ?? rotuloDoTipo(c.tipo));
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

/** Descrição curta do padrão: "seg a sex" ou "ciclo TTTTTTF". */
export function descricaoDoPadrao(p: { tipo: "WEEKLY" | "CYCLE"; dias_da_semana?: number[]; diasDaSemana?: number[]; ciclo: string | null }): string {
  if (p.tipo === "CYCLE") return `ciclo ${p.ciclo} (T trabalha, F folga)`;
  const dias = p.dias_da_semana ?? p.diasDaSemana ?? [];
  return `toda semana: ${dias.map((d) => DIAS_DA_SEMANA[d]).join(", ")}`;
}
