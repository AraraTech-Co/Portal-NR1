import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { Recusa } from "../../src/helper/checklist-de-desligamento";
import {
  LIMITE_DE_LIVRES,
  LIMITE_DO_VALOR,
  MARCADOR_DO_SALARIO,
  analisarModelo,
  camposPedidos,
  lerModeloBase,
  modelosBase,
  montarDocumento,
  pareceSalario,
  validarCampos,
  validarCorpoDoModelo,
  validarNomeDoModelo,
  valoresDaFicha,
  type DadosDaFicha,
} from "../../src/helper/contrato";

/**
 * As regras puras do contrato (fase 3-1): sintaxe das variáveis, salário por
 * outro nome, campos estritos, valores da ficha e modelos-base. [F3] [A1] [A2]
 * [A3] [B2]
 */
const recusa = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    expect(e).toBeInstanceOf(Recusa);
    return (e as Error).message;
  }
  throw new Error("não recusou");
};

const ficha = (x: Partial<DadosDaFicha> = {}): DadosDaFicha => ({
  nome: "Ana Souza",
  cpf: "12345678901",
  matricula: "074",
  cargo: "Operadora",
  admissao: new Date("2026-03-02T00:00:00Z"),
  nascimento: new Date("1990-07-09T00:00:00Z"),
  unidade: "Fábrica Centro",
  enderecoDaUnidade: "Rua A, 10",
  razaoSocialDaFilial: "Fábrica Centro Ltda",
  cnpjDaFilial: "12345678000190",
  nomeDaEmpresa: "Grupo Exemplo",
  cnpjDaEmpresa: "99999999000199",
  rg: "12.345.678-9",
  ctpsNumero: "1234567",
  ctpsSerie: "0012",
  ctpsUf: "SP",
  pis: "12345678901",
  endereco: "Rua B, 20",
  complemento: "ap 3",
  bairro: "Centro",
  cidade: "Campinas",
  hoje: new Date("2026-12-05T02:30:00Z"),
  ...x,
});

describe("sintaxe das variáveis [A1]", () => {
  it("reconhece ficha, livres e salário, sem repetir, na ordem", () => {
    const a = analisarModelo("{{nome}} {{cpf}} {{jornada}} {{nome}} {{salario}} {{prazo_da_experiencia}} {{jornada}}", "CONTRACT");
    expect(a).toEqual({ daFicha: ["nome", "cpf"], livres: ["jornada", "prazo_da_experiencia"], temSalario: true });
  });

  for (const [corpo, linha] of [
    ["Linha 1\n{{ nome }}", 2],
    ["{{Nome}}", 1],
    ["a\nb\n{{nome}", 3],
    ["nome}}", 1],
    ["{{{nome}}}", 1],
    ["{{nome}}}", 1],
    ["{{nome-x}}", 1],
    ["{{1nome}}", 1],
    ["{{}}", 1],
    ["texto {{", 1],
  ] as const) {
    it(`malformada: ${JSON.stringify(corpo)} recusa dizendo a linha ${linha}`, () => {
      expect(recusa(() => analisarModelo(corpo, "CONTRACT"))).toMatch(new RegExp(`^Variável malformada na linha ${linha}: `));
    });
  }

  it("chave longa demais e caractere de controle recusam", () => {
    expect(recusa(() => analisarModelo(`{{${"a".repeat(41)}}}`, "CONTRACT"))).toMatch(/longa demais/);
    expect(analisarModelo(`{{${"a".repeat(40)}}}`, "CONTRACT").livres).toHaveLength(1);
    expect(recusa(() => analisarModelo("a\u0000b", "CONTRACT"))).toMatch(/controle/);
    expect(analisarModelo("a\n\tb\r\n", "CONTRACT").livres).toEqual([]);
  });

  it(`até ${LIMITE_DE_LIVRES} campos livres`, () => {
    const corpo = (n: number) => Array.from({ length: n }, (_, i) => `{{campo_${i}}}`).join(" ");
    expect(analisarModelo(corpo(LIMITE_DE_LIVRES), "CONTRACT").livres).toHaveLength(LIMITE_DE_LIVRES);
    expect(recusa(() => analisarModelo(corpo(LIMITE_DE_LIVRES + 1), "CONTRACT"))).toMatch(/31 campos livres/);
  });

  it("até 100 KB", () => {
    expect(analisarModelo("a".repeat(100 * 1024), "CONTRACT").livres).toEqual([]);
    expect(recusa(() => analisarModelo("a".repeat(100 * 1024 + 1), "CONTRACT"))).toMatch(/100 KB/);
    expect(recusa(() => analisarModelo("é".repeat(51 * 1024), "CONTRACT"))).toMatch(/100 KB/);
  });

  it("nome e corpo do modelo", () => {
    expect(validarNomeDoModelo("  Contrato\nCLT  ")).toBe("Contrato CLT");
    expect(recusa(() => validarNomeDoModelo(" "))).toMatch(/nome/);
    expect(recusa(() => validarNomeDoModelo("x".repeat(121)))).toMatch(/120/);
    expect(recusa(() => validarCorpoDoModelo("  \n", "CONTRACT"))).toMatch(/texto/);
    expect(validarCorpoDoModelo("a\r\nb\rc", "CONTRACT").corpo).toBe("a\nb\nc");
  });
});

