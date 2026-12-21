import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Express } from "express";
import request from "supertest";
import { createApp } from "../../src/app";
import prisma from "../../src/model/prisma";

/**
 * Checklist de desligamento (ferramentas de RH, fase 1B): modelos, abertura
 * com cópia dos itens, marcar, concluir e cancelar, a empresa do ator, a
 * corrida entre marcar e concluir, os tipos do corpo e a auditoria. O
 * inventário das rotas (403 sem contrato e para o Gerente geral) está em
 * `tabela-de-custo.test.ts`, lido do mesmo router. [F1B] [D1]–[D6]
 *
 * Exige a organização do `scripts/seed-teste-org.ts`.
 */
const ORG_ID = "aaaaaaaa-0001-4000-8000-000000000001";
const SENHA = "teste1234";
const MODULO = "ferramenta_desligamento";
const D = "/api/ferramentas/desligamento";
const as = (t: string) => ({ Authorization: `Bearer ${t}` });

let app: Express;
let token: string;
let tokenRh: string;
let masterId: string;
let outraOrg: string;
const usuarios: string[] = [];
const fichasCriadas: string[] = [];
/** Fichas: desligada em 30/11, outra desligada, ativa, e uma desligada de outra empresa. */
const ficha = { desligada: "", outra: "", ativa: "", deFora: "" };

const ITEM = (titulo: string, extra: Record<string, unknown> = {}) => ({ titulo, obrigatorio: true, ...extra });
const MODELO = {
  nome: "Modelo de teste",
  itens: [
    ITEM("Comunicar", { prazo_dias: 3, fundamentacao: "Texto livre", descricao: "Detalhe" }),
    ITEM("Exame", { prazo_dias: 0 }),
    ITEM("Opcional", { obrigatorio: false }),
  ],
};

const post = (url: string, body: unknown) => request(app).post(url).set(as(token)).send(body as object);
const patch = (url: string, body: unknown) => request(app).patch(url).set(as(token)).send(body as object);
const get = (url: string) => request(app).get(url).set(as(token));

