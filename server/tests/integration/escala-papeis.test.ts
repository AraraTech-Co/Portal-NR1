import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import bcrypt from "bcryptjs";
import request from "supertest";
import type { Express } from "express";
import { AccountRole, Role, type ScheduleStatus } from "@prisma/client";
import { createApp } from "../../src/app";
import prisma from "../../src/model/prisma";
import { E, QUEM_ABRE } from "../fixtures/rotas-da-escala";

/**
 * Papéis por loja e o caminho da escala (fatia 5x2-4B), pelas rotas de
 * verdade: cada um nas suas lojas, o envio que trava a grade, a aprovação que
 * confere, a devolução com motivo e os avisos no sino. [5x2-4B]
 *
 * Empresa própria, criada e apagada aqui.
 */
const SUFIXO = Date.now().toString(36);
const SENHA = ["escala", "papeis", SUFIXO].join("-");
const MODULO = "ferramenta_escala";
const MES = "2027-09";
const MOTIVO = "Contratação em andamento para a vaga.";
const NAO_EXISTE = "00000000-0000-4000-8000-000000000000";
const as = (t: string) => ({ Authorization: `Bearer ${t}` });
const d = (s: string) => new Date(`${s}T00:00:00Z`);

let app: Express;
let orgId = "";
let contaId = "";
const usuarios: string[] = [];
const token: Record<string, string> = {};
const id: Record<string, string> = {};
const vinculo: Record<string, string> = {};
const m = {} as Record<"lojaA" | "lojaB" | "padrao" | "ana" | "anaUser" | "bia" | "beto", string>;

const chamar = (quem: string, metodo: string, url: string, body: unknown = {}) =>
  (request(app) as unknown as Record<string, (u: string) => request.Test>)[metodo](`${E}${url}`).set(as(token[quem])).send(metodo === "get" ? undefined : (body as object));
const ok = async (p: request.Test) => {
  const r = await p;
  expect([200, 201], `${r.status} ${JSON.stringify(r.body)}`).toContain(r.status);
  return r.body;
};

async function pessoa(chave: string, role: Role, gere: string[] = []) {
  const login = `ep.${chave}.${SUFIXO}`.toLowerCase();
  const user = await prisma.user.create({ data: { login, name: `EP ${chave}`, passwordHash: await bcrypt.hash(SENHA, 4), activatedAt: new Date() } });
  usuarios.push(user.id);
  id[chave] = user.id;
  const v = await prisma.membership.create({ data: { userId: user.id, organizationId: orgId, role } });
  vinculo[chave] = v.id;
  await prisma.accountMembership.create({ data: { accountId: contaId, userId: user.id, role: AccountRole.USER } });
  for (const loja of gere) await prisma.managedEstablishment.create({ data: { organizationId: orgId, membershipId: v.id, establishmentId: loja, createdById: user.id } });
  const res = await request(app).post("/api/auth").send({ login, password: SENHA });
  expect(res.status, `${chave}: ${JSON.stringify(res.body)}`).toBe(200);
  token[chave] = res.body.token;
}

async function colaborador(nome: string, loja: string, funcao: string) {
  const u = await prisma.user.create({ data: { login: `ep.c.${nome}.${SUFIXO}`.toLowerCase(), name: nome, passwordHash: "x" } });
  usuarios.push(u.id);
  const p = await prisma.employeeProfile.create({ data: { organizationId: orgId, userId: u.id, establishmentId: loja, jobRoleId: funcao } });
  return { ficha: p.id, user: u.id };
}

const criar = async (quem: string, loja: string, pessoas: string[], mes = MES) =>
  (await ok(chamar(quem, "post", "/escalas", { filial: loja, setor: null, mes, padrao: m.padrao, pessoas: pessoas.map((p) => ({ id: p, defasagem: null })), trabalha_feriado: true, cobertura_minima: null }))).escala.id as string;
const situacao = async (escala: string) => (await prisma.schedule.findUniqueOrThrow({ where: { id: escala } })).status;
const por = (escala: string, status: ScheduleStatus) => prisma.schedule.update({ where: { id: escala }, data: { status } });
const ver = async (quem: string, escala: string) => (await ok(chamar(quem, "get", `/escalas/${escala}`))).escala;
const conferir = async (quem: string, escala: string) => ok(chamar(quem, "get", `/escalas/${escala}/conferencia`));
/** Com a lista de agora e o motivo, quando ela pede um. */
const comMotivo = async (escala: string, motivo = MOTIVO) => {
  const { conferencia: c } = await conferir("rita", escala);
  expect(c.impede).toEqual([]);
  expect(c.libera.length).toBeGreaterThan(0);
  return { justificativa: motivo, assinatura: c.assinatura };
};
const avisos = (chave: string) =>
  prisma.notification.findMany({ where: { userId: id[chave], organizationId: orgId }, select: { kind: true, title: true, body: true, link: true, readAt: true }, orderBy: { createdAt: "asc" } });
