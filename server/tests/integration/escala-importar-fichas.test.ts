import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Express } from "express";
import request from "supertest";
import { createApp } from "../../src/app";
import prisma from "../../src/model/prisma";

/**
 * Escala 5x2-6, importar a ficha de escala por planilha, pelas rotas de
 * verdade. A prévia não grava; a gravação preenche só o vazio da ficha, só
 * das pessoas marcadas, e nem uma gravação concorrente a faz sobrescrever o
 * Portal. Divergência e revisão nunca gravam. A auditoria não leva o texto da
 * restrição. Dados fictícios. [5x2-6]
 *
 * Exige a organização do `scripts/seed-teste-org.ts`. Filiais, pessoas,
 * turnos e fichas são criados aqui e apagados no fim.
 */
const ORG_ID = "aaaaaaaa-0001-4000-8000-000000000001";
const SENHA = "teste1234";
const MODULO = "ferramenta_escala";
const E = "/api/ferramentas/escala/fichas/importacao";
const as = (t: string) => ({ Authorization: `Bearer ${t}` });

let app: Express;
const token: Record<string, string> = {};
let masterId: string;
let outraOrg: string;
let contratoAntes = false;
const criados = { usuarios: [] as string[], filiais: [] as string[] };
const m = {} as { f1: string; f2: string; fora: string; t1: string; t2: string; ana: string; beto: string; caio: string; dora: string; eva: string; gil: string };

const SUFIXO = Date.now().toString().slice(-5);
const mat = (n: number) => `${SUFIXO}${n}`;
const RESTRICAO = "Não fecha a loja às terças";

async function entrar(login: string) {
  const res = await request(app).post("/api/auth").send({ login, password: SENHA });
  expect(res.status, `login de ${login}`).toBe(200);
  return res.body.token as string;
}

async function filial(org: string, nome: string, payrollCode: string | null) {
  const f = await prisma.establishment.create({ data: { organizationId: org, name: `${nome} ${SUFIXO}`, payrollCode } });
  criados.filiais.push(f.id);
  return f.id;
}

async function pessoa(org: string, filialId: string, nome: string, registration: string, dismissedAt: Date | null = null) {
  const u = await prisma.user.create({ data: { login: `imp.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`, name: nome, passwordHash: "x" } });
  criados.usuarios.push(u.id);
  return (await prisma.employeeProfile.create({ data: { organizationId: org, userId: u.id, establishmentId: filialId, registration, dismissedAt } })).id;
}

const turno = async (org: string, filialId: string, name: string) =>
  (await prisma.shiftDefinition.create({ data: { organizationId: org, establishmentId: filialId, name, start: "08:00", end: "17:24", breakMinutes: 60, createdById: masterId } })).id;

const vazia = { matricula: "", nome: "", codigo_empresa: "", carga: "", turno: "", folga: "", grupo: "", restricoes: "" };
const PLANILHA = () => [
  { ...vazia, linha: 2, matricula: `0${mat(1)}`, nome: "ANA IMPORTA", carga: "42", turno: "T1 abertura", folga: "Quinta", grupo: "A" },
  { ...vazia, linha: 3, matricula: mat(2), nome: "Beto Importa", carga: "44", turno: "T1 abertura", restricoes: RESTRICAO },
  { ...vazia, linha: 4, matricula: mat(3), nome: "Caio Importa", carga: "42" },
  { ...vazia, linha: 5, matricula: mat(9), nome: "Ninguém", carga: "42" },
  { ...vazia, linha: 6, matricula: mat(4), carga: "42" },
  { ...vazia, linha: 7, matricula: mat(6), carga: "40" },
  { ...vazia, linha: 8, matricula: mat(6), carga: "42" },
  { ...vazia, linha: 9, matricula: mat(7), codigo_empresa: "0999", carga: "42" },
  { ...vazia, linha: 10, matricula: mat(5), nome: "Fabi Importa", carga: "42" },
];

