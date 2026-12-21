import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import { Recusa } from "./checklist-de-desligamento";

/**
 * O PDF do regimento enviado para ciência (ferramentas de RH, fatia 3-3).
 *
 * O `content` congelado é Markdown com os valores escapados (barra antes de
 * toda pontuação). Não há parser de Markdown no servidor: este arquivo aceita
 * só um subconjunto pequeno, o que o regimento-base usa, e RECUSA o resto,
 * em vez de desenhar diferente do que a tela mostra. A lista é do que se
 * ACEITA: título "# " e "## ", parágrafo, negrito "**" em par válido, escape
 * com barra e texto comum. O PDF desenha só o modelo intermediário
 * (`modeloDoDocumento`). [C5]
 */

export type Trecho = { texto: string; negrito: boolean };
export type Bloco = { tipo: "h1" | "h2" | "p"; trechos: Trecho[] };

/** Pontuação ASCII: o que a barra escapa, como no CommonMark. */
const PONTUACAO = /^[!-/:-@[-`{-~]$/;
/** Caracteres que o Markdown pode tornar ativos fora de escape. */
const ATIVOS = new Set(["*", "_", "&", "<", ">", "[", "]", "!", "`", "~", "|", "#", "\\"]);
/** Qualquer espaço que não seja o espaço comum (a quebra de linha já foi separada). */
const OUTRO_ESPACO = /[^\S ]/u;

const recusa = (motivo: string, linha: number) =>
  new Recusa(`O documento tem formatação que o PDF da ciência não reproduz: ${motivo}, linha ${linha}.`);

/**
 * Normaliza os espaços do bloco inteiro, preservando as fronteiras dos
 * trechos: sequências de espaço viram um espaço (mesmo atravessando
 * trechos), as pontas do bloco são aparadas, trecho vazio some e trechos
 * vizinhos com o mesmo negrito se juntam. É a mesma função dos dois lados da
 * prova diferencial. [C5]
 */
export function normalizarTrechos(trechos: readonly Trecho[]): Trecho[] {
  const saida: Trecho[] = [];
  let anteriorEspaco = true; // início do bloco: espaço inicial some
  for (const t of trechos) {
    let texto = "";
    for (const c of t.texto.replace(/\s/g, " ")) {
      if (c === " ") {
        if (anteriorEspaco) continue;
        anteriorEspaco = true;
      } else {
        anteriorEspaco = false;
      }
      texto += c;
    }
    if (texto) saida.push({ texto, negrito: t.negrito });
  }
  /* A ponta final: o espaço só pode ter ficado no fim do último trecho. */
  while (saida.length) {
    const ultimo = saida[saida.length - 1];
    ultimo.texto = ultimo.texto.replace(/ $/, "");
    if (ultimo.texto) break;
    saida.pop();
  }
  const unidos: Trecho[] = [];
  for (const t of saida) {
    const anterior = unidos[unidos.length - 1];
    if (anterior && anterior.negrito === t.negrito) anterior.texto += t.texto;
    else unidos.push({ ...t });
  }
  return unidos;
}

/** O texto de uma linha: escapes desfeitos, negrito em par válido, nada mais ativo. */
function trechosDaLinha(s: string, n: number): Trecho[] {
  const trechos: Trecho[] = [];
  let atual = "";
  let negrito = false;
  const fechar = () => {
    trechos.push({ texto: atual, negrito });
    atual = "";
  };
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === "\\") {
      const proximo = s[i + 1];
      if (proximo === undefined) throw recusa("barra no fim da linha", n);
      if (!PONTUACAO.test(proximo)) throw recusa("barra fora de escape", n);
      atual += proximo;
      i += 2;
      continue;
    }
    if (s.startsWith("**", i)) {
      const antes = i === 0 ? "" : s[i - 1];
      const depois = s[i + 2] ?? "";
      if (!negrito) {
        /* Abre: no começo da linha ou depois de espaço, e antes de algo que não é espaço nem "*". */
        if ((antes === "" || antes === " ") && depois !== "" && !/[\s*]/.test(depois)) {
          fechar();
          negrito = true;
          i += 2;
          continue;
        }
      } else if (antes !== "" && !/[\s*]/.test(antes) && (depois === "" || depois === " " || (PONTUACAO.test(depois) && depois !== "*"))) {
        /* Fecha: depois de algo que não é espaço nem "*", e antes do fim, de espaço ou de pontuação que não seja "*". */
        fechar();
        negrito = false;
        i += 2;
        continue;
      }
      throw recusa("negrito fora do par aceito", n);
    }
    if (ATIVOS.has(c)) throw recusa(`"${c}" fora de escape`, n);
    atual += c;
    i += 1;
  }
  if (negrito) throw recusa("negrito sem fechar", n);
  fechar();
  return trechos;
}

