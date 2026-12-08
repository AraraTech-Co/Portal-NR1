import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { Prisma } from "@prisma/client";
import { createApp } from "../../src/app";
import prisma from "../../src/model/prisma";

/**
 * Ferramentas de RH: erro inesperado responde "Erro interno." e o detalhe vai
 * para o log, resumido. Nas cinco que já respondiam 500 genérico a qualquer
 * erro, um erro com status vindo de helper continua 500 genérico.
 *
 * Exige a organização do `scripts/seed-teste-org.ts`.
 */
/*
  Os módulos reais da trilha seguem A VALIDAR, e sem aprovado a lista não
  chega ao banco. Aqui o helper devolve um módulo aprovado de mentira, só
  para a rota chegar à leitura do Prisma.
*/
vi.mock("../../src/helper/trilha", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/helper/trilha")>();
  return {
    ...real,
    modulosDaTrilha: () => [
      {
        chave: "tx-erro-500",
        nome: "Módulo de teste",
        ordem: 1,
        versao: 1,
        aprovacao: { aprovadoEm: "2026-12-01", parecer: "PJ-TESTE" },
        duracaoMinutos: 10,
        slides: [],
        questoes: [],
      },
    ],
  };
});

const ORG_ID = "aaaaaaaa-0001-4000-8000-000000000001";
const SENHA = "teste1234";
const GENERICO = { message: "Erro interno." };
const MODULOS = [
  "ferramenta_custo",
  "ferramenta_desligamento",
  "ferramenta_escala",
  "ferramenta_contrato",
  "ferramenta_trilha",
];

const MENSAGEM_TECNICA = [
  "",
  "Invalid `prisma.docTemplate.findMany()` invocation in",
  "/app/server/src/controller/FerramentaContratoController.ts:120:43",
  "Can't reach database server at `db-interno:5432`",
].join("\n");

function erroTecnico() {
  return new Prisma.PrismaClientKnownRequestError(MENSAGEM_TECNICA, {
    code: "P1001",
    clientVersion: "6.0.0",
  });
}

/** Erro com status de helper e mensagem: nas cinco, não pode aparecer. */
function erroComStatus() {
  return Object.assign(new Error("Mensagem de helper que não é desta rota."), { status: 404 });
}

let app: Express;
let token = "";
const criados: string[] = [];

/*
  O delegate do Prisma é um proxy: o `restore` do `vi.spyOn` o deixa quebrado.
  Troca e volta por atribuição.
*/
const devolver: Array<() => void> = [];
function forcar<T extends object>(alvo: T, metodo: string, impl: (...a: unknown[]) => unknown) {
  const original = (alvo as Record<string, unknown>)[metodo];
  const falso = vi.fn(impl);
  (alvo as Record<string, unknown>)[metodo] = falso;
  devolver.push(() => {
    (alvo as Record<string, unknown>)[metodo] = original;
  });
  return falso;
}

let saida: string[] = [];
function capturarSaida() {
  saida = [];
  const guardar = (...args: unknown[]) => {
    saida.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a) ?? String(a))).join(" "));
  };
  for (const metodo of ["error", "warn", "log", "info"] as const) {
    vi.spyOn(console, metodo).mockImplementation(guardar);
  }
}

beforeAll(async () => {
  app = createApp();
  const master = await prisma.user.findFirstOrThrow({ where: { login: "teste.master" } });
  for (const moduleId of MODULOS) {
    const ja = await prisma.organizationModule.findUnique({
      where: { organizationId_moduleId: { organizationId: ORG_ID, moduleId } },
    });
    if (!ja) {
      await prisma.organizationModule.create({
        data: { organizationId: ORG_ID, moduleId, enabledById: master.id },
      });
      criados.push(moduleId);
    }
  }
  const res = await request(app).post("/api/auth").send({ login: "teste.rh", password: SENHA });
  expect(res.status, "login de teste.rh").toBe(200);
  token = res.body.token;
});

afterEach(() => {
  while (devolver.length > 0) devolver.pop()!();
  vi.restoreAllMocks();
});

afterAll(async () => {
  await prisma.organizationModule.deleteMany({
    where: { organizationId: ORG_ID, moduleId: { in: criados } },
  });
});

type Caso = { nome: string; alvo: () => object; metodo: string; caminho: string; soGenerico: boolean };
const CASOS: Caso[] = [
  { nome: "custo", alvo: () => prisma.costRateTable, metodo: "findMany", caminho: "/api/ferramentas/custo/tabelas", soGenerico: true },
  { nome: "regras de rescisão", alvo: () => prisma.terminationRuleSet, metodo: "findMany", caminho: "/api/ferramentas/custo/regras-de-rescisao", soGenerico: true },
  { nome: "desligamento", alvo: () => prisma.checklistTemplate, metodo: "findMany", caminho: "/api/ferramentas/desligamento/modelos", soGenerico: true },
  { nome: "escala", alvo: () => prisma.shiftPattern, metodo: "findMany", caminho: "/api/ferramentas/escala/padroes", soGenerico: true },
  { nome: "contrato", alvo: () => prisma.docTemplate, metodo: "findMany", caminho: "/api/ferramentas/contrato/modelos", soGenerico: true },
  { nome: "trilha", alvo: () => prisma.training, metodo: "findMany", caminho: "/api/ferramentas/trilha", soGenerico: false },
];

describe("erro inesperado nas ferramentas", () => {
  it.each(CASOS)("$nome: 500 genérico e a linha no log", async (caso) => {
    capturarSaida();
    const espiao = forcar(caso.alvo(), caso.metodo, () => Promise.reject(erroTecnico()));
    const res = await request(app).get(caso.caminho).set("Authorization", `Bearer ${token}`);
    expect(espiao, "o erro forçado foi alcançado pela rota").toHaveBeenCalled();
    expect(res.status).toBe(500);
    expect(res.body).toEqual(GENERICO);
    const texto = JSON.stringify(res.body);
    for (const proibido of ["/app/", ".ts:", "invocation", "db-interno", "P1001"]) {
      expect(texto).not.toContain(proibido);
    }
    const linha = saida.find((s) => s.includes("[erro inesperado]"));
    expect(linha, "o erro foi registrado").toBeTruthy();
    expect(linha).toContain(`GET ${caso.caminho}`);
    expect(linha).toContain("P1001");
    expect(linha).not.toContain("db-interno");
  });

  it.each(CASOS.filter((c) => c.soGenerico))(
    "$nome: erro com status de helper continua 500 genérico, como antes",
    async (caso) => {
      capturarSaida();
      const espiao = forcar(caso.alvo(), caso.metodo, () => Promise.reject(erroComStatus()));
      const res = await request(app).get(caso.caminho).set("Authorization", `Bearer ${token}`);
      expect(espiao).toHaveBeenCalled();
      expect(res.status).toBe(500);
      expect(res.body).toEqual(GENERICO);
      expect(saida.some((s) => s.includes("[erro inesperado]"))).toBe(true);
    },
  );

  it("trilha: erro com status passa a mensagem, como as rotas do master", async () => {
    capturarSaida();
    forcar(prisma.training, "findMany", () => Promise.reject(erroComStatus()));
    const res = await request(app).get("/api/ferramentas/trilha").set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ message: "Mensagem de helper que não é desta rota." });
  });
});
