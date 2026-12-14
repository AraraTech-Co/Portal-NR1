import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Express } from "express";
import request from "supertest";
import { createApp } from "../../src/app";
import prisma from "../../src/model/prisma";

/**
 * Incluir e tirar pessoa da escala, pelas rotas de verdade. Os testes seguem
 * a ordem em que o RH usaria. [5x2-4C]
 *
 * Exige a organização do `scripts/seed-teste-org.ts`. Tudo o que é criado
 * aqui é apagado no fim; os limites da empresa voltam ao que eram.
 */
const ORG_ID = "aaaaaaaa-0001-4000-8000-000000000001";
const MODULO = "ferramenta_escala";
const E = "/api/ferramentas/escala";
const MES = "2027-09";
const as = (t: string) => ({ Authorization: `Bearer ${t}` });
const d = (s: string) => new Date(`${s}T00:00:00Z`);
const LIMITES = { maxConsecutiveWorkDays: 6, maxConsecutiveSundaysWorked: 5, maxWeeklyMinutes: 2640, minRestBetweenShiftsMinutes: 660, minWeeklyRestMinutes: 1440 };

let app: Express;
let token: string;
let masterId: string;
let contratoAntes = false;
let regrasAntes: Awaited<ReturnType<typeof prisma.scheduleRuleSet.findUnique>> = null;
let outraOrg: string;
const usuarios: string[] = [];
const m = {} as Record<"filial" | "outraLoja" | "setor" | "outroSetor" | "funcao" | "funcaoDeFora" | "turno" | "ana" | "rui" | "bia" | "cid" | "deOutraLoja" | "deOutroSetor" | "desligada" | "admitidaDepois" | "escala" | "ciclo" | "escalaFora" | "pessoaFora", string>;

const api = {
  get: (url: string) => request(app).get(`${E}${url}`).set(as(token)),
  post: (url: string, body: unknown = {}) => request(app).post(`${E}${url}`).set(as(token)).send(body as object),
  patch: (url: string, body: unknown) => request(app).patch(`${E}${url}`).set(as(token)).send(body as object),
  del: (url: string) => request(app).delete(`${E}${url}`).set(as(token)),
};
const incluir = (escala: string, pessoa: string, entra_em = `${MES}-01`, extra: Record<string, unknown> = {}) => api.post(`/escalas/${escala}/pessoas`, { pessoa, entra_em, ...extra });
const tirar = (escala: string, pessoa: string) => api.del(`/escalas/${escala}/pessoas/${pessoa}`);
const abrir = async (escala: string) => {
  const r = await api.get(`/escalas/${escala}`);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.escala;
};
const celulas = (scheduleId: string, profileId?: string | { not: string }) => prisma.scheduleAssignment.findMany({ where: { scheduleId, profileId }, orderBy: [{ profileId: "asc" }, { day: "asc" }] });
const dias = (cs: { day: Date }[]) => cs.map((c) => c.day.toISOString().slice(0, 10));
const snapshot = async (id: string) => (await prisma.schedule.findUniqueOrThrow({ where: { id } })).patternSnapshot as { ancora: string | null; pessoas: Record<string, { cargaSemanal: number | null }> };
/** O que a recusa não pode mudar. */
const estado = async (id: string) => ({
  escala: await prisma.schedule.findUniqueOrThrow({ where: { id } }),
  membros: await prisma.scheduleMember.findMany({ where: { scheduleId: id }, orderBy: { order: "asc" } }),
  celulas: await celulas(id),
  auditoria: await prisma.auditEvent.count({ where: { entityId: id } }),
});
const publicar = async (escala: string) => {
  const c = (await api.get(`/escalas/${escala}/conferencia`)).body.conferencia;
  expect(c.impede, JSON.stringify(c.impede)).toEqual([]);
  const r = await api.post(`/escalas/${escala}/publicar`, { mural: false, assinatura: c.assinatura, ...(c.libera.length ? { justificativa: "Loja ainda sem faixas." } : {}) });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.versao as number;
};

