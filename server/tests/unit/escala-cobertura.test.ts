import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { HolidayCalendar } from "../../src/helper/business-days";
import { cobertura, type FaixaDaLoja, type PessoaDaLoja } from "../../src/helper/escala-cobertura";
import { almocoCabe, validarFaixa, validarFicha, validarMinimos, validarTurno } from "../../src/helper/escala-5x2";
import { alertasDoCadastro, gerarGrade5x2, marcarAlmocos, type CelulaGerada5x2, type Padrao5x2, type Regra5x2DaPessoa } from "../../src/helper/escala-5x2-gerar";
import { avaliarGrade, corpoDoAviso, diaTexto, gerarGrade, validarCelulas, type CelulaDaGrade, type PessoaDaGrade } from "../../src/helper/escala";

import { avisosDaCobertura, diasDaFaixa, horariosDoTexto, listaDeNomes, mudancasDosMinimos } from "../../../client/src/lib/escala-cobertura";

/** Cobertura da loja: faixas, mínimos, almoço em turmas e admissão. [5x2-3] */

const TODOS = [0, 1, 2, 3, 4, 5, 6];
const dia = (s: string) => new Date(`${s}T00:00:00Z`);
// 15/12/2026 é terça.
const TER = "2026-12-15";

const faixa = (inicio: string, fim: string, minimos: Record<string, number>, extra: Partial<FaixaDaLoja> = {}): FaixaDaLoja => ({
  id: `${inicio}-${fim}`,
  nome: "Faixa",
  inicio,
  fim,
  diasDaSemana: TODOS,
  minimos: Object.entries(minimos).map(([funcao, minimo]) => ({ funcao, minimo })),
  ...extra,
});
const gente = (funcao: string, ...ids: string[]): PessoaDaLoja[] => ids.map((profileId) => ({ profileId, funcao, admitidoEm: null, desligadoEm: null }));
const cel = (profileId: string, inicio: string | null, fim: string | null, almoco: string | null = null, extra: Partial<CelulaDaGrade> = {}): CelulaDaGrade => ({
  profileId,
  dia: dia(TER),
  tipo: "WORK",
  inicio,
  fim,
  intervalo: 60,
  almoco,
  ...extra,
});
const resumo = (t: { inicio: string; fim: string; disponiveis: number; faltam: number }[]) => t.map((x) => `${x.inicio}-${x.fim}: ${x.disponiveis}, faltam ${x.faltam}`);

