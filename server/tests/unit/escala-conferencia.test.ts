import { describe, expect, it } from "vitest";
import { conferirEscala, intervalosDeDias, type ParaConferir } from "../../src/helper/escala-conferencia";
import { alertasDaJornada } from "../../src/helper/escala-5x2-gerar";
import { NIVEL_DO_ALERTA } from "../../src/helper/escala-niveis";
import type { CelulaDaGrade, TipoDeDia } from "../../src/helper/escala";
import { conferenciaDaRecusa, limiteEmHoras, podePublicar } from "../../../client/src/lib/escala-publicar";
import type { Conferencia } from "../../../client/src/api/ferramenta-escala";

/** O que impede publicar e o que o RH libera, linha a linha do desenho. Sem banco. [5x2-4A] */

const dia = (d: string) => new Date(`${d}T00:00:00Z`);
const celula = (d: string, tipo: TipoDeDia = "WORK", extra: Partial<CelulaDaGrade> = {}, quem = "ana"): CelulaDaGrade => {
  const trabalho = tipo === "WORK" || tipo === "HOLIDAY_WORKED";
  return { profileId: quem, dia: dia(d), tipo, inicio: trabalho ? "08:00" : null, fim: trabalho ? "17:24" : null, intervalo: trabalho ? 60 : null, almoco: trabalho ? "12:00" : null, ...extra };
};
/** Uma semana inteira de março de 2027, de domingo (07) a sábado (13). */
const semana = (tipos: TipoDeDia[], extra: Partial<CelulaDaGrade> = {}) => tipos.map((t, i) => celula(`2027-03-${String(7 + i).padStart(2, "0")}`, t, t === "WORK" ? extra : {}));
const CINCO: TipoDeDia[] = ["OFF", "WORK", "WORK", "WORK", "WORK", "WORK", "OFF"];
const loja: ParaConferir["loja"] = { temFaixas: true, temMinimos: true, responsavel: "CONFERIDO", semResponsavel: [], faltas: [], funcoesSemNinguem: [], horariosSemFaixa: [], diasSemFaixa: [] };
const base: ParaConferir = {
  escala: "e1",
  mes: "2027-03",
  cincoPorDois: true,
  pessoas: [{ id: "ana", nome: "Ana" }, { id: "beto", nome: "Beto" }],
  celulas: semana(CINCO),
  vizinhas: [],
  ausencias: [],
  alertas: [],
  limitesVazios: [],
  semCarga: [],
  loja,
  rascunhos: [],
};
const conferir = (extra: Partial<ParaConferir> = {}) => conferirEscala({ ...base, ...extra });
const tipos = (c: ReturnType<typeof conferirEscala>) => ({ impede: c.impede.map((g) => g.tipo), libera: c.libera.map((g) => g.tipo) });
const alerta = (tipo: string, pessoa: string | null = "ana") => ({ tipo, pessoa, dia: null, mensagem: `m ${tipo}` });

