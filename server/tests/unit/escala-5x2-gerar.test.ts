import { describe, expect, it } from "vitest";
import type { HolidayCalendar } from "../../src/helper/business-days";
import { corpoDoAviso, diaTexto, minutosDoDia, validarPedidoDeEscala, type CelulaDaGrade, type PessoaDaGrade } from "../../src/helper/escala";
import {
  alertasDaJornada,
  alertasDoCadastro,
  folgaNoDomingo,
  folgasDaSemana,
  gerarGrade5x2,
  semanasDoMes,
  type Padrao5x2,
  type Regra5x2DaPessoa,
} from "../../src/helper/escala-5x2-gerar";
import { horarioEspecial } from "../../../client/src/lib/escala";
import { avaliarGrade, diasSeguidos } from "../../src/helper/escala";

/** Escala 5x2, geração: domingo A/B, folga fixa, complementar, horário do turno e alertas. [5x2-2] */

const SEM_FERIADO: HolidayCalendar = { goodFriday: false, corpusChristi: false, extraDates: [], recurringDays: [] };
const ANCORA = "2026-12-13";
const T1 = { nome: "T1", entrada: "08:00", saida: "17:24", almocoMinutos: 60 };
const T4 = { nome: "T4", entrada: "13:00", saida: "22:24", almocoMinutos: 60 };

const regra = (r: Partial<Regra5x2DaPessoa> = {}): Regra5x2DaPessoa => ({
  funcao: "caixa",
  temFicha: true,
  domingo: "ALTERNATE",
  folgaFixa: null,
  complementares: [],
  grupo: "A",
  turno: T1,
  cargaSemanal: null,
  ...r,
});
const padrao = (pessoas: Record<string, Regra5x2DaPessoa>, ancora: string | null = ANCORA): Padrao5x2 => ({
  nome: "5x2 pelas regras de folga",
  tipo: "FIVE_TWO",
  diasDaSemana: [],
  ciclo: null,
  minutosPorDia: null,
  ancora,
  pessoas,
});
const dia = (s: string) => new Date(`${s}T00:00:00Z`);
const pessoas = (...ids: string[]): PessoaDaGrade[] => ids.map((profileId) => ({ profileId, defasagem: 0, desligadoEm: null }));
const gerar = (mes: string, p: Padrao5x2, extra: Partial<Parameters<typeof gerarGrade5x2>[0]> = {}) =>
  gerarGrade5x2({ mes, padrao: p, pessoas: pessoas(...Object.keys(p.pessoas)), calendario: SEM_FERIADO, afastamentos: [], trabalhaFeriado: false, ...extra });
const tipoEm = (celulas: { profileId: string; dia: Date; tipo: string }[], id: string, d: string) =>
  celulas.find((c) => c.profileId === id && diaTexto(c.dia) === d)?.tipo;

describe("domingo A/B pela âncora [5x2-2]", () => {
  it("o grupo A folga em 13/12/2026, o B no domingo seguinte, e a conta não recomeça no ano", () => {
    const a = regra({ grupo: "A" });
    const b = regra({ grupo: "B" });
    const domingos = ["2026-12-06", "2026-12-13", "2026-12-20", "2026-12-27", "2027-01-03"];
    expect(domingos.map((d) => folgaNoDomingo(a, ANCORA, dia(d)))).toEqual([false, true, false, true, false]);
    expect(domingos.map((d) => folgaNoDomingo(b, ANCORA, dia(d)))).toEqual([true, false, true, false, true]);
  });

  it("sem âncora ou sem grupo, quem alterna folga todo domingo; 'trabalha' nunca folga", () => {
    expect(folgaNoDomingo(regra(), null, dia("2026-12-20"))).toBe(true);
    expect(folgaNoDomingo(regra({ grupo: null }), ANCORA, dia("2026-12-20"))).toBe(true);
    expect(folgaNoDomingo(regra({ grupo: null }), ANCORA, dia("2026-12-13"))).toBe(true);
    expect(folgaNoDomingo(regra({ grupo: null }), ANCORA, dia("2026-12-27"))).toBe(true);
    expect(folgaNoDomingo(regra({ domingo: "WORKS" }), ANCORA, dia("2026-12-13"))).toBe(false);
    expect(folgaNoDomingo(regra({ domingo: "FIXED_OFF" }), ANCORA, dia("2026-12-20"))).toBe(true);
    expect(folgaNoDomingo(regra({ domingo: null }), ANCORA, dia("2026-12-20"))).toBe(true);
  });
});

