import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import bcrypt from "bcryptjs";
import request from "supertest";
import type { Express } from "express";
import { AccountRole, Role } from "@prisma/client";
import { createApp } from "../../src/app";
import prisma from "../../src/model/prisma";
import { E } from "../fixtures/rotas-da-escala";

/**
 * O painel do RH (fatia 5x2-5A), pela rota de verdade: todas as lojas do
 * alcance, a que não tem escala, cada situação, os pontos iguais aos da
 * conferência e uma conferência que falha sem derrubar as outras. [5x2-5A]
 *
 * Empresa própria, criada e apagada aqui.
 */
const SUFIXO = Date.now().toString(36);
const SENHA = ["escala", "painel", SUFIXO].join("-");
const MODULO = "ferramenta_escala";
const MES = "2027-10";
const MOTIVO = "Falta gente no sábado à tarde.";
const as = (t: string) => ({ Authorization: `Bearer ${t}` });

let app: Express;
let orgId = "";
let outraOrg = "";
let contaId = "";
const usuarios: string[] = [];
const token: Record<string, string> = {};
const m = {} as Record<"lojaA" | "lojaB" | "lojaC" | "arquivada" | "setorA" | "padrao" | "ana" | "bia" | "beto" | "lojaDeFora", string>;

const chamar = (quem: string, metodo: "get" | "post", url: string, body: object = {}) => {
  const r = request(app)[metodo](`${E}${url}`).set(as(token[quem]));
  return metodo === "get" ? r : r.send(body);
};
const ok = async (p: request.Test) => {
  const r = await p;
  expect([200, 201], `${r.status} ${JSON.stringify(r.body)}`).toContain(r.status);
  return r.body;
};
const painel = async (quem: string, mes = MES) => ok(chamar(quem, "get", `/escalas/painel?mes=${mes}`));

async function pessoa(chave: string, role: Role, gere: string[] = []) {
  const login = `epn.${chave}.${SUFIXO}`.toLowerCase();
  const user = await prisma.user.create({ data: { login, name: `EPN ${chave}`, passwordHash: await bcrypt.hash(SENHA, 4), activatedAt: new Date() } });
  usuarios.push(user.id);
  const v = await prisma.membership.create({ data: { userId: user.id, organizationId: orgId, role } });
  await prisma.accountMembership.create({ data: { accountId: contaId, userId: user.id, role: AccountRole.USER } });
  for (const loja of gere) await prisma.managedEstablishment.create({ data: { organizationId: orgId, membershipId: v.id, establishmentId: loja, createdById: user.id } });
  const res = await request(app).post("/api/auth").send({ login, password: SENHA });
  expect(res.status, `${chave}: ${JSON.stringify(res.body)}`).toBe(200);
  token[chave] = res.body.token;
}

async function colaborador(nome: string, loja: string, funcao: string) {
  const u = await prisma.user.create({ data: { login: `epn.c.${nome}.${SUFIXO}`.toLowerCase(), name: nome, passwordHash: "x" } });
  usuarios.push(u.id);
  return (await prisma.employeeProfile.create({ data: { organizationId: orgId, userId: u.id, establishmentId: loja, jobRoleId: funcao } })).id;
}

const criar = async (quem: string, loja: string, pessoas: string[], setor: string | null = null, mes = MES) =>
  (await ok(chamar(quem, "post", "/escalas", { filial: loja, setor, mes, padrao: m.padrao, pessoas: pessoas.map((p) => ({ id: p, defasagem: null })), trabalha_feriado: true, cobertura_minima: null })))
    .escala.id as string;
const passo = (quem: string, escala: string, qual: string, body: object = {}) => ok(chamar(quem, "post", `/escalas/${escala}/${qual}`, body));
const pontosDaRota = async (escala: string) => {
  const { conferencia: c } = await ok(chamar("rita", "get", `/escalas/${escala}/conferencia`));
  const soma = (g: { itens: unknown[] }[]) => g.reduce((n, x) => n + x.itens.length, 0);
  return { impede: soma(c.impede), libera: soma(c.libera) };
};