describe("o que impede e o que libera [5x2-4A]", () => {
  it("sem nada apontado, as duas listas saem vazias", () => {
    const c = conferir();
    expect(tipos(c)).toEqual({ impede: [], libera: [] });
    expect(c.avisos).toEqual([]);
    expect(c.assinatura).toMatch(/^[0-9a-f]{64}$/);
  });

  it("cada alerta da escala tem o seu efeito; na 5x2, os do cadastro que a grade confere saem", () => {
    const IMPEDEM = ["DIAS_SEGUIDOS", "DOMINGOS_SEGUIDOS", "MINUTOS_NA_SEMANA", "CARGA_SEMANAL", "DESCANSO_ENTRE_JORNADAS", "DESCANSO_SEMANAL"];
    const LIBERAM = ["COBERTURA", "OUTRA_ESCALA", "SEM_FICHA", "SEM_REGRA", "SEM_GRUPO", "SEM_ANCORA", "TURMA_FORA_DO_TURNO"];
    const PELA_GRADE = ["SEM_HORAS", "SEM_TURNO", "FOLGA_INSUFICIENTE"];
    // Alerta criado depois, sem decisão, cai aqui: a lista dos níveis tem de bater com a destes três.
    expect(Object.keys(NIVEL_DO_ALERTA).sort()).toEqual([...IMPEDEM, ...LIBERAM, ...PELA_GRADE].sort());
    for (const t of IMPEDEM) expect(tipos(conferir({ alertas: [alerta(t)] })), t).toEqual({ impede: [t], libera: [] });
    for (const t of LIBERAM) expect(tipos(conferir({ alertas: [alerta(t)] })), t).toEqual({ impede: [], libera: [t] });
    for (const t of PELA_GRADE) expect(tipos(conferir({ alertas: [alerta(t)] })), t).toEqual({ impede: [], libera: [] });
    expect(tipos(conferir({ cincoPorDois: false, alertas: [alerta("SEM_HORAS")] }))).toEqual({ impede: [], libera: ["SEM_HORAS"] });
  });

  it("alerta que ninguém classificou impede", () => {
    expect(tipos(conferir({ alertas: [alerta("NOVO")] }))).toEqual({ impede: ["NOVO"], libera: [] });
  });

  it("limite vazio impede só a 5x2", () => {
    const c = conferir({ limitesVazios: ["Descanso semanal", "Minutos na semana"] });
    expect(c.impede).toEqual([{ tipo: "LIMITE_VAZIO", titulo: expect.any(String), itens: [{ pessoa: null, dia: null, mensagem: "Preencha em Padrões e regras: Descanso semanal e Minutos na semana." }] }]);
    expect(tipos(conferir({ cincoPorDois: false, limitesVazios: ["Descanso semanal"] }))).toEqual({ impede: [], libera: [] });
  });

  it("as duas folgas são contadas na grade, com o mês vizinho, e só na 5x2", () => {
    const seis: TipoDeDia[] = ["WORK", "WORK", "WORK", "WORK", "WORK", "WORK", "OFF"];
    const c = conferir({ celulas: semana(seis) });
    expect(c.impede).toEqual([{ tipo: "SEMANA_SEM_FOLGAS", titulo: "Semana sem as duas folgas", itens: [{ pessoa: "Ana", dia: "2027-03-07", mensagem: "Semana de 07/03: 6 dias de trabalho." }] }]);
    expect(tipos(conferir({ cincoPorDois: false, celulas: semana(seis) })).impede).toEqual([]);
    // Ausência e feriado também são dia sem trabalho.
    expect(tipos(conferir({ celulas: semana(["LEAVE", "WORK", "WORK", "WORK", "WORK", "WORK", "HOLIDAY"]) })).impede).toEqual([]);
    // Semana de 28/02 a 06/03: o domingo é da escala de fevereiro.
    const março = ["01", "02", "03", "04", "05"].map((d) => celula(`2027-03-${d}`));
    expect(tipos(conferir({ celulas: março })).impede).toEqual([]);
    expect(tipos(conferir({ celulas: março, vizinhas: [celula("2027-02-28")] })).impede).toEqual(["SEMANA_SEM_FOLGAS"]);
    expect(tipos(conferir({ celulas: março, vizinhas: [celula("2027-02-28", "OFF")] })).impede).toEqual([]);
    expect(tipos(conferir({ celulas: março, vizinhas: [celula("2027-02-28", "WORK", {}, "beto")] })).impede).toEqual([]);
  });

  it("dia de trabalho sem horário impede na 5x2; feriado trabalhado conta, folga não", () => {
    const c = conferir({ celulas: [celula("2027-03-08", "WORK", { inicio: null, fim: null }), celula("2027-03-09", "HOLIDAY_WORKED", { fim: null }), celula("2027-03-10", "OFF")] });
    expect(c.impede.map((g) => [g.tipo, g.itens[0].mensagem])).toEqual([["DIA_SEM_HORARIO", "Sem horário, o descanso não é conferido: 08/03 a 09/03."]]);
    expect(tipos(conferir({ cincoPorDois: false, celulas: [celula("2027-03-08", "WORK", { inicio: null, fim: null })] }))).toEqual({ impede: [], libera: [] });
  });

  it("ausência aprovada em dia de trabalho impede em qualquer padrão, sem dizer o tipo", () => {
    const ausencias = [{ profileId: "ana", inicio: dia("2027-03-12"), fim: dia("2027-03-20") }];
    for (const cincoPorDois of [true, false]) {
      const c = conferir({ cincoPorDois, ausencias });
      expect(c.impede).toEqual([{ tipo: "AUSENTE_TRABALHANDO", titulo: expect.any(String), itens: [{ pessoa: "Ana", dia: null, mensagem: "Ausência aprovada e dia de trabalho na escala: 12/03." }] }]);
    }
    expect(tipos(conferir({ ausencias: [{ ...ausencias[0], profileId: "beto" }] })).impede).toEqual([]);
    expect(tipos(conferir({ ausencias: [{ profileId: "ana", inicio: dia("2027-03-13"), fim: dia("2027-03-14") }] })).impede).toEqual([]); // sábado, folga
  });

  it("almoço sem hora libera; turno sem almoço não aparece", () => {
    expect(conferir({ celulas: semana(CINCO, { almoco: null }) }).libera).toEqual([{ tipo: "SEM_ALMOCO", titulo: expect.any(String), itens: [{ pessoa: "Ana", dia: null, mensagem: "Sem hora de almoço: 08/03 a 12/03." }] }]);
    expect(tipos(conferir({ celulas: semana(CINCO, { almoco: null, intervalo: 0 }) })).libera).toEqual([]);
    expect(tipos(conferir({ celulas: semana(CINCO, { almoco: null, intervalo: null }) })).libera).toEqual(["SEM_ALMOCO"]);
    expect(tipos(conferir({ semCarga: ["beto"] }))).toEqual({ impede: [], libera: ["SEM_CARGA"] });
  });

  it("o responsável impede quando a loja tem faixas; sem faixas, o RH libera como não conferido", () => {
    const com = (x: Partial<ParaConferir["loja"]>) => conferir({ loja: { ...loja, ...x } });
    expect(tipos(com({ responsavel: "NINGUEM_MARCADO" }))).toEqual({ impede: ["SEM_RESPONSAVEL"], libera: [] });
    expect(tipos(com({ responsavel: "FORA_DA_ESCALA" }))).toEqual({ impede: ["SEM_RESPONSAVEL"], libera: [] });
    const buraco = com({ semResponsavel: [{ dia: "2027-03-08", trechos: [{ inicio: "08:00", fim: "09:00", noAlmoco: 0 }, { inicio: "18:00", fim: "22:00", noAlmoco: 0 }] }] });
    expect(buraco.impede[0].itens).toEqual([{ pessoa: null, dia: "2027-03-08", mensagem: "08/03: ninguém autorizado das 08:00 às 09:00 e das 18:00 às 22:00." }]);
    const sem = com({ temFaixas: false, temMinimos: false, responsavel: "NINGUEM_MARCADO" });
    expect(tipos(sem)).toEqual({ impede: [], libera: ["LOJA_SEM_CADASTRO"] });
    expect(sem.libera[0].itens).toHaveLength(1);
  });

  it("a falta de gente e a loja sem mínimo, sem faixa no horário ou no dia saem com justificativa", () => {
    const falta = { dia: "2027-03-08", faixa: "Almoço", funcao: "Caixa", setor: "Frente" };
    const c = conferir({
      loja: {
        ...loja,
        temMinimos: false,
        faltas: [{ ...falta, inicio: "12:00", fim: "13:00", faltam: 2 }, { ...falta, inicio: "13:00", fim: "14:00", faltam: 1 }, { ...falta, dia: "2027-03-09", inicio: "12:00", fim: "13:00", faltam: 1 }],
        funcoesSemNinguem: [{ funcao: "Padeiro", setor: "Padaria" }],
        horariosSemFaixa: [{ inicio: "14:00", fim: "15:00", dias_da_semana: [1, 2] }],
        diasSemFaixa: [0],
      },
    });
    expect(c.impede).toEqual([]);
    expect(Object.fromEntries(c.libera.map((g) => [g.tipo, g.itens.map((i) => i.mensagem)]))).toEqual({
      FALTA_NA_FAIXA: ["08/03, Almoço, Caixa (Frente): faltam 2 das 12:00 às 13:00; falta 1 das 13:00 às 14:00.", "09/03, Almoço, Caixa (Frente): falta 1 das 12:00 às 13:00."],
      FUNCAO_SEM_NINGUEM: ["Padeiro (Padaria)."],
      LOJA_SEM_CADASTRO: [
        "A loja não tem mínimo de pessoas por função: a quantidade de gente não foi conferida.",
        "Das 14:00 às 15:00 não há faixa (segunda e terça).",
        "Dia com gente trabalhando e nenhuma faixa: domingo.",
      ],
    });
  });

  it("o rascunho que ficou de fora vira aviso, e não entra na assinatura", () => {
    const c = conferir({ rascunhos: [{ nome: "Caixa", comResponsavel: true }, { nome: "Loja", comResponsavel: false }] });
    expect(c.avisos).toEqual(["Só contam esta escala e as já publicadas da loja. Ainda não publicadas neste mês: Caixa (tem quem responda pela loja) e Loja. Se uma delas completa a loja, publique-a antes."]);
    expect(c.assinatura).toBe(conferir().assinatura);
  });
});

