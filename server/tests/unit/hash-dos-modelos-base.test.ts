import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { hashDoArquivo, hashDoCorpo, lerModeloBase, modelosBase } from "../../src/helper/contrato";

/**
 * O hash do texto aprovado nos modelos-base (fatia 3-4): o aprovado leva o
 * sha256 do corpo e não tem `[confirmar]`; o pendente não leva hash; o
 * cabeçalho tem lista fechada de campos. O script do hash é o mesmo da
 * trilha e imprime o que o leitor confere, nos três textos reais. [F3-4]
 */

const RAIZ = path.resolve(__dirname, "../../..");
const PASTA = path.join(RAIZ, "server/config/modelos-de-documento");
const SCRIPT = path.join(RAIZ, "scripts/hash-da-trilha.ts");
const TSX = path.join(RAIZ, "node_modules/.bin/tsx");

const CORPO = "# CONTRATO\n\nCláusula primeira. {{nome}} trabalha.\n";
const CAB = "chave: c\nnome: C\nversao: 1";
const arquivo = (situacao: string, corpo = CORPO, cab = CAB) => `---\n${cab}\n${situacao}\n---\n${corpo}`;
const PENDENTE = "situacao: A VALIDAR JURIDICAMENTE";
const APROVACAO = "situacao: APROVADO\naprovado_em: 2026-12-01\nparecer: PJ-2026-001";
/** O aprovado com o hash do corpo dado, calculado como o script calcula. */
const aprovado = (corpo = CORPO, cab = CAB) => arquivo(`${APROVACAO}\nhash_do_texto: ${hashDoArquivo(arquivo(PENDENTE, corpo, cab), "c.md")}`, corpo, cab);
const recusa = (texto: string) => {
  try {
    lerModeloBase(texto, "c.md");
    return null;
  } catch (e) {
    return (e as Error).message;
  }
};

describe("o aprovado leva o hash do corpo [F3-4]", () => {
  it("com o hash certo, a aprovação vem com a data e o parecer", () => {
    expect(lerModeloBase(aprovado(), "c.md").aprovacao).toEqual({ aprovadoEm: "2026-12-01", parecer: "PJ-2026-001" });
  });

  it("aprovado sem o hash: recusa", () => {
    expect(recusa(arquivo(APROVACAO))).toBe("c.md: aprovado sem o hash do texto");
    expect(recusa(arquivo(`${APROVACAO}\nhash_do_texto:`))).toBe("c.md: aprovado sem o hash do texto");
  });

  it("o corpo mudou depois do hash: recusa, até por um espaço ou uma letra", () => {
    const certo = aprovado();
    expect(recusa(certo.replace("trabalha.", "trabalha muito."))).toBe("c.md: o texto mudou depois da aprovação");
    expect(recusa(certo.replace("primeira.", "primeira. "))).toBe("c.md: o texto mudou depois da aprovação");
    expect(recusa(certo.replace(/[0-9a-f]{64}/, (h) => `${h.slice(0, 63)}${h[63] === "0" ? "1" : "0"}`))).toBe("c.md: o texto mudou depois da aprovação");
  });

  it("o hash é do corpo como o leitor o produz: \\r\\n e espaço nas pontas não mudam o hash", () => {
    const certo = aprovado();
    expect(lerModeloBase(certo.replace(/\n/g, "\r\n"), "c.md").aprovacao).not.toBeNull();
    expect(lerModeloBase(`${certo}\n\n   \n`, "c.md").aprovacao).not.toBeNull();
    expect(hashDoArquivo(certo, "c.md")).toBe(hashDoCorpo(CORPO));
  });

  it("pendente com hash: recusa", () => {
    expect(recusa(arquivo(`${PENDENTE}\nhash_do_texto: ${hashDoCorpo(CORPO)}`))).toBe("c.md: hash do texto sem a situação APROVADO");
  });

  it("[confirmar] em qualquer grafia impede a aprovação, mesmo com o hash certo; no pendente, não", () => {
    for (const marca of ["[confirmar]", "[Confirmar]", "[CONFIRMAR]"]) {
      expect(recusa(aprovado(CORPO.replace("trabalha.", `trabalha ${marca}.`))), marca).toBe("c.md: aprovado com [confirmar] no texto");
    }
    expect(lerModeloBase(arquivo(PENDENTE, CORPO.replace("trabalha.", "trabalha [confirmar].")), "c.md").aprovacao).toBeNull();
  });

  it("o regimento segue a mesma regra", () => {
    const cab = "chave: r\nnome: R\nversao: 1\ntipo: INTERNAL_RULES";
    const corpo = "# R\n\n## Seção\n\nTexto.\n";
    expect(lerModeloBase(aprovado(corpo, cab), "c.md").aprovacao).not.toBeNull();
    expect(recusa(aprovado(corpo, cab).replace("Texto.", "Texto mudado."))).toBe("c.md: o texto mudou depois da aprovação");
  });
});

describe("o cabeçalho do modelo-base tem lista fechada [F3-4]", () => {
  it("campo fora da lista recusa, inclusive o hash com erro de digitação", () => {
    expect(recusa(arquivo(`${PENDENTE}\nautor: X`))).toBe("c.md: campo desconhecido no cabeçalho: autor");
    expect(recusa(arquivo(`${APROVACAO}\nhash_do_txto: ${hashDoCorpo(CORPO)}`))).toBe("c.md: campo desconhecido no cabeçalho: hash_do_txto");
  });

  it("todos os campos da lista são aceitos", () => {
    const cab = "chave: r\nnome: R\nversao: 1\ntipo: INTERNAL_RULES";
    expect(lerModeloBase(aprovado("# R\n\n## S\n\nT.\n", cab), "c.md").tipo).toBe("INTERNAL_RULES");
  });
});

describe("os três textos reais e o script [F3-4]", () => {
  const reais = fs.readdirSync(PASTA).filter((f) => f.endsWith(".md")).sort();

  it("são três, todos pendentes e sem hash", () => {
    expect(reais).toEqual(["contrato-de-experiencia.md", "contrato-prazo-indeterminado.md", "regimento-interno.md"]);
    expect(modelosBase().map((b) => b.aprovacao)).toEqual([null, null, null]);
    for (const f of reais) expect(fs.readFileSync(path.join(PASTA, f), "utf8"), f).not.toMatch(/hash_do_texto/);
  });

  it.each(reais)("%s: o script imprime o hash que o leitor confere", (f) => {
    const real = path.join(PASTA, f);
    const doScript = execFileSync(TSX, [SCRIPT, real], { encoding: "utf8" }).trim();
    expect(doScript).toMatch(/^[0-9a-f]{64}$/);
    const texto = fs.readFileSync(real, "utf8");
    expect(doScript).toBe(hashDoArquivo(texto, f));
    const aprovadoReal = texto.replace(PENDENTE, `${APROVACAO}\nhash_do_texto: ${doScript}`);
    expect(aprovadoReal).not.toBe(texto);
    expect(lerModeloBase(aprovadoReal, f).aprovacao).toEqual({ aprovadoEm: "2026-12-01", parecer: "PJ-2026-001" });
    /* Uma frase a mais depois do parecer, e o mesmo hash deixa de valer. */
    expect(() => lerModeloBase(`${aprovadoReal.trimEnd()}\n\nFrase nova.\n`, f)).toThrow(`${f}: o texto mudou depois da aprovação`);
  });
});
