import { describe, expect, it } from "vitest";
import type { HolidayCalendar } from "../../src/helper/business-days";
import { Recusa } from "../../src/helper/checklist-de-desligamento";
import {
  avaliarGrade,
  chaveDaCelula,
  defasagens,
  diasDoMes,
  gerarGrade,
  minutosDoDia,
  modPositivo,
  posicaoNoCiclo,
  validarCelulas,
  validarPadrao,
  validarPedidoDeEscala,
  validarRegras,
  type CelulaDaGrade,
  type Padrao,
  type Regras,
  type TipoDeDia,
} from "../../src/helper/escala";

/**
 * Gerador de escalas, a parte pura: a grade de cada padrão, o ciclo que
 * continua no mês seguinte, feriados, afastamentos, precedência, os dias
 * depois do desligamento, os minutos e os alertas, e a validação que recusa
 * sem gravar. Fevereiro de 2027 começa numa segunda; a Sexta-feira Santa de
 * 2027 é 26/03. As grades esperadas foram calculadas à parte, fora deste
 * código. [F2] [E4] [E5] [E6]
 */

const LETRA: Record<TipoDeDia, string> = { WORK: "T", OFF: "F", HOLIDAY: "H", HOLIDAY_WORKED: "W", COMP_OFF: "C", LEAVE: "A" };
const SEM_FERIADO: HolidayCalendar = { goodFriday: false, corpusChristi: false, extraDates: [], recurringDays: [] };
const dia = (s: string) => new Date(`${s}T00:00:00Z`);
const semanal = (dias: number[], minutos: number | null = null): Padrao => ({ nome: "S", tipo: "WEEKLY", diasDaSemana: dias, ciclo: null, minutosPorDia: minutos });
const ciclo = (c: string, minutos: number | null = null): Padrao => ({ nome: "C", tipo: "CYCLE", diasDaSemana: [], ciclo: c, minutosPorDia: minutos });

/** A linha de uma pessoa, uma letra por dia; "." para dia sem célula. */
function linha(mes: string, celulas: { profileId: string; dia: Date; tipo: TipoDeDia }[], pessoa = "p1") {
  const por = new Map(celulas.filter((c) => c.profileId === pessoa).map((c) => [c.dia.getTime(), c.tipo]));
  return diasDoMes(mes)
    .map((d) => (por.has(d.getTime()) ? LETRA[por.get(d.getTime())!] : "."))
    .join("");
}

function grade(mes: string, padrao: Padrao, extra: Partial<Parameters<typeof gerarGrade>[0]> = {}) {
  return gerarGrade({
    mes,
    padrao,
    pessoas: [{ profileId: "p1", defasagem: 0, desligadoEm: null }],
    calendario: SEM_FERIADO,
    afastamentos: [],
    trabalhaFeriado: false,
    ...extra,
  });
}