describe("a conta da cobertura [5x2-3]", () => {
  it("AC-06: operadores em almoço ao mesmo tempo, com função, mínimo, disponíveis e horário exato", () => {
    const pessoas = gente("caixa", "a", "b", "c", "d");
    const celulas = [cel("a", "08:00", "17:24", "13:00"), cel("b", "08:00", "17:24", "13:00"), cel("c", "08:00", "17:24", "15:00"), cel("d", "08:00", "17:24", "16:00")];
    const t = cobertura({ faixas: [faixa("12:00", "15:00", { caixa: 4 }, { nome: "Pico" })], pessoas, celulas }).trechosDoDia(dia(TER));
    expect(t).toEqual([{ faixa: "Pico", funcao: "caixa", inicio: "13:00", fim: "14:00", minimo: 4, disponiveis: 2, faltam: 2, noAlmoco: 2 }]);
  });

  it("AC-08: três turmas a partir das 12h, o déficit de cada janela", () => {
    const pessoas = gente("caixa", "a", "b", "c");
    const celulas = [cel("a", "08:00", "17:24", "12:00"), cel("b", "08:00", "17:24", "13:00"), cel("c", "08:00", "17:24", "14:00")];
    const com = (n: number) => cobertura({ faixas: [faixa("08:00", "17:00", { caixa: n })], pessoas, celulas }).trechosDoDia(dia(TER));
    expect(com(2)).toEqual([]);
    expect(resumo(com(3))).toEqual(["12:00-15:00: 2, faltam 1"]);
  });

  it("AC-07: limpeza com dois auxiliares (abertura e intermediário) e com três", () => {
    const faixas = [
      faixa("08:00", "10:00", { limpeza: 1 }, { nome: "Abertura" }),
      faixa("12:00", "13:00", { limpeza: 1 }, { nome: "Intermediário" }),
      faixa("21:00", "22:00", { limpeza: 1 }, { nome: "Fechamento" }),
    ];
    const pessoas = gente("limpeza", "a", "b", "c");
    const dois = [cel("a", "08:00", "17:24", "14:00"), cel("b", "10:00", "19:24", "15:00")];
    expect(cobertura({ faixas, pessoas, celulas: dois }).trechosDoDia(dia(TER)).map((t) => t.faixa)).toEqual(["Fechamento"]);
    expect(cobertura({ faixas, pessoas, celulas: [...dois, cel("c", "13:00", "22:24", "17:00")] }).trechosDoDia(dia(TER))).toEqual([]);
  });

  it("corta na entrada e na saída, não só nas pontas da faixa, e usa o dia da semana da faixa", () => {
    const pessoas = gente("caixa", "a", "b");
    const celulas = [cel("a", "09:00", "18:00", null, { intervalo: 0 }), cel("b", "10:00", "19:00", null, { intervalo: 0 })];
    const c = cobertura({ faixas: [faixa("08:00", "20:00", { caixa: 2 }, { diasDaSemana: [2] })], pessoas, celulas });
    expect(resumo(c.trechosDoDia(dia(TER)))).toEqual(["08:00-09:00: 0, faltam 2", "09:00-10:00: 1, faltam 1", "18:00-19:00: 1, faltam 1", "19:00-20:00: 0, faltam 2"]);
    expect(c.trechosDoDia(dia("2026-12-16"))).toEqual([]);
  });

  it("folga, afastamento da grade e ausência aprovada depois não contam; um afastamento em outra escala também tira", () => {
    const pessoas = gente("caixa", "a", "b", "c", "d");
    const celulas = [
      cel("a", "08:00", "17:00", null, { tipo: "OFF" }),
      cel("b", null, null, null, { tipo: "LEAVE" }),
      cel("b", "08:00", "17:00", null, { intervalo: 0 }),
      cel("c", "08:00", "17:00", null, { intervalo: 0 }),
      cel("d", "08:00", "17:00", null, { intervalo: 0 }),
    ];
    const c = cobertura({ faixas: [faixa("09:00", "10:00", { caixa: 4 })], pessoas, celulas, ausencias: [{ profileId: "c", inicio: dia("2026-12-14"), fim: dia(TER) }] });
    expect(resumo(c.trechosDoDia(dia(TER)))).toEqual(["09:00-10:00: 1, faltam 3"]);
    expect(c.pendencias([dia(TER)]).ausentesNaGrade).toEqual(["c"]);
  });

  it("AC-03: antes da admissão e depois do desligamento não conta; no próprio dia, conta", () => {
    const faixas = [faixa("09:00", "10:00", { caixa: 1 })];
    const celulas = [cel("a", "08:00", "17:00", null, { intervalo: 0 })];
    const com = (p: Partial<PessoaDaLoja>) => cobertura({ faixas, celulas, pessoas: [{ ...gente("caixa", "a")[0], ...p }] }).trechosDoDia(dia(TER)).length;
    expect(com({ admitidoEm: dia("2026-12-16") })).toBe(1);
    expect(com({ admitidoEm: dia(TER) })).toBe(0);
    expect(com({ desligadoEm: dia("2026-12-14") })).toBe(1);
    expect(com({ desligadoEm: dia(TER) })).toBe(0);
  });

  it("o turno que vira a meia-noite conta na madrugada seguinte, com o almoço dele", () => {
    const pessoas = gente("vigia", "a");
    const celulas = [cel("a", "22:00", "06:00", "01:00")];
    const c = cobertura({ faixas: [faixa("00:00", "07:00", { vigia: 1 })], pessoas, celulas });
    expect(resumo(c.trechosDoDia(dia("2026-12-16")))).toEqual(["01:00-02:00: 0, faltam 1", "06:00-07:00: 0, faltam 1"]);
    expect(resumo(c.trechosDoDia(dia(TER)))).toEqual(["00:00-07:00: 0, faltam 1"]);
  });

  it("a pessoa em duas escalas conta uma vez, e o almoço de uma vale para as duas", () => {
    const pessoas = gente("caixa", "a");
    const celulas = [cel("a", "08:00", "17:00", "12:00"), cel("a", "08:00", "17:00", null)];
    const c = cobertura({ faixas: [faixa("11:00", "14:00", { caixa: 2 })], pessoas, celulas });
    expect(resumo(c.trechosDoDia(dia(TER)))).toEqual(["11:00-12:00: 1, faltam 1", "12:00-13:00: 0, faltam 2", "13:00-14:00: 1, faltam 1"]);
  });

  it("diz quem ficou fora da conta, só nas funções com mínimo, e a função que ninguém ocupa", () => {
    const pessoas = [...gente("caixa", "semHora", "semAlmoco", "semPausa", "ok"), ...gente("outra", "x")];
    const celulas = [
      cel("semHora", null, null),
      cel("semAlmoco", "08:00", "17:00", null),
      cel("semPausa", "08:00", "17:00", null, { intervalo: 0 }),
      cel("ok", "08:00", "17:00", "12:00"),
      cel("x", null, null),
    ];
    const c = cobertura({ faixas: [faixa("09:00", "10:00", { caixa: 3, fiscal: 2 })], pessoas, celulas });
    expect(c.pendencias([dia(TER)])).toEqual({ semHorario: ["semHora"], semAlmoco: ["semAlmoco"], ausentesNaGrade: [], semNinguem: ["fiscal"] });
    expect(c.trechosDoDia(dia(TER)).map((t) => t.funcao)).toEqual(["fiscal"]);
    expect(c.alguemTrabalha(dia(TER))).toBe(true);
    expect(c.alguemTrabalha(dia("2026-12-16"))).toBe(false);
  });
});

