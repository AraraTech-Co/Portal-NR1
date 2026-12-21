import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Express } from "express";
import request from "supertest";
import { createApp } from "../../src/app";
import prisma from "../../src/model/prisma";
import matriz from "../../config/module-access.json";
import { MARCADOR_DO_SALARIO, modelosBase } from "../../src/helper/contrato";

/**
 * Contrato e regimento, fatia 3-1, pelas rotas de verdade: modelos copiados
 * ou do zero, corpo estrito sem APPROVED, trava de versão, arquivado, prévia
 * e geração com campos estritos, salário que nunca entra, ficha vazia que não
 * volta ao cadastro, conferência da folha, vínculo e desligada, documento
 * congelado e ficha apagada. [F3] [A1]–[A13] [B2] [B3] [L4] [L5]
 *
 * Exige a organização do `scripts/seed-teste-org.ts`. As fichas criadas aqui
 * não têm acesso ao portal.
 */
const ORG_ID = "aaaaaaaa-0001-4000-8000-000000000001";
const EST = "aaaaaaaa-0001-4000-8000-000000000011";
const SENHA = "teste1234";
const MODULO = "ferramenta_contrato";
const C = "/api/ferramentas/contrato";
const NAO_EXISTE = "00000000-0000-4000-8000-000000000000";
const SEM_FOLHA = "Só quem lê os dados da folha gera e lê contratos.";
const ARQUIVADO = "O modelo está arquivado.";
const VERSAO_VELHA = "O modelo mudou desde que você abriu. Recarregue e tente de novo.";
const as = (t: string) => ({ Authorization: `Bearer ${t}` });
const dia = (s: string) => new Date(`${s}T00:00:00Z`);

let app: Express;
const token: Record<string, string> = {};
const uid: Record<string, string> = {};
let outraOrg: string;
const criados = { usuarios: [] as string[] };
const f = {} as { ana: string; beto: string; terc: string; saindo: string; fora: string; modeloFora: string; docFora: string };

async function entrar(login: string) {
  const res = await request(app).post("/api/auth").send({ login, password: SENHA });
  expect(res.status, `login de ${login}`).toBe(200);
  return res.body.token as string;
}

const sufixo = () => `${Date.now()}${Math.random().toString().slice(2, 8)}`;
async function usuario(nome: string) {
  const u = await prisma.user.create({ data: { login: `f3.${sufixo()}`, name: nome, passwordHash: "x" } });
  criados.usuarios.push(u.id);
  return u.id;
}
const cpf = () => sufixo().slice(-11).padStart(11, "7");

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
  get: (url: string, quem = "rh") => request(app).get(`${C}${url}`).set(as(token[quem])),
  post: (url: string, body: unknown, quem = "rh") => request(app).post(`${C}${url}`).set(as(token[quem])).send(body as object),
  patch: (url: string, body: unknown, quem = "rh") => request(app).patch(`${C}${url}`).set(as(token[quem])).send(body as object),
};

const CORPO = "# Contrato de {{nome}}\n\nCPF {{cpf}}, RG {{rg}}. Salário {{salario}}.\n\nJornada: {{jornada}}.\n";