describe("padrões [F2]", () => {
  it("5x2 de segunda a sexta", () => {
    expect(linha("2027-02", grade("2027-02", semanal([1, 2, 3, 4, 5])))).toBe("TTTTTFF".repeat(4));
  });

  it("6x1, 12x36 e 4x2, com defasagens, em fevereiro e março", () => {
    const casos: [string, number, string, string][] = [
      ["TTTTTTF", 0, "TTFTTTTTTFTTTTTTFTTTTTTFTTTT", "TTFTTTTTTFTTTTTTFTTTTTTFTTTTTTF"],
      ["TTTTTTF", 1, "TFTTTTTTFTTTTTTFTTTTTTFTTTTT", "TFTTTTTTFTTTTTTFTTTTTTFTTTTTTFT"],
      ["TTTTTTF", 3, "TTTTTTFTTTTTTFTTTTTTFTTTTTTF", "TTTTTTFTTTTTTFTTTTTTFTTTTTTFTTT"],
      ["TF", 0, "TFTFTFTFTFTFTFTFTFTFTFTFTFTF", "TFTFTFTFTFTFTFTFTFTFTFTFTFTFTFT"],
      ["TF", 1, "FTFTFTFTFTFTFTFTFTFTFTFTFTFT", "FTFTFTFTFTFTFTFTFTFTFTFTFTFTFTF"],
      ["TTTTFF", 0, "TTTTFFTTTTFFTTTTFFTTTTFFTTTT", "FFTTTTFFTTTTFFTTTTFFTTTTFFTTTTF"],
      ["TTTTFF", 3, "TFFTTTTFFTTTTFFTTTTFFTTTTFFT", "TTTFFTTTTFFTTTTFFTTTTFFTTTTFFTT"],
    ];
    for (const [c, off, fev, mar] of casos) {
      const pessoas = [{ profileId: "p1", defasagem: off, desligadoEm: null }];
      expect(linha("2027-02", grade("2027-02", ciclo(c), { pessoas })), `${c}/${off} fev`).toBe(fev);
      expect(linha("2027-03", grade("2027-03", ciclo(c), { pessoas })), `${c}/${off} mar`).toBe(mar);
      // O ciclo continua de fevereiro para março sem quebra.
      const junto = fev + mar;
      for (let i = 0; i + c.length < junto.length; i++) expect(junto[i], `${c}/${off} posição ${i}`).toBe(junto[i + c.length]);
    }
  });

  it("a defasagem desloca o ciclo de cada pessoa", () => {
    const pessoas = [0, 1, 2].map((o) => ({ profileId: `p${o}`, defasagem: o, desligadoEm: null }));
    const g = grade("2027-02", ciclo("TTF"), { pessoas });
    const [l0, l1, l2] = ["p0", "p1", "p2"].map((x) => linha("2027-02", g, x));
    // Defasagem 1 = o ciclo da defasagem 0 adiantado um dia.
    for (let i = 0; i < 27; i++) {
      expect(l1[i], `dia ${i + 1}`).toBe(l0[i + 1]);
      expect(l2[i], `dia ${i + 1}`).toBe(l1[i + 1]);
    }
    expect(new Set([l0.slice(0, 3), l1.slice(0, 3), l2.slice(0, 3)]).size).toBe(3);
  });

  it("mod positivo: datas antes de 1970 e números negativos dão posição de 0 a tamanho − 1", () => {
    expect(modPositivo(-1, 7)).toBe(6);
    expect(modPositivo(-7, 7)).toBe(0);
    expect(modPositivo(-8, 7)).toBe(6);
    expect(posicaoNoCiclo(dia("1969-12-31"), 0, 7)).toBe(6);
    expect(posicaoNoCiclo(dia("1969-12-25"), 0, 7)).toBe(0);
    for (let d = -400; d < 400; d++) {
      const p = posicaoNoCiclo(new Date(d * 86_400_000), 3, 7);
      expect(p >= 0 && p < 7 && Number.isInteger(p), `dia ${d}`).toBe(true);
    }
  });
});

