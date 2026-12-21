import { describe, expect, it } from "vitest";
import {
  SEM_FILTRO,
  agruparPorFuncao,
  andar,
  coresDosTurnos,
  diaDaSemana,
  diaValido,
  diasDoRecorte,
  domingoDe,
  filtrarPessoas,
  lerFiltros,
  lerRecorte,
  mesesDe,
  opcoesDosFiltros,
  paraBusca,
  periodoPorExtenso,
  trocarVisao,
  ultimoDia,
} from "../../../client/src/lib/escala-recorte";
import { acharVizinha, avisoDaVizinha, colunasDoRecorte, turnoDaPessoa, type EscalaBase } from "../../../client/src/lib/escala-vizinha";

/** Semana, quinzena ou mês, filtros, cor do turno e o mês vizinho, sem rede e sem React. [5x2-5B] */

const busca = (s: string) => new URLSearchParams(s);

describe("datas [5x2-5B]", () => {
  it("dia válido, dia da semana, domingo e último dia", () => {
    expect(diaValido("2026-12-13")).toBe(true);
    expect(diaValido("2026-02-30")).toBe(false);
    expect(diaValido("13/12/2026")).toBe(false);
    expect(diaDaSemana("2026-12-13")).toBe(0);
    expect(domingoDe("2026-12-19")).toBe("2026-12-13");
    expect(domingoDe("2026-12-13")).toBe("2026-12-13");
    expect(domingoDe("2027-01-01")).toBe("2026-12-27");
    expect(ultimoDia("2028-02")).toBe("2028-02-29");
    expect(ultimoDia("2027-02")).toBe("2027-02-28");
    expect(ultimoDia("2026-12")).toBe("2026-12-31");
  });
});

describe("recorte [5x2-5B]", () => {
  it("o mês mostra todos os dias, do 1º ao último", () => {
    const d = diasDoRecorte({ visao: "mes", inicio: null }, "2027-02");
    expect(d.length).toBe(28);
    expect([d[0], d[27]]).toEqual(["2027-02-01", "2027-02-28"]);
  });

  it("semana tem 7 dias e quinzena 14, a partir do domingo", () => {
    expect(diasDoRecorte({ visao: "semana", inicio: "2026-12-27" }, "2026-12")).toEqual([
      "2026-12-27",
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
    ]);
    const q = diasDoRecorte({ visao: "quinzena", inicio: "2026-12-13" }, "2026-12");
    expect([q.length, q[0], q[13]]).toEqual([14, "2026-12-13", "2026-12-26"]);
  });

  it("lê da URL: visão desconhecida é o mês; início vira domingo; fora do mês, a primeira semana", () => {
    expect(lerRecorte(busca(""), "2026-12")).toEqual({ visao: "mes", inicio: null });
    expect(lerRecorte(busca("ver=ano&de=2026-12-13"), "2026-12")).toEqual({ visao: "mes", inicio: null });
    expect(lerRecorte(busca("ver=semana"), "2026-12")).toEqual({ visao: "semana", inicio: "2026-11-29" });
    expect(lerRecorte(busca("ver=semana&de=2026-12-16"), "2026-12")).toEqual({ visao: "semana", inicio: "2026-12-13" });
    expect(lerRecorte(busca("ver=semana&de=2026-12-32"), "2026-12")).toEqual({ visao: "semana", inicio: "2026-11-29" });
    expect(lerRecorte(busca("ver=semana&de=2027-03-07"), "2026-12")).toEqual({ visao: "semana", inicio: "2026-11-29" });
    /* A semana que começa em 27/12 ainda toca dezembro e também janeiro. */
    expect(lerRecorte(busca("ver=semana&de=2026-12-27"), "2027-01")).toEqual({ visao: "semana", inicio: "2026-12-27" });
    expect(lerRecorte(busca("ver=quinzena&de=2026-11-22"), "2026-12")).toEqual({ visao: "quinzena", inicio: "2026-11-22" });
    expect(lerRecorte(busca("ver=semana&de=2026-11-22"), "2026-12")).toEqual({ visao: "semana", inicio: "2026-11-29" });
  });

  it("anda de semana em semana sem sair do mês", () => {
    const r = { visao: "semana" as const, inicio: "2026-11-29" };
    expect(andar(r, -1, "2026-12")).toBeNull();
    expect(andar(r, 1, "2026-12")).toEqual({ visao: "semana", inicio: "2026-12-06" });
    expect(andar({ visao: "semana", inicio: "2026-12-27" }, 1, "2026-12")).toBeNull();
    expect(andar({ visao: "quinzena", inicio: "2026-12-13" }, 1, "2026-12")).toEqual({ visao: "quinzena", inicio: "2026-12-27" });
    expect(andar({ visao: "quinzena", inicio: "2026-12-27" }, 1, "2026-12")).toBeNull();
    expect(andar({ visao: "mes", inicio: null }, 1, "2026-12")).toBeNull();
  });

  it("trocar a visão mantém o domingo quando dá e o mês não tem início", () => {
    expect(trocarVisao({ visao: "semana", inicio: "2026-12-13" }, "quinzena", "2026-12")).toEqual({ visao: "quinzena", inicio: "2026-12-13" });
    expect(trocarVisao({ visao: "mes", inicio: null }, "semana", "2026-12")).toEqual({ visao: "semana", inicio: "2026-11-29" });
    expect(trocarVisao({ visao: "semana", inicio: "2026-12-13" }, "mes", "2026-12")).toEqual({ visao: "mes", inicio: null });
  });

  it("os meses que aparecem e o período por extenso", () => {
    expect(mesesDe(["2026-12-31", "2027-01-01", "2027-01-02"])).toEqual(["2026-12", "2027-01"]);
    expect(periodoPorExtenso(["2026-12-13", "2026-12-19"])).toBe("13 a 19 de dezembro de 2026");
    expect(periodoPorExtenso(["2027-01-31", "2027-02-13"])).toBe("31 de janeiro a 13 de fevereiro de 2027");
    expect(periodoPorExtenso(["2026-12-27", "2027-01-02"])).toBe("27 de dezembro de 2026 a 2 de janeiro de 2027");
  });
});

