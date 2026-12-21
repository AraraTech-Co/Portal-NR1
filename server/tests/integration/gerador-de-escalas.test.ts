import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Express } from "express";
import request from "supertest";
import { createApp } from "../../src/app";
import prisma from "../../src/model/prisma";
import matriz from "../../config/module-access.json";

/**
 * Gerador de escalas (fase 2, fatia 1), pelas rotas de verdade: a empresa do
 * ator em toda leitura e gravação, a célula presa à escala, o afastamento
 * sem tipo gravado, o desligado depois de gerar, a trava, a validação que
 * recusa sem gravar e nenhuma tabela existente gravada. [F2] [E1]–[E7]
 *
 * Exige a organização do `scripts/seed-teste-org.ts`. As filiais, setores,
 * funções e fichas são criados aqui e apagados no fim.
 */
const ORG_ID = "aaaaaaaa-0001-4000-8000-000000000001";
const SENHA = "teste1234";
const MODULO = "ferramenta_escala";
const E = "/api/ferramentas/escala";
const MES = "2027-03";
const as = (t: string) => ({ Authorization: `Bearer ${t}` });
const dia = (s: string) => new Date(`${s}T00:00:00Z`);
const NAO_EXISTE = "00000000-0000-4000-8000-000000000000";

let app: Express;
const token: Record<string, string> = {};
let masterId: string;
let outraOrg: string;
const criados = { usuarios: [] as string[], filiais: [] as string[] };

/** A massa: duas filiais na empresa, uma arquivada, e a outra empresa. */
const m = {} as {
  f1: string;
  f2: string;
  arquivada: string;
  s1: string;
  s2: string;
  sDaF2: string;
  p1: string;
  p1User: string;
  p2: string;
  p3: string;
  desligada: string;
  daF2: string;
  foraOrg: string;
  filialFora: string;
  padraoFora: string;
  escalaFora: string;
};

async function entrar(login: string) {
  const res = await request(app).post("/api/auth").send({ login, password: SENHA });
  expect(res.status, `login de ${login}`).toBe(200);
  return res.body.token as string;
}

async function usuario(nome: string) {
  const u = await prisma.user.create({
    data: { login: `f2.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`, name: nome, passwordHash: "x" },
  });
  criados.usuarios.push(u.id);
  return u.id;
}

async function ficha(org: string, filial: string, funcao: string | null, nome: string, userId?: string, dismissedAt: Date | null = null) {
  const uid = userId ?? (await usuario(nome));
  return (
    await prisma.employeeProfile.create({
      data: { organizationId: org, userId: uid, establishmentId: filial, jobRoleId: funcao, dismissedAt },
    })
  ).id;
}

async function filial(org: string, nome: string, archivedAt: Date | null = null) {
  const f = await prisma.establishment.create({ data: { organizationId: org, name: `${nome} ${Date.now()}`, archivedAt } });
  criados.filiais.push(f.id);
  return f.id;
}

async function setorComFuncao(org: string, filialId: string, nome: string) {
  const s = await prisma.sector.create({ data: { organizationId: org, establishmentId: filialId, name: nome } });
  const j = await prisma.jobRole.create({ data: { organizationId: org, sectorId: s.id, name: `Função ${nome}` } });
  return { setor: s.id, funcao: j.id };
}

async function contratar(ligado: boolean) {
  if (ligado) {
    await prisma.organizationModule.upsert({
      where: { organizationId_moduleId: { organizationId: ORG_ID, moduleId: MODULO } },
      create: { organizationId: ORG_ID, moduleId: MODULO, enabledById: masterId },
      update: {},
    });
  } else {
    await prisma.organizationModule.deleteMany({ where: { organizationId: ORG_ID, moduleId: MODULO } });
  }
}

const api = {
  get: (url: string, quem = "rh") => request(app).get(`${E}${url}`).set(as(token[quem])),
  post: (url: string, body: unknown, quem = "rh") => request(app).post(`${E}${url}`).set(as(token[quem])).send(body as object),
  patch: (url: string, body: unknown, quem = "rh") => request(app).patch(`${E}${url}`).set(as(token[quem])).send(body as object),
  put: (url: string, body: unknown, quem = "rh") => request(app).put(`${E}${url}`).set(as(token[quem])).send(body as object),
  del: (url: string, quem = "rh") => request(app).delete(`${E}${url}`).set(as(token[quem])),
};

