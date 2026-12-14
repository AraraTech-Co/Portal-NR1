import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Express } from "express";
import request from "supertest";
import { createApp } from "../../src/app";
import prisma from "../../src/model/prisma";

/**
 * Escala 5x2, cadastro (fatia 5x2-1), pelas rotas de verdade: turnos da loja,
 * folga por função, ficha de escala e parâmetros da jornada. A empresa do
 * ator em toda leitura e gravação, o turno preso à loja da pessoa, a
 * validação que recusa sem gravar, a auditoria sem o texto da restrição e os
 * limites dos alertas da escala intactos. [5x2-1]
 *
 * Exige a organização do `scripts/seed-teste-org.ts`. As filiais, setores,
 * funções e fichas são criados aqui e apagados no fim.
 */
const ORG_ID = "aaaaaaaa-0001-4000-8000-000000000001";
const SENHA = "teste1234";
const MODULO = "ferramenta_escala";
const E = "/api/ferramentas/escala";
const NAO_EXISTE = "00000000-0000-4000-8000-000000000000";
const as = (t: string) => ({ Authorization: `Bearer ${t}` });

let app: Express;
const token: Record<string, string> = {};
let masterId: string;
let outraOrg: string;
let contratoAntes = false;
let regrasAntes: Awaited<ReturnType<typeof prisma.scheduleRuleSet.findUnique>> = null;
const criados = { usuarios: [] as string[], filiais: [] as string[] };

const m = {} as {
  f1: string;
  f2: string;
  funcao1: string;
  funcao1b: string;
  funcao2: string;
  p1: string;
  p1b: string;
  p2: string;
  desligada: string;
  filialFora: string;
  funcaoFora: string;
  pessoaFora: string;
  turnoFora: string;
};

async function entrar(login: string) {
  const res = await request(app).post("/api/auth").send({ login, password: SENHA });
  expect(res.status, `login de ${login}`).toBe(200);
  return res.body.token as string;
}

async function pessoa(org: string, filial: string, funcao: string | null, nome: string, dismissedAt: Date | null = null) {
  const u = await prisma.user.create({
    data: { login: `5x2.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`, name: nome, passwordHash: "x" },
  });
  criados.usuarios.push(u.id);
  return (await prisma.employeeProfile.create({ data: { organizationId: org, userId: u.id, establishmentId: filial, jobRoleId: funcao, dismissedAt } })).id;
}

async function filial(org: string, nome: string) {
  const f = await prisma.establishment.create({ data: { organizationId: org, name: `${nome} ${Date.now()}` } });
  criados.filiais.push(f.id);
  return f.id;
}

async function funcao(org: string, filialId: string, nome: string) {
  const s = await prisma.sector.create({ data: { organizationId: org, establishmentId: filialId, name: `Setor ${nome}` } });
  return (await prisma.jobRole.create({ data: { organizationId: org, sectorId: s.id, name: nome } })).id;
}

const api = {
  get: (url: string, quem = "rh") => request(app).get(`${E}${url}`).set(as(token[quem])),
  post: (url: string, body: unknown, quem = "rh") => request(app).post(`${E}${url}`).set(as(token[quem])).send(body as object),
  patch: (url: string, body: unknown, quem = "rh") => request(app).patch(`${E}${url}`).set(as(token[quem])).send(body as object),
  put: (url: string, body: unknown, quem = "rh") => request(app).put(`${E}${url}`).set(as(token[quem])).send(body as object),
  del: (url: string, quem = "rh") => request(app).delete(`${E}${url}`).set(as(token[quem])),
};

const turno = (filialId: string, extra: Record<string, unknown> = {}) => ({
  filial: filialId,
  nome: "Abertura",
  entrada: "08:00",
  saida: "17:24",
  almoco_minutos: 60,
  ...extra,
});

const FICHA_VAZIA = { carga_semanal_minutos: null, turno: null, folga_fixa: null, grupo_domingo: null, restricoes: null, turma_almoco: null, pode_responder: false };
const JORNADA_VAZIA = { descanso_entre_jornadas_minutos: null, descanso_semanal_minutos: null, minutos_por_dia: null, domingo_ancora: null };