describe("a assinatura da lista [5x2-4A]", () => {
  const com = (alertas: ParaConferir["alertas"], extra: Partial<ParaConferir> = {}) => conferir({ alertas, ...extra }).assinatura;
  it("não depende da ordem; muda com a pessoa, o texto, a quantidade e a escala", () => {
    const a = alerta("OUTRA_ESCALA");
    const b = alerta("SEM_FICHA", "beto");
    expect(com([a, b])).toBe(com([b, a]));
    const iguais = new Set([com([a]), com([a, b]), com([{ ...a, pessoa: "beto" }]), com([{ ...a, mensagem: "outra" }]), com([{ ...a, dia: "2027-03-01" }]), com([a, a]), com([a], { escala: "e2" }), com([])]);
    expect(iguais.size).toBe(8);
  });
  it("duas pessoas com o mesmo nome não se confundem", () => {
    const pessoas = [{ id: "ana", nome: "Ana" }, { id: "beto", nome: "Ana" }];
    expect(com([alerta("SEM_FICHA", "ana")], { pessoas })).not.toBe(com([alerta("SEM_FICHA", "beto")], { pessoas }));
  });
  it("o que impede não entra: a assinatura é só do que se libera", () => {
    expect(com([alerta("DIAS_SEGUIDOS")])).toBe(com([]));
  });
});

