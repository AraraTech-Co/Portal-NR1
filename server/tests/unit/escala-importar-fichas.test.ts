import { describe, expect, it } from "vitest";
import {
  MAX_LINHAS_DA_IMPORTACAO,
  cargaDoTexto,
  conferirLinhas,
  diaDoTexto,
  grupoDoTexto,
  lerLinhas,
  type Contexto,
  type FichaAtual,
  type LinhaDaImportacao,
  type PessoaDaFilial,
} from "../../src/helper/escala-importar-fichas";
import { Recusa } from "../../src/helper/checklist-de-desligamento";
import { linhasDaPlanilhaDeFichas } from "../../../client/src/lib/escala-importar-fichas";
import { gerarXlsx, lerXlsx } from "../../../client/src/lib/xlsx";
import { CABECALHO_DO_MODELO } from "../../../client/src/lib/escala-importar-fichas";

/**
 * Escala 5x2-6: a conferência da planilha de fichas, sem banco. O Portal é o
 * cadastro oficial: só o vazio da ficha é gravado, a divergência aparece e
 * não grava, e a matrícula que não casa, repete, é de outra filial ou casa
 * com outro nome vai para revisão. Dados fictícios. [5x2-6]
 */

const linha = (n: number, x: Partial<LinhaDaImportacao> = {}): LinhaDaImportacao => ({
  linha: n,
  matricula: "",
  nome: "",
  codigo_empresa: "",
  carga: "",
  turno: "",
  folga: "",
  grupo: "",
  restricoes: "",
  ...x,
});

const FICHA_VAZIA: FichaAtual = {
  id: "ficha-1",
  weeklyMinutes: null,
  shiftId: null,
  fixedDayOff: null,
  sundayGroup: null,
  restrictions: null,
  breakStart: null,
  leadsStoreId: null,
};

function contexto(pessoas: [string, PessoaDaFilial][], extra: Partial<Contexto> = {}): Contexto {
  return {
    codigoDaFilial: "0683",
    pessoasDaFilial: new Map(pessoas),
    outrasFiliais: new Map(),
    turnos: [
      { id: "t1", nome: "T1 abertura", ativo: true },
      { id: "t2", nome: "T2 intermediário", ativo: true },
      { id: "t9", nome: "Antigo", ativo: false },
    ],
    ...extra,
  };
}

const ana: PessoaDaFilial = { id: "p-ana", nome: "Ana Lima", desligada: false, ficha: null };

describe("célula da planilha [5x2-6]", () => {
  it("carga em horas, inteira ou com minutos; fração do dia é recusada", () => {
    expect(cargaDoTexto("42")).toBe(2520);
    expect(cargaDoTexto("42:00")).toBe(2520);
    expect(cargaDoTexto("8:24")).toBe(504);
    expect(cargaDoTexto("42h")).toBe(2520);
    expect(cargaDoTexto("44h30")).toBe(2670);
    expect(cargaDoTexto("1.75")).toBeNull();
    expect(cargaDoTexto("42,5")).toBeNull();
    expect(cargaDoTexto("0")).toBeNull();
    expect(cargaDoTexto("abc")).toBeNull();
    expect(cargaDoTexto("42:75")).toBeNull();
  });

  it("dia pelo nome, nunca por número; domingo tem resposta própria", () => {
    expect(diaDoTexto("Segunda")).toBe(1);
    expect(diaDoTexto("terça-feira")).toBe(2);
    expect(diaDoTexto("TERCA")).toBe(2);
    expect(diaDoTexto("Qui")).toBe(4);
    expect(diaDoTexto("sábado")).toBe(6);
    expect(diaDoTexto("Sab.")).toBe(6);
    expect(diaDoTexto("Domingo")).toBe("domingo");
    expect(diaDoTexto("1")).toBeNull();
    expect(diaDoTexto("feriado")).toBeNull();
  });

  it("grupo A ou B", () => {
    expect(grupoDoTexto("a")).toBe("A");
    expect(grupoDoTexto("Grupo B")).toBe("B");
    expect(grupoDoTexto("C")).toBeNull();
  });
});

