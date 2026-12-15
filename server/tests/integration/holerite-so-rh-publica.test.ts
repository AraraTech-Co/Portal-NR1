import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { rmSync } from "node:fs";
import { join } from "node:path";
import bcrypt from "bcryptjs";
import { AccountRole, Role } from "@prisma/client";
import { createApp } from "../../src/app";
import prisma from "../../src/model/prisma";
import { uploadsRoot } from "../../src/helper/uploads";
import { holerite } from "../helpers/pdf";
import payslips from "../../src/controller/PayslipController";

/**
 * Só o RH publica holerite e responde dúvida. O Dono e o Master acompanham a
 * lista do que foi publicado; o ADM loja vê só os próprios. O arquivo abre só
 * para o titular, para todos. [PL-1]
 *
 * Empresa própria do teste, com a Loja (código 0683). A Ana trabalha na Loja,
 * que o Otto (ADM loja) gere. Apagada no fim, com os arquivos gravados.
 */
const SUFIXO = Date.now().toString(36);
const SENHA = ["pl1", "so", "rh"].join("-");
const COMPETENCIA = "OUTUBRO/2026";

const as = (token: string) => ({ Authorization: `Bearer ${token}` });

type Pessoa = { id: string; token: string; nome: string; matricula: string };

let app: Express;
let orgId = "";
let contaId = "";
let lojaId = "";
const usuarios: string[] = [];
let rh: Pessoa;
let dono: Pessoa;
let master: Pessoa;
let adm: Pessoa;
let ana: Pessoa;

async function novaPessoa(apelido: string, nome: string, role: Role, matricula: string): Promise<Pessoa> {
  const login = `pl1.${apelido}.${SUFIXO}`.toLowerCase();
  const user = await prisma.user.create({
    data: { login, name: nome, passwordHash: await bcrypt.hash(SENHA, 4) },
  });
  usuarios.push(user.id);
  const membership = await prisma.membership.create({
    data: { userId: user.id, organizationId: orgId, role },
  });
  await prisma.accountMembership.create({
    data: { accountId: contaId, userId: user.id, role: AccountRole.USER },
  });
  await prisma.employeeProfile.create({
    data: { organizationId: orgId, userId: user.id, registration: matricula, establishmentId: lojaId },
  });
  if (role === Role.ADM_LOJA) {
    await prisma.managedEstablishment.create({
      data: { organizationId: orgId, membershipId: membership.id, establishmentId: lojaId, createdById: user.id },
    });
  }
  const res = await request(app).post("/api/auth").send({ login, password: SENHA });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return { id: user.id, token: res.body.token as string, nome, matricula };
}

const corpo = (quem: Pessoa, mes = 10) => ({
  user_id: quem.id,
  reference_month: mes,
  reference_year: 2026,
  file_name: "holerite.pdf",
  mime_type: "application/pdf",
  content_base64: holerite(quem.matricula, quem.nome.toUpperCase(), COMPETENCIA),
});

const lote = () => ({
  reference_month: 10,
  reference_year: 2026,
  file_name: "folha.pdf",
  mime_type: "application/pdf",
  content_base64: holerite("153", "ANA LIMA", COMPETENCIA),
});

async function publicar(quem: Pessoa) {
  const res = await request(app).post("/api/payslips").set(as(rh.token)).send(corpo(quem));
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.payslip.id as string;
}

const ids = (res: request.Response) => (res.body.payslips as { id: string }[]).map((p) => p.id);

let daAna = "";
let doDono = "";
let doAdm = "";

beforeAll(async () => {
  app = createApp();
  orgId = (await prisma.organization.create({ data: { name: `PL1 ${SUFIXO}` } })).id;
  contaId = (await prisma.account.create({ data: { organizationId: orgId, name: `Conta PL1 ${SUFIXO}` } })).id;
  lojaId = (
    await prisma.establishment.create({ data: { organizationId: orgId, name: `Loja ${SUFIXO}`, payrollCode: "0683" } })
  ).id;
  rh = await novaPessoa("rita", "Rita Rh", Role.RH, "101");
  dono = await novaPessoa("dora", "Dora Dona", Role.OWNER, "102");
  master = await novaPessoa("max", "Max Master", Role.MASTER, "103");
  adm = await novaPessoa("otto", "Otto Adm", Role.ADM_LOJA, "104");
  ana = await novaPessoa("ana", "Ana Lima", Role.COLABORADOR, "153");
  daAna = await publicar(ana);
  doDono = await publicar(dono);
  doAdm = await publicar(adm);
});

