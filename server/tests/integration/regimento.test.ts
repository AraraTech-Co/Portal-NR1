import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Express } from "express";
import request from "supertest";
import { createApp } from "../../src/app";
import prisma from "../../src/model/prisma";
import { CANAL_ERRADO, modelosBase } from "../../src/helper/contrato";

/**
 * Regimento interno, fatia 3-2, pelas rotas de verdade: o assistente grava o
 * corpo montado e a origem, a regra das variáveis segue o tipo gravado no
 * banco, a forma da prévia e da geração vem do modelo e não da requisição,
 * a filial é da empresa e ativa, e o canal de denúncia confere a empresa e o
 * Origin. [R1]–[R7] [N1]–[N5]
 *
 * Exige a organização do `scripts/seed-teste-org.ts`. As filiais e fichas
 * criadas aqui são apagadas no fim.
 */
const ORG_ID = "aaaaaaaa-0001-4000-8000-000000000001";
const EST = "aaaaaaaa-0001-4000-8000-000000000011";
const SENHA = "teste1234";
const MODULO = "ferramenta_contrato";
const C = "/api/ferramentas/contrato";
const NAO_EXISTE = "00000000-0000-4000-8000-000000000000";
const CANAL = `http://localhost:5173/canal/${ORG_ID}`;
const as = (t: string) => ({ Authorization: `Bearer ${t}` });

let app: Express;
let token: string;
let uidMaster: string;
let outraOrg: string;
const criados = { usuarios: [] as string[], filiais: [] as string[] };
const f = {} as { loja: string; arquivada: string; filialFora: string; ana: string };

const sufixo = () => `${Date.now()}${Math.random().toString().slice(2, 8)}`;

const api = {
  get: (url: string) => request(app).get(`${C}${url}`).set(as(token)),
  post: (url: string, body: unknown, origem?: string) => {
    const r = request(app).post(`${C}${url}`).set(as(token));
    return (origem ? r.set("Origin", origem) : r).send(body as object);
  },
  patch: (url: string, body: unknown) => request(app).patch(`${C}${url}`).set(as(token)).send(body as object),
};

const REGIMENTO = "# Regimento de {{empregador}}\n\nCNPJ {{cnpj}}. Unidade: {{unidade}}.\n\n## Jornada\n\n{{jornada}}.\n\n## Canal\n\n{{canal_de_denuncia}}\n";

type ModeloSaida = { id: string; versao: number; tipo: string; corpo: string; variaveis: { da_ficha: string[]; livres: string[]; tem_salario: boolean } };

async function regimento(corpo = REGIMENTO, nome = "Regimento de teste") {
  const res = await api.post("/modelos", { nome, tipo: "INTERNAL_RULES", corpo });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.modelo as ModeloSaida;
}

async function contrato(corpo = "Contrato de {{nome}}. Canal: {{canal_de_denuncia}}.") {
  const res = await api.post("/modelos", { nome: "Contrato com canal", tipo: "CONTRACT", corpo });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.modelo as ModeloSaida;
}

const docsDaOrg = () => prisma.generatedDocument.findMany({ where: { organizationId: ORG_ID } });

async function limpar() {
  const modelos = (await prisma.docTemplate.findMany({ where: { organizationId: ORG_ID }, select: { id: true } })).map((m) => m.id);
  const docs = (await docsDaOrg()).map((d) => d.id);
  await prisma.auditEvent.deleteMany({ where: { entityType: { in: ["DocTemplate", "GeneratedDocument"] }, entityId: { in: [...modelos, ...docs] } } });
  await prisma.generatedDocument.deleteMany({ where: { organizationId: ORG_ID } });
  await prisma.docTemplate.deleteMany({ where: { organizationId: ORG_ID } });
}

beforeAll(async () => {
  app = createApp();
  const login = await request(app).post("/api/auth").send({ login: "teste.rh", password: SENHA });
  expect(login.status).toBe(200);
  token = login.body.token;
  uidMaster = (await prisma.user.findFirstOrThrow({ where: { login: "teste.master" } })).id;
  const filial = async (dados: Record<string, unknown>, org = ORG_ID) => {
    const e = await prisma.establishment.create({ data: { organizationId: org, name: `Filial ${sufixo()}`, ...dados } });
    criados.filiais.push(e.id);
    return e.id;
  };
  f.loja = await filial({ name: `Loja Regimento ${sufixo()}`, legalName: "Loja Regimento Ltda", taxId: "12345678000190", address: "Rua do Teste, 10" });
  f.arquivada = await filial({ archivedAt: new Date() });
  outraOrg = (await prisma.organization.create({ data: { name: `Outra F3-2 ${Date.now()}` } })).id;
  f.filialFora = await filial({}, outraOrg);
  const u = await prisma.user.create({ data: { login: `f32.${sufixo()}`, name: "Ana Regimento", passwordHash: "x" } });
  criados.usuarios.push(u.id);
  f.ana = (await prisma.employeeProfile.create({ data: { organizationId: ORG_ID, userId: u.id, establishmentId: EST, taxId: sufixo().slice(-11) } })).id;
  await prisma.organizationModule.upsert({
    where: { organizationId_moduleId: { organizationId: ORG_ID, moduleId: MODULO } },
    create: { organizationId: ORG_ID, moduleId: MODULO, enabledById: uidMaster },
    update: {},
  });
});

