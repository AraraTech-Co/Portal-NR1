import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Express } from "express";
import request from "supertest";
import { Prisma } from "@prisma/client";
import { createApp } from "../../src/app";
import prisma from "../../src/model/prisma";
import { REGRAS_VAZIAS } from "../../src/helper/regras-de-rescisao";

/**
 * Regras da simulação de rescisão (ferramentas de RH, fase 1A-2): a
 * validação que recusa sem gravar, com as fronteiras; a empresa do ator; a
 * vigência pelo dia de São Paulo; a auditoria. O inventário das rotas (403
 * sem contrato e para o Gerente geral) está em `tabela-de-custo.test.ts`,
 * lido do mesmo router. [F1A-2]
 *
 * Exige a organização do `scripts/seed-teste-org.ts`.
 */
const ORG_ID = "aaaaaaaa-0001-4000-8000-000000000001";
const SENHA = "teste1234";
const MODULO = "ferramenta_custo";
const URL = "/api/ferramentas/custo/regras-de-rescisao";
const as = (t: string) => ({ Authorization: `Bearer ${t}` });

const TIPO = {
  chave: "sem_justa",
  nome: "Dispensa X",
  avisoIndenizadoFracao: 1,
  avisoProjetaTempo: true,
  decimoTerceiroProporcional: true,
  feriasProporcionais: true,
  feriasVencidas: true,
  multaFgtsPercentual: 40,
};
const COMPLETAS = {
  versao: 1,
  diasDoMes: 30,
  diasMinimosParaAvo: 15,
  avisoPrevio: { diasBase: 30, diasPorAnoCompleto: 3, diasMaximo: 90 },
  tipos: [TIPO],
};

let app: Express;
let token: string;
let masterId: string;
let outraOrg: string;

const daOrg = () => prisma.terminationRuleSet.findMany({ where: { organizationId: ORG_ID }, orderBy: { createdAt: "asc" } });
const criar = (body: Record<string, unknown>) => request(app).post(URL).set(as(token)).send(body);
const editar = (id: string, body: Record<string, unknown>) => request(app).patch(`${URL}/${id}`).set(as(token)).send(body);
const listar = (t = token) => request(app).get(URL).set(as(t));

async function entrar(login: string) {
  const res = await request(app).post("/api/auth").send({ login, password: SENHA });
  expect(res.status, `login de ${login}`).toBe(200);
  return res.body.token as string;
}

async function limpar() {
  const ids = (
    await prisma.terminationRuleSet.findMany({ where: { organizationId: { in: [ORG_ID, outraOrg] } }, select: { id: true } })
  ).map((t) => t.id);
  await prisma.auditEvent.deleteMany({ where: { entityType: "TerminationRuleSet", entityId: { in: ids } } });
  await prisma.terminationRuleSet.deleteMany({ where: { organizationId: { in: [ORG_ID, outraOrg] } } });
}

beforeAll(async () => {
  app = createApp();
  token = await entrar("teste.master");
  masterId = (await prisma.user.findFirstOrThrow({ where: { login: "teste.master" } })).id;
  outraOrg = (await prisma.organization.create({ data: { name: `Outra F1A-2 ${Date.now()}` } })).id;
  await prisma.organizationModule.upsert({
    where: { organizationId_moduleId: { organizationId: ORG_ID, moduleId: MODULO } },
    create: { organizationId: ORG_ID, moduleId: MODULO, enabledById: masterId },
    update: {},
  });
  await limpar();
});

afterEach(async () => {
  vi.useRealTimers();
  await limpar();
});

afterAll(async () => {
  await limpar();
  await prisma.organizationModule.deleteMany({ where: { organizationId: ORG_ID, moduleId: MODULO } });
  await prisma.organization.delete({ where: { id: outraOrg } });
});

/** As regras completas com uma troca num caminho (`a.b` ou `tipos.0.c`); `undefined` apaga o campo. */
function com(caminho: string, valor: unknown): Record<string, unknown> {
  const r = structuredClone(COMPLETAS) as unknown as Record<string, unknown>;
  const partes = caminho.split(".");
  let alvo = r as Record<string, unknown>;
  for (const p of partes.slice(0, -1)) alvo = alvo[p] as Record<string, unknown>;
  const ultima = partes[partes.length - 1];
  if (valor === undefined) delete alvo[ultima];
  else alvo[ultima] = valor;
  return r;
}