const SEM_FERIADO: HolidayCalendar = { goodFriday: false, corpusChristi: false, extraDates: [], recurringDays: [] };
const T1 = { nome: "T1", entrada: "08:00", saida: "17:24", almocoMinutos: 60, almocos: ["12:00", "13:00", "14:00"] };
const regra = (r: Partial<Regra5x2DaPessoa> = {}): Regra5x2DaPessoa => ({
  funcao: "caixa",
  temFicha: true,
  domingo: "WORKS",
  folgaFixa: null,
  complementares: [],
  grupo: null,
  turno: T1,
  cargaSemanal: null,
  turma: null,
  ...r,
});
const padrao = (pessoas: Record<string, Regra5x2DaPessoa>): Padrao5x2 => ({ nome: "5x2", tipo: "FIVE_TWO", diasDaSemana: [], ciclo: null, minutosPorDia: null, ancora: null, pessoas });
const gerada = (profileId: string, extra: Partial<CelulaGerada5x2> = {}): CelulaGerada5x2 => ({ profileId, dia: dia(TER), tipo: "WORK", inicio: "08:00", fim: "17:24", intervalo: 60, almoco: null, ...extra });
const almocos = (cs: CelulaGerada5x2[]) => cs.map((c) => c.almoco);

describe("almoço em turmas [5x2-3]", () => {
  it("espalha a função pelos horários e respeita a turma fixa, mesmo de quem vem depois na ordem", () => {
    const p = padrao({ a: regra(), b: regra(), c: regra({ turma: "12:00" }) });
    const r = marcarAlmocos([gerada("a"), gerada("b"), gerada("c")], ["a", "b", "c"], p);
    expect(r[2].almoco).toBe("12:00");
    expect(new Set(almocos(r)).size).toBe(3);
  });

  it("olha primeiro a função: com menos gente no total mas a mesma função, escolhe o outro horário", () => {
    const dois = { ...T1, almocos: ["12:00", "13:00"] };
    const p = padrao({
      a: regra({ turno: dois, turma: "12:00" }),
      x: regra({ turno: dois, funcao: "loja", turma: "13:00" }),
      y: regra({ turno: dois, funcao: "loja", turma: "13:00" }),
      b: regra({ turno: dois }),
    });
    const r = marcarAlmocos([gerada("a"), gerada("x"), gerada("y"), gerada("b")], ["a", "x", "y", "b"], p);
    expect(r[3].almoco).toBe("13:00");
  });

  it("no empate da função, escolhe o horário com menos gente no total", () => {
    const dois = { ...T1, almocos: ["12:00", "13:00"] };
    const p = padrao({ b: regra({ turno: dois }), x: regra({ turno: dois, funcao: "loja", turma: "12:00" }) });
    expect(marcarAlmocos([gerada("b"), gerada("x")], ["b", "x"], p)[0].almoco).toBe("13:00");
  });

  it("horários diferentes que se sobrepõem contam como juntos", () => {
    const p = padrao({ a: regra({ turma: "12:00" }), b: regra({ turno: { ...T1, almocos: ["12:30", "13:00"] } }) });
    expect(marcarAlmocos([gerada("a"), gerada("b")], ["a", "b"], p)[1].almoco).toBe("13:00");
  });

  it("a célula manual entra na conta de quem almoça naquela hora", () => {
    const dois = { ...T1, almocos: ["12:00", "13:00"] };
    const p = padrao({ a: regra({ turno: dois }), m: regra({ turno: dois }) });
    const manual = { profileId: "m", dia: dia(TER), tipo: "WORK" as const, inicio: "08:00", intervalo: 60, almoco: "12:00" };
    expect(marcarAlmocos([gerada("a")], ["a", "m"], p)[0].almoco).toBe("12:00");
    expect(marcarAlmocos([gerada("a")], ["a", "m"], p, [manual])[0].almoco).toBe("13:00");
  });

  it("sem horários no turno, na folga ou sem almoço, nada é marcado; a turma que saiu do turno vira distribuição com aviso", () => {
    const p = padrao({ a: regra({ turno: { ...T1, almocos: [] } }), b: regra(), c: regra({ turma: "11:00" }) });
    const r = marcarAlmocos([gerada("a"), gerada("b", { tipo: "OFF", inicio: null, fim: null, intervalo: null }), gerada("c")], ["a", "b", "c"], p);
    expect(almocos(r).slice(0, 2)).toEqual([null, null]);
    expect(T1.almocos).toContain(r[2].almoco);
    const avisos = alertasDoCadastro("2026-12", ["a", "b", "c"], p).filter((x) => x.tipo === "TURMA_FORA_DO_TURNO");
    expect(avisos.map((x) => x.pessoa)).toEqual(["c"]);
  });

  it("a grade gerada já sai com o almoço, e a escala de antes das turmas continua valendo", () => {
    const pessoas: PessoaDaGrade[] = [{ profileId: "a", defasagem: 0, desligadoEm: null }];
    const gerar = (p: Padrao5x2) => gerarGrade5x2({ mes: "2026-12", padrao: p, pessoas, calendario: SEM_FERIADO, afastamentos: [], trabalhaFeriado: false });
    const trabalho = gerar(padrao({ a: regra({ turma: "13:00" }) })).filter((c) => c.tipo === "WORK");
    expect(trabalho.length).toBeGreaterThan(15);
    expect(trabalho.every((c) => c.almoco === "13:00")).toBe(true);
    const { almocos: _a, ...antigo } = T1;
    expect(gerar(padrao({ a: regra({ turno: antigo }) })).every((c) => c.almoco === null)).toBe(true);
  });
});

