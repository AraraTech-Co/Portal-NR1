import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import bcrypt from "bcryptjs";
import { AccountRole, Role } from "@prisma/client";
import { createApp } from "../../src/app";
import prisma from "../../src/model/prisma";

/**
 * "Todas as funções" da filial: `GET /api/job-roles/da-filial`.
 *
 * Empresa própria do teste:
 * - a Loja tem o setor "Frente" (Caixa, com 2 pessoas ativas, 1 desligada,
 *   1 atividade ativa e 1 arquivada; e Antiga, arquivada) e o setor
 *   arquivado "Velho" (outra Caixa, sem ninguém);
 * - a AG tem "Estoquista";
 * - outra empresa tem a sua filial.
 * Rita é RH (grava a Operação); Cleo é colaboradora (só lê a Operação).
 *
 * Apagada no fim.
 */
const SUFIXO = Date.now().toString(36);
const SENHA = ["funcoes", "da", "filial"].join("-");
const as = (t: string) => ({ Authorization: `Bearer ${t}` });

let app: Express;
let orgId = "";
let contaId = "";
let outraOrg = "";
let loja = "";
let ag = "";
let filialDeFora = "";
let caixa = "";
let caixaEscondida = "";
let estoquista = "";
let antiga = "";
const usuarios: string[] = [];
const token: Record<string, string> = {};

async function pessoa(nome: string, role: Role) {
  const login = `fdf.${nome.toLowerCase()}.${SUFIXO}`;
  const user = await prisma.user.create({ data: { login, name: `${nome} ${SUFIXO}`, passwordHash: await bcrypt.hash(SENHA, 4) } });
  usuarios.push(user.id);
  await prisma.membership.create({ data: { userId: user.id, organizationId: orgId, role } });
  await prisma.accountMembership.create({ data: { accountId: contaId, userId: user.id, role: AccountRole.USER } });
  const res = await request(app).post("/api/auth").send({ login, password: SENHA });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  token[nome] = res.body.token;
}

async function naFuncao(jobRoleId: string, desligada = false) {
  const user = await prisma.user.create({
    data: { login: `fdf.p${usuarios.length}.${SUFIXO}`, name: `Pessoa ${SUFIXO}`, passwordHash: "x" },
  });
  usuarios.push(user.id);
  await prisma.employeeProfile.create({
    data: { organizationId: orgId, userId: user.id, jobRoleId, dismissedAt: desligada ? new Date() : null },
  });
}

const ler = (quem: string, filial: string) =>
  request(app).get(`/api/job-roles/da-filial?establishment_id=${filial}`).set(as(token[quem]!));

type Linha = {
  id: string;
  name: string;
  sector_name: string;
  sector_archived: boolean;
  people: number;
  activities: number;
  aliases: string[];
};

beforeAll(async () => {
  app = createApp();
  orgId = (await prisma.organization.create({ data: { name: `FDF ${SUFIXO}` } })).id;
  contaId = (await prisma.account.create({ data: { organizationId: orgId, name: `Conta FDF ${SUFIXO}` } })).id;
  loja = (await prisma.establishment.create({ data: { organizationId: orgId, name: `Loja ${SUFIXO}` } })).id;
  ag = (await prisma.establishment.create({ data: { organizationId: orgId, name: `AG ${SUFIXO}` } })).id;
  const frente = (await prisma.sector.create({ data: { organizationId: orgId, establishmentId: loja, name: "Frente" } })).id;
  const velho = (
    await prisma.sector.create({ data: { organizationId: orgId, establishmentId: loja, name: "Velho", archivedAt: new Date() } })
  ).id;
  const estoque = (await prisma.sector.create({ data: { organizationId: orgId, establishmentId: ag, name: "Estoque" } })).id;
  caixa = (await prisma.jobRole.create({ data: { organizationId: orgId, sectorId: frente, name: "Caixa", cbo2002: "4211-25" } })).id;
  antiga = (
    await prisma.jobRole.create({ data: { organizationId: orgId, sectorId: frente, name: "Antiga", archivedAt: new Date() } })
  ).id;
  caixaEscondida = (await prisma.jobRole.create({ data: { organizationId: orgId, sectorId: velho, name: "CAIXA" } })).id;
  estoquista = (await prisma.jobRole.create({ data: { organizationId: orgId, sectorId: estoque, name: "Estoquista" } })).id;
  const ativa = await prisma.activity.create({
    data: { organizationId: orgId, establishmentId: loja, sectorId: frente, name: "Atender" },
  });
  const arquivada = await prisma.activity.create({
    data: { organizationId: orgId, establishmentId: loja, sectorId: frente, name: "Antiga", archivedAt: new Date() },
  });
  await prisma.activityJobRole.createMany({
    data: [
      { activityId: ativa.id, jobRoleId: caixa },
      { activityId: arquivada.id, jobRoleId: caixa },
    ],
  });

  outraOrg = (await prisma.organization.create({ data: { name: `FDF outra ${SUFIXO}` } })).id;
  filialDeFora = (await prisma.establishment.create({ data: { organizationId: outraOrg, name: `De fora ${SUFIXO}` } })).id;

  await pessoa("Rita", Role.RH);
  await pessoa("Cleo", Role.COLABORADOR);
  await prisma.jobRoleAlias.create({
    data: {
      organizationId: orgId,
      establishmentId: loja,
      jobRoleId: caixa,
      chave: "com op caixo",
      grafia: "COM OP CAIXA",
      createdById: usuarios[0]!,
    },
  });
  await naFuncao(caixa);
  await naFuncao(caixa);
  await naFuncao(caixa, true);
});

