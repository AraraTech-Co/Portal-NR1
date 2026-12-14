import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Recusa } from "../../src/helper/checklist-de-desligamento";
import type { HolidayCalendar } from "../../src/helper/business-days";
import {
  corpoDoAviso,
  gerarGrade,
  diasPorExtenso,
  escaparMarkdown,
  linhaUnica,
  mesPorExtenso,
  tituloDoAviso,
  validarDuplicacao,
  validarPublicacao,
  type TipoDeDia,
} from "../../src/helper/escala";

/**
 * O aviso da escala publicada, a parte pura: as faixas de dias, os rótulos
 * fixos, nada de tipo de afastamento nem observação, o desligado fora, o
 * nome que não vira formatação nem linha nova, e a validação de publicar e
 * duplicar. [F2-2] [E3] [P3]
 */

const dia = (s: string) => new Date(`${s}T00:00:00Z`);
const AVISO = "_Modelo de apoio. Revise com seu contador/advogado antes de usar._";
type C = { profileId: string; dia: Date; tipo: TipoDeDia; inicio: string | null; fim: string | null };
const c = (profileId: string, d: string, tipo: TipoDeDia, inicio: string | null = null, fim: string | null = null): C => ({
  profileId,
  dia: dia(`2027-03-${d}`),
  tipo,
  inicio,
  fim,
});
const base = { mes: "2027-03", filial: "Fábrica Centro", setor: "Usinagem" as string | null, padrao: "6x1" };
const itens = (corpo: string) => corpo.split("\n").filter((l) => l.startsWith("- "));

