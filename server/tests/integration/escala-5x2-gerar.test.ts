import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Express } from "express";
import request from "supertest";
import { createApp } from "../../src/app";
import prisma from "../../src/model/prisma";

/**
 * Escala 5x2, geração (fatia 5x2-2), pelas rotas de verdade: a escala nasce
 * do cadastro (turno, regra de folga, ficha e âncora), o atestado aprovado
 * vira "Ausente", gerar de novo relê o cadastro, a edição mantém o almoço,
 * o aviso diz o turno e a duplicação continua a semana que atravessa o mês.
 * [5x2-2]
 *
 * Exige a organização do `scripts/seed-teste-org.ts`. Filial, função,
 * pessoas, cadastro, atestados, escalas e avisos são criados aqui e apagados
 * no fim; os parâmetros da jornada voltam ao que eram.
 */
const ORG_ID = "aaaaaaaa-0001-4000-8000-000000000001";
const SENHA = "teste1234";
const MODULO = "ferramenta_escala";
const E = "/api/ferramentas/escala";
const as = (t: string) => ({ Authorization: `Bearer ${t}` });
const DIA = 86_400_000;

let app: Express;
let token: string;
let masterId: string;
let contratoAntes = false;
let regrasAntes: Awaited<ReturnType<typeof prisma.scheduleRuleSet.findUnique>> = null;
const criados = { usuarios: [] as string[], filiais: [] as string[], escalas: [] as string[], avisos: [] as string[] };
const m = {} as { f1: string; funcao: string; ana: string; beto: string; caio: string; anaUser: string; turno: string };

async function pessoa(filial: string, funcao: string, nome: string) {
  const u = await prisma.user.create({
    data: { login: `5x2g.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`, name: nome, passwordHash: "x" },
  });
  criados.usuarios.push(u.id);
  const p = await prisma.employeeProfile.create({ data: { organizationId: ORG_ID, userId: u.id, establishmentId: filial, jobRoleId: funcao } });
  return { profile: p.id, user: u.id };
}

const api = {
  get: (url: string) => request(app).get(`${E}${url}`).set(as(token)),
  post: (url: string, body: unknown) => request(app).post(`${E}${url}`).set(as(token)).send(body as object),
  patch: (url: string, body: unknown) => request(app).patch(`${E}${url}`).set(as(token)).send(body as object),
};

type Celula = { pessoa: string; dia: string; tipo: string; inicio: string | null; fim: string | null; intervalo: number | null; afastamento?: string };
type Escala = {
  padrao: { tipo: string; nome: string; ancora: string | null; pessoas: Record<string, { grupo: string | null; turno: { entrada: string } | null }> };
  celulas: Celula[];
  alertas: { tipo: string; pessoa: string | null }[];
  resumo: { por_pessoa: { pessoa: string; minutos: number }[] };
};
const ver = async (id: string) => {
  const r = await api.get(`/escalas/${id}`);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.escala as Escala;
};
const celula = (e: Escala, pessoa: string, dia: string) => e.celulas.find((c) => c.pessoa === pessoa && c.dia === dia);

