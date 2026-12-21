/**
 * A impressão da escala publicada lida da última versão guardada (fatia
 * 5x2-5C): os nomes, as funções, os turnos e as células do dia da
 * publicação, com o almoço. Só passa o que a impressão mostra: nada de
 * observação, tipo de afastamento, carga semanal, limites ou faixas. Conteúdo
 * fora do formato devolve null, e a impressão lê a grade, que está travada.
 * [5x2-5C]
 */

type Txt = string | null;

const TIPOS = new Set(["WORK", "OFF", "HOLIDAY", "HOLIDAY_WORKED", "COMP_OFF", "LEAVE"]);
const PADROES = new Set(["WEEKLY", "CYCLE", "FIVE_TWO"]);

const objeto = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const texto = (v: unknown): Txt => (typeof v === "string" ? v : null);
const numero = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const lugar = (v: unknown) => (objeto(v) && typeof v.id === "string" && typeof v.name === "string" ? { id: v.id, name: v.name } : null);

export type ImpressaoDaVersao = {
  filial: { id: string; name: string };
  setor: { id: string; name: string } | null;
  padrao: {
    nome: string;
    tipo: string;
    diasDaSemana: number[];
    ciclo: Txt;
    minutosPorDia: number | null;
    pessoas?: Record<string, { turno: { nome: string; entrada: string; saida: string } | null }>;
  };
  trabalha_feriado: boolean;
  cobertura_minima: number | null;
  dias: { dia: string; dia_da_semana: number; feriado: boolean }[];
  pessoas: { id: string; nome: string; funcao: Txt; admitido_em: null; desligado_em: null }[];
  celulas: { pessoa: string; dia: string; tipo: string; inicio: Txt; fim: Txt; intervalo: number | null; almoco: Txt; observacao: null; manual: false }[];
};

export function impressaoDaVersao(conteudo: unknown, mes: string): ImpressaoDaVersao | null {
  if (!objeto(conteudo) || conteudo.mes !== mes) return null;
  const { padrao, dias, pessoas, celulas } = conteudo;
  const filial = lugar(conteudo.filial);
  if (!filial || !objeto(padrao) || !Array.isArray(dias) || !Array.isArray(pessoas) || !Array.isArray(celulas)) return null;
  if (typeof padrao.nome !== "string" || typeof padrao.tipo !== "string" || !PADROES.has(padrao.tipo)) return null;

  const gente = pessoas.filter(objeto).filter((p) => typeof p.id === "string" && typeof p.nome === "string");
  const ids = new Set(gente.map((p) => p.id as string));
  const turno = (t: unknown) =>
    objeto(t) && typeof t.nome === "string" && typeof t.entrada === "string" && typeof t.saida === "string" ? { nome: t.nome, entrada: t.entrada, saida: t.saida } : null;

  return {
    filial,
    setor: lugar(conteudo.setor),
    padrao: {
      nome: padrao.nome,
      tipo: padrao.tipo,
      diasDaSemana: Array.isArray(padrao.diasDaSemana) ? padrao.diasDaSemana.filter((d): d is number => typeof d === "number") : [],
      ciclo: texto(padrao.ciclo),
      minutosPorDia: numero(padrao.minutosPorDia),
      /* Na 5x2, o turno de cada pessoa como foi publicado. */
      ...(padrao.tipo === "FIVE_TWO" ? { pessoas: Object.fromEntries(gente.map((p) => [p.id as string, { turno: turno(p.turno) }])) } : {}),
    },
    trabalha_feriado: conteudo.trabalha_feriado === true,
    cobertura_minima: numero(conteudo.cobertura_minima),
    dias: dias
      .filter(objeto)
      .filter((d) => typeof d.dia === "string" && d.dia.startsWith(mes) && typeof d.dia_da_semana === "number")
      .map((d) => ({ dia: d.dia as string, dia_da_semana: d.dia_da_semana as number, feriado: d.feriado === true })),
    pessoas: gente.map((p) => ({ id: p.id as string, nome: p.nome as string, funcao: texto(p.funcao), admitido_em: null, desligado_em: null })),
    celulas: celulas
      .filter(objeto)
      .filter((c) => typeof c.pessoa === "string" && ids.has(c.pessoa) && typeof c.dia === "string" && typeof c.tipo === "string" && TIPOS.has(c.tipo))
      .map((c) => ({
        pessoa: c.pessoa as string,
        dia: c.dia as string,
        tipo: c.tipo as string,
        inicio: texto(c.inicio),
        fim: texto(c.fim),
        intervalo: numero(c.intervalo),
        almoco: texto(c.almoco),
        observacao: null,
        manual: false,
      })),
  };
}
