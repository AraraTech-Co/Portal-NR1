import { E as ESCALA, QUEM_ABRE } from "../fixtures/rotas-da-escala";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Express } from "express";
import request from "supertest";
import { Prisma } from "@prisma/client";
import { createApp } from "../../src/app";
import prisma from "../../src/model/prisma";
import ferramentas from "../../src/api/hr/ferramentas.route";
import { TABELA_VAZIA } from "../../src/helper/tabela-de-aliquotas";
import matriz from "../../config/module-access.json";

/**
 * Tabelas de alíquotas da calculadora de custo (ferramentas de RH, fase 1A):
 * o módulo de plano em toda rota, a validação que recusa sem gravar, a
 * empresa do ator, a vigência pelo dia de São Paulo e a auditoria. [F1A]
 *
 * Exige a organização do `scripts/seed-teste-org.ts`.
 */
const ORG_ID = "aaaaaaaa-0001-4000-8000-000000000001";
const SENHA = "teste1234";
const MODULO = "ferramenta_custo";
/** Os módulos de plano que o router das ferramentas usa: o inventário contrata e descontrata todos. [F1B] */
const MODULOS = [MODULO, "ferramenta_desligamento", "ferramenta_escala", "ferramenta_contrato", "ferramenta_trilha"];
const URL = "/api/ferramentas/custo/tabelas";
const as = (t: string) => ({ Authorization: `Bearer ${t}` });

const PAPEIS: Record<string, string> = {
  master: "teste.master",
  owner: "teste.owner",
  rh: "teste.rh",
  sst: "teste.sst",
  supervisor: "teste.supervisor",
  gerente: "teste.gerente",
  gerente_geral: "teste.gerentegeral",
  adm_loja: "teste.admloja",
  colaborador: "teste.colaborador",
  fiscal: "teste.fiscal",
};
const ABREM = ["master", "owner", "rh"];

const COMPLETA = {
  versao: 1,
  encargos: [
    { nome: "Patronal", percentual: 20 },
    { nome: "RAT", percentual: 2 },
  ],
  fgtsPercentual: 8,
  provisoes: { decimoTerceiroFracao: 0.0833, feriasFracao: 0.0833, tercoFeriasFracao: 0.3333, encargosSobreProvisoes: true },
  valeTransporteDescontoPercentual: 6,
};

let app: Express;
const token: Record<string, string> = {};
let outraOrg: string;
let masterId: string;

async function entrar(login: string) {
  const res = await request(app).post("/api/auth").send({ login, password: SENHA });
  expect(res.status, `login de ${login}: ${JSON.stringify(res.body)}`).toBe(200);
  return res.body.token as string;
}

async function contratar(ligado: boolean) {
  if (ligado) {
    for (const moduleId of MODULOS) {
      await prisma.organizationModule.upsert({
        where: { organizationId_moduleId: { organizationId: ORG_ID, moduleId } },
        create: { organizationId: ORG_ID, moduleId, enabledById: masterId },
        update: {},
      });
    }
  } else {
    await prisma.organizationModule.deleteMany({ where: { organizationId: ORG_ID, moduleId: { in: MODULOS } } });
  }
}

const tabelasDaOrg = () => prisma.costRateTable.findMany({ where: { organizationId: ORG_ID } });
const criar = (body: Record<string, unknown>, quem = token.master) => request(app).post(URL).set(as(quem)).send(body);
const listar = (quem = token.master) => request(app).get(URL).set(as(quem));

async function limpar() {
  const ids = (await prisma.costRateTable.findMany({ where: { organizationId: { in: [ORG_ID, outraOrg] } }, select: { id: true } })).map(
    (t) => t.id,
  );
  await prisma.auditEvent.deleteMany({ where: { entityType: "CostRateTable", entityId: { in: ids } } });
  await prisma.costRateTable.deleteMany({ where: { organizationId: { in: [ORG_ID, outraOrg] } } });
  const modelos = (await prisma.checklistTemplate.findMany({ where: { organizationId: ORG_ID }, select: { id: true } })).map((m) => m.id);
  await prisma.auditEvent.deleteMany({ where: { entityType: "ChecklistTemplate", entityId: { in: modelos } } });
  await prisma.checklistTemplate.deleteMany({ where: { id: { in: modelos } } });
  const padroes = (await prisma.shiftPattern.findMany({ where: { organizationId: ORG_ID }, select: { id: true } })).map((p) => p.id);
  await prisma.auditEvent.deleteMany({ where: { entityType: "ShiftPattern", entityId: { in: padroes } } });
  await prisma.shiftPattern.deleteMany({ where: { id: { in: padroes } } });
}

