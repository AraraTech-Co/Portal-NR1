import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Express } from "express";
import request from "supertest";
import { createApp } from "../../src/app";
import prisma from "../../src/model/prisma";

/**
 * A explicação da questão no cadastro de curso manual (fatia 4-4): o
 * `POST /api/trainings` grava `questions[].explanation` na questão certa, com
 * trim; ausente, nula ou só espaços grava null; outro tipo dá 400 sem gravar
 * nada. O curso manual com explicação ganha a revisão da 4-3 só para quem
 * recebe o gabarito. [F4-4]
 *
 * Exige a organização do `scripts/seed-teste-org.ts`. Os cursos criados aqui
 * são apagados, com matrículas, avisos e auditoria.
 */
const ORG_ID = "aaaaaaaa-0001-4000-8000-000000000001";
const SENHA = "teste1234";
const as = (t: string) => ({ Authorization: `Bearer ${t}` });

let app: Express;
const token: Record<string, string> = {};
const uid: Record<string, string> = {};
const cursos: string[] = [];

const criar = (corpo: Record<string, unknown>, quem = "rh") =>
  request(app).post("/api/trainings").set(as(token[quem])).send(corpo);

async function criarOk(corpo: Record<string, unknown>) {
  const res = await criar(corpo);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  cursos.push(res.body.training.id);
  return res.body.training.id as string;
}

const questoesDoBanco = (trainingId: string) =>
  prisma.trainingQuestion.findMany({ where: { trainingId }, orderBy: { order: "asc" } });

async function limpar() {
  if (cursos.length === 0) return;
  await prisma.notification.deleteMany({ where: { entityType: "Training", entityId: { in: cursos } } });
  await prisma.auditEvent.deleteMany({ where: { entityType: "Training", entityId: { in: cursos } } });
  await prisma.training.deleteMany({ where: { id: { in: cursos } } });
  cursos.length = 0;
}

beforeAll(async () => {
  app = createApp();
  for (const [papel, login] of Object.entries({ rh: "teste.rh", colaborador: "teste.colaborador" })) {
    const res = await request(app).post("/api/auth").send({ login, password: SENHA });
    expect(res.status, `login de ${login}`).toBe(200);
    token[papel] = res.body.token;
    uid[papel] = (await prisma.user.findFirstOrThrow({ where: { login } })).id;
  }
});

beforeEach(limpar);
afterAll(limpar);

describe("o cadastro grava a explicação [F4-4]", () => {
  it("na questão certa, com trim; a questão sem explicação fica null", async () => {
    /* Enviadas fora da ordem: a explicação tem de seguir a questão, não a posição no corpo. */
    const id = await criarOk({
      title: `Manual explicação ${Date.now()}`,
      kind: "ONLINE",
      audience: "ALL",
      questions: [
        { order: 2, prompt: "Q2?", options: ["A2", "B2"], correct_index: 1 },
        { order: 1, prompt: "Q1?", options: ["A1", "B1"], correct_index: 0, explanation: "  Porque A1.  " },
      ],
    });
    const qs = await questoesDoBanco(id);
    expect(qs.map((q) => [q.prompt, q.explanation])).toEqual([
      ["Q1?", "Porque A1."],
      ["Q2?", null],
    ]);
  });

  it.each([
    ["só espaços", "   "],
    ["null", null],
    ["texto vazio", ""],
  ])("%s grava null", async (_nome, valor) => {
    const id = await criarOk({
      title: `Manual vazio ${Date.now()}`,
      kind: "ONLINE",
      questions: [{ prompt: "Q?", options: ["A", "B"], correct_index: 0, explanation: valor }],
    });
    expect((await questoesDoBanco(id)).map((q) => q.explanation)).toEqual([null]);
  });
});