afterAll(async () => {
  if (!orgId) return;
  await prisma.notification.deleteMany({ where: { organizationId: orgId } });
  await prisma.auditEvent.deleteMany({ where: { organizationId: orgId } });
  await prisma.payslipQuestion.deleteMany({ where: { payslip: { organizationId: orgId } } });
  await prisma.payslipVersion.deleteMany({ where: { payslip: { organizationId: orgId } } });
  await prisma.payslip.deleteMany({ where: { organizationId: orgId } });
  await prisma.employeeProfile.deleteMany({ where: { organizationId: orgId } });
  await prisma.managedEstablishment.deleteMany({ where: { organizationId: orgId } });
  await prisma.accountMembership.deleteMany({ where: { accountId: contaId } });
  await prisma.membership.deleteMany({ where: { organizationId: orgId } });
  await prisma.token.deleteMany({ where: { userId: { in: usuarios } } });
  await prisma.user.deleteMany({ where: { id: { in: usuarios } } });
  await prisma.establishment.deleteMany({ where: { organizationId: orgId } });
  await prisma.account.deleteMany({ where: { id: contaId } });
  await prisma.organization.deleteMany({ where: { id: orgId } });
  rmSync(join(uploadsRoot(), orgId), { recursive: true, force: true });
});

describe("só o RH publica e responde [PL-1]", () => {
  it("o RH chega a todas as rotas de publicar", async () => {
    const chamadas: [string, request.Test][] = [
      ["recipients", request(app).get("/api/payslips/recipients").set(as(rh.token))],
      ["open-questions", request(app).get("/api/payslips/open-questions").set(as(rh.token))],
      ["lote/filiais", request(app).get("/api/payslips/lote/filiais").set(as(rh.token))],
      ["lote/previa", request(app).post("/api/payslips/lote/previa").set(as(rh.token)).send(lote())],
    ];
    for (const [rota, chamada] of chamadas) {
      const res = await chamada;
      expect(res.status, `${rota} ${JSON.stringify(res.body)}`).toBe(200);
    }
  });

  for (const [papel, quem] of [
    ["Dono", () => dono],
    ["Master", () => master],
    ["ADM loja", () => adm],
    ["Colaborador", () => ana],
  ] as const) {
    it(`${papel}: as sete rotas de publicar e responder dão 403, e nada é gravado`, async () => {
      const token = quem().token;
      const antes = await prisma.payslip.count({ where: { organizationId: orgId } });
      const pergunta = await prisma.payslipQuestion.create({
        data: { payslipId: daAna, askedById: ana.id, body: `Dúvida para ${papel}` },
      });
      try {
        const chamadas: [string, request.Test][] = [
          ["recipients", request(app).get("/api/payslips/recipients").set(as(token))],
          ["open-questions", request(app).get("/api/payslips/open-questions").set(as(token))],
          ["create", request(app).post("/api/payslips").set(as(token)).send(corpo(ana, 11))],
          ["lote/filiais", request(app).get("/api/payslips/lote/filiais").set(as(token))],
          ["lote/previa", request(app).post("/api/payslips/lote/previa").set(as(token)).send(lote())],
          ["lote", request(app).post("/api/payslips/lote").set(as(token)).send(lote())],
          [
            "answer",
            request(app)
              .post(`/api/payslips/${daAna}/questions/${pergunta.id}/answer`)
              .set(as(token))
              .send({ answer: "Resposta de quem não é do RH." }),
          ],
        ];
        expect(chamadas).toHaveLength(7);
        for (const [rota, chamada] of chamadas) {
          const res = await chamada;
          expect(res.status, `${papel} ${rota}`).toBe(403);
        }
        expect(await prisma.payslip.count({ where: { organizationId: orgId } })).toBe(antes);
        expect((await prisma.payslipQuestion.findUnique({ where: { id: pergunta.id } }))?.answer).toBeNull();
      } finally {
        await prisma.payslipQuestion.delete({ where: { id: pergunta.id } });
      }
    });
  }

  it("o handler também recusa, sem depender da guarda da rota", async () => {
    for (const permission of ["owner", "master", "adm_loja"]) {
      const req = {
        actor: { userId: dono.id, organizationId: orgId, permission },
        query: {},
        params: {},
        body: {},
      } as unknown as Parameters<typeof payslips.listRecipients>[0];
      for (const metodo of ["listRecipients", "listOpenQuestions"] as const) {
        let status = 0;
        let enviado: unknown;
        const res = {
          status(c: number) {
            status = c;
            return this;
          },
          json(b: unknown) {
            enviado = b;
            return this;
          },
        } as unknown as Parameters<typeof payslips.listRecipients>[1];
        await payslips[metodo](req, res);
        expect(status, `${permission} ${metodo}`).toBe(403);
        expect(JSON.stringify(enviado)).not.toContain(ana.id);
      }
    }
  });

  it("a dúvida aberta fica na lista do RH, que responde", async () => {
    const q = await request(app)
      .post(`/api/payslips/${daAna}/questions`)
      .set(as(ana.token))
      .send({ body: "Por que o desconto mudou?" });
    expect(q.status).toBe(201);
    const abertas = await request(app).get("/api/payslips/open-questions").set(as(rh.token));
    expect(abertas.status).toBe(200);
    expect(JSON.stringify(abertas.body)).toContain(q.body.question.id);
    const resposta = await request(app)
      .post(`/api/payslips/${daAna}/questions/${q.body.question.id}/answer`)
      .set(as(rh.token))
      .send({ answer: "Reajuste da tabela." });
    expect(resposta.status).toBe(200);
    expect(resposta.body.question.answeredAt).toBeTruthy();
  });
});