beforeAll(async () => {
  app = createApp();
  orgId = (await prisma.organization.create({ data: { name: `EPN ${SUFIXO}` } })).id;
  outraOrg = (await prisma.organization.create({ data: { name: `EPN fora ${SUFIXO}` } })).id;
  contaId = (await prisma.account.create({ data: { organizationId: orgId, name: `Conta EPN ${SUFIXO}` } })).id;
  await prisma.organizationModule.create({ data: { organizationId: orgId, moduleId: MODULO, enabledById: "teste" } });
  const loja = async (nome: string) => {
    const l = (await prisma.establishment.create({ data: { organizationId: orgId, name: nome } })).id;
    const s = (await prisma.sector.create({ data: { organizationId: orgId, establishmentId: l, name: "Frente" } })).id;
    return { loja: l, setor: s, funcao: (await prisma.jobRole.create({ data: { organizationId: orgId, sectorId: s, name: `Caixa ${nome}` } })).id };
  };
  /* Os nomes fora da ordem de criação: a resposta vem pelo nome. */
  const b = await loja("B Loja Sul");
  const a = await loja("A Loja Centro");
  const c = await loja("C Loja Norte");
  m.lojaA = a.loja;
  m.setorA = a.setor;
  m.lojaB = b.loja;
  m.lojaC = c.loja;
  m.arquivada = (await prisma.establishment.create({ data: { organizationId: orgId, name: "D Loja Fechada", archivedAt: new Date() } })).id;
  m.lojaDeFora = (await prisma.establishment.create({ data: { organizationId: outraOrg, name: "Loja de outra empresa" } })).id;
  m.ana = await colaborador("Ana", a.loja, a.funcao);
  m.bia = await colaborador("Bia", a.loja, a.funcao);
  m.beto = await colaborador("Beto", b.loja, b.funcao);
  await pessoa("gil", Role.GERENTE, [a.loja]);
  await pessoa("solto", Role.GERENTE);
  await pessoa("geral", Role.GERENTE_GERAL);
  await pessoa("sup", Role.SUPERVISOR, [b.loja]);
  await pessoa("adm", Role.ADM_LOJA, [a.loja]);
  await pessoa("rita", Role.RH);
  m.padrao = (await ok(chamar("rita", "post", "/padroes", { nome: "Seg a sex", tipo: "WEEKLY", dias_da_semana: [1, 2, 3, 4, 5], minutos_por_dia: 480 }))).padrao.id;
});

const limparEscalas = async () => {
  await prisma.scheduleVersion.deleteMany({ where: { organizationId: orgId } });
  await prisma.schedule.deleteMany({ where: { organizationId: orgId } });
  await prisma.notification.deleteMany({ where: { organizationId: orgId } });
  await prisma.auditEvent.deleteMany({ where: { organizationId: orgId, entityType: "Schedule" } });
};
afterEach(limparEscalas);

afterAll(async () => {
  if (!orgId) return;
  await limparEscalas();
  await prisma.auditEvent.deleteMany({ where: { organizationId: orgId } });
  await prisma.shiftPattern.deleteMany({ where: { organizationId: orgId } });
  await prisma.managedEstablishment.deleteMany({ where: { organizationId: orgId } });
  await prisma.employeeProfile.deleteMany({ where: { organizationId: orgId } });
  await prisma.accountMembership.deleteMany({ where: { accountId: contaId } });
  await prisma.membership.deleteMany({ where: { organizationId: orgId } });
  await prisma.token.deleteMany({ where: { userId: { in: usuarios } } });
  await prisma.user.deleteMany({ where: { id: { in: usuarios } } });
  await prisma.establishment.deleteMany({ where: { organizationId: { in: [orgId, outraOrg] } } });
  await prisma.account.deleteMany({ where: { id: contaId } });
  await prisma.organization.deleteMany({ where: { id: { in: [orgId, outraOrg] } } });
});

