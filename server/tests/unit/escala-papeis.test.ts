import { describe, expect, it } from "vitest";
import type { ScheduleStatus } from "@prisma/client";
import { escalasDoAlcance, lojaNoAlcance, passosDe, podeNaEscala, recusaDoPasso, type PassoDaEscala } from "../../src/helper/escala-papeis";
import { validarAprovacao, validarDevolucao } from "../../src/helper/escala";
import { modulesForRole } from "../../src/helper/module-access";
import { moduloDaRota } from "../../src/helper/rota-do-modulo";

/** Quem faz o quê na escala e o caminho dela, sem banco. [5x2-4B] */

const SITUACOES: ScheduleStatus[] = ["DRAFT", "IN_REVIEW", "APPROVED", "PUBLISHED"];
const PAPEIS = ["master", "owner", "rh", "gerente_geral", "gerente", "supervisor", "adm_loja", "sst", "fiscal", "colaborador"];
const ligados = (papel: string, situacao: ScheduleStatus) =>
  Object.entries(passosDe(papel, situacao))
    .filter(([, v]) => v)
    .map(([k]) => k);

describe("os poderes de cada papel [5x2-4B]", () => {
  it("central tudo; gerentes montam; supervisor acompanha; ADM loja lê a publicada; o resto, nada", () => {
    const poderes = (p: string) => (["LER_PUBLICADA", "ACOMPANHAR", "MONTAR", "APROVAR", "REGRAS"] as const).filter((x) => podeNaEscala(p, x));
    const TUDO = ["LER_PUBLICADA", "ACOMPANHAR", "MONTAR", "APROVAR", "REGRAS"];
    expect(Object.fromEntries(PAPEIS.map((p) => [p, poderes(p)]))).toEqual({
      master: TUDO,
      owner: TUDO,
      rh: TUDO,
      gerente_geral: TUDO.slice(0, 3),
      gerente: TUDO.slice(0, 3),
      supervisor: TUDO.slice(0, 2),
      adm_loja: TUDO.slice(0, 1),
      sst: [],
      fiscal: [],
      colaborador: [],
    });
    for (const estranho of ["", "toString", "constructor", "__proto__"]) expect(poderes(estranho), estranho).toEqual([]);
  });

  it("a matriz acompanha: grava quem monta, lê quem só lê", () => {
    for (const p of PAPEIS) {
      const esperado = podeNaEscala(p, "MONTAR") ? "write" : podeNaEscala(p, "LER_PUBLICADA") ? "read" : undefined;
      expect(modulesForRole(p).ferramenta_escala, p).toBe(esperado);
    }
  });
});

describe("os passos por situação [5x2-4B]", () => {
  it("o RH", () => {
    const SEMPRE = ["duplicar", "acompanhar", "regras"];
    expect(ligados("rh", "DRAFT")).toEqual(["editar", "enviar", "publicar", ...SEMPRE]);
    expect(ligados("rh", "IN_REVIEW")).toEqual(["retirar", "aprovar", "devolver", "publicar", ...SEMPRE]);
    expect(ligados("rh", "APPROVED")).toEqual(["publicar", "voltar", ...SEMPRE]);
    expect(ligados("rh", "PUBLISHED")).toEqual(["voltar", ...SEMPRE]);
  });

  it("o gerente só age no rascunho e retira o próprio envio", () => {
    const SEMPRE = ["duplicar", "acompanhar"];
    for (const p of ["gerente", "gerente_geral"]) {
      expect(ligados(p, "DRAFT")).toEqual(["editar", "enviar", ...SEMPRE]);
      expect(ligados(p, "IN_REVIEW")).toEqual(["retirar", ...SEMPRE]);
      expect(ligados(p, "APPROVED")).toEqual(SEMPRE);
      expect(ligados(p, "PUBLISHED")).toEqual(SEMPRE);
    }
  });

  it("supervisor e ADM loja nunca têm passo", () => {
    for (const s of SITUACOES) {
      expect(ligados("supervisor", s)).toEqual(["acompanhar"]);
      expect(ligados("adm_loja", s)).toEqual([]);
    }
  });

  it("a recusa diz o que fazer, e só há recusa onde o passo não sai", () => {
    const saem: Record<PassoDaEscala, ScheduleStatus[]> = {
      EDITAR: ["DRAFT"],
      ENVIAR: ["DRAFT"],
      RETIRAR: ["IN_REVIEW"],
      APROVAR: ["IN_REVIEW"],
      DEVOLVER: ["IN_REVIEW"],
      PUBLICAR: ["DRAFT", "IN_REVIEW", "APPROVED"],
      VOLTAR: ["APPROVED", "PUBLISHED"],
    };
    for (const [passo, de] of Object.entries(saem)) {
      for (const s of SITUACOES) expect(recusaDoPasso(passo as PassoDaEscala, s) === null, `${passo} de ${s}`).toBe(de.includes(s));
    }
    expect(recusaDoPasso("EDITAR", "IN_REVIEW")).toBe("A escala está aguardando aprovação. Para mudar, retire o envio ou devolva a escala.");
    expect(recusaDoPasso("EDITAR", "APPROVED")).toBe("A escala está aprovada. Volte para rascunho para mudar.");
    expect(recusaDoPasso("EDITAR", "PUBLISHED")).toBe("A escala está publicada. Volte para rascunho para mudar.");
    expect(recusaDoPasso("VOLTAR", "DRAFT")).toBe("A escala já é um rascunho.");
    expect(recusaDoPasso("VOLTAR", "IN_REVIEW")).toBe("A escala está aguardando aprovação. Devolva com o motivo.");
    expect(recusaDoPasso("PUBLICAR", "PUBLISHED")).toBe("A escala já está publicada.");
    expect(recusaDoPasso("APROVAR", "APPROVED")).toBe("A escala já está aprovada.");
  });
});