const celula = (dia: string, tipo: string, observacao: string | null = null) => ({ celulas: [{ pessoa: m.ana, dia, tipo, inicio: null, fim: null, observacao }] });
const ferias = (inicio: string, fim: string) =>
  prisma.leaveRequest.create({ data: { organizationId: orgId, userId: m.anaUser, kind: "VACATION", status: "APPROVED", startDate: d(inicio), endDate: d(fim), days: 2 } });

beforeAll(async () => {
  app = createApp();
  orgId = (await prisma.organization.create({ data: { name: `EP ${SUFIXO}` } })).id;
  contaId = (await prisma.account.create({ data: { organizationId: orgId, name: `Conta EP ${SUFIXO}` } })).id;
  await prisma.organizationModule.create({ data: { organizationId: orgId, moduleId: MODULO, enabledById: "teste" } });
  const loja = async (nome: string) => {
    const l = (await prisma.establishment.create({ data: { organizationId: orgId, name: nome } })).id;
    const s = (await prisma.sector.create({ data: { organizationId: orgId, establishmentId: l, name: "Frente" } })).id;
    return { loja: l, funcao: (await prisma.jobRole.create({ data: { organizationId: orgId, sectorId: s, name: `Caixa ${nome}` } })).id };
  };
  const a = await loja("Loja A");
  const b = await loja("Loja B");
  m.lojaA = a.loja;
  m.lojaB = b.loja;
  const ana = await colaborador("Ana", a.loja, a.funcao);
  m.ana = ana.ficha;
  m.anaUser = ana.user;
  m.bia = (await colaborador("Bia", a.loja, a.funcao)).ficha;
  m.beto = (await colaborador("Beto", b.loja, b.funcao)).ficha;
  await pessoa("gil", Role.GERENTE, [a.loja]);
  await pessoa("gabi", Role.GERENTE, [b.loja]);
  await pessoa("solto", Role.GERENTE);
  await pessoa("geral", Role.GERENTE_GERAL);
  await pessoa("sup", Role.SUPERVISOR, [a.loja]);
  await pessoa("adm", Role.ADM_LOJA, [a.loja]);
  await pessoa("rita", Role.RH);
  await pessoa("dono", Role.OWNER);
  await pessoa("mia", Role.MASTER);
  await pessoa("sst", Role.SST);
  await pessoa("fis", Role.FISCAL);
  await pessoa("col", Role.COLABORADOR);
  m.padrao = (await ok(chamar("rita", "post", "/padroes", { nome: "Seg a sex", tipo: "WEEKLY", dias_da_semana: [1, 2, 3, 4, 5], minutos_por_dia: 480 }))).padrao.id;
});

const limparEscalas = async () => {
  await prisma.scheduleVersion.deleteMany({ where: { organizationId: orgId } });
  await prisma.schedule.deleteMany({ where: { organizationId: orgId } });
  await prisma.notification.deleteMany({ where: { organizationId: orgId } });
  await prisma.leaveRequest.deleteMany({ where: { organizationId: orgId } });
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
  await prisma.establishment.deleteMany({ where: { organizationId: orgId } });
  await prisma.account.deleteMany({ where: { id: contaId } });
  await prisma.organization.deleteMany({ where: { id: orgId } });
});

const PAPEL_DE: Record<string, string> = { mia: "master", dono: "owner", rita: "rh", geral: "gerente_geral", gil: "gerente", sup: "supervisor", adm: "adm_loja", sst: "sst", fis: "fiscal", col: "colaborador" };

