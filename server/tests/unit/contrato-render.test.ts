import { describe, expect, it } from "vitest";
/* O React e o react-dom do próprio cliente: o servidor não tem React. */
import { createElement } from "../../../client/node_modules/react/index.js";
import { renderToStaticMarkup } from "../../../client/node_modules/react-dom/server.node.js";
import { MarkdownBody } from "../../../client/src/components/MarkdownBody.tsx";
import { DocumentoMarkdown } from "../../../client/src/components/DocumentoMarkdown.tsx";
import * as cliente from "../../../client/src/lib/markdown.ts";
import { escaparMarkdown, linhaUnica } from "../../src/helper/markdown";
import { MARCADOR_DO_SALARIO, montarDocumento, valoresDaFicha, type DadosDaFicha } from "../../src/helper/contrato";
import { corpoDoAviso } from "../../src/helper/escala";

/**
 * O escape renderizado de verdade, pelo `react-markdown` do próprio cliente:
 * o MarkdownBody do mural e o render do contrato. Confere o HTML, não a
 * string escapada. [B1] [N2]
 */
const html = (componente: typeof MarkdownBody | typeof DocumentoMarkdown, md: string) =>
  renderToStaticMarkup(createElement(componente, { children: md }));

const MALICIOSOS = ["- x", "+ x", "1. x", "2) x", "===", "---", "~~~", "&lt;b&gt;", "# t", "> q", "[l](https://e.x)", "![i](https://e.x/i.png)", "`c`", "*e*", "<b>h</b>"];

const vazio = (): DadosDaFicha => ({
  nome: "Ana",
  cpf: null,
  matricula: null,
  cargo: null,
  admissao: null,
  nascimento: null,
  unidade: null,
  enderecoDaUnidade: null,
  razaoSocialDaFilial: null,
  cnpjDaFilial: null,
  nomeDaEmpresa: "Empresa",
  cnpjDaEmpresa: null,
  rg: null,
  ctpsNumero: null,
  ctpsSerie: null,
  ctpsUf: null,
  pis: null,
  endereco: null,
  complemento: null,
  bairro: null,
  cidade: null,
  hoje: new Date("2026-12-04T15:00:00Z"),
});

/** Sem marcação nenhuma além do parágrafo: o valor saiu como texto. */
function soTexto(saida: string) {
  const tags = [...saida.matchAll(/<\/?([a-z0-9]+)/g)].map((m) => m[1]);
  return tags.every((t) => t === "div" || t === "p");
}

describe("escape renderizado [B1]", () => {
  for (const v of MALICIOSOS) {
    it(`campo livre ${JSON.stringify(v)} sai literal no meio da linha e em linha própria`, () => {
      const corpo = "Cláusula de cima\n{{campo}}\n\nTexto {{campo}} no meio.\n\nDepois.";
      const { conteudo } = montarDocumento(corpo, valoresDaFicha(vazio()), { campo: v });
      for (const componente of [MarkdownBody, DocumentoMarkdown]) {
        const saida = html(componente, conteudo);
        expect(soTexto(saida), saida).toBe(true);
        expect(saida).toContain("Depois.");
      }
    });
  }

  it("o texto do valor aparece inteiro, decodificado só uma vez", () => {
    const { conteudo } = montarDocumento("{{campo}}", valoresDaFicha(vazio()), { campo: "&lt;b&gt; e ~~~" });
    expect(html(DocumentoMarkdown, conteudo)).toBe('<div class="markdown-body"><p>&amp;lt;b&amp;gt; e ~~~</p></div>');
  });

  it("o nome no aviso da escala também sai literal", () => {
    for (const v of MALICIOSOS) {
      const corpo = corpoDoAviso({
        mes: "2027-03",
        filial: v,
        setor: v,
        padrao: v,
        pessoas: [{ profileId: "p", nome: v, desligadoEm: null }],
        celulas: [],
      });
      const saida = html(MarkdownBody, corpo);
      /* Só a marcação do próprio aviso: parágrafos, um item com o nome em negrito e o aviso em itálico. */
      const tags = [...saida.matchAll(/<([a-z0-9]+)/g)].map((m) => m[1]);
      expect(new Set(tags), saida).toEqual(new Set(["div", "p", "strong", "ul", "li", "em"]));
      expect(tags.filter((t) => t === "li"), saida).toHaveLength(1);
      expect(tags.filter((t) => t === "strong"), saida).toHaveLength(2);
    }
  });

  it("o render do contrato não carrega imagem; o do mural continua igual", () => {
    expect(html(DocumentoMarkdown, "![x](https://e.x/i.png)")).not.toContain("<img");
    expect(html(MarkdownBody, "![x](https://e.x/i.png)")).toContain("<img");
  });
});