beforeAll(async () => {
  app = createApp();
  for (const [papel, login] of Object.entries({
    master: "teste.master",
    rh: "teste.rh",
    owner: "teste.owner",
    sst: "teste.sst",
    colaborador: "teste.colaborador",
  })) {
    token[papel] = await entrar(login);
  }
  masterId = (await prisma.user.findFirstOrThrow({ where: { login: "teste.master" } })).id;
  contratoAntes = (await prisma.organizationModule.count({ where: { organizationId: ORG_ID, moduleId: MODULO } })) > 0;
  regrasAntes = await prisma.scheduleRuleSet.findUnique({ where: { organizationId: ORG_ID } });
  await prisma.organizationModule.upsert({
    where: { organizationId_moduleId: { organizationId: ORG_ID, moduleId: MODULO } },
    create: { organizationId: ORG_ID, moduleId: MODULO, enabledById: masterId },
    update: {},
  });
  outraOrg = (await prisma.organization.create({ data: { name: `Outra 5x2 ${Date.now()}` } })).id;

  m.f1 = await filial(ORG_ID, "5x2 Loja 1");
  m.f2 = await filial(ORG_ID, "5x2 Loja 2");
  m.funcao1 = await funcao(ORG_ID, m.f1, "Operador de caixa 5x2");
  m.funcao1b = await funcao(ORG_ID, m.f1, "Repositor 5x2");
  m.funcao2 = await funcao(ORG_ID, m.f2, "Açougueiro 5x2");
  m.p1 = await pessoa(ORG_ID, m.f1, m.funcao1, "Ana 5x2");
  m.p1b = await pessoa(ORG_ID, m.f1, m.funcao1b, "Beto 5x2");
  m.p2 = await pessoa(ORG_ID, m.f2, m.funcao2, "Caio 5x2");
  m.desligada = await pessoa(ORG_ID, m.f1, m.funcao1, "Dora 5x2", new Date("2026-11-01T00:00:00Z"));
  m.filialFora = await filial(outraOrg, "5x2 Fora");
  m.funcaoFora = await funcao(outraOrg, m.filialFora, "Fora 5x2");
  m.pessoaFora = await pessoa(outraOrg, m.filialFora, m.funcaoFora, "Eva 5x2");
  m.turnoFora = (
    await prisma.shiftDefinition.create({
      data: { organizationId: outraOrg, establishmentId: m.filialFora, name: "Fora", start: "08:00", end: "17:00", breakMinutes: 60, createdById: masterId },
    })
  ).id;
});

afterAll(async () => {
  const ids = [
    ...(await prisma.shiftDefinition.findMany({ where: { establishmentId: { in: criados.filiais } }, select: { id: true } })),
    ...(await prisma.dayOffRule.findMany({ where: { jobRole: { sector: { establishmentId: { in: criados.filiais } } } }, select: { id: true } })),
    ...(await prisma.scheduleProfile.findMany({ where: { profile: { userId: { in: criados.usuarios } } }, select: { id: true } })),
  ].map((x) => x.id);
  const regra = await prisma.scheduleRuleSet.findUnique({ where: { organizationId: ORG_ID } });
  await prisma.auditEvent.deleteMany({ where: { entityId: { in: regra && !regrasAntes ? [...ids, regra.id] : ids } } });
  if (regrasAntes) {
    const { id: _id, organizationId: _o, createdAt: _c, updatedAt: _u, ...volta } = regrasAntes;
    await prisma.scheduleRuleSet.update({ where: { organizationId: ORG_ID }, data: volta });
  } else {
    await prisma.scheduleRuleSet.deleteMany({ where: { organizationId: ORG_ID } });
  }
  if (!contratoAntes) await prisma.organizationModule.deleteMany({ where: { organizationId: ORG_ID, moduleId: MODULO } });
  await prisma.employeeProfile.deleteMany({ where: { userId: { in: criados.usuarios } } });
  await prisma.establishment.deleteMany({ where: { id: { in: criados.filiais } } });
  await prisma.user.deleteMany({ where: { id: { in: criados.usuarios } } });
  await prisma.organization.delete({ where: { id: outraOrg } });
});

