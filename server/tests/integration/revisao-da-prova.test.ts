import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Express } from "express";
import request from "supertest";
import { createApp } from "../../src/app";
import prisma from "../../src/model/prisma";

/**
 * A revisão da prova (fatia 4-3): depois de entregar, quem recebe o gabarito
 * vê, em curso com explicação, cada questão com a opção marcada, a certa e a
 * explicação, passando ou não, e também refazendo. Quem não recebe o gabarito
 * não vê revisão nem explicação, em nenhuma rota. Curso sem explicação
 * responde como antes. [F4-3]
 *
 * Exige a organização do `scripts/seed-teste-org.ts`. Os cursos criados aqui
 * são apagados, com matrículas e avisos.
 */
const ORG_ID = "aaaaaaaa-0001-4000-8000-000000000001";
const SENHA = "teste1234";
const as = (t: string) => ({ Authorization: `Bearer ${t}` });

let app: Express;
const token: Record<string, string> = {};
const uid: Record<string, string> = {};
const cursos: string[] = [];

const QUESTOES = [
  { prompt: "Q1?", options: ["A1", "B1", "C1"], correctIndex: 0, explanation: "Porque A1." },
  { prompt: "Q2?", options: ["A2", "B2"], correctIndex: 1, explanation: "Porque B2." },
  { prompt: "Q3?", options: ["A3", "B3", "C3"], correctIndex: 2, explanation: null },
];

async function curso(opts: { audience: "ALL" | "MANAGEMENT"; comExplicacao: boolean; nota?: number }) {
  const t = await prisma.training.create({
    data: {
      organizationId: ORG_ID,
      title: `Revisão ${opts.audience} ${Date.now()}`,
      category: "Teste",
      kind: "ONLINE",
      audience: opts.audience,
      passingScore: opts.nota ?? 70,
      createdById: uid.rh,
      questions: {
        /* Gravadas fora da ordem: a revisão tem de seguir `order`, não a ordem em que o banco devolve. */
        create: [2, 0, 1].map((i) => {
          const q = QUESTOES[i];
          return { order: i + 1, prompt: q.prompt, options: q.options, correctIndex: q.correctIndex, explanation: opts.comExplicacao ? q.explanation : null };
        }),
      },
    },
    include: { questions: { orderBy: { order: "asc" } } },
  });
  cursos.push(t.id);
  return t;
}

async function matricular(trainingId: string, quem: string, dados: Record<string, unknown> = {}) {
  await prisma.trainingEnrollment.create({ data: { trainingId, userId: uid[quem], status: "IN_PROGRESS", startedAt: new Date(), ...dados } });
}

const entregar = (id: string, answers: { question_id: string; index: number }[], quem = "rh") =>
  request(app).post(`/api/trainings/${id}/complete`).set(as(token[quem])).send({ answers });

const respostas = (t: Awaited<ReturnType<typeof curso>>, indices: number[]) => t.questions.map((q, i) => ({ question_id: q.id, index: indices[i] }));

async function limpar() {
  if (cursos.length === 0) return;
  await prisma.notification.deleteMany({ where: { entityType: "Training", entityId: { in: cursos } } });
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

describe("quem recebe o gabarito vê a revisão [F4-3]", () => {
  it("não passou: cada questão com a marcada, a certa e a explicação, na ordem", async () => {
    const t = await curso({ audience: "MANAGEMENT", comExplicacao: true, nota: 100 });
    await matricular(t.id, "rh");
    const res = await entregar(t.id, respostas(t, [0, 0, 2]));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.passed).toBe(false);
    expect(res.body.revisao).toEqual([
      { question_id: t.questions[0].id, ordem: 1, enunciado: "Q1?", opcoes: ["A1", "B1", "C1"], marcada: 0, correta: 0, explicacao: "Porque A1." },
      { question_id: t.questions[1].id, ordem: 2, enunciado: "Q2?", opcoes: ["A2", "B2"], marcada: 0, correta: 1, explicacao: "Porque B2." },
      { question_id: t.questions[2].id, ordem: 3, enunciado: "Q3?", opcoes: ["A3", "B3", "C3"], marcada: 2, correta: 2, explicacao: null },
    ]);
  });

  it("passou: a revisão vem junto com o certificado", async () => {
    const t = await curso({ audience: "MANAGEMENT", comExplicacao: true, nota: 60 });
    await matricular(t.id, "rh");
    const res = await entregar(t.id, respostas(t, [0, 1, 0]));
    expect(res.body.passed).toBe(true);
    expect(res.body.revisao.map((r: { marcada: number; correta: number }) => [r.marcada, r.correta])).toEqual([
      [0, 0],
      [1, 1],
      [0, 2],
    ]);
  });

  it("refazendo sem passar: a revisão vem, e o certificado que já tinha continua", async () => {
    const t = await curso({ audience: "MANAGEMENT", comExplicacao: true, nota: 70 });
    await matricular(t.id, "rh", { status: "COMPLETED", score: 10, completedAt: new Date(), certificateCode: `TR-T${Date.now()}`, expiresAt: new Date(Date.now() + 86_400_000) });
    const res = await entregar(t.id, respostas(t, [1, 0, 0]));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.passed).toBe(false);
    expect(res.body.message).toContain("continua valendo");
    expect(res.body.revisao.map((r: { marcada: number }) => r.marcada)).toEqual([1, 0, 0]);
  });

  it("o GET do curso traz a explicação a quem recebe o gabarito", async () => {
    const t = await curso({ audience: "MANAGEMENT", comExplicacao: true });
    const res = await request(app).get(`/api/trainings/${t.id}`).set(as(token.rh));
    expect(res.body.training.questions.map((q: { explanation: string | null }) => q.explanation)).toEqual(["Porque A1.", "Porque B2.", null]);
  });
});