async function modelo(corpo = CORPO, nome = "Contrato de teste") {
  const res = await api.post("/modelos", { nome, tipo: "CONTRACT", corpo });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.modelo as { id: string; versao: number; corpo: string };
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
  for (const [papel, login] of Object.entries({
    master: "teste.master",
    owner: "teste.owner",
    rh: "teste.rh",
    gerente_geral: "teste.gerentegeral",
    gerente: "teste.gerente",
    colaborador: "teste.colaborador",
  })) {
    token[papel] = await entrar(login);
    uid[papel] = (await prisma.user.findFirstOrThrow({ where: { login } })).id;
  }
  const ficha = async (nome: string, dados: Record<string, unknown> = {}) =>
    (await prisma.employeeProfile.create({ data: { organizationId: ORG_ID, userId: await usuario(nome), establishmentId: EST, ...dados } })).id;
  f.ana = await ficha("Ana Contratada", { taxId: cpf(), registration: `A${sufixo().slice(-6)}`, admittedAt: dia("2026-03-02"), birthDate: dia("1990-07-09") });
  await prisma.employeePayrollData.create({
    data: { organizationId: ORG_ID, profileId: f.ana, rg: "11.222.333-4", pis: "12345678901", ctpsNumber: "1234567", ctpsSeries: "0012", ctpsUf: "SP", address: "Rua B, 20", city: "Campinas" },
  });
  f.beto = await ficha("Beto Sem RG", { taxId: cpf() });
  f.terc = await ficha("Tércio Terceirizado", { taxId: cpf(), bond: "CONTRACTOR" });
  f.saindo = await ficha("Sara Saindo", { taxId: cpf(), dismissedAt: dia("2099-01-01") });

  outraOrg = (await prisma.organization.create({ data: { name: `Outra F3 ${Date.now()}` } })).id;
  f.fora = (await prisma.employeeProfile.create({ data: { organizationId: outraOrg, userId: await usuario("Fora Contrato") } })).id;
  f.modeloFora = (await prisma.docTemplate.create({ data: { organizationId: outraOrg, kind: "CONTRACT", name: "Fora", body: "{{nome}}", createdById: uid.master } })).id;
  f.docFora = (
    await prisma.generatedDocument.create({
      data: { organizationId: outraOrg, templateId: f.modeloFora, templateName: "Fora", templateVersion: 1, kind: "CONTRACT", title: "Fora", content: "Fora", legalReviewStatus: "PENDING", generatedById: uid.master },
    })
  ).id;
  await contratar(true);
});

beforeEach(async () => {
  await limpar();
});

afterAll(async () => {
  await limpar();
  await contratar(false);
  await prisma.organization.delete({ where: { id: outraOrg } });
  await prisma.user.deleteMany({ where: { id: { in: criados.usuarios } } });
});

describe("quem usa [F3] [B3]", () => {
  it("Gerente geral, Gerente e Colaborador recebem 403; sem o módulo no plano, ninguém entra", async () => {
    for (const quem of ["gerente_geral", "gerente", "colaborador"]) {
      expect((await api.get("/modelos", quem)).status, quem).toBe(403);
      expect((await api.post(`/modelos/${NAO_EXISTE}/previa`, {}, quem)).status, quem).toBe(403);
      expect((await api.get("/documentos", quem)).status, quem).toBe(403);
    }
    await contratar(false);
    try {
      const res = await api.get("/modelos", "master");
      expect(res.status).toBe(403);
      expect(res.body.code).toBe("MODULE_NOT_CONTRACTED");
    } finally {
      await contratar(true);
    }
    for (const quem of ["master", "owner", "rh"]) expect((await api.get("/modelos", quem)).status, quem).toBe(200);
  });

  it("com a matriz aberta para quem não lê a folha, prévia, geração e leitura de documento dão 403 antes de ler a ficha", async () => {
    const m = await modelo();
    const linha = (matriz as Record<string, Record<string, string>>).colaborador;
    expect(linha.ferramenta_contrato).toBe("none");
    linha.ferramenta_contrato = "write";
    try {
      expect((await api.get("/modelos", "colaborador")).status).toBe(200);
      for (const res of [
        await api.post(`/modelos/${m.id}/previa`, { versao: 1, pessoa: f.ana }, "colaborador"),
        await api.post("/documentos", { modelo: m.id, versao: 1, pessoa: f.ana, campos: { jornada: "44h" } }, "colaborador"),
        await api.get("/documentos", "colaborador"),
        await api.get(`/documentos/${NAO_EXISTE}`, "colaborador"),
      ]) {
        expect(res.status).toBe(403);
        expect(res.body.message).toBe(SEM_FOLHA);
      }
    } finally {
      linha.ferramenta_contrato = "none";
    }
    expect(await docsDaOrg()).toEqual([]);
  });
});