describe("painel das lojas [5x2-5A]", () => {
  it("mostra todas as lojas ativas da empresa, inclusive a sem escala, com cada situação", async () => {
    const rascunho = await criar("gil", m.lojaA, [m.ana]);
    const doSetor = await criar("gil", m.lojaA, [m.bia], m.setorA);
    await passo("gil", doSetor, "enviar");
    const doB = await criar("rita", m.lojaB, [m.beto]);
    await passo("rita", doB, "enviar");
    await passo("rita", doB, "devolver", { motivo: MOTIVO });

    const p = await painel("rita");
    expect(p.mes).toBe(MES);
    /* Pela ordem do nome; sem a arquivada e sem a de outra empresa. */
    expect(p.lojas.map((l: { nome: string }) => l.nome)).toEqual(["A Loja Centro", "B Loja Sul", "C Loja Norte"]);
    const [a, b, c] = p.lojas;
    expect(c.escalas).toEqual([]);
    /* A filial inteira antes do setor. */
    expect(a.escalas.map((e: { id: string }) => e.id)).toEqual([rascunho, doSetor]);
    expect(a.escalas[0]).toMatchObject({ situacao: "DRAFT", setor: null, pessoas: 1, envio: null, devolucao: null });
    expect(a.escalas[1]).toMatchObject({ situacao: "IN_REVIEW", setor: { id: m.setorA, nome: "Frente" }, envio: { por: "EPN gil" }, devolucao: null });
    expect(typeof a.escalas[1].envio.em).toBe("string");
    expect(b.escalas[0]).toMatchObject({ situacao: "RETURNED", envio: null, devolucao: { por: "EPN rita", motivo: MOTIVO } });
    expect(p.totais).toEqual({
      lojas: 3,
      sem_escala: 1,
      situacoes: { DRAFT: 1, RETURNED: 1, IN_REVIEW: 1, APPROVED: 0, PUBLISHED: 0 },
      com_impedimento: expect.any(Number),
      sem_conferir: 0,
    });
  });

  it("os pontos são os da conferência; a publicada não é conferida de novo", async () => {
    const e = await criar("rita", m.lojaA, [m.ana, m.bia]);
    const publicada = await criar("rita", m.lojaB, [m.beto]);
    await prisma.schedule.update({ where: { id: publicada }, data: { status: "PUBLISHED", publishedAt: new Date() } });

    const p = await painel("rita");
    const daA = p.lojas[0].escalas[0];
    const esperado = await pontosDaRota(e);
    expect(esperado.impede + esperado.libera, "o cenário precisa apontar alguma coisa").toBeGreaterThan(0);
    expect(daA.pontos).toEqual(esperado);
    expect(p.lojas[1].escalas[0]).toMatchObject({ situacao: "PUBLISHED", pontos: null });
    expect(p.totais.com_impedimento).toBe(esperado.impede > 0 ? 1 : 0);
    expect(p.totais.situacoes.PUBLISHED).toBe(1);
  });

  it("a aprovada mostra quem enviou; o envio some no rascunho", async () => {
    const e = await criar("gil", m.lojaA, [m.ana]);
    await passo("gil", e, "enviar");
    await prisma.schedule.update({ where: { id: e }, data: { status: "APPROVED", approvedAt: new Date() } });
    expect((await painel("rita")).lojas[0].escalas[0]).toMatchObject({ situacao: "APPROVED", envio: { por: "EPN gil" } });
    await passo("rita", e, "rascunho");
    expect((await painel("rita")).lojas[0].escalas[0]).toMatchObject({ situacao: "DRAFT", envio: null, devolucao: null });
  });

  it("uma conferência que falha marca só aquela escala", async () => {
    const boa = await criar("rita", m.lojaA, [m.ana]);
    const ruim = await criar("rita", m.lojaB, [m.beto]);
    /* Sem o padrão congelado, a conta não tem por onde começar. */
    await prisma.$executeRaw`UPDATE "Schedule" SET "patternSnapshot" = 'null'::jsonb WHERE "id" = ${ruim}`;
    const r = await chamar("rita", "get", `/escalas/painel?mes=${MES}`);
    expect(r.status).toBe(200);
    expect(r.body.lojas[1].escalas[0]).toMatchObject({ id: ruim, pontos: { falhou: true } });
    expect(r.body.lojas[0].escalas[0]).toMatchObject({ id: boa, pontos: { impede: expect.any(Number), libera: expect.any(Number) } });
    expect(r.body.totais.sem_conferir).toBe(1);
  });

  it("cada papel vê as lojas dele", async () => {
    await criar("rita", m.lojaA, [m.ana]);
    await criar("rita", m.lojaB, [m.beto]);
    const nomes = async (quem: string) => (await painel(quem)).lojas.map((l: { nome: string }) => l.nome);
    expect(await nomes("geral")).toEqual(["A Loja Centro", "B Loja Sul", "C Loja Norte"]);
    expect(await nomes("gil")).toEqual(["A Loja Centro"]);
    expect(await nomes("sup")).toEqual(["B Loja Sul"]);
    const solto = await painel("solto");
    expect(solto.lojas).toEqual([]);
    expect(solto.totais).toMatchObject({ lojas: 0, sem_escala: 0 });
    expect((await chamar("adm", "get", `/escalas/painel?mes=${MES}`)).status).toBe(403);
  });

  it("outro mês não entra; mês ausente ou inválido é recusado", async () => {
    await criar("rita", m.lojaA, [m.ana], null, "2027-11");
    const p = await painel("rita");
    expect(p.lojas.every((l: { escalas: unknown[] }) => l.escalas.length === 0)).toBe(true);
    expect(p.totais.sem_escala).toBe(3);
    for (const q of ["", "?mes=2027-13", "?mes=10-2027", "?mes=2027-10&mes=2027-11"]) {
      expect((await chamar("rita", "get", `/escalas/painel${q}`)).status, q).toBe(400);
    }
  });
});
