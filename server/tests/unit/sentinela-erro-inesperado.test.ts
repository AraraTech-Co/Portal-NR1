import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Sentinela do erro inesperado: nenhuma rota devolve a mensagem de um erro
 * que não foi pensado para a pessoa.
 *
 * Lê o código sem comentários (o comentário que explica a regra tem as
 * palavras procuradas). Cada lista de exceções reprova também quando um item
 * dela deixa de existir: a exceção não sobrevive ao motivo.
 */
const SRC = join(__dirname, "../../src");

function arquivos(dir: string): string[] {
  return readdirSync(dir).flatMap((nome) => {
    const caminho = join(dir, nome);
    if (statSync(caminho).isDirectory()) return arquivos(caminho);
    return nome.endsWith(".ts") ? [caminho] : [];
  });
}

function semComentarios(codigo: string): string {
  return codigo
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .map((linha) => linha.replace(/(^|[^:"'`\\])\/\/.*$/, "$1"))
    .join("\n");
}

const CODIGO = new Map(
  arquivos(SRC).map((f) => [relative(SRC, f).split("\\").join("/"), semComentarios(readFileSync(f, "utf8"))]),
);

function contar(re: RegExp): Map<string, number> {
  const porArquivo = new Map<string, number>();
  for (const [arquivo, codigo] of CODIGO) {
    const n = codigo.match(new RegExp(re.source, "g"))?.length ?? 0;
    if (n > 0) porArquivo.set(arquivo, n);
  }
  return porArquivo;
}

it("a leitura achou o código", () => {
  // Sem isto, um caminho errado daria todas as sentinelas verdes.
  expect(CODIGO.size).toBeGreaterThan(100);
  expect(CODIGO.has("helper/falha.ts")).toBe(true);
  expect(CODIGO.has("controller/TrainingController.ts")).toBe(true);
});

describe("sentinela do erro inesperado", () => {
  it("ninguém responde `status || 500` com a mensagem do erro", () => {
    expect(Object.fromEntries(contar(/status\s*\|\|\s*500/))).toEqual({});
  });

  it("todo `fail()` passa por responderFalha", () => {
    const semResponder: string[] = [];
    let total = 0;
    for (const [arquivo, codigo] of CODIGO) {
      for (const m of codigo.matchAll(/function fail\([^)]*\)[^{]*\{([\s\S]*?)\n\}/g)) {
        total += 1;
        if (!m[1]!.includes("responderFalha(")) semResponder.push(arquivo);
      }
    }
    expect(semResponder).toEqual([]);
    // O número de `fail()` do master: se cair, um deles sumiu da busca.
    expect(total).toBeGreaterThanOrEqual(44);
  });

  it("a mensagem de erro capturado só sai das classes tipadas", () => {
    /*
      Cada um responde a mensagem de uma classe de erro feita para a pessoa,
      sempre com 4xx: PapelInvalido (duas rotas), DadoDaFolhaInvalido (duas,
      uma delas embrulha a data inválida), ErroDoLote, ErroDaEscolha e a
      ErroDaLinha do import. O `falha.ts` é a própria regra.
    */
    const PERMITIDOS = {
      "helper/falha.ts": 5,
      "helper/dados-da-folha.ts": 1,
      "controller/TrainingController.ts": 1,
      "controller/ServiceOrderController.ts": 1,
      "controller/EmployeePayrollDataController.ts": 1,
      "controller/PayslipController.ts": 1,
      "controller/PayrollStructureController.ts": 1,
      "controller/PeopleImportController.ts": 1,
    };
    expect(
      Object.fromEntries(contar(/(\b(?:err|e|error|erro|ex)|\))\.message\b/)),
    ).toEqual(PERMITIDOS);
  });

  it("throw com status 5xx: só o texto fixo do protocolo da Ética", () => {
    const PERMITIDOS = { "controller/EthicsController.ts": 1 };
    const achados = contar(/\bstatus\s*[:=]\s*5\d\d\b|\b(?:httpError|erro)\(\s*[^)]*\b5\d\d\s*\)/);
    expect(Object.fromEntries(achados)).toEqual(PERMITIDOS);
    expect(CODIGO.get("controller/EthicsController.ts")).toContain(
      '"Não foi possível gerar protocolo único."',
    );
  });
});
