import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import express, { type Express } from "express";
import request from "supertest";
import { createApp } from "../../src/app";
import prisma from "../../src/model/prisma";
import { verifyModule } from "../../src/model/lib/Auth";
import { modulesForRole } from "../../src/helper/module-access";
import { MODULOS_DE_PLANO, moduloContratado, modulosDaSessao } from "../../src/helper/modulo-de-plano";
import antes from "../fixtures/modulos-por-papel-antes-do-plano.json";

/**
 * Módulo contratado por empresa (fase 0 das ferramentas de RH, 04/12/2026).
 *
 * Os módulos de plano abrem só com o papel E o contrato da empresa; os que
 * já existiam continuam exatamente como antes — a foto da matriz antes da
 * fase 0 está em `fixtures/modulos-por-papel-antes-do-plano.json`.
 *
 * Exige a organização do `scripts/seed-teste-org.ts`.
 */
const ORG_ID = "aaaaaaaa-0001-4000-8000-000000000001";
const SENHA = "teste1234";
const PLANO = [...MODULOS_DE_PLANO];
const as = (token: string) => ({ Authorization: `Bearer ${token}` });

/** Login de teste de cada papel da matriz. */
const PAPEIS: Record<string, string> = {
  master: "teste.master",
  owner: "teste.owner",
  sst: "teste.sst",
  rh: "teste.rh",
  supervisor: "teste.supervisor",
  gerente: "teste.gerente",
  gerente_geral: "teste.gerentegeral",
  adm_loja: "teste.admloja",
  colaborador: "teste.colaborador",
  fiscal: "teste.fiscal",
};
/**
 * Decisões da matriz tomadas depois da fase 0, por cima da foto. A foto não
 * muda: cada decisão nova entra aqui, com a data.
 */
const DEPOIS_DA_FOTO: Record<string, Record<string, string>> = {
  /* 10/12/2026: o RH lê e grava a Operação (#198). */
  rh: { operacao: "write" },
  /* 15/12/2026: só o RH publica holerite; Dono, Master e ADM loja só leem (#218). [PL-1] */
  master: { holerites: "read" },
  owner: { holerites: "read" },
  adm_loja: { holerites: "read" },
};
const fotoAntes = Object.fromEntries(
  Object.entries(antes as Record<string, Record<string, string>>).map(([papel, modulos]) => [
    papel,
    { ...modulos, ...(DEPOIS_DA_FOTO[papel] ?? {}) },
  ]),
) as Record<string, Record<string, string>>;
const MODULOS_ANTIGOS = [...new Set(Object.values(fotoAntes).flatMap((r) => Object.keys(r)))];

/** O nível de cada papel no módulo de plano. Na escala, gerentes, supervisor e ADM loja entram desde 14/12/2026. [5x2-4B] */
const nivelNoPlano = (papel: string, modulo: string): "read" | "write" | undefined => {
  if (["master", "owner", "rh"].includes(papel)) return "write";
  if (modulo !== "ferramenta_escala") return undefined;
  return ({ gerente_geral: "write", gerente: "write", supervisor: "read", adm_loja: "read" } as const)[papel];
};

let app: Express;
let sonda: Express;
const token: Record<string, string> = {};
let outraOrg: string;

async function entrar(login: string) {
  const res = await request(app).post("/api/auth").send({ login, password: SENHA });
  expect(res.status, `login de ${login}: ${JSON.stringify(res.body)}`).toBe(200);
  return res.body as { token: string; user: { modules: Record<string, string> } };
}

const ligar = (moduleId: string, ligado: unknown, quem = token.master) =>
  request(app).put(`/api/modulos-de-plano/${moduleId}`).set(as(quem)).send({ ligado });

/*
  O delegado do Prisma é um Proxy: vi.spyOn o apaga ao restaurar. Troca-se o
  método à mão e devolve-se o original no afterEach.
*/
const delegado = prisma.organizationModule as unknown as Record<string, unknown>;
const originais = { findUnique: delegado.findUnique, findMany: delegado.findMany };
let chamadasFindUnique = 0;
function contarFindUnique() {
  chamadasFindUnique = 0;
  const original = originais.findUnique as (...a: unknown[]) => unknown;
  delegado.findUnique = (...a: unknown[]) => {
    chamadasFindUnique += 1;
    return (original as (...b: unknown[]) => unknown).apply(delegado, a);
  };
}
function falharUmaVez(metodo: "findUnique" | "findMany") {
  const original = originais[metodo] as (...a: unknown[]) => unknown;
  let falhou = false;
  delegado[metodo] = (...a: unknown[]) => {
    if (!falhou) {
      falhou = true;
      return Promise.reject(new Error("banco fora"));
    }
    return (original as (...b: unknown[]) => unknown).apply(delegado, a);
  };
}