describe("salário na impressão [N2]", () => {
  const corpo = "Salário de {{salario}}.\n\n{{salario}}\n\nFim.";
  const { conteudo } = montarDocumento(corpo, valoresDaFicha(vazio()), {});

  it("o servidor grava o marcador exato, sem escape", () => {
    expect(conteudo).toBe(`Salário de ${MARCADOR_DO_SALARIO}.\n\n${MARCADOR_DO_SALARIO}\n\nFim.`);
    expect(cliente.MARCADOR_DO_SALARIO).toBe(MARCADOR_DO_SALARIO);
  });

  for (const s of ["- 5000", "~~~", "1. x", "R$ 2.500,00", "[a](b)"]) {
    it(`salário ${JSON.stringify(s)} sai literal`, () => {
      const saida = html(DocumentoMarkdown, cliente.trocarSalario(conteudo, s));
      expect(soTexto(saida), saida).toBe(true);
      expect(saida).toContain("Fim.");
    });
  }

  for (const s of ["   ", "\t\n ", "\u2028"]) {
    it(`salário só com espaço ${JSON.stringify(s)}: o marcador continua no papel`, () => {
      const saida = html(DocumentoMarkdown, cliente.trocarSalario(conteudo, s));
      expect(saida).toBe(`<div class="markdown-body"><p>Salário de ${MARCADOR_DO_SALARIO}.</p>\n<p>${MARCADOR_DO_SALARIO}</p>\n<p>Fim.</p></div>`);
    });
  }

  it("sem salário, o marcador aparece como texto e nunca vira link", () => {
    const saida = html(DocumentoMarkdown, cliente.trocarSalario(`${MARCADOR_DO_SALARIO}(https://e.x)`, ""));
    expect(saida).toBe(`<div class="markdown-body"><p>${MARCADOR_DO_SALARIO}(https://e.x)</p></div>`);
  });
});

describe("canal de denúncia no papel [R3]", () => {
  it("o endereço sai por extenso, como texto, sem link, nos dois renders", () => {
    const url = "https://portal.exemplo.com.br/canal/aaaaaaaa-0001-4000-8000-000000000001";
    const { conteudo } = montarDocumento("Canal:\n\n{{canal_de_denuncia}}", valoresDaFicha(vazio()), { canal_de_denuncia: url });
    for (const componente of [MarkdownBody, DocumentoMarkdown]) {
      const saida = html(componente, conteudo);
      expect(soTexto(saida), saida).toBe(true);
      expect(saida).toContain(`<p>${url}</p>`);
    }
  });
});

describe("a cópia do escape no cliente é igual à do servidor [B1]", () => {
  const amostras = [...MALICIOSOS, "Ana\n# Título", " a\tb\r\nc d e\u0000f\u0085g   h ", "Silva-Souza", "ÁÉÍ çã", "\\", "{}|~^"];
  for (const t of amostras) {
    it(JSON.stringify(t), () => {
      expect(cliente.linhaUnica(t)).toBe(linhaUnica(t));
      expect(cliente.escaparMarkdown(t)).toBe(escaparMarkdown(t));
    });
  }
});