describe("data de admissão [5x2-3]", () => {
  const p: PessoaDaGrade = { profileId: "a", defasagem: 0, desligadoEm: null, admitidoEm: dia("2026-12-15") };
  const semana = { nome: "5x2", tipo: "WEEKLY" as const, diasDaSemana: [1, 2, 3, 4, 5], ciclo: null, minutosPorDia: 480 };

  it("a grade começa no dia da admissão, nos dois geradores", () => {
    const comum = { mes: "2026-12", pessoas: [p], calendario: SEM_FERIADO, afastamentos: [], trabalhaFeriado: false };
    expect(diaTexto(gerarGrade({ ...comum, padrao: semana })[0].dia)).toBe("2026-12-15");
    expect(diaTexto(gerarGrade5x2({ ...comum, padrao: padrao({ a: regra() }) })[0].dia)).toBe("2026-12-15");
  });

  it("o resumo não conta os dias de antes, mesmo com célula sobrando", () => {
    const celulas: CelulaDaGrade[] = ["2026-12-14", "2026-12-15"].map((d) => ({ profileId: "a", dia: dia(d), tipo: "WORK", inicio: null, fim: null }));
    const r = avaliarGrade({ mes: "2026-12", pessoas: [p], celulas, minutosDoPadrao: 480, regras: { maxDiasSeguidos: null, maxDomingosSeguidos: null, maxMinutosNaSemana: null }, coberturaMinima: null });
    expect(r.resumo.por_pessoa[0].minutos).toBe(480);
  });

  it("o aviso diz o dia em que a pessoa começa, e quem entra depois do mês não aparece", () => {
    const corpo = corpoDoAviso({
      mes: "2026-12",
      filial: "Loja",
      setor: null,
      padrao: "5x2",
      pessoas: [
        { profileId: "a", nome: "Ana", desligadoEm: null, admitidoEm: dia("2026-12-15") },
        { profileId: "b", nome: "Beto", desligadoEm: null, admitidoEm: dia("2027-01-04") },
        { profileId: "c", nome: "Caio", desligadoEm: null, admitidoEm: dia("2026-12-01") },
      ],
      celulas: [{ profileId: "a", dia: dia("2026-12-10"), tipo: "OFF", inicio: null, fim: null }],
    });
    expect(corpo).toContain("**Ana**: começa no dia 15.");
    expect(corpo).not.toContain("Beto");
    expect(corpo).toContain("**Caio**: trabalho todos os dias do mês.");
  });
});

