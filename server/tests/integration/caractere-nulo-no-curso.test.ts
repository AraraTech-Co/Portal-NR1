import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Express } from "express";
import request from "supertest";
import { createApp } from "../../src/app";
import prisma from "../../src/model/prisma";

/**
 * O cadastro de curso recusa com 400 o caractere nulo em qualquer texto do
 * corpo (título, conteúdo, slide, enunciado, opção, explicação, certificado),
 * antes de gravar qualquer coisa. Outros caracteres de controle seguem como
 * antes.
 *
 * Exige a organização do `scripts/seed-teste-org.ts`. Os cursos criados aqui
 * são apagados, com a auditoria.
 */
const SENHA = "teste1234";
const NULO = "\u0000";
let app: Express;
let token = "";
const marca = `Nulo ${Date.now()}`;

const corpo = () => ({
  title: `${marca} curso`,
  kind: "ONLINE",
  summary: "Conteúdo.",
  instructor_name: "Instrutora",
  slides: [{ title: "S1", body: "Corpo do slide." }],
  questions: [
    { prompt: "Q1?", options: ["A", "B"], correct_index: 0, explanation: "Porque A." },
    { prompt: "Q2?", options: ["C", "D"], correct_index: 1 },
  ],
});

async function limpar() {
  const ids = (await prisma.training.findMany({ where: { title: { startsWith: marca } }, select: { id: true } })).map((t) => t.id);
  await prisma.auditEvent.deleteMany({ where: { entityType: "Training", entityId: { in: ids } } });
  await prisma.training.deleteMany({ where: { id: { in: ids } } });
}

beforeAll(async () => {
  app = createApp();
  const res = await request(app).post("/api/auth").send({ login: "teste.rh", password: SENHA });
  expect(res.status).toBe(200);
  token = res.body.token;
});

afterAll(limpar);

const criar = (b: unknown) => request(app).post("/api/trainings").set({ Authorization: `Bearer ${token}` }).send(b as object);

describe("o caractere nulo é recusado com 400, sem gravar nada", () => {
  type Corpo = ReturnType<typeof corpo>;
  const casos: [string, (b: Corpo) => void][] = [
    ["título", (b) => (b.title = `${marca} cur${NULO}so`)],
    ["conteúdo", (b) => (b.summary = `Con${NULO}teúdo.`)],
    ["quem ministra", (b) => (b.instructor_name = `Instru${NULO}tora`)],
    ["corpo do slide", (b) => (b.slides[0].body = `Corpo${NULO}`)],
    ["enunciado da segunda questão", (b) => (b.questions[1].prompt = `Q2${NULO}?`)],
    ["opção da segunda questão", (b) => (b.questions[1].options[1] = `D${NULO}`)],
    ["explicação", (b) => (b.questions[0].explanation = `Porque${NULO} A.`)],
    ["só o nulo", (b) => (b.summary = NULO)],
  ];

  it.each(casos)("%s", async (_nome, estragar) => {
    const b = corpo();
    estragar(b);
    const res = await criar(b);
    expect(res.status, JSON.stringify(res.body)).toBe(400);
    expect(res.body).toEqual({ message: "O texto não pode ter o caractere nulo." });
    expect(await prisma.training.count({ where: { title: { startsWith: marca } } })).toBe(0);
  });
});

describe("o que não tem nulo segue como antes", () => {
  it("o mesmo corpo sem nulo cria o curso, com as questões", async () => {
    const res = await criar(corpo());
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(await prisma.trainingQuestion.count({ where: { trainingId: res.body.training.id } })).toBe(2);
    await limpar();
  });

  it("outro caractere de controle não é assunto desta regra: o curso é criado", async () => {
    const b = corpo();
    b.summary = "Linha\u0001um.";
    const res = await criar(b);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    await limpar();
  });

  it("corpo aninhado em 100 mil níveis, num campo que o cadastro ignora: cria o curso como antes; com o nulo no fundo, 400", async () => {
    const fundo = (folha: string) => `${"[".repeat(100_000)}${JSON.stringify(folha)}${"]".repeat(100_000)}`;
    const cru = (folha: string) => JSON.stringify({ ...corpo(), extra: "<fundo>" }).replace('"<fundo>"', fundo(folha));
    const enviar = (texto: string) =>
      request(app).post("/api/trainings").set({ Authorization: `Bearer ${token}` }).set("Content-Type", "application/json").send(texto);
    const ok = await enviar(cru("x"));
    expect(ok.status, JSON.stringify(ok.body).slice(0, 300)).toBe(201);
    await limpar();
    const nulo = await enviar(cru(`x${NULO}`));
    expect(nulo.status, JSON.stringify(nulo.body).slice(0, 300)).toBe(400);
    expect(nulo.body).toEqual({ message: "O texto não pode ter o caractere nulo." });
    expect(await prisma.training.count({ where: { title: { startsWith: marca } } })).toBe(0);
  });

  it("título vazio continua com a mensagem de antes", async () => {
    const res = await criar({ ...corpo(), title: "  " });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe("Informe title.");
  });
});
