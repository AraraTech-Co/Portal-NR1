import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { Role } from "@prisma/client";
import { canManageModule, canWriteModule } from "../../src/helper/module-access";
import {
  filtroDePublico,
  veCursoDaGestao,
  veTreinamento,
} from "../../src/helper/publico-do-treinamento";

/**
 * O curso da gestão só chega a quem administra treinamentos. Estes testes
 * fixam três coisas que a integração não alcança sozinha: cada rota com
 * `/:id` tem uma classe decidida, a escrita é exatamente de quem vê, e todo
 * arquivo que lê Training tem o público decidido. [F4-1]
 */

const SRC = join(__dirname, "..", "..", "src");
const PAPEIS = Object.values(Role).map((r) => r.toLowerCase());

describe("quem vê o curso da gestão", () => {
  it("só a gestão: colaborador e fiscal ficam de fora", () => {
    const veem = PAPEIS.filter((p) => veCursoDaGestao(p)).sort();
    expect(veem).toEqual(
      ["adm_loja", "admin", "gerente", "gerente_geral", "master", "owner", "rh", "sst", "supervisor"].sort(),
    );
    expect(veCursoDaGestao("colaborador")).toBe(false);
    expect(veCursoDaGestao("fiscal")).toBe(false);
    expect(veCursoDaGestao(undefined)).toBe(false);
    expect(veCursoDaGestao("")).toBe(false);
  });

  it("a escrita em treinamentos é exatamente de quem vê (as rotas de escrita não precisam de filtro)", () => {
    for (const p of PAPEIS) {
      expect(canWriteModule(p, "treinamentos"), p).toBe(veCursoDaGestao(p));
      expect(canManageModule(p, "treinamentos"), p).toBe(veCursoDaGestao(p));
    }
  });

  it("quem lê a trilha de consulta do fiscal (escrita em Conta) vê o curso da gestão", () => {
    for (const p of PAPEIS.filter((x) => canWriteModule(x, "conta"))) {
      expect(veCursoDaGestao(p), p).toBe(true);
    }
  });

  it("o curso para todos chega a todos; o da gestão, só a quem vê", () => {
    for (const p of PAPEIS) {
      expect(veTreinamento(p, "ALL"), p).toBe(true);
      expect(veTreinamento(p, "MANAGEMENT"), p).toBe(veCursoDaGestao(p));
    }
  });

  it("o filtro do Prisma corresponde à regra", () => {
    expect(filtroDePublico("rh")).toEqual({});
    expect(filtroDePublico("colaborador")).toEqual({ audience: "ALL" });
    expect(filtroDePublico("fiscal")).toEqual({ audience: "ALL" });
    expect(filtroDePublico(undefined)).toEqual({ audience: "ALL" });
  });
});

/*
  A1. Cada rota com `/:id` tem uma classe. Rota nova faz este teste falhar
  até alguém decidir o que ela faz com o curso da gestão.
*/
const CLASSES: Record<string, "404" | "escrita" | "so-presencial"> = {
  "get /api/trainings/:id": "404",
  "get /api/trainings/:id/enrollments": "404",
  "post /api/trainings/:id/enroll": "404",
  "post /api/trainings/:id/start": "404",
  "post /api/trainings/:id/complete": "404",
  "get /api/trainings/:id/turmas": "404",
  "get /api/trainings/:id/turmas/:sessionId/papel/:evidenceId/file": "so-presencial",
  "patch /api/trainings/:id/certificado": "escrita",
  "delete /api/trainings/:id": "escrita",
  "post /api/trainings/:id/turmas": "escrita",
  "patch /api/trainings/:id/turmas/:sessionId": "escrita",
  "post /api/trainings/:id/turmas/:sessionId/presenca": "escrita",
  "post /api/trainings/:id/turmas/:sessionId/papel": "escrita",
};

describe("as rotas de treinamento por id", () => {
  const arquivo = readFileSync(join(SRC, "api", "hr", "trainings.route.ts"), "utf8");
  const rotas = [
    ...arquivo.matchAll(/router\.(get|post|patch|delete)\(\s*"([^"]+)",\s*(\w+)/g),
  ].map((m) => ({ chave: `${m[1]} ${m[2]}`, guarda: m[3] }));

  it("são as 13 da lista, cada uma com a sua classe", () => {
    const comId = rotas.filter((r) => r.chave.includes("/:id")).map((r) => r.chave).sort();
    expect(comId).toEqual(Object.keys(CLASSES).sort());
    expect(comId).toHaveLength(13);
  });

  it("a classe escrita é a que passa por writeRh, e só ela", () => {
    for (const r of rotas.filter((x) => x.chave.includes("/:id"))) {
      expect(r.guarda === "writeRh", r.chave).toBe(CLASSES[r.chave] === "escrita");
    }
  });

  it("as rotas sem id são a lista, a criação e o certificado", () => {
    const semId = rotas.filter((r) => !r.chave.includes("/:id")).map((r) => r.chave).sort();
    expect(semId).toEqual(
      ["get /api/certificados/:enrollmentId", "get /api/trainings", "post /api/trainings"].sort(),
    );
  });
});

/*
  Quem lê Training ou a matrícula. Leitor novo faz este teste falhar até
  alguém decidir o público nele.
*/
function arquivos(dir: string): string[] {
  return readdirSync(dir).flatMap((nome) => {
    const p = join(dir, nome);
    return statSync(p).isDirectory() ? arquivos(p) : p.endsWith(".ts") ? [p] : [];
  });
}

describe("os leitores de Training", () => {
  it("são os arquivos em que o público foi decidido", () => {
    const leitores = arquivos(SRC)
      .filter((p) =>
        /\.(training|trainingEnrollment)\.[a-zA-Z]+\(|\btraining: \{|new Training\(/.test(
          readFileSync(p, "utf8"),
        ),
      )
      .map((p) => relative(SRC, p))
      .sort();
    expect(leitores).toEqual(
      [
        "controller/ComplianceController.ts",
        "controller/FerramentaTrilhaController.ts",
        "controller/HomeController.ts",
        "controller/InspectionController.ts",
        "controller/ServiceOrderController.ts",
        "controller/TrainingController.ts",
        "helper/telas-consultadas.ts",
      ].sort(),
    );
  });
});