beforeEach(async () => {
  await limpar();
});

afterAll(async () => {
  await limpar();
  await prisma.organizationModule.deleteMany({ where: { organizationId: ORG_ID, moduleId: MODULO } });
  await prisma.employeeProfile.deleteMany({ where: { id: f.ana } });
  await prisma.establishment.deleteMany({ where: { id: { in: criados.filiais } } });
  await prisma.organization.delete({ where: { id: outraOrg } });
  await prisma.user.deleteMany({ where: { id: { in: criados.usuarios } } });
});

describe("modelos do regimento [R1] [R2] [R4] [N2]", () => {
  it("o modelo-base vem com tipo, preâmbulo e seções; o assistente grava o corpo montado e a origem", async () => {
    const bases = (await api.get("/modelos-base")).body.modelos as { chave: string; tipo: string; secoes?: { titulo: string }[]; preambulo?: string }[];
    const r = bases.find((b) => b.chave === "regimento-interno")!;
    expect(r.tipo).toBe("INTERNAL_RULES");
    expect(r.secoes!).toHaveLength(6);
    expect(bases.filter((b) => b.tipo === "CONTRACT").every((b) => b.secoes === undefined)).toBe(true);

    const base = modelosBase().find((b) => b.chave === "regimento-interno")!;
    const montado = `${base.preambulo}\n\n## ${base.secoes![0].titulo}\n\nTexto meu.\n`;
    const res = await api.post("/modelos", { base: "regimento-interno", nome: "Regimento da loja", corpo: montado });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const linha = await prisma.docTemplate.findUniqueOrThrow({ where: { id: res.body.modelo.id } });
    expect([linha.kind, linha.body, linha.baseKey, linha.baseVersion, linha.name, linha.legalReviewStatus]).toEqual([
      "INTERNAL_RULES",
      montado,
      "regimento-interno",
      base.versao,
      "Regimento da loja",
      "PENDING",
    ]);
    const aud = await prisma.auditEvent.findFirstOrThrow({ where: { entityId: linha.id, action: "DOC_TEMPLATE_CREATED" } });
    expect((aud.after as { tipo: string }).tipo).toBe("INTERNAL_RULES");

    const copia = await api.post("/modelos", { base: "regimento-interno" });
    expect([copia.status, copia.body.modelo.tipo, copia.body.modelo.corpo]).toEqual([201, "INTERNAL_RULES", base.corpo]);
    expect((await api.post("/modelos", { base: "regimento-interno", tipo: "CONTRACT" })).status).toBe(400);
  });

  it("variável da pessoa e salário recusam no regimento ao criar, pelo assistente e no PATCH; nada muda", async () => {
    for (const corpo of ["{{cpf}}", "Linha\n{{nome}}", "{{salario}}", "{{remuneracao}}"]) {
      const res = await api.post("/modelos", { nome: "R", tipo: "INTERNAL_RULES", corpo });
      expect(res.status, corpo).toBe(400);
    }
    expect((await api.post("/modelos", { base: "regimento-interno", corpo: "{{cpf}}" })).body.message).toBe(
      "Linha 1: {{cpf}} é da ficha de uma pessoa; o regimento é da empresa.",
    );
    expect(await prisma.docTemplate.count({ where: { organizationId: ORG_ID } })).toBe(0);

    const m = await regimento();
    const res = await api.patch(`/modelos/${m.id}`, { versao: 1, corpo: "Oi {{nome}}" });
    expect([res.status, res.body.message]).toEqual([400, "Linha 1: {{nome}} é da ficha de uma pessoa; o regimento é da empresa."]);
    const linha = await prisma.docTemplate.findUniqueOrThrow({ where: { id: m.id } });
    expect([linha.version, linha.body]).toEqual([1, REGIMENTO]);
    /* O contrato com {{nome}} continua valendo no PATCH. */
    const c = await contrato();
    expect((await api.patch(`/modelos/${c.id}`, { versao: 1, corpo: "{{nome}} {{cpf}}" })).status).toBe(200);
  });

  it("o GET do modelo calcula as variáveis pela regra do tipo gravado", async () => {
    const m = await regimento();
    const lido = (await api.get(`/modelos/${m.id}`)).body.modelo as ModeloSaida;
    expect(lido.tipo).toBe("INTERNAL_RULES");
    expect(lido.variaveis).toEqual({ da_ficha: ["empregador", "cnpj", "unidade", "canal_de_denuncia"], livres: ["jornada"], tem_salario: false });
    /* Um regimento gravado com variável da pessoa (só pelo banco) não é mostrado como se fosse contrato. */
    await prisma.docTemplate.update({ where: { id: m.id }, data: { body: "{{cpf}}" } });
    const res = await api.get(`/modelos/${m.id}`);
    expect([res.status, res.body.message]).toEqual([400, "Linha 1: {{cpf}} é da ficha de uma pessoa; o regimento é da empresa."]);
  });

  it("?tipo= filtra a lista de modelos; sem ele vêm os dois; tipo inválido dá 400", async () => {
    const r = await regimento();
    const c = await contrato();
    const ids = async (q: string) => ((await api.get(`/modelos${q}`)).body.modelos as { id: string }[]).map((m) => m.id).sort();
    expect(await ids("")).toEqual([r.id, c.id].sort());
    expect(await ids("?tipo=CONTRACT")).toEqual([c.id]);
    expect(await ids("?tipo=INTERNAL_RULES")).toEqual([r.id]);
    expect((await api.get("/modelos?tipo=contract")).status).toBe(400);
  });
});

