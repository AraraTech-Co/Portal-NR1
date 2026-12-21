import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Express } from "express";
import request from "supertest";
import { createApp } from "../../src/app";
import prisma from "../../src/model/prisma";
import { hashDoArquivo } from "../../src/helper/trilha";

/**
 * A trilha de prevenção trabalhista, fatia 4-2, pelas rotas de verdade: só o
 * módulo aprovado aparece e se adiciona, o pendente responde como o
 * inexistente, a cópia vira curso da gestão com slides e questões na ordem,
 * a segunda cópia dá 409 com o id (também em pedidos simultâneos), e o curso
 * copiado não chega ao colaborador. [F4-2] [A1]–[A3]
 *
 * Os sete módulos reais seguem A VALIDAR: o aprovado vive numa pasta
 * temporária, apontada pelo `vi.mock` do helper (nunca por variável de
 * ambiente). Exige a organização do `scripts/seed-teste-org.ts`; os cursos
 * copiados aqui são apagados.
 */

const estado = vi.hoisted(() => ({ pasta: undefined as string | undefined }));
vi.mock("../../src/helper/trilha", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/helper/trilha")>();
  return { ...real, modulosDaTrilha: (pasta?: string) => real.modulosDaTrilha(pasta ?? estado.pasta) };
});

const ORG_ID = "aaaaaaaa-0001-4000-8000-000000000001";
const SENHA = "teste1234";
const MODULO = "ferramenta_trilha";
const T = "/api/ferramentas/trilha";
const NAO_ENCONTRADO = { message: "Módulo não encontrado." };
const JA = "Este módulo já foi adicionado à empresa.";
const as = (t: string) => ({ Authorization: `Bearer ${t}` });
const PAPEIS: Record<string, string> = {
  master: "teste.master",
  owner: "teste.owner",
  rh: "teste.rh",
  sst: "teste.sst",
  gerente_geral: "teste.gerentegeral",
  gerente: "teste.gerente",
  colaborador: "teste.colaborador",
  fiscal: "teste.fiscal",
};
const CHAVES = ["tx-aprovado", "tx-pendente"];

let app: Express;
const token: Record<string, string> = {};
let masterId = "";

const SLIDES = "## Slide: Primeiro\nTexto do primeiro.\nBase: CLT, art. 58\n\n## Slide: Segundo\nTexto do segundo.\n\n## Slide: Terceiro\nTexto do terceiro.\n";
const Q = (n: number, certa: number) =>
  `## Questão\nPergunta ${n}?\n${["A", "B", "C"].map((o, i) => `- ${i === certa ? "[x] " : ""}${o}${n}`).join("\n")}\nExplicação: Porque ${n}.\n`;
const CORPO = `${SLIDES}\n${Q(1, 0)}\n${Q(2, 2)}\n${Q(3, 1)}`;
const cab = (chave: string, ordem: number, versao: number, situacao: string) =>
  `---\nchave: ${chave}\nnome: Módulo ${chave}\nordem: ${ordem}\nversao: ${versao}\nduracao_minutos: 20\nnota_minima: 80\n${situacao}\n---\n${CORPO}`;
function aprovado(versao: number) {
  const sem = cab("tx-aprovado", 1, versao, "situacao: APROVADO\naprovado_em: 2026-12-01\nparecer: PJ-2026-007");
  return sem.replace("parecer: PJ-2026-007", `parecer: PJ-2026-007\nhash_do_texto: ${hashDoArquivo(sem, "a.md")}`);
}
function escreverPasta(versaoAprovada = 1) {
  fs.writeFileSync(path.join(estado.pasta!, "a.md"), aprovado(versaoAprovada));
  fs.writeFileSync(path.join(estado.pasta!, "b.md"), cab("tx-pendente", 2, 1, "situacao: A VALIDAR JURIDICAMENTE"));
}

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

const copias = () =>
  prisma.training.findMany({ where: { organizationId: ORG_ID, baseKey: { in: CHAVES } }, orderBy: { baseVersion: "asc" } });

