import { afterAll, beforeAll, describe, expect, it } from "vitest";
import bcrypt from "bcryptjs";
import request from "supertest";
import type { Express } from "express";
import { AccountRole, Role } from "@prisma/client";
import { createApp } from "../../src/app";
import prisma from "../../src/model/prisma";

/**
 * O curso da gestão só chega a quem administra treinamentos. O colaborador e
 * o fiscal não o veem na lista e recebem, em toda rota por id, o mesmo 404 do
 * curso inexistente. O Painel da fiscalização conta só os cursos para todos,
 * o histórico do fiscal não traz evento do curso da gestão, e o aviso de
 * certificado vencendo da Home segue a mesma regra. [F4-1]
 *
 * Empresa própria, criada e apagada aqui: as contagens e o histórico são da
 * empresa inteira.
 */
const SUFIXO = Date.now().toString(36);
const SENHA = ["gestao", "curso", SUFIXO].join("-");
const as = (t: string) => ({ Authorization: `Bearer ${t}` });
const DIA = 86_400_000;

const GESTAO = ["master", "owner", "rh", "sst", "geral", "gerente", "supervisor", "admloja"] as const;
const NAO_VEEM = ["colab", "fiscal"] as const;

let app: Express;
let orgId = "";
let contaId = "";
let loja = "";
const token: Record<string, string> = {};
const id: Record<string, string> = {};
const membro: Record<string, string> = {};

let cursoTodos = "";
let cursoGestao = "";
let inexistente = "";

async function entrar(chave: string) {
  const res = await request(app).post("/api/auth").send({ login: `cg.${chave}.${SUFIXO}`, password: SENHA });
  expect(res.status, `${chave}: ${JSON.stringify(res.body)}`).toBe(200);
  token[chave] = res.body.token;
}

async function pessoa(chave: string, role: Role, gere = false) {
  const user = await prisma.user.create({
    data: {
      login: `cg.${chave}.${SUFIXO}`,
      name: `CG ${chave} ${SUFIXO}`,
      passwordHash: await bcrypt.hash(SENHA, 4),
      activatedAt: new Date(),
    },
  });
  id[chave] = user.id;
  const m = await prisma.membership.create({
    data: {
      userId: user.id,
      organizationId: orgId,
      role,
      ...(role === Role.FISCAL ? { accessExpiresAt: new Date(Date.now() + 30 * DIA) } : {}),
    },
  });
  membro[chave] = m.id;
  await prisma.accountMembership.create({
    data: {
      accountId: contaId,
      userId: user.id,
      role: role === Role.OWNER ? AccountRole.OWNER : AccountRole.USER,
    },
  });
  await prisma.employeeProfile.create({
    data: {
      organizationId: orgId,
      userId: user.id,
      establishmentId: loja,
      registration: `G${Object.keys(id).length}${SUFIXO}`.slice(0, 12),
    },
  });
  if (gere) {
    await prisma.managedEstablishment.create({
      data: { organizationId: orgId, membershipId: m.id, establishmentId: loja, createdById: user.id },
    });
  }
  await entrar(chave);
}

const criar = (quem: string, corpo: Record<string, unknown>) =>
  request(app).post("/api/trainings").set(as(token[quem]!)).send(corpo);