describe("prévia e geração do regimento [R4] [N1]", () => {
  it("a forma do corpo vem do tipo gravado: regimento com pessoa, sem filial e contrato com filial dão 400, sem gravar", async () => {
    const r = await regimento();
    const c = await contrato();
    /* A mensagem diz qual regra recusou: a forma do tipo gravado, nunca a que a requisição sugere. */
    const PESSOA = "Campo desconhecido: pessoa.";
    const FILIAL = "Campo desconhecido: filial.";
    const SEM_FILIAL = "Informe a filial, ou null para a empresa inteira.";
    const casos: [string, unknown, string][] = [
      [`/modelos/${r.id}/previa`, { versao: 1, pessoa: f.ana, campos: {} }, PESSOA],
      [`/modelos/${r.id}/previa`, { versao: 1, campos: {} }, SEM_FILIAL],
      [`/modelos/${r.id}/previa`, { versao: 1, filial: null, pessoa: f.ana }, PESSOA],
      [`/modelos/${c.id}/previa`, { versao: 1, pessoa: f.ana, filial: null }, FILIAL],
      [`/modelos/${c.id}/previa`, { versao: 1, filial: null }, FILIAL],
      ["/documentos", { modelo: r.id, versao: 1, pessoa: f.ana, campos: { jornada: "x" } }, PESSOA],
      ["/documentos", { modelo: r.id, versao: 1, campos: { jornada: "x" } }, SEM_FILIAL],
      ["/documentos", { modelo: c.id, versao: 1, pessoa: f.ana, filial: null }, FILIAL],
      ["/documentos", { modelo: c.id, versao: 1, filial: null, campos: {} }, FILIAL],
    ];
    for (const [url, corpo, msg] of casos) {
      const res = await api.post(url, corpo);
      expect([res.status, res.body.message], `${url} ${JSON.stringify(corpo)}`).toEqual([400, msg]);
    }
    expect(await docsDaOrg()).toEqual([]);
  });

  it("prévia e geração leem o corpo pela regra do tipo gravado [N2]", async () => {
    const r = await regimento();
    /* Só pelo banco um regimento chega a ter variável da pessoa; a prévia e a geração recusam como regimento. */
    await prisma.docTemplate.update({ where: { id: r.id }, data: { body: "Regimento de {{nome}}." } });
    const msg = "Linha 1: {{nome}} é da ficha de uma pessoa; o regimento é da empresa.";
    const prev = await api.post(`/modelos/${r.id}/previa`, { versao: 1, filial: null, campos: {} });
    expect([prev.status, prev.body.message]).toEqual([400, msg]);
    const ger = await api.post("/documentos", { modelo: r.id, versao: 1, filial: null, campos: {} });
    expect([ger.status, ger.body.message]).toEqual([400, msg]);
    expect(await docsDaOrg()).toEqual([]);
  });

  it("filial de outra empresa dá 404 e arquivada dá 400, na prévia e na geração, sem gravar", async () => {
    const r = await regimento();
    for (const url of [`/modelos/${r.id}/previa`, "/documentos"]) {
      const base = url === "/documentos" ? { modelo: r.id } : {};
      const fora = await api.post(url, { ...base, versao: 1, filial: f.filialFora, campos: {} });
      expect([fora.status, fora.body.message]).toEqual([404, "Filial não encontrada."]);
      const nao = await api.post(url, { ...base, versao: 1, filial: NAO_EXISTE, campos: {} });
      expect(nao.status).toBe(404);
      const arq = await api.post(url, { ...base, versao: 1, filial: f.arquivada, campos: {} });
      expect([arq.status, arq.body.message]).toEqual([400, "A filial está arquivada."]);
    }
    expect(await docsDaOrg()).toEqual([]);
  });

  it("prévia da empresa inteira pede a unidade; a da filial preenche com a filial", async () => {
    const r = await regimento();
    const empresa = await api.post(`/modelos/${r.id}/previa`, { versao: 1, filial: null, campos: {} });
    expect(empresa.status, JSON.stringify(empresa.body)).toBe(200);
    expect(empresa.body.pedidos.map((p: { chave: string }) => p.chave)).toEqual(["unidade", "canal_de_denuncia", "jornada"]);
    expect(empresa.body.tem_salario).toBe(false);
    const loja = await api.post(`/modelos/${r.id}/previa`, { versao: 1, filial: f.loja, campos: {} });
    expect(loja.body.pedidos.map((p: { chave: string }) => p.chave)).toEqual(["canal_de_denuncia", "jornada"]);
    expect(loja.body.conteudo).toContain("Loja Regimento Ltda");
    expect(loja.body.conteudo).toContain("12\\.345\\.678\\/0001\\-90");
    expect(await docsDaOrg()).toEqual([]);
  });

  it("gera para a empresa inteira e para a filial: sem pessoa, com a filial, título, tipo e PENDING; auditoria sem valores", async () => {
    const r = await regimento();
    const empresa = await api.post("/documentos", { modelo: r.id, versao: 1, filial: null, campos: { unidade: "Todas", canal_de_denuncia: CANAL, jornada: "Jornada Secreta" } });
    expect(empresa.status, JSON.stringify(empresa.body)).toBe(201);
    const loja = await api.post("/documentos", { modelo: r.id, versao: 1, filial: f.loja, campos: { canal_de_denuncia: CANAL, jornada: "Jornada Secreta" } });
    expect(loja.status, JSON.stringify(loja.body)).toBe(201);
    const nomeDaLoja = (await prisma.establishment.findUniqueOrThrow({ where: { id: f.loja } })).name;

    const [d1, d2] = await Promise.all([empresa, loja].map((x) => prisma.generatedDocument.findUniqueOrThrow({ where: { id: x.body.documento.id } })));
    expect([d1.kind, d1.profileId, d1.personName, d1.establishmentId, d1.title, d1.legalReviewStatus]).toEqual([
      "INTERNAL_RULES",
      null,
      null,
      null,
      "Regimento de teste — Empresa inteira",
      "PENDING",
    ]);
    expect([d2.kind, d2.profileId, d2.personName, d2.establishmentId, d2.title]).toEqual(["INTERNAL_RULES", null, null, f.loja, `Regimento de teste — ${nomeDaLoja}`]);
    expect(d2.content).toContain(CANAL.replace(/[!-/:-@[-`{-~]/g, (c) => `\\${c}`));
    expect(empresa.body.documento.filial).toBeNull();
    expect(loja.body.documento.filial).toEqual({ id: f.loja, nome: nomeDaLoja });

    const aud = await prisma.auditEvent.findFirstOrThrow({ where: { entityId: d2.id, action: "GENERATED_DOCUMENT_CREATED" } });
    expect(aud.after).toEqual({ modelo: r.id, versao: 1, tipo: "INTERNAL_RULES", pessoa: null, filial: f.loja, campos: ["canal_de_denuncia", "jornada"] });
    expect(JSON.stringify(aud)).not.toMatch(/Jornada Secreta|canal\//);
  });

  it("a lista de documentos traz a filial e filtra por tipo; tipo inválido dá 400", async () => {
    const r = await regimento();
    const c = await contrato("Contrato de {{nome}}.");
    const g1 = await api.post("/documentos", { modelo: r.id, versao: 1, filial: f.loja, campos: { canal_de_denuncia: CANAL, jornada: "x" } });
    const g2 = await api.post("/documentos", { modelo: c.id, versao: 1, pessoa: f.ana, campos: {} });
    expect([g1.status, g2.status]).toEqual([201, 201]);
    const lista = async (q: string) => (await api.get(`/documentos${q}`)).body as { documentos: { id: string; tipo: string; filial: unknown }[]; total: number };
    const todos = await lista("");
    expect(todos.total).toBe(2);
    expect(todos.documentos.find((d) => d.id === g1.body.documento.id)!.filial).toMatchObject({ id: f.loja });
    expect((await lista("?tipo=INTERNAL_RULES")).documentos.map((d) => d.id)).toEqual([g1.body.documento.id]);
    expect((await lista("?tipo=CONTRACT")).documentos.map((d) => d.id)).toEqual([g2.body.documento.id]);
    expect((await lista(`?pessoa=${f.ana}&tipo=INTERNAL_RULES`)).total).toBe(0);
    expect((await api.get("/documentos?tipo=x")).status).toBe(400);
    expect((await api.get(`/documentos/${g1.body.documento.id}`)).body.documento.filial).toMatchObject({ id: f.loja });
  });

  it("apagar a filial deixa o documento com a empresa, sem a filial e com o conteúdo igual", async () => {
    const r = await regimento();
    const tmp = await prisma.establishment.create({ data: { organizationId: ORG_ID, name: `Filial que some ${sufixo()}` } });
    const g = await api.post("/documentos", { modelo: r.id, versao: 1, filial: tmp.id, campos: { canal_de_denuncia: CANAL, jornada: "x" } });
    expect(g.status, JSON.stringify(g.body)).toBe(201);
    const antes = await prisma.generatedDocument.findUniqueOrThrow({ where: { id: g.body.documento.id } });
    await prisma.establishment.delete({ where: { id: tmp.id } });
    const depois = await prisma.generatedDocument.findUniqueOrThrow({ where: { id: antes.id } });
    expect([depois.establishmentId, depois.content, depois.title]).toEqual([null, antes.content, antes.title]);
  });
});

describe("canal de denúncia [R3] [N4] [N5]", () => {
  it("no regimento: o desta empresa passa; outra empresa, outro caminho e Origin de outro host dão 400, sem gravar", async () => {
    const r = await regimento();
    const corpo = (canal: string) => ({ modelo: r.id, versao: 1, filial: f.loja, campos: { canal_de_denuncia: canal, jornada: "x" } });
    for (const errado of [`http://localhost:5173/canal/${NAO_EXISTE}`, `http://localhost:5173/canal/${ORG_ID}/x`, `/canal/${ORG_ID}`]) {
      const res = await api.post("/documentos", corpo(errado));
      expect([res.status, res.body.message], errado).toEqual([400, CANAL_ERRADO]);
      const prev = await api.post(`/modelos/${r.id}/previa`, { versao: 1, filial: f.loja, campos: { canal_de_denuncia: errado } });
      expect([prev.status, prev.body.message], errado).toEqual([400, CANAL_ERRADO]);
    }
    const outroHost = await api.post("/documentos", corpo(CANAL), "http://192.168.0.10:5173");
    expect([outroHost.status, outroHost.body.message]).toEqual([400, CANAL_ERRADO]);
    expect(await docsDaOrg()).toEqual([]);
    expect((await api.post("/documentos", corpo(CANAL), "http://localhost:5173")).status).toBe(201);
  });

  it("no contrato vale a mesma regra: valor certo 201, outra empresa 400 [N5]", async () => {
    const c = await contrato();
    expect(c.variaveis.da_ficha).toEqual(["nome", "canal_de_denuncia"]);
    const errado = await api.post("/documentos", { modelo: c.id, versao: 1, pessoa: f.ana, campos: { canal_de_denuncia: `http://localhost:5173/canal/${NAO_EXISTE}` } });
    expect([errado.status, errado.body.message]).toEqual([400, CANAL_ERRADO]);
    const faltando = await api.post("/documentos", { modelo: c.id, versao: 1, pessoa: f.ana, campos: {} });
    expect([faltando.status, faltando.body.message]).toEqual([400, "Preencha antes de gerar: canal_de_denuncia."]);
    expect(await docsDaOrg()).toEqual([]);
    const certo = await api.post("/documentos", { modelo: c.id, versao: 1, pessoa: f.ana, campos: { canal_de_denuncia: CANAL } });
    expect(certo.status, JSON.stringify(certo.body)).toBe(201);
  });
});