describe("duas folgas por semana [5x2-2]", () => {
  it("toda semana inteira do mês tem exatamente duas folgas por pessoa, e a fixa é sempre uma delas", () => {
    const p = padrao({
      ana: regra({ grupo: "A", folgaFixa: 3 }),
      bia: regra({ grupo: "B", complementares: [2, 4] }),
      caio: regra({ domingo: "WORKS", folgaFixa: 1 }),
      davi: regra({ domingo: "FIXED_OFF", folgaFixa: null, complementares: [5] }),
    });
    const celulas = gerar("2027-02", p);
    // Fevereiro de 2027 começa numa segunda: as semanas inteiras no mês são as de 07, 14 e 21.
    const inteiras = semanasDoMes("2027-02").filter((s) => s >= dia("2027-02-01") && s.getTime() + 6 * 86_400_000 <= dia("2027-02-28").getTime());
    expect(inteiras.map(diaTexto)).toEqual(["2027-02-07", "2027-02-14", "2027-02-21"]);
    for (const id of Object.keys(p.pessoas)) {
      for (const s of inteiras) {
        const folgas = celulas.filter((c) => c.profileId === id && c.tipo === "OFF" && c.dia >= s && c.dia.getTime() < s.getTime() + 7 * 86_400_000);
        expect(folgas.length, `${id} na semana de ${diaTexto(s)}`).toBe(2);
      }
    }
    expect(celulas.filter((c) => c.profileId === "ana" && c.dia.getUTCDay() === 3).every((c) => c.tipo === "OFF")).toBe(true);
    // A folga complementar só cai nos dias permitidos.
    const bia = celulas.filter((c) => c.profileId === "bia" && c.tipo === "OFF" && c.dia.getUTCDay() !== 0).map((c) => c.dia.getUTCDay());
    expect(new Set(bia)).toEqual(new Set([2, 4].filter((d) => bia.includes(d))));
    expect(bia.every((d) => [2, 4].includes(d))).toBe(true);
    // Quem trabalha domingo folga na fixa e mais um dia.
    expect(celulas.filter((c) => c.profileId === "caio" && c.dia.getUTCDay() === 0).every((c) => c.tipo === "WORK")).toBe(true);
    // Folga todo domingo + um dia permitido.
    expect(celulas.filter((c) => c.profileId === "davi" && c.tipo === "OFF").every((c) => [0, 5].includes(c.dia.getUTCDay()))).toBe(true);
  });

  it("duas pessoas da mesma função com a mesma regra não folgam no mesmo dia da semana", () => {
    const p = padrao({ x: regra({ grupo: null, domingo: "WORKS" }), y: regra({ grupo: null, domingo: "WORKS" }) });
    const f = folgasDaSemana(dia("2027-02-07"), ["x", "y"], p);
    const x = [...f.get("x")!.dias];
    const y = [...f.get("y")!.dias];
    expect(x).toHaveLength(2);
    expect(y).toHaveLength(2);
    expect(x.filter((d) => y.includes(d))).toEqual([]);
  });

  it("o equilíbrio é primeiro dentro da função: a segunda pessoa da função evita o dia da primeira, mesmo com outra função lá", () => {
    const p = padrao({
      x: regra({ funcao: "caixa", domingo: "WORKS", grupo: null, complementares: [1, 2, 3, 4] }),
      y: regra({ funcao: "acougue", domingo: "WORKS", grupo: null, complementares: [1, 2, 3, 4] }),
      w: regra({ funcao: "acougue", domingo: "WORKS", grupo: null, complementares: [1, 2, 3, 4] }),
      z: regra({ funcao: "caixa", domingo: "WORKS", grupo: null, complementares: [1, 2, 3, 4] }),
    });
    const f = folgasDaSemana(dia("2027-02-07"), ["x", "y", "w", "z"], p);
    const de = (id: string) => [...f.get(id)!.dias].sort();
    expect(de("x").filter((d) => de("z").includes(d))).toEqual([]);
    expect(de("y").filter((d) => de("w").includes(d))).toEqual([]);
  });

  it("a complementar nunca cai na fixa; sem dia permitido sobrando, a semana fica curta e o alerta diz", () => {
    const p = padrao({ z: regra({ domingo: "WORKS", folgaFixa: 2, complementares: [2] }) });
    const f = folgasDaSemana(dia("2027-02-07"), ["z"], p);
    expect([...f.get("z")!.dias]).toEqual([2]);
    expect(f.get("z")!.faltou).toBe(1);
    expect(alertasDoCadastro("2027-02", ["z"], p).map((a) => a.tipo)).toEqual(["FOLGA_INSUFICIENTE"]);
  });

  it("a semana que atravessa o mês sai igual gerando dezembro e janeiro", () => {
    const p = padrao({
      a: regra({ grupo: "A" }),
      b: regra({ grupo: "B" }),
      c: regra({ grupo: "A", folgaFixa: 4 }),
    });
    const dez = gerar("2026-12", p);
    const jan = gerar("2027-01", p);
    for (const id of ["a", "b", "c"]) {
      // Semana de 27/12/2026 a 02/01/2027.
      const daSemana = (cs: typeof dez) => cs.filter((c) => c.profileId === id && c.dia >= dia("2026-12-27") && c.dia <= dia("2027-01-02") && c.tipo === "OFF");
      const folgasNaSemana = [...daSemana(dez), ...daSemana(jan)].map((c) => c.dia.getUTCDay()).sort();
      expect(folgasNaSemana, id).toHaveLength(2);
    }
  });
});

