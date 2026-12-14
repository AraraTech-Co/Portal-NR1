import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Express } from "express";
import request from "supertest";
import { createApp } from "../../src/app";
import prisma from "../../src/model/prisma";
import matriz from "../../config/module-access.json";
import { announcementAudience } from "../../src/helper/announcement-audience";

/**
 * Escala publicada (fase 2, fatia 2), pelas rotas de verdade: publicar com e
 * sem aviso no mural, o aviso igual ao do `POST /api/announcements`, a
 * publicada só leitura, o [E3] na leitura, na impressão e no corpo do aviso,
 * voltar para rascunho retirando o aviso, duplicar continuando o ciclo e o
 * "lido por N de M". Nenhuma tabela existente além das do mural é gravada.
 * [F2-2] [E3] [P1] [P2] [P4]
 *
 * Exige a organização do `scripts/seed-teste-org.ts`: a filial
 * `…0011` é a do colaborador, do RH e do supervisor de teste. As fichas
 * criadas aqui não têm acesso ao portal e não entram no público do aviso.
 */
const ORG_ID = "aaaaaaaa-0001-4000-8000-000000000001";
const EST = "aaaaaaaa-0001-4000-8000-000000000011";
const SENHA = "teste1234";
const MODULO = "ferramenta_escala";
const E = "/api/ferramentas/escala";
const MES = "2027-03";
const as = (t: string) => ({ Authorization: `Bearer ${t}` });
const dia = (s: string) => new Date(`${s}T00:00:00Z`);
const NAO_EXISTE = "00000000-0000-4000-8000-000000000000";
const PUBLICADA = "A escala está publicada. Volte para rascunho para mudar.";
const MOTIVO = "A escala voltou para rascunho para ajustes.";

let app: Express;
const token: Record<string, string> = {};
const uid: Record<string, string> = {};
let outraOrg: string;
let padrao6x1: string;
const criados = { usuarios: [] as string[], avisos: new Set<string>() };
const m = {} as { ana: string; anaUser: string; bruno: string; colaborador: string; escalaFora: string };

async function entrar(login: string) {
  const res = await request(app).post("/api/auth").send({ login, password: SENHA });
  expect(res.status, `login de ${login}`).toBe(200);
  return res.body.token as string;
}

async function usuario(nome: string) {
  const u = await prisma.user.create({
    data: { login: `f22.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`, name: nome, passwordHash: "x" },
  });
  criados.usuarios.push(u.id);
  return u.id;
}

