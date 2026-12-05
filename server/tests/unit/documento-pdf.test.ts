import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DocumentoMarkdown } from "../../../client/src/components/DocumentoMarkdown.tsx";
import { Recusa } from "../../src/helper/checklist-de-desligamento";
import { AVISO_DE_APOIO, modelosBase, montarDocumento, valoresDaEmpresa } from "../../src/helper/contrato";
import { gerarPdfDoDocumento, modeloDoDocumento, normalizarTrechos, type Bloco, type Trecho } from "../../src/helper/documento-pdf";
import { escaparMarkdown } from "../../src/helper/markdown";
import { extractPdfPages } from "../../src/helper/pdf-text";
import { PDFDocument, StandardFonts } from "pdf-lib";

/**
 * O PDF da ciência (fatia 3-3): o detector aceita só o subconjunto, o modelo
 * intermediário é o que a tela mostra, e o PDF escreve só o modelo. A prova
 * diferencial compara o modelo com o HTML do `DocumentoMarkdown` real, o mesmo
 * componente da tela e da impressão, com o React e o react-markdown do
 * client. [C5] [C6] [B3]
 */

/* Uma cópia só do React: a do client, a mesma que o componente importa. [C5 (d)] */
const DO_CLIENT = path.resolve(__dirname, "../../../client");
const req = createRequire(path.join(DO_CLIENT, "package.json"));
const React = req("react") as typeof import("react");
const { renderToStaticMarkup } = req("react-dom/server") as typeof import("react-dom/server");

const html = (texto: string) => renderToStaticMarkup(React.createElement(DocumentoMarkdown, null, texto));

