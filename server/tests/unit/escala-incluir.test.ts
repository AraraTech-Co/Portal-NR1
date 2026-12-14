import { describe, expect, it } from "vitest";
import type { HolidayCalendar } from "../../src/helper/business-days";
import { diaTexto, type Padrao, type PessoaDaGrade } from "../../src/helper/escala";
import { gerarGrade5x2, type Padrao5x2, type Regra5x2DaPessoa } from "../../src/helper/escala-5x2-gerar";
import { celulasDaNova, comALinhaDela, conferirEntrada, defasagemDaNova, validarInclusao, type CelulaNaGrade } from "../../src/helper/escala-incluir";
import { entradaSugerida, hojeLocal, problemaDaEntrada } from "../../../client/src/lib/escala-incluir";

/** Incluir pessoa na escala: o pedido, o dia de entrada, a defasagem e as células só dela. [5x2-4C] */

const SEM_FERIADO: HolidayCalendar = { goodFriday: false, corpusChristi: false, extraDates: [], recurringDays: [] };
const dia = (s: string) => new Date(`${s}T00:00:00Z`);
const T1 = { nome: "T1", entrada: "08:00", saida: "17:24", almocoMinutos: 60, almocos: ["12:00", "13:00"] };
const regra = (r: Partial<Regra5x2DaPessoa> = {}): Regra5x2DaPessoa => ({
  funcao: "caixa",
  temFicha: true,
  domingo: "FIXED_OFF",
  folgaFixa: null,
  complementares: [],
  grupo: null,
  turno: T1,
  cargaSemanal: null,
  ...r,
});
const padrao5x2 = (pessoas: Record<string, Regra5x2DaPessoa>, ancora: string | null = "2026-12-13"): Padrao5x2 => ({
  nome: "5x2 pelas regras de folga",
  tipo: "FIVE_TWO",
  diasDaSemana: [],
  ciclo: null,
  minutosPorDia: null,
  ancora,
  pessoas,
});
const gente = (id: string, extra: Partial<PessoaDaGrade> = {}): PessoaDaGrade => ({ profileId: id, defasagem: 0, desligadoEm: null, ...extra });
const naGrade = (celulas: ReturnType<typeof gerarGrade5x2>): CelulaNaGrade[] => celulas.map((c) => ({ profileId: c.profileId, dia: c.dia, tipo: c.tipo, inicio: c.inicio, intervalo: c.intervalo, almoco: c.almoco }));
const comum = { mes: "2027-01", calendario: SEM_FERIADO, afastamentos: [], trabalhaFeriado: true };

describe("o pedido de inclusão [5x2-4C]", () => {
  it("aceita pessoa, dia e defasagem; recusa o resto", () => {
    expect(validarInclusao({ pessoa: "a", entra_em: "2027-01-15" })).toEqual({ pessoa: "a", entraEm: dia("2027-01-15"), defasagem: null });
    expect(validarInclusao({ pessoa: "a", entra_em: "2027-01-15", defasagem: 0 }).defasagem).toBe(0);
    for (const ruim of [null, [], {}, { pessoa: "a" }, { entra_em: "2027-01-15" }, { pessoa: "", entra_em: "2027-01-15" }, { pessoa: "x".repeat(65), entra_em: "2027-01-15" }, { pessoa: "a", entra_em: "15/01/2027" }, { pessoa: "a", entra_em: "2027-02-30" }, { pessoa: "a", entra_em: "2027-01-15", defasagem: 1.5 }, { pessoa: "a", entra_em: "2027-01-15", outro: 1 }]) {
      expect(() => validarInclusao(ruim), JSON.stringify(ruim)).toThrow();
    }
  });

  it("o dia é do mês, do primeiro ao último, e não é antes da admissão", () => {
    for (const ok of ["2027-01-01", "2027-01-31"]) expect(() => conferirEntrada("2027-01", dia(ok), null)).not.toThrow();
    for (const fora of ["2026-12-31", "2027-02-01"]) expect(() => conferirEntrada("2027-01", dia(fora), null)).toThrow("não é do mês");
    expect(() => conferirEntrada("2027-01", dia("2027-01-10"), dia("2027-01-10"))).not.toThrow();
    expect(() => conferirEntrada("2027-01", dia("2027-01-09"), dia("2027-01-10"))).toThrow("antes da admissão");
  });

  it("defasagem: a pedida, dentro do ciclo, ou a posição com menos gente", () => {
    expect(defasagemDaNova(1, [0, 0], 2)).toBe(1);
    expect(defasagemDaNova(0, [0, 0], 2)).toBe(0);
    for (const fora of [-1, 2]) expect(() => defasagemDaNova(fora, [], 2)).toThrow("de 0 a 1");
    expect(defasagemDaNova(null, [0, 1, 0], 2)).toBe(1);
    expect(defasagemDaNova(null, [0, 1, 2], 4)).toBe(3);
    expect(defasagemDaNova(null, [0, 1], 2)).toBe(0);
    expect(defasagemDaNova(null, [0, 0, 0], 1)).toBe(0);
  });
});