async function contratar(ligado: boolean) {
  if (ligado) {
    await prisma.organizationModule.upsert({
      where: { organizationId_moduleId: { organizationId: ORG_ID, moduleId: MODULO } },
      create: { organizationId: ORG_ID, moduleId: MODULO, enabledById: uid.master },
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
  del: (url: string, quem = "rh") => request(app).delete(`${E}${url}`).set(as(token[quem])),
};

async function escala(body: Record<string, unknown> = {}) {
  const res = await api.post("/escalas", {
    mes: MES,
    filial: EST,
    padrao: padrao6x1,
    trabalha_feriado: false,
    pessoas: [{ id: m.colaborador, defasagem: 0 }, { id: m.ana, defasagem: 3 }, { id: m.bruno }],
    ...body,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.escala.id as string;
}

/** Lê a conferência e, quando há o que liberar, publica com o motivo, como a tela. [5x2-4A] */
async function publicar(id: string, mural = true, quem = "rh") {
  const lida = (await api.get(`/escalas/${id}/conferencia`, quem)).body.conferencia;
  const motivo = lida?.libera.length ? { justificativa: "Loja de teste, sem faixas.", assinatura: lida.assinatura } : {};
  const res = await api.post(`/escalas/${id}/publicar`, { mural, ...motivo }, quem);
  if (res.body?.aviso) criados.avisos.add(res.body.aviso);
  return res;
}

type Celula = { pessoa: string; dia: string; tipo: string; observacao: string | null; manual: boolean; afastamento?: string };
type Vista = {
  situacao: string;
  copiada_de: string | null;
  publicada_em?: string;
  publicada_por?: string | null;
  aviso?: { id: string; retirado: boolean; corrigido: boolean; lidos: number; pessoas: number } | null;
  celulas: Celula[];
  padrao: unknown;
  trabalha_feriado: boolean;
  cobertura_minima: number | null;
};
const ver = async (id: string, para?: string) => {
  const res = await api.get(`/escalas/${id}${para ? `?para=${para}` : ""}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body.escala as Vista;
};

/** As células gravadas, na ordem, para comparar byte a byte. */
const celulasGravadas = async (id: string) =>
  JSON.stringify(await prisma.scheduleAssignment.findMany({ where: { scheduleId: id }, orderBy: [{ profileId: "asc" }, { day: "asc" }] }));

/** As tabelas que esta fatia só lê. */
async function contagensExistentes() {
  const [holiday, leave, profile, establishment, sector, jobRole, membership, perfilMaisNovo] = await Promise.all([
    prisma.holiday.count(),
    prisma.leaveRequest.count(),
    prisma.employeeProfile.count(),
    prisma.establishment.count(),
    prisma.sector.count(),
    prisma.jobRole.count(),
    prisma.membership.count(),
    prisma.employeeProfile.aggregate({ _max: { updatedAt: true } }),
  ]);
  return { holiday, leave, profile, establishment, sector, jobRole, membership, perfilMaisNovo: perfilMaisNovo._max.updatedAt?.toISOString() };
}

/** As linhas que o mural grava, para contar o que cada ação acrescenta. */
async function linhasDoMural() {
  const [announcement, estab, notification, read] = await Promise.all([
    prisma.announcement.count({ where: { organizationId: ORG_ID } }),
    prisma.announcementEstablishment.count({ where: { announcement: { organizationId: ORG_ID } } }),
    prisma.notification.count({ where: { organizationId: ORG_ID } }),
    prisma.announcementRead.count({ where: { announcement: { organizationId: ORG_ID } } }),
  ]);
  return { announcement, estab, notification, read };
}

async function limparAvisos() {
  const ids = [...criados.avisos];
  await prisma.notification.deleteMany({ where: { entityType: "Announcement", entityId: { in: ids } } });
  await prisma.auditEvent.deleteMany({ where: { entityType: "Announcement", entityId: { in: ids } } });
  await prisma.announcement.deleteMany({ where: { id: { in: ids } } });
  criados.avisos.clear();
}

async function limparEscalas() {
  const escalas = await prisma.schedule.findMany({ where: { organizationId: ORG_ID }, select: { id: true, announcementId: true } });
  for (const e of escalas) if (e.announcementId) criados.avisos.add(e.announcementId);
  await prisma.auditEvent.deleteMany({ where: { entityType: "Schedule", entityId: { in: escalas.map((e) => e.id) } } });
  await prisma.scheduleVersion.deleteMany({ where: { organizationId: ORG_ID } });
  await prisma.schedule.deleteMany({ where: { organizationId: ORG_ID } });
  await limparAvisos();
}

beforeAll(async () => {
  app = createApp();
  for (const [papel, login] of Object.entries({
    master: "teste.master",
    rh: "teste.rh",
    colaborador: "teste.colaborador",
    supervisor: "teste.supervisor",
  })) {
    token[papel] = await entrar(login);
    uid[papel] = (await prisma.user.findFirstOrThrow({ where: { login } })).id;
  }
  m.colaborador = (await prisma.employeeProfile.findFirstOrThrow({ where: { organizationId: ORG_ID, userId: uid.colaborador, establishmentId: EST } })).id;
  m.anaUser = await usuario("Ana Publicada");
  m.ana = (await prisma.employeeProfile.create({ data: { organizationId: ORG_ID, userId: m.anaUser, establishmentId: EST } })).id;
  m.bruno = (await prisma.employeeProfile.create({ data: { organizationId: ORG_ID, userId: await usuario("Bruno Publicado"), establishmentId: EST } })).id;
  // Férias aprovadas da Ana: no rascunho a grade diz "Férias"; na publicada, só "Ausente". [E3]
  await prisma.leaveRequest.create({
    data: { organizationId: ORG_ID, userId: m.anaUser, establishmentId: EST, kind: "VACATION", startDate: dia("2027-03-15"), endDate: dia("2027-03-17"), days: 3, status: "APPROVED" },
  });
  outraOrg = (await prisma.organization.create({ data: { name: `Outra F2-2 ${Date.now()}` } })).id;
  const filialFora = await prisma.establishment.create({ data: { organizationId: outraOrg, name: `Fora ${Date.now()}` } });
  m.escalaFora = (
    await prisma.schedule.create({
      data: {
        organizationId: outraOrg,
        establishmentId: filialFora.id,
        month: MES,
        patternSnapshot: { nome: "Fora", tipo: "WEEKLY", diasDaSemana: [1], ciclo: null, minutosPorDia: null },
        worksHolidays: false,
        slot: `${filialFora.id}:*:${MES}`,
        createdById: uid.master,
      },
    })
  ).id;
  await contratar(true);
  const p = await api.post("/padroes", { nome: "6x1", tipo: "CYCLE", ciclo: "TTTTTTF", minutos_por_dia: 440 });
  expect(p.status).toBe(201);
  padrao6x1 = p.body.padrao.id;
});

beforeEach(async () => {
  await limparEscalas();
});

afterAll(async () => {
  await limparEscalas();
  const padroes = await prisma.shiftPattern.findMany({ where: { organizationId: ORG_ID }, select: { id: true } });
  await prisma.auditEvent.deleteMany({ where: { entityId: { in: padroes.map((x) => x.id) } } });
  await prisma.shiftPattern.deleteMany({ where: { organizationId: ORG_ID } });
  await prisma.leaveRequest.deleteMany({ where: { userId: { in: criados.usuarios } } });
  await contratar(false);
  await prisma.employeeProfile.deleteMany({ where: { userId: { in: criados.usuarios } } });
  await prisma.user.deleteMany({ where: { id: { in: criados.usuarios } } });
  await prisma.organization.delete({ where: { id: outraOrg } });
});

describe("publicar [F2-2] [P1] [P4]", () => {
  it("com mural: a escala fica publicada e o aviso vai só ao público da filial, com auditoria", async () => {
    const id = await escala();
    const existentes = await contagensExistentes();
    const antes = await linhasDoMural();
    const res = await publicar(id);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const publico = (await announcementAudience(ORG_ID, [EST])).filter((u) => u !== uid.rh);
    expect(publico.length).toBeGreaterThan(0);
    expect(res.body).toEqual({ situacao: "PUBLISHED", aviso: expect.any(String), avisados: publico.length, versao: 1 });

    const aviso = await prisma.announcement.findUniqueOrThrow({ where: { id: res.body.aviso }, include: { establishments: true } });
    expect([aviso.organizationId, aviso.kind, aviso.title, aviso.publishedById]).toEqual([ORG_ID, "NOTICE", `Escala de março de 2027 — ${(await prisma.establishment.findUniqueOrThrow({ where: { id: EST } })).name}`, uid.rh]);
    expect(aviso.establishments.map((x) => x.establishmentId)).toEqual([EST]);
    const notificados = await prisma.notification.findMany({ where: { entityType: "Announcement", entityId: aviso.id } });
    expect(notificados.map((n) => n.userId).sort()).toEqual([...publico].sort());
    expect(await linhasDoMural()).toEqual({ ...antes, announcement: antes.announcement + 1, estab: antes.estab + 1, notification: antes.notification + publico.length });

    const e = await prisma.schedule.findUniqueOrThrow({ where: { id } });
    expect([e.status, e.publishedById, e.announcementId, e.publishedAt !== null]).toEqual(["PUBLISHED", uid.rh, aviso.id, true]);
    const v = await ver(id);
    expect([v.situacao, v.publicada_por, v.aviso]).toEqual([
      "PUBLISHED",
      (await prisma.user.findUniqueOrThrow({ where: { id: uid.rh } })).name,
      { id: aviso.id, retirado: false, corrigido: false, lidos: 0, pessoas: 3 },
    ]);
    expect(await prisma.auditEvent.count({ where: { entityId: id, action: "SCHEDULE_PUBLISHED" } })).toBe(1);
    expect(await prisma.auditEvent.count({ where: { entityId: aviso.id, action: "announcement.create" } })).toBe(1);
    expect(await contagensExistentes()).toEqual(existentes);
  });

  it("sem mural: publicada, sem aviso nem notificação", async () => {
    const id = await escala();
    const antes = await linhasDoMural();
    const res = await publicar(id, false);
    expect(res.body).toEqual({ situacao: "PUBLISHED", aviso: null, avisados: 0, versao: 1 });
    expect(await linhasDoMural()).toEqual(antes);
    const v = await ver(id);
    expect([v.situacao, v.aviso]).toEqual(["PUBLISHED", null]);
  });

  it("[P4] escreve na escala mas não no mural: com mural, 403 sem gravar; sem mural, publica", async () => {
    const id = await escala();
    const linha = (matriz as Record<string, Record<string, string>>).rh;
    expect([linha.mural, linha[MODULO]]).toEqual(["write", "write"]);
    const antes = await linhasDoMural();
    try {
      linha.mural = "read";
      const negado = await publicar(id, true);
      expect(negado.status).toBe(403);
      expect((await prisma.schedule.findUniqueOrThrow({ where: { id } })).status).toBe("DRAFT");
      expect(await linhasDoMural()).toEqual(antes);
      const semMural = await publicar(id, false);
      expect([semMural.status, semMural.body.aviso]).toEqual([200, null]);
    } finally {
      linha.mural = "write";
    }
    expect(await linhasDoMural()).toEqual(antes);
    expect((await prisma.schedule.findUniqueOrThrow({ where: { id } })).status).toBe("PUBLISHED");
    // Controle: a matriz voltou e o RH publica no mural de novo.
    expect((await api.post(`/escalas/${id}/rascunho`, {})).status).toBe(200);
    expect((await publicar(id, true)).status).toBe(200);
  });

  it("[P1] o aviso da escala é igual, campo a campo, ao do POST /api/announcements com o mesmo texto", async () => {
    const id = await escala();
    const daEscala = await publicar(id);
    const a = await prisma.announcement.findUniqueOrThrow({ where: { id: daEscala.body.aviso } });
    const doMural = await request(app)
      .post("/api/announcements")
      .set(as(token.rh))
      .send({ kind: "NOTICE", title: a.title, body: a.body, establishment_ids: [EST] });
    expect(doMural.status, JSON.stringify(doMural.body)).toBe(201);
    criados.avisos.add(doMural.body.announcement.id);
    expect(doMural.body.notified).toBe(daEscala.body.avisados);
    const b = await prisma.announcement.findUniqueOrThrow({ where: { id: doMural.body.announcement.id } });

    const semIdNemData = (x: Record<string, unknown>) => {
      const { id: _id, createdAt: _c, updatedAt: _u, publishedAt: _p, ...resto } = x;
      return resto;
    };
    expect(semIdNemData(b)).toEqual(semIdNemData(a));
    const vinculos = async (aid: string) => (await prisma.announcementEstablishment.findMany({ where: { announcementId: aid } })).map((v) => v.establishmentId);
    expect(await vinculos(b.id)).toEqual(await vinculos(a.id));
    const notificacoes = async (aid: string) =>
      (await prisma.notification.findMany({ where: { entityType: "Announcement", entityId: aid }, orderBy: { userId: "asc" } })).map((n) => ({
        userId: n.userId,
        organizationId: n.organizationId,
        kind: n.kind,
        title: n.title,
        body: n.body,
        link: n.link?.replace(aid, "<id>"),
        entityType: n.entityType,
        readAt: n.readAt,
      }));
    const na = await notificacoes(a.id);
    expect(na.length).toBeGreaterThan(0);
    expect(na[0].link).toBe("/mural?open=<id>");
    expect(await notificacoes(b.id)).toEqual(na);
    const auditoria = async (aid: string) => {
      const x = await prisma.auditEvent.findFirstOrThrow({ where: { entityId: aid, action: "announcement.create" } });
      return { organizationId: x.organizationId, actorId: x.actorId, entityType: x.entityType, after: x.after };
    };
    expect(await auditoria(b.id)).toEqual(await auditoria(a.id));
  });

  it("publicar a publicada dá 409; duas ao mesmo tempo dão 200 e 409 com um aviso só (30 rodadas)", async () => {
    const id = await escala();
    expect((await publicar(id)).status).toBe(200);
    const deNovo = await publicar(id);
    expect([deNovo.status, deNovo.body.message]).toEqual([409, "A escala já está publicada."]);
    expect((await api.post(`/escalas/${id}/rascunho`, {})).status).toBe(200);
    for (let i = 0; i < 30; i++) {
      const antes = await prisma.announcement.count({ where: { organizationId: ORG_ID } });
      const r = await Promise.all([publicar(id), publicar(id)]);
      expect(r.map((x) => x.status).sort(), `rodada ${i}`).toEqual([200, 409]);
      expect(await prisma.announcement.count({ where: { organizationId: ORG_ID } }), `rodada ${i}`).toBe(antes + 1);
      expect((await api.post(`/escalas/${id}/rascunho`, {})).status).toBe(200);
    }
  });

  it("o aviso é a escala de quem fica: a pessoa desligada não entra no corpo", async () => {
    const id = await escala();
    await prisma.employeeProfile.update({ where: { id: m.bruno }, data: { dismissedAt: dia("2027-03-20") } });
    try {
      const aviso = (await publicar(id)).body.aviso as string;
      const corpo = (await prisma.announcement.findUniqueOrThrow({ where: { id: aviso } })).body;
      expect(corpo).toContain("**Ana Publicada**");
      expect(corpo).not.toContain("Bruno");
    } finally {
      await prisma.employeeProfile.update({ where: { id: m.bruno }, data: { dismissedAt: null } });
    }
  });

  it("filial arquivada: com mural, 400 sem gravar; sem mural, publica", async () => {
    const id = await escala();
    const antes = await linhasDoMural();
    await prisma.establishment.update({ where: { id: EST }, data: { archivedAt: new Date() } });
    try {
      const r = await publicar(id, true);
      expect([r.status, r.body.message]).toEqual([400, "A filial está arquivada: publique sem o aviso no mural."]);
      expect((await prisma.schedule.findUniqueOrThrow({ where: { id } })).status).toBe("DRAFT");
      expect((await publicar(id, false)).status).toBe(200);
    } finally {
      await prisma.establishment.update({ where: { id: EST }, data: { archivedAt: null } });
    }
    expect(await linhasDoMural()).toEqual(antes);
  });

  it("corpo inválido, escala de outra empresa e escala que não existe", async () => {
    const id = await escala();
    for (const ruim of [{}, { mural: "sim" }, { mural: true, extra: 1 }]) {
      expect((await api.post(`/escalas/${id}/publicar`, ruim)).status).toBe(400);
    }
    expect((await publicar(m.escalaFora)).status).toBe(404);
    expect((await publicar(NAO_EXISTE)).status).toBe(404);
    expect((await prisma.schedule.findUniqueOrThrow({ where: { id: m.escalaFora } })).status).toBe("DRAFT");
    expect((await prisma.schedule.findUniqueOrThrow({ where: { id } })).status).toBe("DRAFT");
  });
});

describe("[E3] [P2] o publicado não mostra tipo de afastamento nem observação", () => {
  it("leitura, impressão e corpo do aviso, com observação plantada em WORK, OFF e LEAVE", async () => {
    const id = await escala();
    const plantar = async (tipo: string, texto: string) => {
      const c = await prisma.scheduleAssignment.findFirstOrThrow({ where: { scheduleId: id, profileId: m.ana, type: tipo as "WORK" } });
      await prisma.scheduleAssignment.update({ where: { id: c.id }, data: { note: texto } });
    };
    await plantar("WORK", "SEGREDO-WORK");
    await plantar("OFF", "SEGREDO-OFF");
    await plantar("LEAVE", "SEGREDO-LEAVE licença médica");

    // No rascunho, o RH vê o tipo e as observações; a impressão não existe.
    const rascunho = await ver(id);
    expect(rascunho.celulas.filter((c) => c.tipo === "LEAVE").map((c) => c.afastamento)).toEqual(["Férias", "Férias", "Férias"]);
    expect(rascunho.celulas.filter((c) => c.observacao).length).toBe(3);
    const cedo = await api.get(`/escalas/${id}?para=impressao`);
    expect([cedo.status, cedo.body.message]).toEqual([409, "Publique a escala para imprimir."]);
    expect((await api.get(`/escalas/${id}?para=pdf`)).status).toBe(400);

    expect((await publicar(id)).status).toBe(200);
    const res = await api.get(`/escalas/${id}`);
    const texto = JSON.stringify(res.body);
    expect(texto).not.toContain("Férias");
    expect(texto).not.toContain("SEGREDO-LEAVE");
    expect(texto).not.toContain('"afastamento"');
    const v = res.body.escala as Vista;
    expect(v.celulas.filter((c) => c.tipo === "LEAVE").map((c) => c.observacao)).toEqual([null, null, null]);
    // A observação das outras células continua para o RH na tela.
    expect(v.celulas.filter((c) => c.observacao).map((c) => c.observacao).sort()).toEqual(["SEGREDO-OFF", "SEGREDO-WORK"]);

    const imp = await api.get(`/escalas/${id}?para=impressao`);
    expect(imp.status).toBe(200);
    const textoImp = JSON.stringify(imp.body);
    for (const proibido of ["SEGREDO", "Férias", '"afastamento"', '"alertas"', '"resumo"', '"regras"']) {
      expect(textoImp, proibido).not.toContain(proibido);
    }
    const celulas = imp.body.escala.celulas as Celula[];
    expect(celulas.length).toBe(v.celulas.length);
    expect(celulas.every((c) => c.observacao === null)).toBe(true);
    expect((await api.get(`/escalas/${id}?para=pdf`)).status).toBe(400);

    const aviso = await prisma.announcement.findUniqueOrThrow({ where: { id: (await prisma.schedule.findUniqueOrThrow({ where: { id } })).announcementId! } });
    for (const proibido of ["SEGREDO", "Férias", "licença"]) {
      expect(aviso.body, proibido).not.toContain(proibido);
    }
    expect(aviso.body).toContain("**Ana Publicada**: ");
    expect(aviso.body).toContain("ausente 15 a 17");
  });
});

describe("a publicada é só leitura [F2-2]", () => {
  it("editar célula, gerar de novo e excluir dão 409 e nada muda", async () => {
    const id = await escala();
    expect((await publicar(id)).status).toBe(200);
    const antes = await celulasGravadas(id);
    const linha = JSON.stringify(await prisma.schedule.findUniqueOrThrow({ where: { id } }));
    for (const r of [
      await api.patch(`/escalas/${id}/celulas`, { celulas: [{ pessoa: m.ana, dia: "2027-03-01", tipo: "OFF" }] }),
      await api.post(`/escalas/${id}/gerar-de-novo`, {}),
      await api.del(`/escalas/${id}`),
    ]) {
      expect([r.status, r.body.message]).toEqual([409, PUBLICADA]);
    }
    expect(await celulasGravadas(id)).toBe(antes);
    expect(JSON.stringify(await prisma.schedule.findUniqueOrThrow({ where: { id } }))).toBe(linha);
  });
});

describe("voltar para rascunho [F2-2] [P1]", () => {
  it("retira o aviso com o motivo, marca as notificações dele como lidas, e publicar de novo cria outro aviso", async () => {
    const id = await escala();
    const primeiro = (await publicar(id)).body.aviso as string;
    expect(await prisma.notification.count({ where: { entityId: primeiro, readAt: null } })).toBeGreaterThan(0);
    const existentes = await contagensExistentes();
    const res = await api.post(`/escalas/${id}/rascunho`, {});
    expect(res.body).toEqual({ situacao: "DRAFT", aviso_retirado: true });
    const a = await prisma.announcement.findUniqueOrThrow({ where: { id: primeiro } });
    expect([a.withdrawnAt !== null, a.withdrawnById, a.withdrawalReason]).toEqual([true, uid.rh, MOTIVO]);
    expect(await prisma.notification.count({ where: { entityId: primeiro, readAt: null } })).toBe(0);
    const e = await prisma.schedule.findUniqueOrThrow({ where: { id } });
    expect([e.status, e.announcementId, e.publishedAt, e.publishedById]).toEqual(["DRAFT", null, null, null]);
    expect(await prisma.auditEvent.count({ where: { entityId: id, action: "SCHEDULE_UNPUBLISHED" } })).toBe(1);
    expect(await prisma.auditEvent.count({ where: { entityId: primeiro, action: "announcement.withdraw" } })).toBe(1);
    expect(await contagensExistentes()).toEqual(existentes);
    // O rascunho volta a ser editável.
    expect((await api.patch(`/escalas/${id}/celulas`, { celulas: [{ pessoa: m.ana, dia: "2027-03-01", tipo: "OFF" }] })).status).toBe(200);
    const rascunhoDeNovo = await api.post(`/escalas/${id}/rascunho`, {});
    expect([rascunhoDeNovo.status, rascunhoDeNovo.body.message]).toEqual([409, "A escala já é um rascunho."]);

    const segundo = (await publicar(id)).body.aviso as string;
    expect(segundo).not.toBe(primeiro);
    expect((await prisma.announcement.findUniqueOrThrow({ where: { id: segundo } })).withdrawnAt).toBeNull();
  });

  it("o aviso já retirado pelo mural: a escala mostra isso, e voltar só desliga", async () => {
    const id = await escala();
    const aviso = (await publicar(id)).body.aviso as string;
    const retirar = await request(app).post(`/api/announcements/${aviso}/retirar`).set(as(token.rh)).send({ reason: "Texto errado." });
    expect(retirar.status, JSON.stringify(retirar.body)).toBe(200);
    expect((await ver(id)).aviso?.retirado).toBe(true);
    const res = await api.post(`/escalas/${id}/rascunho`, {});
    expect(res.body).toEqual({ situacao: "DRAFT", aviso_retirado: false });
    expect((await prisma.announcement.findUniqueOrThrow({ where: { id: aviso } })).withdrawalReason).toBe("Texto errado.");
    expect(await prisma.auditEvent.count({ where: { entityId: aviso, action: "announcement.withdraw" } })).toBe(1);
    expect((await prisma.schedule.findUniqueOrThrow({ where: { id } })).announcementId).toBeNull();
  });

  it("voltar ∥ editar célula, 30 rodadas: nenhuma edição fica gravada na publicada", async () => {
    const id = await escala();
    for (let i = 0; i < 30; i++) {
      expect((await publicar(id, false)).status, `rodada ${i}`).toBe(200);
      const d = `2027-03-${String((i % 28) + 1).padStart(2, "0")}`;
      const antes = await prisma.scheduleAssignment.findFirstOrThrow({ where: { scheduleId: id, profileId: m.bruno, day: dia(d) } });
      const novoTipo = antes.type === "COMP_OFF" ? "OFF" : "COMP_OFF";
      const [volta, edita] = await Promise.all([
        api.post(`/escalas/${id}/rascunho`, {}),
        api.patch(`/escalas/${id}/celulas`, { celulas: [{ pessoa: m.bruno, dia: d, tipo: novoTipo }] }),
      ]);
      expect(volta.status, `rodada ${i}`).toBe(200);
      expect([200, 409], `rodada ${i}`).toContain(edita.status);
      const depois = await prisma.scheduleAssignment.findFirstOrThrow({ where: { id: antes.id } });
      if (edita.status === 409) expect(JSON.stringify(depois), `rodada ${i}`).toBe(JSON.stringify(antes));
      else expect(depois.type, `rodada ${i}`).toBe(novoTipo);
      expect((await prisma.schedule.findUniqueOrThrow({ where: { id } })).status, `rodada ${i}`).toBe("DRAFT");
    }
  });
});

describe("duplicar [F2-2]", () => {
  const LETRA: Record<string, string> = { WORK: "T", OFF: "F", HOLIDAY: "T", HOLIDAY_WORKED: "T", COMP_OFF: "C", LEAVE: "." };
  const linhaDe = (celulas: Celula[], pessoa: string) =>
    celulas
      .filter((c) => c.pessoa === pessoa)
      .sort((a, b) => a.dia.localeCompare(b.dia))
      .map((c) => LETRA[c.tipo])
      .join("");

  // Março tem 31 dias: um ciclo de 7 que recomeçasse a cada mês sairia defasado em abril. Fevereiro de 2027 (28 dias) não pegaria isso.
  it("o 6x1 de março duplicado para abril continua o ciclo; padrão e feriado da origem; manuais não vêm", async () => {
    const mar = await escala({ mes: MES, trabalha_feriado: true, cobertura_minima: 2 });
    // Uma célula manual em março e o padrão desativado depois de gerar.
    expect((await api.patch(`/escalas/${mar}/celulas`, { celulas: [{ pessoa: m.bruno, dia: "2027-03-10", tipo: "COMP_OFF" }] })).status).toBe(200);
    expect((await api.patch(`/padroes/${padrao6x1}`, { ativo: false })).status).toBe(200);
    try {
      const existentes = await contagensExistentes();
      const res = await api.post(`/escalas/${mar}/duplicar`, {
        mes: "2027-04",
        pessoas: [{ id: m.colaborador, defasagem: 0 }, { id: m.ana, defasagem: 3 }, { id: m.bruno, defasagem: 2 }],
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      const abr = res.body.escala.id as string;
      const [vm, va] = [await ver(mar), await ver(abr)];
      expect([va.situacao, va.copiada_de, va.trabalha_feriado, va.cobertura_minima]).toEqual(["DRAFT", mar, true, 2]);
      expect(va.padrao).toEqual(vm.padrao);
      expect(vm.celulas.filter((c) => c.manual).length).toBe(1);
      expect(va.celulas.filter((c) => c.manual)).toEqual([]);
      // O ciclo de 7 continua na virada do mês, para cada pessoa, sem conta à mão: dia d igual a d − 7.
      for (const p of [m.colaborador, m.ana]) {
        const dois = linhaDe(vm.celulas, p) + linhaDe(va.celulas, p);
        expect(dois.length).toBe(31 + 30);
        for (let d = 7; d < dois.length; d++) {
          if (dois[d] === "." || dois[d - 7] === ".") continue;
          expect(dois[d], `pessoa ${p}, posição ${d}`).toBe(dois[d - 7]);
        }
      }
      const auditoria = await prisma.auditEvent.findFirstOrThrow({ where: { entityId: abr, action: "SCHEDULE_CREATED" } });
      expect((auditoria.after as { copiado_de?: string }).copiado_de).toBe(mar);
      expect(await contagensExistentes()).toEqual(existentes);

      // A vaga de abril já existe; o mês da origem não vale.
      const vaga = await api.post(`/escalas/${mar}/duplicar`, { mes: "2027-04", pessoas: [{ id: m.ana }] });
      expect(vaga.status).toBe(409);
      expect((await api.post(`/escalas/${mar}/duplicar`, { mes: MES, pessoas: [{ id: m.ana }] })).status).toBe(400);
      // A cobertura informada vale sobre a da origem.
      const mai = await api.post(`/escalas/${mar}/duplicar`, { mes: "2027-05", pessoas: [{ id: m.ana }], cobertura_minima: null });
      expect(mai.status).toBe(201);
      expect((await ver(mai.body.escala.id)).cobertura_minima).toBeNull();

      // Apagar a origem deixa a cópia sem origem.
      expect((await api.del(`/escalas/${mar}`)).status).toBe(200);
      expect((await prisma.schedule.findUniqueOrThrow({ where: { id: abr } })).copiedFromId).toBeNull();
    } finally {
      await api.patch(`/padroes/${padrao6x1}`, { ativo: true });
    }
  });

  it("origem de outra empresa, pessoa que deixou de ser candidata e corpo inválido não gravam nada", async () => {
    const fev = await escala({ mes: "2027-02" });
    const antes = await prisma.schedule.count({ where: { organizationId: ORG_ID } });
    expect((await api.post(`/escalas/${m.escalaFora}/duplicar`, { mes: "2027-04", pessoas: [{ id: m.ana }] })).status).toBe(404);
    expect((await api.post(`/escalas/${NAO_EXISTE}/duplicar`, { mes: "2027-04", pessoas: [{ id: m.ana }] })).status).toBe(404);
    await prisma.employeeProfile.update({ where: { id: m.bruno }, data: { dismissedAt: dia("2027-01-31") } });
    try {
      expect((await api.post(`/escalas/${fev}/duplicar`, { mes: MES, pessoas: [{ id: m.ana }, { id: m.bruno }] })).status).toBe(400);
    } finally {
      await prisma.employeeProfile.update({ where: { id: m.bruno }, data: { dismissedAt: null } });
    }
    for (const ruim of [{}, { mes: MES, pessoas: [] }, { mes: MES, pessoas: [{ id: m.ana, defasagem: 7 }] }, { mes: MES, pessoas: [{ id: m.ana }], padrao: padrao6x1 }]) {
      expect((await api.post(`/escalas/${fev}/duplicar`, ruim)).status, JSON.stringify(ruim)).toBe(400);
    }
    expect(await prisma.schedule.count({ where: { organizationId: ORG_ID } })).toBe(antes);
  });
});

describe("lido por N de M [F2-2]", () => {
  it("N conta só os membros que leram, inclusive pelo sino; M, os membros não desligados", async () => {
    const id = await escala();
    const aviso = (await publicar(id)).body.aviso as string;
    expect((await ver(id)).aviso).toMatchObject({ lidos: 0, pessoas: 3 });

    // O supervisor é do público, não da escala: ler não conta.
    const doSupervisor = await prisma.notification.findFirstOrThrow({ where: { userId: uid.supervisor, entityId: aviso } });
    expect((await request(app).post(`/api/notificacoes/${doSupervisor.id}/lida`).set(as(token.supervisor))).status).toBe(200);
    expect((await ver(id)).aviso).toMatchObject({ lidos: 0, pessoas: 3 });

    // O colaborador é membro: tocar o aviso no sino conta como lido no mural. [B2-3-A]
    const doColaborador = await prisma.notification.findFirstOrThrow({ where: { userId: uid.colaborador, entityId: aviso } });
    expect((await request(app).post(`/api/notificacoes/${doColaborador.id}/lida`).set(as(token.colaborador))).status).toBe(200);
    expect((await ver(id)).aviso).toMatchObject({ lidos: 1, pessoas: 3 });

    // Quem é desligado sai de M.
    await prisma.employeeProfile.update({ where: { id: m.bruno }, data: { dismissedAt: dia("2027-03-20") } });
    try {
      expect((await ver(id)).aviso).toMatchObject({ lidos: 1, pessoas: 2 });
    } finally {
      await prisma.employeeProfile.update({ where: { id: m.bruno }, data: { dismissedAt: null } });
    }
    await prisma.announcementRead.deleteMany({ where: { announcementId: aviso } });
  });
});
