import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Express } from "express";
import request from "supertest";
import { createApp } from "../../src/app";
import prisma from "../../src/model/prisma";

/**
 * Conferir, justificar e guardar a versão (fatia 5x2-4A), pelas rotas de
 * verdade: uma loja com duas escalas por setor, em que só o setor Caixa tem
 * quem responda pela loja. Os testes seguem a ordem em que o RH usaria. [5x2-4A]
 *
 * Exige a organização do `scripts/seed-teste-org.ts`. Tudo o que é criado
 * aqui é apagado no fim; os limites da empresa voltam ao que eram.
 */
const ORG_ID = "aaaaaaaa-0001-4000-8000-000000000001";
const SENHA = "teste1234";
const MODULO = "ferramenta_escala";
const E = "/api/ferramentas/escala";
const MES = "2027-06";
const as = (t: string) => ({ Authorization: `Bearer ${t}` });
const d = (s: string) => new Date(`${s}T00:00:00Z`);

let app: Express;
let token: string;
let rhId: string;
let masterId: string;
let contratoAntes = false;
let regrasAntes: Awaited<ReturnType<typeof prisma.scheduleRuleSet.findUnique>> = null;
let outraOrg: string;
const usuarios: string[] = [];
const m = {} as Record<"filial" | "setorCaixa" | "setorLoja" | "caixa" | "repositor" | "turno" | "faixa" | "ana" | "rui" | "ruiUser" | "escalaCaixa" | "escalaLoja" | "escalaFora", string>;
const LIMITES = { maxConsecutiveWorkDays: 6, maxConsecutiveSundaysWorked: 2, maxWeeklyMinutes: 2640, minRestBetweenShiftsMinutes: 660, minWeeklyRestMinutes: 1440 };
const MOTIVO = "Contratação em andamento para a vaga.";

const api = {
  get: (url: string) => request(app).get(`${E}${url}`).set(as(token)),
  post: (url: string, body: unknown) => request(app).post(`${E}${url}`).set(as(token)).send(body as object),
  patch: (url: string, body: unknown) => request(app).patch(`${E}${url}`).set(as(token)).send(body as object),
  del: (url: string) => request(app).delete(`${E}${url}`).set(as(token)),
};
type Grupo = { tipo: string; itens: { pessoa: string | null; dia: string | null; mensagem: string }[] };
type Conferencia = { impede: Grupo[]; libera: Grupo[]; avisos: string[]; assinatura: string };
const conferir = async (escala: string) => {
  const r = await api.get(`/escalas/${escala}/conferencia`);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.conferencia as Conferencia;
};
const tipos = (c: Conferencia) => ({ impede: c.impede.map((g) => g.tipo), libera: c.libera.map((g) => g.tipo) });
const publicar = (escala: string, extra: Record<string, unknown> = {}) => api.post(`/escalas/${escala}/publicar`, { mural: false, ...extra });
const celula = (pessoa: string, dia: string, tipo: string, horario = true) => ({ pessoa, dia, tipo, inicio: horario ? "08:00" : null, fim: horario ? "17:24" : null, ...(horario ? { almoco: "12:00" } : {}), observacao: null });
const editar = async (escala: string, ...celulas: ReturnType<typeof celula>[]) => {
  const r = await api.patch(`/escalas/${escala}/celulas`, { celulas });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
};
/** O que a recusa não pode mudar: a situação, as versões e a auditoria de publicação. */
const estado = async (escala: string) => ({
  situacao: (await prisma.schedule.findUniqueOrThrow({ where: { id: escala } })).status,
  versoes: await prisma.scheduleVersion.count({ where: { scheduleId: escala } }),
  publicacoes: await prisma.auditEvent.count({ where: { entityId: escala, action: "SCHEDULE_PUBLISHED" } }),
});
const limites = (data: Partial<Record<keyof typeof LIMITES, number | null>>) =>
  prisma.scheduleRuleSet.upsert({ where: { organizationId: ORG_ID }, create: { organizationId: ORG_ID, updatedById: masterId, ...data }, update: data });