describe("quem entra [5x2-1]", () => {
  it("master, owner e RH gravam; SST e colaborador não leem", async () => {
    for (const quem of ["master", "owner", "rh"]) {
      expect((await api.get(`/turnos?filial=${m.f1}`, quem)).status, quem).toBe(200);
      expect((await api.get("/jornada", quem)).status, quem).toBe(200);
    }
    for (const quem of ["sst", "colaborador"]) {
      expect((await api.get(`/turnos?filial=${m.f1}`, quem)).status, quem).toBe(403);
      expect((await api.get(`/fichas?filial=${m.f1}`, quem)).status, quem).toBe(403);
      expect((await api.post("/turnos", turno(m.f1), quem)).status, quem).toBe(403);
      expect((await api.put(`/folgas/${m.funcao1}`, { folga_fixa: null, domingo: "FIXED_OFF", dias_complementares: [] }, quem)).status, quem).toBe(403);
      expect((await api.put(`/fichas/${m.p1}`, FICHA_VAZIA, quem)).status, quem).toBe(403);
      expect((await api.put("/jornada", JORNADA_VAZIA, quem)).status, quem).toBe(403);
    }
    expect(await prisma.shiftDefinition.count({ where: { establishmentId: m.f1 } })).toBe(0);
  });
});

describe("turnos da loja [5x2-1]", () => {
  it("cria, lista com as horas e recusa o que não fecha sem gravar", async () => {
    const res = await api.post("/turnos", turno(m.f1));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.turno).toMatchObject({ filial: m.f1, nome: "Abertura", entrada: "08:00", saida: "17:24", almoco_minutos: 60, ativo: true, presenca_minutos: 564, trabalho_minutos: 504 });
    const noturno = await api.post("/turnos", turno(m.f1, { nome: "Noturno", entrada: "22:00", saida: "06:00" }));
    expect(noturno.status).toBe(201);
    expect(noturno.body.turno).toMatchObject({ presenca_minutos: 480, trabalho_minutos: 420 });

    for (const [ruim, msg] of [
      [turno(m.f1, { nome: "x", saida: "08:00" }), "igual à entrada"],
      [turno(m.f1, { nome: "x", entrada: "8:00" }), "HH:MM"],
      [turno(m.f1, { nome: "x", saida: "24:00" }), "HH:MM"],
      [turno(m.f1, { nome: "x", almoco_minutos: 564 }), "menor que a jornada"],
      [turno(m.f1, { nome: "x", almoco_minutos: -1 }), "Almoço"],
      [turno(m.f1, { nome: "  " }), "nome"],
      [turno(m.f1, { nome: "x", salario: 1 }), "desconhecido"],
    ] as const) {
      const r = await api.post("/turnos", ruim);
      expect(r.status, JSON.stringify(ruim)).toBe(400);
      expect(r.body.message).toContain(msg);
    }
    const rep = await api.post("/turnos", turno(m.f1, { nome: "ABERTURA" }));
    expect(rep.status).toBe(409);
    expect((await api.post("/turnos", turno(m.f2))).status).toBe(201);

    const lista = await api.get(`/turnos?filial=${m.f1}`);
    expect(lista.body.turnos.map((t: { nome: string }) => t.nome)).toEqual(["Abertura", "Noturno"]);
    const audit = await prisma.auditEvent.findFirst({ where: { entityId: res.body.turno.id, action: "SHIFT_DEFINITION_CREATED" } });
    expect(audit).not.toBeNull();
  });

  it("os turnos de referência entram uma vez só por loja", async () => {
    const r1 = await api.post("/turnos/referencia", { filial: m.f2 });
    expect(r1.status).toBe(201);
    expect(r1.body.turnos.map((t: { nome: string; entrada: string; saida: string }) => [t.nome, t.entrada, t.saida])).toEqual([
      ["T1 abertura", "08:00", "17:24"],
      ["T2 intermediário", "10:00", "19:24"],
      ["T3 pico", "12:00", "21:24"],
      ["T4 fechamento", "13:00", "22:24"],
    ]);
    const r2 = await api.post("/turnos/referencia", { filial: m.f2 });
    expect(r2.status).toBe(201);
    expect(r2.body.turnos).toEqual([]);
    expect(await prisma.shiftDefinition.count({ where: { establishmentId: m.f2 } })).toBe(5);
  });

  it("edita juntando o atual, desativa e libera o nome", async () => {
    const t = (await prisma.shiftDefinition.findFirstOrThrow({ where: { establishmentId: m.f1, name: "Abertura" } })).id;
    const ed = await api.patch(`/turnos/${t}`, { saida: "16:24" });
    expect(ed.status, JSON.stringify(ed.body)).toBe(200);
    expect(ed.body.turno).toMatchObject({ nome: "Abertura", entrada: "08:00", saida: "16:24", trabalho_minutos: 444 });
    expect((await api.patch(`/turnos/${t}`, { almoco_minutos: 504 })).status).toBe(400);
    expect((await api.patch(`/turnos/${t}`, { filial: m.f2 })).status).toBe(400);
    expect((await prisma.shiftDefinition.findUniqueOrThrow({ where: { id: t } })).end).toBe("16:24");
    expect((await api.patch(`/turnos/${t}`, { ativo: false })).status).toBe(200);
    expect((await api.post("/turnos", turno(m.f1))).status).toBe(201);
    expect((await api.patch(`/turnos/${t}`, { ativo: true })).status).toBe(409);
    const audit = await prisma.auditEvent.findFirst({ where: { entityId: t, action: "SHIFT_DEFINITION_UPDATED" }, orderBy: { createdAt: "asc" } });
    expect(audit?.before).toMatchObject({ saida: "17:24" });
    expect(audit?.after).toMatchObject({ saida: "16:24" });
  });

  it("outra empresa: 404 na filial e no turno", async () => {
    expect((await api.get(`/turnos?filial=${m.filialFora}`)).status).toBe(404);
    expect((await api.post("/turnos", turno(m.filialFora))).status).toBe(404);
    expect((await api.post("/turnos/referencia", { filial: m.filialFora })).status).toBe(404);
    expect((await api.patch(`/turnos/${m.turnoFora}`, { nome: "Meu" })).status).toBe(404);
    expect((await api.get("/turnos")).status).toBe(400);
    expect((await prisma.shiftDefinition.findUniqueOrThrow({ where: { id: m.turnoFora } })).name).toBe("Fora");
  });
});