describe("filtros na URL [5x2-5B]", () => {
  it("só o que foi escolhido vai para o link, e volta igual", () => {
    expect(paraBusca({ visao: "mes", inicio: null }, SEM_FILTRO).toString()).toBe("");
    const b = paraBusca({ visao: "semana", inicio: "2026-12-13" }, { funcao: "Caixa", turno: "T1", pessoa: "p1", agrupar: true });
    expect(b.toString()).toBe("ver=semana&de=2026-12-13&funcao=Caixa&turno=T1&pessoa=p1&agrupar=1");
    expect(lerFiltros(b)).toEqual({ funcao: "Caixa", turno: "T1", pessoa: "p1", agrupar: true });
    expect(lerRecorte(b, "2026-12")).toEqual({ visao: "semana", inicio: "2026-12-13" });
    expect(lerFiltros(busca("agrupar=sim"))).toEqual(SEM_FILTRO);
  });
});

describe("filtrar e agrupar [5x2-5B]", () => {
  const pessoas = [
    { id: "a", nome: "Zé", funcao: "Repositor" },
    { id: "b", nome: "Ana", funcao: "Caixa" },
    { id: "c", nome: "Bia", funcao: null },
    { id: "d", nome: "Caio", funcao: "Caixa" },
  ];
  const turnos: Record<string, string | null> = { a: "T2", b: "T1", c: null, d: "T2" };
  const turnoDe = (id: string) => turnos[id];
  const ids = (xs: { id: string }[]) => xs.map((x) => x.id);

  it("cada filtro sozinho, juntos e as opções 'sem'", () => {
    expect(ids(filtrarPessoas(pessoas, SEM_FILTRO, turnoDe))).toEqual(["a", "b", "c", "d"]);
    expect(ids(filtrarPessoas(pessoas, { ...SEM_FILTRO, funcao: "Caixa" }, turnoDe))).toEqual(["b", "d"]);
    expect(ids(filtrarPessoas(pessoas, { ...SEM_FILTRO, funcao: "—" }, turnoDe))).toEqual(["c"]);
    expect(ids(filtrarPessoas(pessoas, { ...SEM_FILTRO, turno: "T2" }, turnoDe))).toEqual(["a", "d"]);
    expect(ids(filtrarPessoas(pessoas, { ...SEM_FILTRO, turno: "—" }, turnoDe))).toEqual(["c"]);
    expect(ids(filtrarPessoas(pessoas, { ...SEM_FILTRO, pessoa: "d" }, turnoDe))).toEqual(["d"]);
    expect(ids(filtrarPessoas(pessoas, { ...SEM_FILTRO, funcao: "Caixa", turno: "T2" }, turnoDe))).toEqual(["d"]);
    expect(ids(filtrarPessoas(pessoas, { ...SEM_FILTRO, funcao: "Repositor", pessoa: "b" }, turnoDe))).toEqual([]);
  });

  it("agrupa pela função em ordem, sem função por último, mantendo a ordem da escala", () => {
    expect(agruparPorFuncao(pessoas).map((g) => [g.funcao, ids(g.pessoas)])).toEqual([
      ["Caixa", ["b", "d"]],
      ["Repositor", ["a"]],
      [null, ["c"]],
    ]);
  });

  it("as opções vêm das pessoas, em ordem, com 'sem' no fim", () => {
    expect(opcoesDosFiltros(pessoas, turnoDe)).toEqual({
      funcoes: ["Caixa", "Repositor", "—"],
      turnos: ["T1", "T2", "—"],
      pessoas: [
        { id: "b", nome: "Ana" },
        { id: "c", nome: "Bia" },
        { id: "d", nome: "Caio" },
        { id: "a", nome: "Zé" },
      ],
    });
  });

  it("a ordem é a do português: acento junto da letra e o 'sem' sempre no fim", () => {
    const outras = [
      { id: "x", nome: "Érica", funcao: "Ótica" },
      { id: "y", nome: "Bruno", funcao: null },
      { id: "z", nome: "Fábio", funcao: "Padaria" },
      { id: "w", nome: "Ana", funcao: "Açougue" },
    ];
    const o = opcoesDosFiltros(outras, () => null);
    expect(o.funcoes).toEqual(["Açougue", "Ótica", "Padaria", "—"]);
    expect(o.turnos).toEqual(["—"]);
    expect(o.pessoas.map((p) => p.nome)).toEqual(["Ana", "Bruno", "Érica", "Fábio"]);
  });
});

