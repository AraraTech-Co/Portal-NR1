import { afterEach, describe, expect, it, vi } from "vitest";
import type { Response } from "express";
import { Prisma } from "@prisma/client";
import { mensagemParaAPessoa, responderFalha, resumoDoErro } from "../../src/helper/falha";

type Falsa = { statusCode?: number; body?: unknown };

function resposta(req: Record<string, unknown> = { method: "GET", route: { path: "/api/x/:id" } }) {
  const r: Falsa & Record<string, unknown> = {
    req,
    status(n: number) {
      r.statusCode = n;
      return r;
    },
    json(b: unknown) {
      r.body = b;
      return r;
    },
  };
  return r as unknown as Response & Falsa;
}

let log: string[] = [];
function capturarLog() {
  log = [];
  vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => {
    log.push(a.map(String).join(" "));
  });
}

afterEach(() => vi.restoreAllMocks());

const comStatus = (status: unknown, message: string, extra: object = {}) =>
  Object.assign(new Error(message), { status }, extra);

describe("erro pensado para a pessoa: o corpo de antes", () => {
  it.each([400, 401, 403, 404, 409, 413, 422, 500, 503, 599])("status %i passa a mensagem", (st) => {
    capturarLog();
    const res = resposta();
    responderFalha(res, comStatus(st, "Texto para a pessoa."));
    expect(res.statusCode).toBe(st);
    expect(res.body).toEqual({ message: "Texto para a pessoa." });
    expect(log, "não é erro inesperado: nada no log").toEqual([]);
  });

  it("o code só vai quando a rota pede (formas B e C)", () => {
    const sem = resposta();
    responderFalha(sem, comStatus(409, "Já existe.", { code: "JA_EXISTE" }));
    expect(sem.body).toEqual({ message: "Já existe." });
    const com = resposta();
    responderFalha(com, comStatus(409, "Já existe.", { code: "JA_EXISTE" }), { comCode: true });
    expect(com.body).toEqual({ message: "Já existe.", code: "JA_EXISTE" });
    const vazio = resposta();
    responderFalha(vazio, comStatus(400, "Sem code."), { comCode: true });
    expect(vazio.body).toEqual({ message: "Sem code." });
  });

  it("mensagem vazia com status: o texto genérico, como antes", () => {
    const res = resposta();
    responderFalha(res, comStatus(400, ""));
    expect(res.statusCode).toBe(400);
    expect(res.body).toEqual({ message: "Erro interno." });
  });

  it("mensagemParaAPessoa devolve o texto só com status de resposta", () => {
    expect(mensagemParaAPessoa(comStatus(404, "Não achei."))).toBe("Não achei.");
    expect(mensagemParaAPessoa(new Error("técnico"))).toBeNull();
    expect(mensagemParaAPessoa(comStatus(200, "ok"))).toBeNull();
  });
});

describe("erro inesperado: 500 genérico", () => {
  const casos: Array<[string, unknown]> = [
    ["Error sem status", new Error("/app/server/src/x.ts:10 boom")],
    ["status texto", comStatus("400", "/app/x.ts")],
    ["status 200", comStatus(200, "/app/x.ts")],
    ["status 399", comStatus(399, "/app/x.ts")],
    ["status 600", comStatus(600, "/app/x.ts")],
    ["status 700", comStatus(700, "/app/x.ts")],
    ["status quebrado", comStatus(400.5, "/app/x.ts")],
    ["status NaN", comStatus(Number.NaN, "/app/x.ts")],
    ["string lançada", "/app/x.ts falhou"],
    ["null", null],
    ["undefined", undefined],
  ];
  it.each(casos)("%s", (_nome, err) => {
    capturarLog();
    const res = resposta();
    responderFalha(res, err);
    expect(res.statusCode).toBe(500);
    expect(res.body).toEqual({ message: "Erro interno." });
    expect(log.length, "o erro inesperado vai para o log").toBe(1);
  });
});