async function limpar() {
  await prisma.organizationModule.deleteMany({ where: { organizationId: { in: [ORG_ID, outraOrg] } } });
}

beforeAll(async () => {
  app = createApp();
  /* Uma rota de sonda por módulo, atrás da guarda de verdade. */
  sonda = express();
  sonda.use(express.json());
  for (const m of [...MODULOS_ANTIGOS, ...PLANO]) {
    sonda.get(`/sonda/${m}`, verifyModule(m, "read"), (_req, res) => {
      res.json({ ok: true });
    });
  }
  for (const [papel, login] of Object.entries(PAPEIS)) token[papel] = (await entrar(login)).token;
  outraOrg = (await prisma.organization.create({ data: { name: `Outra F0 ${Date.now()}` } })).id;
  await limpar();
});

afterEach(async () => {
  delegado.findUnique = originais.findUnique;
  delegado.findMany = originais.findMany;
  await limpar();
});

afterAll(async () => {
  await limpar();
  await prisma.auditEvent.deleteMany({ where: { organizationId: outraOrg } });
  await prisma.organization.delete({ where: { id: outraOrg } });
});

describe("os módulos que já existiam não mudam", () => {
  it("a sessão de cada papel é a mesma de antes da fase 0, com e sem contrato", async () => {
    for (const papel of Object.keys(PAPEIS)) {
      expect(await modulosDaSessao(papel, ORG_ID), `sem contrato: ${papel}`).toEqual(fotoAntes[papel]);
    }
    for (const m of PLANO) expect((await ligar(m, true)).status).toBe(200);
    for (const papel of Object.keys(PAPEIS)) {
      const sessao = await modulosDaSessao(papel, ORG_ID);
      const antigos = Object.fromEntries(Object.entries(sessao).filter(([m]) => !MODULOS_DE_PLANO.has(m)));
      expect(antigos, `com contrato: ${papel}`).toEqual(fotoAntes[papel]);
    }
  });

  it("a guarda dá o mesmo status de antes em cada módulo, para cada papel", async () => {
    const diferencas: string[] = [];
    for (const papel of Object.keys(PAPEIS)) {
      for (const m of MODULOS_ANTIGOS) {
        const res = await request(sonda).get(`/sonda/${m}`).set(as(token[papel]));
        const esperado = fotoAntes[papel][m] ? 200 : 403;
        if (res.status !== esperado) diferencas.push(`${papel}/${m}: ${res.status} (esperado ${esperado})`);
      }
    }
    expect(diferencas).toEqual([]);
  });

  it("os módulos antigos não consultam o contrato", async () => {
    contarFindUnique();
    for (const m of MODULOS_ANTIGOS) await request(sonda).get(`/sonda/${m}`).set(as(token.master));
    expect(chamadasFindUnique).toBe(0);
    /* A contagem funciona: um módulo de plano consulta. */
    const plano = await request(sonda).get("/sonda/ferramenta_custo").set(as(token.master));
    expect(plano.status, "a leitura trocada ainda funciona: sem contrato, 403").toBe(403);
    expect(chamadasFindUnique).toBe(1);
  });
});

describe("módulo de plano sem contrato", () => {
  it("ninguém abre, nem o Master nem o Dono: 403 com a mensagem própria", async () => {
    for (const papel of Object.keys(PAPEIS)) {
      for (const m of PLANO) {
        const res = await request(sonda).get(`/sonda/${m}`).set(as(token[papel]));
        expect(res.status, `${papel}/${m}`).toBe(403);
        if (["master", "owner", "rh"].includes(papel)) {
          expect(res.body.message).toBe("Módulo não contratado pela empresa.");
          expect(res.body.code).toBe("MODULE_NOT_CONTRACTED");
        }
      }
    }
  });

  it("fica fora da sessão do login, de /api/auth e da lista de pessoas", async () => {
    const login = await entrar("teste.owner");
    for (const m of PLANO) expect(login.user.modules[m], m).toBeUndefined();
    const sessao = await request(app).get("/api/auth").set(as(token.rh));
    expect(sessao.status).toBe(200);
    for (const m of PLANO) expect(sessao.body.user.modules[m], m).toBeUndefined();
    const pessoas = await request(app).get("/api/pessoas-acessos").set(as(token.master));
    expect(pessoas.status).toBe(200);
    expect(pessoas.body.people.length).toBeGreaterThan(5);
    for (const p of pessoas.body.people) {
      for (const m of PLANO) expect(p.modules?.[m], `${p.name}/${m}`).toBeUndefined();
    }
  });
});

