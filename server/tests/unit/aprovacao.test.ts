import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { montarRegimento, nadaTocado } from "../../../client/src/lib/regimento.ts";
import { validadoEm } from "../../../client/src/lib/validacao.ts";
import { WHOLE_ORG_PERMISSIONS, temEmpresaInteira } from "../../src/helper/alcance-dos-papeis";
import { aprovacaoDoModelo, baseAtual, hashDoArquivo, lerModeloBase, modelosBase, situacaoJuridica, type ModeloBase } from "../../src/helper/contrato";

/**
 * A aprovação jurídica (fatia 3-3): o cabeçalho do texto-base, a regra única
 * do modelo aprovado, o assistente sem corpo, o texto do rodapé e a
 * sentinela das guardas do envio. [C1] [C2] [A2] [A3] [B2]
 */

const CAB = (extra: string) => `---\nchave: r\nnome: R\nversao: 1\ntipo: INTERNAL_RULES\n${extra}\n---\n# R\n\n## Seção\n\nTexto.\n`;
const ler = (extra: string) => lerModeloBase(CAB(extra), "r.md");
/* O aprovado leva o hash do corpo; o corpo da fixture não depende do cabeçalho. [F3-4] */
const HASH = `\nhash_do_texto: ${hashDoArquivo(CAB("situacao: A VALIDAR JURIDICAMENTE"), "r.md")}`;
const recusa = (extra: string) => {
  try {
    ler(extra);
    return null;
  } catch (e) {
    return (e as Error).message;
  }
};