describe("folga por função [5x2-1]", () => {
  it("grava, lista só as funções da loja e remove", async () => {
    const ok = await api.put(`/folgas/${m.funcao1}`, { folga_fixa: 3, domingo: "ALTERNATE", dias_complementares: [6, 1, 2] });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.regra).toEqual({ folga_fixa: 3, domingo: "ALTERNATE", dias_complementares: [1, 2, 6] });
    const lista = await api.get(`/folgas?filial=${m.f1}`);
    expect(lista.status).toBe(200);
    expect(lista.body.funcoes.map((f: { id: string; regra: unknown }) => [f.id, f.regra])).toEqual([
      [m.funcao1, { folga_fixa: 3, domingo: "ALTERNATE", dias_complementares: [1, 2, 6] }],
      [m.funcao1b, null],
    ]);
    const troca = await api.put(`/folgas/${m.funcao1}`, { folga_fixa: null, domingo: "FIXED_OFF", dias_complementares: [] });
    expect(troca.status).toBe(200);
    expect(await prisma.dayOffRule.count({ where: { jobRoleId: m.funcao1 } })).toBe(1);
    const audit = await prisma.auditEvent.findFirst({ where: { action: "DAY_OFF_RULE_UPDATED", context: { path: ["funcao"], equals: m.funcao1 } }, orderBy: { createdAt: "desc" } });
    expect(audit?.before).toMatchObject({ folga_fixa: 3, domingo: "ALTERNATE" });
    expect((await api.del(`/folgas/${m.funcao1b}`)).status).toBe(404);
    expect((await api.put(`/folgas/${m.funcao1b}`, { folga_fixa: 2, domingo: "WORKS", dias_complementares: [4] })).status).toBe(200);
    expect((await api.del(`/folgas/${m.funcao1b}`)).status).toBe(204);
    expect(await prisma.dayOffRule.count({ where: { jobRoleId: m.funcao1b } })).toBe(0);
  });

  it("recusa a segunda de quem alterna, o complementar no dia fixo e o resto sem gravar", async () => {
    for (const [ruim, msg] of [
      [{ folga_fixa: 1, domingo: "ALTERNATE", dias_complementares: [2] }, "segunda-feira"],
      [{ folga_fixa: 3, domingo: "WORKS", dias_complementares: [3] }, "dia da folga fixa"],
      [{ folga_fixa: null, domingo: "FIXED_OFF", dias_complementares: [2] }, "todo domingo"],
      [{ folga_fixa: null, domingo: "ALTERNATE", dias_complementares: [] }, "ao menos um dia"],
      [{ folga_fixa: 0, domingo: "WORKS", dias_complementares: [2] }, "segunda (1) a sábado (6)"],
      [{ folga_fixa: 7, domingo: "WORKS", dias_complementares: [2] }, "segunda (1) a sábado (6)"],
      [{ folga_fixa: 2, domingo: "WORKS", dias_complementares: [3, 3] }, "repetido"],
      [{ folga_fixa: 2, domingo: "SOMETIMES", dias_complementares: [3] }, "Domingo"],
      [{ folga_fixa: 2, domingo: "WORKS" }, "dias_complementares"],
    ] as const) {
      const r = await api.put(`/folgas/${m.funcao1b}`, ruim);
      expect(r.status, JSON.stringify(ruim)).toBe(400);
      expect(r.body.message).toContain(msg);
    }
    expect(await prisma.dayOffRule.count({ where: { jobRoleId: m.funcao1b } })).toBe(0);
  });

  it("outra empresa: 404 na função e na filial", async () => {
    expect((await api.put(`/folgas/${m.funcaoFora}`, { folga_fixa: null, domingo: "FIXED_OFF", dias_complementares: [] })).status).toBe(404);
    expect((await api.del(`/folgas/${m.funcaoFora}`)).status).toBe(404);
    expect((await api.get(`/folgas?filial=${m.filialFora}`)).status).toBe(404);
    expect(await prisma.dayOffRule.count({ where: { jobRoleId: m.funcaoFora } })).toBe(0);
  });
});

