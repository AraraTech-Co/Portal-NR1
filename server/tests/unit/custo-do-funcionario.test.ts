import { describe, expect, it } from "vitest";
import {
  AVISO_A_VALIDAR,
  AVISO_DE_APOIO,
  arredondar,
  calcularCusto,
  centavosDoTexto,
  faltaNaTabela,
  reais,
  type Aliquotas,
  type Entradas,
} from "../../../client/src/lib/custo-funcionario";
import { TABELA_VAZIA, validarAliquotas } from "../../src/helper/tabela-de-aliquotas";

/**
 * A conta da calculadora de custo (ferramentas de RH, fase 1A). Alíquotas
 * fictícias: servem só para conferir a aritmética, não são de lei. [F1A]
 */
const FICTICIA: Aliquotas = {
  versao: 1,
  encargos: [
    { nome: "Patronal", percentual: 20 },
    { nome: "RAT", percentual: 2 },
  ],
  fgtsPercentual: 8,
  provisoes: { decimoTerceiroFracao: 1 / 12, feriasFracao: 1 / 12, tercoFeriasFracao: 1 / 3, encargosSobreProvisoes: true },
  valeTransporteDescontoPercentual: 6,
};
const ZERO: Entradas = {
  salario: 0,
  horaExtra: 0,
  adicionalNoturno: 0,
  insalubridadePericulosidade: 0,
  valeTransporte: 0,
  valeRefeicao: 0,
  planoDeSaude: 0,
  outrosBeneficios: 0,
};
const ENTRADAS: Entradas = { ...ZERO, salario: 300000, horaExtra: 10000, valeTransporte: 22000, valeRefeicao: 50000 };

const linhas = (r: ReturnType<typeof calcularCusto>) => r.linhas.map((l) => [l.grupo, l.nome, l.centavos]);

describe("custo do funcionário: cada linha [F1A]", () => {
  it("remuneração, encargos, FGTS, provisões e benefícios, em centavos", () => {
    const r = calcularCusto(ENTRADAS, FICTICIA);
    expect(linhas(r)).toEqual([
      ["remuneracao", "Salário", 300000],
      ["remuneracao", "Hora extra (média)", 10000],
      ["encargos", "Patronal", 62000],
      ["encargos", "RAT", 6200],
      ["encargos", "FGTS", 24800],
      ["provisoes", "13º salário", 25833],
      ["provisoes", "Férias", 25833],
      ["provisoes", "1/3 de férias", 8611],
      ["provisoes", "Patronal sobre provisões", 12056],
      ["provisoes", "RAT sobre provisões", 1206],
      ["provisoes", "FGTS sobre provisões", 4822],
      ["beneficios", "Vale-transporte (menos o desconto)", 4000],
      ["beneficios", "Vale-refeição / alimentação", 50000],
    ]);
    expect(r.porGrupo).toEqual({ remuneracao: 310000, encargos: 93000, provisoes: 78361, beneficios: 54000 });
    expect(r.mensal).toBe(535361);
    expect(r.anual).toBe(535361 * 12);
    expect(r.multiplicador).toBe("1.78");
  });

  it("cada adicional e benefício entra na sua linha, e os adicionais entram na base dos encargos", () => {
    const r = calcularCusto(
      { ...ZERO, salario: 100000, adicionalNoturno: 2000, insalubridadePericulosidade: 3000, planoDeSaude: 40000, outrosBeneficios: 5000 },
      { ...FICTICIA, provisoes: { ...FICTICIA.provisoes, encargosSobreProvisoes: false } },
    );
    const por = Object.fromEntries(r.linhas.map((l) => [l.nome, l.centavos]));
    expect(por["Adicional noturno"]).toBe(2000);
    expect(por["Insalubridade / periculosidade"]).toBe(3000);
    expect(por["Plano de saúde"]).toBe(40000);
    expect(por["Outros benefícios"]).toBe(5000);
    expect(por.Patronal).toBe(21000);
    expect(por.FGTS).toBe(8400);
    expect(por["Vale-transporte (menos o desconto)"]).toBeUndefined();
    expect(r.linhas.some((l) => l.nome.endsWith("sobre provisões"))).toBe(false);
  });

  it("o desconto do vale-transporte é sobre o salário e não deixa a linha negativa", () => {
    const r = calcularCusto({ ...ZERO, salario: 300000, horaExtra: 50000, valeTransporte: 10000 }, FICTICIA);
    const vt = r.linhas.find((l) => l.nome.startsWith("Vale-transporte"));
    expect(vt?.centavos).toBe(0);
    const r2 = calcularCusto({ ...ZERO, salario: 100000, horaExtra: 50000, valeTransporte: 10000 }, FICTICIA);
    expect(r2.linhas.find((l) => l.nome.startsWith("Vale-transporte"))?.centavos).toBe(4000);
  });

  it("os totais somam as linhas arredondadas: arredondar só no fim daria 1 centavo a mais", () => {
    const semSobre = { ...FICTICIA, provisoes: { ...FICTICIA.provisoes, encargosSobreProvisoes: false } };
    const r = calcularCusto({ ...ZERO, salario: 310000 }, semSobre);
    const provisoes = r.linhas.filter((l) => l.grupo === "provisoes").map((l) => l.centavos);
    expect(provisoes).toEqual([25833, 25833, 8611]);
    expect(r.porGrupo.provisoes).toBe(60277);
    // A conta sem arredondar por linha: 60277,77… → 60278.
    expect(Math.round(310000 / 12 + 310000 / 12 + 310000 / 12 / 3)).toBe(60278);
    expect(r.mensal).toBe(r.linhas.reduce((t, l) => t + l.centavos, 0));
  });

  it("arredonda meio para cima, sem tropeçar no ponto flutuante", () => {
    expect(arredondar(0.5)).toBe(1);
    expect(arredondar(2.5)).toBe(3);
    expect(arredondar(2.4999)).toBe(2);
    expect(arredondar(100.5 - 1e-12)).toBe(101);
    expect(arredondar(7)).toBe(7);
  });
});

