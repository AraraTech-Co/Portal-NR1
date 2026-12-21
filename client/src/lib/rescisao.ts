import { arredondar, type Aliquotas } from "./custo-funcionario";

/**
 * Simulação de rescisão (ferramentas de RH, fase 1A-2). Roda só na tela: o
 * salário, o saldo do FGTS e o resultado nunca vão ao servidor.
 *
 * Todo número vem das regras de rescisão ou da tabela de alíquotas da
 * empresa; aqui não há dia, fração nem percentual fixo. `null` nas regras é
 * "não preenchido" e impede a conta; 0 é "não paga" e mostra a linha zerada;
 * `false` tira a linha.
 *
 * Datas só como dia, mês e ano (`AAAA-MM-DD`), sem fuso. "Somar meses"
 * parte sempre da admissão e, quando o mês não tem aquele dia, cai no
 * último dia do mês.
 *
 * Centavos: cada linha é calculada a partir dos valores exatos e arredondada
 * uma vez, meio para cima; o total soma as linhas arredondadas. [F1A-2]
 */
export type TipoDeDesligamento = {
  chave: string;
  nome: string;
  avisoIndenizadoFracao: number | null;
  avisoProjetaTempo: boolean;
  decimoTerceiroProporcional: boolean;
  feriasProporcionais: boolean;
  feriasVencidas: boolean;
  multaFgtsPercentual: number | null;
};
export type RegrasDeRescisao = {
  versao: 1;
  diasDoMes: number | null;
  diasMinimosParaAvo: number | null;
  avisoPrevio: { diasBase: number | null; diasPorAnoCompleto: number | null; diasMaximo: number | null };
  tipos: TipoDeDesligamento[];
};

export type EntradasRescisao = {
  /** Centavos inteiros. */
  salario: number;
  admissao: string;
  desligamento: string;
  tipo: string;
  avisoIndenizado: boolean;
  /** Períodos de férias vencidas não gozadas, de 0 a 5. */
  periodosVencidos: number;
  /** Centavos inteiros; `null` pede a estimativa pela tabela de alíquotas. */
  saldoFgts: number | null;
};

export type LinhaRescisao = { nome: string; centavos: number; nota?: string };
export type ResultadoRescisao = {
  linhas: LinhaRescisao[];
  total: number;
  anosCompletos: number;
  diasDeAviso: number;
  /** O desligamento, ou o desligamento mais os dias de aviso quando o aviso projeta. */
  dataFinal: string;
  saldoFgts: { centavos: number; estimado: boolean };
};

export const AVISO_RESCISAO =
  "Estimativa. Fica fora: descontos, médias de variáveis, faltas, convenção coletiva, encargos sobre as verbas, correção do FGTS e parcelas do 13º já pagas.";
export const AVISO_FGTS_ESTIMADO =
  "Saldo do FGTS estimado: sem correção, sem os depósitos sobre 13º, férias e verbas da rescisão, e sem saques.";
export const AVISO_CALENDARIO =
  "Os meses das férias e do FGTS contam a partir do dia da admissão; quando o mês não tem esse dia, vale o último dia do mês. A VALIDAR JURIDICAMENTE.";
export const AVISO_REGRAS_A_VALIDAR = "Regras de rescisão A VALIDAR JURIDICAMENTE.";
/** O resultado usa as duas: as regras e a tabela de alíquotas (frações e FGTS). */
export const AVISO_RESULTADO_A_VALIDAR = "Regras de rescisão e tabela de alíquotas A VALIDAR JURIDICAMENTE.";
/** O ano seguinte só existe pela projeção do aviso; com 0 avos, a linha diz por quê. */
export const NOTA_PROJECAO_SEM_AVO = "a projeção do aviso não completa o mínimo de dias no mês";
export const MAX_PERIODOS_VENCIDOS = 5;

type Dia = { a: number; m: number; d: number };

