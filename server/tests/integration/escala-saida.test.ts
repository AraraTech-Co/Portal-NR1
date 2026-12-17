import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Express } from "express";
import request from "supertest";
import { createApp } from "../../src/app";
import prisma from "../../src/model/prisma";

/**
 * "Sai a partir de", pelas rotas de verdade: a pessoa deixa a escala num dia
 * do mês, os dias dela a partir dele saem, os dos outros não mudam, e
 * adiar ou cancelar a saída devolve os dias pela conta de "Incluir pessoa".
 *
 * Exige a organização do `scripts/seed-teste-org.ts`. Tudo o que é criado
 * aqui é apagado no fim; os limites da empresa voltam ao que eram.
 */
const ORG_ID = "aaaaaaaa-0001-4000-8000-000000000001";
const MODULO = "ferramenta_escala";
const E = "/api/ferramentas/escala";
const MES = "2027-08";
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
const m = {} as Record<"filial" | "setor" | "funcao" | "turno" | "ana" | "rui" | "bia" | "fora" | "escala" | "escalaFora" | "pessoaFora", string>;
let biaOriginal: { day: Date; type: string }[] = [];

const api = {
  get: (url: string) => request(app).get(`${E}${url}`).set(as(token)),
  post: (url: string, body: unknown = {}) => request(app).post(`${E}${url}`).set(as(token)).send(body as object),
  patch: (url: string, body: unknown) => request(app).patch(`${E}${url}`).set(as(token)).send(body as object),
  put: (url: string, body: unknown) => request(app).put(`${E}${url}`).set(as(token)).send(body as object),
};
const sair = (escala: string, pessoa: string, sai_em: unknown) => api.put(`/escalas/${escala}/pessoas/${pessoa}/saida`, { sai_em });
const celulas = (scheduleId: string, profileId?: string | { not: string }) => prisma.scheduleAssignment.findMany({ where: { scheduleId, profileId }, orderBy: [{ profileId: "asc" }, { day: "asc" }] });
const dias = (cs: { day: Date }[]) => cs.map((c) => c.day.toISOString().slice(0, 10));
const tiposDe = (cs: { day: Date; type: string }[]) => cs.map((c) => [c.day.toISOString().slice(0, 10), c.type]);
const abrir = async (escala: string) => {
  const r = await api.get(`/escalas/${escala}`);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.escala;
};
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

  m.filial = (await prisma.establishment.create({ data: { organizationId: ORG_ID, name: `Saída ${Date.now()}` } })).id;
  m.setor = (await prisma.sector.create({ data: { organizationId: ORG_ID, establishmentId: m.filial, name: "Caixa" } })).id;
  m.funcao = (await prisma.jobRole.create({ data: { organizationId: ORG_ID, sectorId: m.setor, name: "Operador de caixa" } })).id;
  await prisma.dayOffRule.create({ data: { organizationId: ORG_ID, jobRoleId: m.funcao, fixedDayOff: null, sundayMode: "FIXED_OFF", complementDays: [], createdById: masterId } });
  m.turno = (
    await prisma.shiftDefinition.create({
      data: { organizationId: ORG_ID, establishmentId: m.filial, name: "T1", start: "08:00", end: "17:24", breakMinutes: 60, breakStarts: ["12:00", "13:00"], createdById: masterId },
    })
  ).id;
  const pessoa = async (name: string, extra: Record<string, unknown> = {}, organizationId = ORG_ID) => {
    const u = await prisma.user.create({ data: { login: `sai.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`, name, passwordHash: "x" } });
    usuarios.push(u.id);
    const p = await prisma.employeeProfile.create({ data: { organizationId, userId: u.id, establishmentId: m.filial, jobRoleId: organizationId === ORG_ID ? m.funcao : null, ...extra } as never });
    if (organizationId === ORG_ID) await prisma.scheduleProfile.create({ data: { organizationId, profileId: p.id, weeklyMinutes: 2520, shiftId: m.turno, createdById: masterId } });
    return p.id;
  };
  m.ana = await pessoa("Ana Saída");
  m.rui = await pessoa("Rui Saída");
  m.bia = await pessoa("Bia Saída", { admittedAt: d("2020-01-10") });
  m.fora = await pessoa("Cid Fora da Escala");
  const biaUser = (await prisma.employeeProfile.findUniqueOrThrow({ where: { id: m.bia } })).userId;
  await prisma.leaveRequest.create({
    data: { organizationId: ORG_ID, userId: biaUser, establishmentId: m.filial, kind: "VACATION", startDate: d(`${MES}-24`), endDate: d(`${MES}-25`), days: 2, status: "APPROVED" },
  });

  const r = await api.post("/escalas", { filial: m.filial, setor: m.setor, mes: MES, geracao: "5X2", pessoas: [m.ana, m.rui, m.bia].map((id) => ({ id, defasagem: null })), trabalha_feriado: true });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  m.escala = r.body.escala.id;

  outraOrg = (await prisma.organization.create({ data: { name: `Outra saída ${Date.now()}` } })).id;
  const fora = await prisma.establishment.create({ data: { organizationId: outraOrg, name: "Fora" } });
  m.pessoaFora = await pessoa("Hugo de Outra Empresa", { establishmentId: fora.id }, outraOrg);
  m.escalaFora = (
    await prisma.schedule.create({
      data: { organizationId: outraOrg, establishmentId: fora.id, month: MES, patternSnapshot: {}, worksHolidays: false, slot: `${fora.id}:*:${MES}`, createdById: masterId, members: { create: { profileId: m.pessoaFora, order: 0, cycleOffset: 0 } } },
    })
  ).id;
});