describe("o log", () => {
  it("leva o método e o padrão da rota, nunca o caminho nem a query", () => {
    capturarLog();
    const res = resposta({
      method: "POST",
      route: { path: "/api/invites/:token" },
      originalUrl: "/api/invites/TOKEN-SECRETO-123?cpf=52998224725",
      path: "/api/invites/TOKEN-SECRETO-123",
      query: { cpf: "52998224725" },
      body: { password: "senha-da-pessoa" },
      headers: { authorization: "Bearer abc.def" },
    });
    responderFalha(res, new Error("falhou"));
    const linha = log.join("\n");
    expect(linha).toContain("[erro inesperado]");
    expect(linha).toContain("POST /api/invites/:token");
    for (const proibido of ["TOKEN-SECRETO", "52998224725", "senha-da-pessoa", "abc.def"]) {
      expect(linha).not.toContain(proibido);
    }
  });

  it("sem rota casada, diz que está fora de rota", () => {
    capturarLog();
    responderFalha(resposta({ method: "GET" }), new Error("x"));
    expect(log.join("\n")).toContain("GET (fora de rota)");
  });

  it("erro conhecido do Prisma: nome, code, chaves do meta, target e a primeira linha", () => {
    const mensagem = [
      "",
      "Invalid `prisma.user.create()` invocation in",
      "/app/server/src/x.ts:4:32",
      "→ 4 data: { taxId: \"52998224725\" }",
      "Unique constraint failed on the fields: (`taxId`)",
    ].join("\n");
    const err = new Prisma.PrismaClientKnownRequestError(mensagem, {
      code: "P2002",
      clientVersion: "6.0.0",
      meta: { target: ["organizationId", "taxId"], modelName: "EmployeeProfile" },
    });
    const r = resumoDoErro(err);
    expect(r.erro).toBe("PrismaClientKnownRequestError");
    expect(r.code).toBe("P2002");
    expect(r.meta).toEqual(["target", "modelName"]);
    expect(r.target).toEqual(["organizationId", "taxId"]);
    expect(r.mensagem).toBe("Invalid `prisma.user.create()` invocation in");
    expect(JSON.stringify(r)).not.toContain("52998224725");
    expect(JSON.stringify(r)).not.toContain("/app/server/src/x.ts:4:32");
    expect((r.pilha as string[]).every((l) => l.startsWith("at "))).toBe(true);
  });

  /*
    Mensagem curta: o CPF e o salário cabem nos 300 primeiros caracteres,
    fora da primeira linha. Se o erro do Prisma caísse no ramo comum, o corte
    em 300 levaria os dois para o log.
  */
  const CURTA =
    '\nInvalid `prisma.user.create()` invocation:\n\n{ data: { taxId: "52998224725", salario: 9876.54 } }';

  it("erro de validação do Prisma com os dados nos 300 primeiros caracteres", () => {
    expect(CURTA.slice(0, 300), "contraste: o corte comum levaria o CPF").toContain("52998224725");
    expect(CURTA.slice(0, 300), "e o salário").toContain("9876.54");
    const err = new Prisma.PrismaClientValidationError(CURTA, { clientVersion: "6.0.0" });
    const texto = JSON.stringify(resumoDoErro(err));
    expect(texto).toContain('"erro":"PrismaClientValidationError"');
    expect(texto).not.toContain("52998224725");
    expect(texto).not.toContain("9876.54");
  });

  it("erro com nome de erro do Prisma que não é instância da classe: mesmo resumo", () => {
    const err = new Error(CURTA);
    err.name = "PrismaClientKnownRequestError";
    expect(err instanceof Prisma.PrismaClientKnownRequestError).toBe(false);
    const r = resumoDoErro(err);
    expect(r.erro).toBe("PrismaClientKnownRequestError");
    const texto = JSON.stringify(r);
    expect(texto).not.toContain("52998224725");
    expect(texto).not.toContain("9876.54");
  });

  it("o meta com valor que não é lista de nomes não entra, só as chaves", () => {
    const err = new Prisma.PrismaClientKnownRequestError("x", {
      code: "P2025",
      clientVersion: "6.0.0",
      meta: { cause: "Record 52998224725 not found", target: "52998224725" },
    });
    const r = resumoDoErro(err);
    expect(r.meta).toEqual(["cause", "target"]);
    expect(r.target).toBeUndefined();
    expect(JSON.stringify(r)).not.toContain("52998224725");
  });

  it("erro de inicialização do Prisma leva o errorCode", () => {
    const err = new Prisma.PrismaClientInitializationError("Can't reach\nsegunda", "6.0.0", "P1001");
    const r = resumoDoErro(err);
    expect(r.code).toBe("P1001");
    expect(r.mensagem).toBe("Can't reach");
  });

  it("outro erro: mensagem cortada em 300 e no máximo 15 linhas da pilha, só as `at`", () => {
    const err = new Error("a".repeat(1000));
    err.stack = [`Error: ${"a".repeat(1000)}`, ...Array.from({ length: 40 }, (_, i) => `    at f${i} (x.ts:${i})`)].join("\n");
    const r = resumoDoErro(err);
    expect((r.mensagem as string).length).toBe(300);
    expect(r.pilha).toHaveLength(15);
    expect((r.pilha as string[])[0]).toBe("at f0 (x.ts:0)");
  });

  it("a mensagem do erro nunca vai na resposta", () => {
    capturarLog();
    const res = resposta();
    responderFalha(res, new Error("segredo-na-mensagem"));
    expect(JSON.stringify(res.body)).not.toContain("segredo");
  });
});
