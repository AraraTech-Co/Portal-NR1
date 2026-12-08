import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Express } from "express";
import request from "supertest";
import { createApp } from "../../src/app";
import prisma from "../../src/model/prisma";
import { AVISO_DE_APOIO, hashDoArquivo, modelosBase } from "../../src/helper/contrato";
import { extractPdfPages } from "../../src/helper/pdf-text";
import { uploadsRoot } from "../../src/helper/uploads";
import { montarRegimento } from "../../../client/src/lib/regimento.ts";

/**
 * Fatia 3-3 pelas rotas de verdade: a situação jurídica pela regra (texto-base
 * aprovado e corpo idêntico) na lista, no detalhe, na prévia e na geração,
 * nos dois sentidos; o assistente sem corpo; e o envio do regimento validado
 * para ciência como documento do RH, com as regras de destino e de aviso da
 * publicação manual. [C2] [C2a] [C4] [A1]–[A7]
 *
 * O texto-base aprovado existe só aqui: cópias dos arquivos reais numa pasta
 * temporária, com o cabeçalho trocado, apontada pelo `vi.mock` do helper
 * (nunca por variável de ambiente). Os três textos reais seguem A VALIDAR. [A7]
 *
 * Exige a organização do `scripts/seed-teste-org.ts`. Tudo o que é criado
 * aqui (modelos, documentos, publicações, arquivos, avisos) é apagado.
 */

const estado = vi.hoisted(() => ({ pasta: undefined as string | undefined, semEmpresaInteira: false, semDocumentosRh: false, auditoriaQueFalha: null as string | null }));

vi.mock("../../src/helper/contrato", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/helper/contrato")>();
  return { ...real, modelosBase: (pasta?: string) => real.modelosBase(pasta ?? estado.pasta) };
});
/* A matriz trocada: só nos testes das guardas que nenhum papel real alcança hoje. [A3] */
vi.mock("../../src/helper/alcance-dos-papeis", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/helper/alcance-dos-papeis")>();
  return { ...real, temEmpresaInteira: (p: string) => (estado.semEmpresaInteira ? false : real.temEmpresaInteira(p)) };
});
/* A auditoria que falha: só no teste da transação do envio. [C4] */
vi.mock("../../src/helper/audit", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/helper/audit")>();
  return {
    ...real,
    writeAudit: async (...args: Parameters<typeof real.writeAudit>) => {
      if (estado.auditoriaQueFalha === args[0].action) throw new Error("auditoria forçada a falhar");
      return real.writeAudit(...args);
    },
  };
});
vi.mock("../../src/helper/module-access", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/helper/module-access")>();
  return {
    ...real,
    canWriteModule: (papel: string, modulo: Parameters<typeof real.canWriteModule>[1]) =>
      estado.semDocumentosRh && modulo === "documentos_rh" ? false : real.canWriteModule(papel, modulo),
  };
});

const ORG_ID = "aaaaaaaa-0001-4000-8000-000000000001";
const EST = "aaaaaaaa-0001-4000-8000-000000000011";
const SENHA = "teste1234";
const MODULO = "ferramenta_contrato";
const C = "/api/ferramentas/contrato";
const ORIGEM = "http://localhost:5173";
const CANAL = `${ORIGEM}/canal/${ORG_ID}`;
const CAMPOS = {
  jornada: "44 horas semanais",
  horario: "08:00 às 17:48",
  intervalo: "1 hora",
  forma_de_registro_do_ponto: "relógio de ponto eletrônico",
  cidade: "São Paulo",
  canal_de_denuncia: CANAL,
};
const as = (t: string) => ({ Authorization: `Bearer ${t}` });
const REAL = path.resolve(__dirname, "../../config/modelos-de-documento");
const PASTA_DOS_PDFS = path.join(uploadsRoot(), ORG_ID, "hr-documents");

let app: Express;
const tk = {} as { rh: string; admloja: string; colaborador: string };
let uidRh: string;
let uidColaborador: string;
let outraOrg: string;
const criados = { filiais: [] as string[], hr: [] as string[] };
const f = {} as { arquivada: string; filialFora: string };
const pastas = {} as { aprovada: string; v2: string };

