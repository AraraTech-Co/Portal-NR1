import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import bcrypt from "bcryptjs";
import request from "supertest";
import type { Express } from "express";
import { AccountRole, Role } from "@prisma/client";
import { createApp } from "../../src/app";
import prisma from "../../src/model/prisma";
import { E } from "../fixtures/rotas-da-escala";

/**
 * A impressão da escala publicada (fatia 5x2-5C), pela rota de verdade: sai
 * da última versão guardada, com o almoço, mesmo depois de mudar o nome, a
 * função ou a própria grade; a publicada sem versão lê a grade; nada de
 * observação, tipo de afastamento, carga, limites ou faixas; o rascunho é
 * recusado. [5x2-5C]
 *
 * Empresa própria, criada e apagada aqui.
 */
const SUFIXO = Date.now().toString(36);
const SENHA = ["escala", "impressao", SUFIXO].join("-");
const MODULO = "ferramenta_escala";
const MES = "2027-11";
const as = (t: string) => ({ Authorization: `Bearer ${t}` });
const dia = (s: string) => new Date(`${s}T00:00:00Z`);

let app: Express;
let orgId = "";
let contaId = "";
const usuarios: string[] = [];
const token: Record<string, string> = {};
const m = {} as Record<"loja" | "outraLoja" | "funcao" | "padrao" | "ana" | "anaUser" | "bia", string>;

const chamar = (quem: string, metodo: "get" | "post", url: string, body: object = {}) => {
  const r = request(app)[metodo](`${E}${url}`).set(as(token[quem]));
  return metodo === "get" ? r : r.send(body);
};
const ok = async (p: request.Test) => {
  const r = await p;
  expect([200, 201], `${r.status} ${JSON.stringify(r.body)}`).toContain(r.status);
  return r.body;
};
const imprimir = (escala: string, quem = "rita") => chamar(quem, "get", `/escalas/${escala}?para=impressao`);

type Celula = { pessoa: string; dia: string; tipo: string; inicio: string | null; fim: string | null; intervalo: number | null; almoco: string | null; observacao: string | null };
type Impressa = {
  filial: { id: string; name: string };
  setor: { id: string; name: string } | null;
  versao: { numero: number; publicada_em: string } | null;
  pessoas: { id: string; nome: string; funcao: string | null }[];
  celulas: Celula[];
  dias: { dia: string }[];
};
const impressa = async (escala: string, quem = "rita") => (await ok(imprimir(escala, quem))).escala as Impressa;

async function pessoa(chave: string, role: Role, gere: string[] = []) {
  const login = `eim.${chave}.${SUFIXO}`.toLowerCase();
  const user = await prisma.user.create({ data: { login, name: `EIM ${chave}`, passwordHash: await bcrypt.hash(SENHA, 4), activatedAt: new Date() } });
  usuarios.push(user.id);
  const v = await prisma.membership.create({ data: { userId: user.id, organizationId: orgId, role } });
  await prisma.accountMembership.create({ data: { accountId: contaId, userId: user.id, role: AccountRole.USER } });
  for (const loja of gere) await prisma.managedEstablishment.create({ data: { organizationId: orgId, membershipId: v.id, establishmentId: loja, createdById: user.id } });
  const res = await request(app).post("/api/auth").send({ login, password: SENHA });
  expect(res.status, `${chave}: ${JSON.stringify(res.body)}`).toBe(200);
  token[chave] = res.body.token;
}

async function colaborador(nome: string) {
  const u = await prisma.user.create({ data: { login: `eim.c.${nome}.${SUFIXO}`.toLowerCase(), name: nome, passwordHash: "x" } });
  usuarios.push(u.id);
  const p = await prisma.employeeProfile.create({ data: { organizationId: orgId, userId: u.id, establishmentId: m.loja, jobRoleId: m.funcao } });
  return { perfil: p.id, user: u.id };
}

/** Cria, planta o almoço, a observação e um afastamento, e publica como a tela: com o motivo quando a conferência pede. */
async function publicada() {
  const id = (
    await ok(
      chamar("rita", "post", "/escalas", {
        filial: m.loja,
        setor: null,
        mes: MES,
        padrao: m.padrao,
        pessoas: [m.ana, m.bia].map((p) => ({ id: p, defasagem: null })),
        trabalha_feriado: true,
        cobertura_minima: null,
      }),
    )
  ).escala.id as string;
  const celula = (pessoa: string, d: string) => prisma.scheduleAssignment.findFirstOrThrow({ where: { scheduleId: id, profileId: pessoa, day: dia(d) } });
  const segunda = await celula(m.ana, `${MES}-01`);
  await prisma.scheduleAssignment.update({
    where: { id: segunda.id },
    data: { type: "WORK", startTime: "08:00", endTime: "17:00", breakMinutes: 60, breakStart: "12:00", note: "SEGREDO-OBS" },
  });
  const terca = await celula(m.bia, `${MES}-02`);
  await prisma.scheduleAssignment.update({ where: { id: terca.id }, data: { type: "LEAVE", startTime: null, endTime: null, note: "SEGREDO-LICENCA médica" } });
  const lida = (await ok(chamar("rita", "get", `/escalas/${id}/conferencia`))).conferencia;
  const motivo = lida.libera.length ? { justificativa: "Loja de teste, sem faixas.", assinatura: lida.assinatura } : {};
  await ok(chamar("rita", "post", `/escalas/${id}/publicar`, { mural: false, ...motivo }));
  return id;
}