beforeAll(async () => {
  app = createApp();
  for (const [papel, login] of Object.entries(PAPEIS)) token[papel] = await entrar(login);
  masterId = (await prisma.user.findFirstOrThrow({ where: { login: "teste.master" } })).id;
  outraOrg = (await prisma.organization.create({ data: { name: `Outra F1A ${Date.now()}` } })).id;
  await limpar();
  await contratar(true);
});

afterEach(async () => {
  vi.useRealTimers();
  const sobra = await prisma.costRateTable.findMany({ where: { organizationId: { in: [ORG_ID, outraOrg] } }, select: { id: true } });
  await prisma.auditEvent.deleteMany({ where: { entityType: "CostRateTable", entityId: { in: sobra.map((t) => t.id) } } });
  await limpar();
  await contratar(true);
});

afterAll(async () => {
  await limpar();
  await contratar(false);
  await prisma.organization.delete({ where: { id: outraOrg } });
});

/** Master, Dono e RH em tudo; na escala, quem a tabela dos papéis diz. [5x2-4B] */
const abre = (papel: string, r: { naEscala: string | null }) => (r.naEscala === null ? ABREM : QUEM_ABRE[r.naEscala] ?? []).includes(papel);

/** Cada rota do router de verdade, com um id que não existe no lugar do parâmetro. */
function rotas() {
  type Camada = { route?: { path: string; methods: Record<string, boolean> } };
  return (ferramentas as unknown as { stack: Camada[] }).stack
    .filter((c) => c.route)
    .flatMap((c) =>
      Object.keys(c.route!.methods).map((m) => ({
        naEscala: c.route!.path.startsWith(ESCALA) ? `${m} ${c.route!.path.slice(ESCALA.length)}` : null,
        metodo: m as "get" | "post" | "patch" | "delete",
        caminho: c.route!.path.replace(/:[a-zA-Z]+/g, "00000000-0000-4000-8000-000000000000"),
      })),
    );
}