const diasNoMes = (a: number, m: number) => new Date(Date.UTC(a, m, 0)).getUTCDate();
const numero = (x: Dia) => Date.UTC(x.a, x.m - 1, x.d) / 86_400_000;
function deNumero(n: number): Dia {
  const t = new Date(n * 86_400_000);
  return { a: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}
const texto = (x: Dia) => `${String(x.a).padStart(4, "0")}-${String(x.m).padStart(2, "0")}-${String(x.d).padStart(2, "0")}`;
/** Dias de `ini` a `fim`, os dois inclusive. */
const diasEntre = (ini: Dia, fim: Dia) => numero(fim) - numero(ini) + 1;

/** Antes disso o `Date.UTC` lê o ano 0026 como 1926. */
const ANO_MINIMO = 1900;

/** "AAAA-MM-DD" válido, de 1900 em diante → o dia; qualquer outra coisa → null. */
export function lerData(s: string): Dia | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const [a, m, d] = s.split("-").map(Number);
  if (a < ANO_MINIMO || m < 1 || m > 12 || d < 1 || d > diasNoMes(a, m)) return null;
  return { a, m, d };
}

function somarMesesDia(base: Dia, k: number): Dia {
  const total = base.m - 1 + k;
  const a = base.a + Math.floor(total / 12);
  const m = (((total % 12) + 12) % 12) + 1;
  return { a, m, d: Math.min(base.d, diasNoMes(a, m)) };
}

/** A data `k` meses depois de `base`, no mesmo dia ou no último dia do mês. */
export function somarMeses(base: string, k: number): string {
  const b = lerData(base);
  if (!b) throw new Error(`Data inválida: ${base}.`);
  return texto(somarMesesDia(b, k));
}

export function somarDias(base: string, n: number): string {
  const b = lerData(base);
  if (!b) throw new Error(`Data inválida: ${base}.`);
  return texto(deNumero(numero(b) + n));
}

function anosCompletosDia(adm: Dia, fim: Dia): number {
  let n = 0;
  while (numero(somarMesesDia(adm, 12 * (n + 1))) <= numero(fim)) n++;
  return n;
}

/** Anos completos de `admissao` até `fim`: o aniversário conta no próprio dia. */
export function anosCompletos(admissao: string, fim: string): number {
  const a = lerData(admissao);
  const f = lerData(fim);
  if (!a || !f) throw new Error("Data inválida.");
  return anosCompletosDia(a, f);
}

/** Avos por mês civil, de `ini` a `fim` no mesmo ano. */
function avosCivis(ini: Dia, fim: Dia, minimo: number): number {
  let avos = 0;
  for (let m = ini.m; m <= fim.m; m++) {
    const de = m === ini.m ? ini.d : 1;
    const ate = m === fim.m ? fim.d : diasNoMes(ini.a, m);
    if (ate - de + 1 >= minimo) avos++;
  }
  return avos;
}

/**
 * Avos de férias por período aquisitivo, com os meses contados da admissão.
 * Começa no período em curso no desligamento e vai até `fim`, atravessando o
 * aniversário: o período que a projeção do aviso completa entra inteiro e o
 * seguinte soma os seus avos. Os períodos já completos no desligamento são as
 * férias vencidas, digitadas.
 */
function avosDeFerias(adm: Dia, deslig: Dia, fim: Dia, minimo: number): number[] {
  const n = anosCompletosDia(adm, deslig);
  const periodos: number[] = [0];
  for (let k = 0; ; k++) {
    const ini = somarMesesDia(adm, 12 * n + k);
    if (numero(ini) > numero(fim)) break;
    const periodo = Math.floor(k / 12);
    if (periodo === periodos.length) periodos.push(0);
    const vespera = numero(somarMesesDia(adm, 12 * n + k + 1)) - 1;
    const ate = deNumero(Math.min(numero(fim), vespera));
    if (diasEntre(ini, ate) >= minimo) periodos[periodo]++;
  }
  return periodos;
}

/**
 * O último dia do último período aquisitivo completo até a véspera do
 * desligamento, ou null quando não há nenhum. Esse período não entra nas
 * proporcionais: se não foi gozado, é férias vencidas.
 */