/**
 * O modelo do documento: blocos h1, h2 e p, cada um com trechos {texto,
 * negrito}. Recusa (Recusa, 400) tudo o que está fora do subconjunto aceito.
 * Título é sempre um bloco próprio; linhas seguidas formam um parágrafo,
 * unidas por um espaço (a quebra suave). [C5]
 */
export function modeloDoDocumento(content: string): Bloco[] {
  const blocos: Bloco[] = [];
  let paragrafo: Trecho[] | null = null;
  const fecharParagrafo = () => {
    if (paragrafo) {
      const trechos = normalizarTrechos(paragrafo);
      if (trechos.length) blocos.push({ tipo: "p", trechos });
    }
    paragrafo = null;
  };
  const linhas = content.split("\n");
  linhas.forEach((linha, indice) => {
    const n = indice + 1;
    if (linha === "") return fecharParagrafo();
    if (OUTRO_ESPACO.test(linha)) throw recusa("espaço especial ou tab", n);
    if (linha.startsWith(" ")) throw recusa("espaço no começo da linha", n);
    if (/ {2,}$/.test(linha)) throw recusa("dois espaços no fim da linha", n);
    const titulo = /^(#{1,2}) (.*)$/.exec(linha);
    if (titulo) {
      fecharParagrafo();
      const trechos = normalizarTrechos(trechosDaLinha(titulo[2], n));
      if (!trechos.length) throw recusa("título vazio", n);
      blocos.push({ tipo: titulo[1] === "#" ? "h1" : "h2", trechos });
      return;
    }
    if (linha.startsWith("#")) throw recusa("título fora do formato", n);
    if (/^[-+>=]/.test(linha) || /^\d+[.)]/.test(linha)) throw recusa("início de linha de lista, citação ou sublinhado", n);
    if (linha.startsWith("*") && !/^\*\*[^\s*]/.test(linha)) throw recusa("início de linha com *", n);
    const trechos = trechosDaLinha(linha, n);
    if (paragrafo) paragrafo.push({ texto: " ", negrito: false }, ...trechos);
    else paragrafo = trechos;
  });
  fecharParagrafo();
  return blocos;
}

// ---------------------------------------------------------------- codificação

export type Fontes = { normal: PDFFont; negrito: PDFFont };

/** Os caracteres que a fonte do trecho não codifica, sem repetição, na ordem em que aparecem. [C6] */
function foraDaFonte(textos: { texto: string; fonte: PDFFont }[]): string[] {
  const cache = new Map<PDFFont, Set<number>>();
  const faltam: string[] = [];
  for (const { texto, fonte } of textos) {
    let suportados = cache.get(fonte);
    if (!suportados) {
      suportados = new Set(fonte.getCharacterSet());
      cache.set(fonte, suportados);
    }
    for (const c of texto) {
      if (!suportados.has(c.codePointAt(0)!) && !faltam.includes(c)) faltam.push(c);
    }
  }
  return faltam;
}

