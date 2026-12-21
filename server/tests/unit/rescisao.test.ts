import { describe, expect, it } from "vitest";
import type { Aliquotas } from "../../../client/src/lib/custo-funcionario";
import {
  anosCompletos,
  calcularRescisao,
  faltaNaTabelaParaRescisao,
  faltaNasRegras,
  lerData,
  somarDias,
  somarMeses,
  ultimoPeriodoCompletoEm,
  type EntradasRescisao,
  type RegrasDeRescisao,
  type TipoDeDesligamento,
} from "../../../client/src/lib/rescisao";
import { REGRAS_VAZIAS, validarRegrasDeRescisao } from "../../src/helper/regras-de-rescisao";

/**
 * A conta da simulação de rescisão (ferramentas de RH, fase 1A-2). Regras e
 * alíquotas fictícias: servem só para conferir a aritmética e o calendário,
 * não são de lei. Cada valor esperado foi feito à mão. [F1A-2]
 */
const tipo = (chave: string, parte: Partial<TipoDeDesligamento> = {}): TipoDeDesligamento => ({
  chave,
  nome: chave,
  avisoIndenizadoFracao: 1,
  avisoProjetaTempo: true,
  decimoTerceiroProporcional: true,
  feriasProporcionais: true,
  feriasVencidas: true,
  multaFgtsPercentual: 40,
  ...parte,
});
const REGRAS: RegrasDeRescisao = {
  versao: 1,
  diasDoMes: 30,
  diasMinimosParaAvo: 15,
  avisoPrevio: { diasBase: 30, diasPorAnoCompleto: 3, diasMaximo: 90 },
  tipos: [
    tipo("sem_justa"),
    tipo("acordo", { avisoIndenizadoFracao: 0.5, multaFgtsPercentual: 20 }),
    tipo("pedido", { avisoIndenizadoFracao: 0, avisoProjetaTempo: false, multaFgtsPercentual: 0 }),
    tipo("justa", {
      avisoIndenizadoFracao: 0,
      avisoProjetaTempo: false,
      decimoTerceiroProporcional: false,
      feriasProporcionais: false,
      multaFgtsPercentual: 0,
    }),
    tipo("sem_projecao", { avisoProjetaTempo: false }),
  ],
};
const ALIQ: Aliquotas = {
  versao: 1,
  encargos: [],
  fgtsPercentual: 8,
  provisoes: { decimoTerceiroFracao: 1 / 12, feriasFracao: 1 / 12, tercoFeriasFracao: 1 / 3, encargosSobreProvisoes: false },
  valeTransporteDescontoPercentual: 6,
};
const BASE: EntradasRescisao = {
  salario: 300000,
  admissao: "2024-03-10",
  desligamento: "2026-06-20",
  tipo: "sem_justa",
  avisoIndenizado: true,
  periodosVencidos: 1,
  saldoFgts: 1000000,
};
const comRegras = (parte: Partial<RegrasDeRescisao>): RegrasDeRescisao => ({ ...REGRAS, ...parte });
const linha = (r: ReturnType<typeof calcularRescisao>, comeco: string) => r.linhas.find((l) => l.nome.startsWith(comeco));
const nomes = (r: ReturnType<typeof calcularRescisao>) => r.linhas.map((l) => l.nome);