afterAll(async () => {
  const escalas = (await prisma.schedule.findMany({ where: { establishmentId: m.filial }, select: { id: true } })).map((x) => x.id);
  await prisma.auditEvent.deleteMany({ where: { entityId: { in: escalas } } });
  await prisma.scheduleVersion.deleteMany({ where: { scheduleId: { in: escalas } } });
  await prisma.schedule.deleteMany({ where: { establishmentId: m.filial } });
  await prisma.leaveRequest.deleteMany({ where: { userId: { in: usuarios } } });
  if (regrasAntes) {
    const { id: _id, organizationId: _o, updatedAt: _u, ...volta } = regrasAntes;
    await prisma.scheduleRuleSet.update({ where: { organizationId: ORG_ID }, data: volta });
  } else await prisma.scheduleRuleSet.deleteMany({ where: { organizationId: ORG_ID } });
  if (!contratoAntes) await prisma.organizationModule.deleteMany({ where: { organizationId: ORG_ID, moduleId: MODULO } });
  await prisma.organization.delete({ where: { id: outraOrg } });
  await prisma.employeeProfile.deleteMany({ where: { userId: { in: usuarios } } });
  await prisma.establishment.deleteMany({ where: { id: m.filial } });
  await prisma.user.deleteMany({ where: { id: { in: usuarios } } });
});

