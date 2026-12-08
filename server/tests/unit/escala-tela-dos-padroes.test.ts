import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * A fiação da tela dos padrões, lida no código (sem renderizador no projeto):
 * a edição manda o corpo sem `ativo`, o interruptor manda só `ativo`, e
 * "Criar os marcados" tem trava contra o duplo clique. [U1]
 */
const semComentarios = (codigo: string) => codigo.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\{\s*\}/g, "{}");
const TELA = semComentarios(readFileSync(join(__dirname, "../../../client/src/pages/EscalasConfiguracaoPage.tsx"), "utf8"));
const ocorrencias = (trecho: string) => TELA.split(trecho).length - 1;

describe("tela dos padrões de escala [U1]", () => {
  it("a edição manda o corpo sem ativo; o novo, com ativo", () => {
    expect(ocorrencias("atualizarPadraoDeEscala(a.id, corpoDoPadrao(formulario, true))")).toBe(1);
    expect(ocorrencias("criarPadraoDeEscala(corpoDoPadrao(formulario, false) as CorpoDoPadrao)")).toBe(1);
    expect(ocorrencias("corpoDoPadrao(")).toBe(2);
    expect(ocorrencias("ativo: a?.ativo")).toBe(0);
  });

  it("o interruptor manda só o ativo e volta se falhar", () => {
    expect(ocorrencias("atualizarPadraoDeEscala(padrao.id, { ativo: novo })")).toBe(1);
    expect(ocorrencias("atualizarPadraoDeEscala(")).toBe(2);
    expect(ocorrencias("setLigado(!novo)")).toBe(1);
    expect(ocorrencias('role="switch"')).toBe(1);
  });

  it("enquanto grava, o interruptor fica desabilitado", () => {
    const meio = TELA.indexOf('role="switch"');
    const etiqueta = TELA.slice(TELA.lastIndexOf("<button", meio), TELA.indexOf("onClick={alternar}", meio));
    expect(etiqueta).toContain("disabled={gravando}");
    expect(ocorrencias("disabled={gravando}")).toBe(1);
    expect(ocorrencias("setGravando(true);")).toBe(1);
    expect(ocorrencias("} finally {\n      setGravando(false);")).toBe(1);
  });

  it("salvar passa pela mesma conferência do servidor", () => {
    expect(ocorrencias("const p = problemaDoPadrao(formulario);")).toBe(1);
  });

  it("criar os marcados: desabilitado sem marca e enquanto grava, com trava por ref", () => {
    expect(ocorrencias("disabled={criando || marcados.length === 0}")).toBe(1);
    expect(ocorrencias("if (trava.current || marcados.length === 0) return;")).toBe(1);
    expect(ocorrencias("trava.current = true;")).toBe(1);
    expect(ocorrencias("trava.current = false;")).toBe(1);
  });
});