export function ultimoPeriodoCompletoEm(admissao: string, desligamento: string): string | null {
  const adm = lerData(admissao);
  const deslig = lerData(desligamento);
  if (!adm || !deslig) return null;
  // Admissão depois do desligamento dá 0 anos completos, e cai no null abaixo.
  const anos = anosCompletosDia(adm, deslig);
  return anos === 0 ? null : texto(deNumero(numero(somarMesesDia(adm, 12 * anos)) - 1));
}

/** Meses inteiros de serviço, contados da admissão, mais a fração do mês incompleto. */
function mesesDeServico(adm: Dia, deslig: Dia, diasDoMes: number): number {
  let n = 0;
  while (numero(somarMesesDia(adm, n + 1)) <= numero(deslig) + 1) n++;
  const resto = numero(deslig) - numero(somarMesesDia(adm, n)) + 1;
  return n + Math.min(1, resto / diasDoMes);
}

/** O que falta nas regras para calcular o tipo escolhido; vazio quando dá para calcular. */
export function faltaNasRegras(r: RegrasDeRescisao, chave: string): string[] {
  const falta: string[] = [];
  if (r.diasDoMes === null) falta.push("dias do mês");
  if (r.diasMinimosParaAvo === null) falta.push("dias mínimos para o avo");
  if (r.avisoPrevio.diasBase === null) falta.push("dias base do aviso");
  if (r.avisoPrevio.diasPorAnoCompleto === null) falta.push("dias por ano completo do aviso");
  if (r.avisoPrevio.diasMaximo === null) falta.push("máximo de dias do aviso");
  const tipo = r.tipos.find((t) => t.chave === chave);
  if (!tipo) {
    falta.push("o tipo de desligamento");
    return falta;
  }
  if (tipo.avisoIndenizadoFracao === null) falta.push(`a fração do aviso indenizado em ${tipo.nome}`);
  if (tipo.multaFgtsPercentual === null) falta.push(`a multa do FGTS em ${tipo.nome}`);
  return falta;
}

/** O que falta na tabela de alíquotas para a rescisão; o FGTS só quando se pede a estimativa. */
export function faltaNaTabelaParaRescisao(a: Aliquotas, estimarFgts: boolean): string[] {
  const falta: string[] = [];
  if (a.provisoes.decimoTerceiroFracao === null) falta.push("fração do 13º");
  if (a.provisoes.feriasFracao === null) falta.push("fração de férias");
  if (a.provisoes.tercoFeriasFracao === null) falta.push("fração do terço de férias");
  if (estimarFgts && a.fgtsPercentual === null) falta.push("FGTS");
  return falta;
}

function conferirEntradas(e: EntradasRescisao): { adm: Dia; deslig: Dia } {
  if (!Number.isInteger(e.salario) || e.salario < 0) throw new Error("Valor inválido em salário.");
  if (e.saldoFgts !== null && (!Number.isInteger(e.saldoFgts) || e.saldoFgts < 0)) {
    throw new Error("Valor inválido em saldo do FGTS.");
  }
  if (!Number.isInteger(e.periodosVencidos) || e.periodosVencidos < 0 || e.periodosVencidos > MAX_PERIODOS_VENCIDOS) {
    throw new Error(`Períodos vencidos: de 0 a ${MAX_PERIODOS_VENCIDOS}.`);
  }
  const adm = lerData(e.admissao);
  const deslig = lerData(e.desligamento);
  if (!adm) throw new Error("Data de admissão inválida.");
  if (!deslig) throw new Error("Data de desligamento inválida.");
  if (numero(adm) > numero(deslig)) throw new Error("A admissão é depois do desligamento.");
  return { adm, deslig };
}