describe("precedência e horário do turno [5x2-2]", () => {
  it("ausência vence a folga, feriado fica feriado, e o dia de trabalho leva o turno e o almoço", () => {
    const p = padrao({ ana: regra({ grupo: "A" }), beto: regra({ grupo: "B", turno: null }) });
    const afastamentos = [{ profileId: "ana", inicio: dia("2026-12-12"), fim: dia("2026-12-14") }];
    const celulas = gerar("2026-12", p, { afastamentos });
    expect(tipoEm(celulas, "ana", "2026-12-13")).toBe("LEAVE"); // seria folga do grupo A
    expect(tipoEm(celulas, "ana", "2026-12-14")).toBe("LEAVE");
    expect(tipoEm(celulas, "beto", "2026-12-25")).toMatch(/^(HOLIDAY|OFF)$/);
    const trabalho = celulas.find((c) => c.profileId === "ana" && c.tipo === "WORK")!;
    expect(trabalho).toMatchObject({ inicio: "08:00", fim: "17:24", intervalo: 60 });
    const semTurno = celulas.find((c) => c.profileId === "beto" && c.tipo === "WORK")!;
    expect(semTurno).toMatchObject({ inicio: null, fim: null, intervalo: null });
    expect(celulas.filter((c) => c.tipo !== "WORK" && c.tipo !== "HOLIDAY_WORKED").every((c) => c.inicio === null)).toBe(true);
  });

  it("com 'trabalha em feriado', o feriado em dia de trabalho é feriado trabalhado com horário", () => {
    const p = padrao({ caio: regra({ domingo: "WORKS", folgaFixa: 1, complementares: [2] }) });
    const celulas = gerar("2026-12", p, { trabalhaFeriado: true });
    expect(celulas.find((c) => c.profileId === "caio" && diaTexto(c.dia) === "2026-12-25")).toMatchObject({
      tipo: "HOLIDAY_WORKED",
      inicio: "08:00",
    });
  });

  it("célula manual e dia depois do desligamento não são gerados", () => {
    const p = padrao({ ana: regra() });
    const celulas = gerarGrade5x2({
      mes: "2026-12",
      padrao: p,
      pessoas: [{ profileId: "ana", defasagem: 0, desligadoEm: dia("2026-12-20") }],
      calendario: SEM_FERIADO,
      afastamentos: [],
      trabalhaFeriado: false,
      manuais: new Set(["ana|2026-12-02"]),
    });
    expect(celulas.some((c) => c.dia > dia("2026-12-20"))).toBe(false);
    expect(celulas).toHaveLength(19);
  });

  it("as horas do dia são a presença menos o almoço guardado na célula", () => {
    expect(minutosDoDia({ inicio: "08:00", fim: "17:24", intervalo: 60 }, null)).toBe(504);
    expect(minutosDoDia({ inicio: "08:00", fim: "17:24" }, null)).toBe(564);
    expect(minutosDoDia({ inicio: "22:00", fim: "06:00", intervalo: 60 }, null)).toBe(420);
  });
});