beforeAll(async () => {
  app = createApp();
  orgId = (await prisma.organization.create({ data: { name: `CG ${SUFIXO}` } })).id;
  contaId = (await prisma.account.create({ data: { organizationId: orgId, name: `Conta CG ${SUFIXO}` } })).id;
  loja = (await prisma.establishment.create({ data: { organizationId: orgId, name: `Loja ${SUFIXO}` } })).id;
  await pessoa("master", Role.MASTER);
  await pessoa("owner", Role.OWNER);
  await pessoa("rh", Role.RH);
  await pessoa("sst", Role.SST);
  await pessoa("geral", Role.GERENTE_GERAL);
  await pessoa("gerente", Role.GERENTE, true);
  await pessoa("supervisor", Role.SUPERVISOR, true);
  await pessoa("admloja", Role.ADM_LOJA, true);
  await pessoa("colab", Role.COLABORADOR);
  await pessoa("fiscal", Role.FISCAL);

  const todos = await criar("rh", { title: `Uso de EPI ${SUFIXO}`, kind: "ONLINE" });
  expect(todos.status, JSON.stringify(todos.body)).toBe(201);
  cursoTodos = todos.body.training.id;
  const gestao = await criar("rh", {
    title: `Advertência e suspensão ${SUFIXO}`,
    kind: "ONLINE",
    audience: "MANAGEMENT",
  });
  expect(gestao.status, JSON.stringify(gestao.body)).toBe(201);
  cursoGestao = gestao.body.training.id;
  inexistente = "00000000-0000-4000-8000-000000000000";
});

afterAll(async () => {
  if (!orgId) return;
  const ids = Object.values(id);
  await prisma.notification.deleteMany({ where: { organizationId: orgId } });
  await prisma.auditEvent.deleteMany({ where: { organizationId: orgId } });
  await prisma.jobRoleRequirement.deleteMany({ where: { organizationId: orgId } });
  await prisma.jobRole.deleteMany({ where: { organizationId: orgId } });
  await prisma.sector.deleteMany({ where: { organizationId: orgId } });
  await prisma.trainingEnrollment.deleteMany({ where: { training: { organizationId: orgId } } });
  await prisma.training.deleteMany({ where: { organizationId: orgId } });
  await prisma.managedEstablishment.deleteMany({ where: { organizationId: orgId } });
  await prisma.employeeProfile.deleteMany({ where: { organizationId: orgId } });
  await prisma.accountMembership.deleteMany({ where: { accountId: contaId } });
  await prisma.membership.deleteMany({ where: { organizationId: orgId } });
  await prisma.token.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  await prisma.establishment.deleteMany({ where: { organizationId: orgId } });
  await prisma.account.deleteMany({ where: { id: contaId } });
  await prisma.organization.deleteMany({ where: { id: orgId } });
});

describe("a criação", () => {
  it("grava o público; sem ele, o curso é para todos", async () => {
    const linhas = await prisma.training.findMany({
      where: { id: { in: [cursoTodos, cursoGestao] } },
      select: { id: true, audience: true },
    });
    expect(Object.fromEntries(linhas.map((l) => [l.id, l.audience]))).toEqual({
      [cursoTodos]: "ALL",
      [cursoGestao]: "MANAGEMENT",
    });
  });

  it("curso da gestão presencial dá 400 e não grava", async () => {
    const titulo = `Presencial da gestão ${SUFIXO}`;
    const res = await criar("rh", { title: titulo, kind: "CLASSROOM", audience: "MANAGEMENT" });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe("Curso da gestão é só online.");
    expect(await prisma.training.count({ where: { organizationId: orgId, title: titulo } })).toBe(0);
  });

  it("público inválido dá 400 e não grava", async () => {
    const titulo = `Público errado ${SUFIXO}`;
    const res = await criar("rh", { title: titulo, kind: "ONLINE", audience: "COLABORADOR" });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/^audience deve ser um de: ALL, MANAGEMENT\.$/);
    expect(await prisma.training.count({ where: { organizationId: orgId, title: titulo } })).toBe(0);
  });
});