describe("feriados, afastamentos e precedência [F2] [E3] [E4]", () => {
  const MARCO_5X2 = "TTTTTFF".repeat(4) + "TTT";

  it("feriado nacional, da empresa, recorrente e a Sexta-feira Santa, com e sem trabalho em feriado", () => {
    const cal: HolidayCalendar = { goodFriday: true, corpusChristi: false, extraDates: ["2027-03-19", "2027-03-20"], recurringDays: ["03-10"] };
    const esperado = (h: string) => {
      const l = MARCO_5X2.split("");
      for (const d of [10, 19, 26]) l[d - 1] = h;
      return l.join(""); // 20/03 é sábado: continua folga
    };
    expect(linha("2027-03", grade("2027-03", semanal([1, 2, 3, 4, 5]), { calendario: cal }))).toBe(esperado("H"));
    expect(linha("2027-03", grade("2027-03", semanal([1, 2, 3, 4, 5]), { calendario: cal, trabalhaFeriado: true }))).toBe(esperado("W"));
    // Sexta-feira Santa desligada na filial: 26/03 é dia comum.
    const semSanta = { ...cal, goodFriday: false };
    expect(linha("2027-03", grade("2027-03", semanal([1, 2, 3, 4, 5]), { calendario: semSanta }))[25]).toBe("T");
  });

  it("feriado nacional fixo: 01/05 no sábado continua folga, 21/04 na quarta vira feriado", () => {
    const l = linha("2027-04", grade("2027-04", semanal([1, 2, 3, 4, 5])));
    expect(l[20]).toBe("H");
    const maio = linha("2027-05", grade("2027-05", semanal([1, 2, 3, 4, 5])));
    expect(maio[0]).toBe("F");
  });

  it("afastamento que toca o mês só nas pontas vira A, sem tipo; os outros dias seguem o padrão", () => {
    const afastamentos = [
      { profileId: "p1", inicio: dia("2027-01-25"), fim: dia("2027-02-02") },
      { profileId: "p1", inicio: dia("2027-02-27"), fim: dia("2027-03-05") },
      { profileId: "outra", inicio: dia("2027-02-10"), fim: dia("2027-02-12") },
    ];
    const g = grade("2027-02", semanal([1, 2, 3, 4, 5]), { afastamentos });
    expect(linha("2027-02", g)).toBe("AATTTFF" + "TTTTTFF".repeat(2) + "TTTTTAA");
    expect(g.every((c) => Object.keys(c).sort().join() === "dia,profileId,tipo")).toBe(true);
  });

  it("precedência: afastamento vence feriado; feriado vence o padrão; manual fica fora da geração", () => {
    const cal: HolidayCalendar = { ...SEM_FERIADO, goodFriday: true };
    const afastamentos = [{ profileId: "p1", inicio: dia("2027-03-26"), fim: dia("2027-03-26") }];
    const manuais = new Set([chaveDaCelula("p1", dia("2027-03-01"))]);
    const l = linha("2027-03", grade("2027-03", semanal([1, 2, 3, 4, 5]), { calendario: cal, afastamentos, manuais }));
    expect(l[25]).toBe("A");
    expect(l[0]).toBe(".");
    expect(l.slice(1, 5)).toBe("TTTT");
    // Sem o afastamento, 26/03 é feriado.
    expect(linha("2027-03", grade("2027-03", semanal([1, 2, 3, 4, 5]), { calendario: cal }))[25]).toBe("H");
  });

  it("os dias depois do desligamento ficam sem célula; o próprio dia ainda conta [E4]", () => {
    const pessoas = [{ profileId: "p1", defasagem: 0, desligadoEm: dia("2027-02-10") }];
    const l = linha("2027-02", grade("2027-02", semanal([1, 2, 3, 4, 5]), { pessoas }));
    expect(l).toBe("TTTTTFFTTT" + ".".repeat(18));
  });
});

describe("minutos do dia [E5]", () => {
  it("célula com início e fim usa a duração, atravessando a meia-noite", () => {
    expect(minutosDoDia({ inicio: "22:00", fim: "06:00" }, null)).toBe(480);
    expect(minutosDoDia({ inicio: "08:00", fim: "17:00" }, 300)).toBe(540);
    expect(minutosDoDia({ inicio: "23:59", fim: "00:00" }, null)).toBe(1);
    expect(minutosDoDia({ inicio: "00:01", fim: "00:00" }, null)).toBe(1439);
  });
  it("sem horário, o padrão; sem os dois, null", () => {
    expect(minutosDoDia({ inicio: null, fim: null }, 480)).toBe(480);
    expect(minutosDoDia({ inicio: null, fim: null }, null)).toBe(null);
  });
});