describe("validação do cadastro [5x2-3]", () => {
  const turno = { nome: "T1", entrada: "08:00", saida: "17:24", almoco_minutos: 60 };
  it("os horários de almoço cabem no turno, sem repetir, e saem na ordem do turno", () => {
    expect(validarTurno(turno).almocoInicios).toEqual([]);
    expect(validarTurno({ ...turno, almoco_inicios: ["14:00", "12:00"] }).almocoInicios).toEqual(["12:00", "14:00"]);
    expect(validarTurno({ nome: "N", entrada: "22:00", saida: "06:00", almoco_minutos: 60, almoco_inicios: ["01:00", "23:30"] }).almocoInicios).toEqual(["23:30", "01:00"]);
    expect(() => validarTurno({ ...turno, almoco_inicios: ["16:30"] })).toThrow("O almoço das 16:30 não cabe no turno.");
    expect(() => validarTurno({ ...turno, almoco_inicios: ["07:30"] })).toThrow("não cabe");
    expect(() => validarTurno({ ...turno, almoco_inicios: ["12:00", "12:00"] })).toThrow("repetido");
    expect(() => validarTurno({ ...turno, almoco_inicios: ["meio-dia"] })).toThrow("HH:MM");
    expect(() => validarTurno({ ...turno, almoco_minutos: 0, almoco_inicios: ["12:00"] })).toThrow("não tem almoço");
    expect(almocoCabe({ entrada: "08:00", saida: "17:24", almocoMinutos: 60 }, "16:24")).toBe(true);
    expect(almocoCabe({ entrada: "08:00", saida: "17:24", almocoMinutos: 60 }, "16:25")).toBe(false);
  });

  it("a turma da ficha é um horário e depende do turno", () => {
    const ficha = { carga_semanal_minutos: null, turno: "t", folga_fixa: null, grupo_domingo: null, restricoes: null, turma_almoco: "12:00" };
    expect(validarFicha(ficha).turmaAlmoco).toBe("12:00");
    expect(() => validarFicha({ ...ficha, turno: null })).toThrow("depende do turno");
    expect(() => validarFicha({ ...ficha, turma_almoco: "12h" })).toThrow("HH:MM");
  });

  it("a faixa termina depois de começar e tem dia da semana", () => {
    const f = { nome: " Abertura  da loja ", inicio: "08:00", fim: "10:00", dias_da_semana: [6, 1] };
    expect(validarFaixa(f)).toEqual({ nome: "Abertura da loja", inicio: "08:00", fim: "10:00", diasDaSemana: [1, 6], ativa: true });
    expect(() => validarFaixa({ ...f, fim: "08:00" })).toThrow("depois do início");
    expect(() => validarFaixa({ ...f, dias_da_semana: [] })).toThrow("ao menos um");
    expect(() => validarFaixa({ ...f, dias_da_semana: [7] })).toThrow("domingo (0)");
    expect(() => validarFaixa({ ...f, nome: "" })).toThrow("Informe o nome da faixa.");
    expect(() => validarFaixa({ ...f, loja: "x" })).toThrow("Campo desconhecido: loja.");
  });

  it("o mínimo vai de 1 para cima ou vazio; zero não existe", () => {
    const m = (minimo: unknown) => validarMinimos({ filial: "f", minimos: [{ faixa: "a", funcao: "b", minimo }] });
    expect(m(null).minimos[0].minimo).toBeNull();
    expect(m(4).minimos[0].minimo).toBe(4);
    expect(() => m(0)).toThrow("inteiro de 1");
    expect(() => m(1.5)).toThrow("inteiro de 1");
    const par = { faixa: "a", funcao: "b", minimo: 1 };
    expect(() => validarMinimos({ filial: "f", minimos: [par, par] })).toThrow("duas vezes");
  });

  it("o almoço da célula depende de dia de trabalho com horário", () => {
    const c = { pessoa: "a", dia: TER, tipo: "WORK", inicio: "08:00", fim: "17:00", observacao: null };
    expect("almoco" in validarCelulas({ celulas: [c] })[0]).toBe(false);
    expect(validarCelulas({ celulas: [{ ...c, almoco: null }] })[0].almoco).toBeNull();
    expect(() => validarCelulas({ celulas: [{ ...c, tipo: "OFF", almoco: "12:00" }] })).toThrow("dia de trabalho");
    expect(() => validarCelulas({ celulas: [{ ...c, inicio: null, fim: null, almoco: "12:00" }] })).toThrow("dia de trabalho");
    expect(() => validarCelulas({ celulas: [{ ...c, almoco: "25:00" }] })).toThrow("HH:MM");
  });
});

