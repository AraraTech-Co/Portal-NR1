import { describe, expect, it } from "vitest";
import { agruparFuncoes, contarRepetidas, type FuncaoDaFilial } from "../../../client/src/lib/funcoes-da-filial";
import { lerLinhas, type FilialDaEmpresa, type FuncaoDaEmpresa } from "../../../client/src/lib/planilha";

/** A tela "Todas as funções" agrupa pela mesma regra do "Conferir" da planilha. */
const f = (id: string, name: string, sector_name = "Loja"): FuncaoDaFilial => ({
  id,
  name,
  cbo2002: null,
  sector_id: `s-${sector_name}`,
  sector_name,
  sector_archived: false,
  people: 0,
  activities: 0,
  aliases: [],
});

describe("agruparFuncoes", () => {
  it("CAIXA e Caixa, em setores diferentes, ficam no mesmo grupo e marcadas como repetidas", () => {
    const grupos = agruparFuncoes([f("1", "CAIXA", "Loja"), f("2", "Estoquista"), f("3", "Caixa", "Frente")]);
    expect(grupos.map((g) => [g.funcoes.map((x) => x.id), g.repetida])).toEqual([
      [["3", "1"], true],
      [["2"], false],
    ]);
  });

  it("REPOSITOR e REPOSITORA são a mesma função; COM OP CAIXA e CAIXA não", () => {
    const grupos = agruparFuncoes([f("1", "REPOSITOR"), f("2", "REPOSITORA"), f("3", "COM OP CAIXA"), f("4", "CAIXA")]);
    expect(grupos.filter((g) => g.repetida).map((g) => g.funcoes.map((x) => x.id).sort())).toEqual([["1", "2"]]);
    expect(contarRepetidas([f("1", "REPOSITOR"), f("2", "REPOSITORA"), f("3", "COM OP CAIXA"), f("4", "CAIXA")])).toBe(1);
  });

  it("a busca vai pela chave: 'repositora' acha Repositor; sem acerto, nenhum grupo", () => {
    const lista = [f("1", "Repositor"), f("2", "Encarregada de loja")];
    expect(agruparFuncoes(lista, "repositora").map((g) => g.funcoes[0]!.id)).toEqual(["1"]);
    expect(agruparFuncoes(lista, "ENCARREGADO").map((g) => g.funcoes[0]!.id)).toEqual(["2"]);
    expect(agruparFuncoes(lista, "gerente")).toEqual([]);
  });

  it("o que a tela marca como repetida é o que o Conferir recusa", () => {
    const nomes = ["CAIXA", "Caixa", "FAXINEIRA", "Faxineiro", "Repositor", "COM OP CAIXA"];
    const daTela = agruparFuncoes(nomes.map((n, i) => f(String(i), n)));
    const loja: FilialDaEmpresa = { id: "loja", name: "Loja", taxId: null, payrollCode: null };
    expect(daTela.filter((g) => g.repetida)).toHaveLength(2);
    for (const g of daTela) {
      const funcoes: FuncaoDaEmpresa[] = nomes.map((n, i) => ({ id: String(i), name: n, establishment: loja }));
      const lido = lerLinhas(`nome;funcao;filial\nAna;${g.funcoes[0]!.name};Loja`, funcoes, [], { papeis: {}, vinculos: {} }, [loja]);
      const recusada = lido.problems.some((p) => p.includes("funções equivalentes"));
      expect(recusada, g.chave).toBe(g.repetida);
    }
  });
});