describe("resumo e alertas [F2] [E4] [E5]", () => {
  const SEM: Regras = { maxDiasSeguidos: null, maxDomingosSeguidos: null, maxMinutosNaSemana: null };

  /** Células a partir de uma linha de letras, começando no dia 1 do mês. */
  function celulas(mes: string, letras: string, pessoa = "p1", horario: [string, string] | null = null): CelulaDaGrade[] {
    const tipo = Object.fromEntries(Object.entries(LETRA).map(([k, v]) => [v, k])) as Record<string, TipoDeDia>;
    return diasDoMes(mes)
      .map((d, i) => ({ d, l: letras[i] }))
      .filter((x) => x.l && x.l !== ".")
      .map((x) => ({ profileId: pessoa, dia: x.d, tipo: tipo[x.l!], inicio: horario?.[0] ?? null, fim: horario?.[1] ?? null }));
  }
  const p = (id = "p1", desligadoEm: Date | null = null, outrasEscalas: string[] = []) => ({ profileId: id, defasagem: 0, desligadoEm, outrasEscalas });
  const avaliar = (letras: string, regras: Partial<Regras>, extra: Partial<Parameters<typeof avaliarGrade>[0]> = {}) =>
    avaliarGrade({
      mes: "2027-02",
      pessoas: [p()],
      celulas: celulas("2027-02", letras),
      minutosDoPadrao: null,
      regras: { ...SEM, ...regras },
      coberturaMinima: null,
      ...extra,
    });
  const tipos = (r: ReturnType<typeof avaliarGrade>) => r.alertas.map((a) => a.tipo);

  it("dias seguidos: no limite não avisa, um acima avisa uma vez por sequência", () => {
    const l = "TTTTTTTF" + "TTTTTTTF" + "TTTFTTTT" + "FFFF";
    expect(tipos(avaliar(l, { maxDiasSeguidos: 7 }))).toEqual([]);
    const r = avaliar(l, { maxDiasSeguidos: 6 });
    expect(r.alertas.map((a) => [a.tipo, a.dia])).toEqual([
      ["DIAS_SEGUIDOS", "2027-02-01"],
      ["DIAS_SEGUIDOS", "2027-02-09"],
    ]);
    expect(tipos(avaliar(l, {}))).toEqual([]);
  });

  it("afastamento, folga e dia sem célula interrompem a sequência; feriado trabalhado conta", () => {
    expect(tipos(avaliar("TTTATTT" + "F".repeat(21), { maxDiasSeguidos: 3 }))).toEqual([]);
    expect(tipos(avaliar("TTT.TTT" + "F".repeat(21), { maxDiasSeguidos: 3 }))).toEqual([]);
    expect(tipos(avaliar("TTTWTTT" + "F".repeat(21), { maxDiasSeguidos: 3 }))).toEqual(["DIAS_SEGUIDOS"]);
    expect(tipos(avaliar("TTTHTTT" + "F".repeat(21), { maxDiasSeguidos: 3 }))).toEqual([]);
  });

  it("domingos trabalhados seguidos: 07, 14, 21 e 28/02", () => {
    const todos = "TTTTTTT".repeat(4);
    expect(tipos(avaliar(todos, { maxDomingosSeguidos: 4 }))).toEqual([]);
    expect(avaliar(todos, { maxDomingosSeguidos: 3 }).alertas.map((a) => [a.tipo, a.dia])).toEqual([["DOMINGOS_SEGUIDOS", "2027-02-28"]]);
    // Folga no domingo 14 quebra a sequência.
    const quebra = todos.split("");
    quebra[13] = "F";
    expect(tipos(avaliar(quebra.join(""), { maxDomingosSeguidos: 2 }))).toEqual([]);
    expect(avaliar(quebra.join(""), { maxDomingosSeguidos: 1 }).alertas.map((a) => a.dia)).toEqual(["2027-02-28"]);
    // Maio de 2027 tem cinco domingos (02, 09, 16, 23, 30): duas sequências, um aviso em cada.
    const maio = "T".repeat(31).split("");
    maio[15] = "F";
    const r = avaliarGrade({
      mes: "2027-05",
      pessoas: [p()],
      celulas: celulas("2027-05", maio.join("")),
      minutosDoPadrao: null,
      regras: { ...SEM, maxDomingosSeguidos: 1 },
      coberturaMinima: null,
    });
    expect(r.alertas.map((a) => [a.tipo, a.dia])).toEqual([
      ["DOMINGOS_SEGUIDOS", "2027-05-09"],
      ["DOMINGOS_SEGUIDOS", "2027-05-30"],
    ]);
  });

  it("minutos na semana de domingo a sábado, só os dias do mês; no limite não avisa", () => {
    // 01 a 06/02 (a semana começa em 31/01): cinco dias de 480 = 2400.
    const l = "TTTTTFF" + "F".repeat(21);
    expect(tipos(avaliar(l, { maxMinutosNaSemana: 2400 }, { minutosDoPadrao: 480 }))).toEqual([]);
    const r = avaliar(l, { maxMinutosNaSemana: 2399 }, { minutosDoPadrao: 480 });
    expect(r.alertas.map((a) => [a.tipo, a.dia])).toEqual([["MINUTOS_NA_SEMANA", "2027-02-01"]]);
    // A célula com horário vence o padrão: 22:00–06:00 = 480 por dia.
    const noturno = avaliarGrade({
      mes: "2027-02",
      pessoas: [p()],
      celulas: celulas("2027-02", l, "p1", ["22:00", "06:00"]),
      minutosDoPadrao: 60,
      regras: { ...SEM, maxMinutosNaSemana: 2399 },
      coberturaMinima: null,
    });
    expect(noturno.resumo.por_pessoa[0].minutos).toBe(2400);
    expect(tipos(noturno)).toEqual(["MINUTOS_NA_SEMANA"]);
    // O domingo 07/02 abre a semana de 07 a 13: com 08 a 12, seis dias (2880). Se a semana
    // começasse na segunda, seriam 480 numa e 2400 na outra, sem aviso.
    const domingo = "FFFFFFT" + "TTTTTFF" + "F".repeat(14);
    expect(avaliar(domingo, { maxMinutosNaSemana: 2400 }, { minutosDoPadrao: 480 }).alertas.map((a) => [a.tipo, a.dia])).toEqual([
      ["MINUTOS_NA_SEMANA", "2027-02-07"],
    ]);
  });

  it("sem horas: o alerta diz quantos dias e não calcula; sem regra, nenhum alerta", () => {
    const l = "TTTTTFF" + "F".repeat(21);
    const r = avaliar(l, { maxMinutosNaSemana: 1 });
    expect(r.alertas.map((a) => [a.tipo, a.mensagem.includes("sem horas em 5 dia")])).toEqual([["SEM_HORAS", true]]);
    expect(r.resumo.por_pessoa[0].dias_sem_horas).toBe(5);
    expect(tipos(avaliar(l, {}))).toEqual([]);
  });

  it("cobertura mínima por dia; vazia, nenhum alerta", () => {
    const pessoas = [p("p1"), p("p2")];
    const cel = [...celulas("2027-02", "T".repeat(28), "p1"), ...celulas("2027-02", "F" + "T".repeat(27), "p2")];
    const r = avaliarGrade({ mes: "2027-02", pessoas, celulas: cel, minutosDoPadrao: null, regras: SEM, coberturaMinima: 2 });
    expect(r.alertas.map((a) => [a.tipo, a.dia])).toEqual([["COBERTURA", "2027-02-01"]]);
    expect(r.resumo.por_dia[0]).toEqual({ dia: "2027-02-01", trabalhando: 1 });
    expect(avaliarGrade({ mes: "2027-02", pessoas, celulas: cel, minutosDoPadrao: null, regras: SEM, coberturaMinima: null }).alertas).toEqual([]);
  });

  it("os dias depois do desligamento não contam na cobertura nem no resumo, mesmo com célula sobrando [E4]", () => {
    const pessoas = [p("p1", dia("2027-02-10")), p("p2")];
    const cel = [...celulas("2027-02", "T".repeat(28), "p1"), ...celulas("2027-02", "T".repeat(28), "p2")];
    const r = avaliarGrade({ mes: "2027-02", pessoas, celulas: cel, minutosDoPadrao: 480, regras: SEM, coberturaMinima: 2 });
    expect(r.resumo.por_dia[9].trabalhando).toBe(2);
    expect(r.resumo.por_dia[10].trabalhando).toBe(1);
    expect(r.alertas.filter((a) => a.tipo === "COBERTURA").map((a) => a.dia)).toEqual(
      diasDoMes("2027-02").slice(10).map((d) => d.toISOString().slice(0, 10)),
    );
    expect(r.resumo.por_pessoa[0].minutos).toBe(10 * 480);
    expect(r.resumo.por_pessoa[0].domingos_trabalhados).toBe(1);
  });

  it("folgas contam OFF, HOLIDAY e COMP_OFF, não o afastamento; outra escala do mês avisa", () => {
    const r = avaliarGrade({
      mes: "2027-02",
      pessoas: [p("p1", null, ["Loja 2"])],
      celulas: celulas("2027-02", "FHCATW" + "T".repeat(22)),
      minutosDoPadrao: null,
      regras: SEM,
      coberturaMinima: null,
    });
    expect(r.resumo.por_pessoa[0].folgas).toBe(3);
    // Só trabalho e feriado trabalhado contam na cobertura: F, H, C e A não.
    expect(r.resumo.por_dia.slice(0, 7).map((d) => d.trabalhando)).toEqual([0, 0, 0, 0, 1, 1, 1]);
    expect(r.alertas.map((a) => [a.tipo, a.mensagem])).toEqual([["OUTRA_ESCALA", "Também está na escala Loja 2, do mesmo mês."]]);
  });
});