describe("corpo do aviso [F2-2] [E3]", () => {
  it("as faixas de dias: três ou mais seguidos viram faixa, dois não", () => {
    expect(diasPorExtenso([])).toBe("");
    expect(diasPorExtenso([7])).toBe("07");
    expect(diasPorExtenso([3, 4])).toBe("03 e 04");
    expect(diasPorExtenso([17, 3, 15, 10, 16])).toBe("03, 10 e 15 a 17");
    expect(diasPorExtenso([1, 2, 3, 5, 6, 7, 8, 31])).toBe("01 a 03, 05 a 08 e 31");
    expect(mesPorExtenso("2027-03")).toBe("março de 2027");
    expect(mesPorExtenso("2026-12")).toBe("dezembro de 2026");
  });

  it("o corpo inteiro: rótulos fixos na ordem, horário especial, quem trabalha todos os dias e o aviso de apoio", () => {
    const corpo = corpoDoAviso({
      ...base,
      pessoas: [
        { profileId: "a", nome: "Ana Souza", desligadoEm: null },
        { profileId: "b", nome: "Bruno Lima", desligadoEm: null },
        { profileId: "z", nome: "Zé Sempre", desligadoEm: null },
      ],
      celulas: [
        c("a", "01", "WORK", "22:00", "06:00"),
        c("a", "02", "COMP_OFF"),
        c("a", "03", "OFF"),
        c("a", "09", "HOLIDAY"),
        c("a", "10", "OFF"),
        c("a", "15", "LEAVE"),
        c("a", "16", "LEAVE"),
        c("a", "17", "LEAVE"),
        c("a", "18", "LEAVE"),
        c("a", "19", "LEAVE"),
        c("a", "24", "OFF"),
        c("a", "26", "HOLIDAY"),
        c("a", "31", "OFF"),
        c("b", "02", "OFF"),
        c("b", "26", "HOLIDAY_WORKED"),
        c("b", "05", "WORK"),
        c("z", "04", "WORK"),
      ],
    });
    expect(corpo).toBe(
      [
        "**Escala de março de 2027** — Fábrica Centro, setor Usinagem. Padrão 6x1.",
        "",
        "- **Ana Souza**: folga 03, 10, 24 e 31; feriado 09 e 26; folga compensatória 02; ausente 15 a 19; horário especial 01 (22:00–06:00).",
        "- **Bruno Lima**: folga 02; feriado trabalhado 26.",
        "- **Zé Sempre**: trabalho todos os dias do mês.",
        "",
        "Nos demais dias, trabalho. Dúvidas, fale com o RH.",
        "",
        AVISO,
      ].join("\n"),
    );
    // Sem setor, a primeira linha fica só com a filial.
    expect(corpoDoAviso({ ...base, setor: null, pessoas: [], celulas: [] }).split("\n")[0]).toBe("**Escala de março de 2027** — Fábrica Centro. Padrão 6x1.");
  });

  it("nunca leva o tipo do afastamento nem observação, mesmo se a célula trouxer", () => {
    const celulas = [
      { ...c("a", "15", "LEAVE"), observacao: "Férias — cirurgia", afastamento: "Férias", note: "licença médica" },
      { ...c("a", "16", "OFF"), observacao: "motivo pessoal", note: "motivo pessoal" },
      { ...c("a", "17", "WORK", "08:00", "12:00"), observacao: "consulta", note: "consulta" },
    ];
    const corpo = corpoDoAviso({ ...base, pessoas: [{ profileId: "a", nome: "Ana", desligadoEm: null }], celulas });
    for (const proibido of ["Férias", "cirurgia", "licença", "motivo", "consulta", "Afastamento"]) {
      expect(corpo).not.toContain(proibido);
    }
    expect(itens(corpo)).toEqual(["- **Ana**: folga 16; ausente 15; horário especial 17 (08:00–12:00)."]);
  });

  it("quem tem desligamento registrado não entra", () => {
    const corpo = corpoDoAviso({
      ...base,
      pessoas: [
        { profileId: "a", nome: "Ana", desligadoEm: null },
        { profileId: "d", nome: "Davi Desligado", desligadoEm: dia("2027-03-10") },
      ],
      celulas: [c("a", "03", "OFF"), c("d", "03", "OFF")],
    });
    expect(corpo).not.toContain("Davi");
    expect(itens(corpo)).toEqual(["- **Ana**: folga 03."]);
  });

  it("o nome não vira formatação, link nem HTML", () => {
    expect(escaparMarkdown("A*n_a [x](y) <b> `c` #1 \\")).toBe("A\\*n\\_a \\[x\\]\\(y\\) \\<b\\> \\`c\\` \\#1 \\\\");
    const corpo = corpoDoAviso({
      ...base,
      filial: "Loja <script>",
      setor: "[Setor](http://x)",
      pessoas: [{ profileId: "a", nome: "**Chefe** _x_", desligadoEm: null }],
      celulas: [],
    });
    expect(corpo).toContain("- **\\*\\*Chefe\\*\\* \\_x\\_**: trabalho todos os dias do mês.");
    expect(corpo).toContain("— Loja \\<script\\>, setor \\[Setor\\]\\(http\\:\\/\\/x\\).");
  });

  it("[P3] nome, filial e setor numa linha só: uma linha de item por pessoa, nenhuma linha começando com #", () => {
    expect(linhaUnica("Ana\n# Título")).toBe("Ana # Título");
    expect(linhaUnica(" a\tb\r\nc\u2028d\u2029e\u0000f\u0085g   h ")).toBe("a b c d e f g h");
    const pessoas = [
      { profileId: "a", nome: "Ana\n# Título", desligadoEm: null },
      { profileId: "b", nome: "Bia\n- falso item", desligadoEm: null },
      { profileId: "c", nome: "Caio\r\n\r\n**negrito**\u2028# outro", desligadoEm: null },
    ];
    const corpo = corpoDoAviso({ ...base, filial: "Filial\n# Um", setor: "Setor\n- dois", pessoas, celulas: [] });
    expect(itens(corpo)).toHaveLength(3);
    for (const l of corpo.split("\n")) {
      expect(l.trimStart().startsWith("#"), l).toBe(false);
    }
    // Cabeçalho e linha vazia, os 3 itens, e o rodapé de 4 linhas.
    expect(corpo.split("\n")).toHaveLength(2 + 3 + 4);
    expect(corpo.split("\n")[0]).toBe("**Escala de março de 2027** — Filial \\# Um, setor Setor \\- dois. Padrão 6x1.");
    const titulo = tituloDoAviso("2027-03", "Filial\n# Um", "Setor\r\n- dois");
    expect(titulo).toBe("Escala de março de 2027 — Filial # Um, Setor - dois");
    expect(titulo).not.toMatch(/[\r\n\u2028\u2029]/);
    expect(tituloDoAviso("2027-03", "Centro", null)).toBe("Escala de março de 2027 — Centro");
  });

  it("200 pessoas num 6x1 de verdade cabem abaixo de 40 KB; o pior caso, sem nenhum dia seguido, abaixo de 64 KB", () => {
    const pessoas = Array.from({ length: 200 }, (_, i) => ({ profileId: `p${i}`, nome: `Pessoa Com Nome Comprido Número ${i}`, desligadoEm: null }));
    const calendario: HolidayCalendar = { goodFriday: true, corpusChristi: false, extraDates: ["2027-03-19"], recurringDays: [] };
    const grade = gerarGrade({
      mes: "2027-03",
      padrao: { nome: "6x1", tipo: "CYCLE", diasDaSemana: [], ciclo: "TTTTTTF", minutosPorDia: 440 },
      pessoas: pessoas.map((p, i) => ({ profileId: p.profileId, defasagem: i % 7, desligadoEm: null })),
      calendario,
      // Uma em cada dez com uma semana de férias.
      afastamentos: pessoas.filter((_, i) => i % 10 === 0).map((p) => ({ profileId: p.profileId, inicio: dia("2027-03-08"), fim: dia("2027-03-14"), tipo: "VACATION" })),
      trabalhaFeriado: false,
    });
    // E duas células editadas à mão por pessoa: um horário especial e uma folga compensatória.
    const celulas: C[] = grade.map((g) => ({ profileId: g.profileId, dia: g.dia, tipo: g.tipo, inicio: null, fim: null }));
    for (const p of pessoas) {
      celulas.find((x) => x.profileId === p.profileId && x.tipo === "WORK" && x.dia.getUTCDate() > 20)!.inicio = "22:00";
      celulas.find((x) => x.profileId === p.profileId && x.inicio === "22:00")!.fim = "06:00";
      celulas.find((x) => x.profileId === p.profileId && x.tipo === "WORK" && x.dia.getUTCDate() < 8)!.tipo = "COMP_OFF";
    }
    const real = corpoDoAviso({ ...base, pessoas, celulas });
    expect(itens(real)).toHaveLength(200);
    expect(Buffer.byteLength(real, "utf8")).toBeLessThan(40 * 1024);

    // O pior caso: os tipos se alternam todo dia, nenhuma faixa se forma, e um horário especial a cada nove dias.
    const tipos: TipoDeDia[] = ["WORK", "OFF", "WORK", "HOLIDAY", "LEAVE", "COMP_OFF", "HOLIDAY_WORKED"];
    const pior = pessoas.flatMap((p, i) =>
      Array.from({ length: 31 }, (_, d) => {
        const t = tipos[(i + d) % tipos.length];
        return c(p.profileId, String(d + 1).padStart(2, "0"), t, d % 9 === 0 ? "22:00" : null, d % 9 === 0 ? "06:00" : null);
      }),
    );
    const corpoPior = corpoDoAviso({ ...base, pessoas, celulas: pior });
    expect(itens(corpoPior)).toHaveLength(200);
    expect(Buffer.byteLength(corpoPior, "utf8")).toBeLessThan(64 * 1024);
  });
});