describe("a tela da cobertura [5x2-3]", () => {
  it("lê os horários digitados e completa o zero", () => {
    expect(horariosDoTexto("12:00, 13:00;  9:30")).toEqual(["12:00", "13:00", "09:30"]);
    expect(horariosDoTexto("  ")).toEqual([]);
    expect(horariosDoTexto("12:00, 13h")).toBeUndefined();
  });

  it("manda só o mínimo que mudou; vazio apaga; inválido não manda nada", () => {
    const gravados = [{ faixa: "f", funcao: "caixa", minimo: 4 }, { faixa: "f", funcao: "fiscal", minimo: 2 }];
    expect(mudancasDosMinimos(gravados, { "f|caixa": "4", "f|fiscal": "", "f|repositor": "1", "f|outra": "" })).toEqual({
      mudancas: [{ faixa: "f", funcao: "fiscal", minimo: null }, { faixa: "f", funcao: "repositor", minimo: 1 }],
      erro: null,
    });
    for (const ruim of ["0", "-1", "1.5", "201"]) expect(mudancasDosMinimos(gravados, { "f|caixa": ruim, "f|fiscal": "3" }), ruim).toMatchObject({ mudancas: [], erro: expect.stringContaining("1 a 200") });
  });

  it("avisa cada coisa que ficou fora da conta, e nada quando tudo foi conferido", () => {
    const limpo = { funcoes_sem_ninguem: [], funcoes_arquivadas: [], funcoes_repetidas: [], sem_horario: [], sem_almoco: [], ausentes_na_grade: [] };
    expect(avisosDaCobertura(limpo)).toEqual([]);
    const f = [{ funcao: "Fiscal", setor: "Frente" }];
    const cheio = avisosDaCobertura({ funcoes_sem_ninguem: f, funcoes_arquivadas: f, funcoes_repetidas: ["Caixa"], sem_horario: ["Ana"], sem_almoco: ["Beto"], ausentes_na_grade: ["Caio"] });
    expect(cheio).toHaveLength(6);
    expect(cheio[0]).toContain("Fiscal (Frente)");
    expect(diasDaFaixa([0, 1, 2, 3, 4, 5, 6])).toBe("todos os dias");
    expect(diasDaFaixa([1, 6])).toBe("Seg, Sáb");
    expect(listaDeNomes(["a", "b", "c"])).toBe("a, b e c");
    expect(listaDeNomes(["a", "b", "c"], 2)).toBe("a, b e mais 1");
  });
});

/* Hoje todo papel que lê a escala também a grava, então a chamada não distingue as duas guardas: a rota é lida no arquivo. */
describe("guarda das rotas da escala [5x2-3]", () => {
  it("toda rota que grava usa a guarda de gravar, e toda leitura, a de ler", () => {
    const codigo = readFileSync(new URL("../../src/api/hr/ferramentas.route.ts", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const rotas = [...codigo.matchAll(/router\.(get|post|put|patch|delete)\(`\$\{E\}([^`]*)`, (\w+),/g)];
    expect(rotas.filter((r) => r[2].includes("cobertura"))).toHaveLength(5);
    expect(rotas.length).toBe([...codigo.matchAll(/`\$\{E\}/g)].length);
    for (const [, verbo, caminho, guarda] of rotas) expect(guarda, `${verbo} ${caminho}`).toBe(verbo === "get" ? "escLer" : "escGravar");
  });
});