async function limpar() {
  const ids = (await copias()).map((c) => c.id);
  await prisma.auditEvent.deleteMany({ where: { entityType: "Training", entityId: { in: ids } } });
  await prisma.training.deleteMany({ where: { id: { in: ids } } });
}

const listar = (quem = "rh") => request(app).get(T).set(as(token[quem]));
const adicionar = (chave: string, quem = "rh") => request(app).post(`${T}/${chave}/adicionar`).set(as(token[quem])).send({});

beforeAll(async () => {
  app = createApp();
  for (const [papel, login] of Object.entries(PAPEIS)) {
    const res = await request(app).post("/api/auth").send({ login, password: SENHA });
    expect(res.status, `login de ${login}`).toBe(200);
    token[papel] = res.body.token;
  }
  masterId = (await prisma.user.findFirstOrThrow({ where: { login: "teste.master" } })).id;
  estado.pasta = fs.mkdtempSync(path.join(os.tmpdir(), "trilha-int-"));
  await contratar(true);
});

beforeEach(async () => {
  escreverPasta();
  await limpar();
});

afterAll(async () => {
  await limpar();
  await contratar(false);
  if (estado.pasta) fs.rmSync(estado.pasta, { recursive: true, force: true });
});

describe("quem usa [F4-2]", () => {
  it("só Master, Dono e RH abrem; os demais recebem 403 nas duas rotas", async () => {
    const erradas: string[] = [];
    for (const papel of Object.keys(PAPEIS)) {
      const abre = ["master", "owner", "rh"].includes(papel);
      const l = await listar(papel);
      const a = await adicionar("nao-existe", papel);
      if ((l.status === 200) !== abre) erradas.push(`${papel} GET ${l.status}`);
      if ((a.status === 404) !== abre || (!abre && a.status !== 403)) erradas.push(`${papel} POST ${a.status}`);
    }
    expect(erradas).toEqual([]);
  });

  it("sem o módulo no plano, ninguém entra, nem o Master", async () => {
    await contratar(false);
    try {
      for (const papel of ["master", "owner", "rh"]) {
        const l = await listar(papel);
        expect([l.status, l.body.code], papel).toEqual([403, "MODULE_NOT_CONTRACTED"]);
        const a = await adicionar("tx-aprovado", papel);
        expect([a.status, a.body.code], papel).toEqual([403, "MODULE_NOT_CONTRACTED"]);
      }
      expect(await copias()).toEqual([]);
    } finally {
      await contratar(true);
    }
  });
});

describe("a lista [A2]", () => {
  it("traz só o aprovado, sem texto, e conta o pendente", async () => {
    const res = await listar();
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      modulos: [
        {
          chave: "tx-aprovado",
          nome: "Módulo tx-aprovado",
          ordem: 1,
          versao: 1,
          aprovado_em: "2026-12-01",
          duracao_minutos: 20,
          slides: 3,
          questoes: 3,
          adicionados: [],
        },
      ],
      pendentes: 1,
    });
  });

  it("com a pasta real, nenhum módulo sai e os sete contam como pendentes", async () => {
    const pasta = estado.pasta;
    estado.pasta = undefined;
    try {
      const res = await listar();
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ modulos: [], pendentes: 7 });
    } finally {
      estado.pasta = pasta;
    }
  });

  it("arquivo inválido na pasta: 500 com mensagem genérica, nenhum módulo meio lido", async () => {
    fs.writeFileSync(path.join(estado.pasta!, "c.md"), "sem cabeçalho");
    const erro = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const l = await listar();
      expect([l.status, l.body]).toEqual([500, { message: "Não foi possível ler a trilha agora." }]);
      const a = await adicionar("tx-aprovado");
      expect([a.status, a.body]).toEqual([500, { message: "Não foi possível ler a trilha agora." }]);
      expect(await copias()).toEqual([]);
    } finally {
      erro.mockRestore();
      fs.rmSync(path.join(estado.pasta!, "c.md"));
    }
  });
});

