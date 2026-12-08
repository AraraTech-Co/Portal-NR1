import { describe, expect, it } from "vitest";
import {
  MAX_CICLO,
  MIN_CICLO,
  MODELOS_INICIAIS,
  alternarPosicao,
  corpoDoPadrao,
  crescerCiclo,
  encolherCiclo,
  horarioDosMinutos,
  minutosDoHorario,
  previaDoCiclo,
  problemaDoCiclo,
  problemaDoPadrao,
  type FormularioDoPadrao,
} from "../../../client/src/lib/escala";
import { PADROES_INICIAIS, iniciaisEscolhidos, validarPadrao } from "../../src/helper/escala";
import { Recusa } from "../../src/helper/checklist-de-desligamento";

/**
 * O editor do padrão de escala na tela: ciclo em quadradinhos, horas em
 * 08:00, a edição que não mexe no ativo e os modelos prontos escolhidos um a
 * um. [U1]
 */
const base: FormularioDoPadrao = { nome: "6x1", tipo: "CYCLE", dias: [], ciclo: "TTTTTTF", horario: "08:00", observacao: "" };

describe("ciclo em quadradinhos [U1]", () => {
  it("alterna só a posição clicada, e fora do ciclo não muda nada", () => {
    expect(alternarPosicao("TTF", 0)).toBe("FTF");
    expect(alternarPosicao("TTF", 2)).toBe("TTT");
    expect(alternarPosicao("TTF", 3)).toBe("TTF");
    expect(alternarPosicao("TTF", -1)).toBe("TTF");
    expect(alternarPosicao("TTF", 1.5)).toBe("TTF");
  });

  it("cresce e encolhe pelo fim, sem passar de 2 a 28", () => {
    expect([MIN_CICLO, MAX_CICLO]).toEqual([2, 28]);
    expect(crescerCiclo("TF")).toBe("TFF");
    expect(crescerCiclo("T".repeat(27) + "F")).toHaveLength(28);
    expect(crescerCiclo("T".repeat(27) + "F")).toBe("T".repeat(27) + "F");
    expect(encolherCiclo("TFF")).toBe("TF");
    expect(encolherCiclo("TF")).toBe("TF");
  });

  it("a prévia repete o ciclo pelos 14 dias", () => {
    expect(previaDoCiclo("TF").join("")).toBe("TFTFTFTFTFTFTF");
    expect(previaDoCiclo("TTTTTTF").join("")).toBe("TTTTTTFTTTTTTF");
    expect(previaDoCiclo("TTF", 4).join("")).toBe("TTFT");
    expect(previaDoCiclo("")).toEqual([]);
  });

  it("recusa o que o servidor recusa: só trabalho, só folga, curto ou longo demais", () => {
    expect(problemaDoCiclo("TTTTTTF")).toBeNull();
    expect(problemaDoCiclo("TF")).toBeNull();
    expect(problemaDoCiclo("T".repeat(27) + "F")).toBeNull();
    expect(problemaDoCiclo("TTTT")).toMatch(/folga/);
    expect(problemaDoCiclo("FFFF")).toMatch(/trabalho/);
    expect(problemaDoCiclo("T")).toMatch(/2 a 28/);
    expect(problemaDoCiclo("T".repeat(28) + "F")).toMatch(/2 a 28/);
    for (const c of ["TTTTTTF", "TF", "T".repeat(27) + "F", "TTTT", "FFFF", "T", "T".repeat(28) + "F"]) {
      const servidorAceita = (() => {
        try {
          validarPadrao({ nome: "x", tipo: "CYCLE", ciclo: c });
          return true;
        } catch (e) {
          if (e instanceof Recusa) return false;
          throw e;
        }
      })();
      expect(problemaDoCiclo(c) === null, c).toBe(servidorAceita);
    }
  });
});

describe("horas por dia em 08:00 [U1]", () => {
  it("converte dentro de 1 a 1440 minutos, como o servidor", () => {
    expect(minutosDoHorario("08:00")).toBe(480);
    expect(minutosDoHorario("7:20")).toBe(440);
    expect(minutosDoHorario(" 12:00 ")).toBe(720);
    expect(minutosDoHorario("00:01")).toBe(1);
    expect(minutosDoHorario("24:00")).toBe(1440);
    expect(minutosDoHorario("")).toBeNull();
    expect(minutosDoHorario("   ")).toBeNull();
  });

  it("recusa 00:00, passar de 24:00, minuto acima de 59 e lixo", () => {
    for (const ruim of ["00:00", "24:01", "25:00", "8:60", "8", "480", "08h00", "8:5", "abc", "-1:00", "08:00:00"]) {
      expect(minutosDoHorario(ruim), ruim).toBeUndefined();
    }
  });

  it("volta para o campo no mesmo formato", () => {
    expect(horarioDosMinutos(480)).toBe("08:00");
    expect(horarioDosMinutos(440)).toBe("07:20");
    expect(horarioDosMinutos(1440)).toBe("24:00");
    expect(horarioDosMinutos(1)).toBe("00:01");
    expect(horarioDosMinutos(null)).toBe("");
    for (const m of [1, 59, 60, 440, 480, 1439, 1440]) expect(minutosDoHorario(horarioDosMinutos(m))).toBe(m);
  });
});