async function padrao(body: Record<string, unknown> = { nome: "5x2", tipo: "WEEKLY", dias_da_semana: [1, 2, 3, 4, 5], minutos_por_dia: 480 }) {
  const res = await api.post("/padroes", body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.padrao.id as string;
}

async function escala(body: Record<string, unknown>) {
  const res = await api.post("/escalas", { mes: MES, trabalha_feriado: false, ...body });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.escala.id as string;
}

type Celula = { pessoa: string; dia: string; tipo: string; inicio: string | null; fim: string | null; observacao: string | null; manual: boolean; afastamento?: string };
const ver = async (id: string, quem = "rh") => {
  const res = await api.get(`/escalas/${id}`, quem);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body.escala as {
    celulas: Celula[];
    pessoas: { id: string; desligado_em: string | null }[];
    alertas: { tipo: string; pessoa: string | null; dia: string | null }[];
    resumo: { por_dia: { dia: string; trabalhando: number }[] };
  };
};
const linhaDe = (celulas: Celula[], pessoa: string) => {
  const por = new Map(celulas.filter((c) => c.pessoa === pessoa).map((c) => [c.dia, c.tipo]));
  const L: Record<string, string> = { WORK: "T", OFF: "F", HOLIDAY: "H", HOLIDAY_WORKED: "W", COMP_OFF: "C", LEAVE: "A" };
  return Array.from({ length: 31 }, (_, i) => por.get(`2027-03-${String(i + 1).padStart(2, "0")}`)).map((t) => (t ? L[t] : ".")).join("");
};

/** As linhas das tabelas que já existem, para provar que nada nelas é gravado. */
async function contagensExistentes() {
  const [holiday, leave, profile, establishment, sector, jobRole, perfilMaisNovo] = await Promise.all([
    prisma.holiday.count(),
    prisma.leaveRequest.count(),
    prisma.employeeProfile.count(),
    prisma.establishment.count(),
    prisma.sector.count(),
    prisma.jobRole.count(),
    prisma.employeeProfile.aggregate({ _max: { updatedAt: true } }),
  ]);
  return { holiday, leave, profile, establishment, sector, jobRole, perfilMaisNovo: perfilMaisNovo._max.updatedAt?.toISOString() };
}

async function limparEscalas() {
  const escalas = await prisma.schedule.findMany({ where: { organizationId: ORG_ID }, select: { id: true } });
  await prisma.auditEvent.deleteMany({ where: { entityType: "Schedule", entityId: { in: escalas.map((e) => e.id) } } });
  await prisma.scheduleVersion.deleteMany({ where: { organizationId: ORG_ID } });
  await prisma.schedule.deleteMany({ where: { organizationId: ORG_ID } });
}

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
  outraOrg = (await prisma.organization.create({ data: { name: `Outra F2 ${Date.now()}` } })).id;

  m.f1 = await filial(ORG_ID, "Escala F1");
  m.f2 = await filial(ORG_ID, "Escala F2");
  m.arquivada = await filial(ORG_ID, "Escala arquivada", new Date());
  const a = await setorComFuncao(ORG_ID, m.f1, "Caixa");
  const b = await setorComFuncao(ORG_ID, m.f1, "Estoque");
  const c = await setorComFuncao(ORG_ID, m.f2, "Outra filial");
  m.s1 = a.setor;
  m.s2 = b.setor;
  m.sDaF2 = c.setor;
  m.p1User = await usuario("Ana Escala");
  m.p1 = await ficha(ORG_ID, m.f1, a.funcao, "Ana Escala", m.p1User);
  m.p2 = await ficha(ORG_ID, m.f1, a.funcao, "Bruno Escala");
  m.p3 = await ficha(ORG_ID, m.f1, b.funcao, "Carla Escala");
  m.desligada = await ficha(ORG_ID, m.f1, a.funcao, "Davi Escala", undefined, new Date("2027-01-10T00:00:00Z"));
  m.daF2 = await ficha(ORG_ID, m.f2, c.funcao, "Eva Escala");

  // A outra empresa: o mesmo usuário da Ana tem ficha lá, com férias aprovadas. [E7]
  m.filialFora = await filial(outraOrg, "Fora");
  m.foraOrg = await ficha(outraOrg, m.filialFora, null, "Ana Escala", m.p1User);
  await prisma.leaveRequest.create({
    data: {
      organizationId: outraOrg,
      userId: m.p1User,
      kind: "VACATION",
      startDate: dia("2027-03-15"),
      endDate: dia("2027-03-16"),
      days: 2,
      status: "APPROVED",
    },
  });
  await prisma.holiday.create({ data: { organizationId: outraOrg, date: dia("2027-03-18"), name: "Feriado de fora", createdById: masterId } });
  m.padraoFora = (
    await prisma.shiftPattern.create({ data: { organizationId: outraOrg, name: "Fora", kind: "WEEKLY", weekDays: [1], createdById: masterId } })
  ).id;
  m.escalaFora = (
    await prisma.schedule.create({
      data: {
        organizationId: outraOrg,
        establishmentId: m.filialFora,
        month: MES,
        patternSnapshot: { nome: "Fora", tipo: "WEEKLY", diasDaSemana: [1], ciclo: null, minutosPorDia: null },
        worksHolidays: false,
        slot: `${m.filialFora}:*:${MES}`,
        createdById: masterId,
        members: { create: [{ profileId: m.foraOrg, order: 0, cycleOffset: 0 }] },
      },
    })
  ).id;

  // Na empresa: feriado da filial, férias aprovadas da Ana fora da meia-noite UTC, e um pedido recusado do Bruno.
  await prisma.holiday.create({ data: { organizationId: ORG_ID, establishmentId: m.f1, date: dia("2027-03-19"), name: "Feriado F1", createdById: masterId } });
  await prisma.leaveRequest.create({
    data: {
      organizationId: ORG_ID,
      userId: m.p1User,
      establishmentId: m.f1,
      kind: "VACATION",
      // 00:00 de 08/03 em São Paulo até 23:59 de 10/03 em São Paulo. [D4]
      startDate: new Date("2027-03-08T03:00:00Z"),
      endDate: new Date("2027-03-11T02:59:00Z"),
      days: 3,
      status: "APPROVED",
    },
  });
  const bruno = await prisma.employeeProfile.findUniqueOrThrow({ where: { id: m.p2 } });
  await prisma.leaveRequest.create({
    data: { organizationId: ORG_ID, userId: bruno.userId, kind: "LEAVE", startDate: dia("2027-03-02"), endDate: dia("2027-03-03"), days: 2, status: "REJECTED" },
  });
  await contratar(true);
});