beforeAll(async () => {
  app = createApp();
  orgId = (await prisma.organization.create({ data: { name: `EIM ${SUFIXO}` } })).id;
  contaId = (await prisma.account.create({ data: { organizationId: orgId, name: `Conta EIM ${SUFIXO}` } })).id;
  await prisma.organizationModule.create({ data: { organizationId: orgId, moduleId: MODULO, enabledById: "teste" } });
  m.loja = (await prisma.establishment.create({ data: { organizationId: orgId, name: "Loja Centro" } })).id;
  m.outraLoja = (await prisma.establishment.create({ data: { organizationId: orgId, name: "Loja Sul" } })).id;
  const setor = (await prisma.sector.create({ data: { organizationId: orgId, establishmentId: m.loja, name: "Frente" } })).id;
  m.funcao = (await prisma.jobRole.create({ data: { organizationId: orgId, sectorId: setor, name: "Caixa" } })).id;
  const ana = await colaborador("Ana Impressa");
  m.ana = ana.perfil;
  m.anaUser = ana.user;
  m.bia = (await colaborador("Bia Impressa")).perfil;
  await pessoa("rita", Role.RH);
  await pessoa("adm", Role.ADM_LOJA, [m.loja]);
  await pessoa("admSul", Role.ADM_LOJA, [m.outraLoja]);
  m.padrao = (await ok(chamar("rita", "post", "/padroes", { nome: "Seg a sex", tipo: "WEEKLY", dias_da_semana: [1, 2, 3, 4, 5], minutos_por_dia: 480 }))).padrao.id;
});

const limparEscalas = async () => {
  await prisma.scheduleVersion.deleteMany({ where: { organizationId: orgId } });
  await prisma.schedule.deleteMany({ where: { organizationId: orgId } });
  await prisma.notification.deleteMany({ where: { organizationId: orgId } });
  await prisma.auditEvent.deleteMany({ where: { organizationId: orgId, entityType: "Schedule" } });
};
afterEach(async () => {
  await limparEscalas();
  await prisma.user.update({ where: { id: m.anaUser }, data: { name: "Ana Impressa" } });
  await prisma.jobRole.update({ where: { id: m.funcao }, data: { name: "Caixa" } });
});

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
  await prisma.jobRole.deleteMany({ where: { organizationId: orgId } });
  await prisma.sector.deleteMany({ where: { organizationId: orgId } });
  await prisma.establishment.deleteMany({ where: { organizationId: orgId } });
  await prisma.account.deleteMany({ where: { id: contaId } });
  await prisma.organization.deleteMany({ where: { id: orgId } });
});