describe("a lista", () => {
  it.each(GESTAO)("%s recebe os dois cursos, com o público", async (quem) => {
    const res = await request(app).get("/api/trainings").set(as(token[quem]!));
    expect(res.status).toBe(200);
    const meus = res.body.trainings
      .filter((t: { id: string }) => [cursoTodos, cursoGestao].includes(t.id))
      .map((t: { id: string; audience: string }) => [t.id, t.audience]);
    expect(Object.fromEntries(meus)).toEqual({ [cursoTodos]: "ALL", [cursoGestao]: "MANAGEMENT" });
  });

  it.each(NAO_VEEM)("%s não recebe o curso da gestão", async (quem) => {
    const res = await request(app).get("/api/trainings").set(as(token[quem]!));
    expect(res.status).toBe(200);
    const ids = res.body.trainings.map((t: { id: string }) => t.id);
    expect(ids).toContain(cursoTodos);
    expect(ids).not.toContain(cursoGestao);
  });
});

/* A1: as rotas da classe "404 para quem não vê". */
const ROTAS_404: Array<[string, "get" | "post", (c: string) => string]> = [
  ["GET /:id", "get", (c) => `/api/trainings/${c}`],
  ["GET /:id/enrollments", "get", (c) => `/api/trainings/${c}/enrollments`],
  ["POST /:id/enroll", "post", (c) => `/api/trainings/${c}/enroll`],
  ["POST /:id/start", "post", (c) => `/api/trainings/${c}/start`],
  ["POST /:id/complete", "post", (c) => `/api/trainings/${c}/complete`],
  ["GET /:id/turmas", "get", (c) => `/api/trainings/${c}/turmas`],
];

describe("as rotas por id, para quem não vê", () => {
  for (const [nome, verbo, url] of ROTAS_404) {
    it(`${nome}: o fiscal recebe o 404 do curso inexistente`, async () => {
      const gestao = await request(app)[verbo](url(cursoGestao)).set(as(token.fiscal!)).send({});
      const nenhum = await request(app)[verbo](url(inexistente)).set(as(token.fiscal!)).send({});
      /* O fiscal só consulta: rota que grava recusa antes, igual nos dois. */
      expect(gestao.status, JSON.stringify(gestao.body)).toBe(nenhum.status);
      expect(gestao.body).toEqual(nenhum.body);
      if (verbo === "get") expect(gestao.status).toBe(404);
    });

    it(`${nome}: o colaborador recebe o mesmo que no curso inexistente`, async () => {
      const gestao = await request(app)[verbo](url(cursoGestao)).set(as(token.colab!)).send({});
      const nenhum = await request(app)[verbo](url(inexistente)).set(as(token.colab!)).send({});
      expect(gestao.status, JSON.stringify(gestao.body)).toBe(nenhum.status);
      expect(gestao.body).toEqual(nenhum.body);
      expect([403, 404]).toContain(gestao.status);
    });
  }

  it("o colaborador não se matricula, não inicia e não conclui o curso da gestão", async () => {
    for (const passo of ["enroll", "start", "complete"]) {
      const res = await request(app)
        .post(`/api/trainings/${cursoGestao}/${passo}`)
        .set(as(token.colab!))
        .send({});
      expect(res.status, passo).toBe(404);
      expect(res.body.message, passo).toBe("Treinamento não encontrado.");
    }
    expect(
      await prisma.trainingEnrollment.count({ where: { trainingId: cursoGestao, userId: id.colab } }),
    ).toBe(0);
  });

  it("o papel da turma (só presencial): fiscal 404 e colaborador 403, iguais ao do curso inexistente", async () => {
    const url = (c: string) => `/api/trainings/${c}/turmas/${inexistente}/papel/${inexistente}/file`;
    for (const quem of NAO_VEEM) {
      const gestao = await request(app).get(url(cursoGestao)).set(as(token[quem]!));
      const nenhum = await request(app).get(url(inexistente)).set(as(token[quem]!));
      expect(gestao.status, quem).toBe(quem === "fiscal" ? 404 : 403);
      expect(gestao.body, quem).toEqual(nenhum.body);
    }
  });
});