describe("validação: fronteiras, recusa sem gravar, no POST e no PATCH [F1A-2]", () => {
  const FRONTEIRAS: [string, number, number][] = [
    ["diasDoMes", 31, 32],
    ["diasMinimosParaAvo", 31, 32],
    ["avisoPrevio.diasBase", 365, 366],
    ["avisoPrevio.diasPorAnoCompleto", 365, 366],
    ["avisoPrevio.diasMaximo", 365, 366],
    ["tipos.0.avisoIndenizadoFracao", 1, 1.0001],
    ["tipos.0.multaFgtsPercentual", 100, 100.01],
  ];

  it("no limite passa; acima é recusado e nada é gravado", async () => {
    let dia = 1;
    for (const [campo, limite, acima] of FRONTEIRAS) {
      const vale = `2026-01-${String(dia++).padStart(2, "0")}`;
      const antes = await daOrg();
      const recusa = await criar({ nome: `${campo} acima`, vale_desde: vale, regras: com(campo, acima) });
      expect(recusa.status, `${campo} = ${acima}`).toBe(400);
      expect(await daOrg(), `${campo} = ${acima} não grava`).toEqual(antes);

      const aceita = await criar({ nome: `${campo} no limite`, vale_desde: vale, regras: com(campo, limite) });
      expect(aceita.status, `${campo} = ${limite}`).toBe(201);
      const id = aceita.body.regras.id;
      const gravadas = (await prisma.terminationRuleSet.findUniqueOrThrow({ where: { id } })).rules;
      expect((await editar(id, { regras: com(campo, acima) })).status, `PATCH ${campo} = ${acima}`).toBe(400);
      expect((await prisma.terminationRuleSet.findUniqueOrThrow({ where: { id } })).rules, `PATCH ${campo}`).toEqual(gravadas);
    }
  });

  const RUINS: [string, unknown][] = [
    ["diasDoMes 0", com("diasDoMes", 0)],
    ["diasDoMes fracionário", com("diasDoMes", 30.5)],
    ["diasMinimosParaAvo 0", com("diasMinimosParaAvo", 0)],
    ["aviso negativo", com("avisoPrevio.diasBase", -1)],
    ["aviso fracionário", com("avisoPrevio.diasPorAnoCompleto", 2.5)],
    ["fração negativa", com("tipos.0.avisoIndenizadoFracao", -0.1)],
    ["multa em texto", com("tipos.0.multaFgtsPercentual", "40")],
    ["avisoProjetaTempo null", com("tipos.0.avisoProjetaTempo", null)],
    ["decimoTerceiroProporcional null", com("tipos.0.decimoTerceiroProporcional", null)],
    ["feriasProporcionais null", com("tipos.0.feriasProporcionais", null)],
    ["feriasVencidas null", com("tipos.0.feriasVencidas", null)],
    ["booleano em texto", com("tipos.0.feriasVencidas", "sim")],
    ["chave com maiúscula", com("tipos.0.chave", "Sem_justa")],
    ["chave com hífen", com("tipos.0.chave", "sem-justa")],
    ["chave vazia", com("tipos.0.chave", "")],
    ["chave com 41 caracteres", com("tipos.0.chave", "a".repeat(41))],
    ["chave com caractere de controle", com("tipos.0.chave", "sem\u0000justa")],
    ["nome vazio", com("tipos.0.nome", "  ")],
    ["nome com 81 caracteres", com("tipos.0.nome", "a".repeat(81))],
    ["nome com caractere de controle", com("tipos.0.nome", "Dispensa\u0007")],
    ["chave repetida", { ...COMPLETAS, tipos: [TIPO, { ...TIPO, nome: "Outro" }] }],
    ["nome repetido", { ...COMPLETAS, tipos: [TIPO, { ...TIPO, chave: "outro", nome: " DISPENSA x " }] }],
    ["21 tipos", { ...COMPLETAS, tipos: Array.from({ length: 21 }, (_, i) => ({ ...TIPO, chave: `t${i}`, nome: `T${i}` })) }],
    ["campo desconhecido no topo", com("salario", 300000)],
    ["campo desconhecido no aviso", com("avisoPrevio.extra", 1)],
    ["campo desconhecido no tipo", com("tipos.0.saldoFgts", 1000)],
    ["campo que falta", com("diasDoMes", undefined)],
    ["booleano que falta", com("tipos.0.feriasVencidas", undefined)],
    ["sem versão", com("versao", undefined)],
    ["versão 2", com("versao", 2)],
    ["acima de 8 KB", { ...COMPLETAS, nota: "x".repeat(9000) }],
    ["lista no lugar do objeto", []],
    ["tipos não é lista", com("tipos", {})],
  ];

  it("cada caso ruim dá 400 e nada é gravado, no POST e no PATCH", async () => {
    const passaram: string[] = [];
    for (const [caso, regras] of RUINS) {
      const res = await criar({ nome: caso, vale_desde: "2026-01-01", regras });
      if (res.status !== 400) passaram.push(`POST ${caso}: ${res.status}`);
    }
    expect(await daOrg()).toEqual([]);
    const { body } = await criar({ nome: "Base", vale_desde: "2026-01-01", regras: COMPLETAS });
    for (const [caso, regras] of RUINS) {
      const res = await editar(body.regras.id, { regras });
      if (res.status !== 400) passaram.push(`PATCH ${caso}: ${res.status}`);
    }
    expect(passaram).toEqual([]);
    const [salvas] = await daOrg();
    expect(salvas.rules).toEqual(COMPLETAS);
  });

  it("as mensagens dizem o campo e o limite", async () => {
    const msg = async (regras: unknown) => (await criar({ nome: "M", vale_desde: "2026-01-01", regras })).body.message;
    expect(await msg(com("diasDoMes", undefined))).toBe("Falta o campo diasDoMes em regras.");
    expect(await msg(com("tipos.0.avisoProjetaTempo", null))).toBe("avisoProjetaTempo do tipo 1 precisa ser verdadeiro ou falso.");
    expect(await msg({ ...COMPLETAS, nota: "x".repeat(9000) })).toMatch(/8 KB/);
    expect(await msg({ ...COMPLETAS, tipos: [TIPO, { ...TIPO, nome: "Outro" }] })).toBe("Chave de tipo repetida: sem_justa.");
  });

  it("sem regras, nascem vazias; a lista de tipos pode começar vazia", async () => {
    const res = await criar({ nome: "Nova", vale_desde: "2026-01-01" });
    expect(res.status).toBe(201);
    expect(res.body.regras.regras).toEqual(REGRAS_VAZIAS);
    expect((await editar(res.body.regras.id, { regras: { ...COMPLETAS, tipos: [] } })).status).toBe(200);
  });

  it("nome das regras e data: 400 sem gravar, no POST e no PATCH", async () => {
    for (const body of [
      { nome: "  ", vale_desde: "2026-01-01" },
      { nome: "x".repeat(121), vale_desde: "2026-01-01" },
      { nome: "Regras\u0000", vale_desde: "2026-01-01" },
      { nome: "Re\u001bgras", vale_desde: "2026-01-01" },
      { nome: "R", vale_desde: "2026-02-30" },
      { nome: "R", vale_desde: "2026-13-01" },
      { nome: "R", vale_desde: "2026-00-10" },
    ]) {
      expect((await criar(body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(await daOrg()).toEqual([]);
    const { body } = await criar({ nome: "Limpa", vale_desde: "2026-01-01" });
    for (const nome of ["Suja\u0000", "Su\u0007ja", ""]) {
      expect((await editar(body.regras.id, { nome })).status, JSON.stringify(nome)).toBe(400);
    }
    expect((await editar(body.regras.id, { vale_desde: "01/01/2026" })).status).toBe(400);
    expect((await daOrg()).map((t) => [t.name, t.validFrom.toISOString().slice(0, 10)])).toEqual([["Limpa", "2026-01-01"]]);
  });

  it("o cadastro repetido no mesmo dia dá 409", async () => {
    expect((await criar({ nome: "A", vale_desde: "2026-03-01" })).status).toBe(201);
    expect((await criar({ nome: "B", vale_desde: "2026-03-01" })).status).toBe(409);
    expect(await daOrg()).toHaveLength(1);
  });
});

describe("a empresa é a do ator [F1A-2]", () => {
  it("as regras de outra empresa não aparecem, não mudam e não se apagam", async () => {
    const alheia = await prisma.terminationRuleSet.create({
      data: {
        organizationId: outraOrg,
        name: "Alheia",
        validFrom: new Date("2020-01-01T00:00:00Z"),
        rules: COMPLETAS as unknown as Prisma.InputJsonValue,
        createdById: masterId,
      },
    });
    expect((await listar()).body.regras.map((t: { id: string }) => t.id)).not.toContain(alheia.id);
    expect((await editar(alheia.id, { nome: "Minha" })).status).toBe(404);
    expect((await request(app).delete(`${URL}/${alheia.id}`).set(as(token))).status).toBe(404);
    expect((await prisma.terminationRuleSet.findUnique({ where: { id: alheia.id } }))?.name).toBe("Alheia");
  });

  it("as regras criadas são da empresa de quem cria, mesmo mandando outra", async () => {
    const res = await criar({ nome: "Minha", vale_desde: "2026-01-01", organizationId: outraOrg });
    expect(res.status).toBe(201);
    expect((await prisma.terminationRuleSet.findUniqueOrThrow({ where: { id: res.body.regras.id } })).organizationId).toBe(ORG_ID);
  });
});

describe("vigência pelo dia de São Paulo [F1A-2]", () => {
  const vigentes = async (t = token) =>
    ((await listar(t)).body.regras as { nome: string; vigente: boolean }[]).filter((r) => r.vigente).map((r) => r.nome);

  it("na virada do dia vale o dia de São Paulo, não o de UTC", async () => {
    await criar({ nome: "Antiga", vale_desde: "2026-12-30" });
    await criar({ nome: "Ano novo", vale_desde: "2027-01-01" });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-01-01T02:59:00Z"));
    const antes = await entrar("teste.master");
    expect((await listar(antes)).body.hoje).toBe("2026-12-31");
    expect(await vigentes(antes)).toEqual(["Antiga"]);
    vi.setSystemTime(new Date("2027-01-01T03:00:00Z"));
    const depois = await entrar("teste.master");
    expect(await vigentes(depois)).toEqual(["Ano novo"]);
  });

  it("apagar a vigente faz valer a anterior; sem anterior, nenhuma vale; a futura espera", async () => {
    const velha = (await criar({ nome: "Velha", vale_desde: "2020-01-01" })).body.regras.id;
    const atual = (await criar({ nome: "Atual", vale_desde: "2021-01-01" })).body.regras.id;
    await criar({ nome: "Futura", vale_desde: "2999-01-01" });
    expect(await vigentes()).toEqual(["Atual"]);
    expect((await request(app).delete(`${URL}/${atual}`).set(as(token))).status).toBe(200);
    expect(await vigentes()).toEqual(["Velha"]);
    expect((await request(app).delete(`${URL}/${velha}`).set(as(token))).status).toBe(200);
    expect(await vigentes()).toEqual([]);
  });
});

describe("auditoria e salário [F1A-2]", () => {
  const eventos = (id: string) =>
    prisma.auditEvent.findMany({ where: { entityType: "TerminationRuleSet", entityId: id }, orderBy: { createdAt: "asc" } });

  it("criar, editar e apagar gravam as regras de antes e de depois", async () => {
    const id = (await criar({ nome: "Aud", vale_desde: "2026-01-01" })).body.regras.id;
    await editar(id, { regras: COMPLETAS });
    await editar(id, { nome: "Aud 2" });
    await request(app).delete(`${URL}/${id}`).set(as(token));
    const [criado, editado, renomeado, apagado] = await eventos(id);
    expect(criado.action).toBe("TERMINATION_RULES_CREATED");
    expect((criado.after as { regras: unknown }).regras).toEqual(REGRAS_VAZIAS);
    expect(editado.action).toBe("TERMINATION_RULES_UPDATED");
    expect((editado.before as { regras: unknown }).regras).toEqual(REGRAS_VAZIAS);
    expect((editado.after as { regras: unknown }).regras).toEqual(COMPLETAS);
    expect(renomeado.before).toMatchObject({ nome: "Aud", regras: COMPLETAS });
    expect(renomeado.after).toMatchObject({ nome: "Aud 2", regras: COMPLETAS });
    expect(apagado.action).toBe("TERMINATION_RULES_DELETED");
    expect((apagado.before as { regras: unknown }).regras).toEqual(COMPLETAS);
  });

  it("salário, saldo do FGTS ou resultado mandados junto não ficam gravados", async () => {
    const res = await criar({ nome: "S", vale_desde: "2026-01-01", regras: COMPLETAS, salario: 987654, saldo_fgts: 876543, total: 765432 });
    expect(res.status).toBe(201);
    await editar(res.body.regras.id, { nome: "S2", salario: 987654, saldo_fgts: 876543, total: 765432 });
    const gravado = JSON.stringify([await daOrg(), await eventos(res.body.regras.id), (await listar()).body]);
    for (const v of ["987654", "876543", "765432", "salario", "saldo_fgts"]) expect(gravado).not.toContain(v);
  });

  it("o banco das regras não tem coluna de salário", () => {
    const modelo = Prisma.dmmf.datamodel.models.find((m) => m.name === "TerminationRuleSet");
    expect(modelo).toBeDefined();
    expect(modelo!.fields.map((f) => f.name).filter((c) => /sal[aá]ri|salary|wage|pay|fgts/i.test(c))).toEqual([]);
  });
});