export function calcularRescisao(e: EntradasRescisao, r: RegrasDeRescisao, a: Aliquotas): ResultadoRescisao {
  const { adm, deslig } = conferirEntradas(e);
  const estimar = e.saldoFgts === null;
  const falta = [...faltaNasRegras(r, e.tipo), ...faltaNaTabelaParaRescisao(a, estimar)];
  if (falta.length) throw new Error(`Falta preencher: ${falta.join(", ")}.`);

  const tipo = r.tipos.find((t) => t.chave === e.tipo)!;
  const diasDoMes = r.diasDoMes as number;
  const minimo = r.diasMinimosParaAvo as number;
  const aviso = r.avisoPrevio as { diasBase: number; diasPorAnoCompleto: number; diasMaximo: number };
  const p = a.provisoes as { decimoTerceiroFracao: number; feriasFracao: number; tercoFeriasFracao: number };
  const salario = e.salario;

  const anos = anosCompletosDia(adm, deslig);
  const diasDeAviso = Math.min(aviso.diasMaximo, aviso.diasBase + aviso.diasPorAnoCompleto * anos);
  const projeta = e.avisoIndenizado && tipo.avisoProjetaTempo;
  const fim = projeta ? deNumero(numero(deslig) + diasDeAviso) : deslig;

  const linhas: LinhaRescisao[] = [];
  const add = (nome: string, exato: number, nota?: string) =>
    linhas.push(nota ? { nome, centavos: arredondar(exato), nota } : { nome, centavos: arredondar(exato) });

  // 1. Saldo de salário: do dia 1, ou da admissão no mesmo mês, até o desligamento.
  const inicioDoMes = adm.a === deslig.a && adm.m === deslig.m ? adm.d : 1;
  const diasDeSaldo = Math.min(diasDoMes, deslig.d - inicioDoMes + 1);
  add(`Saldo de salário (${diasDeSaldo} dias)`, (salario * diasDeSaldo) / diasDoMes);

  // 2. Aviso prévio.
  if (e.avisoIndenizado) {
    add(
      `Aviso prévio indenizado (${diasDeAviso} dias)`,
      (salario * diasDeAviso * (tipo.avisoIndenizadoFracao as number)) / diasDoMes,
    );
  } else {
    add("Aviso prévio trabalhado", 0, "pago como salário");
  }

  // 3. 13º proporcional, por mês civil; cada ano tocado até a data final tem a sua linha.
  if (tipo.decimoTerceiroProporcional) {
    for (let ano = deslig.a; ano <= fim.a; ano++) {
      const ini = adm.a === ano ? adm : { a: ano, m: 1, d: 1 };
      const ate = fim.a === ano ? fim : { a: ano, m: 12, d: 31 };
      const avos = avosCivis(ini, ate, minimo);
      add(
        `13º proporcional ${ano} (${avos}/12)`,
        salario * p.decimoTerceiroFracao * avos,
        ano > deslig.a && avos === 0 ? NOTA_PROJECAO_SEM_AVO : undefined,
      );
    }
  }

  // 4 e 5. Férias proporcionais e o terço sobre o valor exato.
  if (tipo.feriasProporcionais) {
    const periodos = avosDeFerias(adm, deslig, fim, minimo);
    const avos = periodos.reduce((t, x) => t + x, 0);
    const rotulo = periodos.filter((x, i) => i === 0 || x > 0).map((x) => `${x}/12`).join(" + ");
    const ferias = salario * p.feriasFracao * avos;
    add(`Férias proporcionais (${rotulo})`, ferias);
    add("1/3 das férias proporcionais", ferias * p.tercoFeriasFracao);
  }

  // 6. Férias vencidas e o terço.
  if (tipo.feriasVencidas && e.periodosVencidos > 0) {
    const vencidas = salario * e.periodosVencidos;
    add(`Férias vencidas (${e.periodosVencidos} ${e.periodosVencidos === 1 ? "período" : "períodos"})`, vencidas);
    add("1/3 das férias vencidas", vencidas * p.tercoFeriasFracao);
  }

  // 7. Multa do FGTS, sobre o saldo digitado ou estimado.
  const saldoExato = estimar
    ? (salario * (a.fgtsPercentual as number) * mesesDeServico(adm, deslig, diasDoMes)) / 100
    : (e.saldoFgts as number);
  const pct = tipo.multaFgtsPercentual as number;
  add(`Multa do FGTS (${String(pct).replace(".", ",")}%)`, (saldoExato * pct) / 100);

  return {
    linhas,
    total: linhas.reduce((t, l) => t + l.centavos, 0),
    anosCompletos: anos,
    diasDeAviso,
    dataFinal: texto(fim),
    saldoFgts: { centavos: arredondar(saldoExato), estimado: estimar },
  };
}