describe("impressão lida da versão publicada [5x2-5C]", () => {
  it("o rascunho não se imprime", async () => {
    const id = (
      await ok(chamar("rita", "post", "/escalas", { filial: m.loja, setor: null, mes: MES, padrao: m.padrao, pessoas: [{ id: m.ana, defasagem: null }], trabalha_feriado: true, cobertura_minima: null }))
    ).escala.id as string;
    const r = await imprimir(id);
    expect([r.status, r.body.message]).toEqual([409, "Publique a escala para imprimir."]);
  });

  it("traz o almoço e a versão, e continua igual à versão depois de mudar nome, função e a grade", async () => {
    const id = await publicada();
    const antes = await impressa(id);
    expect(antes.versao?.numero).toBe(1);
    expect(antes.filial).toEqual({ id: m.loja, name: "Loja Centro" });
    expect(antes.pessoas.map((p) => [p.nome, p.funcao])).toEqual([
      ["Ana Impressa", "Caixa"],
      ["Bia Impressa", "Caixa"],
    ]);
    const almoco = antes.celulas.find((c) => c.pessoa === m.ana && c.dia === `${MES}-01`);
    expect(almoco).toMatchObject({ tipo: "WORK", inicio: "08:00", fim: "17:00", intervalo: 60, almoco: "12:00", observacao: null });
    expect(antes.celulas.find((c) => c.pessoa === m.bia && c.dia === `${MES}-02`)?.tipo).toBe("LEAVE");
    expect(antes.dias.length).toBe(30);

    /* Depois da publicação: outro nome, outra função, outra loja e a grade mexida direto no banco. */
    await prisma.user.update({ where: { id: m.anaUser }, data: { name: "Ana Renomeada" } });
    await prisma.jobRole.update({ where: { id: m.funcao }, data: { name: "Fiscal de caixa" } });
    await prisma.establishment.update({ where: { id: m.loja }, data: { name: "Loja Centro Nova" } });
    await prisma.scheduleAssignment.updateMany({ where: { scheduleId: id, profileId: m.ana, day: dia(`${MES}-01`) }, data: { breakStart: "13:00", startTime: "09:00" } });
    try {
      const tela = (await ok(chamar("rita", "get", `/escalas/${id}`))).escala as Impressa;
      expect(tela.pessoas.find((p) => p.id === m.ana)?.nome).toBe("Ana Renomeada");
      expect(tela.celulas.find((c) => c.pessoa === m.ana && c.dia === `${MES}-01`)?.almoco).toBe("13:00");

      const depois = await impressa(id);
      expect(JSON.stringify(depois)).toBe(JSON.stringify(antes));
    } finally {
      await prisma.establishment.update({ where: { id: m.loja }, data: { name: "Loja Centro" } });
    }
  });

  it("nada de observação, tipo de afastamento, carga, limites ou faixas", async () => {
    const id = await publicada();
    const r = await ok(imprimir(id));
    const texto = JSON.stringify(r);
    for (const proibido of ["SEGREDO", "licença", "Férias", '"afastamento"', "carga_semanal", '"limites"', '"faixas"', '"alertas"', '"resumo"', '"regras"', '"pode"', '"caminho"', '"defasagem"']) {
      expect(texto, proibido).not.toContain(proibido);
    }
    expect((r.escala as Impressa).celulas.every((c) => c.observacao === null)).toBe(true);
  });

  it("a publicada sem versão lê a grade travada, já com o almoço", async () => {
    const id = await publicada();
    await prisma.scheduleVersion.deleteMany({ where: { scheduleId: id } });
    await prisma.user.update({ where: { id: m.anaUser }, data: { name: "Ana Renomeada" } });
    const e = await impressa(id);
    expect(e.versao).toBeNull();
    expect(e.pessoas.find((p) => p.id === m.ana)?.nome).toBe("Ana Renomeada");
    expect(e.celulas.find((c) => c.pessoa === m.ana && c.dia === `${MES}-01`)).toMatchObject({ almoco: "12:00", intervalo: 60, observacao: null });
  });

  it("versão de outro mês ou fora do formato não é usada: lê a grade", async () => {
    const id = await publicada();
    await prisma.user.update({ where: { id: m.anaUser }, data: { name: "Ana Renomeada" } });
    const v = await prisma.scheduleVersion.findFirstOrThrow({ where: { scheduleId: id } });
    const conteudo = v.content as Record<string, unknown>;
    await prisma.scheduleVersion.update({ where: { id: v.id }, data: { content: { ...conteudo, mes: "2027-12" } } });
    expect((await impressa(id)).versao).toBeNull();
    await prisma.scheduleVersion.update({ where: { id: v.id }, data: { content: { ...conteudo, celulas: "quebrado" } } });
    const e = await impressa(id);
    expect([e.versao, e.pessoas.find((p) => p.id === m.ana)?.nome]).toEqual([null, "Ana Renomeada"]);
  });

  it("com duas publicações, sai a última versão", async () => {
    const id = await publicada();
    await ok(chamar("rita", "post", `/escalas/${id}/rascunho`));
    expect((await imprimir(id)).status).toBe(409);
    await prisma.user.update({ where: { id: m.anaUser }, data: { name: "Ana Segunda" } });
    const lida = (await ok(chamar("rita", "get", `/escalas/${id}/conferencia`))).conferencia;
    const motivo = lida.libera.length ? { justificativa: "Loja de teste, sem faixas.", assinatura: lida.assinatura } : {};
    await ok(chamar("rita", "post", `/escalas/${id}/publicar`, { mural: false, ...motivo }));
    const e = await impressa(id);
    expect([e.versao?.numero, e.pessoas.find((p) => p.id === m.ana)?.nome]).toEqual([2, "Ana Segunda"]);
  });

  it("quem lê a publicada da loja imprime; de outra loja, não acha", async () => {
    const id = await publicada();
    expect((await impressa(id, "adm")).versao?.numero).toBe(1);
    expect((await imprimir(id, "admSul")).status).toBe(404);
  });
});