const api = {
  get: (url: string, t = tk.rh) => request(app).get(`${C}${url}`).set(as(t)),
  post: (url: string, body: unknown, t = tk.rh) => request(app).post(`${C}${url}`).set(as(t)).set("Origin", ORIGEM).send(body as object),
  patch: (url: string, body: unknown) => request(app).patch(`${C}${url}`).set(as(tk.rh)).send(body as object),
};

const APROVAR = "situacao: APROVADO\naprovado_em: 2026-12-01\nparecer: PJ-2026-001";
/* Aprova o texto como ele ficou, com o hash do corpo final. [F3-4] */
const aprovar = (t: string) => t.replace("situacao: A VALIDAR JURIDICAMENTE", `${APROVAR}\nhash_do_texto: ${hashDoArquivo(t, "regimento-interno.md")}`);

/** Uma pasta com as cópias dos textos reais, o do regimento mudado. */
function pastaCom(mudar: (texto: string) => string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nr1-bases-"));
  for (const arq of fs.readdirSync(REAL).filter((x) => x.endsWith(".md"))) {
    const texto = fs.readFileSync(path.join(REAL, arq), "utf8");
    fs.writeFileSync(path.join(dir, arq), arq === "regimento-interno.md" ? mudar(texto) : texto);
  }
  return dir;
}

type ModeloSaida = { id: string; versao: number; nome: string; corpo: string; situacao_juridica: string; aprovacao: unknown; base_atual: unknown };

async function regimentoDaBase(extra: Record<string, unknown> = {}) {
  const res = await api.post("/modelos", { base: "regimento-interno", ...extra });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.modelo as ModeloSaida;
}

const colunaDe = async (id: string) => (await prisma.docTemplate.findUniqueOrThrow({ where: { id } })).legalReviewStatus;

async function gerar(m: { id: string; versao: number }, filial: string | null = null) {
  const res = await api.post("/documentos", { modelo: m.id, versao: m.versao, filial, campos: CAMPOS });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.documento as { id: string; situacao_juridica: string; aprovado_em: string | null };
}

/** A situação nas quatro leituras: lista, detalhe, prévia e geração. [A1] */
async function situacaoNasQuatro(m: ModeloSaida) {
  const lista = (await api.get("/modelos")).body.modelos.find((x: ModeloSaida) => x.id === m.id) as ModeloSaida;
  const detalhe = (await api.get(`/modelos/${m.id}`)).body.modelo as ModeloSaida;
  const previa = await api.post(`/modelos/${m.id}/previa`, { versao: m.versao, filial: null, campos: CAMPOS });
  expect(previa.status, JSON.stringify(previa.body)).toBe(200);
  const doc = await gerar(m);
  return { lista: lista.situacao_juridica, detalhe: detalhe.situacao_juridica, previa: previa.body.situacao_juridica, gerar: doc.situacao_juridica, doc, lido: detalhe };
}

const enviar = (id: string, t = tk.rh) => request(app).post(`${C}/documentos/${id}/ciencia`).set(as(t)).send({});

const arquivosNaPasta = () => (fs.existsSync(PASTA_DOS_PDFS) ? fs.readdirSync(PASTA_DOS_PDFS).length : 0);

/** Um documento gerado gravado direto, para os casos que a geração não produz (contrato aprovado, outra empresa, conteúdo fora do subconjunto). */
async function docDireto(dados: Partial<{ kind: "CONTRACT" | "INTERNAL_RULES"; aprovado: boolean; legalReviewedAt: Date | null; establishmentId: string | null; content: string; organizationId: string }>) {
  const aprovado = dados.aprovado ?? true;
  return prisma.generatedDocument.create({
    data: {
      organizationId: dados.organizationId ?? ORG_ID,
      templateName: "Regimento interno",
      templateVersion: 1,
      kind: dados.kind ?? "INTERNAL_RULES",
      title: "Direto",
      content: dados.content ?? "# Regimento\n\nTexto **simples**.\n",
      legalReviewStatus: aprovado ? "APPROVED" : "PENDING",
      legalReviewedAt: dados.legalReviewedAt !== undefined ? dados.legalReviewedAt : aprovado ? new Date("2026-12-01T00:00:00Z") : null,
      establishmentId: dados.establishmentId ?? null,
      generatedById: uidRh,
    },
  });
}