describe("ficha de escala [5x2-1]", () => {
  it("grava com turno da loja, mostra a folga que vale e não grava turno de outra loja", async () => {
    const t1 = (await prisma.shiftDefinition.findFirstOrThrow({ where: { establishmentId: m.f1, name: "Noturno" } })).id;
    const t2 = (await prisma.shiftDefinition.findFirstOrThrow({ where: { establishmentId: m.f2, name: "T1 abertura" } })).id;
    await api.put(`/folgas/${m.funcao1}`, { folga_fixa: 4, domingo: "ALTERNATE", dias_complementares: [2] });

    const outra = await api.put(`/fichas/${m.p1}`, { ...FICHA_VAZIA, turno: t2 });
    expect(outra.status).toBe(400);
    expect(outra.body.message).toContain("loja da pessoa");
    expect((await api.put(`/fichas/${m.p1}`, { ...FICHA_VAZIA, turno: m.turnoFora })).status).toBe(400);
    expect(await prisma.scheduleProfile.count({ where: { profileId: m.p1 } })).toBe(0);

    const ok = await api.put(`/fichas/${m.p1}`, { carga_semanal_minutos: 2640, turno: t1, folga_fixa: null, grupo_domingo: "A", restricoes: "Não fecha a loja.", turma_almoco: null, pode_responder: false });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.ficha).toEqual({ carga_semanal_minutos: 2640, turno: t1, folga_fixa: null, grupo_domingo: "A", restricoes: "Não fecha a loja.", turma_almoco: null, pode_responder: false });

    const lista = await api.get(`/fichas?filial=${m.f1}`);
    expect(lista.status).toBe(200);
    expect(lista.body.total).toBe(2);
    const [ana, beto] = lista.body.pessoas;
    expect(ana).toMatchObject({ id: m.p1, nome: "Ana 5x2", domingo_da_funcao: "ALTERNATE", folga_fixa: { dia: 4, origem: "funcao" } });
    expect(ana.ficha.turno).toEqual({ id: t1, nome: "Noturno", ativo: true });
    expect(beto).toMatchObject({ id: m.p1b, ficha: null, folga_fixa: { dia: null, origem: null } });

    await api.put(`/fichas/${m.p1}`, { ...ok.body.ficha, folga_fixa: 5 });
    const depois = await api.get(`/fichas?filial=${m.f1}&funcao=${m.funcao1}`);
    expect(depois.body.pessoas.map((p: { id: string; folga_fixa: unknown }) => [p.id, p.folga_fixa])).toEqual([[m.p1, { dia: 5, origem: "pessoa" }]]);
  });

  it("a auditoria não leva o texto da restrição", async () => {
    const ficha = await prisma.scheduleProfile.findUniqueOrThrow({ where: { profileId: m.p1 } });
    const eventos = await prisma.auditEvent.findMany({ where: { entityId: ficha.id, action: "SCHEDULE_PROFILE_UPDATED" } });
    expect(eventos.length).toBe(2);
    expect(JSON.stringify(eventos)).not.toContain("fecha a loja");
    expect(eventos.map((e) => (e.context as { restricoes_mudaram: boolean }).restricoes_mudaram).sort()).toEqual([false, true]);
  });

  it("turno desativado segue na ficha que já o tinha e não entra em ficha nova", async () => {
    const t1 = (await prisma.shiftDefinition.findFirstOrThrow({ where: { establishmentId: m.f1, name: "Noturno" } })).id;
    expect((await api.patch(`/turnos/${t1}`, { ativo: false })).status).toBe(200);
    const lista = await api.get(`/fichas?filial=${m.f1}&funcao=${m.funcao1}`);
    expect(lista.body.pessoas[0].ficha.turno).toEqual({ id: t1, nome: "Noturno", ativo: false });
    const mantem = await api.put(`/fichas/${m.p1}`, { carga_semanal_minutos: 2640, turno: t1, folga_fixa: null, grupo_domingo: "A", restricoes: null, turma_almoco: null, pode_responder: false });
    expect(mantem.status, JSON.stringify(mantem.body)).toBe(200);
    const nova = await api.put(`/fichas/${m.p1b}`, { ...FICHA_VAZIA, turno: t1 });
    expect(nova.status).toBe(400);
    expect(nova.body.message).toContain("desativado");
  });

  it("recusa o que não fecha, a desligada e a de outra empresa sem gravar", async () => {
    for (const [ruim, msg] of [
      [{ ...FICHA_VAZIA, carga_semanal_minutos: 0 }, "Carga"],
      [{ ...FICHA_VAZIA, carga_semanal_minutos: 26.5 }, "Carga"],
      [{ ...FICHA_VAZIA, grupo_domingo: "C" }, "Grupo"],
      [{ ...FICHA_VAZIA, grupo_domingo: "B", folga_fixa: 1 }, "segunda-feira"],
      [{ ...FICHA_VAZIA, restricoes: "x".repeat(501) }, "500"],
      [{ ...FICHA_VAZIA, salario: 3000 }, "desconhecido"],
      [{ ...FICHA_VAZIA, cpf: "000" }, "desconhecido"],
      [{ carga_semanal_minutos: null }, "turno"],
    ] as const) {
      const r = await api.put(`/fichas/${m.p1b}`, ruim);
      expect(r.status, JSON.stringify(ruim)).toBe(400);
      expect(r.body.message).toContain(msg);
    }
    expect(await prisma.scheduleProfile.count({ where: { profileId: m.p1b } })).toBe(0);
    expect((await api.put(`/fichas/${m.desligada}`, FICHA_VAZIA)).status).toBe(404);
    expect((await api.put(`/fichas/${m.pessoaFora}`, FICHA_VAZIA)).status).toBe(404);
    expect((await api.put(`/fichas/${NAO_EXISTE}`, FICHA_VAZIA)).status).toBe(404);
    expect((await api.get(`/fichas?filial=${m.filialFora}`)).status).toBe(404);
    expect((await api.get(`/fichas?filial=${m.f1}&funcao=${m.funcao2}`)).status).toBe(404);
    expect((await api.get(`/fichas?filial=${m.f1}&pagina=0`)).status).toBe(400);
    expect(await prisma.scheduleProfile.count({ where: { profileId: { in: [m.desligada, m.pessoaFora] } } })).toBe(0);
  });

  it("pagina de 50 em 50", async () => {
    const p2 = await api.get(`/fichas?filial=${m.f1}&pagina=2`);
    expect(p2.status).toBe(200);
    expect(p2.body).toMatchObject({ total: 2, pagina: 2, por_pagina: 50, pessoas: [] });
  });
});