beforeAll(async () => {
  app = createApp();
  const res = await request(app).post("/api/auth").send({ login: "teste.rh", password: SENHA });
  expect(res.status).toBe(200);
  token = res.body.token;
  rhId = (await prisma.user.findFirstOrThrow({ where: { login: "teste.rh" } })).id;
  masterId = (await prisma.user.findFirstOrThrow({ where: { login: "teste.master" } })).id;
  contratoAntes = (await prisma.organizationModule.count({ where: { organizationId: ORG_ID, moduleId: MODULO } })) > 0;
  regrasAntes = await prisma.scheduleRuleSet.findUnique({ where: { organizationId: ORG_ID } });
  await prisma.organizationModule.upsert({
    where: { organizationId_moduleId: { organizationId: ORG_ID, moduleId: MODULO } },
    create: { organizationId: ORG_ID, moduleId: MODULO, enabledById: masterId },
    update: {},
  });
  await limites({ maxConsecutiveWorkDays: null, maxConsecutiveSundaysWorked: null, maxWeeklyMinutes: null, minRestBetweenShiftsMinutes: null, minWeeklyRestMinutes: null });

  m.filial = (await prisma.establishment.create({ data: { organizationId: ORG_ID, name: `Conferência ${Date.now()}` } })).id;
  const setor = async (name: string) => (await prisma.sector.create({ data: { organizationId: ORG_ID, establishmentId: m.filial, name } })).id;
  m.setorCaixa = await setor("Caixa");
  m.setorLoja = await setor("Loja");
  const funcao = async (sectorId: string, name: string) => {
    const f = await prisma.jobRole.create({ data: { organizationId: ORG_ID, sectorId, name } });
    await prisma.dayOffRule.create({ data: { organizationId: ORG_ID, jobRoleId: f.id, fixedDayOff: 6, sundayMode: "FIXED_OFF", complementDays: [], createdById: masterId } });
    return f.id;
  };
  m.caixa = await funcao(m.setorCaixa, "Operador de caixa");
  m.repositor = await funcao(m.setorLoja, "Repositor");
  m.turno = (
    await prisma.shiftDefinition.create({
      data: { organizationId: ORG_ID, establishmentId: m.filial, name: "T1", start: "08:00", end: "17:24", breakMinutes: 60, breakStarts: ["12:00"], createdById: masterId },
    })
  ).id;
  const pessoa = async (name: string, jobRoleId: string, leadsStoreId: string | null) => {
    const u = await prisma.user.create({ data: { login: `conf.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`, name, passwordHash: "x" } });
    usuarios.push(u.id);
    const p = await prisma.employeeProfile.create({ data: { organizationId: ORG_ID, userId: u.id, establishmentId: m.filial, jobRoleId } });
    await prisma.scheduleProfile.create({ data: { organizationId: ORG_ID, profileId: p.id, weeklyMinutes: 2520, shiftId: m.turno, leadsStoreId, createdById: masterId } });
    return { ficha: p.id, user: u.id };
  };
  m.ana = (await pessoa("Ana Conferida", m.caixa, m.filial)).ficha;
  const rui = await pessoa("Rui Conferido", m.repositor, null);
  m.rui = rui.ficha;
  m.ruiUser = rui.user;
  // Segunda a sexta, longe do almoço: a Ana sozinha responde pela loja.
  m.faixa = (
    await prisma.coverageBand.create({ data: { organizationId: ORG_ID, establishmentId: m.filial, name: "Manhã", start: "09:00", end: "11:00", weekDays: [1, 2, 3, 4, 5], createdById: masterId } })
  ).id;
  await prisma.coverageMinimum.create({ data: { bandId: m.faixa, jobRoleId: m.caixa, minimum: 1, createdById: masterId } });

  const gerar = async (setorId: string, quem: string) => {
    const r = await api.post("/escalas", { filial: m.filial, setor: setorId, mes: MES, geracao: "5X2", pessoas: [{ id: quem, defasagem: null }], trabalha_feriado: true });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.escala.id as string;
  };
  m.escalaCaixa = await gerar(m.setorCaixa, m.ana);
  m.escalaLoja = await gerar(m.setorLoja, m.rui);

  outraOrg = (await prisma.organization.create({ data: { name: `Outra conferência ${Date.now()}` } })).id;
  const fora = await prisma.establishment.create({ data: { organizationId: outraOrg, name: "Fora" } });
  m.escalaFora = (
    await prisma.schedule.create({ data: { organizationId: outraOrg, establishmentId: fora.id, month: MES, patternSnapshot: {}, worksHolidays: false, slot: `${fora.id}:*:${MES}`, createdById: masterId } })
  ).id;
  await prisma.scheduleVersion.create({ data: { organizationId: outraOrg, scheduleId: m.escalaFora, number: 1, content: {}, released: [], approvedById: masterId, publishedById: masterId } });
});