async function limpar() {
  const docs = await prisma.generatedDocument.findMany({ where: { organizationId: { in: [ORG_ID, outraOrg] } }, select: { id: true, hrDocumentId: true } });
  /* Também a publicação do regimento que ficou sem vínculo (um envio que falhou no meio não pode sujar a contagem do teste seguinte). */
  const soltas = await prisma.hrDocument.findMany({ where: { organizationId: ORG_ID, title: { startsWith: "Regimento interno (versão " } }, select: { id: true } });
  const hr = [...new Set([...criados.hr, ...soltas.map((x) => x.id), ...docs.map((d) => d.hrDocumentId).filter((x): x is string => x !== null)])];
  const publicacoes = await prisma.hrDocument.findMany({ where: { id: { in: hr } }, select: { storagePath: true } });
  for (const p of publicacoes) fs.rmSync(path.join(uploadsRoot(), p.storagePath), { force: true });
  await prisma.notification.deleteMany({ where: { entityType: "HrDocument", entityId: { in: hr } } });
  await prisma.auditEvent.deleteMany({ where: { entityType: "HrDocument", entityId: { in: hr } } });
  await prisma.generatedDocument.updateMany({ where: { id: { in: docs.map((d) => d.id) } }, data: { hrDocumentId: null } });
  await prisma.hrDocument.deleteMany({ where: { id: { in: hr } } });
  criados.hr = [];
  const modelos = (await prisma.docTemplate.findMany({ where: { organizationId: ORG_ID }, select: { id: true } })).map((m) => m.id);
  await prisma.auditEvent.deleteMany({ where: { entityType: { in: ["DocTemplate", "GeneratedDocument"] }, entityId: { in: [...modelos, ...docs.map((d) => d.id)] } } });
  await prisma.generatedDocument.deleteMany({ where: { organizationId: { in: [ORG_ID, outraOrg] } } });
  await prisma.docTemplate.deleteMany({ where: { organizationId: ORG_ID } });
}

beforeAll(async () => {
  app = createApp();
  for (const [chave, login] of [
    ["rh", "teste.rh"],
    ["admloja", "teste.admloja"],
    ["colaborador", "teste.colaborador"],
  ] as const) {
    const res = await request(app).post("/api/auth").send({ login, password: SENHA });
    expect(res.status, login).toBe(200);
    tk[chave] = res.body.token;
  }
  uidRh = (await prisma.user.findFirstOrThrow({ where: { login: "teste.rh" } })).id;
  uidColaborador = (await prisma.user.findFirstOrThrow({ where: { login: "teste.colaborador" } })).id;
  const uidMaster = (await prisma.user.findFirstOrThrow({ where: { login: "teste.master" } })).id;
  outraOrg = (await prisma.organization.create({ data: { name: `Outra F3-3 ${Date.now()}` } })).id;
  const filial = async (dados: Record<string, unknown>, org = ORG_ID) => {
    const e = await prisma.establishment.create({ data: { organizationId: org, name: `Filial F3-3 ${Date.now()}${Math.random()}`, ...dados } });
    criados.filiais.push(e.id);
    return e.id;
  };
  f.arquivada = await filial({ archivedAt: new Date() });
  f.filialFora = await filial({}, outraOrg);
  await prisma.organizationModule.upsert({
    where: { organizationId_moduleId: { organizationId: ORG_ID, moduleId: MODULO } },
    create: { organizationId: ORG_ID, moduleId: MODULO, enabledById: uidMaster },
    update: {},
  });
  pastas.aprovada = pastaCom(aprovar);
  pastas.v2 = pastaCom((t) => aprovar(`${t.replace("versao: 1", "versao: 2").trimEnd()}\n\nTexto acrescentado na versão 2.\n`));
});

beforeEach(async () => {
  estado.pasta = undefined;
  estado.semEmpresaInteira = false;
  estado.semDocumentosRh = false;
  estado.auditoriaQueFalha = null;
  await limpar();
});

