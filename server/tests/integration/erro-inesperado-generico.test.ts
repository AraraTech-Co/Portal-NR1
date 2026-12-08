import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { Prisma } from "@prisma/client";
import { createApp } from "../../src/app";
import prisma from "../../src/model/prisma";

/**
 * Erro inesperado numa rota: a resposta é genérica e o detalhe vai para o
 * log, resumido. Erro pensado para a pessoa (status 4xx) segue igual.
 *
 * O erro é forçado no Prisma da própria rota. Uma rota de cada forma de
 * tratamento que existia, mais as duas do PayrollStructure, a de fiscais e a
 * linha do import de pessoas.
 *
 * Exige a organização do `scripts/seed-teste-org.ts`.
 */
const ORG_ID = "aaaaaaaa-0001-4000-8000-000000000001";
const SENHA = "teste1234";
const GENERICO = { message: "Erro interno." };

/** Uma mensagem no formato do Prisma: caminho do servidor, linha e trecho. */
const MENSAGEM_TECNICA = [
  "",
  "Invalid `prisma.training.findMany()` invocation in",
  "/app/server/src/controller/TrainingController.ts:64:43",
  "",
  "  61 const rows = await prisma.training.findMany({",
  "→ 64   where: { organizationId: orgId }",
  "Can't reach database server at `db-interno:5432`",
].join("\n");

function erroTecnico() {
  return new Prisma.PrismaClientKnownRequestError(MENSAGEM_TECNICA, {
    code: "P1001",
    clientVersion: "6.0.0",
    meta: { database_host: "db-interno" },
  });
}

/** O que a resposta não pode ter, venha de onde vier. */
function semDetalhe(corpo: unknown) {
  const texto = JSON.stringify(corpo);
  for (const proibido of ["/app/", ".ts:", "invocation", "db-interno", "P1001", "findMany"]) {
    expect(texto, `a resposta não leva "${proibido}"`).not.toContain(proibido);
  }
}

let app: Express;
let dono = "";
const as = () => ({ Authorization: `Bearer ${dono}` });

/** Tudo o que sai no console e no stderr enquanto o teste roda. */
let saida: string[] = [];
function capturarSaida() {
  saida = [];
  const guardar = (...args: unknown[]) => {
    saida.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a) ?? String(a))).join(" "));
  };
  for (const metodo of ["error", "warn", "log", "info", "debug"] as const) {
    vi.spyOn(console, metodo).mockImplementation(guardar);
  }
  vi.spyOn(process.stderr, "write").mockImplementation((chunk: unknown) => {
    guardar(String(chunk));
    return true;
  });
}

beforeAll(async () => {
  app = createApp();
  const res = await request(app).post("/api/auth").send({ login: "teste.owner", password: SENHA });
  expect(res.status, "login de teste.owner").toBe(200);
  dono = res.body.token;
});

/*
  O delegate do Prisma é um proxy: o `restore` do `vi.spyOn` deixa o método
  quebrado ("is not a function"). A troca aqui é por atribuição, e a volta
  também.
*/
const devolver: Array<() => void> = [];
function forcar<T extends object>(alvo: T, metodo: keyof T & string, impl: (...a: unknown[]) => unknown) {
  const original = (alvo as Record<string, unknown>)[metodo];
  const falso = vi.fn(impl);
  (alvo as Record<string, unknown>)[metodo] = falso;
  devolver.push(() => {
    (alvo as Record<string, unknown>)[metodo] = original;
  });
  return falso;
}
const rejeitar = (erro: unknown) => () => Promise.reject(erro);

afterEach(() => {
  while (devolver.length > 0) devolver.pop()!();
  vi.restoreAllMocks();
});

afterAll(async () => {
  vi.restoreAllMocks();
});

type Caso = {
  nome: string;
  forma: string;
  forcar: () => ReturnType<typeof vi.fn>;
  pedir: () => request.Test;
};