describe("módulo de plano contratado", () => {
  it("abre para Master, Dono e RH; a escala, também para gerentes, supervisor e ADM loja", async () => {
    for (const m of PLANO) expect((await ligar(m, true)).status).toBe(200);
    for (const papel of Object.keys(PAPEIS)) {
      for (const m of PLANO) {
        const res = await request(sonda).get(`/sonda/${m}`).set(as(token[papel]));
        expect(res.status, `${papel}/${m}`).toBe(nivelNoPlano(papel, m) ? 200 : 403);
      }
    }
    const login = await entrar("teste.rh");
    for (const m of PLANO) expect(login.user.modules[m], m).toBe("write");
    const gg = await entrar("teste.gerentegeral");
    for (const m of PLANO) expect(gg.user.modules[m], m).toBe(nivelNoPlano("gerente_geral", m));
    const pessoas = await request(app).get("/api/pessoas-acessos").set(as(token.master));
    const lista = pessoas.body.people;
    const doRh = lista.find((p: { login?: string }) => p.login === "teste.rh");
    expect(doRh.modules.ferramenta_custo).toBe("write");
  });

  it("o contrato é da empresa: ligar numa não liga na outra", async () => {
    expect((await ligar("ferramenta_escala", true)).status).toBe(200);
    expect(await moduloContratado(ORG_ID, "ferramenta_escala")).toBe(true);
    expect(await moduloContratado(outraOrg, "ferramenta_escala")).toBe(false);
    expect(await modulosDaSessao("owner", outraOrg)).toEqual(fotoAntes.owner);
  });

  it("desligar numa empresa não desliga a outra", async () => {
    await prisma.organizationModule.create({
      data: { organizationId: outraOrg, moduleId: "ferramenta_escala", enabledById: "teste" },
    });
    expect((await ligar("ferramenta_escala", true)).status).toBe(200);
    expect((await ligar("ferramenta_escala", false)).status).toBe(200);
    expect(await moduloContratado(ORG_ID, "ferramenta_escala")).toBe(false);
    expect(await moduloContratado(outraOrg, "ferramenta_escala")).toBe(true);
  });

  it("trocar o papel devolve o mapa já sem os módulos de plano não contratados", async () => {
    const pessoa = await prisma.user.create({
      data: { login: `f0.${Date.now()}`, name: `Papel F0 ${Date.now()}`, passwordHash: "x".repeat(20) },
    });
    try {
      await prisma.membership.create({ data: { userId: pessoa.id, organizationId: ORG_ID, role: "COLABORADOR" } });
      const semContrato = await request(app)
        .patch(`/api/pessoas-acessos/${pessoa.id}/papel`)
        .set(as(token.master))
        .send({ org_role: "RH" });
      expect(semContrato.status, JSON.stringify(semContrato.body)).toBe(200);
      expect(semContrato.body.person.modules.ferramenta_custo).toBeUndefined();
      expect(semContrato.body.person.modules.colaboradores).toBe(fotoAntes.rh.colaboradores);

      expect((await ligar("ferramenta_custo", true)).status).toBe(200);
      const comContrato = await request(app)
        .patch(`/api/pessoas-acessos/${pessoa.id}/papel`)
        .set(as(token.master))
        .send({ org_role: "OWNER" });
      expect(comContrato.status, JSON.stringify(comContrato.body)).toBe(200);
      expect(comContrato.body.person.modules.ferramenta_custo).toBe("write");
      expect(comContrato.body.person.modules.ferramenta_contrato).toBeUndefined();
    } finally {
      await prisma.user.delete({ where: { id: pessoa.id } });
    }
  });

  it("um só módulo ligado abre só ele", async () => {
    expect((await ligar("ferramenta_custo", true)).status).toBe(200);
    expect((await request(sonda).get("/sonda/ferramenta_custo").set(as(token.rh))).status).toBe(200);
    expect((await request(sonda).get("/sonda/ferramenta_contrato").set(as(token.rh))).status).toBe(403);
  });
});