async function criarModelo(body: unknown = MODELO) {
  const res = await post(`${D}/modelos`, body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.modelo as { id: string; itens: { titulo: string }[] };
}
async function abrir(pessoa: string, modelo: string) {
  const res = await post(`${D}/checklists`, { pessoa, modelo });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.checklist.id as string;
}
const ver = async (id: string) => (await get(`${D}/checklists/${id}`)).body.checklist;
const itensDoBanco = (runId: string) => prisma.checklistRunItem.findMany({ where: { runId }, orderBy: { order: "asc" } });
const marcar = (run: string, item: string, body: unknown) => patch(`${D}/checklists/${run}/itens/${item}`, body);

async function novaFicha(org: string, nome: string, dismissedAt: Date | null) {
  const u = await prisma.user.create({
    data: { login: `f1b.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`, name: nome, passwordHash: "x" },
  });
  usuarios.push(u.id);
  const id = (await prisma.employeeProfile.create({ data: { organizationId: org, userId: u.id, dismissedAt } })).id;
  fichasCriadas.push(id);
  return id;
}

async function limpar() {
  const orgs = [ORG_ID, outraOrg];
  const runs = (await prisma.checklistRun.findMany({ where: { organizationId: { in: orgs } }, select: { id: true } })).map((r) => r.id);
  const modelos = (await prisma.checklistTemplate.findMany({ where: { organizationId: { in: orgs } }, select: { id: true } })).map(
    (m) => m.id,
  );
  await prisma.auditEvent.deleteMany({ where: { entityId: { in: [...runs, ...modelos] } } });
  await prisma.checklistRun.deleteMany({ where: { organizationId: { in: orgs } } });
  await prisma.checklistTemplate.deleteMany({ where: { organizationId: { in: orgs } } });
}

beforeAll(async () => {
  app = createApp();
  const res = await request(app).post("/api/auth").send({ login: "teste.master", password: SENHA });
  expect(res.status).toBe(200);
  token = res.body.token;
  const rh = await request(app).post("/api/auth").send({ login: "teste.rh", password: SENHA });
  expect(rh.status).toBe(200);
  tokenRh = rh.body.token;
  masterId = (await prisma.user.findFirstOrThrow({ where: { login: "teste.master" } })).id;
  outraOrg = (await prisma.organization.create({ data: { name: `Outra F1B ${Date.now()}` } })).id;
  await prisma.organizationModule.upsert({
    where: { organizationId_moduleId: { organizationId: ORG_ID, moduleId: MODULO } },
    create: { organizationId: ORG_ID, moduleId: MODULO, enabledById: masterId },
    update: {},
  });
  ficha.desligada = await novaFicha(ORG_ID, "Desligada F1B", new Date("2026-11-30T00:00:00Z"));
  ficha.outra = await novaFicha(ORG_ID, "Outra desligada F1B", new Date("2026-11-20T00:00:00Z"));
  ficha.ativa = await novaFicha(ORG_ID, "Ativa F1B", null);
  ficha.deFora = await novaFicha(outraOrg, "De fora F1B", new Date("2026-11-30T00:00:00Z"));
  await limpar();
});

beforeEach(async () => {
  await prisma.employeeProfile.update({ where: { id: ficha.desligada }, data: { dismissedAt: new Date("2026-11-30T00:00:00Z") } });
});

afterEach(async () => {
  vi.useRealTimers();
  await limpar();
});

afterAll(async () => {
  await limpar();
  await prisma.organizationModule.deleteMany({ where: { organizationId: ORG_ID, moduleId: MODULO } });
  await prisma.auditEvent.deleteMany({ where: { entityId: { in: fichasCriadas } } });
  await prisma.employeeProfile.deleteMany({ where: { userId: { in: usuarios } } });
  await prisma.user.deleteMany({ where: { id: { in: usuarios } } });
  await prisma.organization.delete({ where: { id: outraOrg } });
});

describe("modelos [F1B]", () => {
  it("o modelo inicial tem os oito itens da spec, obrigatórios, sem prazo e sem fundamentação", async () => {
    const res = await post(`${D}/modelos/inicial`, {});
    expect(res.status).toBe(201);
    expect(res.body.modelo.nome).toBe("Modelo inicial — A VALIDAR JURIDICAMENTE");
    expect(res.body.modelo.itens).toHaveLength(8);
    for (const i of res.body.modelo.itens) {
      expect(i).toEqual({ titulo: i.titulo, descricao: null, obrigatorio: true, prazo_dias: null, fundamentacao: null });
    }
    expect(res.body.modelo.itens.map((i: { titulo: string }) => i.titulo)).toEqual([
      "Comunicação do aviso",
      "Exame demissional",
      "Devolução de equipamentos e crachá",
      "Baixa de acessos",
      "Cálculo e pagamento da rescisão",
      "Entrega de documentos",
      "Baixa em sistemas e eSocial",
      "Termo de quitação",
    ]);
  });

  it("criar, listar, editar a lista inteira e apagar, com auditoria de antes e depois", async () => {
    const m = await criarModelo();
    expect((await get(`${D}/modelos`)).body.modelos.map((x: { id: string }) => x.id)).toEqual([m.id]);
    const ed = await patch(`${D}/modelos/${m.id}`, { nome: "Renomeado", ativo: false, itens: [ITEM("Só um")] });
    expect(ed.status).toBe(200);
    expect(ed.body.modelo).toMatchObject({ nome: "Renomeado", ativo: false, itens: [{ titulo: "Só um" }] });
    expect(await prisma.checklistTemplateItem.count({ where: { templateId: m.id } })).toBe(1);
    // PATCH sem itens não mexe nos itens.
    expect((await patch(`${D}/modelos/${m.id}`, { ativo: true })).body.modelo.itens).toHaveLength(1);
    expect((await request(app).delete(`${D}/modelos/${m.id}`).set(as(token))).status).toBe(200);
    const trilha = await prisma.auditEvent.findMany({ where: { entityId: m.id }, orderBy: { createdAt: "asc" } });
    expect(trilha.map((t) => t.action)).toEqual([
      "CHECKLIST_TEMPLATE_CREATED",
      "CHECKLIST_TEMPLATE_UPDATED",
      "CHECKLIST_TEMPLATE_UPDATED",
      "CHECKLIST_TEMPLATE_DELETED",
    ]);
    expect(trilha[1].before).toMatchObject({ nome: "Modelo de teste", itens: [{ titulo: "Comunicar" }, {}, {}] });
    expect(trilha[1].after).toMatchObject({ nome: "Renomeado", ativo: false, itens: [{ titulo: "Só um" }] });
    expect(trilha.every((t) => t.actorId === masterId && t.organizationId === ORG_ID)).toBe(true);
  });

  it("modelo de outra empresa: 404 no PATCH e no DELETE, e não aparece na lista", async () => {
    const fora = await prisma.checklistTemplate.create({
      data: { organizationId: outraOrg, type: "DISMISSAL", name: "Fora", createdById: masterId, items: { create: [{ order: 1, title: "X", required: true }] } },
    });
    expect((await patch(`${D}/modelos/${fora.id}`, { nome: "Meu" })).status).toBe(404);
    expect((await request(app).delete(`${D}/modelos/${fora.id}`).set(as(token))).status).toBe(404);
    expect((await get(`${D}/modelos`)).body.modelos).toEqual([]);
    expect((await prisma.checklistTemplate.findUniqueOrThrow({ where: { id: fora.id } })).name).toBe("Fora");
  });
});

describe("validação do modelo: recusa sem gravar, no POST e no PATCH [F1B] [D3] [D6]", () => {
  const RUINS: [string, unknown][] = [
    ["nome com 121", { ...MODELO, nome: "a".repeat(121) }],
    ["nome vazio", { ...MODELO, nome: "  " }],
    ["nome número", { ...MODELO, nome: 5 }],
    ["nome com controle", { ...MODELO, nome: "Mo\u0007delo" }],
    ["51 itens", { ...MODELO, itens: Array.from({ length: 51 }, (_, i) => ITEM(`I${i}`)) }],
    ["nenhum item", { ...MODELO, itens: [] }],
    ["itens objeto", { ...MODELO, itens: {} }],
    ["título com 201", { ...MODELO, itens: [ITEM("a".repeat(201))] }],
    ["título com controle", { ...MODELO, itens: [ITEM("T\u0001")] }],
    ["título com NUL", { ...MODELO, itens: [ITEM("T\u0000")] }],
    ["prazo 366", { ...MODELO, itens: [ITEM("X", { prazo_dias: 366 })] }],
    ["prazo negativo", { ...MODELO, itens: [ITEM("X", { prazo_dias: -1 })] }],
    ["prazo fracionado", { ...MODELO, itens: [ITEM("X", { prazo_dias: 1.5 })] }],
    ["prazo em texto", { ...MODELO, itens: [ITEM("X", { prazo_dias: "3" })] }],
    ["obrigatório null", { ...MODELO, itens: [ITEM("X", { obrigatorio: null })] }],
    ["obrigatório em texto", { ...MODELO, itens: [ITEM("X", { obrigatorio: "true" })] }],
    ["ativo em texto", { ...MODELO, ativo: "false" }],
    ["descrição com 2001", { ...MODELO, itens: [ITEM("X", { descricao: "a".repeat(2001) })] }],
    ["descrição com NUL", { ...MODELO, itens: [ITEM("X", { descricao: "a\u0000b" })] }],
    ["fundamentação com NUL", { ...MODELO, itens: [ITEM("X", { fundamentacao: "a\u0000b" })] }],
    ["descrição número", { ...MODELO, itens: [ITEM("X", { descricao: 5 })] }],
    ["campo desconhecido no topo", { ...MODELO, tipo: "ADMISSION" }],
    ["campo desconhecido no item", { ...MODELO, itens: [ITEM("X", { ordem: 1 })] }],
    ["item nulo", { ...MODELO, itens: [null] }],
    ["lista no lugar do corpo", [MODELO]],
  ];

  it("cada caso dá 400 no POST e no PATCH, e nada é gravado", async () => {
    const m = await criarModelo();
    const antes = await prisma.checklistTemplate.findUniqueOrThrow({ where: { id: m.id }, include: { items: true } });
    const passaram: string[] = [];
    for (const [caso, corpo] of RUINS) {
      const a = await post(`${D}/modelos`, corpo);
      if (a.status !== 400) passaram.push(`POST ${caso}: ${a.status}`);
      const b = await patch(`${D}/modelos/${m.id}`, corpo);
      if (b.status !== 400) passaram.push(`PATCH ${caso}: ${b.status}`);
    }
    expect(passaram).toEqual([]);
    expect(await prisma.checklistTemplate.count({ where: { organizationId: ORG_ID } })).toBe(1);
    expect(await prisma.checklistTemplate.findUniqueOrThrow({ where: { id: m.id }, include: { items: true } })).toEqual(antes);
  });

  it("no limite passa: nome com 120, 50 itens, título com 200, prazo 0 e 365, textos com 2000, \\n e \\t", async () => {
    const res = await post(`${D}/modelos`, {
      nome: "n".repeat(120),
      itens: [
        ITEM("t".repeat(200), { prazo_dias: 365, descricao: "linha 1\nlinha\t2", fundamentacao: "a\r\nb" }),
        ITEM("X", { prazo_dias: 0, descricao: "d".repeat(2000), fundamentacao: "f".repeat(2000) }),
        ...Array.from({ length: 48 }, (_, i) => ITEM(`I${i}`)),
      ],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.modelo.itens).toHaveLength(50);
    expect(res.body.modelo.itens[0]).toMatchObject({ descricao: "linha 1\nlinha\t2", fundamentacao: "a\r\nb", prazo_dias: 365 });
  });
});

describe("abrir [F1B] [D2] [D6]", () => {
  it("copia os itens com o prazo em data, contado do dia do desligamento, inclusive na virada do mês", async () => {
    const m = await criarModelo();
    const id = await abrir(ficha.desligada, m.id);
    const c = await ver(id);
    expect(c).toMatchObject({ modelo: "Modelo de teste", desligamento_contado: "2026-11-30", desligamento_atual: "2026-11-30" });
    expect(c.itens.map((i: Record<string, unknown>) => [i.titulo, i.obrigatorio, i.prazo, i.fundamentacao, i.descricao])).toEqual([
      ["Comunicar", true, "2026-12-03", "Texto livre", "Detalhe"],
      ["Exame", true, "2026-11-30", null, null],
      ["Opcional", false, null, null, null],
    ]);
    const trilha = await prisma.auditEvent.findFirstOrThrow({ where: { entityId: id } });
    expect(trilha).toMatchObject({ action: "CHECKLIST_OPENED", entityType: "ChecklistRun", actorId: masterId });
    expect(trilha.after).toMatchObject({ pessoa: ficha.desligada, modelo: m.id, desligamento: "2026-11-30" });
  });

  it("editar e apagar o modelo não muda o checklist aberto", async () => {
    const m = await criarModelo();
    const id = await abrir(ficha.desligada, m.id);
    const antes = await itensDoBanco(id);
    await patch(`${D}/modelos/${m.id}`, { nome: "Outro", itens: [ITEM("Novo", { prazo_dias: 99, obrigatorio: false })] });
    expect(await itensDoBanco(id)).toEqual(antes);
    await request(app).delete(`${D}/modelos/${m.id}`).set(as(token));
    expect(await itensDoBanco(id)).toEqual(antes);
    const c = await ver(id);
    expect(c.modelo).toBe("Modelo de teste");
    expect(c.modelo_id).toBeNull();
  });

  it("ficha ativa, modelo desativado e modelo sem itens dão 400, sem gravar", async () => {
    const m = await criarModelo();
    expect((await post(`${D}/checklists`, { pessoa: ficha.ativa, modelo: m.id })).status).toBe(400);
    await patch(`${D}/modelos/${m.id}`, { ativo: false });
    expect((await post(`${D}/checklists`, { pessoa: ficha.desligada, modelo: m.id })).status).toBe(400);
    const vazio = await prisma.checklistTemplate.create({
      data: { organizationId: ORG_ID, type: "DISMISSAL", name: "Vazio", createdById: masterId },
    });
    expect((await post(`${D}/checklists`, { pessoa: ficha.desligada, modelo: vazio.id })).status).toBe(400);
    expect(await prisma.checklistRun.count({ where: { organizationId: ORG_ID } })).toBe(0);
  });

  it("ficha ou modelo de outra empresa, ou inexistentes: 404 sem gravar [D2]", async () => {
    const m = await criarModelo();
    const fora = await prisma.checklistTemplate.create({
      data: { organizationId: outraOrg, type: "DISMISSAL", name: "Fora", createdById: masterId, items: { create: [{ order: 1, title: "X", required: true }] } },
    });
    const X = "00000000-0000-4000-8000-000000000000";
    for (const corpo of [
      { pessoa: ficha.deFora, modelo: m.id },
      { pessoa: ficha.desligada, modelo: fora.id },
      { pessoa: X, modelo: m.id },
      { pessoa: ficha.desligada, modelo: X },
    ]) {
      expect((await post(`${D}/checklists`, corpo)).status, JSON.stringify(corpo)).toBe(404);
    }
    expect(await prisma.checklistRun.count({ where: { organizationId: { in: [ORG_ID, outraOrg] } } })).toBe(0);
  });

  it("tipos do corpo: pessoa e modelo só texto; o resto dá 400 sem gravar [D6]", async () => {
    const m = await criarModelo();
    for (const corpo of [
      { pessoa: [ficha.desligada], modelo: m.id },
      { pessoa: ficha.desligada, modelo: null },
      { pessoa: 5, modelo: m.id },
      { pessoa: ficha.desligada },
      {},
    ]) {
      expect((await post(`${D}/checklists`, corpo)).status, JSON.stringify(corpo)).toBe(400);
    }
    expect(await prisma.checklistRun.count({ where: { organizationId: ORG_ID } })).toBe(0);
  });

  it("um aberto por pessoa: a segunda abertura dá 409, também ao mesmo tempo; depois de cancelar ou concluir, abre de novo", async () => {
    const m = await criarModelo({ nome: "Um item", itens: [ITEM("Único")] });
    const id = await abrir(ficha.desligada, m.id);
    expect((await post(`${D}/checklists`, { pessoa: ficha.desligada, modelo: m.id })).status).toBe(409);
    await post(`${D}/checklists/${id}/cancelar`, { motivo: "engano" });
    const segundo = await abrir(ficha.desligada, m.id);
    const [item] = await itensDoBanco(segundo);
    await marcar(segundo, item.id, { feito: true });
    expect((await post(`${D}/checklists/${segundo}/concluir`, {})).status).toBe(200);
    await abrir(ficha.desligada, m.id);

    const [a, b] = await Promise.all([
      post(`${D}/checklists`, { pessoa: ficha.outra, modelo: m.id }),
      post(`${D}/checklists`, { pessoa: ficha.outra, modelo: m.id }),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect(await prisma.checklistRun.count({ where: { profileId: ficha.outra } })).toBe(1);
  });
});

describe("dia do desligamento [D4]", () => {
  it("instante fora da meia-noite UTC conta o dia de São Paulo; meia-noite UTC conta o dia UTC", async () => {
    const m = await criarModelo({ nome: "Dez dias", itens: [ITEM("Prazo", { prazo_dias: 10 })] });
    await prisma.employeeProfile.update({ where: { id: ficha.desligada }, data: { dismissedAt: new Date("2026-12-05T02:30:00Z") } });
    const tarde = await ver(await abrir(ficha.desligada, m.id));
    expect(tarde.desligamento_contado).toBe("2026-12-04");
    expect(tarde.itens[0].prazo).toBe("2026-12-14");
    await limpar();
    const m2 = await criarModelo({ nome: "Dez dias", itens: [ITEM("Prazo", { prazo_dias: 10 })] });
    await prisma.employeeProfile.update({ where: { id: ficha.desligada }, data: { dismissedAt: new Date("2026-12-05T00:00:00Z") } });
    const meiaNoite = await ver(await abrir(ficha.desligada, m2.id));
    expect(meiaNoite.desligamento_contado).toBe("2026-12-05");
    expect(meiaNoite.itens[0].prazo).toBe("2026-12-15");
  });
});

describe("data do desligamento alterada depois de abrir [D5]", () => {
  it("o checklist guarda a data contada; o GET devolve a atual; reverter devolve nulo", async () => {
    const m = await criarModelo();
    const id = await abrir(ficha.desligada, m.id);
    const antes = await itensDoBanco(id);
    await prisma.employeeProfile.update({ where: { id: ficha.desligada }, data: { dismissedAt: new Date("2026-12-02T00:00:00Z") } });
    const c = await ver(id);
    expect([c.desligamento_contado, c.desligamento_atual]).toEqual(["2026-11-30", "2026-12-02"]);
    expect(await itensDoBanco(id)).toEqual(antes);
    const lista = (await get(`${D}/checklists/abertos`)).body.checklists;
    expect(lista.find((x: { id: string }) => x.id === id)).toMatchObject({ desligamento_contado: "2026-11-30", desligamento_atual: "2026-12-02" });
    // Instante fora da meia-noite UTC: 02h30 UTC de 05/12 é 23h30 de 04/12 em São Paulo, como a ficha mostra. [D4]
    await prisma.employeeProfile.update({ where: { id: ficha.desligada }, data: { dismissedAt: new Date("2026-12-05T02:30:00Z") } });
    expect((await ver(id)).desligamento_atual).toBe("2026-12-04");
    const lista2 = (await get(`${D}/checklists/abertos`)).body.checklists;
    expect(lista2.find((x: { id: string }) => x.id === id).desligamento_atual).toBe("2026-12-04");
    await prisma.employeeProfile.update({ where: { id: ficha.desligada }, data: { dismissedAt: null } });
    expect((await ver(id)).desligamento_atual).toBeNull();
  });
});

describe("marcar item [F1B] [D2] [D3] [D6]", () => {
  it("feito grava quem e quando; desmarcar limpa; a observação fica; a auditoria registra", async () => {
    const id = await abrir(ficha.desligada, (await criarModelo()).id);
    const [item] = await itensDoBanco(id);
    const r1 = await marcar(id, item.id, { feito: true, observacao: "linha 1\nlinha\t2" });
    expect(r1.status).toBe(200);
    let salvo = await prisma.checklistRunItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(salvo).toMatchObject({ done: true, doneById: masterId, note: "linha 1\nlinha\t2" });
    expect(salvo.doneAt).toBeInstanceOf(Date);
    const quando = salvo.doneAt;
    // Outra pessoa marcar de novo, só mexendo na observação, não troca quem nem quando.
    const rhMarca = await request(app).patch(`${D}/checklists/${id}/itens/${item.id}`).set(as(tokenRh)).send({ feito: true, observacao: "outra" });
    expect(rhMarca.status, JSON.stringify(rhMarca.body)).toBe(200);
    salvo = await prisma.checklistRunItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(salvo).toMatchObject({ done: true, doneById: masterId, doneAt: quando, note: "outra" });
    // Sem observação no corpo, a observação fica como está.
    await marcar(id, item.id, { feito: false });
    salvo = await prisma.checklistRunItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(salvo).toMatchObject({ done: false, doneById: null, doneAt: null, note: "outra" });
    const c = await ver(id);
    expect(c.itens[0]).toMatchObject({ feito: false, feito_por: null, observacao: "outra" });
    const trilha = await prisma.auditEvent.findMany({ where: { entityId: id }, orderBy: { createdAt: "asc" } });
    expect(trilha.map((t) => t.action)).toEqual(["CHECKLIST_OPENED", "CHECKLIST_ITEM_DONE", "CHECKLIST_ITEM_DONE", "CHECKLIST_ITEM_UNDONE"]);
    expect(trilha[1].before).toMatchObject({ item: item.id, feito: false });
    expect(trilha[1].after).toMatchObject({ item: item.id, feito: true });
    // Observação só com espaço, quebra de linha e tabulação vira nula.
    await marcar(id, item.id, { feito: false, observacao: " \n\t " });
    expect((await prisma.checklistRunItem.findUniqueOrThrow({ where: { id: item.id } })).note).toBeNull();
  });

  it("item de outro checklist da mesma empresa na URL: 404, nada gravado nos dois [D2]", async () => {
    const m = await criarModelo();
    const a = await abrir(ficha.desligada, m.id);
    const b = await abrir(ficha.outra, m.id);
    const [itemDeB] = await itensDoBanco(b);
    const antesA = await itensDoBanco(a);
    const antesB = await itensDoBanco(b);
    expect((await marcar(a, itemDeB.id, { feito: true })).status).toBe(404);
    expect(await itensDoBanco(a)).toEqual(antesA);
    expect(await itensDoBanco(b)).toEqual(antesB);
  });

  it("checklist de outra empresa ou inexistente: 404 sem gravar, no item, no concluir e no cancelar [D1]", async () => {
    const fora = await prisma.checklistRun.create({
      data: {
        organizationId: outraOrg,
        type: "DISMISSAL",
        templateName: "Fora",
        profileId: ficha.deFora,
        baseDate: new Date("2026-11-30T00:00:00Z"),
        openedById: masterId,
        openSlot: `${ficha.deFora}:DISMISSAL`,
        items: { create: [{ order: 1, title: "X", required: true }] },
      },
      include: { items: true },
    });
    const X = "00000000-0000-4000-8000-000000000000";
    for (const run of [fora.id, X]) {
      expect((await marcar(run, fora.items[0].id, { feito: true })).status).toBe(404);
      expect((await post(`${D}/checklists/${run}/concluir`, {})).status).toBe(404);
      expect((await post(`${D}/checklists/${run}/cancelar`, { motivo: "x" })).status).toBe(404);
      expect((await get(`${D}/checklists/${run}`)).status).toBe(404);
    }
    expect(await prisma.checklistRun.findUniqueOrThrow({ where: { id: fora.id }, include: { items: true } })).toEqual(fora);
  });

  it("tipos e textos do corpo: 400 sem gravar [D3] [D6]", async () => {
    const id = await abrir(ficha.desligada, (await criarModelo()).id);
    const [item] = await itensDoBanco(id);
    const passaram: string[] = [];
    for (const corpo of [
      { feito: "true" },
      { feito: null },
      { feito: 1 },
      {},
      { feito: true, observacao: 5 },
      { feito: true, observacao: "a\u0000b" },
      { feito: true, observacao: "a\u0007b" },
      { feito: true, observacao: "a\u0085b" },
      { feito: true, observacao: "a\u009fb" },
      { feito: true, observacao: "o".repeat(2001) },
      { feito: true, extra: 1 },
    ]) {
      const res = await marcar(id, item.id, corpo);
      if (res.status !== 400) passaram.push(`${JSON.stringify(corpo)}: ${res.status}`);
    }
    expect(passaram).toEqual([]);
    expect(await prisma.checklistRunItem.findUniqueOrThrow({ where: { id: item.id } })).toEqual(item);
  });
});

describe("concluir e cancelar [F1B] [D3] [D6]", () => {
  it("com obrigatório pendente, 409 com os títulos; com só o opcional pendente, conclui; depois tudo é só leitura", async () => {
    const id = await abrir(ficha.desligada, (await criarModelo()).id);
    const itens = await itensDoBanco(id);
    await marcar(id, itens[0].id, { feito: true });
    const falta = await post(`${D}/checklists/${id}/concluir`, {});
    expect(falta.status).toBe(409);
    expect(falta.body.message).toBe("Faltam itens obrigatórios: Exame.");
    await marcar(id, itens[1].id, { feito: true });
    expect((await post(`${D}/checklists/${id}/concluir`, {})).status).toBe(200);
    const run = await prisma.checklistRun.findUniqueOrThrow({ where: { id } });
    expect(run).toMatchObject({ concludedById: masterId, openSlot: null, canceledAt: null });
    expect(run.concludedAt).toBeInstanceOf(Date);
    expect((await marcar(id, itens[2].id, { feito: true })).status).toBe(409);
    expect((await post(`${D}/checklists/${id}/concluir`, {})).status).toBe(409);
    expect((await post(`${D}/checklists/${id}/cancelar`, { motivo: "x" })).status).toBe(409);
    expect((await prisma.checklistRunItem.findUniqueOrThrow({ where: { id: itens[2].id } })).done).toBe(false);
    const trilha = await prisma.auditEvent.findMany({ where: { entityId: id, action: "CHECKLIST_CONCLUDED" } });
    expect(trilha).toHaveLength(1);
  });

  it("cancelar pede motivo em texto; grava quem, quando e o motivo; depois é só leitura", async () => {
    const id = await abrir(ficha.desligada, (await criarModelo()).id);
    const passaram: string[] = [];
    for (const corpo of [{}, { motivo: "" }, { motivo: "   " }, { motivo: {} }, { motivo: 5 }, { motivo: "a\u0000b" }, { motivo: "m".repeat(501) }, { motivo: "x", extra: 1 }]) {
      const res = await post(`${D}/checklists/${id}/cancelar`, corpo);
      if (res.status !== 400) passaram.push(`${JSON.stringify(corpo)}: ${res.status}`);
    }
    expect(passaram).toEqual([]);
    expect((await prisma.checklistRun.findUniqueOrThrow({ where: { id } })).canceledAt).toBeNull();
    expect((await post(`${D}/checklists/${id}/cancelar`, { motivo: "m".repeat(500) })).status).toBe(200);
    const run = await prisma.checklistRun.findUniqueOrThrow({ where: { id } });
    expect(run).toMatchObject({ canceledById: masterId, cancelReason: "m".repeat(500), openSlot: null, concludedAt: null });
    const [item] = await itensDoBanco(id);
    expect((await marcar(id, item.id, { feito: true })).status).toBe(409);
    expect((await post(`${D}/checklists/${id}/concluir`, {})).status).toBe(409);
    const trilha = await prisma.auditEvent.findFirstOrThrow({ where: { entityId: id, action: "CHECKLIST_CANCELED" } });
    expect(trilha.after).toEqual({ motivo: "m".repeat(500) });
  });
});

describe("corrida entre marcar, concluir e cancelar [D1]", () => {
  it("desmarcar ∥ concluir, 30 vezes: nunca termina concluído com obrigatório pendente", async () => {
    const m = await criarModelo({ nome: "Dois", itens: [ITEM("A"), ITEM("B")] });
    const placar = { concluiu: 0, desmarcou: 0 };
    for (let n = 0; n < 30; n++) {
      const id = await abrir(ficha.desligada, m.id);
      const itens = await itensDoBanco(id);
      for (const i of itens) await marcar(id, i.id, { feito: true });
      const [d, c] = await Promise.all([marcar(id, itens[1].id, { feito: false }), post(`${D}/checklists/${id}/concluir`, {})]);
      const run = await prisma.checklistRun.findUniqueOrThrow({ where: { id }, include: { items: true } });
      const pendente = run.items.some((i) => i.required && !i.done);
      expect(Boolean(run.concludedAt && pendente), `rodada ${n}: ${d.status}/${c.status}`).toBe(false);
      expect([d.status, c.status].sort(), `rodada ${n}`).toEqual([200, 409]);
      if (c.status === 200) placar.concluiu++;
      else placar.desmarcou++;
      if (!run.concludedAt) await post(`${D}/checklists/${id}/cancelar`, { motivo: "fim da rodada" });
    }
    expect(placar.concluiu + placar.desmarcou).toBe(30);
  });

  it("marcar ∥ cancelar, 30 vezes: nenhum item muda depois do cancelamento", async () => {
    const m = await criarModelo({ nome: "Um", itens: [ITEM("A")] });
    for (let n = 0; n < 30; n++) {
      const id = await abrir(ficha.desligada, m.id);
      const [item] = await itensDoBanco(id);
      const [mk, cc] = await Promise.all([marcar(id, item.id, { feito: true }), post(`${D}/checklists/${id}/cancelar`, { motivo: "corrida" })]);
      expect(cc.status, `rodada ${n}`).toBe(200);
      const run = await prisma.checklistRun.findUniqueOrThrow({ where: { id }, include: { items: true } });
      if (mk.status === 200) {
        expect(run.items[0].doneAt!.getTime(), `rodada ${n}`).toBeLessThanOrEqual(run.canceledAt!.getTime());
      } else {
        expect(mk.status, `rodada ${n}`).toBe(409);
        expect(run.items[0].done, `rodada ${n}`).toBe(false);
      }
    }
  });
});

describe("histórico e abertos [F1B] [D2]", () => {
  it("?pessoa=: outra empresa ou inexistente dá 404; da empresa sem checklist, lista vazia; sem pessoa, 400", async () => {
    expect((await get(`${D}/checklists?pessoa=${ficha.deFora}`)).status).toBe(404);
    expect((await get(`${D}/checklists?pessoa=00000000-0000-4000-8000-000000000000`)).status).toBe(404);
    const vazio = await get(`${D}/checklists?pessoa=${ficha.ativa}`);
    expect([vazio.status, vazio.body.checklists]).toEqual([200, []]);
    expect((await get(`${D}/checklists`)).status).toBe(400);
    const id = await abrir(ficha.desligada, (await criarModelo()).id);
    const h = await get(`${D}/checklists?pessoa=${ficha.desligada}`);
    expect(h.body.checklists).toEqual([
      expect.objectContaining({ id, modelo: "Modelo de teste", feitos: 0, total: 3, concluido_em: null, cancelado_em: null }),
    ]);
  });

  it("abertos: só os da empresa ainda abertos; vencido pelo dia de São Paulo", async () => {
    const m = await criarModelo();
    const id = await abrir(ficha.desligada, m.id);
    const fechado = await abrir(ficha.outra, m.id);
    await post(`${D}/checklists/${fechado}/cancelar`, { motivo: "x" });
    // Um aberto de outra empresa, com item vencido, não entra na lista.
    await prisma.checklistRun.create({
      data: {
        organizationId: outraOrg,
        type: "DISMISSAL",
        templateName: "Fora",
        profileId: ficha.deFora,
        baseDate: new Date("2026-11-30T00:00:00Z"),
        openedById: masterId,
        openSlot: `${ficha.deFora}:DISMISSAL`,
        items: { create: [{ order: 1, title: "X", required: true, dueDate: new Date("2026-11-30T00:00:00Z") }] },
      },
    });
    // Prazo do primeiro item em 03/12. Às 23h59 de 03/12 em São Paulo ainda não venceu; às 00h00 de 04/12, sim.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-04T02:59:00Z"));
    let lista = (await get(`${D}/checklists/abertos`)).body;
    expect(lista.hoje).toBe("2026-12-03");
    expect(lista.checklists.map((x: { id: string }) => x.id)).toEqual([id]);
    // O item com prazo em 30/11 já venceu.
    expect(lista.checklists[0]).toMatchObject({ vencidos: 1, feitos: 0, total: 3, pessoa: { id: ficha.desligada, nome: "Desligada F1B" } });
    // O GET do checklist conta igual: prazo hoje ainda não venceu.
    expect((await ver(id)).itens.map((i: { vencido: boolean }) => i.vencido)).toEqual([false, true, false]);
    vi.setSystemTime(new Date("2026-12-04T03:00:00Z"));
    lista = (await get(`${D}/checklists/abertos`)).body;
    expect(lista.hoje).toBe("2026-12-04");
    expect(lista.checklists[0].vencidos).toBe(2);
    expect((await ver(id)).itens.map((i: { vencido: boolean }) => i.vencido)).toEqual([true, true, false]);
  });
});

describe("o desligamento que já existe não muda [F1B]", () => {
  it("desligar pela rota de sempre não cria checklist; reverter não mexe no checklist aberto", async () => {
    const pessoa = await novaFicha(ORG_ID, "Desligar F1B", null);
    const des = await post(`/api/employee-profiles/${pessoa}/desligamento`, { dismissed_at: "2026-12-01", reason: "teste" });
    expect(des.status, JSON.stringify(des.body)).toBe(200);
    expect(await prisma.checklistRun.count({ where: { profileId: pessoa } })).toBe(0);
    const id = await abrir(pessoa, (await criarModelo()).id);
    const antes = await prisma.checklistRun.findUniqueOrThrow({ where: { id }, include: { items: true } });
    expect(antes.baseDate.toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect((await post(`/api/employee-profiles/${pessoa}/reverter-desligamento`, {})).status).toBe(200);
    expect(await prisma.checklistRun.findUniqueOrThrow({ where: { id }, include: { items: true } })).toEqual(antes);
    expect((await ver(id)).desligamento_atual).toBeNull();
  });
});