describe("cor do turno [5x2-5B]", () => {
  it("pela entrada e, no empate, pelo nome; repetidos contam uma vez; passa de 8 e volta", () => {
    const c = coresDosTurnos([
      { nome: "T4 fechamento", entrada: "13:00" },
      { nome: "T1 abertura", entrada: "08:00" },
      { nome: "T4 fechamento", entrada: "13:00" },
      { nome: "B", entrada: "10:00" },
      { nome: "A", entrada: "10:00" },
    ]);
    expect([...c.entries()]).toEqual([
      ["T1 abertura", 0],
      ["A", 1],
      ["B", 2],
      ["T4 fechamento", 3],
    ]);
    const nove = coresDosTurnos(Array.from({ length: 9 }, (_, i) => ({ nome: `T${i}`, entrada: `0${i}:00` })));
    expect(nove.get("T7")).toBe(7);
    expect(nove.get("T8")).toBe(0);
  });

  it("o turno da pessoa só existe na 5x2", () => {
    const pessoas = { p: { turno: { nome: "T1", entrada: "08:00", saida: "17:24", almocoMinutos: 60 } } };
    expect(turnoDaPessoa({ nome: "x", tipo: "FIVE_TWO", diasDaSemana: [], ciclo: null, minutosPorDia: null, pessoas }, "p")?.nome).toBe("T1");
    expect(turnoDaPessoa({ nome: "x", tipo: "FIVE_TWO", diasDaSemana: [], ciclo: null, minutosPorDia: null, pessoas }, "q")).toBeNull();
    expect(turnoDaPessoa({ nome: "x", tipo: "WEEKLY", diasDaSemana: [], ciclo: null, minutosPorDia: null, pessoas }, "p")).toBeNull();
  });
});