const ENTIDADES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#x27": "'", "#39": "'" };
const decodificar = (t: string) =>
  t.replace(/&(amp|lt|gt|quot|#x27|#39);/g, (_e, n: string) => ENTIDADES[n]);

/**
 * O que a tela mostra, no formato do modelo: a sequência de h1, h2 e p, cada
 * um com os trechos dentro e fora de <strong>. Qualquer outra tag (em, ol, li,
 * pre, code, hr, br, a, blockquote…) ou texto fora de bloco faz a extração
 * falhar: o texto aceito que vira outra coisa na tela reprova. Os espaços são
 * normalizados pela mesma função do modelo, no bloco inteiro. [C5 (c)]
 */
function extrair(saida: string): Bloco[] {
  const m = /^<div class="markdown-body">([\s\S]*)<\/div>$/.exec(saida);
  if (!m) throw new Error(`sem o invólucro: ${saida}`);
  const blocos: Bloco[] = [];
  let bloco: { tipo: Bloco["tipo"]; trechos: Trecho[] } | null = null;
  let negrito = false;
  for (const t of m[1].matchAll(/<!--[\s\S]*?-->|<(\/?)([a-z0-9]+)[^>]*>|([^<]+)/g)) {
    if (t[0].startsWith("<!--")) continue;
    if (t[3] !== undefined) {
      if (!bloco) {
        if (t[3].trim()) throw new Error(`texto fora de bloco: ${t[3]}`);
        continue;
      }
      bloco.trechos.push({ texto: decodificar(t[3]), negrito });
      continue;
    }
    const fecha = t[1] === "/";
    const tag = t[2];
    if (tag === "h1" || tag === "h2" || tag === "p") {
      if (!fecha) {
        if (bloco) throw new Error("bloco dentro de bloco");
        bloco = { tipo: tag, trechos: [] };
      } else {
        if (!bloco || bloco.tipo !== tag || negrito) throw new Error(`fechamento fora de ordem: ${tag}`);
        blocos.push({ tipo: bloco.tipo, trechos: normalizarTrechos(bloco.trechos) });
        bloco = null;
      }
      continue;
    }
    if (tag === "strong") {
      if (!bloco || negrito === !fecha) throw new Error("strong fora de ordem");
      negrito = !fecha;
      continue;
    }
    throw new Error(`tag fora do subconjunto: ${tag}`);
  }
  if (bloco) throw new Error("bloco sem fechar");
  return blocos.filter((b) => b.trechos.length > 0);
}

/** Recusado (Recusa) ou o modelo. Outro erro é bug, não recusa. */
function modeloOuRecusa(texto: string): Bloco[] | "recusado" {
  try {
    return modeloDoDocumento(texto);
  } catch (e) {
    if (e instanceof Recusa) return "recusado";
    throw e;
  }
}

/* -------------------------------------------------------------- o gerador */

/** PRNG com semente fixa: a mesma bateria em toda execução. */
function mulberry32(semente: number) {
  let a = semente >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const SEMENTE = 20261205;
export const QUANTOS = 4000;

/** O alfabeto da revisão, um caractere por ficha. */
const ALFABETO = ["#", "*", "_", "\\", "[", "]", "(", ")", "<", ">", "!", "&", "|", "~", "`", "-", "+", "=", ".", ")", "1", "a", " ", "\t"];
/** Fichas compostas: para uma parte relevante dos textos ser aceita, e para as entidades e o negrito colado. */
const COMPOSTAS = ["**", "**", " **palavra**", "palavra", "palavra", "a", " ", " ", "\\*", "\\#", "\\-", "\\.", "\\\\", "\\_", "&copy;", "&#35;", "&amp;", "a**", "**a", "1) ", "a**.b**", "\\a", "**palavra **"];
/**
 * Armadilhas: construções que o detector recusa e a tela desenha diferente do
 * texto. Um texto brando com exatamente uma delas mata o detector que a
 * aceitasse, pela prova diferencial.
 */
const ARMADILHAS = [" a**.b**", " **palavra **", " **palavra ** a", " \\a", "\n===", " _palavra_"];

/** Começos de linha: títulos, listas, citação, recuo, sublinhado. */
const COMECOS = ["", "", "", "# ", "## ", "### ", "#", "1. ", "1) ", "- ", "+ ", "* ", "> ", "    ", "\t", " ", "=", "---", "**"];

function gerarTexto(r: () => number): string {
  const escolher = <T,>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
  /* Metade dos textos só com o que é aceito (palavras, espaço, negrito, escape e título); um oitavo, brando com uma armadilha. */
  const sorteio = r();
  const brando = sorteio < 0.625;
  const armadilha = sorteio >= 0.5 && sorteio < 0.625;
  const linhas: string[] = [];
  const n = 1 + Math.floor(r() * 6);
  for (let i = 0; i < n; i += 1) {
    if (i > 0 && r() < 0.2) {
      linhas.push("");
      continue;
    }
    let linha = brando ? escolher(["", "", "", "# ", "## "]) : escolher(COMECOS);
    const fichas = 1 + Math.floor(r() * 8);
    for (let k = 0; k < fichas; k += 1) {
      linha += brando
        ? escolher(["palavra", "a", " ", " ", " **palavra**", " **a\\.**", "**palavra** ", "\\*", "\\#", "\\.", "(", ")", "1", "."])
        : r() < 0.5
          ? escolher(ALFABETO)
          : escolher(COMPOSTAS);
    }
    if (!brando && r() < 0.1) linha += "  ";
    linhas.push(linha);
  }
  if (armadilha) {
    const i = Math.floor(r() * linhas.length);
    linhas[i] = `${linhas[i] || "palavra"}${escolher(ARMADILHAS)}`;
  }
  return linhas.join("\n");
}

const temNegrito = (b: Bloco[]) => b.some((x) => x.trechos.some((t) => t.negrito));
const temTitulo = (b: Bloco[]) => b.some((x) => x.tipo !== "p");

/* -------------------------------------------------------------- casos fixos */

/** As oito construções da revisão: todas têm de ser recusadas. [B3] */
const OITO = [
  ["*grifo* vira <em>", "um *grifo* aqui"],
  ["_grifo_ vira <em>", "um _grifo_ aqui"],
  ["entidade vira o caractere", "a &copy; b &nbsp;"],
  ["1) vira <ol>", "1) primeiro"],
  ["linha com tab vira <pre><code>", "\tcódigo"],
  ["- - - vira <hr>", "texto\n\n- - -"],
  ["# Título # vira <h1>Título</h1>", "# Título #"],
  ["**a **b não é negrito", "**a **b"],
  ["barra no fim da linha vira <br>", "linha\\\nseguinte"],
] as const;

/** O regimento-base preenchido com uma filial, como a geração faz. */
function regimentoPreenchido(): string {
  const base = modelosBase().find((b) => b.chave === "regimento-interno")!;
  const valores = valoresDaEmpresa({
    unidade: "Filial Centro",
    enderecoDaUnidade: "Rua das Flores, 100 - Centro, São Paulo/SP",
    razaoSocialDaFilial: "Loja Exemplo Ltda.",
    cnpjDaFilial: "12345678000190",
    nomeDaEmpresa: "Empresa Exemplo",
    cnpjDaEmpresa: "12345678000190",
    hoje: new Date("2026-12-05T12:00:00Z"),
  });
  const campos = {
    jornada: "44 horas semanais (8h48 de segunda a sexta)",
    horario: "08:00 às 17:48",
    intervalo: "1 hora",
    forma_de_registro_do_ponto: "relógio de ponto eletrônico (REP-P)",
    cidade: "São Paulo",
    canal_de_denuncia: "http://localhost:5173/canal/aaaaaaaa-0001-4000-8000-000000000001",
  };
  const { conteudo, faltando } = montarDocumento(base.corpo, valores, campos);
  expect(faltando).toEqual([]);
  return conteudo;
}

/** A bateria do B1 da 3-1: os valores que viram Markdown sem escape, e a pontuação ASCII inteira. */
const BATERIA_B1 = ["- item", "+ item", "1. item", "1) item", "===", "~~~", "<b>x</b>", "# t", "**n**", "_e_", "`c`", "[l](u)", "![i](u)", "> c", "| a |", "a\\b", "&copy;"];
const PONTUACAO_ASCII = "!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~";

function bateriaB1(): string {
  const linhas = [...BATERIA_B1, PONTUACAO_ASCII].flatMap((v) => [escaparMarkdown(v), `Valor: ${escaparMarkdown(v)} fim.`, `**Rótulo:** ${escaparMarkdown(v)}`]);
  return `# Bateria\n\n${linhas.join("\n\n")}\n`;
}

/* ------------------------------------------------------------------ testes */

describe("o renderizador da tela é o do client [C5 (d)]", () => {
  it("react-markdown e react vêm de client/node_modules, na versão travada do client; o servidor não tem cópia", () => {
    const md = req.resolve("react-markdown");
    expect(md.startsWith(path.join(DO_CLIENT, "node_modules", "react-markdown") + path.sep)).toBe(true);
    expect(req.resolve("react").startsWith(path.join(DO_CLIENT, "node_modules", "react") + path.sep)).toBe(true);
    const instalado = JSON.parse(fs.readFileSync(path.join(DO_CLIENT, "node_modules", "react-markdown", "package.json"), "utf8")).version;
    const travado = JSON.parse(fs.readFileSync(path.join(DO_CLIENT, "package-lock.json"), "utf8")).packages["node_modules/react-markdown"].version;
    expect(instalado).toBe(travado);
    for (const onde of [path.resolve(__dirname, "../../node_modules/react-markdown"), path.resolve(__dirname, "../../../node_modules/react-markdown")]) {
      expect(fs.existsSync(onde), onde).toBe(false);
    }
  });
});

describe("o modelo intermediário [C5 (b)]", () => {
  it("título é bloco próprio mesmo sem linha em branco; linhas seguidas são um parágrafo; trechos vizinhos se juntam", () => {
    expect(modeloDoDocumento("abc\n# Título\nlinha um\nlinha **dois** três\n")).toEqual([
      { tipo: "p", trechos: [{ texto: "abc", negrito: false }] },
      { tipo: "h1", trechos: [{ texto: "Título", negrito: false }] },
      {
        tipo: "p",
        trechos: [
          { texto: "linha um linha ", negrito: false },
          { texto: "dois", negrito: true },
          { texto: " três", negrito: false },
        ],
      },
    ]);
  });

  it("escape desfeito: a barra some e a pontuação fica, no modelo e no PDF", () => {
    expect(modeloDoDocumento("R\\$ 1\\.500\\,00 \\- 123\\.456\\.789\\-00")).toEqual([
      { tipo: "p", trechos: [{ texto: "R$ 1.500,00 - 123.456.789-00", negrito: false }] },
    ]);
  });

  it("a fronteira dos trechos é preservada: 'a **b**' é ['a ', 'b'], não ['a', 'b']", () => {
    expect(modeloDoDocumento("a **b**")[0].trechos).toEqual([
      { texto: "a ", negrito: false },
      { texto: "b", negrito: true },
    ]);
    expect(extrair(html("a **b**"))[0].trechos).toEqual([
      { texto: "a ", negrito: false },
      { texto: "b", negrito: true },
    ]);
  });
});

describe("as oito construções da revisão são recusadas [B3]", () => {
  for (const [nome, texto] of OITO) {
    it(nome, () => {
      expect(modeloOuRecusa(texto)).toBe("recusado");
    });
  }

  it("**a **b: a tela mostra o texto literal, sem negrito; um pareamento ingênuo de ** daria negrito", () => {
    expect(html("**a **b")).not.toContain("<strong>");
  });
});

describe("o subconjunto aceito é o estreito, e a recusa diz o motivo [C5]", () => {
  /*
   * Cada caso abaixo a tela desenha diferente do texto (ou o subconjunto não
   * aceita de propósito). Quem alargar o detector tem de mudar este teste e
   * dizer por quê.
   */
  it("** colado à letra e seguido de pontuação não abre: a tela mostra o texto literal", () => {
    expect(html("a**.b**")).not.toContain("<strong>");
    expect(modeloOuRecusa("a**.b**")).toBe("recusado");
  });

  it("** só abre no começo da linha ou depois de espaço, mesmo onde a tela abriria (subconjunto estreito)", () => {
    expect(html("(**x**)")).toContain("<strong>x</strong>");
    expect(modeloOuRecusa("(**x**)")).toBe("recusado");
  });

  it("** de fechar depois de espaço não fecha: a tela mostra o texto literal", () => {
    expect(html("**a ** b")).not.toContain("<strong>");
    expect(modeloOuRecusa("**a ** b")).toBe("recusado");
    expect(modeloOuRecusa("**a **")).toBe("recusado");
  });

  it("barra antes de letra fica na tela: recusada", () => {
    expect(html("um \\a")).toContain("\\a");
    expect(modeloOuRecusa("um \\a")).toBe("recusado");
  });

  it("=== depois de uma linha vira título na tela: recusado", () => {
    expect(html("texto\n===")).toContain("<h1>");
    expect(modeloOuRecusa("texto\n===")).toBe("recusado");
  });

  it("a mensagem diz o motivo e a linha", () => {
    const motivo = (texto: string) => {
      try {
        modeloDoDocumento(texto);
        return null;
      } catch (e) {
        return (e as Error).message;
      }
    };
    expect(motivo("ok\n### x")).toBe("O documento tem formatação que o PDF da ciência não reproduz: título fora do formato, linha 2.");
    expect(motivo("* item")).toBe("O documento tem formatação que o PDF da ciência não reproduz: início de linha com *, linha 1.");
    expect(motivo("** a")).toBe("O documento tem formatação que o PDF da ciência não reproduz: início de linha com *, linha 1.");
    expect(motivo("o **a*** b")).toBe("O documento tem formatação que o PDF da ciência não reproduz: negrito fora do par aceito, linha 1.");
  });
});

describe("prova diferencial: recusado, ou igual à tela [C5 (c)]", () => {
  const r = mulberry32(SEMENTE);
  const textos = Array.from({ length: QUANTOS }, () => gerarTexto(r));
  const resultados = textos.map((texto) => ({ texto, modelo: modeloOuRecusa(texto) }));
  const aceitos = resultados.filter((x): x is { texto: string; modelo: Bloco[] } => x.modelo !== "recusado");

  it(`semente ${SEMENTE}: ${QUANTOS} textos; aceitos ≥ 400, com negrito ≥ 100, com título ≥ 100`, () => {
    console.info(
      `[prova diferencial] semente=${SEMENTE} gerados=${textos.length} aceitos=${aceitos.length} com_negrito=${aceitos.filter((x) => temNegrito(x.modelo)).length} com_titulo=${aceitos.filter((x) => temTitulo(x.modelo)).length}`,
    );
    expect(textos.length).toBeGreaterThanOrEqual(2000);
    expect(aceitos.length).toBeGreaterThanOrEqual(400);
    expect(aceitos.filter((x) => temNegrito(x.modelo)).length).toBeGreaterThanOrEqual(100);
    expect(aceitos.filter((x) => temTitulo(x.modelo)).length).toBeGreaterThanOrEqual(100);
  });

  it("todo texto aceito pelo detector tem o modelo igual ao que a tela mostra", () => {
    const divergentes: string[] = [];
    for (const { texto, modelo } of aceitos) {
      let tela: Bloco[] | string;
      try {
        tela = extrair(html(texto));
      } catch (e) {
        tela = (e as Error).message;
      }
      if (JSON.stringify(tela) !== JSON.stringify(modelo)) divergentes.push(`${JSON.stringify(texto)} → tela ${JSON.stringify(tela)} × modelo ${JSON.stringify(modelo)}`);
    }
    expect(divergentes.slice(0, 5)).toEqual([]);
  });

  it("o gerador exercita cada regra: há texto recusado por cada construção que a tela muda", () => {
    const recusados = resultados.filter((x) => x.modelo === "recusado").map((x) => x.texto);
    for (const [nome, padrao] of [
      ["_", /_/],
      ["&entidade;", /&(copy|#35|amp);/],
      ["1) no começo", /^1\) /m],
      ["dois espaços no fim", / {2}\n./],
      ["título depois de linha", /.\n#{1,2} /],
      ["** depois de pontuação", /[!-/:-@[-`{-~]\*\*/],
      ["** colado à letra antes de pontuação", /[a-z]\*\*\./],
      ["** de fechar depois de espaço", / \*\*( |$)/m],
      ["barra antes de letra", /\\[a-z]/],
      ["=== depois de linha", /.\n===/],
    ] as const) {
      expect(recusados.some((t) => padrao.test(t)), nome).toBe(true);
    }
    /* E o título depois de linha também aparece ACEITO, para a regra de bloco próprio ser comparada com a tela. */
    expect(aceitos.some((x) => /.\n#{1,2} /.test(x.texto))).toBe(true);
  });

  it("o regimento-base preenchido e a bateria do B1 são aceitos e iguais à tela", () => {
    for (const texto of [regimentoPreenchido(), bateriaB1()]) {
      const modelo = modeloDoDocumento(texto);
      expect(extrair(html(texto))).toEqual(modelo);
    }
  });
});

/* ------------------------------------------------------------------- o PDF */

const RODAPE = [AVISO_DE_APOIO, "Texto-base validado juridicamente em 01/12/2026. Os campos preenchidos são de responsabilidade da empresa.", "Regimento interno, versão 1."];

const semEspaco = (t: string) => t.replace(/\s+/g, "");

/** O texto da tela (textContent do HTML), sem espaço: a prova de que o PDF não imprime barra nem perde caractere. */
const textoDaTela = (texto: string) => semEspaco(decodificar(html(texto).replace(/<[^>]+>/g, "")));

async function paginasDoPdf(texto: string) {
  const pdf = await gerarPdfDoDocumento({ content: texto, rodape: RODAPE, titulo: "Regimento interno (versão 1) — Filial Centro" });
  expect(pdf.subarray(0, 4).toString("latin1")).toBe("%PDF");
  return (await extractPdfPages(pdf, 50))!;
}

describe("o PDF escreve o que a tela mostra [C5] [C3]", () => {
  for (const [nome, gerar] of [
    ["regimento-base preenchido", regimentoPreenchido],
    ["bateria do B1", bateriaB1],
  ] as const) {
    it(`${nome}: o texto do PDF, sem o rodapé, é o textContent da tela; rodapé em todas as páginas`, async () => {
      const texto = gerar();
      const paginas = await paginasDoPdf(texto);
      let corpo = "";
      paginas.forEach((p, i) => {
        const rodape = [...RODAPE, `Página ${i + 1} de ${paginas.length}`];
        let resto = semEspaco(p);
        for (const linha of rodape) {
          const l = semEspaco(linha);
          expect(resto.includes(l), `página ${i + 1}: ${linha}`).toBe(true);
          resto = resto.replace(l, "");
        }
        corpo += resto;
      });
      expect(corpo).toBe(textoDaTela(texto));
      /* O escape não chega ao papel: as barras do PDF são só as dos valores (a\\b e a pontuação ASCII). */
      expect(texto.split("\\").length - 1).toBeGreaterThan(corpo.split("\\").length - 1);
    });
  }

  it("o regimento-base com a filial passa de uma página quando o texto cresce, e cada página tem o rodapé", async () => {
    const longo = `${regimentoPreenchido()}\n${Array.from({ length: 40 }, (_, i) => `Parágrafo extra ${i + 1} para encher a página e conferir a quebra.`).join("\n\n")}\n`;
    const paginas = await paginasDoPdf(longo);
    expect(paginas.length).toBeGreaterThan(1);
    paginas.forEach((p, i) => expect(semEspaco(p)).toContain(semEspaco(`Página ${i + 1} de ${paginas.length}`)));
  });
});

describe("o espaçamento desenhado: a largura de cada trecho é a soma dos glifos [C5]", () => {
  /*
   * A extração do projeto junta os itens com espaço e os testes acima comparam
   * sem espaço: nenhum dos dois vê palavra encostada. Aqui a prova é pela
   * geometria que o pdfjs lê do arquivo: ele junta o texto da mesma fonte num
   * item e põe os espaços pelo intervalo desenhado, e a largura do item é a
   * distância percorrida. Ela tem de ser a soma das larguras dos glifos do
   * texto do item (tabela AFM da Helvetica ou da Helvetica-Bold, um caractere
   * por vez, sem kerning) — espaço encolhido ou palavra sobreposta muda a soma.
   */
  type Item = { str: string; w: number; tamanho: number };
  async function itens(pdf: Buffer): Promise<Item[]> {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const doc = await pdfjs.getDocument({ data: new Uint8Array(pdf), useSystemFonts: false, verbosity: 0 }).promise;
    const todos: Item[] = [];
    for (let n = 1; n <= doc.numPages; n += 1) {
      const conteudo = await (await doc.getPage(n)).getTextContent();
      for (const i of conteudo.items) if ("str" in i && i.str) todos.push({ str: i.str, w: i.width, tamanho: Math.hypot(i.transform[0], i.transform[1]) });
    }
    return todos;
  }

  for (const [nome, gerar] of [
    ["regimento-base preenchido", regimentoPreenchido],
    ["bateria do B1", bateriaB1],
  ] as const) {
    it(`${nome}: todo item do corpo e do rodapé tem a largura da soma dos glifos`, async () => {
      const ref = await PDFDocument.create();
      const fontes = [await ref.embedFont(StandardFonts.Helvetica), await ref.embedFont(StandardFonts.HelveticaBold)];
      const soma = (f: (typeof fontes)[number], t: string, tamanho: number) => [...t].reduce((x, c) => x + f.widthOfTextAtSize(c, tamanho), 0);
      const pdf = await gerarPdfDoDocumento({ content: gerar(), rodape: RODAPE, titulo: "Regimento interno (versão 1) — Filial Centro" });
      const lidos = await itens(pdf);
      const errados = lidos
        .filter((i) => Math.min(...fontes.map((f) => Math.abs(soma(f, i.str, i.tamanho) - i.w))) > 0.01)
        .map((i) => `${JSON.stringify(i.str)}: lido ${i.w.toFixed(3)}, soma ${fontes.map((f) => soma(f, i.str, i.tamanho).toFixed(3)).join(" / ")}`);
      expect(errados.slice(0, 5)).toEqual([]);
      expect(lidos.filter((i) => i.str.includes(" ")).length).toBeGreaterThan(20);
    });
  }
});

describe("codificação pela fonte do pdf-lib [C6] [A6]", () => {
  const recusaDoPdf = async (content: string, rodape: string[] = []) => {
    try {
      await gerarPdfDoDocumento({ content, rodape, titulo: "t" });
      return null;
    } catch (e) {
      if (e instanceof Recusa) return e.message;
      throw e;
    }
  };

  it("≥ e emoji recusam, com a lista dos caracteres sem repetição", async () => {
    expect(await recusaDoPdf("a ≥ b ≥ c 😀\n")).toMatch(/caracteres que o PDF da ciência não escreve: U\+2265 \(≥\), U\+1F600 \(😀\)\.$/);
  });

  it("U+2028 recusa no conteúdo (espaço especial) e no rodapé (fonte)", async () => {
    expect(await recusaDoPdf("a b\n")).toMatch(/espaço especial/);
    expect(await recusaDoPdf("ok\n", ["a b"])).toMatch(/não escreve: U\+2028\.$/);
  });

  it("– — ª º ç e as vogais acentuadas passam, no corpo e no negrito", async () => {
    const texto = "# Título – já\n\nTravessão — 1ª e 2º, ação, à á â ã é ê í ó ô õ ú ü Ç **negrito — ção ª º**.\n";
    expect(await recusaDoPdf(texto, RODAPE)).toBeNull();
    const paginas = await paginasDoPdf(texto);
    expect(semEspaco(paginas.join(" "))).toContain(semEspaco("Travessão — 1ª e 2º, ação, à á â ã é ê í ó ô õ ú ü Ç negrito — ção ª º."));
  });
});