describe("parâmetros da jornada [5x2-1]", () => {
  it("grava só as colunas novas e deixa os limites dos alertas como estavam", async () => {
    await prisma.scheduleRuleSet.upsert({
      where: { organizationId: ORG_ID },
      create: { organizationId: ORG_ID, maxConsecutiveWorkDays: 6, maxConsecutiveSundaysWorked: 2, maxWeeklyMinutes: 2640, updatedById: masterId },
      update: { maxConsecutiveWorkDays: 6, maxConsecutiveSundaysWorked: 2, maxWeeklyMinutes: 2640 },
    });
    const ok = await api.put("/jornada", { descanso_entre_jornadas_minutos: 660, descanso_semanal_minutos: 1440, minutos_por_dia: 440, domingo_ancora: "2026-12-13" });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.jornada).toMatchObject({ descanso_entre_jornadas_minutos: 660, descanso_semanal_minutos: 1440, minutos_por_dia: 440, domingo_ancora: "2026-12-13" });
    const r = await prisma.scheduleRuleSet.findUniqueOrThrow({ where: { organizationId: ORG_ID } });
    expect([r.maxConsecutiveWorkDays, r.maxConsecutiveSundaysWorked, r.maxWeeklyMinutes]).toEqual([6, 2, 2640]);
    expect((await api.get("/jornada")).body.jornada.domingo_ancora).toBe("2026-12-13");
    expect((await api.get("/regras")).body.regras).toMatchObject({ max_dias_seguidos: 6 });
  });

  it("recusa âncora fora de domingo e o resto sem gravar", async () => {
    for (const [ruim, msg] of [
      [{ ...JORNADA_VAZIA, domingo_ancora: "2026-12-14" }, "domingo"],
      [{ ...JORNADA_VAZIA, domingo_ancora: "2026-02-30" }, "inválida"],
      [{ ...JORNADA_VAZIA, domingo_ancora: "13/12/2026" }, "AAAA-MM-DD"],
      [{ ...JORNADA_VAZIA, minutos_por_dia: 0 }, "minutos_por_dia"],
      [{ ...JORNADA_VAZIA, max_dias_seguidos: 6 }, "desconhecido"],
      [{ domingo_ancora: null }, "Informe"],
    ] as const) {
      const r = await api.put("/jornada", ruim);
      expect(r.status, JSON.stringify(ruim)).toBe(400);
      expect(r.body.message).toContain(msg);
    }
    expect((await prisma.scheduleRuleSet.findUniqueOrThrow({ where: { organizationId: ORG_ID } })).dailyMinutes).toBe(440);
    const vazio = await api.put("/jornada", JORNADA_VAZIA);
    expect(vazio.status).toBe(200);
    expect((await prisma.scheduleRuleSet.findUniqueOrThrow({ where: { organizationId: ORG_ID } })).sundayAnchor).toBeNull();
  });
});