describe("o papel da turma, se um curso da gestão chegasse a ter turma", () => {
  /*
    Pela API, curso da gestão não tem turma (é só online). A linha é posta
    direto no banco para provar que a guarda do arquivo não depende disso.
  */
  let turma = "";
  let papel = "";
  beforeAll(async () => {
    turma = (
      await prisma.trainingSession.create({
        data: {
          organizationId: orgId,
          trainingId: cursoGestao,
          heldAt: new Date(),
          instructorName: "Instrutor",
          durationMinutes: 60,
          recordedById: id.rh!,
        },
      })
    ).id;
    papel = (
      await prisma.evidence.create({
        data: {
          organizationId: orgId,
          trainingSessionId: turma,
          storagePath: "",
          fileName: "lista.pdf",
          mimeType: "application/pdf",
          sizeBytes: 0,
          uploadedById: id.rh!,
        },
      })
    ).id;
  });
  afterAll(async () => {
    await prisma.evidence.deleteMany({ where: { id: papel } });
    await prisma.trainingSession.deleteMany({ where: { id: turma } });
  });

  it("o fiscal recebe o 404 do papel inexistente; o RH passa da guarda", async () => {
    const url = (e: string) => `/api/trainings/${cursoGestao}/turmas/${turma}/papel/${e}/file`;
    const fiscal = await request(app).get(url(papel)).set(as(token.fiscal!));
    const nenhum = await request(app).get(url(inexistente)).set(as(token.fiscal!));
    expect(fiscal.status).toBe(404);
    expect(fiscal.body).toEqual(nenhum.body);
    const rh = await request(app).get(url(papel)).set(as(token.rh!));
    expect(rh.body.message).not.toBe("Papel não encontrado.");
  });
});

describe("as rotas por id, para a gestão", () => {
  it.each(GESTAO)("%s abre, se matricula, inicia e conclui o curso da gestão", async (quem) => {
    const abre = await request(app).get(`/api/trainings/${cursoGestao}`).set(as(token[quem]!));
    expect(abre.status).toBe(200);
    expect(abre.body.training?.id ?? abre.body.id).toBe(cursoGestao);
    for (const passo of ["enroll", "start", "complete"]) {
      const res = await request(app)
        .post(`/api/trainings/${cursoGestao}/${passo}`)
        .set(as(token[quem]!))
        .send({});
      expect(res.status, `${quem} ${passo}: ${JSON.stringify(res.body)}`).toBeLessThan(300);
    }
    const linha = await prisma.trainingEnrollment.findUnique({
      where: { trainingId_userId: { trainingId: cursoGestao, userId: id[quem]! } },
    });
    expect(linha?.status).toBe("COMPLETED");
  });

  it("o RH vê quem fez e as turmas do curso da gestão", async () => {
    const quem = await request(app).get(`/api/trainings/${cursoGestao}/enrollments`).set(as(token.rh!));
    expect(quem.status).toBe(200);
    const turmas = await request(app).get(`/api/trainings/${cursoGestao}/turmas`).set(as(token.rh!));
    expect(turmas.status).toBe(200);
  });

  it("turma num curso da gestão dá 400, porque ele é online", async () => {
    const res = await request(app)
      .post(`/api/trainings/${cursoGestao}/turmas`)
      .set(as(token.rh!))
      .send({ held_at: new Date().toISOString(), instructor_name: "X" });
    expect(res.status).toBe(400);
  });
});

