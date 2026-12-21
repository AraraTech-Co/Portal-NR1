import { describe, expect, it } from "vitest";
import { Recusa } from "../../src/helper/checklist-de-desligamento";
import {
  CANAL_ERRADO,
  analisarModelo,
  camposPedidos,
  conferirCanal,
  dividirEmSecoes,
  lerModeloBase,
  modelosBase,
  montarDocumento,
  validarCorpoDoModelo,
  valoresDaEmpresa,
  type DadosDaEmpresa,
} from "../../src/helper/contrato";
import { montarRegimento } from "../../../client/src/lib/regimento.ts";

/**
 * As regras puras do regimento (fase 3, fatia 2): o modelo-base por seções,
 * as variáveis por tipo, os valores da empresa e da filial, e o endereço do
 * canal de denúncia. [R1] [R2] [R3] [N2] [N4]
 */
const recusa = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    if (e instanceof Recusa) return e.message;
    throw e;
  }
  throw new Error("não recusou");
};

const ORG = "aaaaaaaa-0001-4000-8000-000000000001";
const CANAL = `http://localhost:5173/canal/${ORG}`;

const TITULOS = [
  "Jornada de trabalho",
  "Registro de ponto",
  "Conduta",
  "Uso de equipamentos e ferramentas",
  "Canal de denúncia",
  "Advertências e medidas disciplinares",
];

const DA_PESSOA = ["nome", "cpf", "matricula", "cargo", "admissao", "nascimento", "rg", "ctps", "pis", "endereco"];
const DA_EMPRESA = ["empregador", "cnpj", "unidade", "endereco_unidade", "data_de_hoje", "canal_de_denuncia"];

const cabecalho = (extra: string) => `---\nchave: r\nnome: R\nversao: 1\n${extra}situacao: A VALIDAR JURIDICAMENTE\n---\n`;