describe("as células da pessoa nova [5x2-4C]", () => {
  it("padrão em ciclo: só ela, do dia de entrada em diante, na defasagem dela", () => {
    const p: Padrao = { nome: "12x36", tipo: "CYCLE", diasDaSemana: [], ciclo: "TF", minutosPorDia: 720 };
    const c = celulasDaNova({ ...comum, padrao: p, membros: [gente("ana")], nova: gente("bia", { defasagem: 1, admitidoEm: dia("2027-01-30") }), naGrade: [] });
    const outra = celulasDaNova({ ...comum, padrao: p, membros: [], nova: gente("bia", { defasagem: 0, admitidoEm: dia("2027-01-30") }), naGrade: [] });
    expect(c.map((x) => [x.profileId, diaTexto(x.dia)])).toEqual([["bia", "2027-01-30"], ["bia", "2027-01-31"]]);
    expect(c.map((x) => x.tipo)).toEqual(outra.map((x) => x.tipo).reverse());
  });

  it("5x2: só ela, com as folgas que Gerar de novo daria, mesmo com dia sem célula dos outros", () => {
    const p = padrao5x2({ ana: regra(), rui: regra(), bia: regra() });
    const membros = [gente("ana"), gente("rui")];
    const todos = gerarGrade5x2({ ...comum, padrao: p, pessoas: [...membros, gente("bia", { admitidoEm: dia("2027-01-12") })] });
    const grade = naGrade(gerarGrade5x2({ ...comum, padrao: p, pessoas: membros })).filter((c) => diaTexto(c.dia) !== "2027-01-20");
    const c = celulasDaNova({ ...comum, padrao: p, membros, nova: gente("bia", { admitidoEm: dia("2027-01-12") }), naGrade: grade });
    expect(new Set(c.map((x) => x.profileId))).toEqual(new Set(["bia"]));
    expect(diaTexto(c[0].dia)).toBe("2027-01-12");
    expect(c).toHaveLength(20);
    const dela = todos.filter((x) => x.profileId === "bia");
    expect(c.map((x) => [diaTexto(x.dia), x.tipo])).toEqual(dela.map((x) => [diaTexto(x.dia), x.tipo]));
    // As folgas dela não caem todas no dia da Ana: a conta é com todos, e ela vem por último.
    const sozinha = gerarGrade5x2({ ...comum, padrao: p, pessoas: [gente("bia")] }).filter((x) => x.dia.getTime() >= dia("2027-01-12").getTime());
    expect(c.map((x) => x.tipo)).not.toEqual(sozinha.map((x) => x.tipo));
  });

  it("o almoço olha o que está na grade, e não o dia em que o outro já não estava", () => {
    const p = padrao5x2({ ana: regra({ folgaFixa: 6 }), bia: regra({ folgaFixa: 6 }) });
    const naHora = (almoco: string): CelulaNaGrade[] => [{ profileId: "ana", dia: dia("2027-01-13"), tipo: "WORK", inicio: "08:00", intervalo: 60, almoco }];
    const almoco = (grade: CelulaNaGrade[], ana = gente("ana")) =>
      celulasDaNova({ ...comum, padrao: p, membros: [ana], nova: gente("bia"), naGrade: grade }).find((c) => diaTexto(c.dia) === "2027-01-13") as { almoco: string };
    expect(almoco(naHora("12:00")).almoco).toBe("13:00");
    expect(almoco(naHora("13:00")).almoco).toBe("12:00");
    const livre = almoco([]).almoco;
    expect(almoco(naHora(livre), gente("ana", { desligadoEm: dia("2027-01-12") })).almoco).toBe(livre);
  });

  it("o cadastro congelado ganha só a linha dela; os outros e o domingo de referência ficam", () => {
    const congelado = padrao5x2({ ana: regra({ cargaSemanal: 2520 }) }, "2026-12-13");
    const agora = padrao5x2({ ana: regra({ cargaSemanal: 1 }), bia: regra({ grupo: "B" }) }, "2026-12-20");
    const r = comALinhaDela(congelado, agora, "bia");
    expect(r).toEqual(padrao5x2({ ana: regra({ cargaSemanal: 2520 }), bia: regra({ grupo: "B" }) }, "2026-12-13"));
    expect(Object.keys(congelado.pessoas)).toEqual(["ana"]);
  });
});

describe("o formulário [5x2-4C]", () => {
  it("sugere hoje no mês em andamento, o dia 1 nos outros e a admissão quando é depois", () => {
    expect(entradaSugerida("2027-01", "2027-01-31", "2027-01-14", null)).toBe("2027-01-14");
    expect(entradaSugerida("2027-01", "2027-01-31", "2026-12-14", null)).toBe("2027-01-01");
    expect(entradaSugerida("2027-01", "2027-01-31", "2027-02-14", "2020-05-01")).toBe("2027-01-01");
    expect(entradaSugerida("2027-01", "2027-01-31", "2027-01-14", "2027-01-20")).toBe("2027-01-20");
    expect(entradaSugerida("2027-01", "2027-01-31", "2027-01-14", "2027-01-31")).toBe("2027-01-31");
    expect(entradaSugerida("2027-01", "2027-01-31", "2027-01-14", "2027-02-01")).toBeNull();
    expect(hojeLocal(new Date(2027, 0, 5, 23, 59))).toBe("2027-01-05");
  });

  it("diz o que está errado no dia", () => {
    expect(problemaDaEntrada("", "2027-01", null)).toContain("Escolha o dia");
    expect(problemaDaEntrada("2027-02-01", "2027-01", null)).toContain("mês da escala");
    expect(problemaDaEntrada("2027-01-09", "2027-01", "2027-01-10")).toContain("10/01");
    expect(problemaDaEntrada("2027-01-10", "2027-01", "2027-01-10")).toBeNull();
  });
});