describe("validação: recusa com mensagem [E6]", () => {
  const recusa = (f: () => unknown) => expect(f).toThrow(Recusa);
  const W = { nome: "P", tipo: "WEEKLY", dias_da_semana: [1, 2, 3, 4, 5] };
  const C = { nome: "P", tipo: "CYCLE", ciclo: "TTTTTTF" };

  it("padrão semanal: de 1 a 7 dias, de 0 a 6, inteiros, sem repetir", () => {
    expect(validarPadrao({ ...W, dias_da_semana: [6, 0] }).diasDaSemana).toEqual([0, 6]);
    expect(validarPadrao({ ...W, dias_da_semana: [0, 1, 2, 3, 4, 5, 6] }).diasDaSemana).toHaveLength(7);
    for (const d of [[], [0, 1, 2, 3, 4, 5, 6, 0], [1, 1], [-1], [7], [1.5], ["1"], "12345", null]) {
      recusa(() => validarPadrao({ ...W, dias_da_semana: d }));
    }
    recusa(() => validarPadrao({ ...W, ciclo: "TF" }));
  });

  it("padrão em ciclo: de 2 a 28 posições, só T e F, com pelo menos uma de cada", () => {
    expect(validarPadrao({ ...C, ciclo: "TF" }).ciclo).toBe("TF");
    expect(validarPadrao({ ...C, ciclo: "T".repeat(27) + "F" }).ciclo).toHaveLength(28);
    for (const c of ["T", "T".repeat(28) + "F", "TTTT", "FFFF", "ttf", "TXF", "T F", "", null, 7]) {
      recusa(() => validarPadrao({ ...C, ciclo: c }));
    }
    recusa(() => validarPadrao({ ...C, dias_da_semana: [1] }));
  });

  it("nome, minutos, ativo, tipo e campo desconhecido", () => {
    expect(validarPadrao({ ...W, nome: "a".repeat(80) }).nome).toHaveLength(80);
    expect(validarPadrao({ ...W, minutos_por_dia: 1440 }).minutosPorDia).toBe(1440);
    expect(validarPadrao({ ...W, minutos_por_dia: null }).minutosPorDia).toBe(null);
    for (const extra of [
      { nome: "a".repeat(81) },
      { nome: "  " },
      { nome: "a\nb" },
      { nome: "a\u0000" },
      { minutos_por_dia: 0 },
      { minutos_por_dia: 1441 },
      { minutos_por_dia: 1.5 },
      { ativo: "sim" },
      { tipo: "MONTHLY" },
      { extra: 1 },
    ]) {
      recusa(() => validarPadrao({ ...W, ...extra }));
    }
  });

  it("regras: as três chaves, cada uma de 1 a 10.000 ou vazia", () => {
    const R = { max_dias_seguidos: 1, max_domingos_seguidos: null, max_minutos_na_semana: 10000 };
    expect(validarRegras(R)).toEqual({ maxDiasSeguidos: 1, maxDomingosSeguidos: null, maxMinutosNaSemana: 10000 });
    recusa(() => validarRegras({}));
    recusa(() => validarRegras({ max_dias_seguidos: 1, max_domingos_seguidos: null }));
    expect(() => validarRegras({ max_dias_seguidos: 1, max_domingos_seguidos: null })).toThrow("Informe max_minutos_na_semana");
    for (const v of [0, 10001, 1.5, "3", -1]) recusa(() => validarRegras({ ...R, max_dias_seguidos: v }));
    recusa(() => validarRegras({ ...R, outro: 1 }));
  });

  it("pedido de escala: pessoas de 1 a 200, ids únicos; mês, filial, padrão e feriado", () => {
    const P = { filial: "f", mes: "2027-02", padrao: "x", trabalha_feriado: false, pessoas: [{ id: "a" }] };
    expect(validarPedidoDeEscala(P).pessoas).toEqual([{ id: "a", defasagem: null }]);
    expect(validarPedidoDeEscala({ ...P, pessoas: Array.from({ length: 200 }, (_, i) => ({ id: `p${i}` })) }).pessoas).toHaveLength(200);
    for (const extra of [
      { pessoas: [] },
      { pessoas: Array.from({ length: 201 }, (_, i) => ({ id: `p${i}` })) },
      { pessoas: [{ id: "a" }, { id: "a" }] },
      { pessoas: [{ id: "a", defasagem: 1.5 }] },
      { pessoas: [{ id: "a", outro: 1 }] },
      { mes: "2027-13" },
      { mes: "2027-2" },
      { mes: "1999-12" },
      { filial: "" },
      { padrao: null },
      { trabalha_feriado: "não" },
      { cobertura_minima: 0 },
      { cobertura_minima: 201 },
      { extra: true },
    ]) {
      recusa(() => validarPedidoDeEscala({ ...P, ...extra }));
    }
  });

  it("defasagem de 0 a tamanho − 1; sem defasagem, i mod tamanho; no semanal só 0", () => {
    expect(defasagens([{ defasagem: 6 }, { defasagem: 0 }], 7)).toEqual([6, 0]);
    expect(defasagens([{ defasagem: null }, { defasagem: null }, { defasagem: null }], 2)).toEqual([0, 1, 0]);
    recusa(() => defasagens([{ defasagem: 7 }], 7));
    recusa(() => defasagens([{ defasagem: -1 }], 7));
    recusa(() => defasagens([{ defasagem: 1 }], 1));
    expect(defasagens([{ defasagem: 0 }], 1)).toEqual([0]);
  });

  it("células: de 1 a 500, pessoa e dia sem repetir, horário HH:MM com os dois ou nenhum", () => {
    const c = { pessoa: "a", dia: "2027-02-01", tipo: "WORK" };
    expect(validarCelulas({ celulas: [c] })).toHaveLength(1);
    expect(validarCelulas({ celulas: [{ ...c, inicio: "22:00", fim: "06:00" }] })[0].fim).toBe("06:00");
    expect(validarCelulas({ celulas: Array.from({ length: 500 }, (_, i) => ({ ...c, pessoa: `p${i}` })) })).toHaveLength(500);
    for (const corpo of [
      { celulas: [] },
      { celulas: Array.from({ length: 501 }, (_, i) => ({ ...c, pessoa: `p${i}` })) },
      { celulas: [c, { ...c, tipo: "OFF" }] },
      { celulas: [{ ...c, dia: "2027-02-29" }] },
      { celulas: [{ ...c, tipo: "FERIAS" }] },
      { celulas: [{ ...c, inicio: "08:00" }] },
      { celulas: [{ ...c, fim: "17:00" }] },
      { celulas: [{ ...c, inicio: "24:00", fim: "06:00" }] },
      { celulas: [{ ...c, inicio: "08:00", fim: "08:00" }] },
      { celulas: [{ ...c, inicio: "8:00", fim: "17:00" }] },
      { celulas: [{ ...c, observacao: "a".repeat(201) }] },
      { celulas: [{ ...c, observacao: "a\u0007" }] },
      { celulas: [{ ...c, outro: 1 }] },
      { celulas: [c], outro: 1 },
    ]) {
      recusa(() => validarCelulas(corpo));
    }
  });
});