describe("modelo-base do regimento [R1]", () => {
  const r = modelosBase().find((b) => b.chave === "regimento-interno")!;

  it("é INTERNAL_RULES, com preâmbulo e as seis seções da spec, na ordem", () => {
    expect(r.tipo).toBe("INTERNAL_RULES");
    expect(r.secoes!.map((s) => s.titulo)).toEqual(TITULOS);
    expect(r.preambulo).toMatch(/^# REGIMENTO INTERNO/);
    expect(r.preambulo).not.toMatch(/^## /m);
    for (const s of r.secoes!) expect(s.corpo.length, s.titulo).toBeGreaterThan(0);
  });

  it("passa no validador do regimento, usa o canal e não tem dígito nem salário", () => {
    const { analise } = validarCorpoDoModelo(r.corpo, "INTERNAL_RULES");
    expect(analise.temSalario).toBe(false);
    expect(analise.daFicha).toContain("canal_de_denuncia");
    expect(analise.daFicha.every((k) => DA_EMPRESA.includes(k))).toBe(true);
    expect(r.secoes!.find((s) => s.titulo === "Canal de denúncia")!.corpo).toContain("{{canal_de_denuncia}}");
    expect(r.corpo.replace(/\{\{[a-z0-9_]+\}\}/g, "")).not.toMatch(/\d/);
  });

  it("o carregador lê o tipo: ausente é CONTRACT, desconhecido não carrega, regimento sem seção não carrega", () => {
    expect(lerModeloBase(cabecalho("") + "x", "c.md").tipo).toBe("CONTRACT");
    expect(lerModeloBase(cabecalho("") + "x", "c.md").secoes).toBeNull();
    expect(() => lerModeloBase(cabecalho("tipo: OUTRO\n") + "x", "o.md")).toThrow(/tipo desconhecido/);
    expect(() => lerModeloBase(cabecalho("tipo: INTERNAL_RULES\n") + "# só título", "r.md")).toThrow(/sem seções/);
    const lido = lerModeloBase(cabecalho("tipo: INTERNAL_RULES\n") + "Topo\n\n## Um\n\nA\n\n## Dois\nB", "r.md");
    expect([lido.tipo, lido.preambulo, lido.secoes]).toEqual(["INTERNAL_RULES", "Topo", [{ titulo: "Um", corpo: "A" }, { titulo: "Dois", corpo: "B" }]]);
  });

  it("dividir: sem preâmbulo, seção vazia e '##' no meio da linha", () => {
    expect(dividirEmSecoes("## A\nx ## y\n## B")).toEqual({ preambulo: "", secoes: [{ titulo: "A", corpo: "x ## y" }, { titulo: "B", corpo: "" }] });
    expect(dividirEmSecoes("### não é seção\n## A\nx").secoes).toEqual([{ titulo: "A", corpo: "x" }]);
  });
});

describe("variáveis por tipo [R2] [N2]", () => {
  for (const k of DA_PESSOA) {
    it(`{{${k}}} recusa no regimento, dizendo a linha, e passa no contrato`, () => {
      expect(recusa(() => analisarModelo(`Topo\n\n{{${k}}}`, "INTERNAL_RULES"))).toBe(`Linha 3: {{${k}}} é da ficha de uma pessoa; o regimento é da empresa.`);
      expect(analisarModelo(`{{${k}}}`, "CONTRACT").daFicha).toEqual([k]);
    });
  }

  it("salário e chave com cara de salário recusam no regimento", () => {
    for (const k of ["salario", "salario_base", "remuneracao"]) {
      expect(recusa(() => analisarModelo(`{{${k}}}`, "INTERNAL_RULES"))).toBe(`Linha 1: {{${k}}}. O regimento não leva salário.`);
    }
    expect(analisarModelo("{{salario}}", "CONTRACT").temSalario).toBe(true);
  });

  it("as variáveis da empresa e os campos livres passam nos dois tipos; o canal vale no contrato", () => {
    const corpo = DA_EMPRESA.map((k) => `{{${k}}}`).join(" ") + " {{jornada}}";
    for (const tipo of ["INTERNAL_RULES", "CONTRACT"] as const) {
      expect(analisarModelo(corpo, tipo)).toEqual({ daFicha: DA_EMPRESA, livres: ["jornada"], temSalario: false });
    }
  });

  it("tipo desconhecido recusa; validarCorpoDoModelo usa a regra do tipo", () => {
    expect(recusa(() => analisarModelo("x", "OUTRO" as never))).toBe("Tipo de modelo desconhecido.");
    expect(recusa(() => validarCorpoDoModelo("{{cpf}}", "INTERNAL_RULES"))).toMatch(/ficha de uma pessoa/);
    expect(validarCorpoDoModelo("{{cpf}}", "CONTRACT").analise.daFicha).toEqual(["cpf"]);
  });
});

describe("valores da empresa e da filial [R2]", () => {
  const dados = (o: Partial<DadosDaEmpresa> = {}): DadosDaEmpresa => ({
    unidade: "Loja Centro",
    enderecoDaUnidade: "Rua A, 10",
    razaoSocialDaFilial: "Loja Centro Ltda",
    cnpjDaFilial: "12345678000190",
    nomeDaEmpresa: "Grupo Exemplo",
    cnpjDaEmpresa: "99999999000199",
    hoje: new Date("2026-12-04T15:00:00Z"),
    ...o,
  });

  it("com filial: razão social, CNPJ, nome e endereço da filial; nada da pessoa", () => {
    const v = valoresDaEmpresa(dados());
    expect([v.empregador, v.cnpj, v.unidade, v.endereco_unidade, v.data_de_hoje]).toEqual([
      "Loja Centro Ltda",
      "12.345.678/0001-90",
      "Loja Centro",
      "Rua A, 10",
      "04/12/2026",
    ]);
    for (const k of [...DA_PESSOA, "canal_de_denuncia"] as const) expect(v[k as keyof typeof v], k).toBeNull();
  });

  it("empresa inteira: nome e CNPJ da empresa; unidade vazia vira campo pedido", () => {
    const v = valoresDaEmpresa(dados({ unidade: null, enderecoDaUnidade: null, razaoSocialDaFilial: null, cnpjDaFilial: null }));
    expect([v.empregador, v.cnpj, v.unidade, v.endereco_unidade]).toEqual(["Grupo Exemplo", "99.999.999/0001-99", null, null]);
    const a = analisarModelo("{{empregador}} {{unidade}} {{canal_de_denuncia}} {{jornada}}", "INTERNAL_RULES");
    expect(camposPedidos(a, v)).toEqual(["unidade", "canal_de_denuncia", "jornada"]);
    expect(montarDocumento("{{empregador}} — {{unidade}}", v, {}).faltando).toEqual(["unidade"]);
  });
});

describe("endereço do canal de denúncia [R3] [N4]", () => {
  it("o endereço desta empresa passa, com ou sem porta, http ou https, e com o Origin do mesmo host", () => {
    for (const v of [CANAL, `https://portal.exemplo.com.br/canal/${ORG}`, `http://127.0.0.1:8080/canal/${ORG}`]) {
      expect(() => conferirCanal(v, ORG, undefined), v).not.toThrow();
    }
    expect(() => conferirCanal(CANAL, ORG, "http://localhost:5173")).not.toThrow();
    expect(() => conferirCanal(`https://Portal.Exemplo.com/canal/${ORG}`, ORG, "https://portal.exemplo.com")).not.toThrow();
    expect(() => conferirCanal(CANAL, ORG, "null")).not.toThrow();
  });

  it("outra empresa, outro caminho, esquema, espaço, quebra, prefixo e sufixo recusam", () => {
    const errados = [
      `http://localhost:5173/canal/bbbbbbbb-0001-4000-8000-000000000001`,
      `http://localhost:5173/canal/${ORG}/x`,
      `http://localhost:5173/canal/${ORG}?x=1`,
      `http://localhost:5173/canal/${ORG}#x`,
      `http://localhost:5173/canal`,
      `http://localhost:5173/outro/${ORG}`,
      `javascript://localhost/canal/${ORG}`,
      `ftp://localhost/canal/${ORG}`,
      `x http://localhost/canal/${ORG}`,
      `http://localhost/canal/${ORG} `,
      `http://local host/canal/${ORG}`,
      `http://user@localhost/canal/${ORG}`,
      `http://localhost:5173/canal/${ORG}\n`,
      `//localhost/canal/${ORG}`,
      `/canal/${ORG}`,
      "",
    ];
    for (const v of errados) expect(recusa(() => conferirCanal(v, ORG, undefined)), JSON.stringify(v)).toBe(CANAL_ERRADO);
  });

  it("com Origin, o host tem de ser o dele", () => {
    expect(recusa(() => conferirCanal(CANAL, ORG, "http://192.168.0.10:5173"))).toBe(CANAL_ERRADO);
    expect(recusa(() => conferirCanal(CANAL, ORG, "http://localhost:5174"))).toBe(CANAL_ERRADO);
    expect(recusa(() => conferirCanal(CANAL, ORG, "não é url"))).toBe(CANAL_ERRADO);
  });

  it("o id da empresa entra literal na regra: ponto no id não vira curinga", () => {
    expect(() => conferirCanal("http://h/canal/a.b", "a.b", undefined)).not.toThrow();
    expect(recusa(() => conferirCanal("http://h/canal/aXb", "a.b", undefined))).toBe(CANAL_ERRADO);
  });
});

describe("o assistente monta o corpo [R5]", () => {
  const r = modelosBase().find((b) => b.chave === "regimento-interno")!;
  const todas = () => r.secoes!.map((s) => ({ titulo: s.titulo, texto: s.corpo, incluida: true }));

  it("com todas as seções e o texto-base, devolve o próprio modelo-base", () => {
    expect(montarRegimento(r.preambulo!, todas())).toBe(r.corpo);
  });

  it("sem uma seção, ela some inteira, e o resto continua dividindo e validando igual", () => {
    const secoes = todas().map((s) => (s.titulo === "Registro de ponto" ? { ...s, incluida: false } : s));
    const corpo = montarRegimento(r.preambulo!, secoes);
    expect(corpo).not.toMatch(/Registro de ponto|forma_de_registro_do_ponto/);
    expect(dividirEmSecoes(corpo).secoes.map((s) => s.titulo)).toEqual(TITULOS.filter((t) => t !== "Registro de ponto"));
    expect(validarCorpoDoModelo(corpo, "INTERNAL_RULES").analise.livres).not.toContain("forma_de_registro_do_ponto");
  });

  it("texto editado com variável da pessoa é recusado pelo servidor", () => {
    const secoes = todas().map((s, i) => (i === 0 ? { ...s, texto: "Bem-vindo, {{nome}}." } : s));
    expect(recusa(() => validarCorpoDoModelo(montarRegimento(r.preambulo!, secoes), "INTERNAL_RULES"))).toMatch(/\{\{nome\}\} é da ficha de uma pessoa/);
  });
});