describe("o salário por outro nome [B2]", () => {
  for (const chave of ["remuneracao", "salario_base", "valor_do_salario", "salarial", "remunerado", "piso_salarial"]) {
    it(`{{${chave}}} recusa ao salvar e manda usar {{salario}}`, () => {
      expect(pareceSalario(chave)).toBe(true);
      expect(recusa(() => analisarModelo(`Linha\n{{${chave}}}`, "CONTRACT"))).toBe(`Linha 2: {{${chave}}}. Use {{salario}}: o salário não é gravado.`);
    });
  }

  it("{{salario}} é a reservada e passa", () => {
    expect(pareceSalario("salario")).toBe(false);
    expect(analisarModelo("{{salario}}", "CONTRACT")).toEqual({ daFicha: [], livres: [], temSalario: true });
  });

  it("chaves comuns não parecem salário", () => {
    for (const c of ["jornada", "horario", "cidade", "sala", "remu"]) expect(pareceSalario(c)).toBe(false);
  });
});

describe("campos estritos [B2] [A2] [A3]", () => {
  const pedidos = ["rg", "jornada"];

  it("aceita só as chaves pedidas, numa linha só, e descarta vazias", () => {
    expect(validarCampos({ rg: " 1\n2 ", jornada: "" }, pedidos)).toEqual({ rg: "1 2" });
    expect(validarCampos(undefined, pedidos)).toEqual({});
  });

  it("salário e chave com cara de salário recusam, mesmo se pedidas", () => {
    expect(recusa(() => validarCampos({ salario: "1000" }, [...pedidos, "salario"]))).toMatch(/salário não vai ao servidor/);
    expect(recusa(() => validarCampos({ remuneracao: "1000" }, [...pedidos, "remuneracao"]))).toMatch(/salário não vai ao servidor/);
  });

  it("chave acentuada com cara de salário recusa pelo salário, não como campo qualquer", () => {
    for (const chave of ["salário", "Remuneração", "SALÁRIO_BASE"]) {
      expect(recusa(() => validarCampos({ [chave]: "1000" }, pedidos))).toBe("O salário não vai ao servidor: ele é informado só na impressão.");
    }
  });

  it("chave não pedida recusa (inclusive variável da ficha que tem valor)", () => {
    expect(recusa(() => validarCampos({ cpf: "000" }, pedidos))).toBe("Campo não pedido por este modelo: cpf.");
  });

  it("valor não texto e acima do teto recusam, sem cortar", () => {
    expect(recusa(() => validarCampos({ rg: 1 }, pedidos))).toMatch(/texto/);
    expect(recusa(() => validarCampos([], pedidos))).toMatch(/objeto/);
    expect(validarCampos({ rg: "x".repeat(LIMITE_DO_VALOR) }, pedidos).rg).toHaveLength(LIMITE_DO_VALOR);
    expect(recusa(() => validarCampos({ rg: "x".repeat(LIMITE_DO_VALOR + 1) }, pedidos))).toMatch(/500/);
  });

  it("pedidos = livres + variáveis da ficha vazias", () => {
    const a = analisarModelo("{{nome}} {{rg}} {{pis}} {{jornada}}", "CONTRACT");
    expect(camposPedidos(a, valoresDaFicha(ficha({ rg: null, pis: "  " })))).toEqual(["rg", "pis", "jornada"]);
    expect(camposPedidos(a, valoresDaFicha(ficha()))).toEqual(["jornada"]);
  });
});

describe("valores da ficha", () => {
  it("formata CPF, CNPJ, datas, CTPS e endereço; empregador e CNPJ da filial", () => {
    const v = valoresDaFicha(ficha());
    expect(v).toEqual({
      nome: "Ana Souza",
      cpf: "123.456.789-01",
      matricula: "074",
      cargo: "Operadora",
      admissao: "02/03/2026",
      nascimento: "09/07/1990",
      unidade: "Fábrica Centro",
      endereco_unidade: "Rua A, 10",
      empregador: "Fábrica Centro Ltda",
      cnpj: "12.345.678/0001-90",
      rg: "12.345.678-9",
      ctps: "1234567, série 0012, SP",
      pis: "12345678901",
      endereco: "Rua B, 20, ap 3, Centro, Campinas",
      data_de_hoje: "04/12/2026",
      canal_de_denuncia: null,
    });
  });

  it("sem razão social e CNPJ da filial, usa os da empresa; vazio vira null", () => {
    const v = valoresDaFicha(ficha({ razaoSocialDaFilial: " ", cnpjDaFilial: null, cpf: null, ctpsNumero: null, endereco: null, complemento: null, bairro: null, cidade: null, admissao: null }));
    expect(v.empregador).toBe("Grupo Exemplo");
    expect(v.cnpj).toBe("99.999.999/0001-99");
    expect([v.cpf, v.ctps, v.endereco, v.admissao]).toEqual([null, null, null, null]);
  });
});