describe("cada um no seu lugar [5x2-4B]", () => {
  it("todas as rotas da escala com todos os papéis: abre quem a tabela diz, e só", async () => {
    const erradas: string[] = [];
    for (const [rota, quem] of Object.entries(QUEM_ABRE)) {
      const [metodo, caminho] = rota.split(" ");
      for (const [chave, papel] of Object.entries(PAPEL_DE)) {
        const r = await chamar(chave, metodo, caminho.replace(/:[a-z]+/g, NAO_EXISTE));
        if ((r.status !== 403) !== quem.includes(papel)) erradas.push(`${papel} ${rota}: ${r.status}`);
      }
    }
    expect(erradas).toEqual([]);
    // "padroes/iniciais" grava sem corpo: uma vez por papel que abre. Fica só o padrão do teste.
    await prisma.shiftPattern.deleteMany({ where: { organizationId: orgId, id: { not: m.padrao } } });
  });

  it("o acesso diz o que o papel faz e em que lojas", async () => {
    const de = async (quem: string) => {
      const r = await ok(chamar(quem, "get", "/acesso"));
      return [r.montar, r.acompanhar, r.aprovar, r.regras, r.lojas.map((l: { name: string }) => l.name), r.sem_loja];
    };
    expect(await de("rita")).toEqual([true, true, true, true, ["Loja A", "Loja B"], false]);
    expect(await de("geral")).toEqual([true, true, false, false, ["Loja A", "Loja B"], false]);
    expect(await de("gil")).toEqual([true, true, false, false, ["Loja A"], false]);
    expect(await de("sup")).toEqual([false, true, false, false, ["Loja A"], false]);
    expect(await de("adm")).toEqual([false, false, false, false, ["Loja A"], false]);
    expect(await de("solto")).toEqual([true, true, false, false, [], true]);
  });

  it("a escala de outra loja não existe para o gerente, em nenhuma rota com id, e nada muda nela", async () => {
    const deB = await criar("gabi", m.lojaB, [m.beto]);
    // Com uma versão guardada, para o 404 dela vir da loja e não da falta de versão.
    await prisma.scheduleVersion.create({ data: { organizationId: orgId, scheduleId: deB, number: 1, content: {}, released: [], approvedById: id.rita, publishedById: id.rita } });
    expect((await chamar("gabi", "get", `/escalas/${deB}/versoes/1`)).status).toBe(200);
    const antes = await prisma.schedule.findUniqueOrThrow({ where: { id: deB }, include: { members: { include: { assignments: true } } } });
    const comId = Object.entries(QUEM_ABRE).filter(([r]) => r.includes("/escalas/:id"));
    expect(comId.length).toBeGreaterThan(14);
    for (const status of ["DRAFT", "IN_REVIEW", "PUBLISHED"] as const) {
      await por(deB, status);
      for (const [rota, quem] of comId) {
        const [metodo, caminho] = rota.split(" ");
        const url = caminho.replace(":id", deB).replace(":pessoa", m.beto).replace(":numero", "1");
        const corpos: Record<string, unknown> = {
          "/escalas/:id/celulas": { celulas: [{ pessoa: m.beto, dia: "2027-09-01", tipo: "OFF" }] },
          "/escalas/:id/pessoas": { pessoa: m.beto, entra_em: "2027-09-01", defasagem: null },
          "/escalas/:id/pessoas/:pessoa/saida": { sai_em: "2027-09-15" },
          "/escalas/:id/duplicar": { mes: "2027-10", pessoas: [{ id: m.beto }] },
        };
        for (const [chave, papel] of [["gil", "gerente"], ["sup", "supervisor"], ["adm", "adm_loja"], ["solto", "gerente"]]) {
          if (!quem.includes(papel)) continue;
          const r = await chamar(chave, metodo, url, corpos[caminho] ?? {});
          expect([r.status, r.body.message], `${chave} ${rota} ${status}`).toEqual([404, caminho.includes(":numero") ? "Versão não encontrada." : "Escala não encontrada."]);
        }
      }
    }
    await por(deB, "DRAFT");
    const depois = await prisma.schedule.findUniqueOrThrow({ where: { id: deB }, include: { members: { include: { assignments: true } } } });
    expect({ ...depois, updatedAt: null }).toEqual({ ...antes, updatedAt: null });
    expect(await prisma.schedule.count({ where: { organizationId: orgId } })).toBe(1);
  });

  it("a lista, as pessoas e a criação só na loja dele; o gerente geral, em todas", async () => {
    const deA = await criar("gil", m.lojaA, [m.ana]);
    const deB = await criar("geral", m.lojaB, [m.beto]);
    const lista = async (quem: string, filtro = "") => (await ok(chamar(quem, "get", `/escalas?mes=${MES}${filtro}`))).escalas.map((x: { id: string }) => x.id);
    expect(await lista("gil")).toEqual([deA]);
    expect(await lista("gil", `&filial=${m.lojaB}`)).toEqual([]);
    expect(await lista("solto")).toEqual([]);
    expect((await lista("geral")).sort()).toEqual([deA, deB].sort());
    expect((await chamar("gil", "get", `/pessoas?filial=${m.lojaA}`)).status).toBe(200);
    for (const quem of ["gil", "solto"]) {
      const p = await chamar(quem, "get", `/pessoas?filial=${m.lojaB}`);
      const c = await chamar(quem, "post", "/escalas", { filial: m.lojaB, setor: null, mes: "2027-11", padrao: m.padrao, pessoas: [{ id: m.beto, defasagem: null }], trabalha_feriado: true });
      expect([p.status, c.status, c.body.message], quem).toEqual([404, 404, "Filial não encontrada."]);
    }
    expect(await prisma.schedule.count({ where: { organizationId: orgId } })).toBe(2);
  });

  it("tirar a loja corta na sessão aberta, e devolver volta", async () => {
    const deA = await criar("gil", m.lojaA, [m.ana]);
    const linha = await prisma.managedEstablishment.findFirstOrThrow({ where: { membershipId: vinculo.gil } });
    await prisma.managedEstablishment.delete({ where: { id: linha.id } });
    try {
      expect((await chamar("gil", "get", `/escalas/${deA}`)).status).toBe(404);
      expect((await chamar("gil", "post", `/escalas/${deA}/enviar`)).status).toBe(404);
      expect((await ok(chamar("gil", "get", "/acesso"))).sem_loja).toBe(true);
    } finally {
      await prisma.managedEstablishment.create({ data: linha });
    }
    expect((await chamar("gil", "get", `/escalas/${deA}`)).status).toBe(200);
    expect(await situacao(deA)).toBe("DRAFT");
  });

  it("o ADM loja só vê a publicada, sem observação, alerta nem versão", async () => {
    await ferias("2027-09-06", "2027-09-07");
    const deA = await criar("rita", m.lojaA, [m.ana]);
    await ok(chamar("rita", "patch", `/escalas/${deA}/celulas`, celula("2027-09-01", "WORK", "chega depois da consulta")));
    // Um alerta de verdade na escala, para a lista vazia do ADM loja querer dizer alguma coisa.
    await prisma.schedule.update({ where: { id: deA }, data: { minCoverage: 5 } });
    for (const status of ["DRAFT", "IN_REVIEW", "APPROVED"] as const) {
      await por(deA, status);
      expect((await chamar("adm", "get", `/escalas/${deA}`)).status, status).toBe(404);
      expect((await ok(chamar("adm", "get", "/escalas"))).escalas, status).toEqual([]);
    }
    await por(deA, "DRAFT");
    await ok(chamar("rita", "post", `/escalas/${deA}/publicar`, { mural: false, ...(await comMotivo(deA)) }));
    const r = await chamar("adm", "get", `/escalas/${deA}`);
    expect(r.status).toBe(200);
    expect(r.body.escala).toMatchObject({ situacao: "PUBLISHED", alertas: [], versoes: 0, nao_conferido: { limites: [], sem_carga: [] }, pode: { editar: false, voltar: false, duplicar: false, acompanhar: false } });
    expect(r.body.escala.caminho).toBeUndefined();
    expect(r.text).not.toContain("consulta");
    expect(r.text).not.toContain("Férias");
    expect((await chamar("adm", "get", `/escalas/${deA}?para=impressao`)).status).toBe(200);
    // A mesma escala, para quem acompanha, traz a observação do dia de trabalho e a versão.
    const doSupervisor = await ver("sup", deA);
    expect([JSON.stringify(doSupervisor).includes("consulta"), doSupervisor.versoes, doSupervisor.alertas.length > 0]).toEqual([true, 1, true]);
  });
});

