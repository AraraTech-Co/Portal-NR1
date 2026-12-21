import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { mensagemDePublicada } from "../../../client/src/lib/escala";
import { AVISO_REGRAS_A_VALIDAR, AVISO_RESULTADO_A_VALIDAR } from "../../../client/src/lib/rescisao";

const semComentarios = (codigo: string) => codigo.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const tela = (arquivo: string) => semComentarios(readFileSync(join(__dirname, "../../../client/src/pages", arquivo), "utf8"));

describe("avisos da rescisão dizem o que está a validar", () => {
  it("as regras falam de regras, e o resultado das regras e da tabela", () => {
    expect(AVISO_REGRAS_A_VALIDAR).toBe("Regras de rescisão A VALIDAR JURIDICAMENTE.");
    expect(AVISO_RESULTADO_A_VALIDAR).toBe("Regras de rescisão e tabela de alíquotas A VALIDAR JURIDICAMENTE.");
  });

  it("a tela da rescisão não usa mais o aviso só da tabela de alíquotas", () => {
    const rescisao = tela("CustoRescisao.tsx");
    expect(rescisao).not.toContain("AVISO_A_VALIDAR");
    expect(rescisao.split("{AVISO_REGRAS_A_VALIDAR} Os dias, frações e multas").length - 1).toBe(1);
    expect(rescisao.split("{AVISO_DE_APOIO} {AVISO_RESULTADO_A_VALIDAR} {AVISO_RESCISAO}").length - 1).toBe(1);
  });
});

describe("mensagem de escala publicada", () => {
  it("diz para quem o aviso foi, no plural e no singular", () => {
    expect(mensagemDePublicada(8)).toBe(
      "Escala publicada. O aviso foi para 8 pessoas no mural: a filial inteira e quem atende todas as filiais.",
    );
    expect(mensagemDePublicada(1)).toBe(
      "Escala publicada. O aviso foi para 1 pessoa no mural: a filial inteira e quem atende todas as filiais.",
    );
  });

  it("a tela usa a mensagem e explica que o lido conta só as pessoas da escala", () => {
    const escala = tela("EscalaPage.tsx");
    expect(tela("EscalaPublicar.tsx").split("r.aviso ? mensagemDePublicada(r.avisados) :").length - 1).toBe(1);
    expect(escala).not.toContain("pessoas avisadas");
    expect(escala).toContain("Aqui contam só as pessoas da escala; o mural");
    expect(escala).toContain("conta todos que receberam o aviso.");
  });
});