describe("o nível de cada rota [F3]", () => {
  it("com só leitura no módulo, quem lê a folha lê documentos mas não grava, nem prévia nem geração", async () => {
    const m = await modelo();
    const g = await api.post("/documentos", { modelo: m.id, versao: 1, pessoa: f.ana, campos: { jornada: "44h" } });
    expect(g.status).toBe(201);
    const linha = (matriz as Record<string, Record<string, string>>).gerente_geral;
    expect(linha.ferramenta_contrato).toBe("none");
    linha.ferramenta_contrato = "read";
    try {
      expect((await api.get("/modelos", "gerente_geral")).status).toBe(200);
      expect((await api.get(`/modelos/${m.id}`, "gerente_geral")).status).toBe(200);
      expect((await api.get("/documentos", "gerente_geral")).status).toBe(200);
      expect((await api.get(`/documentos/${g.body.documento.id}`, "gerente_geral")).status).toBe(200);
      for (const res of [
        await api.post(`/modelos/${m.id}/previa`, { versao: 1, pessoa: f.ana }, "gerente_geral"),
        await api.post("/documentos", { modelo: m.id, versao: 1, pessoa: f.ana, campos: { jornada: "44h" } }, "gerente_geral"),
        await api.post("/modelos", { nome: "N", tipo: "CONTRACT", corpo: "{{nome}}" }, "gerente_geral"),
        await api.patch(`/modelos/${m.id}`, { versao: 1, nome: "X" }, "gerente_geral"),
        await api.post(`/modelos/${m.id}/arquivar`, {}, "gerente_geral"),
      ]) {
        expect(res.status).toBe(403);
      }
    } finally {
      linha.ferramenta_contrato = "none";
    }
    expect(await docsDaOrg()).toHaveLength(1);
    expect((await prisma.docTemplate.findUniqueOrThrow({ where: { id: m.id } })).name).toBe("Contrato de teste");
  });
});