const mostrar = (c: string) => `U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}${/\p{L}|\p{N}|\p{P}|\p{S}/u.test(c) ? ` (${c})` : ""}`;

// ---------------------------------------------------------------- desenho

const A4: [number, number] = [595.28, 841.89];
const MARGEM = 56;
const RODAPE_ALTURA = 64;
const ESTILO = {
  h1: { tamanho: 15, antes: 6, depois: 10 },
  h2: { tamanho: 12.5, antes: 12, depois: 6 },
  p: { tamanho: 10.5, antes: 0, depois: 8 },
} as const;
const ENTRELINHA = 1.4;
const RODAPE_TAMANHO = 7.5;

type Palavra = { texto: string; fonte: PDFFont; espacoAntes: boolean };

/**
 * A largura que o `drawText` desenha: a soma das larguras dos glifos. O
 * `widthOfTextAtSize` do pdf-lib desconta o kerning ("To", "Te", "va"), que o
 * `drawText` não aplica; medir com ele encosta a palavra seguinte no espaço.
 */
const larguraDesenhada = (fonte: PDFFont, texto: string, tamanho: number) =>
  [...texto].reduce((total, c) => total + fonte.widthOfTextAtSize(c, tamanho), 0);

/** Quebra o bloco em linhas que cabem na largura; palavra maior que a linha é cortada por caractere. */
function quebrarEmLinhas(trechos: Trecho[], fontes: Fontes, tamanho: number, largura: number): Palavra[][] {
  const palavras: Palavra[] = [];
  let espaco = false;
  for (const t of trechos) {
    const fonte = t.negrito ? fontes.negrito : fontes.normal;
    for (const parte of t.texto.split(/( )/)) {
      if (parte === " ") {
        espaco = true;
        continue;
      }
      if (!parte) continue;
      /* Palavra colada ao trecho anterior (sem espaço) continua a mesma palavra visual. */
      palavras.push({ texto: parte, fonte, espacoAntes: espaco });
      espaco = false;
    }
  }
  const medir = (p: Palavra) => larguraDesenhada(p.fonte, p.texto, tamanho);
  const larguraDoEspaco = larguraDesenhada(fontes.normal, " ", tamanho);
  const linhas: Palavra[][] = [];
  let linha: Palavra[] = [];
  let usada = 0;
  for (const original of palavras) {
    const pedacos: Palavra[] = [];
    if (medir(original) > largura) {
      let resto = original.texto;
      let primeiro = true;
      while (resto) {
        let k = resto.length;
        while (k > 1 && larguraDesenhada(original.fonte, resto.slice(0, k), tamanho) > largura) k -= 1;
        pedacos.push({ texto: resto.slice(0, k), fonte: original.fonte, espacoAntes: primeiro && original.espacoAntes });
        resto = resto.slice(k);
        primeiro = false;
      }
    } else {
      pedacos.push(original);
    }
    for (const p of pedacos) {
      const extra = (linha.length && p.espacoAntes ? larguraDoEspaco : 0) + medir(p);
      if (linha.length && usada + extra > largura) {
        linhas.push(linha);
        linha = [{ ...p, espacoAntes: false }];
        usada = medir(p);
      } else {
        linha.push(linha.length ? p : { ...p, espacoAntes: false });
        usada += extra;
      }
    }
  }
  if (linha.length) linhas.push(linha);
  return linhas;
}

export type PedidoDePdf = {
  content: string;
  /** Linhas do rodapé, em todas as páginas; "Página X de Y" é acrescentada aqui. [C3] */
  rodape: string[];
  titulo: string;
};

/**
 * Gera o PDF: confere o subconjunto (C5) e a codificação da fonte (C6) antes
 * de desenhar qualquer coisa; desenha só o modelo intermediário. Recusa
 * lança `Recusa` (400) com o motivo.
 */