beforeAll(async () => {
  app = createApp();
  const res = await request(app).post("/api/auth").send({ login: "teste.rh", password: "teste1234" });
  expect(res.status).toBe(200);
  token = res.body.token;
  masterId = (await prisma.user.findFirstOrThrow({ where: { login: "teste.master" } })).id;
  contratoAntes = (await prisma.organizationModule.count({ where: { organizationId: ORG_ID, moduleId: MODULO } })) > 0;
  regrasAntes = await prisma.scheduleRuleSet.findUnique({ where: { organizationId: ORG_ID } });
  await prisma.organizationModule.upsert({
    where: { organizationId_moduleId: { organizationId: ORG_ID, moduleId: MODULO } },
    create: { organizationId: ORG_ID, moduleId: MODULO, enabledById: masterId },
    update: {},
  });
  await prisma.scheduleRuleSet.upsert({ where: { organizationId: ORG_ID }, create: { organizationId: ORG_ID, updatedById: masterId, ...LIMITES }, update: LIMITES });

  const loja = async (name: string) => (await prisma.establishment.create({ data: { organizationId: ORG_ID, name: `${name} ${Date.now()}` } })).id;
  m.filial = await loja("Inclusão");
  m.outraLoja = await loja("Inclusão outra");
  const setor = async (establishmentId: string, name: string) => (await prisma.sector.create({ data: { organizationId: ORG_ID, establishmentId, name } })).id;
  m.setor = await setor(m.filial, "Caixa");
  m.outroSetor = await setor(m.filial, "Loja");
  const funcao = async (sectorId: string, name: string) => (await prisma.jobRole.create({ data: { organizationId: ORG_ID, sectorId, name } })).id;
  m.funcao = await funcao(m.setor, "Operador de caixa");
  m.funcaoDeFora = await funcao(m.outroSetor, "Repositor");
  await prisma.dayOffRule.create({ data: { organizationId: ORG_ID, jobRoleId: m.funcao, fixedDayOff: null, sundayMode: "FIXED_OFF", complementDays: [], createdById: masterId } });
  m.turno = (
    await prisma.shiftDefinition.create({
      data: { organizationId: ORG_ID, establishmentId: m.filial, name: "T1", start: "08:00", end: "17:24", breakMinutes: 60, breakStarts: ["12:00", "13:00"], createdById: masterId },
    })
  ).id;
  const pessoa = async (name: string, jobRoleId: string | null, extra: Record<string, unknown> = {}, organizationId = ORG_ID) => {
    const u = await prisma.user.create({ data: { login: `inc.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`, name, passwordHash: "x" } });
    usuarios.push(u.id);
    const p = await prisma.employeeProfile.create({ data: { organizationId, userId: u.id, establishmentId: m.filial, jobRoleId, ...extra } as never });
    if (organizationId === ORG_ID) await prisma.scheduleProfile.create({ data: { organizationId, profileId: p.id, weeklyMinutes: 2520, shiftId: m.turno, createdById: masterId } });
    return p.id;
  };
  m.ana = await pessoa("Ana Inclusão", m.funcao);
  m.rui = await pessoa("Rui Inclusão", m.funcao);
  m.bia = await pessoa("Bia Nova", m.funcao, { admittedAt: d("2020-01-10") });
  m.cid = await pessoa("Cid Novo", m.funcao);
  m.deOutraLoja = await pessoa("Davi de Fora", await funcao(await setor(m.outraLoja, "Caixa"), "Operador de caixa"), { establishmentId: m.outraLoja });
  m.deOutroSetor = await pessoa("Eva de Outro Setor", m.funcaoDeFora);
  m.desligada = await pessoa("Fábio Desligado", m.funcao, { dismissedAt: d("2027-01-05") });
  m.admitidaDepois = await pessoa("Gil Admitido", m.funcao, { admittedAt: d(`${MES}-20`) });
  const biaUser = (await prisma.employeeProfile.findUniqueOrThrow({ where: { id: m.bia } })).userId;
  await prisma.leaveRequest.create({
    data: { organizationId: ORG_ID, userId: biaUser, establishmentId: m.filial, kind: "VACATION", startDate: d(`${MES}-14`), endDate: d(`${MES}-15`), days: 2, status: "APPROVED" },
  });

  const r = await api.post("/escalas", { filial: m.filial, setor: m.setor, mes: MES, geracao: "5X2", pessoas: [m.ana, m.rui].map((id) => ({ id, defasagem: null })), trabalha_feriado: true });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  m.escala = r.body.escala.id;

  outraOrg = (await prisma.organization.create({ data: { name: `Outra inclusão ${Date.now()}` } })).id;
  const fora = await prisma.establishment.create({ data: { organizationId: outraOrg, name: "Fora" } });
  m.pessoaFora = await pessoa("Hugo de Outra Empresa", null, { establishmentId: fora.id }, outraOrg);
  m.escalaFora = (
    await prisma.schedule.create({
      data: { organizationId: outraOrg, establishmentId: fora.id, month: MES, patternSnapshot: {}, worksHolidays: false, slot: `${fora.id}:*:${MES}`, createdById: masterId, members: { create: { profileId: m.pessoaFora, order: 0, cycleOffset: 0 } } },
    })
  ).id;
});