afterAll(async () => {
  estado.pasta = undefined;
  await limpar();
  await prisma.organizationModule.deleteMany({ where: { organizationId: ORG_ID, moduleId: MODULO } });
  await prisma.establishment.deleteMany({ where: { id: { in: criados.filiais } } });
  await prisma.organization.delete({ where: { id: outraOrg } });
  for (const p of Object.values(pastas)) fs.rmSync(p, { recursive: true, force: true });
});

describe("a situação jurídica pela regra, nos dois sentidos [C2] [A1]", () => {
  it("coluna PENDING com a base aprovada depois: APPROVED na lista, no detalhe, na prévia e na geração; a coluna não é lida", async () => {
    const m = await regimentoDaBase();
    expect(m.situacao_juridica).toBe("PENDING");
    expect(await colunaDe(m.id)).toBe("PENDING");
    estado.pasta = pastas.aprovada;
    const s = await situacaoNasQuatro(m);
    expect([s.lista, s.detalhe, s.previa, s.gerar]).toEqual(["APPROVED", "APPROVED", "APPROVED", "APPROVED"]);
    expect(s.lido.aprovacao).toEqual({ aprovado_em: "2026-12-01", parecer: "PJ-2026-001" });
    expect(s.doc.aprovado_em).toBe("2026-12-01");
    expect((await prisma.generatedDocument.findUniqueOrThrow({ where: { id: s.doc.id } })).legalReviewedAt).toEqual(new Date("2026-12-01T00:00:00Z"));
    /* A coluna continua PENDING: quem respondeu APPROVED foi a regra. */
    expect(await colunaDe(m.id)).toBe("PENDING");
  });

  it("coluna APPROVED com a base voltando a pendente: PENDING nos quatro, sem data de validação", async () => {
    estado.pasta = pastas.aprovada;
    const m = await regimentoDaBase();
    expect(m.situacao_juridica).toBe("APPROVED");
    expect(await colunaDe(m.id)).toBe("APPROVED");
    estado.pasta = undefined;
    const s = await situacaoNasQuatro(m);
    expect([s.lista, s.detalhe, s.previa, s.gerar]).toEqual(["PENDING", "PENDING", "PENDING", "PENDING"]);
    expect(s.lido.aprovacao).toBeNull();
    expect(s.doc.aprovado_em).toBeNull();
  });

  it("coluna APPROVED com o texto-base mudando de versão: PENDING nos quatro, e base_atual mostra a v2 validada", async () => {
    estado.pasta = pastas.aprovada;
    const m = await regimentoDaBase();
    estado.pasta = pastas.v2;
    const s = await situacaoNasQuatro(m);
    expect([s.lista, s.detalhe, s.previa, s.gerar]).toEqual(["PENDING", "PENDING", "PENDING", "PENDING"]);
    expect(s.lido.base_atual).toEqual({ versao: 2, situacao: "APPROVED" });
  });

  it("corpo editado com a base aprovada: PENDING, e a coluna gravada PENDING; voltar ao texto exato volta a APPROVED", async () => {
    estado.pasta = pastas.aprovada;
    const m = await regimentoDaBase();
    const editado = await api.patch(`/modelos/${m.id}`, { versao: m.versao, corpo: `${m.corpo.trimEnd()} Acréscimo.\n` });
    expect(editado.status, JSON.stringify(editado.body)).toBe(200);
    expect(editado.body.modelo.situacao_juridica).toBe("PENDING");
    expect(await colunaDe(m.id)).toBe("PENDING");
    const devolvido = await api.patch(`/modelos/${m.id}`, { versao: editado.body.modelo.versao, corpo: m.corpo });
    expect(devolvido.body.modelo.situacao_juridica).toBe("APPROVED");
  });

  it("\\r\\n: pela API o salvar normaliza e o modelo fica APPROVED; gravado direto pelo Prisma fica PENDING [C2]", async () => {
    estado.pasta = pastas.aprovada;
    const base = modelosBase().find((b) => b.chave === "regimento-interno")!;
    const pelaApi = await regimentoDaBase({ nome: "Com CRLF", corpo: base.corpo.replace(/\n/g, "\r\n") });
    expect(pelaApi.situacao_juridica).toBe("APPROVED");
    const direto = await regimentoDaBase({ nome: "Direto" });
    await prisma.docTemplate.update({ where: { id: direto.id }, data: { body: base.corpo.replace(/\n/g, "\r\n") } });
    expect((await api.get(`/modelos/${direto.id}`)).body.modelo.situacao_juridica).toBe("PENDING");
  });

  it("corpo idêntico ao texto-base, mas sem base (modelo em branco): PENDING", async () => {
    estado.pasta = pastas.aprovada;
    const base = modelosBase().find((b) => b.chave === "regimento-interno")!;
    const res = await api.post("/modelos", { nome: "Em branco", tipo: "INTERNAL_RULES", corpo: base.corpo });
    expect(res.body.modelo.situacao_juridica).toBe("PENDING");
  });
});

