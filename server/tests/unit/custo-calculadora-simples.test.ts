import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  NOME_DO_OUTRO_BENEFICIO,
  calcularCusto,
  reaisNoCampo,
  regimeAutomatico,
  regimesVigentes,
  type Aliquotas,
  type Entradas,
} from "../../../client/src/lib/custo-funcionario";
import { lerEntradas, type TextoDasEntradas } from "../../../client/src/pages/custo-comum";

/**
 * A calculadora de custo mais simples: benefícios acrescentados com nome, o
 * valor formatado ao sair do campo, o regime decidido pelas tabelas e a
 * fiação da tela (sem renderizador no projeto, lida no código). Alíquotas
 * fictícias, só para a aritmética. [U2]
 */
const FICTICIA: Aliquotas = {
  versao: 1,
  encargos: [{ nome: "Patronal", percentual: 20 }],
  fgtsPercentual: 8,
  provisoes: { decimoTerceiroFracao: 1 / 12, feriasFracao: 1 / 12, tercoFeriasFracao: 1 / 3, encargosSobreProvisoes: false },
  valeTransporteDescontoPercentual: 6,
};
const ENTRADAS: Entradas = {
  salario: 250000,
  horaExtra: 0,
  adicionalNoturno: 0,
  insalubridadePericulosidade: 0,
  valeTransporte: 0,
  valeRefeicao: 60000,
  planoDeSaude: 0,
  outrosBeneficios: 0,
};
const beneficios = (r: ReturnType<typeof calcularCusto>) => r.linhas.filter((l) => l.grupo === "beneficios").map((l) => [l.nome, l.centavos]);

describe("benefícios acrescentados na tela [U2]", () => {
  it("cada um vira uma linha com o nome dado e entra no subtotal e no total", () => {
    const sem = calcularCusto(ENTRADAS, FICTICIA);
    const com = calcularCusto(ENTRADAS, FICTICIA, [
      { nome: "Auxílio-creche", centavos: 35000 },
      { nome: " Seguro de vida ", centavos: 4990 },
    ]);
    expect(beneficios(com)).toEqual([
      ["Vale-refeição / alimentação", 60000],
      ["Auxílio-creche", 35000],
      ["Seguro de vida", 4990],
    ]);
    expect(com.porGrupo.beneficios).toBe(sem.porGrupo.beneficios + 39990);
    expect(com.mensal).toBe(sem.mensal + 39990);
    expect(com.anual).toBe(com.mensal * 12);
    expect(com.porGrupo.encargos).toBe(sem.porGrupo.encargos);
  });

  it("sem nome vira 'Outro benefício'; valor zero não gera linha; dois com o mesmo nome valem os dois", () => {
    expect(NOME_DO_OUTRO_BENEFICIO).toBe("Outro benefício");
    const r = calcularCusto(ENTRADAS, FICTICIA, [
      { nome: "  ", centavos: 1000 },
      { nome: "Zerado", centavos: 0 },
      { nome: "Bônus", centavos: 500 },
      { nome: "Bônus", centavos: 700 },
    ]);
    expect(beneficios(r)).toEqual([
      ["Vale-refeição / alimentação", 60000],
      ["Outro benefício", 1000],
      ["Bônus", 500],
      ["Bônus", 700],
    ]);
  });

  it("valor negativo ou com fração de centavo é recusado, como nas entradas", () => {
    for (const centavos of [-1, 0.5, Number.NaN, Infinity]) {
      expect(() => calcularCusto(ENTRADAS, FICTICIA, [{ nome: "x", centavos }]), String(centavos)).toThrow(/benefício 1/);
    }
    expect(() => calcularCusto(ENTRADAS, FICTICIA, [{ nome: "a", centavos: 1 }, { nome: "b", centavos: -5 }])).toThrow(/benefício 2/);
  });

  it("sem a lista, a conta é a de sempre", () => {
    expect(calcularCusto(ENTRADAS, FICTICIA, [])).toEqual(calcularCusto(ENTRADAS, FICTICIA));
  });
});

