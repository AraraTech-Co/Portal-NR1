import { describe, expect, it } from "vitest";
import { contarPontos, emLotes, montarPainel, pontosDa, situacaoNoPainel, type EscalaNoPainel } from "../../src/helper/escala-painel";
import { filtrarPainel, resumoDoPainel, textoDosPontos } from "../../../client/src/lib/escala-painel";
import type { PainelDasLojas } from "../../../client/src/api/ferramenta-escala";

/** O painel do RH, sem banco: a situação, a conta dos pontos, a junção às lojas e o que a tela mostra. [5x2-5A] */

const grupo = (n: number) => ({ tipo: "X", titulo: "X", itens: Array.from({ length: n }, () => ({ pessoa: null, dia: null, mensagem: "m" })) });
const escala = (id: string, loja: string, x: Partial<EscalaNoPainel> = {}): EscalaNoPainel => ({ id, loja, setor: null, situacao: "DRAFT", pontos: { impede: 0, libera: 0 }, ...x });

describe("situação e pontos [5x2-5A]", () => {
  it("a devolvida é o rascunho com motivo; as outras ficam como estão", () => {
    expect(situacaoNoPainel({ status: "DRAFT", returnReason: "Falta gente" })).toBe("RETURNED");
    expect(situacaoNoPainel({ status: "DRAFT", returnReason: null })).toBe("DRAFT");
    expect(situacaoNoPainel({ status: "DRAFT", returnReason: "" })).toBe("DRAFT");
    for (const s of ["IN_REVIEW", "APPROVED", "PUBLISHED"] as const) expect(situacaoNoPainel({ status: s, returnReason: "sobrou" })).toBe(s);
  });

  it("conta cada item de cada grupo", () => {
    expect(contarPontos([])).toBe(0);
    expect(contarPontos([grupo(2), grupo(3)])).toBe(5);
    expect(pontosDa({ impede: [grupo(1)], libera: [grupo(2), grupo(4)], avisos: ["a"], assinatura: "x" })).toEqual({ impede: 1, libera: 6 });
  });
});

describe("montarPainel [5x2-5A]", () => {
  const lojas = [
    { id: "a", nome: "Centro" },
    { id: "b", nome: "Norte" },
    { id: "c", nome: "Sul" },
  ];

  it("junta pela loja, na ordem das lojas, com a filial inteira antes dos setores por nome", () => {
    const p = montarPainel(lojas, [
      escala("a2", "a", { setor: { id: "s2", nome: "Padaria" } }),
      escala("c1", "c"),
      escala("a3", "a", { setor: { id: "s1", nome: "Açougue" } }),
      escala("a1", "a"),
      escala("fora", "z"),
    ]);
    expect(p.lojas.map((l) => [l.id, l.escalas.map((e) => e.id)])).toEqual([
      ["a", ["a1", "a3", "a2"]],
      ["b", []],
      ["c", ["c1"]],
    ]);
  });

  it("conta a loja sem escala, cada situação, a que impede e a que falhou", () => {
    const p = montarPainel(lojas, [
      escala("1", "a", { situacao: "DRAFT", pontos: { impede: 2, libera: 0 } }),
      escala("2", "a", { setor: { id: "s", nome: "S" }, situacao: "RETURNED", pontos: { impede: 0, libera: 3 } }),
      escala("3", "c", { situacao: "PUBLISHED", pontos: null }),
      escala("4", "c", { setor: { id: "t", nome: "T" }, situacao: "IN_REVIEW", pontos: { falhou: true } }),
    ]);
    expect(p.totais).toEqual({
      lojas: 3,
      sem_escala: 1,
      situacoes: { DRAFT: 1, RETURNED: 1, IN_REVIEW: 1, APPROVED: 0, PUBLISHED: 1 },
      com_impedimento: 1,
      sem_conferir: 1,
    });
  });

  it("sem lojas, tudo zero", () => {
    expect(montarPainel([], [escala("x", "a")]).totais).toEqual({
      lojas: 0,
      sem_escala: 0,
      situacoes: { DRAFT: 0, RETURNED: 0, IN_REVIEW: 0, APPROVED: 0, PUBLISHED: 0 },
      com_impedimento: 0,
      sem_conferir: 0,
    });
  });
});

