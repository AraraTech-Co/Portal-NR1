import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Express } from "express";
import request from "supertest";
import { createApp } from "../../src/app";
import prisma from "../../src/model/prisma";

/**
 * Cobertura da loja (fatia 5x2-3A), pelas rotas de verdade: faixas, mínimos,
 * almoço em turmas, a conta do mês somando as escalas da loja, a data de
 * admissão e a empresa de cada um. [5x2-3]
 *
 * Exige a organização do `scripts/seed-teste-org.ts`. Tudo o que é criado
 * aqui é apagado no fim; os parâmetros da jornada voltam ao que eram.
 */
const ORG_ID = "aaaaaaaa-0001-4000-8000-000000000001";
const SENHA = "teste1234";
const MODULO = "ferramenta_escala";
const E = "/api/ferramentas/escala";
const as = (t: string) => ({ Authorization: `Bearer ${t}` });
const TODOS = [0, 1, 2, 3, 4, 5, 6];

let app: Express;
const token: Record<string, string> = {};
let masterId: string;
let contratoAntes = false;
let regrasAntes: Awaited<ReturnType<typeof prisma.scheduleRuleSet.findUnique>> = null;
let outraOrg: string;
const criados = { usuarios: [] as string[], filiais: [] as string[], escalas: [] as string[], avisos: [] as string[] };
const m = {} as Record<
  "f1" | "f2" | "fora" | "setorCaixa" | "setorLoja" | "caixa" | "repositor" | "daF2" | "funcaoFora" | "faixaFora" | "ana" | "beto" | "caio" | "novo" | "rita" | "turno" | "escalaFora",
  string
>;

const api = {
  get: (url: string, quem = "rh") => request(app).get(`${E}${url}`).set(as(token[quem])),
  post: (url: string, body: unknown, quem = "rh") => request(app).post(`${E}${url}`).set(as(token[quem])).send(body as object),
  patch: (url: string, body: unknown, quem = "rh") => request(app).patch(`${E}${url}`).set(as(token[quem])).send(body as object),
  put: (url: string, body: unknown, quem = "rh") => request(app).put(`${E}${url}`).set(as(token[quem])).send(body as object),
};

async function filial(org: string, nome: string) {
  const f = await prisma.establishment.create({ data: { organizationId: org, name: `${nome} ${Date.now()}` } });
  criados.filiais.push(f.id);
  return f.id;
}
const setor = async (org: string, filialId: string, nome: string) => (await prisma.sector.create({ data: { organizationId: org, establishmentId: filialId, name: nome } })).id;
const funcao = async (org: string, sectorId: string, nome: string) => (await prisma.jobRole.create({ data: { organizationId: org, sectorId, name: nome } })).id;
async function pessoa(filialId: string, jobRoleId: string, nome: string, admittedAt: string | null = null) {
  const u = await prisma.user.create({ data: { login: `cob.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`, name: nome, passwordHash: "x" } });
  criados.usuarios.push(u.id);
  const p = await prisma.employeeProfile.create({
    data: { organizationId: ORG_ID, userId: u.id, establishmentId: filialId, jobRoleId, admittedAt: admittedAt ? new Date(`${admittedAt}T00:00:00Z`) : null },
  });
  return p.id;
}
const faixa = (extra: Record<string, unknown> = {}) => ({ filial: m.f1, nome: "Almoço", inicio: "12:00", fim: "15:00", dias_da_semana: TODOS, ...extra });

type Celula = { pessoa: string; dia: string; tipo: string; inicio: string | null; fim: string | null; intervalo: number | null; almoco: string | null; manual: boolean };
const ver = async (id: string) => {
  const r = await api.get(`/escalas/${id}`);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.escala as { celulas: Celula[]; pessoas: { id: string; admitido_em: string | null }[] };
};
const conta = async (id: string) => {
  const r = await api.get(`/escalas/${id}/cobertura`);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.cobertura;
};
const doDia = async (id: string, dia: string) => {
  const r = await api.get(`/escalas/${id}/cobertura?dia=${dia}`);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.trechos as { faixa: string; funcao: string; setor: string; inicio: string; fim: string; minimo: number; disponiveis: number; faltam: number; no_almoco: number }[];
};

