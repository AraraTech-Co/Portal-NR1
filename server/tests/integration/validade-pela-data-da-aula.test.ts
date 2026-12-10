import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../src/app";
import prisma from "../../src/model/prisma";

/**
 * Na turma presencial, a validade do certificado conta da data da aula, e não
 * do dia em que a presença foi lançada. Vale para a turma registrada já com a
 * lista e para a turma agendada que recebe a presença depois.
 *
 * Exige a organização do `scripts/seed-teste-org.ts`.
 */
const SENHA = "teste1234";
const SUFIXO = Date.now().toString(36);

let app: Express;
let rh: { token: string; user: { id: string } };
let colaborador: { token: string; user: { id: string } };

async function entrar(login: string) {
  const res = await request(app).post("/api/auth").send({ login, password: SENHA });
  expect(res.status, `login de ${login}`).toBe(200);
  return res.body as { token: string; user: { id: string } };
}
const as = (token: string) => ({ Authorization: `Bearer ${token}` });

async function cursoPresencial(nome: string) {
  const res = await request(app)
    .post("/api/trainings")
    .set(as(rh.token))
    .send({ title: `${nome} ${SUFIXO}`, kind: "CLASSROOM", validity_months: 12, duration_minutes: 120 });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.training.id as string;
}

async function vencimento(trainingId: string) {
  const e = await prisma.trainingEnrollment.findUniqueOrThrow({
    where: { trainingId_userId: { trainingId, userId: colaborador.user.id } },
    select: { status: true, expiresAt: true },
  });
  expect(e.status).toBe("COMPLETED");
  return e.expiresAt!.toISOString().slice(0, 10);
}

beforeAll(async () => {
  app = createApp();
  rh = await entrar("teste.rh");
  colaborador = await entrar("teste.colaborador");
});

describe("validade da turma presencial pela data da aula", () => {
  it("turma registrada com a presença: vence um período depois da aula", async () => {
    const curso = await cursoPresencial("Validade registrada");
    const res = await request(app)
      .post(`/api/trainings/${curso}/turmas`)
      .set(as(rh.token))
      .send({
        held_at: "2026-03-10",
        instructor_name: "Instrutor",
        attendees: [{ user_id: colaborador.user.id, present: true }],
      });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(await vencimento(curso)).toBe("2027-03-10");
  });

  it("turma agendada com a presença lançada depois: vence pela data da aula", async () => {
    const curso = await cursoPresencial("Validade agendada");
    const futura = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
    const res = await request(app)
      .post(`/api/trainings/${curso}/turmas`)
      .set(as(rh.token))
      .send({ held_at: futura, instructor_name: "Instrutor" });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const turma = await prisma.trainingSession.findFirstOrThrow({
      where: { trainingId: curso },
      select: { id: true },
    });
    /* A aula aconteceu: a data passa para o passado, como se o tempo tivesse andado. */
    await prisma.trainingSession.update({
      where: { id: turma.id },
      data: { heldAt: new Date("2026-04-20T00:00:00.000Z") },
    });
    const presenca = await request(app)
      .post(`/api/trainings/${curso}/turmas/${turma.id}/presenca`)
      .set(as(rh.token))
      .send({ attendees: [{ user_id: colaborador.user.id, present: true }] });
    expect(presenca.status, JSON.stringify(presenca.body)).toBe(200);
    expect(await vencimento(curso)).toBe("2027-04-20");
  });
});