describe("inventário: toda rota das ferramentas exige o módulo de plano [F1A]", () => {
  it("o router tem as rotas das tabelas, das regras de rescisão, do checklist de desligamento, das escalas, do contrato e da trilha", () => {
    const REGRAS = "/api/ferramentas/custo/regras-de-rescisao";
    const D = "/api/ferramentas/desligamento";
    const E = "/api/ferramentas/escala";
    const C = "/api/ferramentas/contrato";
    const T = "/api/ferramentas/trilha";
    const X = "00000000-0000-4000-8000-000000000000";
    expect(rotas().map((r) => `${r.metodo} ${r.caminho}`)).toEqual([
      `get ${URL}`,
      `post ${URL}`,
      `patch ${URL}/00000000-0000-4000-8000-000000000000`,
      `delete ${URL}/00000000-0000-4000-8000-000000000000`,
      `get ${REGRAS}`,
      `post ${REGRAS}`,
      `patch ${REGRAS}/00000000-0000-4000-8000-000000000000`,
      `delete ${REGRAS}/00000000-0000-4000-8000-000000000000`,
      `get ${D}/modelos`,
      `post ${D}/modelos`,
      `post ${D}/modelos/inicial`,
      `patch ${D}/modelos/${X}`,
      `delete ${D}/modelos/${X}`,
      `get ${D}/checklists`,
      `get ${D}/checklists/abertos`,
      `post ${D}/checklists`,
      `get ${D}/checklists/${X}`,
      `patch ${D}/checklists/${X}/itens/${X}`,
      `post ${D}/checklists/${X}/concluir`,
      `post ${D}/checklists/${X}/cancelar`,
      `get ${E}/padroes`,
      `post ${E}/padroes`,
      `post ${E}/padroes/iniciais`,
      `patch ${E}/padroes/${X}`,
      `get ${E}/regras`,
      `put ${E}/regras`,
      `get ${E}/pessoas`,
      `get ${E}/acesso`,
      `get ${E}/escalas`,
      `get ${E}/escalas/painel`,
      `post ${E}/escalas`,
      `get ${E}/escalas/${X}`,
      `post ${E}/escalas/${X}/gerar-de-novo`,
      `patch ${E}/escalas/${X}/celulas`,
      `post ${E}/escalas/${X}/pessoas`,
      `delete ${E}/escalas/${X}/pessoas/${X}`,
      `put ${E}/escalas/${X}/pessoas/${X}/saida`,
      `delete ${E}/escalas/${X}`,
      `get ${E}/escalas/${X}/conferencia`,
      `get ${E}/escalas/${X}/versoes`,
      `get ${E}/escalas/${X}/versoes/${X}`,
      `post ${E}/escalas/${X}/enviar`,
      `post ${E}/escalas/${X}/retirar-envio`,
      `post ${E}/escalas/${X}/aprovar`,
      `post ${E}/escalas/${X}/devolver`,
      `post ${E}/escalas/${X}/publicar`,
      `post ${E}/escalas/${X}/rascunho`,
      `post ${E}/escalas/${X}/duplicar`,
      `get ${E}/turnos`,
      `post ${E}/turnos`,
      `post ${E}/turnos/referencia`,
      `patch ${E}/turnos/${X}`,
      `get ${E}/folgas`,
      `put ${E}/folgas/${X}`,
      `delete ${E}/folgas/${X}`,
      `get ${E}/fichas`,
      `put ${E}/fichas/${X}`,
      `post ${E}/fichas/importacao/previa`,
      `post ${E}/fichas/importacao`,
      `get ${E}/jornada`,
      `put ${E}/jornada`,
      `get ${E}/cobertura`,
      `post ${E}/cobertura/faixas`,
      `patch ${E}/cobertura/faixas/${X}`,
      `patch ${E}/cobertura/minimos`,
      `get ${E}/escalas/${X}/cobertura`,
      `get ${C}/modelos-base`,
      `get ${C}/modelos`,
      `post ${C}/modelos`,
      `get ${C}/modelos/${X}`,
      `patch ${C}/modelos/${X}`,
      `post ${C}/modelos/${X}/arquivar`,
      `post ${C}/modelos/${X}/previa`,
      `get ${C}/pessoas`,
      `get ${C}/documentos`,
      `post ${C}/documentos`,
      `get ${C}/documentos/${X}`,
      `post ${C}/documentos/${X}/ciencia`,
      `get ${T}`,
      `post ${T}/${X}/adicionar`,
    ]);
  });

  it("sem contrato, nenhum papel abre nenhuma rota", async () => {
    await contratar(false);
    const abertas: string[] = [];
    for (const r of rotas()) {
      for (const papel of Object.keys(PAPEIS)) {
        const res = await request(app)[r.metodo](r.caminho).set(as(token[papel])).send({});
        if (res.status !== 403) abertas.push(`${papel} ${r.metodo} ${r.caminho}: ${res.status}`);
        if (ABREM.includes(papel)) expect(res.body.code, `${papel} ${r.metodo}`).toBe("MODULE_NOT_CONTRACTED");
      }
    }
    expect(abertas).toEqual([]);
  });

  it("com contrato, abre para Master, Dono e RH, e na escala para quem a tabela diz; os demais recebem 403", async () => {
    const erradas: string[] = [];
    for (const r of rotas()) {
      for (const papel of Object.keys(PAPEIS)) {
        const res = await request(app)[r.metodo](r.caminho).set(as(token[papel])).send({});
        const abriu = res.status !== 403 && res.status !== 401;
        if (abriu !== abre(papel, r)) erradas.push(`${papel} ${r.metodo} ${r.caminho}: ${res.status}`);
      }
    }
    expect(erradas).toEqual([]);
    expect(await tabelasDaOrg()).toEqual([]);
    expect(await prisma.terminationRuleSet.findMany({ where: { organizationId: ORG_ID } })).toEqual([]);
    // Os únicos POSTs que gravam sem corpo são o do modelo inicial e o dos padrões iniciais: um por papel que abre.
    const modelos = await prisma.checklistTemplate.findMany({ where: { organizationId: ORG_ID }, select: { name: true } });
    expect(modelos.map((m) => m.name)).toEqual(ABREM.map(() => "Modelo inicial — A VALIDAR JURIDICAMENTE"));
    expect(await prisma.checklistRun.findMany({ where: { organizationId: ORG_ID } })).toEqual([]);
    expect(await prisma.shiftPattern.count({ where: { organizationId: ORG_ID } })).toBe(ABREM.length * 4);
    expect(await prisma.scheduleRuleSet.findMany({ where: { organizationId: ORG_ID } })).toEqual([]);
    expect(await prisma.schedule.findMany({ where: { organizationId: ORG_ID } })).toEqual([]);
    expect(await prisma.docTemplate.findMany({ where: { organizationId: ORG_ID } })).toEqual([]);
    expect(await prisma.generatedDocument.findMany({ where: { organizationId: ORG_ID } })).toEqual([]);
    expect(await prisma.training.findMany({ where: { organizationId: ORG_ID, baseKey: { not: null } } })).toEqual([]);
  });

  it("o nível de cada rota: com um papel que só lê, as de leitura abrem e as que gravam dão 403; a escala pede também o poder", async () => {
    // Nenhum papel só lê as ferramentas hoje. Enquanto o teste roda, o SST ganha leitura na matriz que a guarda consulta.
    const linha = (matriz as Record<string, Record<string, string>>).sst;
    expect([linha.ferramenta_custo, linha.ferramenta_desligamento, linha.ferramenta_escala, linha.ferramenta_contrato, linha.ferramenta_trilha]).toEqual([
      "none",
      "none",
      "none",
      "none",
      "none",
    ]);
    linha.ferramenta_custo = "read";
    linha.ferramenta_desligamento = "read";
    linha.ferramenta_escala = "read";
    linha.ferramenta_contrato = "read";
    linha.ferramenta_trilha = "read";
    /* As leituras de documento gerado também exigem ler a folha, que o SST não lê: 403 mesmo com a matriz aberta. [B3] */
    const LEEM_A_FOLHA = /^\/api\/ferramentas\/contrato\/documentos/;
    try {
      const erradas: string[] = [];
      for (const r of rotas()) {
        const res = await request(app)[r.metodo](r.caminho).set(as(token.sst)).send({});
        const abriu = res.status !== 403 && res.status !== 401;
        if (abriu !== (r.metodo === "get" && r.naEscala === null && !LEEM_A_FOLHA.test(r.caminho))) erradas.push(`${r.metodo} ${r.caminho}: ${res.status}`);
        if (r.metodo === "get" && LEEM_A_FOLHA.test(r.caminho)) {
          expect(res.body.message, r.caminho).toBe("Só quem lê os dados da folha gera e lê contratos.");
        }
      }
      expect(erradas).toEqual([]);
    } finally {
      linha.ferramenta_custo = "none";
      linha.ferramenta_desligamento = "none";
      linha.ferramenta_escala = "none";
      linha.ferramenta_contrato = "none";
      linha.ferramenta_trilha = "none";
    }
    expect(await prisma.checklistTemplate.findMany({ where: { organizationId: ORG_ID } })).toEqual([]);
    expect(await prisma.shiftPattern.findMany({ where: { organizationId: ORG_ID } })).toEqual([]);
  });
});

