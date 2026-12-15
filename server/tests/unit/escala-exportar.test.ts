import { describe, expect, it } from "vitest";
import {
  CABECALHO_DO_EXCEL,
  almocoDoDia,
  almocosPorTurma,
  linhasDoExcel,
  minutosTrabalhados,
  nomeDoExcel,
  trabalha,
} from "../../../client/src/lib/escala-exportar";
import { colunasDoRecorte } from "../../../client/src/lib/escala-vizinha";
import { diasDoRecorte } from "../../../client/src/lib/escala-recorte";
import { gerarXlsx, lerXlsx } from "../../../client/src/lib/xlsx";
import { minutosDoDia } from "../../src/helper/escala";
import { impressaoDaVersao } from "../../src/helper/escala-impressao";

/** O almoço, a tabela por turma, o Excel e a impressão lida da versão. [5x2-5C] */

type Tipo = "WORK" | "OFF" | "HOLIDAY" | "HOLIDAY_WORKED" | "COMP_OFF" | "LEAVE";
const cel = (pessoa: string, dia: string, tipo: Tipo, inicio: string | null = null, fim: string | null = null, intervalo: number | null = null, almoco: string | null = null) => ({
  pessoa,
  dia,
  tipo,
  inicio,
  fim,
  intervalo,
  almoco,
  observacao: null,
  manual: false,
});

describe("almoço e horas do dia [5x2-5C]", () => {
  it("o almoço só no dia de trabalho, com o fim pelos minutos, virando a meia-noite", () => {
    expect(almocoDoDia(cel("a", "2026-12-01", "WORK", "08:00", "17:00", 60, "12:00"))).toBe("12:00–13:00");
    expect(almocoDoDia(cel("a", "2026-12-01", "HOLIDAY_WORKED", "08:00", "17:00", 15, "12:50"))).toBe("12:50–13:05");
    expect(almocoDoDia(cel("a", "2026-12-01", "WORK", "18:00", "06:00", 60, "23:30"))).toBe("23:30–00:30");
    expect(almocoDoDia(cel("a", "2026-12-01", "WORK", "08:00", "17:00", null, "12:00"))).toBe("12:00");
    expect(almocoDoDia(cel("a", "2026-12-01", "WORK", "08:00", "17:00", 60, null))).toBeNull();
    expect(almocoDoDia(cel("a", "2026-12-01", "OFF", null, null, 60, "12:00"))).toBeNull();
    expect(almocoDoDia(cel("a", "2026-12-01", "LEAVE", null, null, 60, "12:00"))).toBeNull();
  });

  it("só trabalho e feriado trabalhado contam", () => {
    expect((["WORK", "OFF", "HOLIDAY", "HOLIDAY_WORKED", "COMP_OFF", "LEAVE"] as Tipo[]).filter(trabalha)).toEqual(["WORK", "HOLIDAY_WORKED"]);
  });

  it("os minutos são os mesmos do resumo do servidor", () => {
    const casos = [
      cel("a", "d", "WORK", "08:00", "17:00", 60),
      cel("a", "d", "WORK", "08:00", "17:24"),
      cel("a", "d", "WORK", "19:00", "07:00", 60),
      cel("a", "d", "WORK", "08:00", "08:00"),
      cel("a", "d", "HOLIDAY_WORKED", "06:00", "14:20", 20),
      cel("a", "d", "WORK"),
    ];
    for (const padrao of [480, null]) {
      for (const c of casos) expect(minutosTrabalhados(c, padrao), JSON.stringify([c, padrao])).toBe(minutosDoDia(c, padrao));
    }
    expect(minutosTrabalhados(cel("a", "d", "OFF", "08:00", "17:00"), 480)).toBeNull();
    expect(minutosTrabalhados(cel("a", "d", "LEAVE"), 480)).toBeNull();
  });
});