describe("falha ao ler o contrato", () => {
  it("na guarda: 503, sem deixar passar e sem deslogar", async () => {
    await ligar("ferramenta_custo", true);
    falharUmaVez("findUnique");
    const res = await request(sonda).get("/sonda/ferramenta_custo").set(as(token.rh));
    expect(res.status).toBe(503);
    expect(res.body.message).toBe("Não foi possível conferir o módulo agora. Tente de novo.");
    const depois = await request(app).get("/api/auth").set(as(token.rh));
    expect(depois.status, "a sessão continua").toBe(200);
  });

  it("na sessão: os módulos de plano ficam de fora e o resto vem igual", async () => {
    await ligar("ferramenta_custo", true);
    falharUmaVez("findMany");
    const sessao = await request(app).get("/api/auth").set(as(token.rh));
    expect(sessao.status).toBe(200);
    expect(sessao.body.user.modules).toEqual(fotoAntes.rh);
  });
});

describe("ligar e desligar é só do Master", () => {
  it("Dono, RH e Gerente geral recebem 403, e nada muda", async () => {
    for (const papel of ["owner", "rh", "gerente_geral"]) {
      const res = await ligar("ferramenta_custo", true, token[papel]);
      expect(res.status, papel).toBe(403);
      const lista = await request(app).get("/api/modulos-de-plano").set(as(token[papel]));
      expect(lista.status, papel).toBe(403);
    }
    expect(await moduloContratado(ORG_ID, "ferramenta_custo")).toBe(false);
  });

  it("módulo desconhecido e ligado que não é booleano dão 400", async () => {
    expect((await ligar("treinamentos", true)).status).toBe(400);
    expect((await ligar("ferramenta_custo", "true")).status).toBe(400);
    expect((await ligar("ferramenta_custo", 1)).status).toBe(400);
    expect((await ligar("ferramenta_custo", undefined)).status).toBe(400);
    expect(await moduloContratado(ORG_ID, "ferramenta_custo")).toBe(false);
  });

  it("vale a empresa ativa do Master, nunca uma vinda do corpo", async () => {
    const res = await request(app)
      .put("/api/modulos-de-plano/ferramenta_custo")
      .set(as(token.master))
      .send({ ligado: true, organizationId: outraOrg, organization_id: outraOrg });
    expect(res.status).toBe(200);
    expect(await moduloContratado(ORG_ID, "ferramenta_custo")).toBe(true);
    expect(await moduloContratado(outraOrg, "ferramenta_custo")).toBe(false);
  });

  it("ligar duas vezes não duplica; desligar apaga e fica na auditoria", async () => {
    expect((await ligar("ferramenta_contrato", true)).status).toBe(200);
    expect((await ligar("ferramenta_contrato", true)).status).toBe(200);
    expect(await prisma.organizationModule.count({ where: { organizationId: ORG_ID, moduleId: "ferramenta_contrato" } })).toBe(1);

    const lista = await request(app).get("/api/modulos-de-plano").set(as(token.master));
    expect(lista.status).toBe(200);
    expect(lista.body.modulos.map((m: { id: string }) => m.id).sort()).toEqual([...PLANO].sort());
    expect(lista.body.modulos.find((m: { id: string }) => m.id === "ferramenta_contrato").ligado).toBe(true);

    const desde = new Date();
    expect((await ligar("ferramenta_contrato", false)).status).toBe(200);
    expect(await moduloContratado(ORG_ID, "ferramenta_contrato")).toBe(false);
    const auditoria = await prisma.auditEvent.findMany({
      where: { organizationId: ORG_ID, entityType: "OrganizationModule", entityId: "ferramenta_contrato", createdAt: { gte: desde } },
      select: { action: true },
    });
    expect(auditoria.map((a) => a.action)).toEqual(["PLAN_MODULE_DISABLED"]);
  });
});

describe("a matriz dos módulos de plano", () => {
  it("só Master, Dono e RH têm escrita; o resto, nada, menos na escala", () => {
    for (const papel of Object.keys(PAPEIS)) {
      const mapa = modulesForRole(papel);
      for (const m of PLANO) {
        expect(mapa[m], `${papel}/${m}`).toBe(nivelNoPlano(papel, m));
      }
    }
  });
});