beforeAll(async () => {
  app = createApp();
  for (const [papel, login] of Object.entries({ rh: "teste.rh", owner: "teste.owner", sst: "teste.sst", colaborador: "teste.colaborador" })) {
    const r = await request(app).post("/api/auth").send({ login, password: SENHA });
    expect(r.status, login).toBe(200);
    token[papel] = r.body.token;
  }
  masterId = (await prisma.user.findFirstOrThrow({ where: { login: "teste.master" } })).id;
  contratoAntes = (await prisma.organizationModule.count({ where: { organizationId: ORG_ID, moduleId: MODULO } })) > 0;
  regrasAntes = await prisma.scheduleRuleSet.findUnique({ where: { organizationId: ORG_ID } });
  await prisma.organizationModule.upsert({
    where: { organizationId_moduleId: { organizationId: ORG_ID, moduleId: MODULO } },
    create: { organizationId: ORG_ID, moduleId: MODULO, enabledById: masterId },
    update: {},
  });
  outraOrg = (await prisma.organization.create({ data: { name: `Outra cobertura ${Date.now()}` } })).id;

  m.f1 = await filial(ORG_ID, "Cobertura Loja 1");
  m.f2 = await filial(ORG_ID, "Cobertura Loja 2");
  m.setorCaixa = await setor(ORG_ID, m.f1, "Frente de caixa");
  m.setorLoja = await setor(ORG_ID, m.f1, "Loja");
  m.caixa = await funcao(ORG_ID, m.setorCaixa, "Operador de caixa");
  m.repositor = await funcao(ORG_ID, m.setorLoja, "Repositor");
  m.daF2 = await funcao(ORG_ID, await setor(ORG_ID, m.f2, "Loja"), "Repositor");
  m.ana = await pessoa(m.f1, m.caixa, "Ana Cobertura");
  m.beto = await pessoa(m.f1, m.caixa, "Beto Cobertura");
  m.caio = await pessoa(m.f1, m.caixa, "Caio Cobertura");
  m.novo = await pessoa(m.f1, m.caixa, "Novo Cobertura", "2026-12-15");
  m.rita = await pessoa(m.f1, m.repositor, "Rita Cobertura");

  m.fora = await filial(outraOrg, "Cobertura Fora");
  m.funcaoFora = await funcao(outraOrg, await setor(outraOrg, m.fora, "Fora"), "Fora");
  m.faixaFora = (
    await prisma.coverageBand.create({ data: { organizationId: outraOrg, establishmentId: m.fora, name: "Fora", start: "08:00", end: "10:00", weekDays: TODOS, createdById: masterId } })
  ).id;
  m.escalaFora = (
    await prisma.schedule.create({
      data: { organizationId: outraOrg, establishmentId: m.fora, month: "2026-12", patternSnapshot: {}, worksHolidays: false, slot: `${m.fora}:*:2026-12`, createdById: masterId },
    })
  ).id;
  for (const id of [m.caixa, m.repositor]) {
    await prisma.dayOffRule.create({ data: { organizationId: ORG_ID, jobRoleId: id, fixedDayOff: 6, sundayMode: "FIXED_OFF", complementDays: [], createdById: masterId } });
  }
});