afterAll(async () => {
  const daLoja = { establishmentId: m.filial };
  const escalas = (await prisma.schedule.findMany({ where: daLoja, select: { id: true } })).map((x) => x.id);
  await prisma.auditEvent.deleteMany({ where: { entityId: { in: escalas } } });
  await prisma.scheduleVersion.deleteMany({ where: { scheduleId: { in: escalas } } });
  await prisma.schedule.deleteMany({ where: daLoja });
  await prisma.leaveRequest.deleteMany({ where: { userId: { in: usuarios } } });
  if (regrasAntes) {
    const { id: _id, organizationId: _o, createdAt: _c, updatedAt: _u, ...volta } = regrasAntes;
    await prisma.scheduleRuleSet.update({ where: { organizationId: ORG_ID }, data: volta });
  } else await prisma.scheduleRuleSet.deleteMany({ where: { organizationId: ORG_ID } });
  if (!contratoAntes) await prisma.organizationModule.deleteMany({ where: { organizationId: ORG_ID, moduleId: MODULO } });
  await prisma.employeeProfile.deleteMany({ where: { userId: { in: usuarios } } });
  await prisma.establishment.deleteMany({ where: { id: m.filial } });
  await prisma.user.deleteMany({ where: { id: { in: usuarios } } });
  // A empresa apagada leva a escala e a versão dela: a chave da versão não trava a cascata.
  await prisma.organization.delete({ where: { id: outraOrg } });
  expect(await prisma.scheduleVersion.count({ where: { scheduleId: m.escalaFora } })).toBe(0);
});