describe("rescisão: cada linha [F1A-2]", () => {
  it("dispensa com aviso indenizado: saldo, aviso, 13º, férias, terços, vencidas e multa", () => {
    const r = calcularRescisao(BASE, REGRAS, ALIQ);
    expect(r.anosCompletos).toBe(2);
    expect(r.diasDeAviso).toBe(36);
    expect(r.dataFinal).toBe("2026-07-26");
    expect(r.linhas).toEqual([
      { nome: "Saldo de salário (20 dias)", centavos: 200000 },
      { nome: "Aviso prévio indenizado (36 dias)", centavos: 360000 },
      { nome: "13º proporcional 2026 (7/12)", centavos: 175000 },
      { nome: "Férias proporcionais (5/12)", centavos: 125000 },
      { nome: "1/3 das férias proporcionais", centavos: 41667 },
      { nome: "Férias vencidas (1 período)", centavos: 300000 },
      { nome: "1/3 das férias vencidas", centavos: 100000 },
      { nome: "Multa do FGTS (40%)", centavos: 400000 },
    ]);
    expect(r.total).toBe(1701667);
    expect(r.total).toBe(r.linhas.reduce((t, l) => t + l.centavos, 0));
    expect(r.saldoFgts).toEqual({ centavos: 1000000, estimado: false });
  });

  it("fração 0,5 do aviso e multa de 20%", () => {
    const r = calcularRescisao({ ...BASE, tipo: "acordo" }, REGRAS, ALIQ);
    expect(linha(r, "Aviso prévio indenizado")?.centavos).toBe(180000);
    expect(linha(r, "Multa do FGTS")).toEqual({ nome: "Multa do FGTS (20%)", centavos: 200000 });
  });

  it("aviso trabalhado: linha zerada com a nota, sem projeção", () => {
    const r = calcularRescisao({ ...BASE, avisoIndenizado: false }, REGRAS, ALIQ);
    expect(linha(r, "Aviso prévio")).toEqual({ nome: "Aviso prévio trabalhado", centavos: 0, nota: "pago como salário" });
    expect(r.dataFinal).toBe("2026-06-20");
    expect(linha(r, "13º")?.nome).toBe("13º proporcional 2026 (6/12)");
  });

  it("o aviso projetado muda o avo; sem avisoProjetaTempo, não muda", () => {
    const e = { ...BASE, admissao: "2026-01-01", desligamento: "2026-06-25", periodosVencidos: 0 };
    expect(linha(calcularRescisao(e, REGRAS, ALIQ), "13º")?.nome).toBe("13º proporcional 2026 (7/12)");
    expect(linha(calcularRescisao({ ...e, tipo: "sem_projecao" }, REGRAS, ALIQ), "13º")?.nome).toBe(
      "13º proporcional 2026 (6/12)",
    );
  });

  it("o teto de dias do aviso", () => {
    const r = calcularRescisao({ ...BASE, admissao: "1990-01-01" }, REGRAS, ALIQ);
    expect(r.anosCompletos).toBe(36);
    expect(r.diasDeAviso).toBe(90);
  });

  it("férias vencidas: o número de períodos, e nenhuma linha com 0 períodos", () => {
    const r = calcularRescisao({ ...BASE, periodosVencidos: 2 }, REGRAS, ALIQ);
    expect(linha(r, "Férias vencidas")).toEqual({ nome: "Férias vencidas (2 períodos)", centavos: 600000 });
    expect(linha(r, "1/3 das férias vencidas")?.centavos).toBe(200000);
    expect(nomes(calcularRescisao({ ...BASE, periodosVencidos: 0 }, REGRAS, ALIQ)).some((n) => n.includes("vencidas"))).toBe(
      false,
    );
  });
});