afterAll(async () => {
  const daLoja = { establishmentId: { in: [m.filial, m.outraLoja] } };
  const escalas = (await prisma.schedule.findMany({ where: daLoja, select: { id: true } })).map((x) => x.id);
  await prisma.auditEvent.deleteMany({ where: { entityId: { in: escalas } } });
  await prisma.scheduleVersion.deleteMany({ where: { scheduleId: { in: escalas } } });
  await prisma.schedule.deleteMany({ where: daLoja });
  await prisma.shiftPattern.deleteMany({ where: { organizationId: ORG_ID, name: { startsWith: "Inclusão " } } });
  await prisma.leaveRequest.deleteMany({ where: { userId: { in: usuarios } } });
  if (regrasAntes) {
    const { id: _id, organizationId: _o, createdAt: _c, updatedAt: _u, ...volta } = regrasAntes;
    await prisma.scheduleRuleSet.update({ where: { organizationId: ORG_ID }, data: volta });
  } else await prisma.scheduleRuleSet.deleteMany({ where: { organizationId: ORG_ID } });
  if (!contratoAntes) await prisma.organizationModule.deleteMany({ where: { organizationId: ORG_ID, moduleId: MODULO } });
  await prisma.organization.delete({ where: { id: outraOrg } });
  await prisma.employeeProfile.deleteMany({ where: { userId: { in: usuarios } } });
  await prisma.establishment.deleteMany({ where: { id: { in: [m.filial, m.outraLoja] } } });
  await prisma.user.deleteMany({ where: { id: { in: usuarios } } });
});