describe("a conferência na publicação [5x2-4A]", () => {
  it("limite vazio impede; preenchido, sai da lista", async () => {
    const c = await conferir(m.escalaCaixa);
    expect(tipos(c)).toEqual({ impede: ["LIMITE_VAZIO"], libera: [] });
    expect(c.impede[0].itens[0].mensagem).toContain("Dias seguidos de trabalho, Domingos trabalhados seguidos, Minutos na semana, Descanso entre jornadas e Descanso semanal");
    await limites({ ...LIMITES, minWeeklyRestMinutes: null });
    expect((await conferir(m.escalaCaixa)).impede[0].itens[0].mensagem).toBe("Preencha em Padrões e regras: Descanso semanal.");
    const r = await publicar(m.escalaCaixa);
    expect([r.status, r.body.motivo]).toEqual([409, "IMPEDIDA"]);
    await limites(LIMITES);
    expect(tipos(await conferir(m.escalaCaixa))).toEqual({ impede: [], libera: [] });
  });

  it("AC-09/AC-10: sem responsável nas escalas publicadas, nem o RH libera com justificativa", async () => {
    const c = await conferir(m.escalaLoja);
    expect(c.impede.map((g) => [g.tipo, g.itens.map((i) => i.mensagem)])).toEqual([
      ["SEM_RESPONSAVEL", ["Nenhuma pessoa autorizada a responder pela loja está nesta escala nem nas publicadas do mês."]],
    ]);
    // O rascunho do Caixa, com a Ana, não conta: a mensagem diz qual publicar antes.
    expect(c.avisos).toEqual([expect.stringContaining("Caixa (tem quem responda pela loja)")]);
    const antes = await estado(m.escalaLoja);
    const r = await publicar(m.escalaLoja, { justificativa: MOTIVO, assinatura: c.assinatura });
    expect([r.status, r.body.motivo, r.body.conferencia.impede[0].tipo]).toEqual([409, "IMPEDIDA", "SEM_RESPONSAVEL"]);
    expect(await estado(m.escalaLoja)).toEqual(antes);
  });

  it("nada apontado publica sem motivo e guarda a versão 1; o outro setor passa a ter responsável", async () => {
    const r = await publicar(m.escalaCaixa);
    expect(r.body).toEqual({ situacao: "PUBLISHED", aviso: null, avisados: 0, versao: 1 });
    const v = await prisma.scheduleVersion.findFirstOrThrow({ where: { scheduleId: m.escalaCaixa } });
    expect(v).toMatchObject({ organizationId: ORG_ID, number: 1, released: [], justification: null, approvedById: rhId, publishedById: rhId });
    expect((await api.get(`/escalas/${m.escalaCaixa}/conferencia`)).status).toBe(409);
    const loja = await conferir(m.escalaLoja);
    expect(tipos(loja)).toEqual({ impede: [], libera: [] });
    expect(loja.avisos).toEqual([]);
  });

  it("o motivo escrito sem nada a liberar não fica guardado", async () => {
    expect((await api.post(`/escalas/${m.escalaCaixa}/rascunho`, {})).status).toBe(200);
    const { assinatura } = await conferir(m.escalaCaixa);
    expect((await publicar(m.escalaCaixa, { justificativa: MOTIVO, assinatura })).body.versao).toBe(2);
    expect((await prisma.scheduleVersion.findFirstOrThrow({ where: { scheduleId: m.escalaCaixa, number: 2 } })).justification).toBeNull();
  });

  it("férias aprovadas depois de gerar impedem; gerar de novo resolve", async () => {
    const ferias = await prisma.leaveRequest.create({
      data: { organizationId: ORG_ID, userId: m.ruiUser, establishmentId: m.filial, kind: "VACATION", startDate: d("2027-06-07"), endDate: d("2027-06-09"), days: 3, status: "APPROVED" },
    });
    const c = await conferir(m.escalaLoja);
    expect(c.impede.map((g) => [g.tipo, g.itens])).toEqual([["AUSENTE_TRABALHANDO", [{ pessoa: "Rui Conferido", dia: null, mensagem: "Ausência aprovada e dia de trabalho na escala: 07/06 a 09/06." }]]]);
    expect(JSON.stringify(c)).not.toMatch(/férias|VACATION/i);
    expect((await api.post(`/escalas/${m.escalaLoja}/gerar-de-novo`, {})).status).toBe(200);
    expect(tipos(await conferir(m.escalaLoja)).impede).toEqual([]);
    expect(ferias.id).toBeTruthy();
  });

  it("a folga tirada à mão impede, e devolvida à mão libera", async () => {
    await editar(m.escalaLoja, celula(m.rui, "2027-06-19", "WORK"));
    const c = await conferir(m.escalaLoja);
    expect(c.impede.find((g) => g.tipo === "SEMANA_SEM_FOLGAS")!.itens).toEqual([{ pessoa: "Rui Conferido", dia: "2027-06-13", mensagem: "Semana de 13/06: 6 dias de trabalho." }]);
    await editar(m.escalaLoja, celula(m.rui, "2027-06-19", "OFF", false));
    expect(tipos(await conferir(m.escalaLoja)).impede).toEqual([]);
  });

  it("a ficha mudada hoje vale sem gerar de novo", async () => {
    const carga = (weeklyMinutes: number | null) => prisma.scheduleProfile.update({ where: { profileId: m.rui }, data: { weeklyMinutes } });
    await carga(2519);
    expect(tipos(await conferir(m.escalaLoja)).impede).toEqual(["CARGA_SEMANAL"]);
    await carga(null);
    expect(tipos(await conferir(m.escalaLoja))).toEqual({ impede: [], libera: ["SEM_CARGA"] });
    await carga(2520);
  });

  it("a virada do mês olha a escala vizinha publicada, e só ela", async () => {
    const r = await api.post("/escalas", { filial: m.filial, setor: m.setorLoja, mes: "2027-07", geracao: "5X2", pessoas: [{ id: m.rui, defasagem: null }], trabalha_feriado: true });
    const julho = r.body.escala.id as string;
    await prisma.scheduleAssignment.update({ where: { scheduleId_profileId_day: { scheduleId: julho, profileId: m.rui, day: d("2027-07-01") } }, data: { startTime: "00:00", endTime: "05:00" } });
    expect(tipos(await conferir(m.escalaLoja)).impede).toEqual([]);
    await prisma.schedule.update({ where: { id: julho }, data: { status: "PUBLISHED" } });
    expect((await conferir(m.escalaLoja)).impede.map((g) => [g.tipo, g.itens[0].dia])).toEqual([["DESCANSO_ENTRE_JORNADAS", "2027-07-01"]]);
    await prisma.schedule.delete({ where: { id: julho } });
  });
});

