import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../src/app";
import prisma from "../../src/model/prisma";

/**
 * O Histórico da fiscalização não lista nada do canal de ética: nem o
 * recebimento, nem o que o comitê fez, nem a composição do comitê. O resto
 * da trilha continua.
 *
 * Exige a organização do `scripts/seed-teste-org.ts`.
 */
const ORG = "aaaaaaaa-0001-4000-8000-000000000001";
const SENHA = "teste1234";
const SUFIXO = Date.now().toString(36);
const ACOES_DO_CANAL = [
  "ethics_report.create",
  "ethics_report.update_status",
  "ethics_report.cited",
  "ethics_report.triage",
  "ethics_committee.set",
];
const ids: string[] = [];
const doCanal = (i: number) => `etica-${SUFIXO}-${i}`;
const deControle = `controle-${SUFIXO}`;

let app: Express;

async function entrar(login: string) {
  const res = await request(app).post("/api/auth").send({ login, password: SENHA });
  expect(res.status, login).toBe(200);
  return { Authorization: `Bearer ${res.body.token as string}` };
}

beforeAll(async () => {
  app = createApp();
  const autor = await prisma.user.findFirstOrThrow({
    where: { login: "teste.colaborador" },
    select: { id: true },
  });
  /* Mais novos que tudo, para caberem no limite mesmo com a trilha cheia. */
  const agora = Date.now() + 60_000;
  for (const [i, action] of ACOES_DO_CANAL.entries()) {
    const e = await prisma.auditEvent.create({
      data: {
        organizationId: ORG,
        actorId: autor.id,
        action,
        entityType: action.startsWith("ethics_committee") ? "EthicsCommittee" : "EthicsReport",
        entityId: doCanal(i),
        createdAt: new Date(agora + i),
      },
      select: { id: true },
    });
    ids.push(e.id);
  }
  const c = await prisma.auditEvent.create({
    data: {
      organizationId: ORG,
      actorId: autor.id,
      action: "hazard.create",
      entityType: "Hazard",
      entityId: deControle,
      createdAt: new Date(agora),
    },
    select: { id: true },
  });
  ids.push(c.id);
});

afterAll(async () => {
  await prisma.auditEvent.deleteMany({ where: { id: { in: ids } } });
});

describe("o Histórico da fiscalização sem o canal de ética", () => {
  for (const login of ["teste.sst", "teste.master"]) {
    it(`${login}: o resto da trilha aparece, o canal de ética não`, async () => {
      const res = await request(app).get("/api/fiscalizacao/historico?limit=200").set(await entrar(login));
      expect(res.status, JSON.stringify(res.body).slice(0, 200)).toBe(200);
      const eventos = res.body.events as { action: string; entity_id: string }[];
      expect(eventos.some((e) => e.entity_id === deControle), "o evento de controle está").toBe(true);
      expect(eventos.filter((e) => e.action.startsWith("ethics_"))).toEqual([]);
    });
  }

  it("nem pedindo só as denúncias", async () => {
    const res = await request(app)
      .get("/api/fiscalizacao/historico?limit=200&entity_type=EthicsReport")
      .set(await entrar("teste.master"));
    expect(res.status).toBe(200);
    expect(res.body.events).toEqual([]);
  });
});
