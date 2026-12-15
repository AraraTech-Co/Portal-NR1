/**
 * Ver a escala por mês, semana ou quinzena (fatia 5x2-5B). A escala continua
 * mensal: o recorte só escolhe que dias mostrar. A semana vai de domingo a
 * sábado; a quinzena são duas semanas seguidas. Sem rede e sem React. [5x2-5B]
 */

export type Visao = "mes" | "semana" | "quinzena";
export const VISOES: readonly Visao[] = ["mes", "semana", "quinzena"];
export const ROTULO_DA_VISAO: Record<Visao, string> = { mes: "Mês", semana: "Semana", quinzena: "Quinzena" };

/** O que se vê: a visão e, fora do mês, o domingo em que começa. */
export type Recorte = { visao: Visao; inicio: string | null };

const DIA = /^(\d{4})-(\d{2})-(\d{2})$/;
const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

const emUTC = (dia: string) => new Date(`${dia}T00:00:00Z`);
const texto = (d: Date) => d.toISOString().slice(0, 10);

/** "AAAA-MM-DD" que existe no calendário. */
export function diaValido(dia: string): boolean {
  const m = DIA.exec(dia);
  if (!m) return false;
  const d = emUTC(dia);
  return !Number.isNaN(d.getTime()) && texto(d) === dia;
}

export const somarDias = (dia: string, n: number) => {
  const d = emUTC(dia);
  d.setUTCDate(d.getUTCDate() + n);
  return texto(d);
};

export const diaDaSemana = (dia: string) => emUTC(dia).getUTCDay();

/** O domingo da semana do dia. */
export const domingoDe = (dia: string) => somarDias(dia, -diaDaSemana(dia));

export const primeiroDia = (mes: string) => `${mes}-01`;
export function ultimoDia(mes: string) {
  const [a, m] = mes.split("-").map(Number);
  return texto(new Date(Date.UTC(a, m, 0)));
}

export const tamanho = (v: Exclude<Visao, "mes">) => (v === "semana" ? 7 : 14);

/** Os dias que o recorte mostra, em ordem. */
export function diasDoRecorte(r: Recorte, mes: string): string[] {
  if (r.visao === "mes" || r.inicio === null) {
    const fim = ultimoDia(mes);
    const dias: string[] = [];
    for (let d = primeiroDia(mes); d <= fim; d = somarDias(d, 1)) dias.push(d);
    return dias;
  }
  return Array.from({ length: tamanho(r.visao) }, (_, i) => somarDias(r.inicio!, i));
}

/** Os meses que aparecem nos dias, em ordem: "AAAA-MM". */
export const mesesDe = (dias: string[]) => [...new Set(dias.map((d) => d.slice(0, 7)))];

/** O recorte só vale se tiver algum dia do mês da escala. */
const tocaOMes = (inicio: string, v: Exclude<Visao, "mes">, mes: string) => inicio <= ultimoDia(mes) && somarDias(inicio, tamanho(v) - 1) >= primeiroDia(mes);

/**
 * Lê o recorte da URL. Visão desconhecida vira o mês; início ausente,
 * inválido ou que não toca o mês vira a primeira semana do mês. O início
 * sempre cai num domingo.
 */
export function lerRecorte(busca: URLSearchParams, mes: string): Recorte {
  const v = busca.get("ver");
  if (v !== "semana" && v !== "quinzena") return { visao: "mes", inicio: null };
  const pedido = busca.get("de");
  const inicio = pedido && diaValido(pedido) ? domingoDe(pedido) : null;
  return { visao: v, inicio: inicio && tocaOMes(inicio, v, mes) ? inicio : domingoDe(primeiroDia(mes)) };
}

/** Trocar a visão começa na primeira semana do mês, ou mantém o domingo de agora. */
export function trocarVisao(atual: Recorte, visao: Visao, mes: string): Recorte {
  if (visao === "mes") return { visao, inicio: null };
  const inicio = atual.inicio && tocaOMes(atual.inicio, visao, mes) ? atual.inicio : domingoDe(primeiroDia(mes));
  return { visao, inicio };
}

/** A semana ou quinzena anterior ou seguinte; nula quando sairia do mês. */
export function andar(r: Recorte, passo: -1 | 1, mes: string): Recorte | null {
  if (r.visao === "mes" || r.inicio === null) return null;
  const inicio = somarDias(r.inicio, passo * tamanho(r.visao));
  return tocaOMes(inicio, r.visao, mes) ? { visao: r.visao, inicio } : null;
}