export async function gerarPdfDoDocumento({ content, rodape, titulo }: PedidoDePdf): Promise<Buffer> {
  const blocos = modeloDoDocumento(content);
  const pdf = await PDFDocument.create();
  const fontes: Fontes = {
    normal: await pdf.embedFont(StandardFonts.Helvetica),
    negrito: await pdf.embedFont(StandardFonts.HelveticaBold),
  };
  const faltam = foraDaFonte([
    ...blocos.flatMap((b) => b.trechos.map((t) => ({ texto: t.texto, fonte: b.tipo === "p" && !t.negrito ? fontes.normal : fontes.negrito }))),
    ...rodape.map((texto) => ({ texto, fonte: fontes.normal })),
    { texto: titulo, fonte: fontes.normal },
  ]);
  if (faltam.length) throw new Recusa(`O documento tem caracteres que o PDF da ciência não escreve: ${faltam.map(mostrar).join(", ")}.`);

  pdf.setTitle(titulo);
  pdf.setProducer("Portal NR-1");
  pdf.setCreator("Portal NR-1");
  const largura = A4[0] - 2 * MARGEM;
  const topo = A4[1] - MARGEM;
  const piso = MARGEM + RODAPE_ALTURA;

  let pagina = pdf.addPage(A4);
  let y = topo;
  for (const bloco of blocos) {
    const estilo = ESTILO[bloco.tipo];
    /* Título é sempre negrito, como o h1/h2 da tela. */
    const trechos = bloco.tipo === "p" ? bloco.trechos : bloco.trechos.map((t) => ({ ...t, negrito: true }));
    const linhas = quebrarEmLinhas(trechos, fontes, estilo.tamanho, largura);
    const altura = estilo.tamanho * ENTRELINHA;
    if (y !== topo) y -= estilo.antes;
    /* Título não fica sozinho no pé da página: leva junto ao menos duas linhas de espaço. */
    const reserva = bloco.tipo === "p" ? altura : altura * 3;
    if (y - reserva < piso) {
      pagina = pdf.addPage(A4);
      y = topo;
    }
    for (const linha of linhas) {
      if (y - altura < piso) {
        pagina = pdf.addPage(A4);
        y = topo;
      }
      y -= altura;
      let x = MARGEM;
      for (const p of linha) {
        if (p.espacoAntes) x += larguraDesenhada(fontes.normal, " ", estilo.tamanho);
        pagina.drawText(p.texto, { x, y, size: estilo.tamanho, font: p.fonte, color: rgb(0, 0, 0) });
        x += larguraDesenhada(p.fonte, p.texto, estilo.tamanho);
      }
    }
    y -= estilo.depois;
  }

  const paginas = pdf.getPages();
  paginas.forEach((pg, i) => {
    const linhasDoRodape = [...rodape, `Página ${i + 1} de ${paginas.length}`].flatMap((texto) =>
      quebrarEmLinhas([{ texto, negrito: false }], fontes, RODAPE_TAMANHO, largura),
    );
    const altura = RODAPE_TAMANHO * 1.35;
    let yr = MARGEM + altura * (linhasDoRodape.length - 1);
    pg.drawLine({ start: { x: MARGEM, y: yr + altura + 4 }, end: { x: A4[0] - MARGEM, y: yr + altura + 4 }, thickness: 0.5, color: rgb(0.6, 0.6, 0.6) });
    for (const linha of linhasDoRodape) {
      let x = MARGEM;
      for (const p of linha) {
        if (p.espacoAntes) x += larguraDesenhada(fontes.normal, " ", RODAPE_TAMANHO);
        pg.drawText(p.texto, { x, y: yr, size: RODAPE_TAMANHO, font: p.fonte, color: rgb(0.3, 0.3, 0.3) });
        x += larguraDesenhada(p.fonte, p.texto, RODAPE_TAMANHO);
      }
      yr -= altura;
    }
  });
  return Buffer.from(await pdf.save());
}