describe("quem vê o que foi publicado [PL-1]", () => {
  it("RH, Dono e Master veem o holerite dos outros", async () => {
    for (const quem of [rh, dono, master]) {
      const res = await request(app).get("/api/payslips").set(as(quem.token));
      expect(res.status).toBe(200);
      expect(ids(res)).toEqual(expect.arrayContaining([daAna, doDono, doAdm]));
    }
  });

  it("o Dono filtra por pessoa, como o RH", async () => {
    const res = await request(app).get(`/api/payslips?user_id=${ana.id}`).set(as(dono.token));
    expect(ids(res)).toEqual([daAna]);
  });

  it("o ADM loja vê só o próprio, mesmo gerindo a loja da Ana", async () => {
    const res = await request(app).get("/api/payslips").set(as(adm.token));
    expect(res.status).toBe(200);
    expect(ids(res)).toEqual([doAdm]);
    const filtrado = await request(app).get(`/api/payslips?user_id=${ana.id}`).set(as(adm.token));
    expect(ids(filtrado)).toEqual([doAdm]);
  });

  it("a Ana vê só o próprio", async () => {
    const res = await request(app).get("/api/payslips").set(as(ana.token));
    expect(ids(res)).toEqual([daAna]);
  });

  it("o arquivo abre só para o titular", async () => {
    for (const quem of [rh, dono, master, adm]) {
      const res = await request(app).get(`/api/payslips/${daAna}/file`).set(as(quem.token));
      expect(res.status, quem.nome).toBe(404);
      const detalhe = await request(app).get(`/api/payslips/${daAna}`).set(as(quem.token));
      expect(detalhe.status, quem.nome).toBe(404);
    }
    for (const [quem, id] of [
      [ana, daAna],
      [dono, doDono],
      [adm, doAdm],
    ] as const) {
      const res = await request(app).get(`/api/payslips/${id}/file`).set(as(quem.token));
      expect(res.status, quem.nome).toBe(200);
    }
  });

  it("Dono e ADM loja perguntam sobre o próprio holerite", async () => {
    for (const [quem, id] of [
      [dono, doDono],
      [adm, doAdm],
    ] as const) {
      const res = await request(app)
        .post(`/api/payslips/${id}/questions`)
        .set(as(quem.token))
        .send({ body: "Dúvida sobre o meu." });
      expect(res.status, quem.nome).toBe(201);
    }
  });

  it("a sessão diz que só o RH escreve em holerites", async () => {
    const niveis: Record<string, string> = {};
    for (const [papel, quem] of [
      ["rh", rh],
      ["dono", dono],
      ["master", master],
      ["adm", adm],
      ["ana", ana],
    ] as const) {
      const res = await request(app).get("/api/auth").set(as(quem.token));
      expect(res.status, papel).toBe(200);
      niveis[papel] = res.body.user.modules.holerites;
    }
    expect(niveis).toEqual({ rh: "write", dono: "read", master: "read", adm: "read", ana: "read" });
  });
});