/** "13 a 19 de dezembro de 2026", "27 de dezembro de 2026 a 9 de janeiro de 2027". */
export function periodoPorExtenso(dias: string[]): string {
  const [a, b] = [dias[0], dias[dias.length - 1]];
  const parte = (d: string) => ({ dia: Number(d.slice(8)), mes: MESES[Number(d.slice(5, 7)) - 1], ano: d.slice(0, 4) });
  const x = parte(a);
  const y = parte(b);
  if (x.ano !== y.ano) return `${x.dia} de ${x.mes} de ${x.ano} a ${y.dia} de ${y.mes} de ${y.ano}`;
  if (x.mes !== y.mes) return `${x.dia} de ${x.mes} a ${y.dia} de ${y.mes} de ${y.ano}`;
  return `${x.dia} a ${y.dia} de ${y.mes} de ${y.ano}`;
}

// ------------------------------------------------------------ filtros e grupos

export type Filtros = { funcao: string; turno: string; pessoa: string; agrupar: boolean };
export const SEM_FILTRO: Filtros = { funcao: "", turno: "", pessoa: "", agrupar: false };

export function lerFiltros(busca: URLSearchParams): Filtros {
  return { funcao: busca.get("funcao") ?? "", turno: busca.get("turno") ?? "", pessoa: busca.get("pessoa") ?? "", agrupar: busca.get("agrupar") === "1" };
}

/** Os parâmetros da URL: só o que foi escolhido, para o link ficar curto. */
export function paraBusca(r: Recorte, f: Filtros): URLSearchParams {
  const b = new URLSearchParams();
  if (r.visao !== "mes" && r.inicio) {
    b.set("ver", r.visao);
    b.set("de", r.inicio);
  }
  if (f.funcao) b.set("funcao", f.funcao);
  if (f.turno) b.set("turno", f.turno);
  if (f.pessoa) b.set("pessoa", f.pessoa);
  if (f.agrupar) b.set("agrupar", "1");
  return b;
}

/** "Sem função" e "Sem turno" são opções do filtro: a pessoa nunca some só por não ter. */
export const SEM_FUNCAO = "—";
export const SEM_TURNO = "—";

type PessoaFiltravel = { id: string; nome: string; funcao: string | null };

export function filtrarPessoas<P extends PessoaFiltravel>(pessoas: P[], f: Filtros, turnoDe: (id: string) => string | null): P[] {
  return pessoas.filter(
    (p) =>
      (!f.pessoa || p.id === f.pessoa) &&
      (!f.funcao || (p.funcao ?? SEM_FUNCAO) === f.funcao) &&
      (!f.turno || (turnoDe(p.id) ?? SEM_TURNO) === f.turno),
  );
}

/** As funções em ordem alfabética, "sem função" por último; dentro de cada uma, a ordem da escala. */
export function agruparPorFuncao<P extends PessoaFiltravel>(pessoas: P[]): { funcao: string | null; pessoas: P[] }[] {
  const grupos = new Map<string | null, P[]>();
  for (const p of pessoas) grupos.set(p.funcao, [...(grupos.get(p.funcao) ?? []), p]);
  return [...grupos.entries()]
    .sort(([a], [b]) => (a === null ? 1 : b === null ? -1 : a.localeCompare(b, "pt-BR")))
    .map(([funcao, ps]) => ({ funcao, pessoas: ps }));
}

/** As opções de cada filtro, a partir das pessoas da escala. */
export function opcoesDosFiltros(pessoas: PessoaFiltravel[], turnoDe: (id: string) => string | null) {
  const unicos = (xs: string[]) => [...new Set(xs)].sort((a, b) => (a === SEM_FUNCAO ? 1 : b === SEM_FUNCAO ? -1 : a.localeCompare(b, "pt-BR")));
  return {
    funcoes: unicos(pessoas.map((p) => p.funcao ?? SEM_FUNCAO)),
    turnos: unicos(pessoas.map((p) => turnoDe(p.id) ?? SEM_TURNO)),
    pessoas: [...pessoas].sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")).map((p) => ({ id: p.id, nome: p.nome })),
  };
}

// ------------------------------------------------------------ cor do turno

export const CORES_DE_TURNO = 8;

/**
 * Cada turno ganha uma cor fixa, pela ordem da entrada e, no empate, do nome:
 * a abertura vem antes do fechamento, na tela e na impressão. Passando de 8,
 * as cores se repetem, e o nome do turno continua ao lado.
 */
export function coresDosTurnos(turnos: { nome: string; entrada: string }[]): Map<string, number> {
  const unicos = new Map<string, string>();
  for (const t of turnos) if (!unicos.has(t.nome)) unicos.set(t.nome, t.entrada);
  const ordem = [...unicos.entries()].sort(([na, ea], [nb, eb]) => (ea === eb ? na.localeCompare(nb, "pt-BR") : ea < eb ? -1 : 1));
  return new Map(ordem.map(([nome], i) => [nome, i % CORES_DE_TURNO]));
}