beforeAll(async () => {
  app = createApp();
  const res = await request(app).post("/api/auth").send({ login: "teste.rh", password: SENHA });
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
  const ancora = { sundayAnchor: new Date("2026-12-13T00:00:00Z"), minRestBetweenShiftsMinutes: 660, minWeeklyRestMinutes: null };
  await prisma.scheduleRuleSet.upsert({
    where: { organizationId: ORG_ID },
    create: { organizationId: ORG_ID, updatedById: masterId, ...ancora },
    update: ancora,
  });

  const f = await prisma.establishment.create({ data: { organizationId: ORG_ID, name: `5x2 Gerar ${Date.now()}` } });
  criados.filiais.push(f.id);
  m.f1 = f.id;
  const s = await prisma.sector.create({ data: { organizationId: ORG_ID, establishmentId: f.id, name: "Frente de caixa 5x2" } });
  m.funcao = (await prisma.jobRole.create({ data: { organizationId: ORG_ID, sectorId: s.id, name: "Operador de caixa 5x2g" } })).id;
  const ana = await pessoa(f.id, m.funcao, "Ana 5x2g");
  m.ana = ana.profile;
  m.anaUser = ana.user;
  m.beto = (await pessoa(f.id, m.funcao, "Beto 5x2g")).profile;
  m.caio = (await pessoa(f.id, m.funcao, "Caio 5x2g")).profile;
  m.turno = (
    await prisma.shiftDefinition.create({
      data: { organizationId: ORG_ID, establishmentId: f.id, name: "T1", start: "08:00", end: "17:24", breakMinutes: 60, createdById: masterId },
    })
  ).id;
  await prisma.dayOffRule.create({
    data: { organizationId: ORG_ID, jobRoleId: m.funcao, fixedDayOff: null, sundayMode: "ALTERNATE", complementDays: [1, 2, 3, 4, 5, 6], createdById: masterId },
  });
  for (const [profileId, grupo] of [
    [m.ana, "A"],
    [m.beto, "B"],
  ] as const) {
    await prisma.scheduleProfile.create({
      data: { organizationId: ORG_ID, profileId, weeklyMinutes: 2640, shiftId: m.turno, sundayGroup: grupo, createdById: masterId },
    });
  }
  // Atestados da Ana: aprovado de dois dias, só de horas, e recusado.
  const atestado = (dia: string, days: number, status: "APPROVED" | "REJECTED", hours: number | null = null) =>
    prisma.medicalCertificate.create({
      data: { organizationId: ORG_ID, userId: m.anaUser, startDate: new Date(`${dia}T00:00:00Z`), days, hours, status, reason: "motivo sigiloso", cid: "J11" },
    });
  await atestado("2026-12-15", 2, "APPROVED");
  await atestado("2026-12-18", 0, "APPROVED", 2);
  await atestado("2026-12-22", 1, "REJECTED");
});

afterAll(async () => {
  await prisma.notification.deleteMany({ where: { entityType: "Announcement", entityId: { in: criados.avisos } } });
  await prisma.auditEvent.deleteMany({ where: { entityId: { in: [...criados.escalas, ...criados.avisos] } } });
  await prisma.scheduleVersion.deleteMany({ where: { scheduleId: { in: criados.escalas } } });
  await prisma.schedule.deleteMany({ where: { id: { in: criados.escalas } } });
  await prisma.announcement.deleteMany({ where: { id: { in: criados.avisos } } });
  await prisma.medicalCertificate.deleteMany({ where: { userId: { in: criados.usuarios } } });
  await prisma.scheduleProfile.deleteMany({ where: { profile: { userId: { in: criados.usuarios } } } });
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
});

const pedido = (mes: string, extra: Record<string, unknown> = {}) => ({
  filial: m.f1,
  mes,
  geracao: "5X2",
  pessoas: [m.ana, m.beto, m.caio].map((id) => ({ id, defasagem: null })),
  trabalha_feriado: false,
  ...extra,
});

let dezembro: string;