describe("almoço por turma no mês [5x2-5C]", () => {
  const pessoas = [
    { id: "z", nome: "Zé" },
    { id: "a", nome: "Ana" },
    { id: "b", nome: "Bia" },
  ];
  const celulas = [
    cel("a", "2026-12-01", "WORK", "08:00", "17:00", 60, "12:00"),
    cel("a", "2026-12-02", "WORK", "08:00", "17:00", 60, "12:00"),
    cel("z", "2026-12-01", "WORK", "08:00", "17:00", 60, "11:00"),
    cel("z", "2026-12-02", "WORK", "08:00", "17:00", 60, "12:00"),
    cel("z", "2026-12-03", "WORK", "08:00", "17:00", 60, "12:00"),
    cel("b", "2026-12-01", "OFF", null, null, 60, "12:00"),
    cel("b", "2026-12-02", "WORK", "08:00", "17:00", null, null),
    cel("a", "2026-12-31", "WORK", "08:00", "17:00", 60, "14:00"),
  ];

  it("por horário; quem muda de turma aparece em cada uma com os dias; fora do recorte não conta", () => {
    const dias = new Set(["2026-12-01", "2026-12-02", "2026-12-03"]);
    expect(almocosPorTurma(pessoas, celulas, dias)).toEqual([
      { turma: "11:00–12:00", pessoas: [{ nome: "Zé", dias: 1, todos: false }] },
      {
        turma: "12:00–13:00",
        pessoas: [
          { nome: "Zé", dias: 2, todos: false },
          { nome: "Ana", dias: 2, todos: true },
        ],
      },
    ]);
  });

  it("sem almoço marcado, nenhuma turma", () => {
    expect(almocosPorTurma(pessoas, [cel("b", "2026-12-02", "WORK", "08:00", "17:00")], new Set(["2026-12-02"]))).toEqual([]);
  });
});

