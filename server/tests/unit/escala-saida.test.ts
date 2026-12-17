import { describe, expect, it } from "vitest";
import { corpoDoAviso, foraDaEscala, type TipoDeDia } from "../../src/helper/escala";
import { conferirSaida, diasDaMudancaDeSaida, validarSaida } from "../../src/helper/escala-incluir";

/**
 * "Sai a partir de", a parte pura: o dia da saída já é fora da escala, o
 * corpo do pedido, o dia dentro do mês e depois da entrada, o que sai e o
 * que volta quando a data muda, e a linha da pessoa no aviso.
 */
const d = (s: string) => new Date(`${s}T00:00:00Z`);
const MES = "2027-03";

describe("foraDaEscala com a saída", () => {
  const p = { desligadoEm: null, admitidoEm: null, saiEm: d(`${MES}-15`) };
  it("o dia da saída e os seguintes ficam fora; o anterior, dentro", () => {
    expect([foraDaEscala(p, d(`${MES}-14`)), foraDaEscala(p, d(`${MES}-15`)), foraDaEscala(p, d(`${MES}-16`))]).toEqual([false, true, true]);
  });
  it("sem saída, o mês inteiro; com desligamento antes, vale o que vem primeiro", () => {
    expect(foraDaEscala({ desligadoEm: null, admitidoEm: null, saiEm: null }, d(`${MES}-31`))).toBe(false);
    expect(foraDaEscala({ desligadoEm: null, admitidoEm: null }, d(`${MES}-31`))).toBe(false);
    expect(foraDaEscala({ ...p, desligadoEm: d(`${MES}-10`) }, d(`${MES}-11`))).toBe(true);
  });
});

describe("validarSaida", () => {
  it("aceita o dia ou vazio", () => {
    expect(validarSaida({ sai_em: `${MES}-15` })).toEqual(d(`${MES}-15`));
    expect(validarSaida({ sai_em: null })).toBeNull();
  });
  it("recusa corpo, campo e dia que não servem", () => {
    const casos: [unknown, string][] = [
      [null, "Corpo inválido"],
      [[], "Corpo inválido"],
      ["2027-03-15", "Corpo inválido"],
      [{}, "Informe o dia"],
      [{ sai_em: `${MES}-15`, pessoa: "x" }, "Campo desconhecido: pessoa"],
      [{ sai_em: "15/03/2027" }, "Dia da saída inválido"],
      [{ sai_em: `${MES}-32` }, "Dia da saída inválido"],
      [{ sai_em: "" }, "Dia da saída inválido"],
      [{ sai_em: 15 }, "Dia da saída inválido"],
    ];
    for (const [corpo, texto] of casos) expect(() => validarSaida(corpo), JSON.stringify(corpo)).toThrow(texto);
  });
});

describe("conferirSaida", () => {
  it("primeiro e último dia do mês servem; o dia da entrada também", () => {
    expect(() => conferirSaida(MES, d(`${MES}-01`), null)).not.toThrow();
    expect(() => conferirSaida(MES, d(`${MES}-31`), null)).not.toThrow();
    expect(() => conferirSaida(MES, d(`${MES}-10`), d(`${MES}-10`))).not.toThrow();
  });
  it("fora do mês ou antes da entrada, não", () => {
    expect(() => conferirSaida(MES, d("2027-02-28"), null)).toThrow("não é do mês");
    expect(() => conferirSaida(MES, d("2027-04-01"), null)).toThrow("não é do mês");
    expect(() => conferirSaida(MES, d(`${MES}-09`), d(`${MES}-10`))).toThrow("antes de a pessoa entrar");
  });
});

describe("diasDaMudancaDeSaida", () => {
  it("marcar ou antecipar apaga a partir do dia novo", () => {
    expect(diasDaMudancaDeSaida(null, d(`${MES}-15`))).toEqual({ apagarDesde: d(`${MES}-15`), voltam: null });
    expect(diasDaMudancaDeSaida(d(`${MES}-20`), d(`${MES}-15`))).toEqual({ apagarDesde: d(`${MES}-15`), voltam: null });
  });
  it("adiar ou cancelar devolve do dia antigo até o novo, ou até o fim", () => {
    expect(diasDaMudancaDeSaida(d(`${MES}-15`), d(`${MES}-20`))).toEqual({ apagarDesde: null, voltam: { de: d(`${MES}-15`), ate: d(`${MES}-20`) } });
    expect(diasDaMudancaDeSaida(d(`${MES}-15`), null)).toEqual({ apagarDesde: null, voltam: { de: d(`${MES}-15`), ate: null } });
  });
  it("a mesma data não mexe em nada", () => {
    expect(diasDaMudancaDeSaida(null, null)).toEqual({ apagarDesde: null, voltam: null });
    expect(diasDaMudancaDeSaida(d(`${MES}-15`), d(`${MES}-15`))).toEqual({ apagarDesde: null, voltam: null });
  });
});

describe("o aviso da publicação", () => {
  const c = (profileId: string, dia: string, tipo: TipoDeDia) => ({ profileId, dia: d(`${MES}-${dia}`), tipo, inicio: null, fim: null });
  const aviso = (pessoas: Parameters<typeof corpoDoAviso>[0]["pessoas"]) =>
    corpoDoAviso({
      mes: MES,
      filial: "Loja",
      setor: null,
      padrao: "5x2",
      pessoas,
      celulas: [c("a", "07", "OFF"), c("a", "20", "OFF"), c("b", "07", "OFF"), c("e", "02", "OFF"), c("e", "16", "OFF")],
    });

  it("quem sai no meio aparece até o dia anterior, sem as folgas de depois", () => {
    const corpo = aviso([
      { profileId: "a", nome: "Ana", desligadoEm: null, saiEm: d(`${MES}-15`) },
      { profileId: "b", nome: "Bia", desligadoEm: null },
    ]);
    expect(corpo).toContain("- **Ana**: até o dia 14; folga 07.");
    expect(corpo).toContain("- **Bia**: folga 07.");
  });
  it("saída no dia 1, ou no dia em que entrou, não aparece", () => {
    const corpo = aviso([
      { profileId: "a", nome: "Ana", desligadoEm: null, saiEm: d(`${MES}-01`) },
      { profileId: "e", nome: "Edu", desligadoEm: null, admitidoEm: d(`${MES}-10`), saiEm: d(`${MES}-10`) },
      { profileId: "b", nome: "Bia", desligadoEm: null },
    ]);
    expect(corpo).not.toContain("Ana");
    expect(corpo).not.toContain("Edu");
    expect(corpo).toContain("- **Bia**: folga 07.");
  });
  it("entrou no meio e sai no meio: as duas datas", () => {
    const corpo = aviso([{ profileId: "e", nome: "Edu", desligadoEm: null, admitidoEm: d(`${MES}-10`), saiEm: d(`${MES}-20`) }]);
    expect(corpo).toContain("- **Edu**: começa no dia 10; até o dia 19; folga 16.");
  });
  it("saída no dia 2 com admissão antiga: aparece até o dia 01", () => {
    const corpo = aviso([{ profileId: "e", nome: "Edu", desligadoEm: null, admitidoEm: d("2020-01-10"), saiEm: d(`${MES}-02`) }]);
    expect(corpo).toContain("- **Edu**: até o dia 01.");
  });
});