describe("rescisão: calendário [F1A-2]", () => {
  it("somar meses parte da admissão e cai no último dia do mês [R1]", () => {
    expect(somarMeses("2024-01-31", 1)).toBe("2024-02-29");
    expect(somarMeses("2024-01-31", 2)).toBe("2024-03-31");
    expect(somarMeses("2024-01-31", 3)).toBe("2024-04-30");
    expect(somarMeses("2025-01-31", 1)).toBe("2025-02-28");
    expect(somarMeses("2024-01-30", 1)).toBe("2024-02-29");
    expect(somarMeses("2024-01-30", 2)).toBe("2024-03-30");
    expect(somarMeses("2024-02-29", 12)).toBe("2025-02-28");
    expect(somarMeses("2024-11-15", 3)).toBe("2025-02-15");
    expect(somarDias("2026-12-20", 33)).toBe("2027-01-22");
    expect(lerData("2025-02-29")).toBeNull();
    expect(lerData("2024-02-29")).toEqual({ a: 2024, m: 2, d: 29 });
  });

  it("avos das férias contados do dia da admissão: 31/01 e 30/01 passando por fevereiro [R1]", () => {
    const ferias = (admissao: string, desligamento: string) =>
      linha(
        calcularRescisao({ ...BASE, admissao, desligamento, tipo: "pedido", avisoIndenizado: false, periodosVencidos: 0 }, REGRAS, ALIQ),
        "Férias proporcionais",
      )?.nome;
    // 2024 é bissexto: 31/01–28/02 (29 dias), 29/02–30/03 (31), 31/03–13/04 (14, não conta).
    expect(ferias("2024-01-31", "2024-04-13")).toBe("Férias proporcionais (2/12)");
    // 30/01–28/02 (30), 29/02–29/03 (30), 30/03–13/04 (15, conta).
    expect(ferias("2024-01-30", "2024-04-13")).toBe("Férias proporcionais (3/12)");
    // 2025 é comum: 31/01–27/02, 28/02–30/03, 31/03–13/04 (14).
    expect(ferias("2025-01-31", "2025-04-13")).toBe("Férias proporcionais (2/12)");
    // 30/01–27/02, 28/02–29/03, 30/03–13/04 (15).
    expect(ferias("2025-01-30", "2025-04-13")).toBe("Férias proporcionais (3/12)");
  });

  it("admissão em 29/02: aniversário em 28/02 no ano comum, nos anos do aviso e nos avos [R1]", () => {
    expect(anosCompletos("2024-02-29", "2025-02-27")).toBe(0);
    expect(anosCompletos("2024-02-29", "2025-02-28")).toBe(1);
    const e = { ...BASE, admissao: "2024-02-29", tipo: "pedido", avisoIndenizado: false, periodosVencidos: 0 };
    const vespera = calcularRescisao({ ...e, desligamento: "2025-02-27" }, REGRAS, ALIQ);
    expect(vespera.diasDeAviso).toBe(30);
    expect(linha(vespera, "Férias proporcionais")?.nome).toBe("Férias proporcionais (12/12)");
    const aniversario = calcularRescisao({ ...e, desligamento: "2025-02-28" }, REGRAS, ALIQ);
    expect(aniversario.diasDeAviso).toBe(33);
    // Novo período a partir de 28/02/2025: 1 dia, não conta.
    expect(linha(aniversario, "Férias proporcionais")?.nome).toBe("Férias proporcionais (0/12)");
    // 28/02–14/03/2025: 15 dias, conta.
    expect(linha(calcularRescisao({ ...e, desligamento: "2025-03-14" }, REGRAS, ALIQ), "Férias proporcionais")?.nome).toBe(
      "Férias proporcionais (1/12)",
    );
  });

  it("13º com a projeção virando o ano: uma linha por ano [R2]", () => {
    const e = { ...BASE, admissao: "2025-12-01", desligamento: "2026-12-20", periodosVencidos: 0 };
    const r = calcularRescisao(e, REGRAS, ALIQ);
    expect(r.diasDeAviso).toBe(33);
    expect(r.dataFinal).toBe("2027-01-22");
    expect(r.linhas.filter((l) => l.nome.startsWith("13º"))).toEqual([
      { nome: "13º proporcional 2026 (12/12)", centavos: 300000 },
      { nome: "13º proporcional 2027 (1/12)", centavos: 25000 },
    ]);
    const exigente = calcularRescisao(e, comRegras({ diasMinimosParaAvo: 23 }), ALIQ);
    expect(exigente.linhas.filter((l) => l.nome.startsWith("13º"))).toEqual([
      { nome: "13º proporcional 2026 (12/12)", centavos: 300000 },
      { nome: "13º proporcional 2027 (0/12)", centavos: 0, nota: "a projeção do aviso não completa o mínimo de dias no mês" },
    ]);
  });

  it("admissão no mesmo mês: o saldo conta do dia da admissão [R3]", () => {
    const r = calcularRescisao(
      { ...BASE, admissao: "2026-06-10", desligamento: "2026-06-20", tipo: "pedido", avisoIndenizado: false, periodosVencidos: 0 },
      REGRAS,
      ALIQ,
    );
    expect(linha(r, "Saldo")).toEqual({ nome: "Saldo de salário (11 dias)", centavos: 110000 });
    expect(linha(r, "13º")?.nome).toBe("13º proporcional 2026 (0/12)");
    expect(linha(r, "13º")?.nota, "o ano do desligamento com 0 avos não leva a nota da projeção").toBeUndefined();
  });

  it("admissão no mesmo ano: os avos do 13º começam no mês da admissão, com o dia mínimo exato [R3]", () => {
    const e = { ...BASE, admissao: "2026-02-20", desligamento: "2026-06-20", tipo: "pedido", avisoIndenizado: false, periodosVencidos: 0 };
    // Fevereiro tem 9 dias a partir de 20/02: conta com mínimo 9, não com 10.
    expect(linha(calcularRescisao(e, comRegras({ diasMinimosParaAvo: 9 }), ALIQ), "13º")?.nome).toBe("13º proporcional 2026 (5/12)");
    expect(linha(calcularRescisao(e, comRegras({ diasMinimosParaAvo: 10 }), ALIQ), "13º")?.nome).toBe("13º proporcional 2026 (4/12)");
    expect(linha(calcularRescisao(e, REGRAS, ALIQ), "Saldo")?.nome).toBe("Saldo de salário (20 dias)");
  });

  it("o mês das férias termina na véspera do mês seguinte: 30 dias de abril não fazem 31", () => {
    const e = { ...BASE, admissao: "2026-04-01", desligamento: "2026-05-31", tipo: "pedido", avisoIndenizado: false, periodosVencidos: 0 };
    // 01/04–30/04 (30 dias) e 01/05–31/05 (31 dias).
    expect(linha(calcularRescisao(e, comRegras({ diasMinimosParaAvo: 30 }), ALIQ), "Férias proporcionais")?.nome).toBe(
      "Férias proporcionais (2/12)",
    );
    expect(linha(calcularRescisao(e, comRegras({ diasMinimosParaAvo: 31 }), ALIQ), "Férias proporcionais")?.nome).toBe(
      "Férias proporcionais (1/12)",
    );
  });

  it("o último mês das férias com um dia só conta quando o mínimo é 1", () => {
    const e = { ...BASE, admissao: "2026-01-10", desligamento: "2026-02-10", tipo: "pedido", avisoIndenizado: false, periodosVencidos: 0 };
    // 10/01–09/02 e 10/02–10/02 (1 dia).
    expect(linha(calcularRescisao(e, comRegras({ diasMinimosParaAvo: 1 }), ALIQ), "Férias proporcionais")?.nome).toBe(
      "Férias proporcionais (2/12)",
    );
    expect(linha(calcularRescisao(e, comRegras({ diasMinimosParaAvo: 2 }), ALIQ), "Férias proporcionais")?.nome).toBe(
      "Férias proporcionais (1/12)",
    );
  });

  it("o saldo de salário tem teto nos dias do mês: 31 de julho conta 30", () => {
    const r = calcularRescisao({ ...BASE, desligamento: "2026-07-31", avisoIndenizado: false }, REGRAS, ALIQ);
    expect(linha(r, "Saldo")).toEqual({ nome: "Saldo de salário (30 dias)", centavos: 300000 });
  });

  it("admissão depois do desligamento não calcula", () => {
    expect(() => calcularRescisao({ ...BASE, admissao: "2026-06-21" }, REGRAS, ALIQ)).toThrow(/admissão é depois/);
  });
});