describe("o afastamento [5x2-4B]", () => {
  it("só a gestão central vê o tipo e a observação; os demais, só que está ausente", async () => {
    await ferias("2027-09-06", "2027-09-07");
    const deA = await criar("rita", m.lojaA, [m.ana]);
    await ok(chamar("rita", "patch", `/escalas/${deA}/celulas`, celula("2027-09-06", "LEAVE", "cirurgia")));
    const dela = async (quem: string) => {
      const e = await ver(quem, deA);
      return e.celulas.filter((c: { tipo: string }) => c.tipo === "LEAVE").map((c: { afastamento?: string; observacao: string | null }) => [c.afastamento, c.observacao]);
    };
    for (const quem of ["rita", "dono", "mia"]) expect(await dela(quem), quem).toEqual([["Férias", "cirurgia"], ["Férias", null]]);
    for (const quem of ["gil", "geral", "sup"]) {
      expect(await dela(quem), quem).toEqual([[undefined, null], [undefined, null]]);
      expect((await chamar(quem, "get", `/escalas/${deA}`)).text, quem).not.toMatch(/férias|cirurgia|VACATION/i);
    }
  });

  it("o gerente que salva o dia ausente não apaga a observação que não vê; ao trocar o tipo do dia, ela sai", async () => {
    await ferias("2027-09-06", "2027-09-07");
    const deA = await criar("rita", m.lojaA, [m.ana]);
    const nota = async () => (await prisma.scheduleAssignment.findFirstOrThrow({ where: { scheduleId: deA, profileId: m.ana, day: d("2027-09-06") } })).note;
    await ok(chamar("rita", "patch", `/escalas/${deA}/celulas`, celula("2027-09-06", "LEAVE", "cirurgia")));
    await ok(chamar("gil", "patch", `/escalas/${deA}/celulas`, celula("2027-09-06", "LEAVE")));
    expect(await nota()).toBe("cirurgia");
    await ok(chamar("rita", "patch", `/escalas/${deA}/celulas`, celula("2027-09-06", "LEAVE")));
    expect(await nota()).toBeNull();
    await ok(chamar("rita", "patch", `/escalas/${deA}/celulas`, celula("2027-09-06", "LEAVE", "cirurgia")));
    await ok(chamar("gil", "patch", `/escalas/${deA}/celulas`, celula("2027-09-06", "WORK")));
    expect(await nota()).toBeNull();
  });
});