describe("montar o documento [B1] [N2]", () => {
  it("troca as variáveis, escapa os valores e põe o marcador do salário sem escape", () => {
    const { conteudo, faltando } = montarDocumento("{{nome}}, CPF {{cpf}}: {{salario}}. {{jornada}}", valoresDaFicha(ficha()), { jornada: "44h - seg. a sex." });
    expect(faltando).toEqual([]);
    expect(conteudo).toBe(`Ana Souza, CPF 123\\.456\\.789\\-01: ${MARCADOR_DO_SALARIO}. 44h \\- seg\\. a sex\\.`);
  });

  it("o que falta sai marcado e listado uma vez", () => {
    const { conteudo, faltando } = montarDocumento("{{rg}} {{jornada}} {{rg}}", valoresDaFicha(ficha({ rg: null })), {});
    expect(faltando).toEqual(["rg", "jornada"]);
    expect(conteudo).toBe("\\[a preencher\\: rg\\] \\[a preencher\\: jornada\\] \\[a preencher\\: rg\\]");
  });

  it("o campo preenchido completa a variável vazia da ficha", () => {
    expect(montarDocumento("RG {{rg}}", valoresDaFicha(ficha({ rg: null })), { rg: "99" }).conteudo).toBe("RG 99");
  });

  it("o valor da ficha prevalece sobre um campo de mesmo nome", () => {
    expect(montarDocumento("CPF {{cpf}}", valoresDaFicha(ficha()), { cpf: "000" }).conteudo).toBe("CPF 123\\.456\\.789\\-01");
  });
});

describe("modelos-base", () => {
  it("os arquivos carregam, marcados A VALIDAR, e passam no validador do POST /modelos pela regra do tipo", () => {
    const bases = modelosBase();
    expect(bases.map((b) => [b.chave, b.versao, b.tipo])).toEqual([
      ["contrato-de-experiencia", 1, "CONTRACT"],
      ["contrato-prazo-indeterminado", 1, "CONTRACT"],
      ["regimento-interno", 1, "INTERNAL_RULES"],
    ]);
    for (const b of bases.filter((x) => x.tipo === "CONTRACT")) {
      const { analise } = validarCorpoDoModelo(b.corpo, b.tipo);
      expect([b.preambulo, b.secoes]).toEqual([null, null]);
      expect(analise.temSalario).toBe(true);
      expect(analise.livres).not.toContain("salario");
      /* Todo número jurídico é campo livre: fora a numeração das cláusulas, nenhum dígito no texto-base. */
      expect(b.corpo.replace(/\{\{[a-z0-9_]+\}\}/g, "").replace(/[Cc]láusula \d+ª/g, "")).not.toMatch(/\d/);
    }
  });

  it("arquivo sem cabeçalho, sem versão ou com situação desconhecida não carrega", () => {
    expect(() => lerModeloBase("texto", "x.md")).toThrow(/cabeçalho/);
    expect(() => lerModeloBase("---\nchave: a\nnome: A\nversao: 0\nsituacao: A VALIDAR JURIDICAMENTE\n---\nx", "x.md")).toThrow(/incompleto/);
    expect(() => lerModeloBase("---\nchave: a\nnome: A\nversao: 1\nsituacao: VALIDADO\n---\nx", "x.md")).toThrow(/situação desconhecida/);
  });
});

describe("a migration só cria [F3]", () => {
  it("dois tipos, duas tabelas, índices e FKs, todos protegidos", () => {
    const sql = fs.readFileSync(path.resolve(__dirname, "../../../prisma/migrations/20261204060000_contrato_e_regimento/migration.sql"), "utf8");
    const comandos = sql
      .replace(/--.*$/gm, "")
      .split(/;\s*(?:\n|$)/)
      .map((c) => c.replace(/\s+/g, " ").trim())
      .filter(Boolean);
    for (const c of comandos) {
      const ok =
        /^DO \$\$ BEGIN CREATE TYPE "(DocTemplateKind|LegalReviewStatus)" AS ENUM \(/.test(c) ||
        /^CREATE TABLE IF NOT EXISTS "(DocTemplate|GeneratedDocument)" \(/.test(c) ||
        /^CREATE INDEX IF NOT EXISTS "/.test(c) ||
        /^DO \$\$ BEGIN ALTER TABLE "(DocTemplate|GeneratedDocument)" ADD CONSTRAINT "\w+_fkey" FOREIGN KEY/.test(c) ||
        /^EXCEPTION WHEN duplicate_object THEN NULL$/.test(c) ||
        /^END \$\$$/.test(c);
      expect(ok, c).toBe(true);
    }
    expect(sql.replace(/--.*$/gm, "").replace(/ON (DELETE|UPDATE) (CASCADE|SET NULL)/g, "")).not.toMatch(/\b(DROP|UPDATE|DELETE|INSERT|RENAME|ALTER TYPE|ALTER COLUMN)\b/i);
  });
});