describe("rescisão: null, 0 e false [R4]", () => {
  it("multa null não calcula e diz o campo; multa 0 calcula com a linha zerada", () => {
    const semMulta = comRegras({ tipos: [tipo("sem_justa", { nome: "Dispensa X", multaFgtsPercentual: null })] });
    expect(faltaNasRegras(semMulta, "sem_justa")).toEqual(["a multa do FGTS em Dispensa X"]);
    expect(() => calcularRescisao(BASE, semMulta, ALIQ)).toThrow(/a multa do FGTS em Dispensa X/);
    const multaZero = comRegras({ tipos: [tipo("sem_justa", { multaFgtsPercentual: 0 })] });
    expect(linha(calcularRescisao(BASE, multaZero, ALIQ), "Multa")).toEqual({ nome: "Multa do FGTS (0%)", centavos: 0 });
  });

  it("fração do aviso null não calcula; 0 mostra o aviso zerado", () => {
    expect(faltaNasRegras(comRegras({ tipos: [tipo("x", { avisoIndenizadoFracao: null })] }), "x")).toEqual([
      "a fração do aviso indenizado em x",
    ]);
    const zero = calcularRescisao({ ...BASE, tipo: "pedido" }, REGRAS, ALIQ);
    expect(linha(zero, "Aviso prévio indenizado")).toEqual({ nome: "Aviso prévio indenizado (36 dias)", centavos: 0 });
  });

  it("false tira a linha", () => {
    const r = calcularRescisao({ ...BASE, tipo: "justa" }, REGRAS, ALIQ);
    expect(nomes(r).some((n) => n.startsWith("13º"))).toBe(false);
    expect(nomes(r).some((n) => n.startsWith("Férias proporcionais"))).toBe(false);
    expect(nomes(r)).toContain("Férias vencidas (1 período)");
    const semVencidas = comRegras({ tipos: [tipo("sem_justa", { feriasVencidas: false })] });
    expect(nomes(calcularRescisao(BASE, semVencidas, ALIQ)).some((n) => n.includes("vencidas"))).toBe(false);
  });

  it("um null em outro tipo não impede o tipo escolhido; um null geral impede todos", () => {
    const comOutro = comRegras({ tipos: [...REGRAS.tipos, tipo("incompleto", { multaFgtsPercentual: null })] });
    expect(calcularRescisao(BASE, comOutro, ALIQ).total).toBe(1701667);
    const semDias = comRegras({ diasDoMes: null });
    for (const t of REGRAS.tipos) expect(faltaNasRegras(semDias, t.chave)).toEqual(["dias do mês"]);
    expect(() => calcularRescisao(BASE, semDias, ALIQ)).toThrow(/dias do mês/);
    const semAviso = comRegras({ avisoPrevio: { diasBase: 30, diasPorAnoCompleto: null, diasMaximo: null } });
    expect(faltaNasRegras(semAviso, "sem_justa")).toEqual(["dias por ano completo do aviso", "máximo de dias do aviso"]);
  });

  it("as regras vazias que o servidor cria não calculam, e o servidor aceita as regras da tela", () => {
    const vazias = REGRAS_VAZIAS as unknown as RegrasDeRescisao;
    expect(faltaNasRegras(vazias, "qualquer")).toEqual([
      "dias do mês",
      "dias mínimos para o avo",
      "dias base do aviso",
      "dias por ano completo do aviso",
      "máximo de dias do aviso",
      "o tipo de desligamento",
    ]);
    expect(validarRegrasDeRescisao(REGRAS)).toEqual({ ok: true, regras: REGRAS });
  });
});