describe("valor em reais ao sair do campo [U2]", () => {
  it("formata o que é válido e deixa vazio e inválido como estão", () => {
    expect(reaisNoCampo("2500")).toBe("2.500,00");
    expect(reaisNoCampo("2.500")).toBe("2.500,00");
    expect(reaisNoCampo("2500,5")).toBe("2.500,50");
    expect(reaisNoCampo("1234567,89")).toBe("1.234.567,89");
    expect(reaisNoCampo("0")).toBe("0,00");
    expect(reaisNoCampo("R$ 10")).toBe("10,00");
    expect(reaisNoCampo("")).toBe("");
    expect(reaisNoCampo("  ")).toBe("  ");
    expect(reaisNoCampo("2,500.00")).toBe("2,500.00");
    expect(reaisNoCampo("abc")).toBe("abc");
  });
});

describe("regime decidido pelas tabelas [U2]", () => {
  const t = (regime: string, vigente: boolean) => ({ regime, vigente });

  it("só PRESUMIDO vigente dá PRESUMIDO, mesmo com o atual em SIMPLES", () => {
    expect(regimeAutomatico([t("PRESUMIDO", true)], "SIMPLES")).toBe("PRESUMIDO");
    expect(regimeAutomatico([t("PRESUMIDO", true), t("SIMPLES", false)], "SIMPLES")).toBe("PRESUMIDO");
  });

  it("com várias, fica o atual se tem tabela; senão, o primeiro vigente", () => {
    const varias = [t("REAL", true), t("PRESUMIDO", true)];
    expect(regimeAutomatico(varias, "PRESUMIDO")).toBe("PRESUMIDO");
    expect(regimeAutomatico(varias, "SIMPLES")).toBe("REAL");
  });

  it("sem nenhuma vigente, não mexe", () => {
    expect(regimeAutomatico([], "SIMPLES")).toBe("SIMPLES");
    expect(regimeAutomatico([t("REAL", false)], "PRESUMIDO")).toBe("PRESUMIDO");
  });

  it("os vigentes saem sem repetir, na ordem das tabelas", () => {
    expect(regimesVigentes([t("REAL", true), t("SIMPLES", false), t("REAL", true), t("PRESUMIDO", true)])).toEqual(["REAL", "PRESUMIDO"]);
  });
});

const CAMPOS = [
  { chave: "salario", rotulo: "Salário bruto mensal" },
  { chave: "planoDeSaude", rotulo: "Plano de saúde" },
] as const;
const TEXTO = { salario: "2.500,00", horaExtra: "", adicionalNoturno: "", insalubridadePericulosidade: "", valeTransporte: "", valeRefeicao: "", planoDeSaude: "", outrosBeneficios: "" } as TextoDasEntradas;

describe("ler o que foi digitado [U2]", () => {
  it("tudo válido: valores e a lista com o nome dado", () => {
    const r = lerEntradas(TEXTO, [{ id: 1, nome: "Creche", valor: "350" }], [...CAMPOS]);
    expect(r.valores).toEqual({ salario: 250000, planoDeSaude: 0 });
    expect(r.outros).toEqual([{ nome: "Creche", centavos: 35000 }]);
    expect(r.invalidos).toEqual({ campos: [], outros: [], rotulos: [] });
  });

  it("um benefício acrescentado com valor inválido deixa a conta sem valores e entra no aviso", () => {
    const r = lerEntradas(TEXTO, [{ id: 7, nome: "Creche", valor: "12.34" }], [...CAMPOS]);
    expect(r.valores).toBeNull();
    expect(r.outros).toBeNull();
    expect(r.invalidos).toEqual({ campos: [], outros: [7], rotulos: ["Creche"] });
  });

  it("o inválido é marcado pelo id: o mesmo nome de um campo fixo ou de outro benefício não acende junto", () => {
    const r = lerEntradas(
      { ...TEXTO, planoDeSaude: "100" },
      [
        { id: 3, nome: "Plano de saúde", valor: "abc" },
        { id: 4, nome: "Bônus", valor: "10" },
        { id: 5, nome: "Bônus", valor: "1,234" },
        { id: 6, nome: "", valor: "x" },
      ],
      [...CAMPOS],
    );
    expect(r.invalidos.campos).toEqual([]);
    expect(r.invalidos.outros).toEqual([3, 5, 6]);
    expect(r.invalidos.rotulos).toEqual(["Plano de saúde", "Bônus", "benefício 4"]);
  });

  it("campo fixo inválido é marcado pela chave", () => {
    const r = lerEntradas({ ...TEXTO, salario: "2,500.00" }, [], [...CAMPOS]);
    expect(r.valores).toBeNull();
    expect(r.invalidos).toEqual({ campos: ["salario"], outros: [], rotulos: ["Salário bruto mensal"] });
  });
});