describe("as rotas de escrita", () => {
  const ESCRITA: Array<[string, "patch" | "delete" | "post", (c: string) => string]> = [
    ["PATCH /:id/certificado", "patch", (c) => `/api/trainings/${c}/certificado`],
    ["DELETE /:id", "delete", (c) => `/api/trainings/${c}`],
    ["POST /:id/turmas", "post", (c) => `/api/trainings/${c}/turmas`],
    ["PATCH /:id/turmas/:sessionId", "patch", (c) => `/api/trainings/${c}/turmas/${inexistente}`],
    ["POST /:id/turmas/:sessionId/presenca", "post", (c) => `/api/trainings/${c}/turmas/${inexistente}/presenca`],
    ["POST /:id/turmas/:sessionId/papel", "post", (c) => `/api/trainings/${c}/turmas/${inexistente}/papel`],
  ];
  for (const [nome, verbo, url] of ESCRITA) {
    it(`${nome}: colaborador e fiscal param na guarda, sem tocar no curso`, async () => {
      for (const quem of NAO_VEEM) {
        const res = await request(app)[verbo](url(cursoGestao)).set(as(token[quem]!)).send({});
        expect(res.status, `${quem}: ${JSON.stringify(res.body)}`).toBe(403);
      }
      const curso = await prisma.training.findUnique({ where: { id: cursoGestao } });
      expect(curso?.archivedAt).toBeNull();
    });
  }
});

describe("o certificado do curso da gestão", () => {
  let doGerente = "";
  beforeAll(async () => {
    doGerente = (
      await prisma.trainingEnrollment.findUniqueOrThrow({
        where: { trainingId_userId: { trainingId: cursoGestao, userId: id.gerente! } },
      })
    ).id;
  });

  it("o RH abre; o fiscal recebe o 404 do certificado inexistente", async () => {
    expect((await request(app).get(`/api/certificados/${doGerente}`).set(as(token.rh!))).status).toBe(200);
    const fiscal = await request(app).get(`/api/certificados/${doGerente}`).set(as(token.fiscal!));
    const nenhum = await request(app).get(`/api/certificados/${inexistente}`).set(as(token.fiscal!));
    expect(fiscal.status).toBe(404);
    expect(fiscal.body).toEqual(nenhum.body);
  });
});

describe("a exigência por função", () => {
  let funcao = "";
  beforeAll(async () => {
    const setor = await prisma.sector.create({ data: { organizationId: orgId, establishmentId: loja, name: "Frente" } });
    funcao = (
      await prisma.jobRole.create({ data: { organizationId: orgId, sectorId: setor.id, name: `Caixa ${SUFIXO}` } })
    ).id;
  });

  it("curso da gestão não vira exigência: 400, nada gravado", async () => {
    const res = await request(app)
      .post("/api/job-role-requirements")
      .set(as(token.rh!))
      .send({ job_role_id: funcao, name: "Gestão", training_id: cursoGestao });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe("Treinamento da gestão não vira exigência de função.");
    expect(await prisma.jobRoleRequirement.count({ where: { organizationId: orgId } })).toBe(0);
  });

  it("curso de outra empresa não vira exigência: 400", async () => {
    /* A outra empresa e o curso dela são criados e apagados aqui. */
    const outraOrg = (await prisma.organization.create({ data: { name: `CG outra ${SUFIXO}` } })).id;
    try {
      const outro = await prisma.training.create({
        data: { organizationId: outraOrg, title: `Curso de outra empresa ${SUFIXO}`, createdById: id.rh! },
        select: { id: true },
      });
      const res = await request(app)
        .post("/api/job-role-requirements")
        .set(as(token.rh!))
        .send({ job_role_id: funcao, name: "Outra", training_id: outro.id });
      expect(res.status).toBe(400);
      expect(res.body.message).toBe("Treinamento inválido.");
      expect(await prisma.jobRoleRequirement.count({ where: { organizationId: orgId } })).toBe(0);
    } finally {
      await prisma.training.deleteMany({ where: { organizationId: outraOrg } });
      await prisma.organization.deleteMany({ where: { id: outraOrg } });
    }
  });

  it("curso para todos continua virando exigência", async () => {
    const res = await request(app)
      .post("/api/job-role-requirements")
      .set(as(token.rh!))
      .send({ job_role_id: funcao, name: "EPI", training_id: cursoTodos });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    await prisma.jobRoleRequirement.deleteMany({ where: { organizationId: orgId } });
  });
});