describe("rescisão: terço, tabela e FGTS [F1A-2]", () => {
  it("o terço é linha própria sobre a base exata: 1.007,4 × 0,34 dá 343, não 342 [R5]", () => {
    const aliq = { ...ALIQ, provisoes: { ...ALIQ.provisoes, feriasFracao: 0.1, tercoFeriasFracao: 0.34 } };
    const r = calcularRescisao(
      { ...BASE, salario: 10074, admissao: "2026-06-01", desligamento: "2026-06-20", tipo: "pedido", avisoIndenizado: false, periodosVencidos: 0 },
      REGRAS,
      aliq,
    );
    expect(linha(r, "Férias proporcionais")).toEqual({ nome: "Férias proporcionais (1/12)", centavos: 1007 });
    expect(linha(r, "1/3 das férias proporcionais")?.centavos).toBe(343);
    expect(Math.floor(1007 * 0.34 + 0.5)).toBe(342);
  });

  it("o terço das férias vencidas lê a fração da tabela: 6.000,02 × 0,34 dá 2.040,01, não o 1/3 de 2.000,01", () => {
    const aliq = { ...ALIQ, provisoes: { ...ALIQ.provisoes, tercoFeriasFracao: 0.34 } };
    const r = calcularRescisao(
      { ...BASE, salario: 300001, tipo: "pedido", avisoIndenizado: false, periodosVencidos: 2 },
      REGRAS,
      aliq,
    );
    expect(linha(r, "Férias vencidas")).toEqual({ nome: "Férias vencidas (2 períodos)", centavos: 600002 });
    // 600002 × 0,34 = 204000,68 → 204001; 600002 ÷ 3 = 200000,67 → 200001.
    expect(linha(r, "1/3 das férias vencidas")).toEqual({ nome: "1/3 das férias vencidas", centavos: 204001 });
  });

  it("tabela de alíquotas sem as frações não calcula; o FGTS só é exigido na estimativa [R6]", () => {
    const semFracoes = { ...ALIQ, provisoes: { ...ALIQ.provisoes, decimoTerceiroFracao: null, tercoFeriasFracao: null } };
    expect(faltaNaTabelaParaRescisao(semFracoes, false)).toEqual(["fração do 13º", "fração do terço de férias"]);
    expect(() => calcularRescisao(BASE, REGRAS, semFracoes)).toThrow(/fração do 13º/);
    const semFgts = { ...ALIQ, fgtsPercentual: null };
    expect(faltaNaTabelaParaRescisao(semFgts, false)).toEqual([]);
    expect(calcularRescisao(BASE, REGRAS, semFgts).total).toBe(1701667);
    expect(faltaNaTabelaParaRescisao(semFgts, true)).toEqual(["FGTS"]);
    expect(() => calcularRescisao({ ...BASE, saldoFgts: null }, REGRAS, semFgts)).toThrow(/FGTS/);
  });

  it("estimativa do FGTS: meses inteiros desde a admissão mais a fração do mês incompleto [R7]", () => {
    // 31/01 → 28/02 → 31/03: 2 meses inteiros; 31/03–13/04 são 14 dias = 14/30.
    const r = calcularRescisao({ ...BASE, admissao: "2026-01-31", desligamento: "2026-04-13", saldoFgts: null }, REGRAS, ALIQ);
    expect(r.saldoFgts).toEqual({ centavos: 59200, estimado: true });
    expect(linha(r, "Multa")?.centavos).toBe(23680);
    // 10/01 a 09/03: 2 meses inteiros, sem fração.
    const exatos = calcularRescisao({ ...BASE, admissao: "2026-01-10", desligamento: "2026-03-09", saldoFgts: null }, REGRAS, ALIQ);
    expect(exatos.saldoFgts.centavos).toBe(48000);
    // Sem projeção do aviso, mesmo com o aviso indenizado.
    expect(exatos.dataFinal).not.toBe("2026-03-09");
    // A fração do mês incompleto tem teto de 1: 31 dias com divisor 28.
    const teto = calcularRescisao(
      { ...BASE, admissao: "2026-01-01", desligamento: "2026-01-30", saldoFgts: null },
      comRegras({ diasDoMes: 28 }),
      ALIQ,
    );
    expect(teto.saldoFgts.centavos).toBe(24000);
  });

  it("valor inválido não entra na conta", () => {
    expect(() => calcularRescisao({ ...BASE, salario: -1 }, REGRAS, ALIQ)).toThrow(/salário/);
    expect(() => calcularRescisao({ ...BASE, saldoFgts: 10.5 }, REGRAS, ALIQ)).toThrow(/FGTS/);
    expect(() => calcularRescisao({ ...BASE, periodosVencidos: 6 }, REGRAS, ALIQ)).toThrow(/Períodos/);
    expect(() => calcularRescisao({ ...BASE, desligamento: "2026-02-30" }, REGRAS, ALIQ)).toThrow(/desligamento inválida/);
    expect(() => calcularRescisao({ ...BASE, tipo: "nao_existe" }, REGRAS, ALIQ)).toThrow(/o tipo de desligamento/);
  });
});