const previa = (corpo: unknown, quem = "rh") => request(app).post(`${E}/previa`).set(as(token[quem]!)).send(corpo as object);
const importar = (corpo: unknown, quem = "rh") => request(app).post(E).set(as(token[quem]!)).send(corpo as object);
const ficha = (id: string) => prisma.scheduleProfile.findUnique({ where: { profileId: id } });
const fichas = () => prisma.scheduleProfile.findMany({ where: { profileId: { in: [m.ana, m.beto, m.caio, m.dora, m.eva, m.gil] } }, orderBy: { profileId: "asc" } });

beforeAll(async () => {
  app = createApp();
  for (const [papel, login] of Object.entries({ master: "teste.master", rh: "teste.rh", owner: "teste.owner", sst: "teste.sst", colaborador: "teste.colaborador" })) {
    token[papel] = await entrar(login);
  }
  masterId = (await prisma.user.findFirstOrThrow({ where: { login: "teste.master" } })).id;
  contratoAntes = (await prisma.organizationModule.count({ where: { organizationId: ORG_ID, moduleId: MODULO } })) > 0;
  await prisma.organizationModule.upsert({
    where: { organizationId_moduleId: { organizationId: ORG_ID, moduleId: MODULO } },
    create: { organizationId: ORG_ID, moduleId: MODULO, enabledById: masterId },
    update: {},
  });
  outraOrg = (await prisma.organization.create({ data: { name: `Outra importação ${SUFIXO}` } })).id;

  m.f1 = await filial(ORG_ID, "Importa Loja 1", "0683");
  m.f2 = await filial(ORG_ID, "Importa Loja 2", "0684");
  m.fora = await filial(outraOrg, "Importa Fora", "0683");
  m.t1 = await turno(ORG_ID, m.f1, "T1 abertura");
  m.t2 = await turno(ORG_ID, m.f1, "T2 intermediário");
  m.ana = await pessoa(ORG_ID, m.f1, "Ana Importa", mat(1));
  m.beto = await pessoa(ORG_ID, m.f1, "Beto Importa", mat(2));
  m.caio = await pessoa(ORG_ID, m.f2, "Caio Importa", mat(3));
  m.dora = await pessoa(ORG_ID, m.f1, "Dora Importa", mat(4), new Date("2026-11-01T00:00:00Z"));
  m.gil = await pessoa(ORG_ID, m.f1, "Gil Importa", mat(7));
  m.eva = await pessoa(outraOrg, m.fora, "Ana Importa", mat(1));
  /* Só em outra empresa: não pode aparecer nem como transferência. */
  await pessoa(outraOrg, m.fora, "Fabi Importa", mat(5));
  await prisma.scheduleProfile.create({ data: { organizationId: ORG_ID, profileId: m.beto, weeklyMinutes: 2520, shiftId: m.t1, createdById: masterId } });
});

afterAll(async () => {
  vi.restoreAllMocks();
  const ids = (await prisma.scheduleProfile.findMany({ where: { profile: { userId: { in: criados.usuarios } } }, select: { id: true } })).map((x) => x.id);
  await prisma.auditEvent.deleteMany({ where: { entityId: { in: ids } } });
  if (!contratoAntes) await prisma.organizationModule.deleteMany({ where: { organizationId: ORG_ID, moduleId: MODULO } });
  await prisma.scheduleProfile.deleteMany({ where: { id: { in: ids } } });
  await prisma.shiftDefinition.deleteMany({ where: { establishmentId: { in: criados.filiais } } });
  await prisma.employeeProfile.deleteMany({ where: { userId: { in: criados.usuarios } } });
  await prisma.establishment.deleteMany({ where: { id: { in: criados.filiais } } });
  await prisma.user.deleteMany({ where: { id: { in: criados.usuarios } } });
  await prisma.organization.delete({ where: { id: outraOrg } });
});