describe("o assistente sem corpo [A2]", () => {
  it("{base} sem corpo e {base, corpo montado intocado}: APPROVED; uma seção a menos: PENDING", async () => {
    estado.pasta = pastas.aprovada;
    const base = modelosBase().find((b) => b.chave === "regimento-interno")!;
    const todas = base.secoes!.map((s) => ({ titulo: s.titulo, texto: s.corpo, incluida: true }));
    expect((await regimentoDaBase({ nome: "Sem corpo" })).situacao_juridica).toBe("APPROVED");
    expect((await regimentoDaBase({ nome: "Montado", corpo: montarRegimento(base.preambulo!, todas) })).situacao_juridica).toBe("APPROVED");
    const menos = todas.map((s, i) => (i === 1 ? { ...s, incluida: false } : s));
    expect((await regimentoDaBase({ nome: "Sem uma", corpo: montarRegimento(base.preambulo!, menos) })).situacao_juridica).toBe("PENDING");
  });
});

describe("o envio para ciência [C4]", () => {
  async function regimentoValidado(filial: string | null) {
    estado.pasta = pastas.aprovada;
    const m = await regimentoDaBase();
    return gerar(m, filial);
  }

  /** A publicação manual para o mesmo destino, para comparar os avisos. */
  async function publicacaoManual(destino: { establishment_id?: string }) {
    const pdf = Buffer.from("%PDF-1.4\n%manual\n");
    const res = await request(app)
      .post("/api/hr-documents")
      .set(as(tk.rh))
      .send({ kind: "NOTICE", title: "Manual F3-3", requires_ack: true, file_name: "m.pdf", content_base64: pdf.toString("base64"), ...destino });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    criados.hr.push(res.body.document.id);
    return res.body.document.id as string;
  }
  const avisosDe = (id: string) => prisma.notification.count({ where: { entityType: "HrDocument", entityId: id } });

  it("empresa inteira: HrDocument NOTICE com ciência, PDF no disco, vínculo, título, auditoria e os mesmos avisos do create manual", async () => {
    const doc = await regimentoValidado(null);
    const antes = arquivosNaPasta();
    const res = await enviar(doc.id);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const hr = await prisma.hrDocument.findUniqueOrThrow({ where: { id: res.body.ciencia.id } });
    expect(hr).toMatchObject({
      organizationId: ORG_ID,
      kind: "NOTICE",
      requiresAck: true,
      targetUserId: null,
      establishmentId: null,
      publishedById: uidRh,
      mimeType: "application/pdf",
      title: "Regimento interno (versão 1) — Empresa inteira",
    });
    const pdf = fs.readFileSync(path.join(uploadsRoot(), hr.storagePath));
    expect(pdf.subarray(0, 4).toString("latin1")).toBe("%PDF");
    expect(hr.sizeBytes).toBe(pdf.length);
    /* O rodapé que a rota monta, em toda página: o aviso, a validação com a data congelada, o modelo e a página. [C3] */
    const semEspaco = (t: string) => t.replace(/\s+/g, "");
    const paginas = (await extractPdfPages(pdf, 50))!;
    expect(paginas.length).toBeGreaterThan(0);
    paginas.forEach((p, i) => {
      for (const linha of [
        AVISO_DE_APOIO,
        "Texto-base validado juridicamente em 01/12/2026. Os campos preenchidos são de responsabilidade da empresa.",
        "Regimento interno, versão 1.",
        `Página ${i + 1} de ${paginas.length}`,
      ]) {
        expect(semEspaco(p), `página ${i + 1}: ${linha}`).toContain(semEspaco(linha));
      }
    });
    expect(arquivosNaPasta()).toBe(antes + 1);
    expect((await prisma.generatedDocument.findUniqueOrThrow({ where: { id: doc.id } })).hrDocumentId).toBe(hr.id);
    const visto = (await api.get(`/documentos/${doc.id}`)).body.documento;
    expect(visto.ciencia.id).toBe(hr.id);
    const naLista = (await api.get("/documentos?limit=10&offset=0")).body.documentos.find((d: { id: string }) => d.id === doc.id);
    expect(naLista.ciencia.id).toBe(hr.id);
    const auditoria = await prisma.auditEvent.findFirst({ where: { entityType: "GeneratedDocument", entityId: doc.id, action: "GENERATED_DOCUMENT_SENT_FOR_ACK" } });
    expect(auditoria?.actorId).toBe(uidRh);
    expect(auditoria?.after).toEqual({ documento_do_rh: hr.id, filial: null, versao: 1 });
    const daPublicacao = await prisma.auditEvent.findMany({ where: { entityType: "HrDocument", entityId: hr.id, action: "hr_document.create" } });
    expect(daPublicacao.map((x) => x.actorId)).toEqual([uidRh]);
    const avisos = await avisosDe(hr.id);
    expect(avisos).toBeGreaterThan(0);
    expect(avisos).toBe(await avisosDe(await publicacaoManual({})));
    expect(await prisma.notification.count({ where: { entityType: "HrDocument", entityId: hr.id, userId: uidRh } })).toBe(0);
  });

  it("filial: a publicação é da filial, e os avisos vão só às fichas ativas dela, como no create manual", async () => {
    const doc = await regimentoValidado(EST);
    const res = await enviar(doc.id);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const hr = await prisma.hrDocument.findUniqueOrThrow({ where: { id: res.body.ciencia.id } });
    expect(hr.establishmentId).toBe(EST);
    expect(hr.title).toMatch(/^Regimento interno \(versão 1\) — /);
    expect(hr.title).not.toMatch(/Empresa inteira$/);
    const esperados = await prisma.employeeProfile.count({
      where: { organizationId: ORG_ID, establishmentId: EST, dismissedAt: null, userId: { not: uidRh }, user: { memberships: { some: { organizationId: ORG_ID } } } },
    });
    expect(esperados).toBeGreaterThan(0);
    expect(await avisosDe(hr.id)).toBe(esperados);
    expect(await avisosDe(hr.id)).toBe(await avisosDe(await publicacaoManual({ establishment_id: EST })));
  });

  it("a pessoa da filial vê o documento, dá ciência, e a ciência aparece no fluxo atual", async () => {
    const doc = await regimentoValidado(EST);
    const hrId = (await enviar(doc.id)).body.ciencia.id as string;
    const lista = await request(app).get("/api/hr-documents").set(as(tk.colaborador));
    const meu = lista.body.documents.find((d: { id: string }) => d.id === hrId);
    expect(meu.can_ack).toBe(true);
    expect(meu.can_download).toBe(true);
    const baixado = await request(app).get(`/api/hr-documents/${hrId}/arquivo`).set(as(tk.colaborador));
    expect(baixado.status).toBe(200);
    const ack = await request(app).post(`/api/hr-documents/${hrId}/ack`).set(as(tk.colaborador)).send({});
    expect(ack.status, JSON.stringify(ack.body)).toBe(200);
    const linha = await prisma.hrDocumentAck.findUniqueOrThrow({ where: { documentId_userId: { documentId: hrId, userId: uidColaborador } } });
    expect(linha.acknowledgedAt).not.toBeNull();
  });

  it("segundo envio: 409, sem arquivo novo nem publicação nova", async () => {
    const doc = await regimentoValidado(null);
    expect((await enviar(doc.id)).status).toBe(201);
    const antes = arquivosNaPasta();
    const res = await enviar(doc.id);
    expect(res.status).toBe(409);
    expect(res.body.message).toBe("Este documento já foi enviado para ciência.");
    expect(arquivosNaPasta()).toBe(antes);
  });

  it("dois envios simultâneos: exatamente um HrDocument e exatamente um arquivo novo [A4] [A5]", async () => {
    const doc = await regimentoValidado(null);
    const antes = arquivosNaPasta();
    const [a, b] = await Promise.all([enviar(doc.id), enviar(doc.id)]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect(await prisma.hrDocument.count({ where: { organizationId: ORG_ID, title: "Regimento interno (versão 1) — Empresa inteira" } })).toBe(1);
    expect(arquivosNaPasta()).toBe(antes + 1);
  });

  it("falha forçada na transação: nenhum arquivo órfão e nada publicado [A4]", async () => {
    const doc = await regimentoValidado(null);
    const antes = arquivosNaPasta();
    /* Troca manual, restaurada no finally: o espião do vitest no cliente do Prisma vazava para os testes seguintes. */
    const db = prisma as unknown as { $transaction: unknown };
    const original = db.$transaction;
    db.$transaction = () => Promise.reject(new Error("falha forçada"));
    let res;
    try {
      res = await enviar(doc.id);
    } finally {
      db.$transaction = original;
    }
    expect(res.status).toBe(500);
    expect(arquivosNaPasta()).toBe(antes);
    expect((await prisma.generatedDocument.findUniqueOrThrow({ where: { id: doc.id } })).hrDocumentId).toBeNull();
  });

  it("auditoria que falha desfaz o envio: nada publicado, vínculo nulo, nenhum arquivo, e o reenvio passa [C4]", async () => {
    for (const acao of ["GENERATED_DOCUMENT_SENT_FOR_ACK", "hr_document.create"]) {
      await limpar();
      const doc = await regimentoValidado(null);
      const antes = { arquivos: arquivosNaPasta(), publicacoes: await prisma.hrDocument.count({ where: { organizationId: ORG_ID } }) };
      estado.auditoriaQueFalha = acao;
      const res = await enviar(doc.id);
      estado.auditoriaQueFalha = null;
      expect(res.status, acao).toBe(500);
      expect(await prisma.hrDocument.count({ where: { organizationId: ORG_ID } }), acao).toBe(antes.publicacoes);
      expect((await prisma.generatedDocument.findUniqueOrThrow({ where: { id: doc.id } })).hrDocumentId, acao).toBeNull();
      expect(arquivosNaPasta(), acao).toBe(antes.arquivos);
      expect(await prisma.auditEvent.count({ where: { action: "GENERATED_DOCUMENT_SENT_FOR_ACK", entityId: doc.id } }), acao).toBe(0);
      /* O contraste: com a auditoria de pé, o mesmo documento vai, com as duas linhas. */
      const depois = await enviar(doc.id);
      expect(depois.status, acao).toBe(201);
      expect(await prisma.auditEvent.count({ where: { action: "GENERATED_DOCUMENT_SENT_FOR_ACK", entityId: doc.id } }), acao).toBe(1);
      expect(await prisma.auditEvent.count({ where: { action: "hr_document.create", entityId: depois.body.ciencia.id } }), acao).toBe(1);
    }
  });

  it("contrato dá 400; rascunho dá 400; nenhum arquivo", async () => {
    const antes = arquivosNaPasta();
    const contrato = await docDireto({ kind: "CONTRACT" });
    expect((await enviar(contrato.id)).body.message).toBe("Só o regimento interno vai para ciência pelo portal. O contrato é assinado no papel.");
    const rascunho = await docDireto({ aprovado: false });
    const r = await enviar(rascunho.id);
    expect([r.status, r.body.message]).toEqual([400, "Só documento de texto validado juridicamente vai para ciência. O rascunho é de uso interno."]);
    /* As duas colunas valem juntas: situação sem data, ou data sem a situação, não vai. */
    for (const linha of [{ aprovado: false, legalReviewedAt: new Date("2026-12-01T00:00:00Z") }, { aprovado: true, legalReviewedAt: null }]) {
      const d = await docDireto(linha);
      expect((await enviar(d.id)).status, JSON.stringify(linha)).toBe(400);
    }
    expect(arquivosNaPasta()).toBe(antes);
  });

  it("filial arquivada ou de outra empresa: 400 Filial inválida.; documento de outra empresa: 404", async () => {
    for (const establishmentId of [f.arquivada, f.filialFora]) {
      const d = await docDireto({ establishmentId });
      const r = await enviar(d.id);
      expect([r.status, r.body.message]).toEqual([400, "Filial inválida."]);
    }
    /* De outra empresa é 404 antes de qualquer outra regra, com ou sem filial. */
    for (const establishmentId of [null, f.filialFora]) {
      const deOutra = await docDireto({ organizationId: outraOrg, establishmentId });
      const r = await enviar(deOutra.id);
      expect([r.status, r.body.message], String(establishmentId)).toEqual([404, "Documento não encontrado."]);
    }
  });

  it("formatação fora do subconjunto e caractere fora da fonte: 400 com o motivo, sem arquivo", async () => {
    const antes = arquivosNaPasta();
    const grifo = await docDireto({ content: "# R\n\nUm *grifo*.\n" });
    expect((await enviar(grifo.id)).body.message).toMatch(/formatação que o PDF da ciência não reproduz: "\*" fora de escape, linha 3\.$/);
    const sinal = await docDireto({ content: "# R\n\na ≥ b\n" });
    expect((await enviar(sinal.id)).body.message).toMatch(/não escreve: U\+2265 \(≥\)\.$/);
    expect(arquivosNaPasta()).toBe(antes);
  });

  it("ADM loja não tem ferramenta_contrato: 403 na guarda do módulo", async () => {
    const doc = await regimentoValidado(EST);
    expect((await enviar(doc.id, tk.admloja)).status).toBe(403);
    expect((await prisma.generatedDocument.findUniqueOrThrow({ where: { id: doc.id } })).hrDocumentId).toBeNull();
  });

  it("corpo estrito: campo desconhecido dá 400", async () => {
    const doc = await regimentoValidado(null);
    const r = await request(app).post(`${C}/documentos/${doc.id}/ciencia`).set(as(tk.rh)).send({ filial: null });
    expect([r.status, r.body.message]).toEqual([400, "Campo desconhecido: filial."]);
  });

  it("publicação apagada: o vínculo solta e o documento pode ser reenviado [A5]", async () => {
    const doc = await regimentoValidado(null);
    const primeiro = (await enviar(doc.id)).body.ciencia.id as string;
    const pub = await prisma.hrDocument.findUniqueOrThrow({ where: { id: primeiro } });
    fs.rmSync(path.join(uploadsRoot(), pub.storagePath), { force: true });
    await prisma.notification.deleteMany({ where: { entityType: "HrDocument", entityId: primeiro } });
    await prisma.hrDocument.delete({ where: { id: primeiro } });
    expect((await prisma.generatedDocument.findUniqueOrThrow({ where: { id: doc.id } })).hrDocumentId).toBeNull();
    const de_novo = await enviar(doc.id);
    expect(de_novo.status).toBe(201);
    expect(de_novo.body.ciencia.id).not.toBe(primeiro);
  });
});

describe("guardas que nenhum papel real alcança hoje, com a matriz trocada [A3]", () => {
  it("sem escrita em documentos_rh: 403 com a mensagem do envio", async () => {
    estado.pasta = pastas.aprovada;
    const doc = await gerar(await regimentoDaBase(), null);
    estado.semDocumentosRh = true;
    const r = await enviar(doc.id);
    expect([r.status, r.body.message]).toEqual([403, "Enviar para ciência é de quem publica documentos do RH."]);
  });

  it("sem empresa inteira: a empresa inteira dá 403 e a filial fora do alcance dá 400, pela regra da publicação", async () => {
    estado.pasta = pastas.aprovada;
    const m = await regimentoDaBase();
    const todo = await gerar(m, null);
    const daFilial = await gerar(m, EST);
    estado.semEmpresaInteira = true;
    const r1 = await enviar(todo.id);
    expect([r1.status, r1.body.message]).toEqual([403, "Escolha a filial: você publica só para as filiais que gere."]);
    const r2 = await enviar(daFilial.id);
    expect([r2.status, r2.body.message]).toEqual([400, "Filial inválida."]);
    expect(await prisma.generatedDocument.count({ where: { id: { in: [todo.id, daFilial.id] }, hrDocumentId: { not: null } } })).toBe(0);
  });
});