describe("Excel: uma linha por pessoa e dia [5x2-5C]", () => {
  const base = (mes: string, dias: string[], celulas: ReturnType<typeof cel>[], extra: object = {}) => ({
    id: mes,
    mes,
    situacao: "PUBLISHED" as const,
    filial: { id: "L1", name: "Loja Centro" },
    setor: null,
    padrao: { nome: "x", tipo: "WEEKLY" as const, diasDaSemana: [], ciclo: null, minutosPorDia: 480 },
    dias: dias.map((dia) => ({ dia, dia_da_semana: new Date(`${dia}T00:00:00Z`).getUTCDay(), feriado: false })),
    pessoas: [
      { id: "a", nome: "Ana", funcao: "Caixa", admitido_em: null, desligado_em: null },
      { id: "b", nome: "Bia", funcao: null, admitido_em: null, desligado_em: null },
    ],
    celulas,
    ...extra,
  });
  const dez = base(
    "2026-12",
    ["2026-12-27", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31"],
    [
      cel("a", "2026-12-27", "OFF"),
      cel("a", "2026-12-28", "WORK", "08:00", "17:24", 60, "12:00"),
      cel("a", "2026-12-29", "LEAVE"),
      cel("a", "2026-12-30", "WORK"),
      cel("b", "2026-12-28", "HOLIDAY_WORKED", "19:00", "07:00", 60, "23:30"),
    ],
    {
      padrao: { nome: "5x2", tipo: "FIVE_TWO" as const, diasDaSemana: [], ciclo: null, minutosPorDia: 480, pessoas: { a: { turno: { nome: "T1 abertura", entrada: "08:00", saida: "17:24" } }, b: { turno: null } } },
    },
  );
  const jan = base("2027-01", ["2027-01-01", "2027-01-02"], [cel("a", "2027-01-02", "WORK", "09:00", "15:00", 30, "12:00")], {
    filial: { id: "L1", name: "Loja Centro (jan)" },
    setor: { id: "S", name: "Frente" },
  });
  const semana = diasDoRecorte({ visao: "semana", inicio: "2026-12-27" }, "2026-12");

  it("cabeçalho, ordem da tela, vizinho pelo próprio mês, sem linha para dia sem célula", () => {
    const linhas = linhasDoExcel(dez, dez.pessoas, colunasDoRecorte(dez, semana, { mes: "2027-01", estado: "ok", escala: jan }));
    expect(linhas[0]).toEqual([...CABECALHO_DO_EXCEL]);
    expect(linhas.slice(1)).toEqual([
      ["Loja Centro", "Filial inteira", "Ana", "Caixa", "T1 abertura", "27/12/2026", "Folga", "", "", "", "", ""],
      ["Loja Centro", "Filial inteira", "Ana", "Caixa", "T1 abertura", "28/12/2026", "Trabalho", "08:00", "17:24", "12:00", "13:00", 8.4],
      ["Loja Centro", "Filial inteira", "Ana", "Caixa", "T1 abertura", "29/12/2026", "Ausente", "", "", "", "", ""],
      ["Loja Centro", "Filial inteira", "Ana", "Caixa", "T1 abertura", "30/12/2026", "Trabalho", "", "", "", "", 8],
      ["Loja Centro (jan)", "Frente", "Ana", "Caixa", "", "02/01/2027", "Trabalho", "09:00", "15:00", "12:00", "12:30", 5.5],
      ["Loja Centro", "Filial inteira", "Bia", "", "", "28/12/2026", "Feriado trabalhado", "19:00", "07:00", "23:30", "00:30", 11],
    ]);
  });

  it("mês vizinho sem escala e filtro de pessoa: só o que aparece", () => {
    const linhas = linhasDoExcel(dez, [{ id: "b" }], colunasDoRecorte(dez, semana, { mes: "2027-01", estado: "nao_publicada" }));
    expect(linhas.map((l) => l[5])).toEqual(["Dia", "28/12/2026"]);
  });

  it("quem não está na escala vizinha não ganha linha dela", () => {
    const semBia = { ...jan, pessoas: jan.pessoas.filter((p) => p.id !== "b"), celulas: [...jan.celulas, cel("b", "2027-01-02", "WORK")] };
    const linhas = linhasDoExcel(dez, [{ id: "b" }], colunasDoRecorte(dez, semana, { mes: "2027-01", estado: "ok", escala: semBia }));
    expect(linhas.map((l) => l[5])).toEqual(["Dia", "28/12/2026"]);
  });

  it("folga não leva horário nem horas, mesmo com horário sobrado na célula", () => {
    const sobra = { ...dez, celulas: [cel("a", "2026-12-28", "COMP_OFF", "08:00", "17:24", 60, "12:00")] };
    const linhas = linhasDoExcel(sobra, sobra.pessoas, colunasDoRecorte(sobra, semana, null));
    expect(linhas.slice(1)).toEqual([["Loja Centro", "Filial inteira", "Ana", "Caixa", "T1 abertura", "28/12/2026", "Folga compensatória", "", "", "", "", ""]]);
  });

  it("nada de observação nem tipo de afastamento, mesmo que venha na célula", () => {
    const comSegredo = { ...dez, celulas: dez.celulas.map((c) => ({ ...c, observacao: "SEGREDO", afastamento: "Licença médica" })) };
    const texto = JSON.stringify(linhasDoExcel(comSegredo, comSegredo.pessoas, colunasDoRecorte(comSegredo, semana, null)));
    expect(texto).not.toContain("SEGREDO");
    expect(texto).not.toContain("Licença");
  });

  it("o arquivo abre com as horas em número e o texto igual", async () => {
    const linhas = linhasDoExcel(dez, dez.pessoas, colunasDoRecorte(dez, semana, null));
    const bytes = gerarXlsx(linhas, "Escala");
    const xml = new TextDecoder().decode(bytes);
    expect(xml).toContain("<v>8.4</v>");
    expect(xml).not.toContain('t="inlineStr"><is><t xml:space="preserve">8.4<');
    expect(await lerXlsx(bytes)).toEqual(linhas.map((l) => l.map(String)));
  });

  it("nome do arquivo sem acento, com o período", () => {
    expect(nomeDoExcel({ filial: { id: "x", name: "Fábrica Teste Centro" }, setor: { id: "s", name: "Usinagem & Solda" } }, semana)).toBe(
      "escala-fabrica-teste-centro-usinagem-solda-2026-12-27-a-2027-01-02.xlsx",
    );
    expect(nomeDoExcel({ filial: { id: "x", name: "Loja 1" }, setor: null }, ["2026-12-01", "2026-12-31"])).toBe("escala-loja-1-2026-12-01-a-2026-12-31.xlsx");
  });
});

describe("impressão a partir da versão [5x2-5C]", () => {
  const conteudo = {
    filial: { id: "L1", name: "Loja Centro" },
    setor: { id: "S1", name: "Frente" },
    mes: "2026-12",
    padrao: { nome: "5x2", tipo: "FIVE_TWO", diasDaSemana: [1, 2, 3, 4, 5], ciclo: null, minutosPorDia: null },
    trabalha_feriado: true,
    cobertura_minima: 2,
    dias: [
      { dia: "2026-12-01", dia_da_semana: 2, feriado: false },
      { dia: "2026-12-25", dia_da_semana: 5, feriado: true },
    ],
    pessoas: [
      { id: "a", nome: "Ana", funcao: "Caixa", turno: { nome: "T1", entrada: "08:00", saida: "17:24", extra: 1 }, carga_semanal: 2640 },
      { id: "b", nome: "Bia", funcao: null, turno: null, carga_semanal: null },
    ],
    celulas: [
      { pessoa: "a", dia: "2026-12-01", tipo: "WORK", inicio: "08:00", fim: "17:24", intervalo: 60, almoco: "12:00", observacao: "SEGREDO" },
      { pessoa: "b", dia: "2026-12-01", tipo: "LEAVE", inicio: null, fim: null, intervalo: null, almoco: null, afastamento: "Férias" },
      { pessoa: "x", dia: "2026-12-01", tipo: "WORK" },
      { pessoa: "a", dia: "2026-12-02", tipo: "OUTRO" },
    ],
    limites: { max_dias_seguidos: 6 },
    faixas: [{ nome: "Manhã" }],
  };

  it("só os campos da impressão, com o turno da 5x2 e o almoço", () => {
    const r = impressaoDaVersao(conteudo, "2026-12");
    expect(r).toEqual({
      filial: { id: "L1", name: "Loja Centro" },
      setor: { id: "S1", name: "Frente" },
      padrao: {
        nome: "5x2",
        tipo: "FIVE_TWO",
        diasDaSemana: [1, 2, 3, 4, 5],
        ciclo: null,
        minutosPorDia: null,
        pessoas: { a: { turno: { nome: "T1", entrada: "08:00", saida: "17:24" } }, b: { turno: null } },
      },
      trabalha_feriado: true,
      cobertura_minima: 2,
      dias: conteudo.dias,
      pessoas: [
        { id: "a", nome: "Ana", funcao: "Caixa", admitido_em: null, desligado_em: null },
        { id: "b", nome: "Bia", funcao: null, admitido_em: null, desligado_em: null },
      ],
      celulas: [
        { pessoa: "a", dia: "2026-12-01", tipo: "WORK", inicio: "08:00", fim: "17:24", intervalo: 60, almoco: "12:00", observacao: null, manual: false },
        { pessoa: "b", dia: "2026-12-01", tipo: "LEAVE", inicio: null, fim: null, intervalo: null, almoco: null, observacao: null, manual: false },
      ],
    });
    const texto = JSON.stringify(r);
    for (const proibido of ["SEGREDO", "Férias", "carga", "limites", "faixas", "extra"]) expect(texto, proibido).not.toContain(proibido);
  });

  it("fora da 5x2, sem turno; sem setor, nulo", () => {
    const r = impressaoDaVersao({ ...conteudo, setor: null, padrao: { ...conteudo.padrao, tipo: "WEEKLY", minutosPorDia: 480 } }, "2026-12");
    expect(r?.padrao).toEqual({ nome: "5x2", tipo: "WEEKLY", diasDaSemana: [1, 2, 3, 4, 5], ciclo: null, minutosPorDia: 480 });
    expect(r?.setor).toBeNull();
    expect(impressaoDaVersao({ ...conteudo, trabalha_feriado: false }, "2026-12")?.trabalha_feriado).toBe(false);
    expect(impressaoDaVersao({ ...conteudo, trabalha_feriado: "sim" }, "2026-12")?.trabalha_feriado).toBe(false);
  });

  it("dia de outro mês não entra", () => {
    const r = impressaoDaVersao({ ...conteudo, dias: [...conteudo.dias, { dia: "2027-01-01", dia_da_semana: 5, feriado: true }] }, "2026-12");
    expect(r?.dias.map((d) => d.dia)).toEqual(["2026-12-01", "2026-12-25"]);
  });

  it("fora do formato ou de outro mês: nulo, e a impressão lê a grade", () => {
    expect(impressaoDaVersao(conteudo, "2027-01")).toBeNull();
    expect(impressaoDaVersao(null, "2026-12")).toBeNull();
    expect(impressaoDaVersao([], "2026-12")).toBeNull();
    expect(impressaoDaVersao({ ...conteudo, filial: { id: "L1" } }, "2026-12")).toBeNull();
    expect(impressaoDaVersao({ ...conteudo, celulas: "x" }, "2026-12")).toBeNull();
    expect(impressaoDaVersao({ ...conteudo, pessoas: {} }, "2026-12")).toBeNull();
    expect(impressaoDaVersao({ ...conteudo, dias: null }, "2026-12")).toBeNull();
    expect(impressaoDaVersao({ ...conteudo, padrao: { ...conteudo.padrao, tipo: "OUTRO" } }, "2026-12")).toBeNull();
    expect(impressaoDaVersao({ ...conteudo, padrao: { ...conteudo.padrao, nome: 3 } }, "2026-12")).toBeNull();
  });
});