describe("a virada do mês pelos dois lados [5x2-4A]", () => {
  it("com `comSaida`, o descanso até o primeiro dia do mês seguinte também é apontado", () => {
    const e = {
      mes: "2027-03",
      pessoas: [{ profileId: "ana", defasagem: 0, admitidoEm: null, desligadoEm: null }],
      celulas: [celula("2027-03-31", "WORK", { inicio: "13:36", fim: "23:00" })],
      vizinhas: [celula("2027-04-01"), celula("2027-04-02", "WORK", { inicio: "00:00", fim: "05:00" })],
      jornada: { descansoEntreJornadas: 660, descansoSemanal: null },
      cargaSemanal: () => null,
    };
    expect(alertasDaJornada(e)).toEqual([]);
    // Só o par que toca o mês: o descanso entre 01 e 02/04 é da escala de abril.
    expect(alertasDaJornada({ ...e, comSaida: true }).map((a) => [a.tipo, a.dia])).toEqual([["DESCANSO_ENTRE_JORNADAS", "2027-04-01"]]);
  });
});

describe("textos e botão [5x2-4A]", () => {
  it("dias vizinhos viram intervalo, repetidos contam uma vez", () => {
    expect(intervalosDeDias(["2027-03-05", "2027-03-02", "2027-03-03", "2027-03-09", "2027-03-03"].map(dia))).toBe("02/03 a 03/03, 05/03 e 09/03");
    expect(intervalosDeDias([])).toBe("");
  });

  it("o botão só abre sem impedimento e, com algo a liberar, com dez caracteres", () => {
    const grupo = [{ tipo: "X", titulo: "X", itens: [{ pessoa: null, dia: null, mensagem: "x" }] }];
    const c = (impede: Conferencia["impede"], libera: Conferencia["libera"]): Conferencia => ({ impede, libera, avisos: [], assinatura: "a" });
    expect(podePublicar(null, "um motivo bem escrito")).toBe(false);
    expect(podePublicar(c([], []), "")).toBe(true);
    expect(podePublicar(c(grupo, []), "um motivo bem escrito")).toBe(false);
    expect(podePublicar(c(grupo, grupo), "um motivo bem escrito")).toBe(false);
    expect(podePublicar(c([], grupo), "  nove let  ")).toBe(false);
    expect(podePublicar(c([], grupo), "dez letras")).toBe(true);
    // Aprovada com a mesma lista: o motivo já foi dado. O que impede, continua impedindo. [5x2-4B]
    expect(podePublicar(c([], grupo), "", "o motivo da aprovação")).toBe(true);
    expect(podePublicar(c(grupo, grupo), "", "o motivo da aprovação")).toBe(false);
    expect(conferenciaDaRecusa({ message: "x" })).toBeNull();
    expect(conferenciaDaRecusa({ conferencia: c([], grupo) })).toEqual(c([], grupo));
    expect([limiteEmHoras(null), limiteEmHoras(660), limiteEmHoras(665)]).toEqual(["sem limite", "11h", "11h05"]);
  });
});