describe("a justificativa vale para a lista vista [5x2-4A]", () => {
  const minimo = (minimum: number) => prisma.coverageMinimum.updateMany({ where: { bandId: m.faixa }, data: { minimum } });

  it("sem motivo, 409 com a lista; com a lista velha, 409 com a nova; nada é gravado", async () => {
    await minimo(2);
    const vista = await conferir(m.escalaLoja);
    expect(tipos(vista)).toEqual({ impede: [], libera: ["FALTA_NA_FAIXA"] });
    expect(vista.libera[0].itens[0].mensagem).toBe("01/06, Manhã, Operador de caixa (Caixa): falta 1 das 09:00 às 11:00.");
    const antes = await estado(m.escalaLoja);
    for (const corpo of [{}, { assinatura: vista.assinatura }]) {
      const sem = await publicar(m.escalaLoja, corpo);
      expect([sem.status, sem.body.motivo, sem.body.conferencia]).toEqual([409, "JUSTIFICAR", vista]);
    }
    await minimo(3);
    const velha = await publicar(m.escalaLoja, { justificativa: MOTIVO, assinatura: vista.assinatura });
    expect([velha.status, velha.body.motivo]).toEqual([409, "LISTA_MUDOU"]);
    expect(velha.body.conferencia.libera[0].itens[0].mensagem).toContain("faltam 2");
    expect(await estado(m.escalaLoja)).toEqual(antes);
  });

  it("com o motivo e a lista de agora, publica; a versão e a auditoria guardam os dois", async () => {
    const c = await conferir(m.escalaLoja);
    const r = await publicar(m.escalaLoja, { justificativa: `  ${MOTIVO}  `, assinatura: c.assinatura });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const v = await prisma.scheduleVersion.findFirstOrThrow({ where: { scheduleId: m.escalaLoja } });
    expect(v).toMatchObject({ number: 1, justification: MOTIVO, released: c.libera });
    const evento = await prisma.auditEvent.findFirstOrThrow({ where: { entityId: m.escalaLoja, action: "SCHEDULE_PUBLISHED" } });
    expect(evento.after).toEqual({ situacao: "PUBLISHED", mural: false, aviso: null, versao: 1, liberados: { FALTA_NA_FAIXA: c.libera[0].itens.length }, justificativa: MOTIVO, aprovada_por: rhId });
    expect(evento.before).toEqual({ situacao: "DRAFT" });
    await minimo(1);
  });
});