describe("explicação que não é texto é recusada [F4-4]", () => {
  it.each([
    ["número", 5],
    ["zero", 0],
    ["objeto", { texto: "x" }],
    ["lista", ["x"]],
    ["booleano", true],
  ])("%s: 400 com a mensagem, e nada fica gravado", async (_nome, valor) => {
    const marca = `Manual inválido ${Date.now()} ${Math.random()}`;
    const res = await criar({
      title: marca,
      kind: "ONLINE",
      questions: [
        { prompt: `${marca} Q1?`, options: ["A", "B"], correct_index: 0, explanation: "Certa." },
        { prompt: `${marca} Q2?`, options: ["A", "B"], correct_index: 1, explanation: valor },
      ],
    });
    /* Se um dia a recusa falhar e o curso for criado, ele ainda é apagado. */
    if (res.body?.training?.id) cursos.push(res.body.training.id);
    expect(res.status, JSON.stringify(res.body)).toBe(400);
    expect(res.body.message).toBe("A explicação da pergunta precisa ser texto.");
    /* Regressão: quem garante é a transação do create, não a ordem da conferência. */
    expect(await prisma.training.count({ where: { title: marca } })).toBe(0);
    expect(await prisma.trainingQuestion.count({ where: { prompt: { startsWith: marca } } })).toBe(0);
  });
});

describe("o curso manual com explicação ganha a revisão só para quem recebe o gabarito [F4-4]", () => {
  async function cursoParaTodos() {
    const id = await criarOk({
      title: `Manual revisão ${Date.now()}`,
      kind: "ONLINE",
      audience: "ALL",
      passing_score: 50,
      questions: [
        { prompt: "Q1?", options: ["A1", "B1"], correct_index: 0, explanation: "Porque A1." },
        { prompt: "Q2?", options: ["A2", "B2"], correct_index: 1 },
      ],
    });
    return { id, qs: await questoesDoBanco(id) };
  }

  async function entregar(id: string, qs: { id: string }[], quem: string) {
    await prisma.trainingEnrollment.create({
      data: { trainingId: id, userId: uid[quem], status: "IN_PROGRESS", startedAt: new Date() },
    });
    return request(app)
      .post(`/api/trainings/${id}/complete`)
      .set(as(token[quem]))
      .send({ answers: [{ question_id: qs[0].id, index: 1 }, { question_id: qs[1].id, index: 1 }] });
  }

  it("o RH recebe a revisão com a explicação", async () => {
    const { id, qs } = await cursoParaTodos();
    const res = await entregar(id, qs, "rh");
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.revisao).toEqual([
      { question_id: qs[0].id, ordem: 1, enunciado: "Q1?", opcoes: ["A1", "B1"], marcada: 1, correta: 0, explicacao: "Porque A1." },
      { question_id: qs[1].id, ordem: 2, enunciado: "Q2?", opcoes: ["A2", "B2"], marcada: 1, correta: 1, explicacao: null },
    ]);
  });

  it("o colaborador do mesmo curso não recebe revisão nem explicação", async () => {
    const { id, qs } = await cursoParaTodos();
    const get = await request(app).get(`/api/trainings/${id}`).set(as(token.colaborador));
    expect(get.status, JSON.stringify(get.body)).toBe(200);
    for (const q of get.body.training.questions) expect(Object.keys(q).sort()).toEqual(["id", "options", "order", "prompt"]);
    const res = await entregar(id, qs, "colaborador");
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.passed).toBe(true);
    expect(Object.keys(res.body).sort()).toEqual(["enrollment", "passed", "passing_score"]);
  });

  it("curso cadastrado sem nenhuma explicação: questões com null e sem revisão para o RH", async () => {
    const id = await criarOk({
      title: `Manual sem explicação ${Date.now()}`,
      kind: "ONLINE",
      questions: [{ prompt: "Q?", options: ["A", "B"], correct_index: 0 }],
    });
    const qs = await questoesDoBanco(id);
    expect(qs.map((q) => q.explanation)).toEqual([null]);
    await prisma.trainingEnrollment.create({
      data: { trainingId: id, userId: uid.rh, status: "IN_PROGRESS", startedAt: new Date() },
    });
    const res = await request(app)
      .post(`/api/trainings/${id}/complete`)
      .set(as(token.rh))
      .send({ answers: [{ question_id: qs[0].id, index: 0 }] });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).not.toHaveProperty("revisao");
  });
});