describe("gerar a 5x2 pelo cadastro [5x2-2]", () => {
  it("recusa padrão junto com a 5x2, sem gravar", async () => {
    const antes = await prisma.schedule.count({ where: { establishmentId: m.f1 } });
    const r = await api.post("/escalas", pedido("2026-12", { padrao: m.turno }));
    expect(r.status).toBe(400);
    expect(r.body.message).toBe("A 5x2 pelas regras de folga não usa padrão.");
    expect(await prisma.schedule.count({ where: { establishmentId: m.f1 } })).toBe(antes);
  });

  it("domingo pelo grupo e pela âncora, horário e almoço do turno, atestado como Ausente", async () => {
    const r = await api.post("/escalas", pedido("2026-12"));
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    dezembro = r.body.escala.id;
    criados.escalas.push(dezembro);
    const e = await ver(dezembro);
    expect(e.padrao).toMatchObject({ tipo: "FIVE_TWO", nome: "5x2 pelas regras de folga", ancora: "2026-12-13" });
    expect(celula(e, m.ana, "2026-12-13")!.tipo).toBe("OFF");
    expect(celula(e, m.beto, "2026-12-13")).toMatchObject({ tipo: "WORK", inicio: "08:00", fim: "17:24", intervalo: 60 });
    expect(celula(e, m.beto, "2026-12-20")!.tipo).toBe("OFF");
    expect(celula(e, m.ana, "2026-12-20")!.tipo).toBe("WORK");
    // Atestado aprovado de dois dias: 15 e 16, só "Ausente", nem motivo nem CID.
    expect(celula(e, m.ana, "2026-12-15")).toMatchObject({ tipo: "LEAVE", afastamento: "Ausente", inicio: null });
    expect(celula(e, m.ana, "2026-12-16")).toMatchObject({ tipo: "LEAVE", afastamento: "Ausente" });
    expect(celula(e, m.ana, "2026-12-17")!.tipo).not.toBe("LEAVE");
    expect(celula(e, m.ana, "2026-12-18")!.tipo).not.toBe("LEAVE"); // só de horas
    expect(celula(e, m.ana, "2026-12-22")!.tipo).not.toBe("LEAVE"); // recusado
    expect(JSON.stringify(e)).not.toMatch(/sigiloso|J11/);
    // Duas folgas em toda semana inteira do mês, para quem tem a regra.
    for (const domingo of ["2026-12-06", "2026-12-13", "2026-12-20"]) {
      const inicio = new Date(`${domingo}T00:00:00Z`).getTime();
      for (const p of [m.beto, m.caio]) {
        const folgas = e.celulas.filter((c) => c.pessoa === p && c.tipo === "OFF" && Date.parse(`${c.dia}T00:00:00Z`) - inicio < 7 * DIA && Date.parse(`${c.dia}T00:00:00Z`) >= inicio);
        expect(folgas, `${p} na semana de ${domingo}`).toHaveLength(2);
      }
    }
    // As horas descontam o almoço.
    const trabalhados = e.celulas.filter((c) => c.pessoa === m.beto && c.tipo === "WORK").length;
    expect(e.resumo.por_pessoa.find((p) => p.pessoa === m.beto)!.minutos).toBe(trabalhados * 504);
    // Caio sem ficha: avisos do cadastro, sem horário.
    expect(e.alertas.filter((a) => a.pessoa === m.caio).map((a) => a.tipo)).toEqual(expect.arrayContaining(["SEM_FICHA", "SEM_TURNO", "SEM_GRUPO"]));
    expect(e.celulas.filter((c) => c.pessoa === m.caio && c.tipo === "WORK").every((c) => c.inicio === null)).toBe(true);
    expect(e.alertas.filter((a) => a.pessoa === m.ana || a.pessoa === m.beto)).toEqual([]);
    // Gravado no banco com o almoço.
    expect(
      await prisma.scheduleAssignment.count({ where: { scheduleId: dezembro, profileId: m.beto, type: "WORK", breakMinutes: 60, startTime: "08:00" } }),
    ).toBe(trabalhados);
  });

  it("editar mantém o almoço enquanto há horário e tira quando não há", async () => {
    const dia = celula(await ver(dezembro), m.beto, "2026-12-14")!.tipo === "WORK" ? "2026-12-14" : "2026-12-15";
    let r = await api.patch(`/escalas/${dezembro}/celulas`, { celulas: [{ pessoa: m.beto, dia, tipo: "WORK", inicio: "09:00", fim: "18:24", observacao: null }] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const onde = { scheduleId_profileId_day: { scheduleId: dezembro, profileId: m.beto, day: new Date(`${dia}T00:00:00Z`) } };
    expect(await prisma.scheduleAssignment.findUnique({ where: onde })).toMatchObject({ startTime: "09:00", breakMinutes: 60, manual: true });
    r = await api.patch(`/escalas/${dezembro}/celulas`, { celulas: [{ pessoa: m.beto, dia, tipo: "COMP_OFF", inicio: null, fim: null, observacao: null }] });
    expect(r.status).toBe(200);
    expect(await prisma.scheduleAssignment.findUnique({ where: onde })).toMatchObject({ startTime: null, breakMinutes: null });
  });

  it("gerar de novo relê o cadastro de agora e guarda o novo snapshot", async () => {
    await prisma.scheduleProfile.update({ where: { profileId: m.ana }, data: { sundayGroup: "B" } });
    const r = await api.post(`/escalas/${dezembro}/gerar-de-novo`, {});
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.manuais_mantidas).toBe(1);
    const e = await ver(dezembro);
    expect(e.padrao.pessoas[m.ana].grupo).toBe("B");
    expect(celula(e, m.ana, "2026-12-13")!.tipo).toBe("WORK");
    expect(celula(e, m.ana, "2026-12-20")!.tipo).toBe("OFF");
    await prisma.scheduleProfile.update({ where: { profileId: m.ana }, data: { sundayGroup: "A" } });
    expect((await api.post(`/escalas/${dezembro}/gerar-de-novo`, {})).status).toBe(200);
  });

  it("o aviso no mural diz o turno uma vez e não marca o horário do turno como especial", async () => {
    // A conferência pede os cinco limites e horário em todo dia de trabalho: o Caio, sem turno, ganha à mão. [5x2-4A]
    const folgados = { maxConsecutiveWorkDays: 31, maxConsecutiveSundaysWorked: 5, maxWeeklyMinutes: 10000, minWeeklyRestMinutes: 1 };
    const vazios = { maxConsecutiveWorkDays: null, maxConsecutiveSundaysWorked: null, maxWeeklyMinutes: null, minWeeklyRestMinutes: null };
    await prisma.scheduleRuleSet.update({ where: { organizationId: ORG_ID }, data: folgados });
    const doCaio = (await ver(dezembro)).celulas.filter((c) => c.pessoa === m.caio && c.tipo === "WORK");
    const horas = { tipo: "WORK", inicio: "08:10", fim: "17:34", observacao: null };
    expect((await api.patch(`/escalas/${dezembro}/celulas`, { celulas: doCaio.map((c) => ({ pessoa: m.caio, dia: c.dia, ...horas })) })).status).toBe(200);
    const { assinatura, libera } = (await api.get(`/escalas/${dezembro}/conferencia`)).body.conferencia;
    // O Caio não tem ficha: um ponto só, sem repetir que falta a carga.
    expect(libera.map((g: { tipo: string }) => g.tipo)).toEqual(["LOJA_SEM_CADASTRO", "SEM_ALMOCO", "SEM_FICHA", "SEM_GRUPO"]);
    const r = await api.post(`/escalas/${dezembro}/publicar`, { mural: true, justificativa: "Loja de teste, sem faixas.", assinatura });
    await prisma.scheduleRuleSet.update({ where: { organizationId: ORG_ID }, data: vazios });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    criados.avisos.push(r.body.aviso);
    const aviso = await prisma.announcement.findUniqueOrThrow({ where: { id: r.body.aviso } });
    expect(aviso.body).toMatch(/- \*\*Beto 5x2g\*\*: turno 08:00–17:24; folga /);
    expect(aviso.body).toMatch(/horário especial \d{2} \(09:00–18:24\)|Beto 5x2g\*\*: turno 08:00–17:24; folga [^\n]*folga compensatória/);
    expect(aviso.body).not.toContain("(08:00–17:24)");
    expect(aviso.body).not.toMatch(/sigiloso|J11|atestado/i);
    expect((await api.post(`/escalas/${dezembro}/rascunho`, {})).status).toBe(200);
  });

  it("duplicar para janeiro relê o cadastro, e a semana da virada tem duas folgas somando os dois meses", async () => {
    // O Caio ganha ficha antes de duplicar: grupo A, o turno e folga fixa na quarta (a da ficha vence a da função).
    await prisma.scheduleProfile.create({
      data: { organizationId: ORG_ID, profileId: m.caio, shiftId: m.turno, sundayGroup: "A", fixedDayOff: 3, createdById: masterId },
    });
    const r = await api.post(`/escalas/${dezembro}/duplicar`, { mes: "2027-01", pessoas: [m.ana, m.beto, m.caio].map((id) => ({ id, defasagem: null })) });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    criados.escalas.push(r.body.escala.id);
    const jan = await ver(r.body.escala.id);
    const dez = await ver(dezembro);
    expect(jan.padrao.tipo).toBe("FIVE_TWO");
    expect(jan.padrao.pessoas[m.caio].turno).toMatchObject({ entrada: "08:00" });
    expect(jan.celulas.filter((c) => c.pessoa === m.caio && new Date(`${c.dia}T00:00:00Z`).getUTCDay() === 3).map((c) => c.tipo)).toEqual(
      Array(4).fill("OFF"),
    );
    expect(jan.alertas.filter((a) => a.pessoa === m.caio)).toEqual([]);
    // O cadastro do Caio mudou entre os meses; os outros dois seguem a mesma regra.
    for (const p of [m.ana, m.beto]) {
      const naVirada = [...dez.celulas, ...jan.celulas].filter((c) => c.pessoa === p && c.dia >= "2026-12-27" && c.dia <= "2027-01-02" && c.tipo === "OFF");
      expect(naVirada, p).toHaveLength(2);
    }
    // Grupo A em 03/01/2027 (três semanas depois da âncora): trabalha; o B folga.
    expect(celula(jan, m.ana, "2027-01-03")!.tipo).toBe("WORK");
    expect(celula(jan, m.beto, "2027-01-03")!.tipo).toBe("OFF");

    // O descanso entre jornadas conta a escala de dezembro: fechou 31/12 às 22:24 e abriu 01/01 às 08:00.
    const dez31 = { pessoa: m.beto, dia: "2026-12-31", tipo: "WORK", inicio: "13:00", fim: "22:24", observacao: null };
    const jan01 = { pessoa: m.beto, dia: "2027-01-01", tipo: "HOLIDAY_WORKED", inicio: "08:00", fim: "17:24", observacao: null };
    expect((await api.patch(`/escalas/${dezembro}/celulas`, { celulas: [dez31] })).status).toBe(200);
    expect((await api.patch(`/escalas/${r.body.escala.id}/celulas`, { celulas: [jan01] })).status).toBe(200);
    // E os dias seguidos também: com limite 1, a sequência do Beto começa em dezembro.
    await prisma.scheduleRuleSet.update({ where: { organizationId: ORG_ID }, data: { maxConsecutiveWorkDays: 1 } });
    const depois = await ver(r.body.escala.id);
    await prisma.scheduleRuleSet.update({ where: { organizationId: ORG_ID }, data: { maxConsecutiveWorkDays: null } });
    const doBeto = depois.alertas.find((a) => a.tipo === "DIAS_SEGUIDOS" && a.pessoa === m.beto) as unknown as { dia: string; mensagem: string };
    expect(doBeto.dia < "2027-01-01").toBe(true);
    expect(doBeto.mensagem).toContain("contando as escalas dos meses vizinhos");
    expect(depois.alertas.filter((a) => a.tipo === "DESCANSO_ENTRE_JORNADAS")).toEqual([
      expect.objectContaining({ pessoa: m.beto, dia: "2027-01-01", mensagem: "01/01: 576 minutos de descanso desde a jornada anterior, abaixo de 660." }),
    ]);
  });
});