afterAll(async () => {
  if (!orgId) return;
  await prisma.activityJobRole.deleteMany({ where: { activity: { organizationId: orgId } } });
  await prisma.activity.deleteMany({ where: { organizationId: orgId } });
  await prisma.employeeProfile.deleteMany({ where: { organizationId: orgId } });
  await prisma.jobRoleAlias.deleteMany({ where: { organizationId: orgId } });
  await prisma.accountMembership.deleteMany({ where: { userId: { in: usuarios } } });
  await prisma.membership.deleteMany({ where: { organizationId: orgId } });
  await prisma.token.deleteMany({ where: { userId: { in: usuarios } } });
  await prisma.user.deleteMany({ where: { id: { in: usuarios } } });
  await prisma.jobRole.deleteMany({ where: { organizationId: orgId } });
  await prisma.sector.deleteMany({ where: { organizationId: orgId } });
  await prisma.establishment.deleteMany({ where: { organizationId: { in: [orgId, outraOrg].filter(Boolean) } } });
  await prisma.account.deleteMany({ where: { organizationId: orgId } });
  await prisma.organization.deleteMany({ where: { id: { in: [orgId, outraOrg].filter(Boolean) } } });
});

describe("todas as funções da filial", () => {
  it("traz só a filial pedida, sem a função arquivada, e com a do setor arquivado marcada", async () => {
    const res = await ler("Rita", loja);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const linhas = res.body.job_roles as Linha[];
    expect(linhas.map((l) => l.id).sort()).toEqual([caixa, caixaEscondida].sort());
    expect(linhas.map((l) => l.id)).not.toContain(estoquista);
    expect(linhas.map((l) => l.id)).not.toContain(antiga);
    const porId = new Map(linhas.map((l) => [l.id, l]));
    expect(porId.get(caixa)).toMatchObject({ sector_name: "Frente", sector_archived: false, aliases: ["COM OP CAIXA"] });
    expect(porId.get(caixaEscondida)).toMatchObject({ sector_name: "Velho", sector_archived: true, people: 0, activities: 0 });
    expect(res.body.truncated).toBe(false);
  });

  it("conta só pessoas não desligadas e atividades ativas", async () => {
    const linhas = (await ler("Rita", loja)).body.job_roles as Linha[];
    expect(linhas.find((l) => l.id === caixa)).toMatchObject({ people: 2, activities: 1 });
  });

  it("filial de outra empresa e filial que não existe dão 404", async () => {
    expect((await ler("Rita", filialDeFora)).status).toBe(404);
    expect((await ler("Rita", "nao-existe")).status).toBe(404);
    expect((await request(app).get("/api/job-roles/da-filial").set(as(token.Rita!))).status).toBe(404);
  });

  it("quem só lê a Operação recebe 403", async () => {
    expect((await ler("Cleo", loja)).status).toBe(403);
  });
});