describe('"Sai a partir de" na escala', () => {
  it("recusa o que não serve, e nada muda", async () => {
    biaOriginal = await celulas(m.escala, m.bia);
    expect(biaOriginal).toHaveLength(31);
    const antes = await estado(m.escala);
    const casos: [string, string, unknown, number, string][] = [
      [m.escala, m.bia, "2027-09-01", 400, "não é do mês"],
      [m.escala, m.bia, "2027-07-31", 400, "não é do mês"],
      [m.escala, m.bia, "31/08/2027", 400, "Dia da saída inválido"],
      [m.escala, m.fora, `${MES}-15`, 404, "não está nesta escala"],
      [m.escalaFora, m.pessoaFora, `${MES}-15`, 404, ""],
    ];
    for (const [escala, pessoa, dia, status, texto] of casos) {
      const r = await sair(escala, pessoa, dia);
      expect([r.status, r.body.message ?? ""], String(dia)).toEqual([status, expect.stringContaining(texto)]);
    }
    const semCampo = await api.put(`/escalas/${m.escala}/pessoas/${m.bia}/saida`, {});
    expect([semCampo.status, semCampo.body.message]).toEqual([400, expect.stringContaining("Informe o dia")]);
    const estranho = await api.put(`/escalas/${m.escala}/pessoas/${m.bia}/saida`, { sai_em: `${MES}-15`, defasagem: 1 });
    expect([estranho.status, estranho.body.message]).toEqual([400, expect.stringContaining("Campo desconhecido")]);
    expect(await estado(m.escala)).toEqual(antes);
  });

  it("marca a saída: os dias dela a partir do dia saem, os anteriores e os dos outros não mudam", async () => {
    // Um dia da Ana mudado à mão continua como está.
    expect((await api.patch(`/escalas/${m.escala}/celulas`, { celulas: [{ pessoa: m.ana, dia: `${MES}-20`, tipo: "OFF", inicio: null, fim: null, observacao: "troca" }] })).status).toBe(200);
    const dosOutros = await celulas(m.escala, { not: m.bia });
    const r = await sair(m.escala, m.bia, `${MES}-15`);
    expect([r.status, r.body]).toEqual([200, { pessoa: { id: m.bia, sai_em: `${MES}-15`, dias_apagados: 17, dias_criados: 0 } }]);
    expect(await celulas(m.escala, { not: m.bia })).toEqual(dosOutros);
    expect(await celulas(m.escala, m.bia)).toEqual(biaOriginal.slice(0, 14));

    const e = await abrir(m.escala);
    expect(e.pessoas.map((p: { id: string; sai_em: string | null }) => [p.id, p.sai_em])).toEqual([
      [m.ana, null],
      [m.rui, null],
      [m.bia, `${MES}-15`],
    ]);
    expect(e.celulas.filter((c: { pessoa: string; dia: string }) => c.pessoa === m.bia && c.dia >= `${MES}-15`)).toEqual([]);
    const audit = await prisma.auditEvent.findFirstOrThrow({ where: { entityId: m.escala, action: "SCHEDULE_MEMBER_LEAVES" } });
    expect([audit.before, audit.after]).toEqual([
      { pessoa: m.bia, sai_em: null },
      { pessoa: m.bia, sai_em: `${MES}-15`, dias_apagados: 17, dias_criados: 0 },
    ]);
  });

  it("a edição e Gerar de novo respeitam o dia da saída", async () => {
    const editar = (dia: string) => api.patch(`/escalas/${m.escala}/celulas`, { celulas: [{ pessoa: m.bia, dia, tipo: "OFF", inicio: null, fim: null, observacao: null }] });
    const r = await editar(`${MES}-15`);
    expect([r.status, r.body.message]).toEqual([400, expect.stringContaining("saída da escala")]);
    expect((await editar(`${MES}-14`)).status).toBe(200);
    expect((await api.post(`/escalas/${m.escala}/gerar-de-novo`)).status).toBe(200);
    const dela = dias(await celulas(m.escala, m.bia));
    expect([dela.length, dela[dela.length - 1]]).toEqual([14, `${MES}-14`]);
  });

  it("adiar devolve só os dias entre as duas datas; antecipar apaga; os outros não mudam", async () => {
    const dosOutros = await celulas(m.escala, { not: m.bia });
    const ate15 = await celulas(m.escala, m.bia);
    const adia = await sair(m.escala, m.bia, `${MES}-20`);
    expect(adia.body.pessoa).toEqual({ id: m.bia, sai_em: `${MES}-20`, dias_apagados: 0, dias_criados: 5 });
    const dela = await celulas(m.escala, m.bia);
    expect(dias(dela.slice(14))).toEqual([`${MES}-15`, `${MES}-16`, `${MES}-17`, `${MES}-18`, `${MES}-19`]);
    expect(dela.slice(0, 14)).toEqual(ate15);
    expect(dela.slice(14).every((c) => !c.manual && (c.type !== "WORK" || (c.startTime === "08:00" && c.breakStart !== null)))).toBe(true);
    expect(await celulas(m.escala, { not: m.bia })).toEqual(dosOutros);

    const antecipa = await sair(m.escala, m.bia, `${MES}-17`);
    expect(antecipa.body.pessoa).toEqual({ id: m.bia, sai_em: `${MES}-17`, dias_apagados: 3, dias_criados: 0 });
    expect(dias(await celulas(m.escala, m.bia)).at(-1)).toBe(`${MES}-16`);
    const mesma = await sair(m.escala, m.bia, `${MES}-17`);
    expect(mesma.body.pessoa).toEqual({ id: m.bia, sai_em: `${MES}-17`, dias_apagados: 0, dias_criados: 0 });
    expect(await celulas(m.escala, { not: m.bia })).toEqual(dosOutros);
  });

  it("cancelar devolve os dias até o fim do mês, com o afastamento aprovado", async () => {
    const dosOutros = await celulas(m.escala, { not: m.bia });
    const r = await sair(m.escala, m.bia, null);
    expect(r.body.pessoa).toEqual({ id: m.bia, sai_em: null, dias_apagados: 0, dias_criados: 15 });
    const dela = await celulas(m.escala, m.bia);
    expect(dela).toHaveLength(31);
    expect(tiposDe(dela.filter((c) => c.type === "LEAVE"))).toEqual([
      [`${MES}-24`, "LEAVE"],
      [`${MES}-25`, "LEAVE"],
    ]);
    expect((await prisma.scheduleMember.findFirstOrThrow({ where: { scheduleId: m.escala, profileId: m.bia } })).leavesOn).toBeNull();
    expect(await celulas(m.escala, { not: m.bia })).toEqual(dosOutros);
    expect((await abrir(m.escala)).pessoas[2].sai_em).toBeNull();
  });

  it("publicada não aceita; de volta ao rascunho, a saída de quem está na versão 1 vale na versão 2, e a 1 não muda", async () => {
    expect(await publicar(m.escala)).toBe(1);
    const recusa = await sair(m.escala, m.ana, `${MES}-15`);
    expect([recusa.status, recusa.body.message]).toEqual([409, expect.stringContaining("rascunho")]);
    const v1 = (await api.get(`/escalas/${m.escala}/versoes/1`)).body;

    expect((await api.post(`/escalas/${m.escala}/rascunho`)).status).toBe(200);
    expect((await sair(m.escala, m.ana, `${MES}-01`)).body.pessoa).toMatchObject({ sai_em: `${MES}-01`, dias_criados: 0 });
    expect(await celulas(m.escala, m.ana)).toEqual([]);
    expect(await publicar(m.escala)).toBe(2);
    expect((await api.get(`/escalas/${m.escala}/versoes/1`)).body).toEqual(v1);
    const v2 = (await prisma.scheduleVersion.findFirstOrThrow({ where: { scheduleId: m.escala, number: 2 } })).content as { pessoas: { id: string }[]; celulas: { pessoa: string }[] };
    expect(v2.pessoas.map((p) => p.id)).toEqual([m.ana, m.rui, m.bia]);
    expect(v2.celulas.filter((c) => c.pessoa === m.ana)).toEqual([]);
    expect((await api.post(`/escalas/${m.escala}/rascunho`)).status).toBe(200);
  });

  it("duas mudanças ao mesmo tempo: a data guardada e os dias combinam", async () => {
    await Promise.all([sair(m.escala, m.rui, `${MES}-10`), sair(m.escala, m.rui, null)]);
    const saiEm = (await prisma.scheduleMember.findFirstOrThrow({ where: { scheduleId: m.escala, profileId: m.rui } })).leavesOn;
    const dele = dias(await celulas(m.escala, m.rui));
    expect(dele.length).toBe(saiEm ? 9 : 31);
    expect(dele.at(-1)).toBe(saiEm ? `${MES}-09` : `${MES}-31`);
  });

  it("com a admissão depois do começo do mês, a saída não vem antes dela, e os dias que voltam começam nela", async () => {
    await sair(m.escala, m.rui, `${MES}-10`);
    await prisma.employeeProfile.update({ where: { id: m.rui }, data: { admittedAt: d(`${MES}-12`) } });
    const antes = await sair(m.escala, m.rui, `${MES}-11`);
    expect([antes.status, antes.body.message]).toEqual([400, expect.stringContaining("antes de a pessoa entrar")]);
    const r = await sair(m.escala, m.rui, null);
    expect(r.body.pessoa).toMatchObject({ sai_em: null, dias_criados: 20 });
    const dele = dias(await celulas(m.escala, m.rui));
    expect(dele.filter((x) => x >= `${MES}-10`)[0]).toBe(`${MES}-12`);
  });
});