describe("modelos [A1] [A6] [B2]", () => {
  it("copia um modelo-base: corpo do arquivo, versão 1, PENDING, de onde veio, e auditoria", async () => {
    const base = modelosBase().find((b) => b.chave === "contrato-prazo-indeterminado")!;
    const res = await api.post("/modelos", { base: base.chave });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.modelo).toMatchObject({ nome: base.nome, tipo: "CONTRACT", versao: 1, situacao_juridica: "PENDING", base: { chave: base.chave, versao: 1 }, corpo: base.corpo });
    expect(res.body.modelo.variaveis.tem_salario).toBe(true);
    const linha = await prisma.docTemplate.findUniqueOrThrow({ where: { id: res.body.modelo.id } });
    expect([linha.organizationId, linha.legalReviewStatus, linha.reviewedById, linha.reviewedAt, linha.createdById]).toEqual([ORG_ID, "PENDING", null, null, uid.rh]);
    const aud = await prisma.auditEvent.findMany({ where: { entityId: linha.id, action: "DOC_TEMPLATE_CREATED" } });
    expect(aud.map((a) => [a.organizationId, a.actorId])).toEqual([[ORG_ID, uid.rh]]);
    expect((await api.post("/modelos", { base: "nao-existe" })).status).toBe(400);
    /* O tipo vem do arquivo-base; com corpo, é o assistente (3-2), validado pela regra do tipo do arquivo. [R4] */
    expect((await api.post("/modelos", { base: base.chave, tipo: "CONTRACT" })).status).toBe(400);
    expect((await api.post("/modelos", { base: base.chave, corpo: "{{x" })).status).toBe(400);
  });

  it("corpo estrito: APPROVED, revisor, data de revisão e chave desconhecida dão 400 sem gravar", async () => {
    for (const extra of [{ legalReviewStatus: "APPROVED" }, { reviewedById: uid.master }, { reviewedAt: "2026-12-04" }, { versao: 1 }, { x: 1 }]) {
      const res = await api.post("/modelos", { nome: "N", tipo: "CONTRACT", corpo: "{{nome}}", ...extra });
      expect(res.status, JSON.stringify(extra)).toBe(400);
    }
    expect((await api.post("/modelos", { nome: "N", tipo: "OUTRO", corpo: "x" })).status).toBe(400);
    expect(await prisma.docTemplate.count({ where: { organizationId: ORG_ID } })).toBe(0);

    /* Com uma mudança válida junto, o 400 só pode vir do corpo estrito, não de "Nada para mudar". [A6] */
    const m = await modelo();
    for (const extra of [{ legalReviewStatus: "APPROVED" }, { reviewedById: uid.master }, { reviewedAt: "2026-12-04" }, { x: 1 }]) {
      const res = await api.patch(`/modelos/${m.id}`, { versao: 1, nome: "Nome trocado", corpo: "{{cpf}}", ...extra });
      expect(res.status, JSON.stringify(extra)).toBe(400);
      expect(res.body.message, JSON.stringify(extra)).toMatch(/^Campo desconhecido: /);
    }
    const linha = await prisma.docTemplate.findUniqueOrThrow({ where: { id: m.id } });
    expect([linha.legalReviewStatus, linha.reviewedById, linha.reviewedAt, linha.version, linha.name, linha.body]).toEqual(["PENDING", null, null, 1, "Contrato de teste", m.corpo]);
  });

  it("sintaxe malformada e salário por outro nome recusam dizendo a linha", async () => {
    const r1 = await api.post("/modelos", { nome: "N", tipo: "CONTRACT", corpo: "ok\n{{ nome }}" });
    expect([r1.status, r1.body.message]).toEqual([400, 'Variável malformada na linha 2: "{{ nome }}". Use {{chave}}, em minúsculas, sem espaço.']);
    const r2 = await api.post("/modelos", { nome: "N", tipo: "CONTRACT", corpo: "{{remuneracao}}" });
    expect([r2.status, r2.body.message]).toEqual([400, "Linha 1: {{remuneracao}}. Use {{salario}}: o salário não é gravado."]);
    const m = await modelo();
    expect((await api.patch(`/modelos/${m.id}`, { versao: 1, corpo: "{{salario_base}}" })).status).toBe(400);
    expect((await prisma.docTemplate.findUniqueOrThrow({ where: { id: m.id } })).body).toBe(CORPO);
  });

  it("outra empresa: 404 em ler, mudar, arquivar, prévia e documento", async () => {
    expect((await api.get(`/modelos/${f.modeloFora}`)).status).toBe(404);
    expect((await api.patch(`/modelos/${f.modeloFora}`, { versao: 1, nome: "X" })).status).toBe(404);
    expect((await api.post(`/modelos/${f.modeloFora}/arquivar`, {})).status).toBe(404);
    expect((await api.post(`/modelos/${f.modeloFora}/previa`, { versao: 1, pessoa: f.ana })).status).toBe(404);
    expect((await api.post("/documentos", { modelo: f.modeloFora, versao: 1, pessoa: f.ana })).status).toBe(404);
    expect((await api.get(`/documentos/${f.docFora}`)).status).toBe(404);
    expect((await api.get("/modelos")).body.modelos.map((m: { id: string }) => m.id)).not.toContain(f.modeloFora);
    expect((await prisma.docTemplate.findUniqueOrThrow({ where: { id: f.modeloFora } })).name).toBe("Fora");
  });
});