const CASOS: Caso[] = [
  {
    nome: "lista de treinamentos",
    forma: "A",
    forcar: () => forcar(prisma.training, "findMany", rejeitar(erroTecnico())),
    pedir: () => request(app).get("/api/trainings").set(as()),
  },
  {
    nome: "procedimentos de emergência",
    forma: "B (com code)",
    forcar: () => forcar(prisma.emergencyProcedure, "findMany", rejeitar(erroTecnico())),
    pedir: () => request(app).get("/api/emergency-procedures").set(as()),
  },
  {
    nome: "links de convite",
    forma: "C (P2002 e code)",
    forcar: () => forcar(prisma.accountInviteLink, "findMany", rejeitar(erroTecnico())),
    pedir: () => request(app).get("/api/invite-links").set(as()),
  },
  {
    nome: "fichas",
    forma: "D (P2002)",
    forcar: () => forcar(prisma.employeeProfile, "findMany", rejeitar(erroTecnico())),
    pedir: () => request(app).get("/api/employee-profiles").set(as()),
  },
  {
    nome: "holerites",
    forma: "D (P2002)",
    forcar: () => forcar(prisma.payslip, "findMany", rejeitar(erroTecnico())),
    pedir: () => request(app).get("/api/payslips").set(as()),
  },
  {
    nome: "fiscais (consulta-acessos)",
    forma: "A, fora de controller",
    forcar: () => forcar(prisma.membership, "findMany", rejeitar(erroTecnico())),
    pedir: () => request(app).get("/api/fiscais").set(as()),
  },
  {
    nome: "criar a estrutura da folha",
    forma: "linha própria do PayrollStructure",
    forcar: () => forcar(prisma, "$transaction", rejeitar(erroTecnico())),
    pedir: () =>
      request(app)
        .post("/api/pessoas-acessos/importar/estrutura")
        .set(as())
        .send({ escolhas: [{ tipo: "funcao" }] }),
  },
  {
    nome: "remover apelido de função",
    forma: "linha própria do PayrollStructure",
    forcar: () => forcar(prisma.jobRoleAlias, "findFirst", rejeitar(erroTecnico())),
    pedir: () =>
      request(app)
        .delete("/api/job-roles/00000000-0000-4000-8000-000000000000/apelidos/00000000-0000-4000-8000-000000000001")
        .set(as()),
  },
];

describe("erro inesperado vira resposta genérica", () => {
  it.each(CASOS)("$nome ($forma)", async (caso) => {
    capturarSaida();
    const espiao = caso.forcar();
    const res = await caso.pedir();
    expect(espiao, "o erro forçado foi alcançado pela rota").toHaveBeenCalled();
    expect(res.status).toBe(500);
    expect(res.body).toEqual(GENERICO);
    semDetalhe(res.body);
    // O detalhe vai para o log, resumido.
    const linha = saida.find((s) => s.includes("[erro inesperado]"));
    expect(linha, "o erro foi registrado").toBeTruthy();
    expect(linha).toContain("PrismaClientKnownRequestError");
    expect(linha).toContain("P1001");
    expect(linha).not.toContain("db-interno");
  });

  it("o erro com status de quem chama continua dizendo o que houve", async () => {
    // 404 de verdade, pela própria rota: nada forçado.
    const res = await request(app)
      .delete("/api/job-roles/00000000-0000-4000-8000-000000000000/apelidos/00000000-0000-4000-8000-000000000001")
      .set(as());
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ message: "Apelido não encontrado." });
  });

  it("erro comum sem status também vira genérico, sem a mensagem", async () => {
    capturarSaida();
    forcar(prisma.training, "findMany", rejeitar(
      new Error("connect ECONNREFUSED /var/run/postgresql/.s.PGSQL.5432")),
    );
    const res = await request(app).get("/api/trainings").set(as());
    expect(res.status).toBe(500);
    expect(res.body).toEqual(GENERICO);
    expect(JSON.stringify(res.body)).not.toContain("ECONNREFUSED");
  });
});