describe("incluir pessoa na escala [5x2-4C]", () => {
  it("a lista de candidatas traz a admissão", async () => {
    const r = await api.get(`/pessoas?filial=${m.filial}&setor=${m.setor}`);
    const de = new Map(r.body.pessoas.map((p: { id: string; admitido_em: string | null }) => [p.id, p.admitido_em]));
    expect([de.get(m.bia), de.get(m.cid), de.get(m.admitidaDepois)]).toEqual(["2020-01-10", null, `${MES}-20`]);
  });

  it("recusa o que não pode entrar, e nada muda", async () => {
    const antes = await estado(m.escala);
    const casos: [string, string, number, string][] = [
      [m.ana, `${MES}-10`, 409, "já está nesta escala"],
      [m.deOutraLoja, `${MES}-10`, 400, "não é da filial ou do setor"],
      [m.deOutroSetor, `${MES}-10`, 400, "não é da filial ou do setor"],
      [m.desligada, `${MES}-10`, 400, "não é da filial ou do setor"],
      [m.pessoaFora, `${MES}-10`, 400, "não é da filial ou do setor"],
      [m.admitidaDepois, `${MES}-19`, 400, "antes da admissão"],
      [m.bia, "2027-10-01", 400, "não é do mês"],
      [m.bia, "", 400, "Informe o dia"],
    ];
    for (const [pessoa, dia, status, texto] of casos) {
      const r = await incluir(m.escala, pessoa, dia);
      expect([r.status, r.body.message], `${texto} ${Object.entries(m).find(([, v]) => v === pessoa)?.[0]}`).toEqual([status, expect.stringContaining(texto)]);
    }
    expect((await incluir(m.escala, m.bia, `${MES}-10`, { defasagem: 1 })).status).toBe(400);
    expect((await incluir(m.escalaFora, m.pessoaFora)).status).toBe(404);
    expect((await tirar(m.escalaFora, m.pessoaFora)).status).toBe(404);
    expect((await tirar(m.escala, m.bia)).status).toBe(404);
    expect(await estado(m.escala)).toEqual(antes);
  });

  it("entra a partir do dia, e nem os dias nem o cadastro dos outros mudam", async () => {
    // Um dia da Ana mudado à mão e a carga do Rui mudada depois da geração: os dois ficam como estão na escala.
    expect((await api.patch(`/escalas/${m.escala}/celulas`, { celulas: [{ pessoa: m.ana, dia: `${MES}-22`, tipo: "OFF", inicio: null, fim: null, observacao: "troca" }] })).status).toBe(200);
    await prisma.scheduleProfile.updateMany({ where: { profileId: m.rui }, data: { weeklyMinutes: 2700 } });
    const antes = { celulas: await celulas(m.escala), snapshot: await snapshot(m.escala) };

    const r = await incluir(m.escala, m.bia, `${MES}-10`);
    expect([r.status, r.body]).toEqual([201, { pessoa: { id: m.bia, entra_em: `${MES}-10`, defasagem: 0, dias: 21 } }]);

    expect(await celulas(m.escala, { not: m.bia })).toEqual(antes.celulas);
    const depois = await snapshot(m.escala);
    const { [m.bia]: daBia, ...dosOutros } = depois.pessoas;
    expect({ ...depois, pessoas: dosOutros }).toEqual(antes.snapshot);
    expect(daBia.cargaSemanal).toBe(2520);

    const dela = await celulas(m.escala, m.bia);
    expect([dias(dela)[0], dela.length]).toEqual([`${MES}-10`, 21]);
    expect(dias(dela.filter((c) => c.type === "LEAVE"))).toEqual([`${MES}-14`, `${MES}-15`]);
    expect(dela.filter((c) => c.type === "WORK").every((c) => c.startTime === "08:00" && c.breakStart !== null && !c.manual)).toBe(true);

    const e = await abrir(m.escala);
    expect(e.pessoas.map((p: { id: string; admitido_em: string | null; pode_tirar: boolean }) => [p.id, p.admitido_em, p.pode_tirar])).toEqual([
      [m.ana, null, true],
      [m.rui, null, true],
      [m.bia, `${MES}-10`, true],
    ]);
    expect(e.alertas.filter((x: { tipo: string; pessoa: string }) => x.tipo === "SEM_FICHA" || x.tipo === "SEM_TURNO")).toEqual([]);
    const audit = await prisma.auditEvent.findFirstOrThrow({ where: { entityId: m.escala, action: "SCHEDULE_MEMBER_ADDED" } });
    expect(audit.after).toEqual({ pessoa: m.bia, entra_em: `${MES}-10`, defasagem: 0 });
  });

  it("a edição e Gerar de novo respeitam o dia de entrada", async () => {
    const editar = (dia: string) => api.patch(`/escalas/${m.escala}/celulas`, { celulas: [{ pessoa: m.bia, dia, tipo: "OFF", inicio: null, fim: null, observacao: null }] });
    const r = await editar(`${MES}-09`);
    expect([r.status, r.body.message]).toEqual([400, expect.stringContaining("entrada na escala")]);
    const antes = (await celulas(m.escala, m.bia)).map((c) => [c.day, c.type]);
    expect((await api.post(`/escalas/${m.escala}/gerar-de-novo`)).status).toBe(200);
    expect((await celulas(m.escala, m.bia)).map((c) => [c.day, c.type])).toEqual(antes);
    expect((await editar(`${MES}-10`)).status).toBe(200);
  });

  it("tirar apaga só os dias dela e a linha do cadastro", async () => {
    const antes = await celulas(m.escala, { not: m.bia });
    expect((await tirar(m.escala, m.bia)).status).toBe(200);
    expect(await celulas(m.escala)).toEqual(antes);
    expect(Object.keys((await snapshot(m.escala)).pessoas).sort()).toEqual([m.ana, m.rui].sort());
    const audit = await prisma.auditEvent.findFirstOrThrow({ where: { entityId: m.escala, action: "SCHEDULE_MEMBER_REMOVED" } });
    expect(audit.before).toEqual({ pessoa: m.bia, entra_em: `${MES}-10`, defasagem: 0 });
  });

  it("publicada não aceita; de volta ao rascunho, a versão 2 tem a pessoa e a versão 1 não muda", async () => {
    expect(await publicar(m.escala)).toBe(1);
    for (const r of [await incluir(m.escala, m.bia), await tirar(m.escala, m.ana)]) expect([r.status, r.body.message]).toEqual([409, expect.stringContaining("rascunho")]);
    expect((await abrir(m.escala)).pessoas[0]).not.toHaveProperty("pode_tirar");
    const v1 = (await api.get(`/escalas/${m.escala}/versoes/1`)).body;

    expect((await api.post(`/escalas/${m.escala}/rascunho`)).status).toBe(200);
    expect((await incluir(m.escala, m.bia, `${MES}-10`)).status).toBe(201);
    expect((await abrir(m.escala)).pessoas.map((p: { pode_tirar: boolean }) => p.pode_tirar)).toEqual([false, false, true]);
    const naVersao = await tirar(m.escala, m.ana);
    expect([naVersao.status, naVersao.body.message]).toEqual([409, expect.stringContaining("versão publicada")]);

    expect(await publicar(m.escala)).toBe(2);
    expect((await api.get(`/escalas/${m.escala}/versoes/1`)).body).toEqual(v1);
    const guardada = async (number: number) => {
      const v = await prisma.scheduleVersion.findFirstOrThrow({ where: { scheduleId: m.escala, number } });
      return v.content as { pessoas: { id: string }[]; celulas: { pessoa: string; dia: string }[] };
    };
    expect((await guardada(1)).pessoas.map((p) => p.id)).toEqual([m.ana, m.rui]);
    const v2 = await guardada(2);
    expect(v2.pessoas.map((p) => p.id)).toEqual([m.ana, m.rui, m.bia]);
    expect(v2.celulas.filter((c) => c.pessoa === m.bia).map((c) => c.dia).sort()[0]).toBe(`${MES}-10`);
    expect((await api.post(`/escalas/${m.escala}/rascunho`)).status).toBe(200);
    expect((await tirar(m.escala, m.bia)).status).toBe(409);
  });

  it("duas inclusões ao mesmo tempo: entra uma vez só", async () => {
    const r = await Promise.all([incluir(m.escala, m.cid), incluir(m.escala, m.cid)]);
    expect(r.map((x) => x.status).sort()).toEqual([201, 409]);
    expect(await prisma.scheduleMember.count({ where: { scheduleId: m.escala, profileId: m.cid } })).toBe(1);
    const ordens = (await prisma.scheduleMember.findMany({ where: { scheduleId: m.escala }, orderBy: { order: "asc" } })).map((x) => x.order);
    expect(ordens).toEqual([0, 1, 2, 3]);
  });

  it("duplicar leva a pessoa, sem o dia de entrada", async () => {
    expect((await tirar(m.escala, m.cid)).status).toBe(200);
    await publicar(m.escala);
    const r = await api.post(`/escalas/${m.escala}/duplicar`, { mes: "2027-11", pessoas: [m.ana, m.bia].map((id) => ({ id, defasagem: null })) });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const bia = await prisma.scheduleMember.findFirstOrThrow({ where: { scheduleId: r.body.escala.id, profileId: m.bia } });
    expect(bia.startsOn).toBeNull();
    expect(dias(await celulas(r.body.escala.id, m.bia))[0]).toBe("2027-11-01");
  });

  it("12x36: entra na posição com menos gente ou na pedida; em outra escala do mês, vira alerta; a última pessoa não sai", async () => {
    const p = await api.post("/padroes", { nome: `Inclusão ${Date.now()}`, tipo: "CYCLE", ciclo: "TF", minutos_por_dia: 720 });
    expect(p.status, JSON.stringify(p.body)).toBe(201);
    const r = await api.post("/escalas", { filial: m.filial, mes: MES, padrao: p.body.padrao.id, pessoas: [{ id: m.cid, defasagem: 0 }], trabalha_feriado: true });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    m.ciclo = r.body.escala.id;
    const ultima = await tirar(m.ciclo, m.cid);
    expect([ultima.status, ultima.body.message]).toEqual([409, expect.stringContaining("pelo menos uma pessoa")]);
    expect((await abrir(m.ciclo)).pessoas[0].pode_tirar).toBe(false);

    expect((await incluir(m.ciclo, m.deOutroSetor)).body.pessoa.defasagem).toBe(1);
    expect((await incluir(m.ciclo, m.ana, `${MES}-01`, { defasagem: 2 })).status).toBe(400);
    expect((await incluir(m.ciclo, m.ana, `${MES}-01`, { defasagem: 1 })).body.pessoa.defasagem).toBe(1);
    const tipos = async (id: string) => (await celulas(m.ciclo, id)).map((c) => c.type);
    expect(await tipos(m.ana)).toEqual(await tipos(m.deOutroSetor));
    expect(await tipos(m.ana)).not.toEqual(await tipos(m.cid));
    expect((await abrir(m.ciclo)).alertas.filter((x: { tipo: string }) => x.tipo === "OUTRA_ESCALA").map((x: { pessoa: string }) => x.pessoa)).toEqual([m.ana]);
  });

  it("com 200 pessoas, não entra mais ninguém", async () => {
    const faltam = 200 - (await prisma.scheduleMember.count({ where: { scheduleId: m.ciclo } }));
    const gente = Array.from({ length: faltam }, (_, i) => ({ id: crypto.randomUUID(), login: `inc.cheia.${Date.now()}.${i}`, name: `Cheia ${i}`, passwordHash: "x" }));
    await prisma.user.createMany({ data: gente });
    usuarios.push(...gente.map((g) => g.id));
    await prisma.employeeProfile.createMany({ data: gente.map((g) => ({ id: g.id, organizationId: ORG_ID, userId: g.id, establishmentId: m.filial })) });
    await prisma.scheduleMember.createMany({ data: gente.slice(1).map((g, i) => ({ scheduleId: m.ciclo, profileId: g.id, order: 100 + i, cycleOffset: 0 })) });
    expect((await incluir(m.ciclo, gente[0].id)).status).toBe(201);
    const r = await incluir(m.ciclo, m.rui);
    expect([r.status, r.body.message]).toEqual([400, expect.stringContaining("200 pessoas")]);
  });
});