describe("versão e arquivado [A4] [A5]", () => {
  it("mudar o corpo sobe a versão; o nome sozinho não; versão velha dá 409 sem gravar", async () => {
    const m = await modelo();
    const r1 = await api.patch(`/modelos/${m.id}`, { versao: 1, nome: "Renomeado" });
    expect([r1.status, r1.body.modelo.versao, r1.body.modelo.nome]).toEqual([200, 1, "Renomeado"]);
    const r2 = await api.patch(`/modelos/${m.id}`, { versao: 1, corpo: "{{nome}} v2" });
    expect([r2.status, r2.body.modelo.versao]).toEqual([200, 2]);
    const r3 = await api.patch(`/modelos/${m.id}`, { versao: 1, corpo: "velho" });
    expect([r3.status, r3.body.message]).toEqual([409, VERSAO_VELHA]);
    const linha = await prisma.docTemplate.findUniqueOrThrow({ where: { id: m.id } });
    expect([linha.version, linha.body, linha.updatedById]).toEqual([2, "{{nome}} v2", uid.rh]);
    const aud = await prisma.auditEvent.findMany({ where: { entityId: m.id, action: "DOC_TEMPLATE_UPDATED" }, orderBy: { createdAt: "asc" } });
    expect(aud.map((a) => [a.before, a.after])).toEqual([
      [{ versao: 1 }, { versao: 1, nome: true, corpo: false }],
      [{ versao: 1 }, { versao: 2, nome: false, corpo: true }],
    ]);
  });

  it("dois PATCH simultâneos com a mesma versão: um 200, um 409, e a versão sobe 1", async () => {
    const m = await modelo();
    const [a, b] = await Promise.all([
      api.patch(`/modelos/${m.id}`, { versao: 1, corpo: "{{nome}} A" }),
      api.patch(`/modelos/${m.id}`, { versao: 1, corpo: "{{nome}} B", nome: "B" }, "master"),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const linha = await prisma.docTemplate.findUniqueOrThrow({ where: { id: m.id } });
    expect(linha.version).toBe(2);
    const vencedor = a.status === 200 ? "{{nome}} A" : "{{nome}} B";
    expect(linha.body).toBe(vencedor);
    expect(linha.name).toBe(a.status === 200 ? "Contrato de teste" : "B");
  });

  it("arquivado: prévia, geração e PATCH dão 409; arquivar de novo também; some da lista", async () => {
    const m = await modelo();
    const r = await api.post(`/modelos/${m.id}/arquivar`, {});
    expect(r.status).toBe(200);
    for (const res of [
      await api.post(`/modelos/${m.id}/previa`, { versao: 1, pessoa: f.ana }),
      await api.post("/documentos", { modelo: m.id, versao: 1, pessoa: f.ana, campos: { jornada: "44h" } }),
      await api.patch(`/modelos/${m.id}`, { versao: 1, nome: "X" }),
      await api.post(`/modelos/${m.id}/arquivar`, {}),
    ]) {
      expect([res.status, res.body.message]).toEqual([409, ARQUIVADO]);
    }
    expect((await api.get("/modelos")).body.modelos).toEqual([]);
    expect((await api.get("/modelos?arquivados=1")).body.modelos.map((x: { id: string }) => x.id)).toEqual([m.id]);
    expect(await docsDaOrg()).toEqual([]);
  });
});

describe("prévia e geração [A2] [A3] [B2] [L4] [A7]", () => {
  it("a prévia monta, pede o que falta e não grava nada", async () => {
    const m = await modelo();
    const res = await api.post(`/modelos/${m.id}/previa`, { versao: 1, pessoa: f.beto, campos: { jornada: "44h - seg. a sex." } });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.pedidos).toEqual([
      { chave: "rg", da_ficha: true },
      { chave: "jornada", da_ficha: false },
    ]);
    expect(res.body.faltando).toEqual(["rg"]);
    expect(res.body.conteudo).toContain(`Salário ${MARCADOR_DO_SALARIO}.`);
    expect(res.body.conteudo).toContain("Jornada: 44h \\- seg\\. a sex\\..");
    expect(await docsDaOrg()).toEqual([]);
  });

  it("salário, remuneração e campo não pedido dão 400 na prévia e na geração, sem gravar", async () => {
    const m = await modelo();
    for (const campos of [{ salario: "5000" }, { remuneracao: "5000" }, { cpf: "000.000.000-00" }, { extra: "x" }, { jornada: "x".repeat(501) }, { jornada: 44 }]) {
      const p = await api.post(`/modelos/${m.id}/previa`, { versao: 1, pessoa: f.ana, campos });
      const g = await api.post("/documentos", { modelo: m.id, versao: 1, pessoa: f.ana, campos: { jornada: "44h", ...campos } });
      expect([p.status, g.status], JSON.stringify(campos)).toEqual([400, 400]);
    }
    expect((await api.post("/documentos", { modelo: m.id, versao: 1, pessoa: f.ana, campos: { jornada: "44h" }, salario: "5000" })).status).toBe(400);
    expect(await docsDaOrg()).toEqual([]);
  });

  it("gera o documento congelado, PENDING, com a versão usada; a auditoria tem as chaves, nunca os valores", async () => {
    const m = await modelo();
    const falta = await api.post("/documentos", { modelo: m.id, versao: 1, pessoa: f.beto, campos: { jornada: "44h" } });
    expect([falta.status, falta.body.message]).toEqual([400, "Preencha antes de gerar: rg."]);
    const res = await api.post("/documentos", { modelo: m.id, versao: 1, pessoa: f.beto, campos: { jornada: "Valor Secreto 44h", rg: "RG Digitado 99" } });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const doc = await prisma.generatedDocument.findUniqueOrThrow({ where: { id: res.body.documento.id } });
    expect(doc).toMatchObject({
      organizationId: ORG_ID,
      templateId: m.id,
      templateName: "Contrato de teste",
      templateVersion: 1,
      kind: "CONTRACT",
      title: "Contrato de teste — Beto Sem RG",
      legalReviewStatus: "PENDING",
      profileId: f.beto,
      personName: "Beto Sem RG",
      establishmentId: EST,
      generatedById: uid.rh,
    });
    expect(doc.content).toContain("RG RG Digitado 99.");
    expect(doc.content).toContain(`Salário ${MARCADOR_DO_SALARIO}.`);
    /* O RG digitado entra só no documento: a ficha continua sem dados da folha. [A2] */
    expect(await prisma.employeePayrollData.findUnique({ where: { profileId: f.beto } })).toBeNull();
    const aud = await prisma.auditEvent.findMany({ where: { entityId: doc.id, action: "GENERATED_DOCUMENT_CREATED" } });
    expect(aud).toHaveLength(1);
    expect(aud[0].after).toEqual({ modelo: m.id, versao: 1, tipo: "CONTRACT", pessoa: f.beto, filial: EST, campos: ["jornada", "rg"] });
    expect(JSON.stringify(aud)).not.toMatch(/Valor Secreto|RG Digitado|Beto Sem RG/);
  });

  it("versão velha na geração dá 409; o documento não muda quando o modelo muda ou é arquivado", async () => {
    const m = await modelo();
    const g = await api.post("/documentos", { modelo: m.id, versao: 1, pessoa: f.ana, campos: { jornada: "44h" } });
    expect(g.status).toBe(201);
    const antes = await prisma.generatedDocument.findUniqueOrThrow({ where: { id: g.body.documento.id } });
    expect((await api.patch(`/modelos/${m.id}`, { versao: 1, corpo: "{{nome}} outro" })).status).toBe(200);
    expect((await api.post("/documentos", { modelo: m.id, versao: 1, pessoa: f.ana, campos: { jornada: "44h" } })).body.message).toBe(VERSAO_VELHA);
    expect((await api.post(`/modelos/${m.id}/arquivar`, {})).status).toBe(200);
    const depois = await api.get(`/documentos/${antes.id}`);
    expect(depois.status).toBe(200);
    expect(depois.body.documento.conteudo).toBe(antes.content);
    expect(depois.body.documento.modelo).toEqual({ id: m.id, nome: "Contrato de teste", versao: 1 });
    expect(await prisma.generatedDocument.findUniqueOrThrow({ where: { id: antes.id } })).toEqual(antes);
    expect(antes.content).toContain("Ana Contratada");
    expect(antes.content).toMatch(/CPF \d{3}\\\.\d{3}\\\.\d{3}\\-\d{2}, RG 11\\\.222\\\.333\\-4\./);
  });

  it("terceirizado e desligada com data futura ficam fora da busca e não recebem contrato; outra empresa também não", async () => {
    const m = await modelo();
    const busca = await api.get("/pessoas?busca=a");
    expect(busca.status).toBe(400);
    const nomes = async (b: string) => (await api.get(`/pessoas?busca=${encodeURIComponent(b)}`)).body.pessoas.map((p: { nome: string }) => p.nome);
    expect(await nomes("Contratada")).toEqual(["Ana Contratada"]);
    expect(await nomes("Terceirizado")).toEqual([]);
    expect(await nomes("Saindo")).toEqual([]);
    expect(await nomes("Fora Contrato")).toEqual([]);
    const ana = (await api.get("/pessoas?busca=Contratada")).body.pessoas[0];
    expect(Object.keys(ana).sort()).toEqual(["cargo", "filial", "id", "matricula", "nome"]);
    for (const [pessoa, msg] of [
      [f.terc, "Terceirizado não recebe contrato de trabalho da empresa."],
      [f.saindo, "A pessoa está desligada."],
      [f.fora, "Pessoa não encontrada nesta empresa."],
    ]) {
      const p = await api.post(`/modelos/${m.id}/previa`, { versao: 1, pessoa });
      const g = await api.post("/documentos", { modelo: m.id, versao: 1, pessoa, campos: { jornada: "44h", rg: "1" } });
      expect([p.status, p.body.message, g.status, g.body.message]).toEqual([400, msg, 400, msg]);
    }
    expect(await docsDaOrg()).toEqual([]);
  });
});

describe("documentos [A9] [L5]", () => {
  it("a lista vem sem conteúdo, do mais novo para o mais velho, paginada", async () => {
    const m = await modelo("{{nome}}");
    for (let i = 0; i < 3; i++) expect((await api.post("/documentos", { modelo: m.id, versao: 1, pessoa: f.ana })).status).toBe(201);
    const p1 = await api.get("/documentos?limit=2&offset=0");
    const p2 = await api.get("/documentos?limit=2&offset=2");
    expect([p1.status, p1.body.total, p1.body.documentos.length, p2.body.documentos.length]).toEqual([200, 3, 2, 1]);
    const ids = [...p1.body.documentos, ...p2.body.documentos].map((d: { id: string }) => d.id);
    const ordem = (await prisma.generatedDocument.findMany({ where: { organizationId: ORG_ID }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] })).map((d) => d.id);
    expect(ids).toEqual(ordem);
    for (const d of p1.body.documentos) expect(d).not.toHaveProperty("conteudo");
    expect((await api.get(`/documentos?pessoa=${f.beto}`)).body.total).toBe(0);
    for (const q of ["limit=0", "limit=101", "limit=x", "offset=-1"]) expect((await api.get(`/documentos?${q}`)).status, q).toBe(400);
  });

  it("apagar a pessoa deixa o documento com a empresa: sem a ficha, com o nome e o conteúdo", async () => {
    const m = await modelo("{{nome}} {{cpf}}");
    const user = await usuario("Paula Apagada");
    const ficha = await prisma.employeeProfile.create({ data: { organizationId: ORG_ID, userId: user, establishmentId: EST, taxId: cpf() } });
    const g = await api.post("/documentos", { modelo: m.id, versao: 1, pessoa: ficha.id });
    expect(g.status).toBe(201);
    const antes = await prisma.generatedDocument.findUniqueOrThrow({ where: { id: g.body.documento.id } });
    await prisma.user.delete({ where: { id: user } });
    const depois = await prisma.generatedDocument.findUniqueOrThrow({ where: { id: antes.id } });
    expect([depois.profileId, depois.personName, depois.content]).toEqual([null, "Paula Apagada", antes.content]);
    expect((await api.get(`/documentos/${antes.id}`)).body.documento.pessoa).toEqual({ id: null, nome: "Paula Apagada" });
  });
});
