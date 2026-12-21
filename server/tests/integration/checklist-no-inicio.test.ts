import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Express } from "express";
import request from "supertest";
import { createApp } from "../../src/app";
import prisma from "../../src/model/prisma";
import matriz from "../../config/module-access.json";

/**
 * Checklist de desligamento no Início (fase 1B, fatia 2): os cartões da mesa
 * aparecem com papel E contrato, somem sem contrato, para quem não tem o
 * módulo e com a leitura do contrato falhando; contam só checklists abertos
 * de quem continua desligado, da empresa de quem abre; o vencido segue o dia
 * de São Paulo; os outros cartões da mesa não mudam. [F0] [F1B]
 *
 * Exige a organização do `scripts/seed-teste-org.ts`.
 */
const ORG_ID = "aaaaaaaa-0001-4000-8000-000000000001";
const SENHA = "teste1234";
const MODULO = "ferramenta_desligamento";
const VENCIDOS = "desligamento_vencidos";
const ABERTOS = "desligamento_abertos";
const as = (t: string) => ({ Authorization: `Bearer ${t}` });

type Card = { id: string; label: string; count: number; link: string; tone?: string };

let app: Express;
const token: Record<string, string> = {};
let masterId: string;
let outraOrg: string;
const usuarios: string[] = [];

async function entrar(login: string) {
  const res = await request(app).post("/api/auth").send({ login, password: SENHA });
  expect(res.status, `login de ${login}`).toBe(200);
  return res.body.token as string;
}

async function mesa(quem: string): Promise<Card[]> {
  const res = await request(app).get("/api/inicio").set(as(token[quem]));
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body.desk as Card[];
}
const nossos = (cards: Card[]) => cards.filter((c) => c.id === VENCIDOS || c.id === ABERTOS);
const outros = (cards: Card[]) => cards.filter((c) => c.id !== VENCIDOS && c.id !== ABERTOS);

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

async function ficha(org: string, dismissedAt: Date | null) {
  const u = await prisma.user.create({
    data: { login: `f1b2.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`, name: "Pessoa F1B2", passwordHash: "x" },
  });
  usuarios.push(u.id);
  return (await prisma.employeeProfile.create({ data: { organizationId: org, userId: u.id, dismissedAt } })).id;
}

/** Um checklist com um item obrigatório não feito, com o prazo dado (ou sem prazo). */
async function checklist(org: string, profileId: string, prazo: string | null, estado: "aberto" | "concluido" | "cancelado" = "aberto") {
  return prisma.checklistRun.create({
    data: {
      organizationId: org,
      type: "DISMISSAL",
      templateName: "Teste F1B2",
      profileId,
      baseDate: new Date("2026-11-30T00:00:00Z"),
      openedById: masterId,
      openSlot: estado === "aberto" ? `${profileId}:DISMISSAL` : null,
      concludedAt: estado === "concluido" ? new Date() : null,
      canceledAt: estado === "cancelado" ? new Date() : null,
      items: { create: [{ order: 1, title: "Item", required: true, dueDate: prazo ? new Date(`${prazo}T00:00:00Z`) : null }] },
    },
  });
}

async function limpar() {
  await prisma.checklistRun.deleteMany({ where: { organizationId: { in: [ORG_ID, outraOrg] } } });
}

beforeAll(async () => {
  app = createApp();
  for (const [papel, login] of Object.entries({
    rh: "teste.rh",
    owner: "teste.owner",
    sst: "teste.sst",
    gerente_geral: "teste.gerentegeral",
    colaborador: "teste.colaborador",
  })) {
    token[papel] = await entrar(login);
  }
  masterId = (await prisma.user.findFirstOrThrow({ where: { login: "teste.master" } })).id;
  outraOrg = (await prisma.organization.create({ data: { name: `Outra F1B2 ${Date.now()}` } })).id;
});

beforeEach(async () => {
  await limpar();
  await contratar(true);
});

afterEach(async () => {
  vi.useRealTimers();
});

afterAll(async () => {
  await limpar();
  await contratar(false);
  await prisma.employeeProfile.deleteMany({ where: { userId: { in: usuarios } } });
  await prisma.user.deleteMany({ where: { id: { in: usuarios } } });
  await prisma.organization.delete({ where: { id: outraOrg } });
});