describe("o alcance [5x2-4B]", () => {
  const alcance = (permission: string, lojas: string[] | null) => ({ organizationId: "o", permission, lojas });
  it("a empresa sempre; as lojas de quem é recortado; só a publicada para o ADM loja", () => {
    expect(escalasDoAlcance(alcance("rh", null))).toEqual({ organizationId: "o" });
    expect(escalasDoAlcance(alcance("gerente", ["a"]))).toEqual({ organizationId: "o", establishmentId: { in: ["a"] } });
    // Sem loja atribuída, a lista é vazia: nunca vira "todas".
    expect(escalasDoAlcance(alcance("gerente", []))).toEqual({ organizationId: "o", establishmentId: { in: [] } });
    expect(escalasDoAlcance(alcance("adm_loja", ["a"]))).toEqual({ organizationId: "o", establishmentId: { in: ["a"] }, status: "PUBLISHED" });
    expect([lojaNoAlcance(alcance("rh", null), "x"), lojaNoAlcance(alcance("gerente", ["a"]), "a"), lojaNoAlcance(alcance("gerente", ["a"]), "x"), lojaNoAlcance(alcance("gerente", []), "x")]).toEqual([true, true, false, false]);
  });
});

describe("o corpo de aprovar e devolver [5x2-4B]", () => {
  const A = "a".repeat(64);
  it("aprovar: motivo com assinatura, ou nada; campo estranho não passa", () => {
    expect(validarAprovacao({})).toEqual({ justificativa: null, assinatura: null });
    expect(validarAprovacao({ justificativa: "  Vaga em aberto.  ", assinatura: A })).toEqual({ justificativa: "Vaga em aberto.", assinatura: A });
    for (const ruim of [null, [], { justificativa: "Vaga em aberto." }, { justificativa: "curta", assinatura: A }, { assinatura: "x" }, { mural: true }]) {
      expect(() => validarAprovacao(ruim), JSON.stringify(ruim)).toThrow();
    }
  });
  it("devolver: motivo de 10 a 500, obrigatório", () => {
    expect(validarDevolucao({ motivo: "  Falta caixa no sábado. " })).toEqual({ motivo: "Falta caixa no sábado." });
    expect(validarDevolucao({ motivo: "x".repeat(500) }).motivo).toHaveLength(500);
    for (const ruim of [null, {}, { motivo: null }, { motivo: "    " }, { motivo: "123456789" }, { motivo: "x".repeat(501) }, { motivo: 1 }, { motivo: "Falta caixa no sábado.", outro: 1 }]) {
      expect(() => validarDevolucao(ruim), JSON.stringify(ruim)).toThrow();
    }
  });
  it("o aviso da escala é do módulo da escala", () => {
    expect(moduloDaRota("/escalas/abc")).toBe("ferramenta_escala");
  });
});