describe("o Painel da fiscalização (B1)", () => {
  it("conta só o curso para todos, para o fiscal e para o RH", async () => {
    /* Uma conclusão em cada curso; o da gestão já tem as oito da gestão. */
    await prisma.trainingEnrollment.create({
      data: { trainingId: cursoTodos, userId: id.colab!, status: "COMPLETED", completedAt: new Date(), score: 100 },
    });
    try {
      for (const quem of ["fiscal", "rh"]) {
        const res = await request(app).get("/api/fiscalizacao").set(as(token[quem]!));
        expect(res.status, quem).toBe(200);
        const card = res.body.checks.find((c: { id: string }) => c.id === "treinamentos");
        const detalhe = card.items.map((i: { detail: string }) => i.detail).join(" | ");
        expect(detalhe, quem).toContain("Hoje há 1 treinamento(s) no portal");
        expect(detalhe, quem).toContain("· 1 conclusão(ões).");
      }
    } finally {
      await prisma.trainingEnrollment.deleteMany({ where: { trainingId: cursoTodos, userId: id.colab } });
    }
  });
});

describe("o histórico do fiscal (C1)", () => {
  /*
    O evento mais novo é do curso da gestão, o anterior é do curso para
    todos. Com limite 1, o fiscal tem de receber o anterior, não uma lista
    vazia: a exclusão fica antes do take.
  */
  let doTodos = "";
  let daGestao = "";
  beforeAll(async () => {
    const daqui = Date.now() + 3600_000;
    doTodos = (
      await prisma.auditEvent.create({
        data: {
          organizationId: orgId,
          actorId: id.rh,
          action: "training.certificate_data",
          entityType: "Training",
          entityId: cursoTodos,
          createdAt: new Date(daqui),
        },
      })
    ).id;
    daGestao = (
      await prisma.auditEvent.create({
        data: {
          organizationId: orgId,
          actorId: id.rh,
          action: "training.certificate_data",
          entityType: "Training",
          entityId: cursoGestao,
          createdAt: new Date(daqui + 60_000),
        },
      })
    ).id;
  });

  const historico = (quem: string, q: string) =>
    request(app).get(`/api/fiscalizacao/historico?${q}`).set(as(token[quem]!));

  it("com limit=1, o fiscal recebe o evento do curso para todos", async () => {
    const res = await historico("fiscal", "limit=1");
    expect(res.status).toBe(200);
    expect(res.body.events.map((e: { id: string }) => e.id)).toEqual([doTodos]);
  });

  it("com limit=1 e entity_type=Training, o mesmo", async () => {
    const res = await historico("fiscal", "limit=1&entity_type=Training");
    expect(res.status).toBe(200);
    expect(res.body.events.map((e: { id: string }) => e.id)).toEqual([doTodos]);
  });

  it("nenhum evento do curso da gestão chega ao fiscal; ao Dono, chega", async () => {
    const fiscal = await historico("fiscal", "limit=200");
    expect(fiscal.body.events.filter((e: { entity_id: string }) => e.entity_id === cursoGestao)).toEqual([]);
    const dono = await historico("owner", "limit=1");
    expect(dono.status, JSON.stringify(dono.body)).toBe(200);
    expect(dono.body.events.map((e: { id: string }) => e.id)).toEqual([daGestao]);
    const donoTudo = await historico("owner", "limit=200");
    const acoes = donoTudo.body.events
      .filter((e: { entity_id: string }) => e.entity_id === cursoGestao)
      .map((e: { action: string }) => e.action)
      .sort();
    expect(acoes).toEqual(["training.certificate_data", "training.create"]);
  });
});