describe("cartões do checklist de desligamento na mesa [F1B]", () => {
  it("contam só os abertos de quem continua desligado, da empresa de quem abre", async () => {
    const venceu = await ficha(ORG_ID, new Date("2026-11-30T00:00:00Z"));
    const semPrazo = await ficha(ORG_ID, new Date("2026-11-30T00:00:00Z"));
    const noFuturo = await ficha(ORG_ID, new Date("2026-11-30T00:00:00Z"));
    const revertida = await ficha(ORG_ID, null);
    const concluida = await ficha(ORG_ID, new Date("2026-11-30T00:00:00Z"));
    const cancelada = await ficha(ORG_ID, new Date("2026-11-30T00:00:00Z"));
    const deFora = await ficha(outraOrg, new Date("2026-11-30T00:00:00Z"));
    await checklist(ORG_ID, venceu, "2000-01-01");
    await checklist(ORG_ID, semPrazo, null);
    await checklist(ORG_ID, noFuturo, "2999-01-01");
    await checklist(ORG_ID, revertida, "2000-01-01");
    await checklist(ORG_ID, concluida, "2000-01-01", "concluido");
    await checklist(ORG_ID, cancelada, "2000-01-01", "cancelado");
    await checklist(outraOrg, deFora, "2000-01-01");

    for (const papel of ["rh", "owner"]) {
      expect(nossos(await mesa(papel)), papel).toEqual([
        { id: VENCIDOS, label: "Checklists de desligamento com prazo vencido", count: 1, link: "/desligamento", tone: "warning" },
        { id: ABERTOS, label: "Checklists de desligamento em aberto", count: 3, link: "/desligamento", tone: "info" },
      ]);
    }
  });

  it("um checklist com dois itens vencidos conta uma vez; item vencido já feito não conta", async () => {
    const p = await ficha(ORG_ID, new Date("2026-11-30T00:00:00Z"));
    const run = await checklist(ORG_ID, p, "2000-01-01");
    await prisma.checklistRunItem.create({ data: { runId: run.id, order: 2, title: "Outro", required: true, dueDate: new Date("2000-01-02T00:00:00Z") } });
    expect(nossos(await mesa("rh")).map((c) => [c.id, c.count])).toEqual([[VENCIDOS, 1], [ABERTOS, 1]]);
    await prisma.checklistRunItem.updateMany({ where: { runId: run.id }, data: { done: true } });
    expect(nossos(await mesa("rh")).map((c) => [c.id, c.count])).toEqual([[ABERTOS, 1]]);
  });

  it("vencido pelo dia de São Paulo: prazo em 03/12 não venceu às 23h59 de 03/12 e venceu às 00h00 de 04/12", async () => {
    const p = await ficha(ORG_ID, new Date("2026-11-30T00:00:00Z"));
    await checklist(ORG_ID, p, "2026-12-03");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-04T02:59:00Z"));
    expect(nossos(await mesa("rh")).map((c) => c.id)).toEqual([ABERTOS]);
    vi.setSystemTime(new Date("2026-12-04T03:00:00Z"));
    expect(nossos(await mesa("rh")).map((c) => c.id)).toEqual([VENCIDOS, ABERTOS]);
  });

  it("sem contrato, para quem não tem o módulo e com a leitura do contrato falhando, nenhum cartão; o resto da mesa não muda", async () => {
    const p = await ficha(ORG_ID, new Date("2026-11-30T00:00:00Z"));
    await checklist(ORG_ID, p, "2000-01-01");
    const comContrato = await mesa("rh");
    expect(nossos(comContrato)).toHaveLength(2);

    for (const papel of ["gerente_geral", "colaborador"]) {
      expect(nossos(await mesa(papel)), papel).toEqual([]);
    }

    /*
      O método do Prisma vem de um getter: mockRestore o deixa indefinido. O
      espião fica e volta a chamar o original, guardado antes.
    */
    const original = prisma.organizationModule.findUnique.bind(prisma.organizationModule);
    const espiao = vi.spyOn(prisma.organizationModule, "findUnique").mockImplementation((() => Promise.reject(new Error("banco fora"))) as never);
    const comFalha = await mesa("rh");
    expect(espiao).toHaveBeenCalledTimes(1);
    expect(nossos(comFalha)).toEqual([]);
    expect(outros(comFalha)).toEqual(outros(comContrato));
    espiao.mockImplementation(original as never);
    // A leitura volta: sem isso, os testes seguintes passariam sem ler o contrato.
    expect(nossos(await mesa("rh"))).toHaveLength(2);

    await contratar(false);
    const semContrato = await mesa("rh");
    expect(nossos(semContrato)).toEqual([]);
    expect(outros(semContrato)).toEqual(outros(comContrato));
  });

  it("o cartão segue a linha do checklist de desligamento na matriz, não a da calculadora", async () => {
    const p = await ficha(ORG_ID, new Date("2026-11-30T00:00:00Z"));
    await checklist(ORG_ID, p, "2000-01-01");
    // Hoje as duas linhas são iguais em todo papel. Enquanto o teste roda, o SST lê só uma delas.
    const linha = (matriz as Record<string, Record<string, string>>).sst;
    expect([linha.ferramenta_custo, linha.ferramenta_desligamento]).toEqual(["none", "none"]);
    try {
      linha.ferramenta_desligamento = "read";
      expect(nossos(await mesa("sst")).map((c) => c.id), "lê só o desligamento").toEqual([VENCIDOS, ABERTOS]);
      linha.ferramenta_desligamento = "none";
      linha.ferramenta_custo = "read";
      expect(nossos(await mesa("sst")), "lê só a calculadora").toEqual([]);
    } finally {
      linha.ferramenta_custo = "none";
      linha.ferramenta_desligamento = "none";
    }
    // A matriz voltou: o SST não vê os cartões, e o RH continua vendo.
    expect(nossos(await mesa("sst"))).toEqual([]);
    expect(nossos(await mesa("rh"))).toHaveLength(2);
  });

  it("sem checklist aberto, nenhum cartão", async () => {
    expect(nossos(await mesa("rh"))).toEqual([]);
  });
});