describe("rescisão: férias quando a projeção do aviso passa do aniversário [F1A-2]", () => {
  const ferias = (r: ReturnType<typeof calcularRescisao>) => r.linhas.filter((l) => l.nome.includes("férias proporcionais") || l.nome.startsWith("Férias proporcionais"));
  // Admissão 10/03/2025; desligamento 20/02/2026, antes do primeiro aniversário; aviso de 30 dias.
  const e = { ...BASE, admissao: "2025-03-10", desligamento: "2026-02-20", periodosVencidos: 0 };

  it("aviso trabalhado: 11/12, porque 10/02–20/02 tem 11 dias", () => {
    const r = calcularRescisao({ ...e, avisoIndenizado: false }, REGRAS, ALIQ);
    expect(r.dataFinal).toBe("2026-02-20");
    expect(ferias(r)).toEqual([
      { nome: "Férias proporcionais (11/12)", centavos: 275000 },
      { nome: "1/3 das férias proporcionais", centavos: 91667 },
    ]);
  });

  it("aviso indenizado até 22/03: o período que a projeção completa entra com 12/12, não some", () => {
    const r = calcularRescisao(e, REGRAS, ALIQ);
    expect(r.diasDeAviso).toBe(30);
    expect(r.dataFinal).toBe("2026-03-22");
    // 10/02–09/03 fecha o 12º avo; 10/03–22/03 (13 dias) não conta no período novo.
    expect(ferias(r)).toEqual([
      { nome: "Férias proporcionais (12/12)", centavos: 300000 },
      { nome: "1/3 das férias proporcionais", centavos: 100000 },
    ]);
  });

  it("aviso de 90 dias até 21/05: 12/12 do período fechado mais 2/12 do novo", () => {
    const r = calcularRescisao(e, comRegras({ avisoPrevio: { diasBase: 90, diasPorAnoCompleto: 3, diasMaximo: 90 } }), ALIQ);
    expect(r.dataFinal).toBe("2026-05-21");
    // 10/03–09/04 e 10/04–09/05 contam; 10/05–21/05 (12 dias) não.
    expect(ferias(r)).toEqual([
      { nome: "Férias proporcionais (12/12 + 2/12)", centavos: 350000 },
      { nome: "1/3 das férias proporcionais", centavos: 116667 },
    ]);
  });

  it("o indenizado com projeção nunca paga menos férias que o trabalhado: grade de 2 anos", () => {
    const regras = comRegras({ avisoPrevio: { diasBase: 30, diasPorAnoCompleto: 3, diasMaximo: 90 } });
    let casos = 0;
    let maiores = 0;
    for (let i = 0; i < 730; i += 9) {
      const admissao = somarDias("2024-01-01", i);
      for (let j = 0; j <= 730; j += 7) {
        const desligamento = somarDias(admissao, j);
        const base = { ...BASE, admissao, desligamento, periodosVencidos: 0 };
        const valor = (r: ReturnType<typeof calcularRescisao>) => ferias(r).reduce((t, l) => t + l.centavos, 0);
        const trabalhado = valor(calcularRescisao({ ...base, avisoIndenizado: false }, regras, ALIQ));
        const indenizado = valor(calcularRescisao(base, regras, ALIQ));
        if (indenizado < trabalhado) throw new Error(`${admissao} → ${desligamento}: ${indenizado} < ${trabalhado}`);
        if (indenizado > trabalhado) maiores++;
        casos++;
      }
    }
    expect(casos).toBe(82 * 105);
    expect(maiores).toBeGreaterThan(0);
  });
});