describe("adicionar [A1] [A3]", () => {
  it("pendente e inexistente respondem igual, e nada se grava", async () => {
    const pend = await adicionar("tx-pendente");
    const nada = await adicionar("tx-nao-existe");
    expect([pend.status, pend.body]).toEqual([404, NAO_ENCONTRADO]);
    expect([nada.status, nada.body]).toEqual([404, NAO_ENCONTRADO]);
    expect(await copias()).toEqual([]);
  });

  it("cria o curso da gestão, online, com slides e questões na ordem e a certa de cada uma", async () => {
    const res = await adicionar("tx-aprovado");
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const id = res.body.training.id as string;
    const t = await prisma.training.findUniqueOrThrow({
      where: { id },
      include: { slides: { orderBy: { order: "asc" } }, questions: { orderBy: { order: "asc" } } },
    });
    expect({
      title: t.title,
      category: t.category,
      kind: t.kind,
      audience: t.audience,
      durationMinutes: t.durationMinutes,
      passingScore: t.passingScore,
      baseKey: t.baseKey,
      baseVersion: t.baseVersion,
      archivedAt: t.archivedAt,
    }).toEqual({
      title: "Módulo tx-aprovado",
      category: "Prevenção trabalhista",
      kind: "ONLINE",
      audience: "MANAGEMENT",
      durationMinutes: 20,
      passingScore: 80,
      baseKey: "tx-aprovado",
      baseVersion: 1,
      archivedAt: null,
    });
    expect(t.slides.map((s) => [s.order, s.title, s.body])).toEqual([
      [1, "Primeiro", "Texto do primeiro."],
      [2, "Segundo", "Texto do segundo."],
      [3, "Terceiro", "Texto do terceiro."],
    ]);
    expect(t.questions.map((q) => [q.order, q.prompt, q.options, q.correctIndex, q.explanation])).toEqual([
      [1, "Pergunta 1?", ["A1", "B1", "C1"], 0, "Porque 1."],
      [2, "Pergunta 2?", ["A2", "B2", "C2"], 2, "Porque 2."],
      [3, "Pergunta 3?", ["A3", "B3", "C3"], 1, "Porque 3."],
    ]);
    const aud = await prisma.auditEvent.findMany({ where: { entityType: "Training", entityId: id }, select: { action: true, after: true } });
    expect(aud).toEqual([{ action: "training.create", after: { base: "tx-aprovado", versao: 1 } }]);
    const lista = await listar();
    expect(lista.body.modulos[0].adicionados).toEqual([{ training_id: id, versao: 1, arquivado: false }]);
  });

  it("a segunda vez dá 409 com o id; arquivado, o 409 diz que está arquivado e a lista também", async () => {
    const primeiro = await adicionar("tx-aprovado");
    const id = primeiro.body.training.id as string;
    /* O segundo clique responde pela cópia que já existe: não abre transação nem leva o índice único ao erro (que vai ao log). */
    const cliente = prisma as unknown as Record<string, unknown>;
    const propria = Object.prototype.hasOwnProperty.call(cliente, "$transaction");
    const original = cliente.$transaction as (...a: unknown[]) => unknown;
    let transacoes = 0;
    cliente.$transaction = (...a: unknown[]) => {
      transacoes += 1;
      return original.apply(prisma, a);
    };
    let de_novo: Awaited<ReturnType<typeof adicionar>>;
    try {
      de_novo = await adicionar("tx-aprovado", "owner");
    } finally {
      if (propria) cliente.$transaction = original;
      else delete cliente.$transaction;
    }
    expect(transacoes).toBe(0);
    expect([de_novo.status, de_novo.body]).toEqual([409, { message: JA, training_id: id, arquivado: false }]);
    await prisma.training.update({ where: { id }, data: { archivedAt: new Date() } });
    const arquivado = await adicionar("tx-aprovado");
    expect([arquivado.status, arquivado.body]).toEqual([409, { message: JA, training_id: id, arquivado: true }]);
    expect((await listar()).body.modulos[0].adicionados).toEqual([{ training_id: id, versao: 1, arquivado: true }]);
    expect(await copias()).toHaveLength(1);
  });

  it("pedidos simultâneos criam um curso só, e o outro recebe o id dele", async () => {
    const respostas = await Promise.all([adicionar("tx-aprovado"), adicionar("tx-aprovado", "owner"), adicionar("tx-aprovado", "master")]);
    const criadas = respostas.filter((r) => r.status === 201);
    expect(respostas.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    const id = criadas[0].body.training.id;
    for (const r of respostas.filter((x) => x.status === 409)) expect(r.body).toEqual({ message: JA, training_id: id, arquivado: false });
    expect((await copias()).map((c) => c.id)).toEqual([id]);
  });

  it("versão nova aprovada: a lista mostra a cópia antiga, e a nova se adiciona ao lado", async () => {
    const v1 = (await adicionar("tx-aprovado")).body.training.id as string;
    escreverPasta(2);
    const lista = await listar();
    expect(lista.body.modulos[0]).toMatchObject({ versao: 2, adicionados: [{ training_id: v1, versao: 1, arquivado: false }] });
    const v2 = await adicionar("tx-aprovado");
    expect(v2.status).toBe(201);
    expect((await copias()).map((c) => [c.id, c.baseVersion])).toEqual([
      [v1, 1],
      [v2.body.training.id, 2],
    ]);
  });
});

describe("a cópia é da empresa [F4-2]", () => {
  it("a cópia de outra empresa não aparece na lista nem impede a desta", async () => {
    const outra = (await prisma.organization.create({ data: { name: `Outra F4-2 ${Date.now()}` } })).id;
    try {
      await prisma.training.create({
        data: { organizationId: outra, title: "De fora", category: "X", kind: "ONLINE", audience: "MANAGEMENT", baseKey: "tx-aprovado", baseVersion: 1, createdById: masterId },
      });
      expect((await listar()).body.modulos[0].adicionados).toEqual([]);
      const res = await adicionar("tx-aprovado");
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect((await copias()).map((c) => c.organizationId)).toEqual([ORG_ID]);
    } finally {
      await prisma.training.deleteMany({ where: { organizationId: outra } });
      await prisma.organization.delete({ where: { id: outra } });
    }
  });
});

describe("o curso copiado em Treinamentos [F4-1]", () => {
  it("o colaborador e o fiscal não o veem; o RH vê com baseKey e baseVersion", async () => {
    const id = (await adicionar("tx-aprovado")).body.training.id as string;
    const rh = await request(app).get("/api/trainings").set(as(token.rh));
    expect(rh.body.trainings.find((t: { id: string }) => t.id === id)).toMatchObject({ baseKey: "tx-aprovado", baseVersion: 1, audience: "MANAGEMENT" });
    for (const quem of ["colaborador", "fiscal"]) {
      const res = await request(app).get("/api/trainings").set(as(token[quem]));
      expect(res.status, quem).toBe(200);
      expect(res.body.trainings.map((t: { id: string }) => t.id), quem).not.toContain(id);
      expect((await request(app).get(`/api/trainings/${id}`).set(as(token[quem]))).status, quem).toBe(404);
    }
  });

  it("o curso feito à mão não recebe baseKey nem baseVersion do corpo", async () => {
    const res = await request(app)
      .post("/api/trainings")
      .set(as(token.rh))
      .send({ title: `Manual ${Date.now()}`, kind: "CLASSROOM", baseKey: "tx-aprovado", baseVersion: 1, base_key: "tx-aprovado" });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const id = (res.body.training ?? res.body).id as string;
    try {
      const t = await prisma.training.findUniqueOrThrow({ where: { id } });
      expect([t.baseKey, t.baseVersion]).toEqual([null, null]);
      expect(await copias()).toEqual([]);
      expect((await adicionar("tx-aprovado")).status).toBe(201);
    } finally {
      await prisma.auditEvent.deleteMany({ where: { entityType: "Training", entityId: id } });
      await prisma.training.delete({ where: { id } });
    }
  });
});