describe("a trilha de consulta do fiscal", () => {
  it("registra a tentativa no curso da gestão, e só a Conta lê a trilha", async () => {
    await request(app).get(`/api/trainings/${cursoGestao}`).set(as(token.fiscal!));
    /* A trilha é gravada sem esperar a resposta. */
    let linha = null;
    for (let i = 0; i < 20 && !linha; i++) {
      linha = await prisma.auditEvent.findFirst({
        where: { organizationId: orgId, action: "consulta.view", entityId: `/api/trainings/${cursoGestao}` },
      });
      if (!linha) await new Promise((r) => setTimeout(r, 50));
    }
    expect(linha?.actorId).toBe(id.fiscal);
    /* Quem lê a trilha escreve em Conta, e todo papel assim vê o curso (teste unitário). */
    for (const quem of NAO_VEEM) {
      const res = await request(app).get("/api/consulta-acessos").set(as(token[quem]!));
      expect(res.status, quem).toBe(403);
    }
    expect((await request(app).get("/api/consulta-acessos").set(as(token.owner!))).status).toBe(200);
  });
});

describe("quem deixou a gestão (A2) e a Home (C2)", () => {
  /*
    Um gerente concluiu o curso da gestão com o certificado vencendo em 10
    dias e virou colaborador. A matrícula fica (é o histórico dele), mas o
    curso deixa de chegar a ele. O fiscal conta a empresa toda e não conta
    o certificado da gestão; o RH conta.
  */
  let matricula = "";
  beforeAll(async () => {
    await pessoa("ex", Role.GERENTE, true);
    /* Pessoa própria para o certificado do curso para todos: o bloco não divide matrícula com os outros. */
    await pessoa("colab2", Role.COLABORADOR);
    const vence = new Date(Date.now() + 10 * DIA);
    matricula = (
      await prisma.trainingEnrollment.create({
        data: {
          trainingId: cursoGestao,
          userId: id.ex!,
          status: "COMPLETED",
          completedAt: new Date(),
          score: 100,
          expiresAt: vence,
          certificateCode: `CG-${SUFIXO}`,
        },
      })
    ).id;
    await prisma.trainingEnrollment.create({
      data: {
        trainingId: cursoTodos,
        userId: id.colab2!,
        status: "COMPLETED",
        completedAt: new Date(),
        score: 100,
        expiresAt: vence,
        certificateCode: `CT-${SUFIXO}`,
      },
    });
    /* Antes de deixar a gestão, ele conta a filial: o próprio e o do colaborador. */
    const antes = await request(app).get("/api/inicio").set(as(token.ex!));
    expect(antes.body.expiring.find((v: { id: string }) => v.id === "treinamentos")?.count).toBe(2);
    await prisma.managedEstablishment.deleteMany({ where: { membershipId: membro.ex } });
    await prisma.membership.update({ where: { id: membro.ex }, data: { role: Role.COLABORADOR } });
    await entrar("ex");
  });

  const vencendo = async (quem: string) => {
    const res = await request(app).get("/api/inicio").set(as(token[quem]!));
    expect(res.status, quem).toBe(200);
    return res.body.expiring.find((v: { id: string }) => v.id === "treinamentos")?.count ?? 0;
  };

  it("a Home dele não traz o certificado da gestão", async () => {
    expect(await vencendo("ex")).toBe(0);
  });

  it("o certificado dele dá 404, a lista e o curso também", async () => {
    expect((await request(app).get(`/api/certificados/${matricula}`).set(as(token.ex!))).status).toBe(404);
    expect((await request(app).get(`/api/trainings/${cursoGestao}`).set(as(token.ex!))).status).toBe(404);
    const lista = await request(app).get("/api/trainings").set(as(token.ex!));
    expect(lista.body.trainings.map((t: { id: string }) => t.id)).not.toContain(cursoGestao);
  });

  it("a matrícula continua no banco", async () => {
    expect(await prisma.trainingEnrollment.count({ where: { id: matricula } })).toBe(1);
  });

  it("o fiscal conta o certificado do curso para todos e não o da gestão", async () => {
    expect(await vencendo("fiscal")).toBe(1);
  });

  it("o RH conta os dois", async () => {
    expect(await vencendo("rh")).toBe(2);
  });
});