describe("publicar e duplicar: validação [F2-2]", () => {
  const recusa = (f: () => unknown) => expect(f).toThrow(Recusa);

  it("publicar: `mural` booleano e obrigatório; motivo de 10 a 500 caracteres, só com a assinatura da lista", () => {
    const assinatura = "a".repeat(64);
    const sem = { justificativa: null, assinatura: null };
    expect(validarPublicacao({ mural: true })).toEqual({ mural: true, ...sem });
    expect(validarPublicacao({ mural: false, justificativa: "   ", assinatura: null })).toEqual({ mural: false, ...sem });
    expect(validarPublicacao({ mural: true, justificativa: "  dez letras  ", assinatura })).toEqual({ mural: true, justificativa: "dez letras", assinatura });
    expect(validarPublicacao({ mural: true, justificativa: "x".repeat(500), assinatura }).justificativa).toHaveLength(500);
    for (const ruim of [{ justificativa: "nove letr" }, { justificativa: "x".repeat(501) }, { justificativa: 1234567890 }, { assinatura: "a".repeat(63) }, { assinatura: "Z".repeat(64) }, { assinatura: 1 }]) {
      recusa(() => validarPublicacao({ mural: true, assinatura, ...ruim }));
    }
    recusa(() => validarPublicacao({ mural: true, justificativa: "um motivo sem lista" }));
    for (const ruim of [null, [], "x", {}, { mural: "true" }, { mural: 1 }, { mural: true, extra: 1 }]) {
      recusa(() => validarPublicacao(ruim));
    }
  });

  it("duplicar: mês, pessoas como na criação, cobertura ausente = a da origem", () => {
    expect(validarDuplicacao({ mes: "2027-04", pessoas: [{ id: "a" }, { id: "b", defasagem: 2 }] })).toEqual({
      mes: "2027-04",
      pessoas: [
        { id: "a", defasagem: null },
        { id: "b", defasagem: 2 },
      ],
      coberturaMinima: undefined,
    });
    expect(validarDuplicacao({ mes: "2027-04", pessoas: [{ id: "a" }], cobertura_minima: null }).coberturaMinima).toBeNull();
    expect(validarDuplicacao({ mes: "2027-04", pessoas: [{ id: "a" }], cobertura_minima: 3 }).coberturaMinima).toBe(3);
    const muitas = Array.from({ length: 201 }, (_, i) => ({ id: `p${i}` }));
    for (const ruim of [
      null,
      {},
      { mes: "2027-13", pessoas: [{ id: "a" }] },
      { mes: "2027-4", pessoas: [{ id: "a" }] },
      { mes: "2027-04", pessoas: [] },
      { mes: "2027-04", pessoas: muitas },
      { mes: "2027-04", pessoas: [{ id: "a" }, { id: "a" }] },
      { mes: "2027-04", pessoas: [{ id: "a" }], cobertura_minima: 0 },
      { mes: "2027-04", pessoas: [{ id: "a" }], filial: "x" },
      { mes: "2027-04", pessoas: [{ id: "a" }], padrao: "x" },
    ]) {
      recusa(() => validarDuplicacao(ruim));
    }
  });
});

describe("[P5] as migrations da 2-2 não usam o valor novo do enum", () => {
  const ler = (nome: string) =>
    readFileSync(join(__dirname, "../../../prisma/migrations", nome, "migration.sql"), "utf8")
      .split("\n")
      .filter((l) => !l.trimStart().startsWith("--"))
      .join("\n")
      .trim();

  it("o ADD VALUE fica sozinho na primeira, e 'PUBLISHED' não aparece em nenhuma outra instrução", () => {
    const status = ler("20261204050000_escala_publicada_status");
    const colunas = ler("20261204050100_escala_publicada");
    expect(status).toBe(`ALTER TYPE "ScheduleStatus" ADD VALUE IF NOT EXISTS 'PUBLISHED';`);
    expect(colunas).not.toMatch(/PUBLISHED/);
    expect(colunas).not.toMatch(/\b(DEFAULT|UPDATE\s+"|CHECK|INSERT|DELETE\s+FROM)\b/i);
    // Só a tabela da própria fase 2 muda.
    expect([...colunas.matchAll(/ALTER TABLE "(\w+)"/g)].map((m) => m[1])).toEqual(Array(5).fill("Schedule"));
  });
});