beforeEach(async () => {
  await limparEscalas();
});

afterAll(async () => {
  await limparEscalas();
  const padroes = await prisma.shiftPattern.findMany({ where: { organizationId: ORG_ID }, select: { id: true } });
  const regras = await prisma.scheduleRuleSet.findMany({ where: { organizationId: ORG_ID }, select: { id: true } });
  await prisma.auditEvent.deleteMany({ where: { entityId: { in: [...padroes, ...regras].map((x) => x.id) } } });
  await prisma.shiftPattern.deleteMany({ where: { organizationId: ORG_ID } });
  await prisma.scheduleRuleSet.deleteMany({ where: { organizationId: ORG_ID } });
  await prisma.holiday.deleteMany({ where: { establishmentId: m.f1 } });
  await prisma.leaveRequest.deleteMany({ where: { userId: { in: criados.usuarios } } });
  await contratar(false);
  await prisma.employeeProfile.deleteMany({ where: { userId: { in: criados.usuarios } } });
  await prisma.establishment.deleteMany({ where: { id: { in: criados.filiais } } });
  await prisma.user.deleteMany({ where: { id: { in: criados.usuarios } } });
  await prisma.organization.delete({ where: { id: outraOrg } });
});

describe("padrões e regras [F2] [E6]", () => {
  it("os padrões iniciais, a validação sem gravar e a empresa do ator", async () => {
    const antes = await prisma.shiftPattern.count({ where: { organizationId: ORG_ID } });
    const ini = await api.post("/padroes/iniciais", {});
    expect(ini.status).toBe(201);
    expect(ini.body.padroes.map((p: { nome: string; ciclo: string | null; minutos_por_dia: null }) => [p.nome, p.ciclo, p.minutos_por_dia])).toEqual([
      ["5x2 (segunda a sexta)", null, null],
      ["6x1", "TTTTTTF", null],
      ["12x36", "TF", null],
      ["4x2", "TTTTFF", null],
    ]);
    for (const ruim of [
      { nome: "x", tipo: "WEEKLY", dias_da_semana: [] },
      { nome: "x", tipo: "WEEKLY", dias_da_semana: [1, 1] },
      { nome: "x", tipo: "CYCLE", ciclo: "TTTT" },
      { nome: "x", tipo: "CYCLE", ciclo: "T".repeat(29) },
    ]) {
      expect((await api.post("/padroes", ruim)).status).toBe(400);
    }
    expect(await prisma.shiftPattern.count({ where: { organizationId: ORG_ID } })).toBe(antes + 4);

    const id = ini.body.padroes[1].id;
    const ruim = await api.patch(`/padroes/${id}`, { ciclo: "TTT" });
    expect(ruim.status).toBe(400);
    expect((await prisma.shiftPattern.findUniqueOrThrow({ where: { id } })).cycle).toBe("TTTTTTF");
    const ok = await api.patch(`/padroes/${id}`, { minutos_por_dia: 440 });
    expect([ok.status, ok.body.padrao.minutos_por_dia, ok.body.padrao.ciclo]).toEqual([200, 440, "TTTTTTF"]);
    const virou = await api.patch(`/padroes/${id}`, { tipo: "WEEKLY", dias_da_semana: [1, 3] });
    expect([virou.status, virou.body.padrao.ciclo, virou.body.padrao.dias_da_semana]).toEqual([200, null, [1, 3]]);

    expect((await api.patch(`/padroes/${m.padraoFora}`, { nome: "Meu" })).status).toBe(404);
    expect((await prisma.shiftPattern.findUniqueOrThrow({ where: { id: m.padraoFora } })).name).toBe("Fora");
    const lista = (await api.get("/padroes")).body.padroes.map((p: { id: string }) => p.id);
    expect(lista).not.toContain(m.padraoFora);
    const auditados = await prisma.auditEvent.count({ where: { entityId: id, action: "SHIFT_PATTERN_UPDATED" } });
    expect(auditados).toBe(2);
  });

  it("iniciais escolhidos um a um, na ordem dos modelos, e a lista não muda de ordem ao gravar [U1]", async () => {
    const antes = await prisma.shiftPattern.count({ where: { organizationId: ORG_ID } });
    for (const ruim of [{ nomes: [] }, { nomes: ["6x2"] }, { nomes: ["4x2", "4x2"] }, { nomes: "4x2" }, { nomes: [null] }]) {
      const r = await api.post("/padroes/iniciais", ruim);
      expect([r.status, typeof r.body.message], JSON.stringify(ruim)).toEqual([400, "string"]);
    }
    expect((await api.post("/padroes/iniciais", { nomes: ["4x2"] }, "colaborador")).status).toBe(403);
    expect(await prisma.shiftPattern.count({ where: { organizationId: ORG_ID } })).toBe(antes);

    const r = await api.post("/padroes/iniciais", { nomes: ["4x2", "12x36"] });
    expect(r.status).toBe(201);
    expect(r.body.padroes.map((p: { nome: string; ativo: boolean }) => [p.nome, p.ativo])).toEqual([
      ["12x36", true],
      ["4x2", true],
    ]);
    expect(await prisma.shiftPattern.count({ where: { organizationId: ORG_ID } })).toBe(antes + 2);
    const auditados = await prisma.auditEvent.findMany({
      where: { entityId: { in: r.body.padroes.map((p: { id: string }) => p.id) }, action: "SHIFT_PATTERN_CREATED" },
      select: { context: true },
    });
    expect(auditados.map((x) => x.context)).toEqual([{ iniciais: true }, { iniciais: true }]);
    expect(await prisma.shiftPattern.count({ where: { organizationId: outraOrg } })).toBe(1);

    const datas = await prisma.shiftPattern.findMany({
      where: { id: { in: r.body.padroes.map((p: { id: string }) => p.id) } },
      select: { id: true, createdAt: true },
    });
    const quando = (id: string) => datas.find((d) => d.id === id)!.createdAt.getTime();
    expect(quando(r.body.padroes[0].id)).toBeLessThan(quando(r.body.padroes[1].id));

    const ordem = async () => (await api.get("/padroes")).body.padroes.map((p: { id: string }) => p.id) as string[];
    const antesDeGravar = await ordem();
    expect(antesDeGravar.slice(-2)).toEqual(r.body.padroes.map((p: { id: string }) => p.id));
    expect((await api.patch(`/padroes/${r.body.padroes[0].id}`, { ativo: false })).body.padrao.ativo).toBe(false);
    expect(await ordem()).toEqual(antesDeGravar);

    /* Mesmo createdAt (como os iniciais de antes desta fatia): o desempate é o id, e gravar não troca a ordem. */
    const mesmo = new Date(Date.now() + 60_000);
    const gemeos = [];
    for (let i = 0; i < 6; i++) {
      gemeos.push(
        await prisma.shiftPattern.create({
          data: { organizationId: ORG_ID, name: `Gêmeo ${i}`, kind: "CYCLE", weekDays: [], cycle: "TF", createdAt: mesmo, createdById: masterId },
        }),
      );
    }
    const porId = gemeos.map((g) => g.id).sort();
    expect((await ordem()).slice(-6)).toEqual(porId);
    for (const id of [porId[0], porId[2], porId[4]]) expect((await api.patch(`/padroes/${id}`, { nome: `Gravado ${id.slice(0, 4)}` })).status).toBe(200);
    expect((await ordem()).slice(-6)).toEqual(porId);
  });

  it("regras: vazias por padrão, as três chaves obrigatórias, gravadas com auditoria", async () => {
    await prisma.scheduleRuleSet.deleteMany({ where: { organizationId: ORG_ID } });
    expect((await api.get("/regras")).body.regras).toEqual({
      nome: "Regras — A VALIDAR JURIDICAMENTE",
      max_dias_seguidos: null,
      max_domingos_seguidos: null,
      max_minutos_na_semana: null,
    });
    for (const ruim of [{}, { max_dias_seguidos: 6 }, { max_dias_seguidos: 0, max_domingos_seguidos: null, max_minutos_na_semana: null }]) {
      expect((await api.put("/regras", ruim)).status).toBe(400);
    }
    expect(await prisma.scheduleRuleSet.count({ where: { organizationId: ORG_ID } })).toBe(0);
    const ok = await api.put("/regras", { max_dias_seguidos: 6, max_domingos_seguidos: 2, max_minutos_na_semana: null });
    expect(ok.status).toBe(200);
    expect((await api.get("/regras")).body.regras.max_dias_seguidos).toBe(6);
    const r = await prisma.scheduleRuleSet.findUniqueOrThrow({ where: { organizationId: ORG_ID } });
    expect(await prisma.auditEvent.count({ where: { entityId: r.id, action: "SCHEDULE_RULES_UPDATED" } })).toBe(1);
    await prisma.scheduleRuleSet.deleteMany({ where: { organizationId: ORG_ID } });
  });
});