describe("o mês vizinho [5x2-5B]", () => {
  const linha = (id: string, filial: string, setor: string | null, situacao: "DRAFT" | "PUBLISHED") => ({
    id,
    situacao,
    filial: { id: filial, name: filial },
    setor: setor ? { id: setor, name: setor } : null,
  });
  const lista = [linha("x", "L1", "S1", "DRAFT"), linha("y", "L1", null, "DRAFT"), linha("z", "L2", null, "PUBLISHED")];

  it("acha a da mesma filial e setor; na impressão, só a publicada", () => {
    expect(acharVizinha(lista, "L1", null, false)).toEqual({ estado: "buscar", id: "y" });
    expect(acharVizinha(lista, "L1", "S1", false)).toEqual({ estado: "buscar", id: "x" });
    expect(acharVizinha(lista, "L1", "S2", false)).toEqual({ estado: "sem_escala" });
    expect(acharVizinha(lista, "L3", null, false)).toEqual({ estado: "sem_escala" });
    expect(acharVizinha(lista, "L1", null, true)).toEqual({ estado: "nao_publicada", situacao: "DRAFT" });
    expect(acharVizinha(lista, "L2", null, true)).toEqual({ estado: "buscar", id: "z" });
  });

  const escala = (mes: string, dias: string[], situacao: EscalaBase["situacao"] = "DRAFT"): EscalaBase => ({
    id: mes,
    mes,
    situacao,
    filial: { id: "L1", name: "L1" },
    setor: null,
    padrao: { nome: "x", tipo: "WEEKLY", diasDaSemana: [], ciclo: null, minutosPorDia: null },
    dias: dias.map((dia) => ({ dia, dia_da_semana: diaDaSemana(dia), feriado: dia === "2027-01-01" })),
    pessoas: [],
    celulas: [],
  });
  const dez = escala("2026-12", ["2026-12-27", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31"]);
  const jan = escala("2027-01", ["2027-01-01", "2027-01-02"]);
  const semana = diasDoRecorte({ visao: "semana", inicio: "2026-12-27" }, "2026-12");

  it("cada coluna diz de onde vem: desta escala, da vizinha ou de mês sem escala", () => {
    const com = colunasDoRecorte(dez, semana, { mes: "2027-01", estado: "ok", escala: jan });
    expect(com.map((c) => c.de)).toEqual(["esta", "esta", "esta", "esta", "esta", "vizinha", "vizinha"]);
    expect(com[5]).toMatchObject({ dia: "2027-01-01", feriado: true, dia_da_semana: 5 });
    const sem = colunasDoRecorte(dez, semana, { mes: "2027-01", estado: "sem_escala" });
    expect(sem.map((c) => c.de)).toEqual(["esta", "esta", "esta", "esta", "esta", "sem", "sem"]);
    expect(sem[6]).toEqual({ dia: "2027-01-02", dia_da_semana: 6, feriado: false, de: "sem" });
    expect(colunasDoRecorte(dez, semana, null).filter((c) => c.de === "sem").length).toBe(2);
  });

  it("a frase sobre o mês vizinho", () => {
    expect(avisoDaVizinha(null, false)).toBeNull();
    expect(avisoDaVizinha({ mes: "2027-01", estado: "carregando" }, false)).toBe("Carregando janeiro de 2027…");
    expect(avisoDaVizinha({ mes: "2027-01", estado: "sem_escala" }, false)).toBe("Não há escala de janeiro de 2027 desta filial e setor para mostrar.");
    expect(avisoDaVizinha({ mes: "2027-01", estado: "sem_escala" }, true)).toBe("Não há escala publicada de janeiro de 2027 desta filial e setor.");
    expect(avisoDaVizinha({ mes: "2027-01", estado: "nao_publicada" }, true)).toBe("A escala de janeiro de 2027 ainda não foi publicada.");
    expect(avisoDaVizinha({ mes: "2027-01", estado: "falhou" }, false)).toBe("Não foi possível carregar janeiro de 2027.");
    expect(avisoDaVizinha({ mes: "2027-01", estado: "ok", escala: jan }, false)).toBe("Os dias de janeiro de 2027 vêm da escala daquele mês (rascunho), só para leitura.");
    expect(avisoDaVizinha({ mes: "2027-01", estado: "ok", escala: jan }, true)).toBeNull();
  });
});
