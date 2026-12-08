/**
 * Calculadora de custo do funcionário (ferramentas de RH, fase 1A).
 *
 * Roda só na tela: o salário nunca vai ao servidor. Todo número da conta vem
 * da tabela de alíquotas da empresa; aqui não há alíquota nem fração fixa.
 *
 * Centavos: cada linha é calculada a partir dos valores digitados (em
 * centavos inteiros) e arredondada UMA vez, meio para cima. Os totais são a
 * soma das linhas já arredondadas; o anual é 12 × o mensal. [F1A]
 */
export type Encargo = { nome: string; percentual: number | null };
export type Aliquotas = {
  versao: 1;
  encargos: Encargo[];
  fgtsPercentual: number | null;
  provisoes: {
    decimoTerceiroFracao: number | null;
    feriasFracao: number | null;
    tercoFeriasFracao: number | null;
    encargosSobreProvisoes: boolean;
  };
  valeTransporteDescontoPercentual: number | null;
};

/** Valores em centavos inteiros, não negativos. */
export type Entradas = {
  salario: number;
  horaExtra: number;
  adicionalNoturno: number;
  insalubridadePericulosidade: number;
  valeTransporte: number;
  valeRefeicao: number;
  planoDeSaude: number;
  outrosBeneficios: number;
};

export type Grupo = "remuneracao" | "encargos" | "provisoes" | "beneficios";
export type Linha = { grupo: Grupo; nome: string; centavos: number };
export type Resultado = {
  linhas: Linha[];
  porGrupo: Record<Grupo, number>;
  mensal: number;
  anual: number;
  /** Custo mensal ÷ salário, com duas casas (texto, para não virar 1.4999…). */
  multiplicador: string;
};

export const AVISO_DE_APOIO = "Modelo de apoio. Revise com seu contador/advogado antes de usar.";
export const AVISO_A_VALIDAR = "Tabela de alíquotas A VALIDAR JURIDICAMENTE.";

/** O que falta na tabela para calcular; vazio quando está completa. */
export function faltaNaTabela(a: Aliquotas): string[] {
  const falta: string[] = [];
  a.encargos.forEach((e) => {
    if (e.percentual === null) falta.push(`percentual de ${e.nome}`);
  });
  if (a.fgtsPercentual === null) falta.push("FGTS");
  if (a.provisoes.decimoTerceiroFracao === null) falta.push("fração do 13º");
  if (a.provisoes.feriasFracao === null) falta.push("fração de férias");
  if (a.provisoes.tercoFeriasFracao === null) falta.push("fração do terço de férias");
  if (a.valeTransporteDescontoPercentual === null) falta.push("desconto do vale-transporte");
  return falta;
}

/** Arredonda para centavos inteiros, meio para cima, com folga para o erro do ponto flutuante. */
export function arredondar(centavos: number): number {
  return Math.floor(centavos + 0.5 + 1e-9);
}

function conferirEntradas(e: Entradas) {
  for (const [campo, v] of Object.entries(e)) {
    if (!Number.isInteger(v) || v < 0) throw new Error(`Valor inválido em ${campo}.`);
  }
}

/** Benefício que a empresa acrescenta na tela, com o nome que ela der. [U2] */
export type OutroBeneficio = { nome: string; centavos: number };
export const NOME_DO_OUTRO_BENEFICIO = "Outro benefício";

function conferirOutros(outros: OutroBeneficio[]) {
  outros.forEach((o, i) => {
    if (!Number.isInteger(o.centavos) || o.centavos < 0) throw new Error(`Valor inválido no benefício ${i + 1}.`);
  });
}