afterAll(async () => {
  const turnos = (await prisma.shiftDefinition.findMany({ where: { establishmentId: { in: criados.filiais } }, select: { id: true } })).map((x) => x.id);
  const faixas = (await prisma.coverageBand.findMany({ where: { establishmentId: { in: criados.filiais } }, select: { id: true } })).map((x) => x.id);
  const fichas = (await prisma.scheduleProfile.findMany({ where: { profile: { userId: { in: criados.usuarios } } }, select: { id: true } })).map((x) => x.id);
  await prisma.notification.deleteMany({ where: { entityType: "Announcement", entityId: { in: criados.avisos } } });
  await prisma.auditEvent.deleteMany({ where: { entityId: { in: [...turnos, ...faixas, ...fichas, ...criados.filiais, ...criados.escalas, ...criados.avisos] } } });
  await prisma.schedule.deleteMany({ where: { establishmentId: { in: criados.filiais } } });
  await prisma.announcement.deleteMany({ where: { id: { in: criados.avisos } } });
  await prisma.leaveRequest.deleteMany({ where: { userId: { in: criados.usuarios } } });
  if (!contratoAntes) await prisma.organizationModule.deleteMany({ where: { organizationId: ORG_ID, moduleId: MODULO } });
  if (!regrasAntes) await prisma.scheduleRuleSet.deleteMany({ where: { organizationId: ORG_ID } });
  await prisma.employeeProfile.deleteMany({ where: { userId: { in: criados.usuarios } } });
  await prisma.establishment.deleteMany({ where: { id: { in: criados.filiais } } });
  await prisma.user.deleteMany({ where: { id: { in: criados.usuarios } } });
  await prisma.organization.deleteMany({ where: { id: outraOrg } });
});

let almoco: string;
let escala: string;

describe("turno e ficha com turmas de almoço [5x2-3]", () => {
  it("grava os horários do turno, mantém ao editar outro campo e recusa o que não cabe", async () => {
    const r = await api.post("/turnos", { filial: m.f1, nome: "T1", entrada: "08:00", saida: "17:24", almoco_minutos: 60, almoco_inicios: ["13:00", "12:00"] });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.turno.almoco_inicios).toEqual(["12:00", "13:00"]);
    m.turno = r.body.turno.id;
    expect((await api.patch(`/turnos/${m.turno}`, { nome: "T1 abertura" })).body.turno.almoco_inicios).toEqual(["12:00", "13:00"]);
    const ruim = await api.patch(`/turnos/${m.turno}`, { almoco_inicios: ["17:00"] });
    expect(ruim.status).toBe(400);
    expect((await prisma.shiftDefinition.findUniqueOrThrow({ where: { id: m.turno } })).breakStarts).toEqual(["12:00", "13:00"]);
  });

  it("a turma da ficha é um dos horários do turno; a que saiu do turno fica, mas não se escolhe de novo", async () => {
    const ficha = (turma: string | null) => ({ carga_semanal_minutos: null, turno: m.turno, folga_fixa: null, grupo_domingo: null, restricoes: null, turma_almoco: turma });
    expect((await api.put(`/fichas/${m.ana}`, ficha("15:00"))).status).toBe(400);
    const ok = await api.put(`/fichas/${m.ana}`, ficha("12:00"));
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.ficha.turma_almoco).toBe("12:00");
    expect((await api.get(`/fichas?filial=${m.f1}`)).body.pessoas.find((p: { id: string }) => p.id === m.ana).ficha.turma_almoco).toBe("12:00");

    await api.patch(`/turnos/${m.turno}`, { almoco_inicios: ["13:00"] });
    expect((await api.put(`/fichas/${m.ana}`, ficha("12:00"))).status).toBe(200);
    expect((await api.put(`/fichas/${m.beto}`, ficha("12:00"))).status).toBe(400);
    await api.patch(`/turnos/${m.turno}`, { almoco_inicios: ["12:00", "13:00"] });
    for (const id of [m.beto, m.caio, m.novo, m.rita]) expect((await api.put(`/fichas/${id}`, ficha(null))).status).toBe(200);
  });
});