describe("salvar o padrão [U1]", () => {
  it("não deixa salvar sem nome, com hora ruim, semana sem dia ou ciclo que o servidor recusa", () => {
    expect(problemaDoPadrao(base)).toBeNull();
    expect(problemaDoPadrao({ ...base, horario: "" })).toBeNull();
    expect(problemaDoPadrao({ ...base, nome: "  " })).toMatch(/nome/);
    expect(problemaDoPadrao({ ...base, horario: "00:00" })).toMatch(/Horas/);
    expect(problemaDoPadrao({ ...base, ciclo: "TTTTTTT" })).toMatch(/folga/);
    expect(problemaDoPadrao({ ...base, ciclo: "FFFFFFF" })).toMatch(/trabalho/);
    expect(problemaDoPadrao({ ...base, tipo: "WEEKLY", dias: [] })).toMatch(/dia de trabalho/);
    expect(problemaDoPadrao({ ...base, tipo: "WEEKLY", dias: [1], ciclo: "TTTT" })).toBeNull();
  });

  it("na edição o corpo não leva ativo; o padrão novo nasce ativo", () => {
    const edicao = corpoDoPadrao(base, true);
    expect(Object.keys(edicao)).not.toContain("ativo");
    expect(edicao).toEqual({ nome: "6x1", tipo: "CYCLE", ciclo: "TTTTTTF", dias_da_semana: [], minutos_por_dia: 480, observacao: null });
    expect(corpoDoPadrao(base, false)).toEqual({ ...edicao, ativo: true });
  });

  it("semana manda os dias e ciclo nulo; vazio vira nulo; o nome sai aparado", () => {
    const corpo = corpoDoPadrao({ ...base, nome: " Loja ", tipo: "WEEKLY", dias: [1, 3], horario: "", observacao: "  " }, true);
    expect(corpo).toEqual({ nome: "Loja", tipo: "WEEKLY", dias_da_semana: [1, 3], ciclo: null, minutos_por_dia: null, observacao: null });
    expect(() => validarPadrao(corpo)).not.toThrow();
  });
});

describe("modelos prontos escolhidos um a um [U1]", () => {
  it("a tela oferece exatamente os modelos que o servidor cria, com o mesmo formato", () => {
    expect(MODELOS_INICIAIS.map((m) => [m.nome, m.tipo, m.tipo === "WEEKLY" ? m.dias_da_semana : m.ciclo])).toEqual(
      PADROES_INICIAIS.map((p) => [p.nome, p.tipo, p.tipo === "WEEKLY" ? p.diasDaSemana : p.ciclo]),
    );
  });

  it("sem nomes, os quatro; com nomes, só os escolhidos e na ordem dos modelos", () => {
    expect(iniciaisEscolhidos(undefined)).toBe(PADROES_INICIAIS);
    expect(iniciaisEscolhidos({})).toBe(PADROES_INICIAIS);
    expect(iniciaisEscolhidos({ nomes: ["4x2", "6x1"] }).map((p) => p.nome)).toEqual(["6x1", "4x2"]);
    expect(iniciaisEscolhidos({ nomes: ["12x36"] }).map((p) => p.nome)).toEqual(["12x36"]);
  });

  it("lista vazia, nome desconhecido, repetido ou de outro tipo dão recusa", () => {
    for (const [corpo, msg] of [
      [{ nomes: [] }, /ao menos um/],
      [{ nomes: "6x1" }, /ao menos um/],
      [{ nomes: ["6x2"] }, /desconhecido/],
      [{ nomes: ["6x1", "6x1"] }, /repetido/],
      [{ nomes: [1] }, /desconhecido/],
      [[], /Corpo inválido/],
      ["6x1", /Corpo inválido/],
    ] as const) {
      expect(() => iniciaisEscolhidos(corpo), JSON.stringify(corpo)).toThrow(Recusa);
      expect(() => iniciaisEscolhidos(corpo)).toThrow(msg);
    }
  });
});