export function calcularCusto(e: Entradas, a: Aliquotas, outros: OutroBeneficio[] = []): Resultado {
  conferirEntradas(e);
  conferirOutros(outros);
  const falta = faltaNaTabela(a);
  if (falta.length) throw new Error(`Tabela incompleta: ${falta.join(", ")}.`);
  const p = a.provisoes;
  const fgts = a.fgtsPercentual as number;
  const linhas: Linha[] = [];
  const add = (grupo: Grupo, nome: string, exato: number) => linhas.push({ grupo, nome, centavos: arredondar(exato) });

  add("remuneracao", "Salário", e.salario);
  if (e.horaExtra) add("remuneracao", "Hora extra (média)", e.horaExtra);
  if (e.adicionalNoturno) add("remuneracao", "Adicional noturno", e.adicionalNoturno);
  if (e.insalubridadePericulosidade) add("remuneracao", "Insalubridade / periculosidade", e.insalubridadePericulosidade);
  const remuneracao = e.salario + e.horaExtra + e.adicionalNoturno + e.insalubridadePericulosidade;

  for (const enc of a.encargos) add("encargos", enc.nome, (remuneracao * (enc.percentual as number)) / 100);
  add("encargos", "FGTS", (remuneracao * fgts) / 100);

  const decimo = remuneracao * (p.decimoTerceiroFracao as number);
  const ferias = remuneracao * (p.feriasFracao as number);
  const terco = ferias * (p.tercoFeriasFracao as number);
  add("provisoes", "13º salário", decimo);
  add("provisoes", "Férias", ferias);
  add("provisoes", "1/3 de férias", terco);
  if (p.encargosSobreProvisoes) {
    const baseProvisoes = decimo + ferias + terco;
    for (const enc of a.encargos) {
      add("provisoes", `${enc.nome} sobre provisões`, (baseProvisoes * (enc.percentual as number)) / 100);
    }
    add("provisoes", "FGTS sobre provisões", (baseProvisoes * fgts) / 100);
  }

  const descontoVt = (e.salario * (a.valeTransporteDescontoPercentual as number)) / 100;
  if (e.valeTransporte) add("beneficios", "Vale-transporte (menos o desconto)", Math.max(0, e.valeTransporte - descontoVt));
  if (e.valeRefeicao) add("beneficios", "Vale-refeição / alimentação", e.valeRefeicao);
  if (e.planoDeSaude) add("beneficios", "Plano de saúde", e.planoDeSaude);
  if (e.outrosBeneficios) add("beneficios", "Outros benefícios", e.outrosBeneficios);
  for (const o of outros) if (o.centavos) add("beneficios", o.nome.trim() || NOME_DO_OUTRO_BENEFICIO, o.centavos);

  const porGrupo: Record<Grupo, number> = { remuneracao: 0, encargos: 0, provisoes: 0, beneficios: 0 };
  for (const l of linhas) porGrupo[l.grupo] += l.centavos;
  const mensal = linhas.reduce((t, l) => t + l.centavos, 0);
  return {
    linhas,
    porGrupo,
    mensal,
    anual: mensal * 12,
    multiplicador: e.salario > 0 ? (mensal / e.salario).toFixed(2) : "—",
  };
}

/** "1.234,56" → 123456 centavos; vazio vira 0; inválido vira null. */
export function centavosDoTexto(texto: string): number | null {
  const t = texto.trim().replace(/^R\$\s*/, "");
  if (t === "") return 0;
  if (!/^\d{1,3}(\.\d{3})*(,\d{1,2})?$|^\d+(,\d{1,2})?$/.test(t)) return null;
  const [inteiro, frac = ""] = t.replace(/\./g, "").split(",");
  return Number(inteiro) * 100 + Number(frac.padEnd(2, "0"));
}

export function reais(centavos: number): string {
  const sinal = centavos < 0 ? "-" : "";
  const abs = Math.abs(centavos);
  const inteiro = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${sinal}R$ ${inteiro},${String(abs % 100).padStart(2, "0")}`;
}

/** O que sobra no campo ao sair dele: "2500" → "2.500,00". Vazio e inválido ficam como estão. [U2] */
export function reaisNoCampo(texto: string): string {
  const c = centavosDoTexto(texto);
  if (c === null || texto.trim() === "") return texto;
  return reais(c).replace(/^R\$ /, "");
}

/** Os regimes com tabela vigente, na ordem em que aparecem. [U2] */
export function regimesVigentes(tabelas: { regime: string; vigente: boolean }[]): string[] {
  const out: string[] = [];
  for (const t of tabelas) if (t.vigente && !out.includes(t.regime)) out.push(t.regime);
  return out;
}

/**
 * O regime da conta, decidido pelas tabelas: com uma só vigente, o dela;
 * com várias, fica o atual se ele tem tabela, senão o primeiro vigente; sem
 * nenhuma, não mexe. [U2]
 */
export function regimeAutomatico(tabelas: { regime: string; vigente: boolean }[], atual: string): string {
  const vigentes = regimesVigentes(tabelas);
  if (vigentes.length === 0) return atual;
  /* Com uma só vigente, o atual só fica se for ela; senão vira ela. */
  return vigentes.includes(atual) ? atual : vigentes[0];
}