describe("corpo da importação [5x2-6]", () => {
  it("aceita texto, vazio e nulo; recusa o resto sem conferir nada", () => {
    const [l] = lerLinhas([{ linha: 2, matricula: " 74 ", carga: null }]);
    expect(l).toEqual(linha(2, { matricula: "74" }));
    expect(() => lerLinhas([])).toThrow(Recusa);
    expect(() => lerLinhas("x")).toThrow(Recusa);
    expect(() => lerLinhas([{ linha: 2, salario: "1" }])).toThrow(/desconhecido: salario/);
    expect(() => lerLinhas([{ linha: 0 }])).toThrow(Recusa);
    expect(() => lerLinhas([{ linha: 2 }, { linha: 2 }])).toThrow(/duas vezes/);
    expect(() => lerLinhas([{ linha: 2, carga: 42 }])).toThrow(/texto/);
    expect(() => lerLinhas([{ linha: 2, restricoes: "x".repeat(501) }])).toThrow(/500/);
    const muitas = Array.from({ length: MAX_LINHAS_DA_IMPORTACAO + 1 }, (_, i) => ({ linha: i + 2 }));
    expect(() => lerLinhas(muitas)).toThrow(/Divida/);
  });
});

describe("conferência das linhas [5x2-6]", () => {
  it("AC-02: novo entra, divergência não grava, matrícula repetida vai para revisão", () => {
    const beto: PessoaDaFilial = {
      id: "p-beto",
      nome: "Beto Souza",
      desligada: false,
      ficha: { ...FICHA_VAZIA, id: "f-beto", weeklyMinutes: 2520, shiftId: "t1" },
    };
    const caio: PessoaDaFilial = { id: "p-caio", nome: "Caio Reis", desligada: false, ficha: null };
    const ctx = contexto([
      ["74", ana],
      ["75", beto],
      ["76", caio],
    ]);
    const r = conferirLinhas(
      [
        linha(2, { matricula: "000074", nome: "ANA LIMA", carga: "42", turno: "t1 abertura", folga: "Quinta", grupo: "A" }),
        linha(3, { matricula: "75", nome: "Beto Souza", carga: "44", turno: "T2 Intermediario", restricoes: "Não fecha a loja" }),
        linha(4, { matricula: "76", carga: "42" }),
        linha(5, { matricula: "76", carga: "40" }),
      ],
      ctx,
    );
    expect(r[0]!.situacao).toBe("nova");
    expect(r[0]!.gravar).toEqual({ weeklyMinutes: 2520, shiftId: "t1", fixedDayOff: 4, sundayGroup: "A" });
    expect(r[0]!.pessoa).toEqual({ id: "p-ana", nome: "Ana Lima" });

    /* Carga e turno divergem: só a restrição, que está vazia, seria gravada. */
    expect(r[1]!.situacao).toBe("completa");
    expect(r[1]!.gravar).toEqual({ restrictions: "Não fecha a loja" });
    expect(r[1]!.campos.map((c) => [c.campo, c.estado])).toEqual([
      ["carga", "diverge"],
      ["turno", "diverge"],
      ["restricoes", "falta"],
    ]);
    expect(r[1]!.campos[1]).toMatchObject({ portal: "T1 abertura", planilha: "T2 intermediário" });

    for (const i of [2, 3]) {
      expect(r[i]!.situacao).toBe("revisao");
      expect(r[i]!.gravar).toEqual({});
      expect(r[i]!.motivos[0]).toMatch(/repetida na planilha \(linhas 4, 5\)/);
    }
  });

  it("só divergência e igual não gravam nada", () => {
    const beto: PessoaDaFilial = { id: "p-beto", nome: "Beto", desligada: false, ficha: { ...FICHA_VAZIA, weeklyMinutes: 2520, fixedDayOff: 6 } };
    const r = conferirLinhas([linha(2, { matricula: "75", carga: "44" }), linha(3, { matricula: "76", carga: "42", folga: "sábado" }), linha(4, { matricula: "77" })], contexto([
      ["75", beto],
      ["76", { ...beto, id: "p-dois" }],
      ["77", { ...beto, id: "p-tres" }],
    ]));
    expect(r.map((l) => l.situacao)).toEqual(["diverge", "igual", "sem_dado"]);
    expect(r.every((l) => Object.keys(l.gravar).length === 0)).toBe(true);
  });

  it("matrícula que não casa: nunca pelo nome, e transferência só com o mesmo nome", () => {
    const ctx = contexto([["74", ana]], {
      outrasFiliais: new Map([
        ["80", [{ nome: "Davi Melo", filial: "Loja Centro" }]],
        ["81", [{ nome: "Outra Pessoa", filial: "Loja Centro" }]],
      ]),
    });
    const r = conferirLinhas(
      [
        linha(2, { nome: "Ana Lima", carga: "42" }),
        linha(3, { matricula: "80", nome: "davi  melo", carga: "42" }),
        linha(4, { matricula: "81", nome: "Fabio", carga: "42" }),
        linha(5, { matricula: "99", nome: "Ana Lima", carga: "42" }),
      ],
      ctx,
    );
    expect(r.map((l) => l.situacao)).toEqual(["revisao", "revisao", "revisao", "revisao"]);
    expect(r[0]!.motivos[0]).toMatch(/sem matrícula/);
    expect(r[1]!.motivos[0]).toMatch(/possível transferência: a matrícula está em Loja Centro/);
    expect(r[2]!.motivos[0]).toMatch(/não está nesta filial/);
    expect(r[3]!.motivos[0]).toMatch(/não está nesta filial/);
    expect(r.every((l) => l.pessoa === null)).toBe(true);
  });

  it("nome que não confere, pessoa desligada e Cód. Empresa de outra filial vão para revisão", () => {
    const ctx = contexto([
      ["74", ana],
      ["75", { ...ana, id: "p-x", nome: "Xavier", desligada: true }],
    ]);
    const r = conferirLinhas(
      [
        linha(2, { matricula: "74", nome: "Bruna Lima", carga: "42" }),
        linha(3, { matricula: "75", carga: "42" }),
      ],
      ctx,
    );
    expect(r[0]!.situacao).toBe("revisao");
    expect(r[0]!.motivos[0]).toMatch(/o nome não confere: no Portal a matrícula é de Ana Lima/);
    expect(r[1]!.situacao).toBe("revisao");
    expect(r[1]!.motivos[0]).toMatch(/desligada/);
    const [outra] = conferirLinhas([linha(4, { matricula: "74", codigo_empresa: "0682", carga: "42" })], ctx);
    expect(outra!.situacao).toBe("revisao");
    expect(outra!.motivos[0]).toMatch(/0682 é de outra filial/);
    /* Sem zero à esquerda é o mesmo código: a linha segue. */
    const mesma = conferirLinhas([linha(4, { matricula: "74", codigo_empresa: "683", carga: "42" })], ctx);
    expect(mesma[0]!.situacao).toBe("nova");
  });

  it("valor que não serve deixa a linha com erro, sem gravar nenhum campo", () => {
    const ctx = contexto([["74", ana]]);
    const casos: [Partial<LinhaDaImportacao>, RegExp][] = [
      [{ carga: "1.75", turno: "T1 abertura" }, /escreva em horas/],
      [{ turno: "T7" }, /não há turno "T7"/],
      [{ turno: "Antigo" }, /desativado/],
      [{ folga: "Domingo" }, /domingo segue a regra da função/],
      [{ folga: "3" }, /escreva o dia/],
      [{ grupo: "C" }, /A ou B/],
      [{ restricoes: "linha\u0007" }, /controle/],
    ];
    for (const [x, motivo] of casos) {
      const [l] = conferirLinhas([linha(2, { matricula: "74", ...x })], ctx);
      expect(l!.situacao, JSON.stringify(x)).toBe("erro");
      expect(l!.motivos.join(" "), JSON.stringify(x)).toMatch(motivo);
      expect(l!.gravar).toEqual({});
    }
  });

  it("a ficha que ficaria passa pela regra da tela: segunda não é folga fixa de quem alterna", () => {
    const comGrupo: PessoaDaFilial = { ...ana, ficha: { ...FICHA_VAZIA, sundayGroup: "B" } };
    const [l] = conferirLinhas([linha(2, { matricula: "74", folga: "segunda" })], contexto([["74", comGrupo]]));
    expect(l!.situacao).toBe("erro");
    expect(l!.motivos[0]).toMatch(/segunda-feira não pode ser a folga fixa/);
    expect(l!.gravar).toEqual({});
  });

  it("o turno desativado que já é o da ficha confere como igual", () => {
    const comAntigo: PessoaDaFilial = { ...ana, ficha: { ...FICHA_VAZIA, shiftId: "t9" } };
    const [l] = conferirLinhas([linha(2, { matricula: "74", turno: "antigo" })], contexto([["74", comAntigo]]));
    expect(l!.situacao).toBe("igual");
  });
});