describe("quem importa [5x2-6]", () => {
  it("SST e colaborador não conferem nem gravam; filial de outra empresa é 404", async () => {
    const antes = await fichas();
    for (const quem of ["sst", "colaborador"]) {
      expect((await previa({ filial: m.f1, linhas: PLANILHA() }, quem)).status, quem).toBe(403);
      expect((await importar({ filial: m.f1, linhas: PLANILHA(), pessoas: [m.ana] }, quem)).status, quem).toBe(403);
    }
    expect((await previa({ filial: m.fora, linhas: PLANILHA() })).status).toBe(404);
    expect((await importar({ filial: m.fora, linhas: PLANILHA(), pessoas: [m.eva] })).status).toBe(404);
    expect(await fichas()).toEqual(antes);
  });

  it("corpo fora do formato é 400 e nada é gravado", async () => {
    const antes = await fichas();
    const ruins = [
      { filial: m.f1 },
      { filial: m.f1, linhas: [] },
      { filial: m.f1, linhas: PLANILHA(), extra: 1 },
      { filial: m.f1, linhas: [{ ...vazia, linha: 2, matricula: mat(1), salario: "9" }] },
    ];
    for (const corpo of ruins) expect((await previa(corpo)).status, JSON.stringify(corpo)).toBe(400);
    expect((await importar({ filial: m.f1, linhas: PLANILHA() })).status).toBe(400);
    expect((await importar({ filial: m.f1, linhas: PLANILHA(), pessoas: [] })).status).toBe(400);
    expect(await fichas()).toEqual(antes);
  });
});

describe("prévia [5x2-6]", () => {
  it("separa nova, completa, revisão e divergência, e não grava nada", async () => {
    const antes = await fichas();
    const res = await previa({ filial: m.f1, linhas: PLANILHA() });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await fichas()).toEqual(antes);
    type Linha = { linha: number; situacao: string; motivos: string[]; pessoa: { id: string } | null; campos: { campo: string; estado: string }[] };
    const por: Record<number, Linha> = Object.fromEntries((res.body.linhas as Linha[]).map((l) => [l.linha, l]));
    expect(por[2]).toMatchObject({ situacao: "nova", pessoa: { id: m.ana } });
    expect(por[3]!.situacao).toBe("completa");
    expect(por[3]!.campos.map((c) => [c.campo, c.estado])).toEqual([
      ["carga", "diverge"],
      ["turno", "igual"],
      ["restricoes", "falta"],
    ]);
    expect(por[4]!.motivos[0]).toMatch(/possível transferência: a matrícula está em Importa Loja 2/);
    expect(por[5]!.motivos[0]).toMatch(/não está nesta filial/);
    expect(por[6]!.motivos[0]).toMatch(/desligada/);
    expect(por[7]!.motivos[0]).toMatch(/repetida/);
    expect(por[8]!.motivos[0]).toMatch(/repetida/);
    expect(por[9]!.motivos[0]).toMatch(/0999 é de outra filial/);
    expect(por[10]!.motivos).toEqual(["não está nesta filial do Portal: cadastre em Pessoas → Importar"]);
    for (const n of [4, 5, 6, 7, 8, 9, 10]) expect(por[n]!.situacao, `linha ${n}`).toBe("revisao");
    expect(res.body.resumo).toEqual({ revisao: 7, erro: 0, nova: 1, completa: 1, diverge: 0, igual: 0, sem_dado: 0 });
    expect(res.body.filial).toEqual({ id: m.f1, nome: `Importa Loja 1 ${SUFIXO}`, codigo_da_folha: "0683" });
  });
});