describe("candidatos [F2] [E7]", () => {
  it("fichas ativas da filial e do setor; filial arquivada, setor de outra filial e outra empresa dão 404", async () => {
    const ids = async (q: string) => {
      const res = await api.get(`/pessoas?${q}`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return res.body.pessoas.map((p: { id: string }) => p.id).sort();
    };
    expect(await ids(`filial=${m.f1}`)).toEqual([m.p1, m.p2, m.p3].sort());
    expect(await ids(`filial=${m.f1}&setor=${m.s1}`)).toEqual([m.p1, m.p2].sort());
    expect((await api.get(`/pessoas?filial=${m.f1}&setor=${m.sDaF2}`)).status).toBe(404);
    expect((await api.get(`/pessoas?filial=${m.arquivada}`)).status).toBe(404);
    expect((await api.get(`/pessoas?filial=${m.filialFora}`)).status).toBe(404);
    expect((await api.get(`/pessoas`)).status).toBe(400);
  });
});

describe("gerar [F2] [E3] [E7]", () => {
  it("5x2 de março com o feriado da filial e as férias da Ana; nada de outra empresa; nenhuma tabela existente gravada", async () => {
    const p = await padrao();
    const antes = await contagensExistentes();
    const id = await escala({ filial: m.f1, setor: m.s1, padrao: p, pessoas: [{ id: m.p1 }, { id: m.p2 }] });
    const e = await ver(id);
    const base = "TTTTTFF".repeat(4) + "TTT";
    // 19/03 é o feriado da filial; 26/03 é a Sexta-feira Santa, que a filial nova tem ligada (o padrão).
    const comFeriado = base.slice(0, 18) + "H" + base.slice(19, 25) + "H" + base.slice(26);
    // Ana: férias de 08 a 10/03 (o pedido de 15 e 16/03 é da outra empresa); 18/03 é feriado só lá fora.
    expect(linhaDe(e.celulas, m.p1)).toBe(comFeriado.slice(0, 7) + "AAA" + comFeriado.slice(10));
    // Bruno: o pedido recusado não entra.
    expect(linhaDe(e.celulas, m.p2)).toBe(comFeriado);
    // O tipo do afastamento não é gravado; a grade o lê do pedido. [E3]
    const gravadas = await prisma.scheduleAssignment.findMany({ where: { scheduleId: id, type: "LEAVE" } });
    expect(gravadas.map((c) => c.note)).toEqual([null, null, null]);
    expect(e.celulas.filter((c) => c.tipo === "LEAVE").map((c) => c.afastamento)).toEqual(["Férias", "Férias", "Férias"]);
    expect(await contagensExistentes()).toEqual(antes);

    // Gerar de novo também não grava nada fora das tabelas da escala.
    expect((await api.post(`/escalas/${id}/gerar-de-novo`, {})).status).toBe(200);
    expect(await contagensExistentes()).toEqual(antes);
    expect(await prisma.auditEvent.count({ where: { entityId: id, action: { in: ["SCHEDULE_CREATED", "SCHEDULE_REGENERATED"] } } })).toBe(2);
  });

  it("pedido que deixou de estar aprovado aparece como 'afastamento não encontrado'", async () => {
    const p = await padrao();
    const id = await escala({ filial: m.f1, setor: m.s1, padrao: p, pessoas: [{ id: m.p1 }] });
    await prisma.leaveRequest.updateMany({ where: { organizationId: ORG_ID, userId: m.p1User }, data: { status: "CANCELLED" } });
    try {
      const e = await ver(id);
      expect(e.celulas.filter((c) => c.tipo === "LEAVE").map((c) => c.afastamento)).toEqual(Array(3).fill("afastamento não encontrado"));
    } finally {
      await prisma.leaveRequest.updateMany({ where: { organizationId: ORG_ID, userId: m.p1User }, data: { status: "APPROVED" } });
    }
  });

  it("recusa sem gravar: pessoa repetida, desligada, de outra filial ou de outra empresa; defasagem fora; padrão desativado", async () => {
    const p6 = await padrao({ nome: "6x1", tipo: "CYCLE", ciclo: "TTTTTTF" });
    const desativado = await padrao({ nome: "off", tipo: "WEEKLY", dias_da_semana: [1], ativo: false });
    const base = { mes: MES, trabalha_feriado: false, filial: m.f1, padrao: p6 };
    const casos: [Record<string, unknown>, number][] = [
      [{ ...base, pessoas: [{ id: m.p1 }, { id: m.p1 }] }, 400],
      [{ ...base, pessoas: [{ id: m.p1 }, { id: m.desligada }] }, 400],
      [{ ...base, pessoas: [{ id: m.p1 }, { id: m.daF2 }] }, 400],
      [{ ...base, pessoas: [{ id: m.foraOrg }] }, 400],
      [{ ...base, setor: m.s1, pessoas: [{ id: m.p3 }] }, 400],
      [{ ...base, pessoas: [{ id: m.p1, defasagem: 7 }] }, 400],
      [{ ...base, pessoas: [{ id: m.p1, defasagem: -1 }] }, 400],
      [{ ...base, padrao: desativado, pessoas: [{ id: m.p1 }] }, 400],
      [{ ...base, padrao: m.padraoFora, pessoas: [{ id: m.p1 }] }, 404],
      [{ ...base, filial: m.filialFora, pessoas: [{ id: m.p1 }] }, 404],
      [{ ...base, filial: m.arquivada, pessoas: [{ id: m.p1 }] }, 404],
      [{ ...base, setor: m.sDaF2, pessoas: [{ id: m.p1 }] }, 404],
    ];
    for (const [corpo, status] of casos) {
      const res = await api.post("/escalas", corpo);
      expect(res.status, JSON.stringify(corpo)).toBe(status);
    }
    expect(await prisma.schedule.count({ where: { organizationId: ORG_ID } })).toBe(0);
    expect(await prisma.scheduleMember.count({ where: { profileId: { in: [m.p1, m.p2, m.p3] } } })).toBe(0);
    // A defasagem 6 no 6x1 é aceita.
    await escala({ filial: m.f1, padrao: p6, pessoas: [{ id: m.p1, defasagem: 6 }] });
  });

  it("uma escala por filial, setor e mês: duas criações ao mesmo tempo dão uma 201 e uma 409", async () => {
    const p = await padrao();
    const corpo = { mes: MES, trabalha_feriado: false, filial: m.f1, setor: m.s1, padrao: p, pessoas: [{ id: m.p1 }] };
    const r = await Promise.all([api.post("/escalas", corpo), api.post("/escalas", corpo)]);
    expect(r.map((x) => x.status).sort()).toEqual([201, 409]);
    expect(await prisma.schedule.count({ where: { organizationId: ORG_ID } })).toBe(1);
    // A da filial inteira é outra escala; a Ana fica nas duas, com alerta.
    const todaFilial = await escala({ filial: m.f1, padrao: p, pessoas: [{ id: m.p1 }, { id: m.p3 }] });
    // Escala de outro mês não avisa: o p3 está também em abril.
    await escala({ mes: "2027-04", filial: m.f1, setor: m.s2, padrao: p, pessoas: [{ id: m.p3 }] });
    const e = await ver(todaFilial);
    expect(e.alertas.filter((a) => a.tipo === "OUTRA_ESCALA").map((a) => a.pessoa)).toEqual([m.p1]);
  });
});

describe("células [E1] [E4]", () => {
  it("lote com membro de outra escala da mesma empresa: 400 e nada gravado, nem as válidas", async () => {
    const p = await padrao();
    const a = await escala({ filial: m.f1, setor: m.s1, padrao: p, pessoas: [{ id: m.p1 }, { id: m.p2 }] });
    await escala({ filial: m.f1, setor: m.s2, padrao: p, pessoas: [{ id: m.p3 }] });
    const antes = await prisma.scheduleAssignment.findMany({ where: { scheduleId: a }, orderBy: [{ profileId: "asc" }, { day: "asc" }] });
    const valida = { pessoa: m.p1, dia: "2027-03-01", tipo: "OFF" };
    for (const lote of [
      [valida, { pessoa: m.p3, dia: "2027-03-02", tipo: "OFF" }],
      [valida, { pessoa: m.p1, dia: "2027-03-01", tipo: "WORK" }],
      [valida, { pessoa: m.p2, dia: "2027-04-01", tipo: "OFF" }],
      [valida, { pessoa: m.foraOrg, dia: "2027-03-02", tipo: "OFF" }],
    ]) {
      const res = await api.patch(`/escalas/${a}/celulas`, { celulas: lote });
      expect(res.status, JSON.stringify(lote)).toBe(400);
    }
    expect(await prisma.scheduleAssignment.findMany({ where: { scheduleId: a }, orderBy: [{ profileId: "asc" }, { day: "asc" }] })).toEqual(antes);
    expect(await prisma.scheduleAssignment.count({ where: { profileId: m.p3, scheduleId: a } })).toBe(0);

    const ok = await api.patch(`/escalas/${a}/celulas`, {
      celulas: [valida, { pessoa: m.p2, dia: "2027-03-03", tipo: "WORK", inicio: "22:00", fim: "06:00", observacao: "noturno" }],
    });
    expect(ok.status).toBe(200);
    const c = await prisma.scheduleAssignment.findUniqueOrThrow({
      where: { scheduleId_profileId_day: { scheduleId: a, profileId: m.p2, day: dia("2027-03-03") } },
    });
    expect([c.type, c.startTime, c.endTime, c.note, c.manual]).toEqual(["WORK", "22:00", "06:00", "noturno", true]);
    expect(await prisma.auditEvent.count({ where: { entityId: a, action: "SCHEDULE_CELLS_UPDATED" } })).toBe(1);
  });

  it("escala de outra empresa: ver, editar, gerar de novo e excluir dão 404, sem gravar", async () => {
    const antes = await prisma.scheduleAssignment.count({ where: { scheduleId: m.escalaFora } });
    expect((await api.get(`/escalas/${m.escalaFora}`)).status).toBe(404);
    expect((await api.patch(`/escalas/${m.escalaFora}/celulas`, { celulas: [{ pessoa: m.foraOrg, dia: "2027-03-01", tipo: "OFF" }] })).status).toBe(404);
    expect((await api.post(`/escalas/${m.escalaFora}/gerar-de-novo`, {})).status).toBe(404);
    expect((await api.del(`/escalas/${m.escalaFora}`)).status).toBe(404);
    expect(await prisma.schedule.count({ where: { id: m.escalaFora } })).toBe(1);
    expect(await prisma.scheduleAssignment.count({ where: { scheduleId: m.escalaFora } })).toBe(antes);
    expect((await api.get(`/escalas`)).body.escalas.map((x: { id: string }) => x.id)).not.toContain(m.escalaFora);
  });

  it("gerar de novo mantém a célula manual e diz quantas ficaram", async () => {
    const p = await padrao();
    const id = await escala({ filial: m.f1, setor: m.s1, padrao: p, pessoas: [{ id: m.p1 }, { id: m.p2 }] });
    await api.patch(`/escalas/${id}/celulas`, { celulas: [{ pessoa: m.p2, dia: "2027-03-01", tipo: "COMP_OFF" }] });
    const r = await api.post(`/escalas/${id}/gerar-de-novo`, {});
    expect(r.body).toEqual({ manuais_mantidas: 1, apagadas_fora_da_escala: 0 });
    expect(linhaDe((await ver(id)).celulas, m.p2)[0]).toBe("C");
  });

  it("desligado depois de gerar: os dias depois saem da cobertura, gerar de novo os apaga e editar dá 400 [E4]", async () => {
    const p = await padrao();
    const id = await escala({ filial: m.f1, setor: m.s1, padrao: p, pessoas: [{ id: m.p1 }, { id: m.p2 }], cobertura_minima: 2 });
    await api.patch(`/escalas/${id}/celulas`, { celulas: [{ pessoa: m.p2, dia: "2027-03-20", tipo: "WORK" }] });
    await prisma.employeeProfile.update({ where: { id: m.p2 }, data: { dismissedAt: dia("2027-03-10") } });
    try {
      const e = await ver(id);
      expect(e.pessoas.find((x) => x.id === m.p2)!.desligado_em).toBe("2027-03-10");
      expect(e.celulas.filter((c) => c.pessoa === m.p2 && c.dia > "2027-03-10")).toEqual([]);
      // 11/03 é quinta: só a Ana trabalha, abaixo da cobertura de 2.
      expect(e.resumo.por_dia[10]).toEqual({ dia: "2027-03-11", trabalhando: 1 });
      expect(e.alertas.some((a) => a.tipo === "COBERTURA" && a.dia === "2027-03-11")).toBe(true);
      expect(e.alertas.some((a) => a.tipo === "COBERTURA" && a.dia === "2027-03-04")).toBe(false);

      expect((await api.patch(`/escalas/${id}/celulas`, { celulas: [{ pessoa: m.p2, dia: "2027-03-15", tipo: "WORK" }] })).status).toBe(400);
      const r = await api.post(`/escalas/${id}/gerar-de-novo`, {});
      // 21 dias depois de 10/03, inclusive o manual de 20/03.
      expect(r.body).toEqual({ manuais_mantidas: 0, apagadas_fora_da_escala: 21 });
      expect(await prisma.scheduleAssignment.count({ where: { scheduleId: id, profileId: m.p2, day: { gt: dia("2027-03-10") } } })).toBe(0);
    } finally {
      await prisma.employeeProfile.update({ where: { id: m.p2 }, data: { dismissedAt: null } });
    }
    // Revertido, gerar de novo preenche os dias outra vez.
    await api.post(`/escalas/${id}/gerar-de-novo`, {});
    expect(linhaDe((await ver(id)).celulas, m.p2)).not.toContain(".");
  });

  it("ficha apagada não deixa membro nem célula; as dos outros ficam [E2]", async () => {
    const funcao = (await prisma.employeeProfile.findUniqueOrThrow({ where: { id: m.p1 } })).jobRoleId;
    const temp = await ficha(ORG_ID, m.f1, funcao, "Temporária");
    const p = await padrao();
    const id = await escala({ filial: m.f1, setor: m.s1, padrao: p, pessoas: [{ id: m.p1 }, { id: temp }] });
    expect(await prisma.scheduleAssignment.count({ where: { scheduleId: id, profileId: temp } })).toBe(31);
    await prisma.employeeProfile.delete({ where: { id: temp } });
    expect(await prisma.scheduleMember.count({ where: { profileId: temp } })).toBe(0);
    expect(await prisma.scheduleAssignment.count({ where: { profileId: temp } })).toBe(0);
    expect(await prisma.scheduleAssignment.count({ where: { scheduleId: id, profileId: m.p1 } })).toBe(31);
  });
});

describe("trava [F2]", () => {
  it("gerar de novo ∥ editar célula, 30 vezes: a edição manual nunca se perde", async () => {
    const p = await padrao();
    const id = await escala({ filial: m.f1, setor: m.s1, padrao: p, pessoas: [{ id: m.p1 }, { id: m.p2 }] });
    for (let i = 0; i < 30; i++) {
      const d = `2027-03-${String((i % 28) + 1).padStart(2, "0")}`;
      const [g, c] = await Promise.all([
        api.post(`/escalas/${id}/gerar-de-novo`, {}),
        api.patch(`/escalas/${id}/celulas`, { celulas: [{ pessoa: m.p2, dia: d, tipo: "COMP_OFF" }] }),
      ]);
      expect([g.status, c.status], `rodada ${i}`).toEqual([200, 200]);
      const cel = await prisma.scheduleAssignment.findUniqueOrThrow({
        where: { scheduleId_profileId_day: { scheduleId: id, profileId: m.p2, day: dia(d) } },
      });
      expect([cel.type, cel.manual], `rodada ${i}`).toEqual(["COMP_OFF", true]);
    }
  });

  it("excluir ∥ editar célula, 30 vezes: nenhuma célula fica numa escala excluída", async () => {
    const p = await padrao();
    for (let i = 0; i < 30; i++) {
      const id = await escala({ filial: m.f1, setor: m.s1, padrao: p, pessoas: [{ id: m.p1 }] });
      const [x, c] = await Promise.all([
        api.del(`/escalas/${id}`),
        api.patch(`/escalas/${id}/celulas`, { celulas: [{ pessoa: m.p1, dia: "2027-03-02", tipo: "OFF" }] }),
      ]);
      expect(x.status, `rodada ${i}`).toBe(200);
      expect([200, 404], `rodada ${i}`).toContain(c.status);
      expect(await prisma.schedule.count({ where: { id } })).toBe(0);
      expect(await prisma.scheduleAssignment.count({ where: { scheduleId: id } })).toBe(0);
      expect(await prisma.scheduleMember.count({ where: { scheduleId: id } })).toBe(0);
    }
    expect(await prisma.auditEvent.count({ where: { action: "SCHEDULE_DELETED", organizationId: ORG_ID, createdAt: { gt: new Date(Date.now() - 600_000) } } })).toBeGreaterThanOrEqual(30);
  });
});

describe("quem lê a grade [F2]", () => {
  it("a matriz sozinha não abre: o papel sem poder na escala fica de fora; a gestão central vê o tipo do afastamento", async () => {
    const p = await padrao();
    const id = await escala({ filial: m.f1, setor: m.s1, padrao: p, pessoas: [{ id: m.p1 }] });
    expect((await api.get(`/escalas/${id}`, "sst")).status).toBe(403);
    expect((await api.get(`/escalas/${id}`, "colaborador")).status).toBe(403);
    // Enquanto o teste roda, o SST ganha escrita na matriz que a guarda consulta: ainda falta o poder na escala. [5x2-4B]
    const linha = (matriz as Record<string, Record<string, string>>).sst;
    expect(linha[MODULO]).toBe("none");
    try {
      linha[MODULO] = "write";
      expect((await api.get(`/escalas/${id}`, "sst")).status).toBe(403);
      const e = await ver(id, "rh");
      expect(e.celulas.filter((c) => c.tipo === "LEAVE").map((c) => c.afastamento)).toEqual(["Férias", "Férias", "Férias"]);
      expect((await api.patch(`/escalas/${id}/celulas`, { celulas: [{ pessoa: m.p1, dia: "2027-03-01", tipo: "OFF" }] }, "sst")).status).toBe(403);
      expect((await api.del(`/escalas/${id}`, "sst")).status).toBe(403);
    } finally {
      linha[MODULO] = "none";
    }
    // A matriz voltou: o SST não lê, e o RH continua lendo.
    expect((await api.get(`/escalas/${id}`, "sst")).status).toBe(403);
    expect((await api.get(`/escalas/${id}`, "rh")).status).toBe(200);
    expect(await prisma.schedule.count({ where: { id } })).toBe(1);
  });

  it("sem contrato, nem o RH abre", async () => {
    await contratar(false);
    try {
      expect((await api.get("/escalas")).status).toBe(403);
    } finally {
      await contratar(true);
    }
    expect((await api.get("/escalas")).status).toBe(200);
  });

  it("lista por mês e filial; mês inválido dá 400", async () => {
    const p = await padrao();
    const id = await escala({ filial: m.f1, padrao: p, pessoas: [{ id: m.p1 }] });
    expect((await api.get(`/escalas?mes=${MES}&filial=${m.f1}`)).body.escalas.map((x: { id: string; pessoas: number }) => [x.id, x.pessoas])).toEqual([[id, 1]]);
    expect((await api.get(`/escalas?mes=2027-04`)).body.escalas).toEqual([]);
    expect((await api.get(`/escalas?mes=2027-4`)).status).toBe(400);
    expect((await api.get(`/escalas/${NAO_EXISTE}`)).status).toBe(404);
  });
});