describe("alertas do cadastro [5x2-2]", () => {
  it("sem ficha, sem regra, sem turno, sem grupo e sem âncora: cada um diz o que a escala fez no lugar", () => {
    const p = padrao(
      {
        semFicha: regra({ temFicha: false, turno: null, grupo: null, domingo: "FIXED_OFF" }),
        semRegra: regra({ domingo: null }),
        semGrupo: regra({ grupo: null, folgaFixa: 2 }),
      },
      null,
    );
    const tipos = alertasDoCadastro("2027-02", Object.keys(p.pessoas), p).map((a) => `${a.pessoa ?? "-"}:${a.tipo}`);
    expect(tipos).toEqual([
      "semFicha:SEM_FICHA",
      "semFicha:SEM_TURNO",
      "semRegra:SEM_REGRA",
      "semGrupo:SEM_GRUPO",
      "-:SEM_ANCORA",
    ]);
  });

  it("o cadastro completo não dá alerta", () => {
    const p = padrao({ ana: regra({ folgaFixa: 3 }) });
    expect(alertasDoCadastro("2027-02", ["ana"], p)).toEqual([]);
  });
});

describe("jornada que atravessa o mês [5x2-2]", () => {
  const celula = (id: string, d: string, tipo: string, t: typeof T1 | null = T1): CelulaDaGrade => ({
    profileId: id,
    dia: dia(d),
    tipo: tipo as CelulaDaGrade["tipo"],
    inicio: tipo === "WORK" && t ? t.entrada : null,
    fim: tipo === "WORK" && t ? t.saida : null,
    intervalo: tipo === "WORK" && t ? t.almocoMinutos : null,
  });
  // 48 h de descanso semanal: uma folga no meio da semana não chega, duas seguidas chegam.
  const jornada = { descansoEntreJornadas: 660, descansoSemanal: 2880 };

  it("fechamento seguido de abertura dá descanso curto, inclusive na virada do mês", () => {
    const celulas = [celula("ana", "2027-01-01", "WORK", T1), celula("ana", "2027-01-02", "OFF")];
    const vizinhas = [celula("ana", "2026-12-31", "WORK", T4)];
    const sem = alertasDaJornada({ mes: "2027-01", pessoas: pessoas("ana"), celulas, vizinhas: [], jornada, cargaSemanal: () => null });
    const com = alertasDaJornada({ mes: "2027-01", pessoas: pessoas("ana"), celulas, vizinhas, jornada, cargaSemanal: () => null });
    expect(sem.filter((a) => a.tipo === "DESCANSO_ENTRE_JORNADAS")).toEqual([]);
    expect(com.filter((a) => a.tipo === "DESCANSO_ENTRE_JORNADAS")).toEqual([
      expect.objectContaining({ pessoa: "ana", dia: "2027-01-01", mensagem: "01/01: 576 minutos de descanso desde a jornada anterior, abaixo de 660." }),
    ]);
  });

  it("a jornada que começa no mês seguinte não dá aviso neste mês", () => {
    const celulas = [celula("ana", "2026-12-31", "WORK", T4)];
    const vizinhas = [celula("ana", "2027-01-01", "WORK", T1)];
    const a = alertasDaJornada({ mes: "2026-12", pessoas: pessoas("ana"), celulas, vizinhas, jornada, cargaSemanal: () => null });
    expect(a.filter((x) => x.tipo === "DESCANSO_ENTRE_JORNADAS")).toEqual([]);
  });

  it("descanso semanal e carga da semana: a semana completa é julgada; sem limite, nada", () => {
    const semana = ["2027-02-07", "2027-02-08", "2027-02-09", "2027-02-10", "2027-02-11", "2027-02-12", "2027-02-13"];
    // Trabalha seis dias e folga um no meio: o maior descanso fica em 38 h 36 min.
    const celulas = semana.map((d, i) => celula("ana", d, i === 3 ? "OFF" : "WORK"));
    // Os dias 6 e 14 são do mesmo mês: entram como células da escala, não como vizinhas.
    celulas.push(celula("ana", "2027-02-06", "WORK"), celula("ana", "2027-02-14", "WORK"));
    const vizinhas: CelulaDaGrade[] = [];
    const a = alertasDaJornada({ mes: "2027-02", pessoas: pessoas("ana"), celulas, vizinhas, jornada, cargaSemanal: () => 44 * 60 - 20 });
    expect(a.filter((x) => x.dia === "2027-02-07").map((x) => x.tipo)).toEqual(["DESCANSO_SEMANAL", "CARGA_SEMANAL"]);
    expect(a.find((x) => x.tipo === "CARGA_SEMANAL")!.mensagem).toBe("Semana de 07/02: 3024 minutos trabalhados, acima da carga da ficha (2620).");
    const nada = alertasDaJornada({
      mes: "2027-02",
      pessoas: pessoas("ana"),
      celulas,
      vizinhas,
      jornada: { descansoEntreJornadas: null, descansoSemanal: null },
      cargaSemanal: () => null,
    });
    expect(nada).toEqual([]);
  });

  it("duas folgas seguidas dão o descanso semanal; a semana sem célula em algum dia não é julgada", () => {
    const semana = ["2027-02-07", "2027-02-08", "2027-02-09", "2027-02-10", "2027-02-11", "2027-02-12", "2027-02-13"];
    const celulas = semana.map((d, i) => celula("ana", d, i === 0 || i === 1 ? "OFF" : "WORK"));
    // Os dias 6 e 14 são do mesmo mês: entram como células da escala, não como vizinhas.
    celulas.push(celula("ana", "2027-02-06", "WORK"), celula("ana", "2027-02-14", "WORK"));
    const vizinhas: CelulaDaGrade[] = [];
    const ok = alertasDaJornada({ mes: "2027-02", pessoas: pessoas("ana"), celulas, vizinhas, jornada, cargaSemanal: () => null });
    expect(ok.filter((x) => x.tipo === "DESCANSO_SEMANAL")).toEqual([]);
    const incompleta = celulas.filter((c) => diaTexto(c.dia) !== "2027-02-10").map((c, i) => (i === 0 || i === 1 ? { ...c, tipo: "WORK" as const, inicio: "08:00", fim: "17:24" } : c));
    const r = alertasDaJornada({ mes: "2027-02", pessoas: pessoas("ana"), celulas: incompleta, vizinhas, jornada, cargaSemanal: () => 1 });
    expect(r.filter((x) => x.dia === "2027-02-07" && x.tipo !== "DESCANSO_ENTRE_JORNADAS")).toEqual([]);
  });

  it("dias seguidos contam as escalas vizinhas, e o aviso diz isso", () => {
    const novembro = ["2026-11-26", "2026-11-27", "2026-11-28", "2026-11-29", "2026-11-30"].map((d) => celula("ana", d, "WORK"));
    const dezembro = ["2026-12-01", "2026-12-02", "2026-12-03"].map((d) => celula("ana", d, "WORK")).concat([celula("ana", "2026-12-04", "OFF")]);
    const p = pessoas("ana")[0];
    expect(diasSeguidos({ mes: "2026-12", pessoa: p, celulas: dezembro, vizinhas: [], max: 6 })).toEqual([]);
    expect(diasSeguidos({ mes: "2026-12", pessoa: p, celulas: dezembro, vizinhas: novembro, max: 6 })).toEqual([
      {
        tipo: "DIAS_SEGUIDOS",
        pessoa: "ana",
        dia: "2026-11-26",
        mensagem: "Mais de 6 dias seguidos de trabalho a partir de 26/11 (contando as escalas dos meses vizinhos).",
      },
    ]);
    // A sequência toda no mês vizinho não é deste mês.
    expect(diasSeguidos({ mes: "2026-12", pessoa: p, celulas: [celula("ana", "2026-12-01", "OFF")], vizinhas: novembro, max: 3 })).toEqual([]);
    // Pela avaliação da grade, o mesmo.
    const regras = { maxDiasSeguidos: 6, maxDomingosSeguidos: null, maxMinutosNaSemana: null };
    const av = avaliarGrade({ mes: "2026-12", pessoas: [p], celulas: dezembro, minutosDoPadrao: null, regras, coberturaMinima: null, vizinhas: novembro });
    expect(av.alertas.map((x) => x.tipo)).toEqual(["DIAS_SEGUIDOS"]);
  });
});