describe("o log não leva dado pessoal (E2)", () => {
  const CPF = "52998224725";
  const SALARIO = "9876.54";

  it("erro de validação real do Prisma, com CPF e salário nos dados", async () => {
    // Antes: a mensagem desse erro tem mesmo os dois valores. Sem isso, a
    // prova abaixo não teria como falhar.
    let mensagemReal = "";
    try {
      await (prisma.user as unknown as { create: (a: unknown) => Promise<unknown> }).create({
        data: { login: `zz-erro-${Date.now()}`, taxId: CPF, salarioFicticio: Number(SALARIO) },
      });
    } catch (e) {
      mensagemReal = (e as Error).message;
      expect((e as Error).name).toBe("PrismaClientValidationError");
    }
    expect(mensagemReal, "a mensagem do Prisma repete o CPF").toContain(CPF);
    expect(mensagemReal, "e o salário").toContain(SALARIO);

    // Agora o mesmo erro acontece dentro de uma rota, com tudo capturado.
    capturarSaida();
    const espiao = forcar(prisma.training, "findMany", () =>
      (prisma.user as unknown as { create: (a: unknown) => Promise<unknown> }).create({
        data: { login: `zz-erro-${Date.now()}`, taxId: CPF, salarioFicticio: Number(SALARIO) },
      }),
    );
    const res = await request(app).get("/api/trainings").set(as());
    expect(espiao).toHaveBeenCalled();
    expect(res.status).toBe(500);
    expect(res.body).toEqual(GENERICO);

    const tudo = saida.join("\n");
    expect(tudo, "o erro foi registrado").toContain("[erro inesperado]");
    expect(tudo).toContain("PrismaClientValidationError");
    expect(tudo, "o CPF não vai para o log").not.toContain(CPF);
    expect(tudo, "o salário não vai para o log").not.toContain(SALARIO);
  });
});

describe("a linha do import de pessoas", () => {
  let filial = "";
  beforeAll(async () => {
    const est = await prisma.establishment.findFirst({
      where: { organizationId: ORG_ID },
      select: { id: true },
      orderBy: { createdAt: "asc" },
    });
    expect(est, "a organização de teste tem filial").toBeTruthy();
    filial = est!.id;
  });

  const linha = () => ({
    name: "Pessoa Do Teste Erro",
    tax_id: "529.982.247-25",
    establishment_id: filial,
  });

  it("erro inesperado na linha: texto genérico da linha, sem o detalhe", async () => {
    capturarSaida();
    const espiao = forcar(prisma.employeeProfile, "findFirst", rejeitar(erroTecnico()));
    const res = await request(app)
      .post("/api/pessoas-acessos/importar")
      .set(as())
      .send({ dry_run: true, people: [linha()] });
    expect(espiao, "a linha chegou à busca por CPF").toHaveBeenCalled();
    expect(res.status).toBe(200);
    expect(res.body.results).toHaveLength(1);
    expect(res.body.results[0].status).toBe("error");
    expect(res.body.results[0].message).toBe("Não foi possível importar esta linha.");
    semDetalhe(res.body);
    const registro = saida.find((s) => s.includes("[erro inesperado]"));
    expect(registro, "o erro da linha foi registrado").toBeTruthy();
    expect(registro).toContain("importação de pessoas, linha");
  });

  it("a mensagem pensada para a pessoa continua no relatório", async () => {
    const res = await request(app)
      .post("/api/pessoas-acessos/importar")
      .set(as())
      .send({ dry_run: true, people: [{ ...linha(), tax_id: "111.111.111-12" }] });
    expect(res.status).toBe(200);
    expect(res.body.results[0].status).toBe("error");
    expect(res.body.results[0].message).toBe("CPF inválido — confira os números.");
  });
});