describe("a planilha no navegador [5x2-6]", () => {
  it("acha o cabeçalho do modelo e numera como o Excel, sem as linhas em branco", async () => {
    const bytes = gerarXlsx([CABECALHO_DO_MODELO, ["074", "Ana Lima", "", "42", "T1 abertura", "Quinta", "A", ""], [], ["75", "Beto", "", "", "", "", "", "Não fecha"]]);
    const lido = linhasDaPlanilhaDeFichas(await lerXlsx(bytes));
    expect("linhas" in lido).toBe(true);
    if (!("linhas" in lido)) return;
    expect(lido.linhas).toEqual([
      { linha: 2, matricula: "074", nome: "Ana Lima", codigo_empresa: "", carga: "42", turno: "T1 abertura", folga: "Quinta", grupo: "A", restricoes: "" },
      { linha: 4, matricula: "75", nome: "Beto", codigo_empresa: "", carga: "", turno: "", folga: "", grupo: "", restricoes: "Não fecha" },
    ]);
  });

  it("lê a planilha da folha pelo Cód. Func. e ignora o resto, inclusive o salário", () => {
    const lido = linhasDaPlanilhaDeFichas([
      ["Relatório de funcionários"],
      ["Cód. Empresa", "Empresa", "Cód. Func.", "Nome", "CPF", "Salário", "Cargo"],
      ["0683", "Loja", "74", "Ana Lima", "000.000.000-00", "9999", "Caixa"],
    ]);
    expect(lido).toEqual({
      linhas: [{ linha: 3, matricula: "74", nome: "Ana Lima", codigo_empresa: "0683", carga: "", turno: "", folga: "", grupo: "", restricoes: "" }],
      colunas: ["codigo_empresa", "matricula", "nome"],
    });
  });

  it("sem coluna de matrícula, com coluna repetida ou sem linhas: diz o porquê", () => {
    expect(linhasDaPlanilhaDeFichas([["Nome", "Turno"], ["Ana", "T1"]])).toEqual({ erro: expect.stringMatching(/Matrícula/) });
    expect(linhasDaPlanilhaDeFichas([["Matrícula", "Turno", "turno"], ["1", "T1", "T2"]])).toEqual({ erro: expect.stringMatching(/"Turno" aparece duas vezes/) });
    expect(linhasDaPlanilhaDeFichas([["Matrícula"], [""]])).toEqual({ erro: expect.stringMatching(/não tem linhas/) });
  });
});