const semComentarios = (codigo: string) => codigo.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const TELA = semComentarios(readFileSync(join(__dirname, "../../../client/src/pages/CustoFuncionarioPage.tsx"), "utf8"));
const ocorrencias = (trecho: string) => TELA.split(trecho).length - 1;
const corpoDe = (funcao: string, proxima: string) => TELA.slice(TELA.indexOf(`function ${funcao}(`), TELA.indexOf(`function ${proxima}(`));

describe("fiação da calculadora [U2]", () => {
  it("os benefícios acrescentados moram no pai e passam em comum: trocar de aba não os perde", () => {
    expect(ocorrencias("useState<BeneficioNaTela[]>([])")).toBe(1);
    expect(corpoDe("CustoFuncionarioPage", "CampoReais")).toContain("useState<BeneficioNaTela[]>([])");
    expect(corpoDe("CustoFuncionarioPage", "CampoReais")).toContain("texto, setTexto, outros, setOutros };");
    expect(corpoDe("Calculadora", "GrupoDeLinhas")).not.toContain("useState<BeneficioNaTela");
  });

  it("o regime automático passa pelo estado comum e roda de novo quando as tabelas mudam", () => {
    const pai = corpoDe("CustoFuncionarioPage", "CampoReais");
    expect(pai).toContain("if (dados) setRegime((atual) => regimeAutomatico(dados.tabelas, atual));\n  }, [dados]);");
    expect(ocorrencias("regimeAutomatico(")).toBe(1);
    expect(pai).toContain("setDados(t);");
  });

  it("a conta recebe a lista; as linhas usam id ou índice como chave, nunca o nome", () => {
    expect(ocorrencias("calcularCusto(entradas.valores, tabela.aliquotas, entradas.outros)")).toBe(1);
    expect(ocorrencias("const entradas = useMemo(() => lerEntradas(texto, outros, CAMPOS), [texto, outros]);")).toBe(1);
    expect(ocorrencias("invalido={entradas.invalidos.outros.includes(o.id)}")).toBe(1);
    expect(ocorrencias("entradas.invalidos.campos.includes(chave)")).toBe(1);
    expect(ocorrencias("key={o.id}")).toBe(1);
    expect(TELA).not.toMatch(/key=\{[^}]*nome[^}]*\}/);
    expect(TELA).not.toMatch(/key=\{`\$\{[^}]*\}-\$\{l\.nome\}`\}/);
  });

  it("com valor inválido, o resumo pede a correção em vez do salário", () => {
    const resumo = corpoDe("Calculadora", "GrupoDeLinhas");
    expect(resumo).toContain(`{entradas.invalidos.rotulos.length > 0
                    ? "Corrija o valor marcado para ver o custo."
                    : "Digite o salário para ver o custo."}`);
    expect(ocorrencias("Digite o salário para ver o custo.")).toBe(1);
  });

  it("o resumo leva a Tabelas e regras quando falta tabela", () => {
    expect(ocorrencias("irParaTabelas={() => setAba(\"tabelas\")}")).toBe(1);
    expect(ocorrencias("onClick={irParaTabelas}")).toBe(2);
  });
});