describe("aviso, impressão e pedido [5x2-2]", () => {
  it("o aviso diz o turno uma vez e só o horário diferente vira horário especial", () => {
    const corpo = corpoDoAviso({
      mes: "2026-12",
      filial: "Loja",
      setor: null,
      padrao: "5x2 pelas regras de folga",
      pessoas: [{ profileId: "ana", nome: "Ana", desligadoEm: null }],
      celulas: [
        { profileId: "ana", dia: dia("2026-12-01"), tipo: "WORK", inicio: "08:00", fim: "17:24" },
        { profileId: "ana", dia: dia("2026-12-02"), tipo: "WORK", inicio: "10:00", fim: "19:24" },
        { profileId: "ana", dia: dia("2026-12-13"), tipo: "OFF", inicio: null, fim: null },
      ],
      turnos: { ana: { entrada: "08:00", saida: "17:24" } },
    });
    expect(corpo).toContain("- **Ana**: turno 08:00–17:24; folga 13; horário especial 02 (10:00–19:24).");
  });

  it("na impressão, o asterisco é só o horário diferente do turno da 5x2; nos outros padrões, todo horário", () => {
    const p = { tipo: "FIVE_TWO", pessoas: { ana: { turno: { entrada: "08:00", saida: "17:24" } } } };
    expect(horarioEspecial({ pessoa: "ana", inicio: "08:00", fim: "17:24" }, p)).toBe(false);
    expect(horarioEspecial({ pessoa: "ana", inicio: "09:00", fim: "17:24" }, p)).toBe(true);
    expect(horarioEspecial({ pessoa: "ana", inicio: null, fim: null }, p)).toBe(false);
    expect(horarioEspecial({ pessoa: "ana", inicio: "08:00", fim: "17:24" }, { tipo: "WEEKLY" })).toBe(true);
  });

  it("o pedido da 5x2 vai sem padrão; padrão junto ou geração desconhecida são recusados", () => {
    const base = { filial: "f", mes: "2026-12", pessoas: [{ id: "p", defasagem: null }], trabalha_feriado: false };
    expect(validarPedidoDeEscala({ ...base, geracao: "5X2" })).toMatchObject({ padrao: null, geracao: "5X2" });
    expect(validarPedidoDeEscala({ ...base, padrao: "x" })).toMatchObject({ padrao: "x", geracao: null });
    expect(() => validarPedidoDeEscala({ ...base, geracao: "5X2", padrao: "x" })).toThrow("A 5x2 pelas regras de folga não usa padrão.");
    expect(() => validarPedidoDeEscala({ ...base, geracao: "6X1" })).toThrow("Geração inválida");
    expect(() => validarPedidoDeEscala(base)).toThrow("Escolha o padrão.");
  });
});