describe("validação: recusa sem cortar e sem gravar [F1A]", () => {
  const encargo = (nome: string, percentual: number | null = 1) => ({ nome, percentual });
  const RUINS: [string, Record<string, unknown>][] = [
    ["FGTS acima de 100", { ...COMPLETA, fgtsPercentual: 101 }],
    ["percentual negativo", { ...COMPLETA, encargos: [encargo("X", -1)] }],
    ["fração acima de 1", { ...COMPLETA, provisoes: { ...COMPLETA.provisoes, feriasFracao: 1.5 } }],
    ["número em texto", { ...COMPLETA, fgtsPercentual: "8" }],
    ["campo desconhecido no topo", { ...COMPLETA, salario: 300000 }],
    ["campo desconhecido nas provisões", { ...COMPLETA, provisoes: { ...COMPLETA.provisoes, extra: 1 } }],
    ["campo desconhecido no encargo", { ...COMPLETA, encargos: [{ nome: "X", percentual: 1, base: "salario" }] }],
    ["campo que falta", { ...COMPLETA, fgtsPercentual: undefined }],
    ["sem versão", { ...COMPLETA, versao: undefined }],
    ["versão 2", { ...COMPLETA, versao: 2 }],
    ["31 encargos", { ...COMPLETA, encargos: Array.from({ length: 31 }, (_, i) => encargo(`E${i}`)) }],
    ["nome vazio", { ...COMPLETA, encargos: [encargo("   ")] }],
    ["nome com 81 caracteres", { ...COMPLETA, encargos: [encargo("a".repeat(81))] }],
    ["nome com caractere de controle", { ...COMPLETA, encargos: [encargo("RAT\u0007")] }],
    ["nome repetido", { ...COMPLETA, encargos: [encargo("Terceiros"), encargo(" TERCEIROS ")] }],
    ["acima de 8 KB", { ...COMPLETA, encargos: [encargo("X")], nota: "x".repeat(9000) }],
    ["encargosSobreProvisoes em texto", { ...COMPLETA, provisoes: { ...COMPLETA.provisoes, encargosSobreProvisoes: "sim" } }],
    ["lista no lugar do objeto", [] as unknown as Record<string, unknown>],
  ];

  it("cada caso dá 400 na criação e nada é gravado", async () => {
    const passaram: string[] = [];
    for (const [caso, aliquotas] of RUINS) {
      const res = await criar({ nome: caso, regime: "SIMPLES", vale_desde: "2026-01-01", aliquotas });
      if (res.status !== 400) passaram.push(`${caso}: ${res.status}`);
    }
    expect(passaram).toEqual([]);
    expect(await tabelasDaOrg()).toEqual([]);
  });

  it("o tamanho é conferido antes do resto, e a mensagem diz o limite", async () => {
    const res = await criar({ nome: "Grande", regime: "SIMPLES", vale_desde: "2026-01-01", aliquotas: RUINS.find(([c]) => c === "acima de 8 KB")![1] });
    expect(res.body.message).toMatch(/8 KB/);
  });

  it("fronteiras: 100% e fração 1 passam; 100,01% e 1,0001 são recusados sem gravar", async () => {
    const com = (campo: string, v: number) => {
      const t = structuredClone(COMPLETA) as Record<string, unknown> & { provisoes: Record<string, unknown> };
      if (campo === "encargo") t.encargos = [{ nome: "Patronal", percentual: v }];
      else if (campo in t.provisoes) t.provisoes[campo] = v;
      else t[campo] = v;
      return t;
    };
    const CAMPOS: [string, number, number][] = [
      ["encargo", 100, 100.01],
      ["fgtsPercentual", 100, 100.01],
      ["valeTransporteDescontoPercentual", 100, 100.01],
      ["decimoTerceiroFracao", 1, 1.0001],
      ["feriasFracao", 1, 1.0001],
      ["tercoFeriasFracao", 1, 1.0001],
    ];
    let dia = 1;
    for (const [campo, limite, acima] of CAMPOS) {
      const vale = `2026-01-${String(dia++).padStart(2, "0")}`;
      const antes = await tabelasDaOrg();
      const recusa = await criar({ nome: `${campo} acima`, regime: "SIMPLES", vale_desde: vale, aliquotas: com(campo, acima) });
      expect(recusa.status, `${campo} = ${acima}`).toBe(400);
      expect(await tabelasDaOrg(), `${campo} = ${acima} não grava`).toEqual(antes);

      const aceita = await criar({ nome: `${campo} no limite`, regime: "SIMPLES", vale_desde: vale, aliquotas: com(campo, limite) });
      expect(aceita.status, `${campo} = ${limite}`).toBe(201);
      const id = aceita.body.tabela.id;

      const gravada = (await prisma.costRateTable.findUniqueOrThrow({ where: { id } })).rates;
      const edita = await request(app).patch(`${URL}/${id}`).set(as(token.master)).send({ aliquotas: com(campo, acima) });
      expect(edita.status, `PATCH ${campo} = ${acima}`).toBe(400);
      expect((await prisma.costRateTable.findUniqueOrThrow({ where: { id } })).rates, `PATCH ${campo} não grava`).toEqual(gravada);
    }
  });

  it("nome da tabela com caractere de controle dá 400 e nada é gravado, no POST e no PATCH", async () => {
    for (const nome of ["Tabela\u0000", "Tab\u0007ela", "Tabela\u009f"]) {
      const res = await criar({ nome, regime: "SIMPLES", vale_desde: "2026-01-01" });
      expect(res.status, JSON.stringify(nome)).toBe(400);
    }
    expect(await tabelasDaOrg()).toEqual([]);
    const { body } = await criar({ nome: "Limpa", regime: "SIMPLES", vale_desde: "2026-01-01" });
    for (const nome of ["Suja\u0000", "Su\u001bja"]) {
      const res = await request(app).patch(`${URL}/${body.tabela.id}`).set(as(token.master)).send({ nome });
      expect(res.status, JSON.stringify(nome)).toBe(400);
    }
    expect((await tabelasDaOrg()).map((t) => t.name)).toEqual(["Limpa"]);
  });

  it("o campo que falta é nomeado na mensagem", async () => {
    const res = await criar({ nome: "Falta", regime: "SIMPLES", vale_desde: "2026-01-01", aliquotas: { ...COMPLETA, fgtsPercentual: undefined } });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe("Falta o campo fgtsPercentual em alíquotas.");
  });

  it("cada caso dá 400 na edição e a tabela continua como estava", async () => {
    const { body } = await criar({ nome: "Base", regime: "SIMPLES", vale_desde: "2026-01-01", aliquotas: COMPLETA });
    const passaram: string[] = [];
    for (const [caso, aliquotas] of RUINS) {
      const res = await request(app).patch(`${URL}/${body.tabela.id}`).set(as(token.master)).send({ aliquotas });
      if (res.status !== 400) passaram.push(`${caso}: ${res.status}`);
    }
    expect(passaram).toEqual([]);
    const [salva] = await tabelasDaOrg();
    expect(salva.rates).toEqual(COMPLETA);
  });

  it("nome, regime e data inválidos dão 400; o regime não muda depois de criado", async () => {
    for (const body of [
      { nome: "  ", regime: "SIMPLES", vale_desde: "2026-01-01" },
      { nome: "x".repeat(121), regime: "SIMPLES", vale_desde: "2026-01-01" },
      { nome: "T", regime: "MEI", vale_desde: "2026-01-01" },
      { nome: "T", regime: "SIMPLES", vale_desde: "2026-02-30" },
      { nome: "T", regime: "SIMPLES", vale_desde: "01/01/2026" },
    ]) {
      expect((await criar(body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(await tabelasDaOrg()).toEqual([]);
    const { body } = await criar({ nome: "T", regime: "SIMPLES", vale_desde: "2026-01-01" });
    const res = await request(app).patch(`${URL}/${body.tabela.id}`).set(as(token.master)).send({ regime: "REAL" });
    expect(res.status).toBe(400);
    expect((await tabelasDaOrg())[0].regime).toBe("SIMPLES");
  });

  it("sem alíquotas, a tabela nasce vazia", async () => {
    const res = await criar({ nome: "Nova", regime: "PRESUMIDO", vale_desde: "2026-01-01" });
    expect(res.status).toBe(201);
    expect(res.body.tabela.aliquotas).toEqual(TABELA_VAZIA);
  });

  it("o cadastro repetido no mesmo dia e regime dá 409", async () => {
    expect((await criar({ nome: "A", regime: "REAL", vale_desde: "2026-03-01" })).status).toBe(201);
    const res = await criar({ nome: "B", regime: "REAL", vale_desde: "2026-03-01" });
    expect(res.status).toBe(409);
    expect((await criar({ nome: "C", regime: "SIMPLES", vale_desde: "2026-03-01" })).status).toBe(201);
    expect(await tabelasDaOrg()).toHaveLength(2);
  });
});

describe("a empresa é a do ator [F1A]", () => {
  it("a tabela de outra empresa não aparece, não muda e não se apaga", async () => {
    const alheia = await prisma.costRateTable.create({
      data: {
        organizationId: outraOrg,
        name: "Alheia",
        regime: "SIMPLES",
        validFrom: new Date("2020-01-01T00:00:00Z"),
        rates: COMPLETA as unknown as Prisma.InputJsonValue,
        createdById: masterId,
      },
    });
    expect((await listar()).body.tabelas.map((t: { id: string }) => t.id)).not.toContain(alheia.id);
    const editar = await request(app).patch(`${URL}/${alheia.id}`).set(as(token.master)).send({ nome: "Minha" });
    expect(editar.status).toBe(404);
    const apagar = await request(app).delete(`${URL}/${alheia.id}`).set(as(token.master));
    expect(apagar.status).toBe(404);
    const depois = await prisma.costRateTable.findUnique({ where: { id: alheia.id } });
    expect(depois?.name).toBe("Alheia");
  });

  it("a tabela criada é da empresa de quem cria, mesmo mandando outra", async () => {
    const res = await criar({ nome: "Minha", regime: "SIMPLES", vale_desde: "2026-01-01", organizationId: outraOrg });
    expect(res.status).toBe(201);
    const salva = await prisma.costRateTable.findUniqueOrThrow({ where: { id: res.body.tabela.id } });
    expect(salva.organizationId).toBe(ORG_ID);
  });
});

describe("vigência pelo dia de São Paulo [F1A]", () => {
  const vigentes = async (quem: string) =>
    ((await listar(quem)).body.tabelas as { nome: string; vigente: boolean }[]).filter((t) => t.vigente).map((t) => t.nome);

  it("na virada do dia vale o dia de São Paulo, não o de UTC", async () => {
    await criar({ nome: "Antiga", regime: "REAL", vale_desde: "2026-12-30" });
    await criar({ nome: "Ano novo", regime: "REAL", vale_desde: "2027-01-01" });

    vi.useFakeTimers({ toFake: ["Date"] });
    // 01/01 às 02:59 UTC é 31/12 às 23:59 em São Paulo.
    vi.setSystemTime(new Date("2027-01-01T02:59:00Z"));
    const antes = await entrar("teste.master");
    expect((await listar(antes)).body.hoje).toBe("2026-12-31");
    expect(await vigentes(antes)).toEqual(["Antiga"]);

    vi.setSystemTime(new Date("2027-01-01T03:00:00Z"));
    const depois = await entrar("teste.master");
    expect((await listar(depois)).body.hoje).toBe("2027-01-01");
    expect(await vigentes(depois)).toEqual(["Ano novo"]);
  });

  it("vale a de data mais recente até hoje, uma por regime; a futura espera", async () => {
    await criar({ nome: "Simples velha", regime: "SIMPLES", vale_desde: "2020-01-01" });
    await criar({ nome: "Simples atual", regime: "SIMPLES", vale_desde: "2021-01-01" });
    await criar({ nome: "Simples futura", regime: "SIMPLES", vale_desde: "2999-01-01" });
    await criar({ nome: "Real", regime: "REAL", vale_desde: "2020-06-01" });
    expect((await vigentes(token.master)).sort()).toEqual(["Real", "Simples atual"]);
  });

  it("apagar a vigente faz valer a anterior; sem anterior, nenhuma vale", async () => {
    const velha = (await criar({ nome: "Velha", regime: "PRESUMIDO", vale_desde: "2020-01-01" })).body.tabela.id;
    const atual = (await criar({ nome: "Atual", regime: "PRESUMIDO", vale_desde: "2021-01-01" })).body.tabela.id;
    await criar({ nome: "Futura", regime: "PRESUMIDO", vale_desde: "2999-01-01" });
    expect(await vigentes(token.master)).toEqual(["Atual"]);

    expect((await request(app).delete(`${URL}/${atual}`).set(as(token.master))).status).toBe(200);
    expect(await vigentes(token.master)).toEqual(["Velha"]);

    expect((await request(app).delete(`${URL}/${velha}`).set(as(token.master))).status).toBe(200);
    expect(await vigentes(token.master)).toEqual([]);
  });
});

describe("auditoria e salário [F1A]", () => {
  const eventos = (id: string) =>
    prisma.auditEvent.findMany({ where: { entityType: "CostRateTable", entityId: id }, orderBy: { createdAt: "asc" } });

  it("criar, editar e apagar gravam as alíquotas de antes e de depois", async () => {
    const id = (await criar({ nome: "Aud", regime: "SIMPLES", vale_desde: "2026-01-01" })).body.tabela.id;
    await request(app).patch(`${URL}/${id}`).set(as(token.master)).send({ aliquotas: COMPLETA });
    await request(app).delete(`${URL}/${id}`).set(as(token.master));
    const [criado, editado, apagado] = await eventos(id);
    expect(criado.action).toBe("COST_TABLE_CREATED");
    expect((criado.after as { aliquotas: unknown }).aliquotas).toEqual(TABELA_VAZIA);
    expect(editado.action).toBe("COST_TABLE_UPDATED");
    expect((editado.before as { aliquotas: unknown }).aliquotas).toEqual(TABELA_VAZIA);
    expect((editado.after as { aliquotas: unknown }).aliquotas).toEqual(COMPLETA);
    expect(apagado.action).toBe("COST_TABLE_DELETED");
    expect((apagado.before as { aliquotas: unknown }).aliquotas).toEqual(COMPLETA);
    for (const e of [criado, editado, apagado]) expect(e.organizationId).toBe(ORG_ID);
  });

  it("editar só o nome guarda as alíquotas iguais no antes e no depois", async () => {
    const id = (await criar({ nome: "N1", regime: "SIMPLES", vale_desde: "2026-01-01", aliquotas: COMPLETA })).body.tabela.id;
    await request(app).patch(`${URL}/${id}`).set(as(token.master)).send({ nome: "N2" });
    const editado = (await eventos(id))[1];
    expect(editado.before).toMatchObject({ nome: "N1", aliquotas: COMPLETA });
    expect(editado.after).toMatchObject({ nome: "N2", aliquotas: COMPLETA });
  });

  it("um salário mandado junto não fica gravado em lugar nenhum", async () => {
    const SALARIO = 987654;
    const res = await criar({ nome: "S", regime: "SIMPLES", vale_desde: "2026-01-01", salario: SALARIO, aliquotas: COMPLETA });
    expect(res.status).toBe(201);
    await request(app).patch(`${URL}/${res.body.tabela.id}`).set(as(token.master)).send({ salario: SALARIO, nome: "S2" });
    const gravado = JSON.stringify([await tabelasDaOrg(), await eventos(res.body.tabela.id), (await listar()).body]);
    expect(gravado).not.toContain(String(SALARIO));
    expect(gravado.toLowerCase()).not.toContain("salario");
  });

  it("o banco da ferramenta não tem coluna de salário", () => {
    const modelos = Prisma.dmmf.datamodel.models.filter((m) => ["CostRateTable", "OrganizationModule"].includes(m.name));
    expect(modelos).toHaveLength(2);
    const campos = modelos.flatMap((m) => m.fields.map((f) => f.name));
    expect(campos.filter((c) => /sal[aá]ri|salary|wage|pay/i.test(c))).toEqual([]);
  });
});