describe("o cabeçalho do texto-base [C1]", () => {
  it("A VALIDAR sem campos de aprovação: aprovacao nula", () => {
    expect(ler("situacao: A VALIDAR JURIDICAMENTE").aprovacao).toBeNull();
  });

  it("APROVADO com data do calendário e parecer PJ-AAAA-NNN: a aprovação vem com os dois", () => {
    expect(ler(`situacao: APROVADO\naprovado_em: 2026-12-01\nparecer: PJ-2026-001${HASH}`).aprovacao).toEqual({ aprovadoEm: "2026-12-01", parecer: "PJ-2026-001" });
  });

  it("toda outra combinação recusa o arquivo", () => {
    expect(recusa("situacao: APROVADO\nparecer: PJ-2026-001")).toMatch(/aprovado_em inválido/);
    expect(recusa("situacao: APROVADO\naprovado_em: 2026-02-30\nparecer: PJ-2026-001")).toMatch(/aprovado_em inválido/);
    expect(recusa("situacao: APROVADO\naprovado_em: 01/12/2026\nparecer: PJ-2026-001")).toMatch(/aprovado_em inválido/);
    expect(recusa("situacao: APROVADO\naprovado_em: 2026-12-01")).toMatch(/parecer inválido/);
    /* O código do parecer não identifica o advogado: nada de iniciais nem nome. */
    for (const p of ["PJ-2026-01", "PJ-26-001", "JS-2026-001", "PJ-2026-001-JS", "Dr. Fulano", "pj-2026-001", "PJ-2026-0001"]) {
      expect(recusa(`situacao: APROVADO\naprovado_em: 2026-12-01\nparecer: ${p}`), p).toMatch(/parecer inválido/);
    }
    expect(recusa("situacao: A VALIDAR JURIDICAMENTE\naprovado_em: 2026-12-01")).toMatch(/aprovação sem a situação APROVADO/);
    expect(recusa("situacao: A VALIDAR JURIDICAMENTE\nparecer: PJ-2026-001")).toMatch(/aprovação sem a situação APROVADO/);
    expect(recusa("situacao: aprovado\naprovado_em: 2026-12-01\nparecer: PJ-2026-001")).toMatch(/situação desconhecida/);
  });

  it("os três textos reais continuam A VALIDAR, e nenhum cabeçalho real tem nome ou OAB", () => {
    const bases = modelosBase();
    expect(bases.map((b) => b.aprovacao)).toEqual([null, null, null]);
    const pasta = path.resolve(__dirname, "../../config/modelos-de-documento");
    for (const f of fs.readdirSync(pasta).filter((x) => x.endsWith(".md"))) {
      const cab = fs.readFileSync(path.join(pasta, f), "utf8").split("\n---\n")[0];
      expect(cab, f).not.toMatch(/oab|revisor|advogad/i);
    }
  });

  it("o carregador não lê variável de ambiente: a pasta só muda por parâmetro [A7]", () => {
    const fonte = fs.readFileSync(path.resolve(__dirname, "../../src/helper/contrato.ts"), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
    expect(fonte).not.toMatch(/process\.env/);
  });
});

const BASE = lerModeloBase(CAB(`situacao: APROVADO\naprovado_em: 2026-12-01\nparecer: PJ-2026-001${HASH}`), "r.md");
const PENDENTE: ModeloBase = { ...BASE, aprovacao: null };
const V2: ModeloBase = { ...BASE, versao: 2 };

describe("situacaoJuridica: texto-base aprovado e corpo idêntico [C2]", () => {
  const modelo = (body: string, baseKey: string | null = "r", baseVersion: number | null = 1) => ({ baseKey, baseVersion, body });

  it("base aprovada, mesma chave e versão, corpo idêntico: APPROVED, com a aprovação da base", () => {
    expect(situacaoJuridica(modelo(BASE.corpo), [BASE])).toBe("APPROVED");
    expect(aprovacaoDoModelo(modelo(BASE.corpo), [BASE])).toEqual(BASE.aprovacao);
  });

  it("qualquer diferença dá PENDING: espaço, \\r\\n, outra versão, base pendente, sem base, base sumida", () => {
    expect(situacaoJuridica(modelo(`${BASE.corpo} `), [BASE])).toBe("PENDING");
    expect(situacaoJuridica(modelo(BASE.corpo.replace(/\n/g, "\r\n")), [BASE])).toBe("PENDING");
    expect(situacaoJuridica(modelo(BASE.corpo, "r", 2), [BASE])).toBe("PENDING");
    expect(situacaoJuridica(modelo(BASE.corpo), [V2])).toBe("PENDING");
    expect(situacaoJuridica(modelo(BASE.corpo), [PENDENTE])).toBe("PENDING");
    expect(situacaoJuridica(modelo(BASE.corpo, null, null), [BASE])).toBe("PENDING");
    expect(situacaoJuridica(modelo(BASE.corpo, "outra"), [BASE])).toBe("PENDING");
    expect(situacaoJuridica(modelo(BASE.corpo, "r", null), [BASE])).toBe("PENDING");
  });

  it("base_atual: a versão e a situação do texto-base atual; null sem base", () => {
    expect(baseAtual({ baseKey: "r" }, [V2])).toEqual({ versao: 2, situacao: "APPROVED" });
    expect(baseAtual({ baseKey: "r" }, [PENDENTE])).toEqual({ versao: 1, situacao: "PENDING" });
    expect(baseAtual({ baseKey: null }, [BASE])).toBeNull();
    expect(baseAtual({ baseKey: "outra" }, [BASE])).toBeNull();
  });
});

describe("o assistente sem corpo quando nada foi tocado [A2]", () => {
  const real = modelosBase().find((b) => b.chave === "regimento-interno")!;
  const base = { preambulo: real.preambulo!, secoes: real.secoes! };
  const todas = () => base.secoes.map((s) => ({ titulo: s.titulo, texto: s.corpo, incluida: true }));

  it("tudo intocado: nadaTocado, e o corpo montado é o próprio texto-base", () => {
    expect(nadaTocado(base, base.preambulo, todas())).toBe(true);
    expect(montarRegimento(base.preambulo, todas())).toBe(real.corpo);
  });

  it("qualquer toque: abertura, seção desmarcada, texto mudado ou seção a menos", () => {
    expect(nadaTocado(base, `${base.preambulo} `, todas())).toBe(false);
    expect(nadaTocado(base, base.preambulo, todas().map((s, i) => (i === 2 ? { ...s, incluida: false } : s)))).toBe(false);
    expect(nadaTocado(base, base.preambulo, todas().map((s, i) => (i === 0 ? { ...s, texto: `${s.texto}.` } : s)))).toBe(false);
    expect(nadaTocado(base, base.preambulo, todas().slice(1))).toBe(false);
  });
});

describe("o rodapé do validado é o mesmo no papel e no PDF [C3] [B2]", () => {
  it("o texto da tela e o do servidor são iguais", () => {
    const fonte = fs.readFileSync(path.resolve(__dirname, "../../src/controller/FerramentaContratoController.ts"), "utf8");
    expect(fonte).toContain("`Texto-base validado juridicamente em ${data}. Os campos preenchidos são de responsabilidade da empresa.`");
    expect(validadoEm("2026-12-01")).toBe("Texto-base validado juridicamente em 01/12/2026. Os campos preenchidos são de responsabilidade da empresa.");
  });
});

describe("sentinela das guardas do envio para ciência [A3]", () => {
  /*
   * Hoje todo papel com escrita em ferramenta_contrato também escreve em
   * documentos_rh e alcança a empresa inteira: o 403 de documentos_rh e o
   * 403/400 do alcance não são alcançáveis pela rota de ciência com papel
   * real, e são testados com a matriz trocada (integração) e pelo helper. No
   * dia em que esta sentinela falhar, os ramos passam a ser alcançáveis, e o
   * teste da rota com o papel real tem de ser escrito.
   */
  it("todo papel com ferramenta_contrato:write tem documentos_rh:write e empresa inteira", () => {
    const matriz = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../config/module-access.json"), "utf8")) as Record<string, Record<string, string>>;
    const escrevem = Object.entries(matriz).filter(([, m]) => m.ferramenta_contrato === "write").map(([papel]) => papel);
    expect(escrevem.sort()).toEqual(["master", "owner", "rh"]);
    for (const papel of escrevem) {
      expect(matriz[papel].documentos_rh, papel).toBe("write");
      expect(temEmpresaInteira(papel), papel).toBe(true);
    }
    expect(WHOLE_ORG_PERMISSIONS).toEqual(expect.arrayContaining(["master", "owner", "rh"]));
  });
});

describe("a migration da 3-3 só cria [C4]", () => {
  it("duas colunas anuláveis, um índice único e uma FK, todos protegidos", () => {
    const sql = fs.readFileSync(path.resolve(__dirname, "../../../prisma/migrations/20261205010000_ciencia_do_regimento/migration.sql"), "utf8");
    const comandos = sql
      .replace(/--.*$/gm, "")
      .split(/;\s*(?:\n|$)/)
      .map((c) => c.replace(/\s+/g, " ").trim())
      .filter(Boolean);
    expect(comandos).toEqual([
      'ALTER TABLE "GeneratedDocument" ADD COLUMN IF NOT EXISTS "legalReviewedAt" DATE',
      'ALTER TABLE "GeneratedDocument" ADD COLUMN IF NOT EXISTS "hrDocumentId" TEXT',
      'CREATE UNIQUE INDEX IF NOT EXISTS "GeneratedDocument_hrDocumentId_key" ON "GeneratedDocument"("hrDocumentId")',
      'DO $$ BEGIN ALTER TABLE "GeneratedDocument" ADD CONSTRAINT "GeneratedDocument_hrDocumentId_fkey" FOREIGN KEY ("hrDocumentId") REFERENCES "HrDocument"("id") ON DELETE SET NULL ON UPDATE CASCADE',
      "EXCEPTION WHEN duplicate_object THEN NULL",
      "END $$",
    ]);
  });
});