describe("enviar, devolver, aprovar e publicar [5x2-4B]", () => {
  let e: string;
  beforeEach(async () => {
    e = await criar("gil", m.lojaA, [m.ana, m.bia]);
  });
  const passo = (quem: string, qual: string, body: unknown = {}) => chamar(quem, "post", `/escalas/${e}/${qual}`, body);

  it("enviar trava a grade para todos e avisa o RH; retirar destrava", async () => {
    expect((await ok(passo("gil", "enviar"))).situacao).toBe("IN_REVIEW");
    expect(await ver("rita", e)).toMatchObject({ situacao: "IN_REVIEW", caminho: { envio: { por: "EP gil" }, aprovacao: null, devolucao: null }, pode: { editar: false, aprovar: true, devolver: true, publicar: true } });
    const doRh = await avisos("rita");
    expect(doRh).toEqual([{ kind: "SCHEDULE_SUBMITTED", title: "Escala de setembro de 2027 — Loja A aguarda aprovação", body: "Enviada por EP gil.", link: `/escalas/${e}`, readAt: null }]);
    expect([(await avisos("dono")).length, (await avisos("gil")).length, (await avisos("gabi")).length]).toEqual([0, 0, 0]);

    const antes = await prisma.scheduleAssignment.findMany({ where: { scheduleId: e }, orderBy: { id: "asc" } });
    for (const quem of ["gil", "rita"]) {
      for (const [metodo, url, corpo] of [
        ["patch", `/escalas/${e}/celulas`, celula("2027-09-01", "OFF")],
        ["post", `/escalas/${e}/gerar-de-novo`, {}],
        ["post", `/escalas/${e}/pessoas`, { pessoa: m.bia, entra_em: "2027-09-01", defasagem: null }],
        ["delete", `/escalas/${e}/pessoas/${m.bia}`, {}],
        ["delete", `/escalas/${e}`, {}],
        ["post", `/escalas/${e}/enviar`, {}],
      ] as const) {
        const r = await chamar(quem, metodo, url, corpo);
        expect([r.status, r.body.message], `${quem} ${metodo} ${url}`).toEqual([409, expect.stringContaining("aguardando aprovação")]);
      }
    }
    expect(await prisma.scheduleAssignment.findMany({ where: { scheduleId: e }, orderBy: { id: "asc" } })).toEqual(antes);

    expect((await ok(passo("gil", "retirar-envio"))).situacao).toBe("DRAFT");
    expect(await prisma.schedule.findUniqueOrThrow({ where: { id: e } })).toMatchObject({ status: "DRAFT", submittedAt: null, submittedById: null });
    expect((await chamar("gil", "patch", `/escalas/${e}/celulas`, celula("2027-09-01", "OFF"))).status).toBe(200);
  });

  it("sem RH ativo na empresa, o aviso vai ao Dono", async () => {
    await prisma.membership.update({ where: { id: vinculo.rita }, data: { suspendedAt: new Date() } });
    try {
      await ok(passo("gil", "enviar"));
      expect([(await avisos("rita")).length, (await avisos("dono")).length, (await avisos("mia")).length]).toEqual([0, 1, 0]);
    } finally {
      await prisma.membership.update({ where: { id: vinculo.rita }, data: { suspendedAt: null } });
    }
  });

  it("o aviso só aparece no sino com o módulo contratado", async () => {
    await ok(passo("gil", "enviar"));
    const sino = async () => {
      const r = await request(app).get("/api/notificacoes").set(as(token.rita));
      expect(r.status).toBe(200);
      return [r.body.notifications.filter((n: { kind: string }) => n.kind === "SCHEDULE_SUBMITTED").length, r.body.unread];
    };
    expect(await sino()).toEqual([1, 1]);
    const contrato = await prisma.organizationModule.findFirstOrThrow({ where: { organizationId: orgId, moduleId: MODULO } });
    await prisma.organizationModule.delete({ where: { id: contrato.id } });
    try {
      expect(await sino()).toEqual([0, 0]);
    } finally {
      await prisma.organizationModule.create({ data: contrato });
    }
  });

  it("enviar aceita escala com ponto que impede; aprovar e publicar, não", async () => {
    await ferias("2027-09-06", "2027-09-07");
    expect((await conferir("gil", e)).conferencia.impede.map((g: { tipo: string }) => g.tipo)).toEqual(["AUSENTE_TRABALHANDO"]);
    await ok(passo("gil", "enviar"));
    for (const [qual, corpo] of [["aprovar", {}], ["publicar", { mural: false }]] as const) {
      const r = await passo("rita", qual, corpo);
      expect([r.status, r.body.motivo, r.body.conferencia.impede.length], qual).toEqual([409, "IMPEDIDA", 1]);
    }
    expect(await situacao(e)).toBe("IN_REVIEW");
    expect(await prisma.scheduleVersion.count({ where: { scheduleId: e } })).toBe(0);
  });

  it("gerente não aprova, não devolve, não publica e não volta para rascunho, em situação nenhuma", async () => {
    for (const status of ["DRAFT", "IN_REVIEW", "APPROVED", "PUBLISHED"] as const) {
      await por(e, status);
      for (const quem of ["gil", "geral", "sup"]) {
        for (const [qual, corpo] of [["aprovar", {}], ["devolver", { motivo: MOTIVO }], ["publicar", { mural: false, justificativa: MOTIVO, assinatura: "a".repeat(64) }], ["rascunho", {}]] as const) {
          const r = await passo(quem, qual, corpo);
          expect([r.status, r.body.message], `${quem} ${qual} ${status}`).toEqual([403, quem === "sup" ? "Você não tem permissão para este módulo." : "Só Master, Dono e RH aprovam, devolvem e publicam a escala."]);
        }
      }
      expect(await situacao(e)).toBe(status);
    }
  });

  it("voltar para rascunho não serve para a enviada, que se devolve com motivo, nem para o rascunho", async () => {
    const noRascunho = await passo("rita", "rascunho");
    expect([noRascunho.status, noRascunho.body.message]).toEqual([409, "A escala já é um rascunho."]);
    await ok(passo("gil", "enviar"));
    const naEnviada = await passo("rita", "rascunho");
    expect([naEnviada.status, naEnviada.body.message]).toEqual([409, "A escala está aguardando aprovação. Devolva com o motivo."]);
    expect(await situacao(e)).toBe("IN_REVIEW");
  });

  it("devolver pede o motivo, que aparece na tela e no aviso de quem enviou, e some no próximo envio", async () => {
    await ok(passo("gil", "enviar"));
    expect((await passo("rita", "devolver", {})).status).toBe(400);
    expect(await situacao(e)).toBe("IN_REVIEW");
    await ok(passo("rita", "devolver", { motivo: "Falta gente no sábado à tarde." }));
    expect(await ver("gil", e)).toMatchObject({ situacao: "DRAFT", caminho: { envio: null, devolucao: { por: "EP rita", motivo: "Falta gente no sábado à tarde." } }, pode: { editar: true, enviar: true } });
    expect((await avisos("gil")).map((a) => [a.kind, a.title, a.body])).toEqual([["SCHEDULE_RETURNED", "Escala de setembro de 2027 — Loja A foi devolvida", "Falta gente no sábado à tarde."]]);
    await ok(passo("gil", "enviar"));
    expect((await ver("gil", e)).caminho.devolucao).toBeNull();
    expect(await prisma.schedule.findUniqueOrThrow({ where: { id: e } })).toMatchObject({ returnReason: null, returnedAt: null, returnedById: null });
    // O segundo envio reacende o mesmo aviso do RH, em vez de criar outro.
    expect((await avisos("rita")).length).toBe(1);
  });

  it("aprovar pede o motivo da lista; publicar reaproveita, e a versão diz quem aprovou e quem publicou", async () => {
    await ok(passo("gil", "enviar"));
    const semMotivo = await passo("dono", "aprovar", {});
    expect([semMotivo.status, semMotivo.body.motivo]).toEqual([409, "JUSTIFICAR"]);
    const outraLista = await passo("dono", "aprovar", { justificativa: MOTIVO, assinatura: "b".repeat(64) });
    expect([outraLista.status, outraLista.body.motivo]).toEqual([409, "LISTA_MUDOU"]);
    const pedido = await comMotivo(e);
    expect((await ok(passo("dono", "aprovar", pedido))).situacao).toBe("APPROVED");
    expect(await ver("gil", e)).toMatchObject({ situacao: "APPROVED", caminho: { envio: { por: "EP gil" }, aprovacao: { por: "EP dono", justificativa: MOTIVO } } });
    expect((await conferir("rita", e)).justificativa_aprovada).toBe(MOTIVO);
    for (const [qual, corpo] of [["aprovar", pedido], ["devolver", { motivo: MOTIVO }], ["retirar-envio", {}]] as const) {
      expect((await passo("rita", qual, corpo)).status, qual).toBe(409);
    }
    expect((await avisos("gil")).length).toBe(0);

    const r = await ok(passo("rita", "publicar", { mural: false, assinatura: pedido.assinatura }));
    expect(r).toMatchObject({ situacao: "PUBLISHED", versao: 1 });
    expect(await prisma.scheduleVersion.findFirstOrThrow({ where: { scheduleId: e } })).toMatchObject({ justification: MOTIVO, approvedById: id.dono, publishedById: id.rita });
    expect((await avisos("gil")).map((a) => [a.kind, a.title])).toEqual([["SCHEDULE_PUBLISHED", "Escala de setembro de 2027 — Loja A foi publicada"]]);

    const trilha = await prisma.auditEvent.findMany({ where: { entityId: e, action: { in: ["SCHEDULE_SUBMITTED", "SCHEDULE_APPROVED", "SCHEDULE_PUBLISHED"] } }, orderBy: { createdAt: "asc" } });
    expect(trilha.map((x) => [x.action, x.actorId, (x.before as { situacao: string }).situacao, (x.after as { situacao: string }).situacao])).toEqual([
      ["SCHEDULE_SUBMITTED", id.gil, "DRAFT", "IN_REVIEW"],
      ["SCHEDULE_APPROVED", id.dono, "IN_REVIEW", "APPROVED"],
      ["SCHEDULE_PUBLISHED", id.rita, "APPROVED", "PUBLISHED"],
    ]);
  });

  it("aprovada e a lista mudou: o motivo antigo não vale, e quem publica passa a ser quem aprovou", async () => {
    await ok(passo("gil", "enviar"));
    const pedido = await comMotivo(e);
    await ok(passo("dono", "aprovar", pedido));
    await prisma.schedule.update({ where: { id: e }, data: { minCoverage: 2 } });
    await prisma.scheduleAssignment.updateMany({ where: { scheduleId: e, profileId: m.bia, day: d("2027-09-01") }, data: { type: "OFF" } });
    expect((await conferir("rita", e)).justificativa_aprovada).toBeNull();
    const velha = await passo("rita", "publicar", { mural: false, assinatura: pedido.assinatura });
    expect([velha.status, velha.body.motivo]).toEqual([409, "LISTA_MUDOU"]);
    const semMotivo = await passo("rita", "publicar", { mural: false });
    expect([semMotivo.status, semMotivo.body.motivo, await situacao(e)]).toEqual([409, "JUSTIFICAR", "APPROVED"]);
    await ok(passo("rita", "publicar", { mural: false, ...(await comMotivo(e, "Outro motivo, para a lista nova.")) }));
    expect(await prisma.scheduleVersion.findFirstOrThrow({ where: { scheduleId: e } })).toMatchObject({ justification: "Outro motivo, para a lista nova.", approvedById: id.rita, publishedById: id.rita });
  });

  it("aprovada e apareceu ponto que impede: publicar confere de novo e recusa; voltar para rascunho apaga a aprovação", async () => {
    await ok(passo("gil", "enviar"));
    const pedido = await comMotivo(e);
    await ok(passo("rita", "aprovar", pedido));
    await ferias("2027-09-06", "2027-09-07");
    const r = await passo("rita", "publicar", { mural: false, ...pedido });
    expect([r.status, r.body.motivo, await situacao(e)]).toEqual([409, "IMPEDIDA", "APPROVED"]);
    await ok(passo("rita", "rascunho"));
    expect(await prisma.schedule.findUniqueOrThrow({ where: { id: e } })).toMatchObject({ status: "DRAFT", approvedAt: null, approvedById: null, approvalJustification: null, approvalSignature: null });
    const volta = await prisma.auditEvent.findFirstOrThrow({ where: { entityId: e, action: "SCHEDULE_UNPUBLISHED" } });
    expect([volta.before, volta.after]).toEqual([{ situacao: "APPROVED", aviso: null }, { situacao: "DRAFT", aviso_retirado: false }]);
  });

  it("o RH aprova e publica num passo só, do rascunho e da enviada, e não avisa a si mesmo", async () => {
    await ok(passo("rita", "enviar"));
    expect((await avisos("rita")).length).toBe(0);
    await ok(passo("rita", "publicar", { mural: false, ...(await comMotivo(e)) }));
    await ok(passo("rita", "rascunho"));
    await ok(passo("rita", "publicar", { mural: false, ...(await comMotivo(e)) }));
    const versoes = await prisma.scheduleVersion.findMany({ where: { scheduleId: e }, orderBy: { number: "asc" } });
    expect(versoes.map((v) => [v.number, v.approvedById, v.publishedById])).toEqual([[1, id.rita, id.rita], [2, id.rita, id.rita]]);
    expect((await avisos("rita")).length).toBe(0);
  });

  it("enviada ou aprovada não conta para a cobertura de outra escala, e aparece no aviso", async () => {
    const outra = await prisma.schedule.create({
      data: { organizationId: orgId, establishmentId: m.lojaA, sectorId: (await prisma.sector.findFirstOrThrow({ where: { establishmentId: m.lojaA } })).id, month: MES, patternSnapshot: { nome: "x", tipo: "WEEKLY", diasDaSemana: [1], ciclo: null, minutosPorDia: 480 }, worksHolidays: true, slot: `outra-${SUFIXO}`, createdById: id.rita },
    });
    const faixa = await prisma.coverageBand.create({ data: { organizationId: orgId, establishmentId: m.lojaA, name: "Manhã", start: "09:00", end: "11:00", weekDays: [1], createdById: id.rita } });
    try {
      for (const status of ["DRAFT", "IN_REVIEW", "APPROVED"] as const) {
        await por(outra.id, status);
        expect((await conferir("rita", e)).conferencia.avisos, status).toEqual([expect.stringContaining("Ainda não publicadas neste mês: Frente.")]);
      }
      await por(outra.id, "PUBLISHED");
      expect((await conferir("rita", e)).conferencia.avisos).toEqual([]);
    } finally {
      await prisma.coverageBand.delete({ where: { id: faixa.id } });
    }
  });

  it("enviar ∥ editar, 20 rodadas: a edição recusada não grava, e a aceita foi antes do envio", async () => {
    for (let i = 0; i < 20; i++) {
      const dia = `2027-09-${String((i % 28) + 1).padStart(2, "0")}`;
      const antes = await prisma.scheduleAssignment.findFirstOrThrow({ where: { scheduleId: e, profileId: m.ana, day: d(dia) } });
      const [envio, edicao] = await Promise.all([passo("gil", "enviar"), chamar("gil", "patch", `/escalas/${e}/celulas`, celula(dia, "COMP_OFF"))]);
      expect(envio.status, `rodada ${i}`).toBe(200);
      expect([200, 409], `rodada ${i}`).toContain(edicao.status);
      const depois = await prisma.scheduleAssignment.findFirstOrThrow({ where: { scheduleId: e, profileId: m.ana, day: d(dia) } });
      expect(depois.type, `rodada ${i}`).toBe(edicao.status === 200 ? "COMP_OFF" : antes.type);
      await ok(passo("gil", "retirar-envio"));
    }
  });

  it("aprovar ∥ retirar o envio, 20 rodadas: só um dos dois vale", async () => {
    const pedido = await comMotivo(e);
    for (let i = 0; i < 20; i++) {
      await ok(passo("gil", "enviar"));
      const [aprovou, retirou] = await Promise.all([passo("rita", "aprovar", pedido), passo("gil", "retirar-envio")]);
      expect([aprovou.status, retirou.status].sort(), `rodada ${i}`).toEqual([200, 409]);
      expect(await situacao(e), `rodada ${i}`).toBe(aprovou.status === 200 ? "APPROVED" : "DRAFT");
      if (aprovou.status === 200) await ok(passo("rita", "rascunho"));
    }
  });
});