describe("a tabela decide a conta [F1A]", () => {
  it("mudar uma alíquota muda o resultado", () => {
    const base = calcularCusto(ENTRADAS, FICTICIA);
    const fgts9 = calcularCusto(ENTRADAS, { ...FICTICIA, fgtsPercentual: 9 });
    expect(fgts9.linhas.find((l) => l.nome === "FGTS")?.centavos).toBe(27900);
    expect(fgts9.mensal).toBeGreaterThan(base.mensal);
    const semRat = calcularCusto(ENTRADAS, { ...FICTICIA, encargos: [FICTICIA.encargos[0]] });
    expect(semRat.linhas.some((l) => l.nome.startsWith("RAT"))).toBe(false);
    expect(semRat.mensal).toBe(base.mensal - 6200 - 1206);
  });

  it("tabela vazia ou incompleta não calcula e diz o que falta", () => {
    const vazia = TABELA_VAZIA as unknown as Aliquotas;
    expect(faltaNaTabela(vazia)).toEqual([
      "FGTS",
      "fração do 13º",
      "fração de férias",
      "fração do terço de férias",
      "desconto do vale-transporte",
    ]);
    expect(() => calcularCusto(ENTRADAS, vazia)).toThrow(/Tabela incompleta/);
    const semPercentual = { ...FICTICIA, encargos: [{ nome: "Terceiros", percentual: null }] };
    expect(faltaNaTabela(semPercentual)).toEqual(["percentual de Terceiros"]);
    expect(() => calcularCusto(ENTRADAS, semPercentual)).toThrow(/percentual de Terceiros/);
    expect(faltaNaTabela(FICTICIA)).toEqual([]);
  });

  it("a tabela que o servidor aceita é a que a tela lê", () => {
    expect(validarAliquotas(FICTICIA)).toEqual({ ok: true, aliquotas: FICTICIA });
    expect(validarAliquotas(TABELA_VAZIA).ok).toBe(true);
  });

  it("valor negativo ou com fração de centavo não entra na conta", () => {
    expect(() => calcularCusto({ ...ENTRADAS, salario: -1 }, FICTICIA)).toThrow(/salario/);
    expect(() => calcularCusto({ ...ENTRADAS, valeRefeicao: 10.5 }, FICTICIA)).toThrow(/valeRefeicao/);
  });

  it("os avisos dizem o que a spec manda", () => {
    expect(AVISO_DE_APOIO).toBe("Modelo de apoio. Revise com seu contador/advogado antes de usar.");
    expect(AVISO_A_VALIDAR).toContain("A VALIDAR JURIDICAMENTE");
  });
});

describe("valores digitados [F1A]", () => {
  it("lê reais no formato brasileiro e recusa o resto", () => {
    expect(centavosDoTexto("1.234,56")).toBe(123456);
    expect(centavosDoTexto("1234,5")).toBe(123450);
    expect(centavosDoTexto("R$ 10")).toBe(1000);
    expect(centavosDoTexto("  ")).toBe(0);
    expect(centavosDoTexto("1,234")).toBeNull();
    expect(centavosDoTexto("12.34")).toBeNull();
    expect(centavosDoTexto("-5")).toBeNull();
    expect(centavosDoTexto("abc")).toBeNull();
  });

  it("mostra centavos como reais", () => {
    expect(reais(123456)).toBe("R$ 1.234,56");
    expect(reais(5)).toBe("R$ 0,05");
    expect(reais(100000000)).toBe("R$ 1.000.000,00");
  });
});