describe("gravar [5x2-6]", () => {
  it("só as pessoas marcadas; quem não é desta filial ou é de outra empresa não é tocado", async () => {
    const res = await importar({ filial: m.f1, linhas: PLANILHA(), pessoas: [m.ana, m.caio, m.eva, m.dora] });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toEqual({ gravadas: [{ linha: 2, nome: "Ana Importa" }], mudaram: [] });
    expect(await ficha(m.ana)).toMatchObject({ weeklyMinutes: 2520, shiftId: m.t1, fixedDayOff: 4, sundayGroup: "A", restrictions: null, createdById: (await prisma.user.findFirstOrThrow({ where: { login: "teste.rh" } })).id });
    expect((await ficha(m.beto))!.restrictions).toBeNull();
    for (const p of [m.caio, m.eva, m.dora]) expect(await ficha(p)).toBeNull();
  });

  it("preenche o vazio e deixa a divergência como está; a auditoria não leva o texto", async () => {
    const res = await importar({ filial: m.f1, linhas: PLANILHA(), pessoas: [m.beto] });
    expect(res.body).toEqual({ gravadas: [{ linha: 3, nome: "Beto Importa" }], mudaram: [] });
    const b = (await ficha(m.beto))!;
    expect(b).toMatchObject({ weeklyMinutes: 2520, shiftId: m.t1, restrictions: RESTRICAO });
    const audit = await prisma.auditEvent.findFirstOrThrow({ where: { entityId: b.id, action: "SCHEDULE_PROFILE_UPDATED" }, orderBy: { createdAt: "desc" } });
    expect(JSON.stringify(audit)).not.toContain("terças");
    expect(audit.context).toMatchObject({ origem: "planilha", linha: 3, pessoa: m.beto, restricoes_mudaram: true });
  });

  it("a mesma planilha de novo não tem mais nada a gravar", async () => {
    const antes = await fichas();
    const p = await previa({ filial: m.f1, linhas: PLANILHA() });
    const sit = Object.fromEntries((p.body.linhas as { linha: number; situacao: string }[]).map((l) => [l.linha, l.situacao]));
    expect(sit[2]).toBe("igual");
    expect(sit[3]).toBe("diverge");
    const res = await importar({ filial: m.f1, linhas: PLANILHA(), pessoas: [m.ana, m.beto] });
    expect(res.body).toEqual({ gravadas: [], mudaram: [] });
    expect(await fichas()).toEqual(antes);
  });

  it("quem preencheu o campo no meio da gravação vence: a importação não sobrescreve", async () => {
    const id = (await ficha(m.ana))!.id;
    await prisma.scheduleProfile.update({ where: { id }, data: { restrictions: null } });
    const original = prisma.scheduleProfile.updateMany.bind(prisma.scheduleProfile);
    const espia = vi.spyOn(prisma.scheduleProfile, "updateMany").mockImplementationOnce((async (args: Parameters<typeof original>[0]) => {
      await prisma.scheduleProfile.update({ where: { id }, data: { restrictions: "Escrita pela tela" } });
      return original(args);
    }) as never);
    const linhas = [{ ...vazia, linha: 2, matricula: mat(1), restricoes: "Da planilha" }];
    const res = await importar({ filial: m.f1, linhas, pessoas: [m.ana] });
    espia.mockRestore();
    expect(res.body).toEqual({ gravadas: [], mudaram: [{ linha: 2, nome: "Ana Importa" }] });
    expect((await ficha(m.ana))!.restrictions).toBe("Escrita pela tela");
  });

  it("a ficha criada no meio da gravação também vence", async () => {
    const original = prisma.scheduleProfile.create.bind(prisma.scheduleProfile);
    const espia = vi.spyOn(prisma.scheduleProfile, "create").mockImplementationOnce((async (args: Parameters<typeof original>[0]) => {
      await original({ data: { organizationId: ORG_ID, profileId: m.gil, weeklyMinutes: 1800, createdById: masterId } });
      return original(args);
    }) as never);
    const linhas = [{ ...vazia, linha: 2, matricula: mat(7), carga: "42" }];
    const res = await importar({ filial: m.f1, linhas, pessoas: [m.gil] });
    espia.mockRestore();
    expect(res.body).toEqual({ gravadas: [], mudaram: [{ linha: 2, nome: "Gil Importa" }] });
    expect((await ficha(m.gil))!.weeklyMinutes).toBe(1800);
  });
});
