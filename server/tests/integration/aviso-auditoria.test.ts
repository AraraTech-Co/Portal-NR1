import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Express } from "express";
import request from "supertest";
import { createApp } from "../../src/app";
import prisma from "../../src/model/prisma";

/**
 * A auditoria do aviso pelo próprio mural: criar grava `announcement.create`
 * com o tipo e as unidades, e retirar grava `announcement.withdraw` com o
 * motivo. Desde a fase 2-2 esse código é compartilhado com a escala
 * publicada (`helper/announcement-create.ts`); os testes do mural não
 * conferiam a auditoria. [S3-G] [S3-I] [F2-2]
 *
 * Exige a organização do `scripts/seed-teste-org.ts`.
 */
const ORG_ID = "aaaaaaaa-0001-4000-8000-000000000001";
const EST = "aaaaaaaa-0001-4000-8000-000000000011";
const as = (t: string) => ({ Authorization: `Bearer ${t}` });

let app: Express;
let token: string;
let rhId: string;
const criados: string[] = [];

beforeAll(async () => {
  app = createApp();
  const res = await request(app).post("/api/auth").send({ login: "teste.rh", password: "teste1234" });
  expect(res.status).toBe(200);
  token = res.body.token;
  rhId = (await prisma.user.findFirstOrThrow({ where: { login: "teste.rh" } })).id;
});

afterAll(async () => {
  await prisma.notification.deleteMany({ where: { entityType: "Announcement", entityId: { in: criados } } });
  await prisma.auditEvent.deleteMany({ where: { entityType: "Announcement", entityId: { in: criados } } });
  await prisma.announcement.deleteMany({ where: { id: { in: criados } } });
});

describe("auditoria do aviso pelo mural [F2-2]", () => {
  it("criar e retirar gravam a auditoria, com o autor, as unidades e o motivo", async () => {
    const criado = await request(app)
      .post("/api/announcements")
      .set(as(token))
      .send({ kind: "NOTICE", title: "Auditoria do aviso", body: "Texto.", establishment_ids: [EST] });
    expect(criado.status, JSON.stringify(criado.body)).toBe(201);
    const id = criado.body.announcement.id as string;
    criados.push(id);
    const criacao = await prisma.auditEvent.findMany({ where: { entityType: "Announcement", entityId: id, action: "announcement.create" } });
    expect(criacao.map((x) => [x.organizationId, x.actorId, x.after])).toEqual([[ORG_ID, rhId, { kind: "NOTICE", establishmentIds: [EST] }]]);

    const retirado = await request(app).post(`/api/announcements/${id}/retirar`).set(as(token)).send({ reason: "Saiu errado." });
    expect(retirado.status, JSON.stringify(retirado.body)).toBe(200);
    const retirada = await prisma.auditEvent.findMany({ where: { entityType: "Announcement", entityId: id, action: "announcement.withdraw" } });
    expect(retirada.map((x) => [x.organizationId, x.actorId, x.after])).toEqual([[ORG_ID, rhId, { reason: "Saiu errado." }]]);
  });
});