describe("a regra é receber o gabarito, não o público do curso [F4-3]", () => {
  it("o RH, num curso para todos com explicação, recebe a revisão", async () => {
    const t = await curso({ audience: "ALL", comExplicacao: true });
    await matricular(t.id, "rh");
    const res = await entregar(t.id, respostas(t, [0, 1, 2]));
    expect(res.body.passed).toBe(true);
    expect(res.body.revisao.map((r: { explicacao: string | null }) => r.explicacao)).toEqual(["Porque A1.", "Porque B2.", null]);
  });
});

describe("a marcada nunca volta como veio [B1]", () => {
  type Resposta = Record<string, unknown>;
  /* A questão 2 (certa = 1, duas opções) recebe o valor do caso; as outras vão certas. */
  const CASOS: [string, (ids: string[]) => Resposta[]][] = [
    ["string", (ids) => [{ question_id: ids[0], index: 0 }, { question_id: ids[1], index: "1" }, { question_id: ids[2], index: 2 }]],
    ["fração", (ids) => [{ question_id: ids[0], index: 0 }, { question_id: ids[1], index: 1.5 }, { question_id: ids[2], index: 2 }]],
    ["negativo", (ids) => [{ question_id: ids[0], index: 0 }, { question_id: ids[1], index: -1 }, { question_id: ids[2], index: 2 }]],
    ["igual ao número de opções (a borda)", (ids) => [{ question_id: ids[0], index: 0 }, { question_id: ids[1], index: 2 }, { question_id: ids[2], index: 2 }]],
    ["fora das opções", (ids) => [{ question_id: ids[0], index: 0 }, { question_id: ids[1], index: 99 }, { question_id: ids[2], index: 2 }]],
    ["objeto", (ids) => [{ question_id: ids[0], index: 0 }, { question_id: ids[1], index: { valor: 1 } }, { question_id: ids[2], index: 2 }]],
    ["ausente", (ids) => [{ question_id: ids[0], index: 0 }, { question_id: ids[1] }, { question_id: ids[2], index: 2 }]],
    ["de outra questão", (ids) => [{ question_id: ids[0], index: 0 }, { question_id: "00000000-0000-4000-8000-000000000000", index: 1 }, { question_id: ids[2], index: 2 }]],
  ];

  it.each(CASOS)("%s: 200, marcada null e a nota de hoje", async (_nome, montar) => {
    const t = await curso({ audience: "MANAGEMENT", comExplicacao: true, nota: 100 });
    await matricular(t.id, "rh");
    const res = await request(app).post(`/api/trainings/${t.id}/complete`).set(as(token.rh)).send({ answers: montar(t.questions.map((q) => q.id)) });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.enrollment.score).toBe(67);
    expect(res.body.revisao.map((r: { marcada: unknown }) => r.marcada)).toEqual([0, null, 2]);
  });

  it("question_id repetido: as duas ficam null, e a nota é a de hoje (a primeira resposta conta)", async () => {
    const t = await curso({ audience: "MANAGEMENT", comExplicacao: true, nota: 100 });
    await matricular(t.id, "rh");
    const ids = t.questions.map((q) => q.id);
    const answers = [{ question_id: ids[0], index: 0 }, { question_id: ids[1], index: 1 }, { question_id: ids[1], index: 0 }];
    const res = await request(app).post(`/api/trainings/${t.id}/complete`).set(as(token.rh)).send({ answers });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.enrollment.score).toBe(67);
    expect(res.body.revisao.map((r: { marcada: unknown }) => r.marcada)).toEqual([0, null, null]);
  });

  it("contraste: o índice válido volta igual", async () => {
    const t = await curso({ audience: "MANAGEMENT", comExplicacao: true, nota: 100 });
    await matricular(t.id, "rh");
    const res = await entregar(t.id, respostas(t, [0, 1, 2]));
    expect(res.body.enrollment.score).toBe(100);
    expect(res.body.revisao.map((r: { marcada: unknown }) => r.marcada)).toEqual([0, 1, 2]);
  });
});

describe("quem não recebe o gabarito não vê nada [F4-3]", () => {
  it("o colaborador, num curso para todos com explicação: sem revisão no complete, sem explicação nem gabarito no GET", async () => {
    const t = await curso({ audience: "ALL", comExplicacao: true, nota: 100 });
    await matricular(t.id, "colaborador");
    const get = await request(app).get(`/api/trainings/${t.id}`).set(as(token.colaborador));
    expect(get.status).toBe(200);
    expect(Object.keys(get.body.training.questions[0]).sort()).toEqual(["id", "options", "order", "prompt"]);
    const res = await entregar(t.id, respostas(t, [0, 0, 2]), "colaborador");
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual(["enrollment", "message", "passed", "passing_score"]);
    expect(JSON.stringify(res.body)).not.toContain("Porque");
  });
});

describe("curso sem explicação responde como antes [F4-3]", () => {
  it("o RH, num curso feito à mão: sem o campo revisao, passando e não passando", async () => {
    const t = await curso({ audience: "ALL", comExplicacao: false, nota: 100 });
    await matricular(t.id, "rh");
    const falhou = await entregar(t.id, respostas(t, [1, 1, 2]));
    expect(Object.keys(falhou.body).sort()).toEqual(["enrollment", "message", "passed", "passing_score"]);
    const passou = await entregar(t.id, respostas(t, [0, 1, 2]));
    expect(passou.body.passed).toBe(true);
    expect(Object.keys(passou.body).sort()).toEqual(["enrollment", "passed", "passing_score"]);
  });
});