describe("rescisão: desligamento no aniversário da admissão [F1A-2]", () => {
  it("devolve o último dia do último período completo até a véspera do desligamento", () => {
    expect(ultimoPeriodoCompletoEm("2025-03-10", "2026-03-09")).toBeNull();
    expect(ultimoPeriodoCompletoEm("2025-03-10", "2026-03-10")).toBe("2026-03-09");
    expect(ultimoPeriodoCompletoEm("2023-03-10", "2026-06-20")).toBe("2026-03-09");
    expect(ultimoPeriodoCompletoEm("2024-02-29", "2025-02-27")).toBeNull();
    expect(ultimoPeriodoCompletoEm("2024-02-29", "2025-02-28")).toBe("2025-02-27");
    expect(ultimoPeriodoCompletoEm("2026-03-10", "2026-03-10")).toBeNull();
    expect(ultimoPeriodoCompletoEm("2026-03-11", "2026-03-10")).toBeNull();
    expect(ultimoPeriodoCompletoEm("0026-03-10", "2026-03-10")).toBeNull();
    expect(ultimoPeriodoCompletoEm("2025-03-10", "2026-02-30")).toBeNull();
    expect(ultimoPeriodoCompletoEm("2025-03-10", "")).toBeNull();
  });

  it("na véspera o período ainda é proporcional; no aniversário ele sai das proporcionais", () => {
    const e = { ...BASE, admissao: "2025-03-10", avisoIndenizado: false, periodosVencidos: 0 };
    expect(linha(calcularRescisao({ ...e, desligamento: "2026-03-09" }, REGRAS, ALIQ), "Férias proporcionais")?.nome).toBe(
      "Férias proporcionais (12/12)",
    );
    expect(linha(calcularRescisao({ ...e, desligamento: "2026-03-10" }, REGRAS, ALIQ), "Férias proporcionais")?.nome).toBe(
      "Férias proporcionais (0/12)",
    );
  });
});

describe("rescisão: ano antes de 1900 [F1A-2]", () => {
  it("lerData recusa, porque o Date.UTC leria 0026 como 1926", () => {
    expect(lerData("0026-12-04")).toBeNull();
    expect(lerData("0099-01-01")).toBeNull();
    expect(lerData("1899-12-31")).toBeNull();
    expect(lerData("1900-01-01")).toEqual({ a: 1900, m: 1, d: 1 });
    expect(() => calcularRescisao({ ...BASE, admissao: "0026-01-01" }, REGRAS, ALIQ)).toThrow(/admissão inválida/);
    expect(() => calcularRescisao({ ...BASE, desligamento: "0026-12-04" }, REGRAS, ALIQ)).toThrow(/desligamento inválida/);
  });
});
