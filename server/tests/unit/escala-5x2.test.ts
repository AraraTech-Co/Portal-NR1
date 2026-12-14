import { describe, expect, it } from "vitest";
import {
  TURNOS_DE_REFERENCIA,
  folgaFixaQueVale,
  horasDoTurno,
  minutosDoHorario,
  validarFicha,
  validarJornada,
  validarRegraDeFolga,
  validarTurno,
} from "../../src/helper/escala-5x2";
import {
  FOLGAS_DE_REFERENCIA,
  JORNADA_DE_REFERENCIA,
  minutosDoTexto,
  problemaDaRegra,
  textoDosMinutos,
} from "../../../client/src/lib/escala-5x2";

/** Escala 5x2, cadastro: as validações puras e as referências do cliente. [5x2-1] */

const msg = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    return (e as Error).message;
  }
  return null;
};

describe("turno [5x2-1]", () => {
  it("horário HH:MM de 00:00 a 23:59", () => {
    expect(["00:00", "08:00", "23:59"].map(minutosDoHorario)).toEqual([0, 480, 1439]);
    expect(["24:00", "8:00", "08:60", "0800", "", null, 480].map(minutosDoHorario)).toEqual([null, null, null, null, null, null, null]);
  });
  it("presença atravessa a meia-noite; trabalho é presença menos almoço", () => {
    expect(horasDoTurno({ entrada: "08:00", saida: "17:24", almocoMinutos: 60 })).toEqual({ presenca: 564, trabalho: 504 });
    expect(horasDoTurno({ entrada: "22:00", saida: "06:00", almocoMinutos: 60 })).toEqual({ presenca: 480, trabalho: 420 });
  });
  it("recusa saída igual, almoço do tamanho da jornada e nome vazio", () => {
    const t = { nome: "T", entrada: "08:00", saida: "09:00", almoco_minutos: 59 };
    expect(validarTurno(t)).toEqual({ nome: "T", entrada: "08:00", saida: "09:00", almocoMinutos: 59, almocoInicios: [], ativo: true });
    expect(msg(() => validarTurno({ ...t, almoco_minutos: 60 }))).toContain("menor que a jornada");
    expect(msg(() => validarTurno({ ...t, saida: "08:00" }))).toContain("igual à entrada");
    expect(msg(() => validarTurno({ ...t, nome: "a\u0007" }))).toContain("controle");
    expect(msg(() => validarTurno({ ...t, nome: "x".repeat(61) }))).toContain("60");
  });
  it("os turnos de referência do cliente passam na validação", () => {
    for (const r of TURNOS_DE_REFERENCIA) {
      expect(validarTurno({ nome: r.nome, entrada: r.entrada, saida: r.saida, almoco_minutos: r.almocoMinutos }).nome).toBe(r.nome);
    }
  });
});

describe("regra de folga [5x2-1]", () => {
  it("toda linha da referência do cliente passa no servidor e no formulário", () => {
    for (const r of FOLGAS_DE_REFERENCIA) {
      const { nome: _n, ...corpo } = r;
      expect(validarRegraDeFolga(corpo), r.nome).toEqual({ folgaFixa: r.folga_fixa, domingo: r.domingo, diasComplementares: r.dias_complementares });
      expect(problemaDaRegra(corpo), r.nome).toBeNull();
    }
  });
  it("o formulário recusa o mesmo que o servidor", () => {
    const casos = [
      { folga_fixa: 1, domingo: "ALTERNATE", dias_complementares: [2] },
      { folga_fixa: 3, domingo: "WORKS", dias_complementares: [3] },
      { folga_fixa: null, domingo: "FIXED_OFF", dias_complementares: [2] },
      { folga_fixa: null, domingo: "WORKS", dias_complementares: [] },
    ] as const;
    for (const c of casos) {
      const doServidor = msg(() => validarRegraDeFolga({ ...c, dias_complementares: [...c.dias_complementares] }));
      expect(doServidor, JSON.stringify(c)).not.toBeNull();
      expect(problemaDaRegra({ ...c, dias_complementares: [...c.dias_complementares] })).toBe(doServidor);
    }
  });
  it("segunda pode ser complementar de quem alterna", () => {
    expect(validarRegraDeFolga({ folga_fixa: 2, domingo: "ALTERNATE", dias_complementares: [1] }).diasComplementares).toEqual([1]);
  });
});

describe("ficha [5x2-1]", () => {
  const vazia = { carga_semanal_minutos: null, turno: null, folga_fixa: null, grupo_domingo: null, restricoes: null, turma_almoco: null, pode_responder: false };
  it("restrição só com espaço vira vazio; controle e campo estranho recusam", () => {
    expect(validarFicha({ ...vazia, restricoes: "   " }).restricoes).toBeNull();
    expect(msg(() => validarFicha({ ...vazia, restricoes: "a\u0000b" }))).toContain("controle");
    expect(msg(() => validarFicha({ ...vazia, salario: 1 }))).toContain("desconhecido");
  });
  it("a folga da pessoa vence a da função", () => {
    expect(folgaFixaQueVale({ fixedDayOff: 5 }, { fixedDayOff: 3 })).toEqual({ dia: 5, origem: "pessoa" });
    expect(folgaFixaQueVale({ fixedDayOff: null }, { fixedDayOff: 3 })).toEqual({ dia: 3, origem: "funcao" });
    expect(folgaFixaQueVale(null, null)).toEqual({ dia: null, origem: null });
  });
});

describe("jornada [5x2-1]", () => {
  it("a referência do cliente passa, e a âncora tem de ser domingo", () => {
    expect(validarJornada(JORNADA_DE_REFERENCIA).domingoAncora?.toISOString()).toBe("2026-12-13T00:00:00.000Z");
    expect(msg(() => validarJornada({ ...JORNADA_DE_REFERENCIA, domingo_ancora: "2026-12-12" }))).toContain("domingo");
  });
});

describe("horas em texto [5x2-1]", () => {
  it("lê 42, 42:00 e 8:24; recusa zero e lixo", () => {
    expect(["42", "42:00", "8:24", "", " 11:00 "].map(minutosDoTexto)).toEqual([2520, 2520, 504, null, 660]);
    expect(["0", "0:00", "8:60", "abc", "8h"].map(minutosDoTexto)).toEqual([undefined, undefined, undefined, undefined, undefined]);
    expect([2520, 504, null].map(textoDosMinutos)).toEqual(["42:00", "8:24", ""]);
  });
});