describe("faixas e mínimos [5x2-3]", () => {
  it("cria a faixa, recusa nome repetido e fim antes do início, e audita", async () => {
    const r = await api.post("/cobertura/faixas", faixa());
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    almoco = r.body.faixa.id;
    expect(r.body.faixa).toMatchObject({ filial: m.f1, nome: "Almoço", inicio: "12:00", fim: "15:00", ativa: true });
    expect((await api.post("/cobertura/faixas", faixa({ nome: "ALMOÇO" }))).status).toBe(409);
    expect((await api.post("/cobertura/faixas", faixa({ nome: "Ruim", fim: "11:00" }))).status).toBe(400);
    expect(await prisma.coverageBand.count({ where: { establishmentId: m.f1 } })).toBe(1);
    expect(await prisma.auditEvent.count({ where: { entityId: almoco, action: "COVERAGE_BAND_CREATED" } })).toBe(1);
  });

  it("desativar libera o nome, e reativar com o nome em uso dá 409", async () => {
    expect((await api.patch(`/cobertura/faixas/${almoco}`, { ativa: false })).body.faixa.ativa).toBe(false);
    const outra = await api.post("/cobertura/faixas", faixa());
    expect(outra.status).toBe(201);
    expect((await api.patch(`/cobertura/faixas/${almoco}`, { ativa: true })).status).toBe(409);
    await prisma.coverageBand.delete({ where: { id: outra.body.faixa.id } });
    expect((await api.patch(`/cobertura/faixas/${almoco}`, { ativa: true })).status).toBe(200);
  });

  it("AC-01: grava só o que veio, não mexe na outra loja, e vazio apaga", async () => {
    const naF2 = (await api.post("/cobertura/faixas", faixa({ filial: m.f2 }))).body.faixa.id;
    expect((await api.patch("/cobertura/minimos", { filial: m.f2, minimos: [{ faixa: naF2, funcao: m.daF2, minimo: 7 }] })).status).toBe(200);
    const r = await api.patch("/cobertura/minimos", { filial: m.f1, minimos: [{ faixa: almoco, funcao: m.caixa, minimo: 3 }, { faixa: almoco, funcao: m.repositor, minimo: 2 }] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    await api.patch("/cobertura/minimos", { filial: m.f1, minimos: [{ faixa: almoco, funcao: m.repositor, minimo: null }] });
    const f1 = (await api.get(`/cobertura?filial=${m.f1}`)).body;
    expect(f1.minimos).toEqual([{ faixa: almoco, funcao: m.caixa, minimo: 3 }]);
    expect(f1.funcoes.map((f: { nome: string }) => f.nome)).toEqual(["Operador de caixa", "Repositor"]);
    expect((await api.get(`/cobertura?filial=${m.f2}`)).body.minimos).toEqual([{ faixa: naF2, funcao: m.daF2, minimo: 7 }]);
    const eventos = await prisma.auditEvent.findMany({ where: { entityId: m.f1, action: "COVERAGE_MINIMUMS_UPDATED" }, orderBy: { createdAt: "asc" } });
    expect(eventos).toHaveLength(2);
    expect(eventos[1].before).toEqual([{ faixa: almoco, funcao: m.repositor, minimo: 2 }]);
  });

  it("função de outra filial dá 400; faixa e função de outra empresa dão 404; e nada é gravado", async () => {
    const tenta = (f: string, fn: string) => api.patch("/cobertura/minimos", { filial: m.f1, minimos: [{ faixa: almoco, funcao: m.caixa, minimo: 9 }, { faixa: f, funcao: fn, minimo: 1 }] });
    expect((await tenta(almoco, m.daF2)).status).toBe(400);
    expect((await tenta(almoco, m.funcaoFora)).status).toBe(404);
    expect((await tenta(m.faixaFora, m.repositor)).status).toBe(404);
    expect((await api.get(`/cobertura?filial=${m.fora}`)).status).toBe(404);
    expect((await api.post("/cobertura/faixas", faixa({ filial: m.fora }))).status).toBe(404);
    expect((await api.patch(`/cobertura/faixas/${m.faixaFora}`, { nome: "Minha" })).status).toBe(404);
    expect((await prisma.coverageBand.findUniqueOrThrow({ where: { id: m.faixaFora } })).name).toBe("Fora");
    expect(await prisma.coverageMinimum.findMany({ where: { bandId: almoco }, select: { minimum: true } })).toEqual([{ minimum: 3 }]);
  });

  it("quem não grava a escala não grava a cobertura; quem não lê, não lê", async () => {
    expect((await api.get(`/cobertura?filial=${m.f1}`, "colaborador")).status).toBe(403);
    expect((await api.get(`/cobertura?filial=${m.f1}`, "sst")).status).toBe(403);
    expect((await api.patch("/cobertura/minimos", { filial: m.f1, minimos: [{ faixa: almoco, funcao: m.caixa, minimo: 1 }] }, "sst")).status).toBe(403);
    expect((await api.post("/cobertura/faixas", faixa({ nome: "X" }), "colaborador")).status).toBe(403);
    expect((await api.get(`/cobertura?filial=${m.f1}`, "owner")).status).toBe(200);
  });
});

describe("a cobertura do mês [5x2-3]", () => {
  const pessoas = (...ids: string[]) => ids.map((id) => ({ id, defasagem: null }));
  const criar = (extra: Record<string, unknown>) => api.post("/escalas", { filial: m.f1, mes: "2026-12", geracao: "5X2", trabalha_feriado: false, ...extra });

  it("a escala nasce com o almoço em turmas e sem os dias antes da admissão", async () => {
    const r = await criar({ setor: m.setorCaixa, pessoas: pessoas(m.ana, m.beto, m.caio, m.novo) });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    escala = r.body.escala.id;
    criados.escalas.push(escala);
    const e = await ver(escala);
    const trabalho = e.celulas.filter((c) => c.tipo === "WORK");
    expect(trabalho.filter((c) => c.pessoa === m.ana).every((c) => c.almoco === "12:00")).toBe(true);
    // Beto e Caio, terça 08/12: um em cada horário livre, sem juntar os dois com a Ana.
    expect(trabalho.filter((c) => c.dia === "2026-12-08").map((c) => c.almoco).sort()).toEqual(["12:00", "12:00", "13:00"]);
    expect(e.celulas.filter((c) => c.pessoa === m.novo).map((c) => c.dia).sort()[0]).toBe("2026-12-15");
    expect(e.pessoas.find((p) => p.id === m.novo)!.admitido_em).toBe("2026-12-15");
  });

  it("AC-06: diz função, setor, mínimo, disponíveis e o horário exato, e muda com a admissão", async () => {
    expect(await doDia(escala, "2026-12-08")).toEqual([
      { faixa: "Almoço", funcao: "Operador de caixa", setor: "Frente de caixa", inicio: "12:00", fim: "13:00", minimo: 3, disponiveis: 1, faltam: 2, no_almoco: 2 },
      { faixa: "Almoço", funcao: "Operador de caixa", setor: "Frente de caixa", inicio: "13:00", fim: "14:00", minimo: 3, disponiveis: 2, faltam: 1, no_almoco: 1 },
    ]);
    // Com quem entrou no dia 15, são duas pessoas em cada turma.
    expect((await doDia(escala, "2026-12-15")).map((t) => t.faltam)).toEqual([1]);
    const c = await conta(escala);
    expect(c.tem_minimos).toBe(true);
    expect(c.escalas).toEqual([{ id: escala, setor: "Frente de caixa", situacao: "DRAFT" }]);
    expect(c.dias.find((d: { dia: string }) => d.dia === "2026-12-08")).toEqual({ dia: "2026-12-08", trechos: 2, maior_falta: 2, funcoes: ["Operador de caixa"] });
  });

  it("o feriado em que ninguém trabalha não é conferido, e o domingo sem gente é", async () => {
    const c = await conta(escala);
    const dias = c.dias.map((d: { dia: string }) => d.dia);
    expect(c.feriados_sem_trabalho).toContain("2026-12-25");
    expect(dias).not.toContain("2026-12-25");
    expect(dias).toContain("2026-12-13");
  });

  it("soma as escalas da loja: a função do outro setor é avisada até a escala dele existir", async () => {
    await api.patch("/cobertura/minimos", { filial: m.f1, minimos: [{ faixa: almoco, funcao: m.repositor, minimo: 1 }] });
    expect((await conta(escala)).funcoes_sem_ninguem).toEqual([{ funcao: "Repositor", setor: "Loja" }]);
    expect((await doDia(escala, "2026-12-08")).some((t) => t.funcao === "Repositor")).toBe(false);
    const r = await criar({ setor: m.setorLoja, pessoas: pessoas(m.rita) });
    criados.escalas.push(r.body.escala.id);
    const c = await conta(escala);
    expect(c.funcoes_sem_ninguem).toEqual([]);
    expect(c.escalas).toHaveLength(2);
    // A Rita sozinha: a falta é o almoço dela, e vista pelas duas escalas.
    const daRita = (await doDia(escala, "2026-12-08")).filter((t) => t.funcao === "Repositor");
    expect(daRita).toHaveLength(1);
    expect(daRita[0]).toMatchObject({ disponiveis: 0, faltam: 1, no_almoco: 1 });
    expect(await doDia(r.body.escala.id, "2026-12-08")).toEqual(await doDia(escala, "2026-12-08"));
  });

  it("a férias aprovada depois de gerar já tira a pessoa da conta e diz o nome", async () => {
    const userId = (await prisma.employeeProfile.findUniqueOrThrow({ where: { id: m.caio } })).userId;
    const ferias = await prisma.leaveRequest.create({
      data: { organizationId: ORG_ID, userId, kind: "VACATION", days: 1, status: "APPROVED", startDate: new Date("2026-12-09T00:00:00Z"), endDate: new Date("2026-12-09T00:00:00Z") },
    });
    const operadores = (await doDia(escala, "2026-12-09")).filter((t) => t.funcao === "Operador de caixa");
    expect(operadores[0]).toMatchObject({ inicio: "12:00", disponiveis: 1 });
    expect(operadores.some((t) => t.disponiveis === 2 && t.inicio === "14:00")).toBe(true);
    expect((await conta(escala)).ausentes_na_grade).toEqual(["Caio Cobertura"]);
    await prisma.leaveRequest.delete({ where: { id: ferias.id } });
  });

  it("a função arquivada sai da conta com aviso, só aceita apagar, e a repetida é avisada", async () => {
    await prisma.jobRole.update({ where: { id: m.repositor }, data: { archivedAt: new Date() } });
    const copia = await funcao(ORG_ID, m.setorCaixa, "OPERADORA DE CAIXA");
    const c = await conta(escala);
    expect(c.funcoes_arquivadas).toEqual([{ funcao: "Repositor", setor: "Loja" }]);
    expect(c.funcoes_repetidas).toHaveLength(1);
    expect((await doDia(escala, "2026-12-08")).some((t) => t.funcao === "Repositor")).toBe(false);
    const cadastro = (await api.get(`/cobertura?filial=${m.f1}`)).body;
    expect(cadastro.funcoes.find((f: { id: string }) => f.id === m.repositor)).toMatchObject({ arquivada: true });
    const muda = (minimo: number | null) => api.patch("/cobertura/minimos", { filial: m.f1, minimos: [{ faixa: almoco, funcao: m.repositor, minimo }] });
    expect((await muda(2)).status).toBe(400);
    expect((await muda(null)).status).toBe(200);
    await prisma.jobRole.delete({ where: { id: copia } });
    await prisma.jobRole.update({ where: { id: m.repositor }, data: { archivedAt: null } });
  });

  it("loja sem mínimos diz que não tem, e a faixa desativada não conta", async () => {
    await api.patch(`/cobertura/faixas/${almoco}`, { ativa: false });
    const c = await conta(escala);
    expect(c).toMatchObject({ tem_minimos: false, dias: [] });
    await api.patch(`/cobertura/faixas/${almoco}`, { ativa: true });
  });

  it("escala de outra empresa dá 404, dia fora do mês dá 400 e papel sem leitura dá 403", async () => {
    expect((await api.get(`/escalas/${m.escalaFora}/cobertura`)).status).toBe(404);
    expect((await api.get(`/escalas/${escala}/cobertura?dia=2027-01-01`)).status).toBe(400);
    expect((await api.get(`/escalas/${escala}/cobertura?dia=ontem`)).status).toBe(400);
    expect((await api.get(`/escalas/${escala}/cobertura`, "colaborador")).status).toBe(403);
  });
});

describe("a célula, gerar de novo e publicar [5x2-3]", () => {
  const editar = (c: Record<string, unknown>) => api.patch(`/escalas/${escala}/celulas`, { celulas: [{ pessoa: m.ana, dia: "2026-12-08", tipo: "WORK", inicio: "08:00", fim: "17:24", observacao: null, ...c }] });
  const daAna = async () => (await ver(escala)).celulas.find((c) => c.pessoa === m.ana && c.dia === "2026-12-08")!;

  it("muda o almoço do dia, mantém quando não é enviado e solta quando deixa de caber", async () => {
    expect((await editar({ almoco: "15:00" })).status).toBe(200);
    expect(await daAna()).toMatchObject({ almoco: "15:00", intervalo: 60, manual: true });
    expect((await editar({})).status).toBe(200);
    expect((await daAna()).almoco).toBe("15:00");
    expect((await editar({ fim: "14:00" })).status).toBe(200);
    expect(await daAna()).toMatchObject({ almoco: null, intervalo: 60 });
    expect((await editar({ fim: "14:00", almoco: "13:30" })).status).toBe(400);
  });

  it("na folga que vira trabalho, a duração do almoço vem do turno da pessoa", async () => {
    const r = await editar({ dia: "2026-12-13", almoco: "12:00" });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect((await ver(escala)).celulas.find((c) => c.pessoa === m.ana && c.dia === "2026-12-13")).toMatchObject({ almoco: "12:00", intervalo: 60 });
    expect((await editar({ dia: "2026-12-13", inicio: null, fim: null })).status).toBe(200);
    expect((await ver(escala)).celulas.find((c) => c.pessoa === m.ana && c.dia === "2026-12-13")).toMatchObject({ almoco: null, intervalo: null });
  });

  it("recusa o dia antes da admissão, e gerar de novo mantém o almoço mudado à mão", async () => {
    const r = await editar({ pessoa: m.novo, dia: "2026-12-14" });
    expect(r.status).toBe(400);
    expect(r.body.message).toContain("antes da admissão");
    await editar({ almoco: "13:00" });
    expect((await api.post(`/escalas/${escala}/gerar-de-novo`, {})).status).toBe(200);
    expect(await daAna()).toMatchObject({ almoco: "13:00", manual: true });
    // Com a Ana às 13:00, o Beto vai para as 12:00; sem contar a célula manual, iria para as 13:00.
    expect((await ver(escala)).celulas.find((c) => c.dia === "2026-12-08" && c.pessoa === m.beto)!.almoco).toBe("12:00");
  });

  it("publica o que o rascunho mostra; mudar a admissão depois não mexe na publicada", async () => {
    await prisma.employeeProfile.update({ where: { id: m.beto }, data: { admittedAt: new Date("2026-12-03T00:00:00Z") } });
    const r = await api.post(`/escalas/${escala}/publicar`, { mural: true });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    criados.avisos.push(r.body.aviso);
    const primeiro = async () => (await ver(escala)).celulas.filter((c) => c.pessoa === m.beto).map((c) => c.dia).sort()[0];
    expect(await primeiro()).toBe("2026-12-03");
    const aviso = await prisma.announcement.findUniqueOrThrow({ where: { id: r.body.aviso } });
    expect(aviso.body).toContain("começa no dia 15");
    await prisma.employeeProfile.update({ where: { id: m.beto }, data: { admittedAt: new Date("2026-12-10T00:00:00Z") } });
    expect(await primeiro()).toBe("2026-12-03");
    const impressa = await api.get(`/escalas/${escala}?para=impressao`);
    expect(impressa.status).toBe(200);
    expect("almoco" in impressa.body.escala.celulas[0]).toBe(false);
  });
});