describe("emLotes [5x2-5A]", () => {
  it("devolve na ordem de entrada e nunca roda mais do que o pedido de cada vez", async () => {
    let agora = 0;
    let pico = 0;
    const r = await emLotes([5, 1, 4, 2, 3, 0, 6], 3, async (n) => {
      agora++;
      pico = Math.max(pico, agora);
      await new Promise((ok) => setTimeout(ok, n * 3));
      agora--;
      return n * 10;
    });
    expect(r).toEqual([50, 10, 40, 20, 30, 0, 60]);
    expect(pico).toBe(3);
  });

  it("lista vazia não chama nada", async () => {
    let chamadas = 0;
    expect(await emLotes([], 4, async () => chamadas++)).toEqual([]);
    expect(chamadas).toBe(0);
  });
});

describe("a tela do painel [5x2-5A]", () => {
  type Loja = PainelDasLojas["lojas"][number];
  const linha = (id: string, situacao: Loja["escalas"][number]["situacao"], pontos: Loja["escalas"][number]["pontos"]) => ({
    id,
    loja: "l",
    setor: null,
    situacao,
    pontos,
    pessoas: 1,
    envio: null,
    devolucao: null,
  });
  const lojas: Loja[] = [
    { id: "a", nome: "A", escalas: [linha("a1", "DRAFT", { impede: 1, libera: 0 }), linha("a2", "IN_REVIEW", { impede: 0, libera: 2 })] },
    { id: "b", nome: "B", escalas: [] },
    { id: "c", nome: "C", escalas: [linha("c1", "PUBLISHED", null), linha("c2", "RETURNED", { falhou: true })] },
  ];
  const ids = (x: Loja[]) => x.map((l) => [l.id, l.escalas.map((e) => e.id)]);

  it("filtra pela situação, sem escala e pelo que impede", () => {
    expect(filtrarPainel(lojas, "TODAS")).toBe(lojas);
    expect(ids(filtrarPainel(lojas, "SEM_ESCALA"))).toEqual([["b", []]]);
    expect(ids(filtrarPainel(lojas, "IMPEDE"))).toEqual([["a", ["a1"]]]);
    expect(ids(filtrarPainel(lojas, "IN_REVIEW"))).toEqual([["a", ["a2"]]]);
    expect(ids(filtrarPainel(lojas, "RETURNED"))).toEqual([["c", ["c2"]]]);
    expect(ids(filtrarPainel(lojas, "APPROVED"))).toEqual([]);
  });

  it("diz os pontos em palavras", () => {
    expect(textoDosPontos(null)).toBeNull();
    expect(textoDosPontos({ falhou: true })).toEqual({ texto: "Não foi possível conferir", tom: "neutral" });
    expect(textoDosPontos({ impede: 0, libera: 0 })).toEqual({ texto: "Nada apontado", tom: "success" });
    expect(textoDosPontos({ impede: 1, libera: 0 })).toEqual({ texto: "1 impede a publicação", tom: "danger" });
    expect(textoDosPontos({ impede: 2, libera: 1 })).toEqual({ texto: "2 impedem a publicação · 1 pede justificativa do RH", tom: "danger" });
    expect(textoDosPontos({ impede: 0, libera: 3 })).toEqual({ texto: "3 pedem justificativa do RH", tom: "warning" });
  });

  it("resume os totais, só com o que aparece", () => {
    const vazio = { DRAFT: 0, RETURNED: 0, IN_REVIEW: 0, APPROVED: 0, PUBLISHED: 0 };
    expect(resumoDoPainel({ lojas: 1, sem_escala: 0, situacoes: vazio, com_impedimento: 0, sem_conferir: 0 })).toEqual(["1 loja"]);
    expect(
      resumoDoPainel({ lojas: 4, sem_escala: 1, situacoes: { ...vazio, DRAFT: 2, RETURNED: 1, PUBLISHED: 1 }, com_impedimento: 2, sem_conferir: 1 }),
    ).toEqual(["4 lojas", "Sem escala: 1", "Rascunho: 2", "Devolvida: 1", "Publicada: 1", "Com ponto que impede: 2", "Sem conferir: 1"]);
  });
});