describe("as versões [5x2-4A]", () => {
  const abrir = async (n: number | string, escala = m.escalaLoja) => api.get(`/escalas/${escala}/versoes/${n}`);

  it("a lista vem da mais nova para a mais antiga, sem o conteúdo; a aberta traz a grade daquele dia", async () => {
    const lista = (await api.get(`/escalas/${m.escalaCaixa}/versoes`)).body.versoes;
    expect(lista.map((v: { numero: number }) => v.numero)).toEqual([2, 1]);
    expect(Object.keys(lista[0]).sort()).toEqual(["aprovada_por", "justificativa", "liberados", "numero", "publicada_em", "publicada_por"]);
    const { versao } = (await abrir(1)).body;
    const rh = (await prisma.user.findUniqueOrThrow({ where: { id: rhId } })).name;
    expect(versao).toMatchObject({ numero: 1, justificativa: MOTIVO, aprovada_por: rh, publicada_por: rh });
    const c = versao.conteudo;
    expect(c).toMatchObject({
      mes: MES,
      filial: { id: m.filial },
      setor: { id: m.setorLoja, name: "Loja" },
      pessoas: [{ id: m.rui, nome: "Rui Conferido", funcao: "Repositor", turno: { nome: "T1", entrada: "08:00", saida: "17:24" }, carga_semanal: 2520 }],
      limites: { max_dias_seguidos: 6, max_domingos_seguidos: 2, max_minutos_na_semana: 2640, descanso_entre_jornadas: 660, descanso_semanal: 1440 },
      faixas: [{ nome: "Manhã", inicio: "09:00", fim: "11:00", dias_da_semana: [1, 2, 3, 4, 5], minimos: [{ funcao: "Operador de caixa", setor: "Caixa", minimo: 3 }] }],
    });
    expect(c.dias).toHaveLength(30);
    expect(c.celulas).toHaveLength(30);
    expect(c.celulas.find((x: { dia: string }) => x.dia === "2027-06-10")).toEqual({ pessoa: m.rui, dia: "2027-06-10", tipo: "WORK", inicio: "08:00", fim: "17:24", intervalo: 60, almoco: "12:00" });
  });

  it("afastamento é só o dia ausente, sem tipo nem observação", async () => {
    const { conteudo } = (await abrir(1)).body.versao;
    expect(conteudo.celulas.find((x: { dia: string }) => x.dia === "2027-06-08")).toEqual({ pessoa: m.rui, dia: "2027-06-08", tipo: "LEAVE", inicio: null, fim: null, intervalo: null, almoco: null });
    expect(JSON.stringify(conteudo)).not.toMatch(/VACATION|férias|observacao|afastamento/i);
  });

  it("não muda quando a ficha, os limites, a faixa ou a grade mudam depois", async () => {
    const antes = (await abrir(1)).text;
    await prisma.user.update({ where: { id: m.ruiUser }, data: { name: "Rui Outro Nome" } });
    await prisma.scheduleProfile.update({ where: { profileId: m.rui }, data: { shiftId: null } });
    await limites({ ...LIMITES, maxConsecutiveWorkDays: 5 });
    await prisma.coverageBand.update({ where: { id: m.faixa }, data: { name: "Outra" } });
    expect((await api.post(`/escalas/${m.escalaLoja}/rascunho`, {})).status).toBe(200);
    await editar(m.escalaLoja, celula(m.rui, "2027-06-10", "OFF", false));
    expect((await abrir(1)).text).toBe(antes);
  });

  it("publicar de novo cria a versão 2 e deixa a 1; o observado na célula não entra", async () => {
    await editar(m.escalaLoja, { ...celula(m.rui, "2027-06-11", "WORK"), observacao: "segredo da célula" } as never);
    const c = await conferir(m.escalaLoja);
    expect(c.impede).toEqual([]);
    const r = await publicar(m.escalaLoja, c.libera.length ? { justificativa: MOTIVO, assinatura: c.assinatura } : {});
    expect(r.body.versao, JSON.stringify(r.body)).toBe(2);
    expect((await abrir(2)).text).not.toContain("segredo");
    expect((await abrir(2)).body.versao.conteudo.pessoas[0].nome).toBe("Rui Outro Nome");
    expect((await api.get(`/escalas/${m.escalaLoja}`)).body.escala.versoes).toBe(2);
  });

  it("escala com versão não é excluída, nem em rascunho; sem versão, é", async () => {
    expect((await api.post(`/escalas/${m.escalaLoja}/rascunho`, {})).status).toBe(200);
    const r = await api.del(`/escalas/${m.escalaLoja}`);
    expect([r.status, r.body.message]).toEqual([409, "Esta escala já foi publicada e tem versão guardada: ela não pode ser excluída."]);
    expect((await estado(m.escalaLoja)).versoes).toBe(2);
    const nova = (await api.post("/escalas", { filial: m.filial, setor: m.setorLoja, mes: "2027-08", geracao: "5X2", pessoas: [{ id: m.rui, defasagem: null }], trabalha_feriado: true })).body.escala.id;
    expect((await api.del(`/escalas/${nova}`)).status).toBe(200);
  });

  it("escala de outra empresa, versão que não existe e número inválido dão 404", async () => {
    for (const url of [`/escalas/${m.escalaFora}/conferencia`, `/escalas/${m.escalaFora}/versoes`, `/escalas/${m.escalaFora}/versoes/1`, `/escalas/${m.escalaLoja}/versoes/3`, `/escalas/${m.escalaLoja}/versoes/0`, `/escalas/${m.escalaLoja}/versoes/1.0`, `/escalas/${m.escalaLoja}/versoes/abc`]) {
      expect((await api.get(url)).status, url).toBe(404);
    }
  });

  it("duas publicações ao mesmo tempo dão 200 e 409, e uma versão só", async () => {
    const c = await conferir(m.escalaLoja);
    const corpo = c.libera.length ? { justificativa: MOTIVO, assinatura: c.assinatura } : {};
    const r = await Promise.all([publicar(m.escalaLoja, corpo), publicar(m.escalaLoja, corpo)]);
    expect(r.map((x) => x.status).sort()).toEqual([200, 409]);
    expect((await estado(m.escalaLoja)).versoes).toBe(3);
  });

  it("os dias depois do desligamento não contam nem entram na versão", async () => {
    expect((await api.post(`/escalas/${m.escalaLoja}/rascunho`, {})).status).toBe(200);
    // Sem horário no dia 28: impediria, se o dia contasse.
    await editar(m.escalaLoja, celula(m.rui, "2027-06-28", "WORK", false));
    expect(tipos(await conferir(m.escalaLoja)).impede).toEqual(["DIA_SEM_HORARIO"]);
    await prisma.employeeProfile.update({ where: { id: m.rui }, data: { dismissedAt: d("2027-06-20") } });
    const c = await conferir(m.escalaLoja);
    expect(c.impede).toEqual([]);
    const r = await publicar(m.escalaLoja, c.libera.length ? { justificativa: MOTIVO, assinatura: c.assinatura } : {});
    expect(r.body.versao, JSON.stringify(r.body)).toBe(4);
    const { celulas } = (await abrir(4)).body.versao.conteudo;
    expect(celulas.map((x: { dia: string }) => x.dia).sort().at(-1)).toBe("2027-06-20");
  });
});
