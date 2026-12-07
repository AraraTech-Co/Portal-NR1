import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { aprovacaoDoCabecalho, cabecalhoECorpo, type AprovacaoDaBase } from "./contrato";

/*
  A trilha de prevenção trabalhista (fase 4): os módulos do curso da gestão
  ficam em arquivo, com o mesmo cabeçalho de aprovação dos textos-base da
  3-3. O módulo aprovado leva o hash do corpo que o advogado viu: uma frase
  mudada depois do parecer faz o módulo deixar de sair aprovado. [F4-2]
*/

/**
 * `base` é a referência legal, para a conferência do advogado: entra no hash
 * do texto aprovado, mas não vai para o aluno. `explicacao` também entra no
 * hash; mostrá-la depois da prova é a 4-3.
 */
export type SlideDaTrilha = { titulo: string; corpo: string; base: string | null };
export type QuestaoDaTrilha = { enunciado: string; opcoes: string[]; correta: number; explicacao: string };

export type ModuloDaTrilha = {
  chave: string;
  nome: string;
  ordem: number;
  versao: number;
  duracaoMinutos: number;
  notaMinima: number;
  /** null = A VALIDAR JURIDICAMENTE. */
  aprovacao: AprovacaoDaBase | null;
  slides: SlideDaTrilha[];
  questoes: QuestaoDaTrilha[];
};

const CAMPOS = new Set([
  "chave",
  "nome",
  "ordem",
  "versao",
  "duracao_minutos",
  "nota_minima",
  "situacao",
  "aprovado_em",
  "parecer",
  "hash_do_texto",
]);

const PASTA_DA_TRILHA = path.resolve(__dirname, "../../config/trilha-base");

/** O sha256, em hexadecimal minúsculo, do corpo como o leitor o produz. */
export function hashDoCorpo(corpo: string): string {
  return createHash("sha256").update(corpo, "utf8").digest("hex");
}

/** O hash que vai no cabeçalho do módulo aprovado. É o que o script imprime. */
export function hashDoArquivo(texto: string, arquivo: string): string {
  return hashDoCorpo(cabecalhoECorpo(texto, arquivo).corpo);
}

function inteiro(v: string | undefined, min: number, max = Number.MAX_SAFE_INTEGER): number | null {
  if (v === undefined || !/^\d+$/.test(v)) return null;
  const n = Number(v);
  return n >= min && n <= max ? n : null;
}

function lerQuestao(bloco: string, arquivo: string, n: number): QuestaoDaTrilha {
  const linhas = bloco.split("\n");
  const primeiraOpcao = linhas.findIndex((l) => l.startsWith("- "));
  if (primeiraOpcao === -1) throw new Error(`${arquivo}: questão ${n} sem opções`);
  const enunciado = linhas.slice(0, primeiraOpcao).join("\n").trim();
  if (!enunciado) throw new Error(`${arquivo}: questão ${n} sem enunciado`);
  const resto = linhas.slice(primeiraOpcao).filter((l) => l.trim() !== "");
  const ultima = resto.pop() ?? "";
  if (!ultima.startsWith("Explicação: ") || !ultima.slice(12).trim()) {
    throw new Error(`${arquivo}: questão ${n} sem a linha "Explicação:" depois das opções`);
  }
  const explicacao = ultima.slice(12).trim();
  if (resto.some((l) => !l.startsWith("- "))) throw new Error(`${arquivo}: questão ${n} com texto entre as opções`);
  const opcoes: string[] = [];
  const certas: number[] = [];
  for (const l of resto) {
    const marcada = l.startsWith("- [x] ");
    const texto = (marcada ? l.slice(6) : l.slice(2)).trim();
    if (!texto) throw new Error(`${arquivo}: questão ${n} com opção vazia`);
    if (marcada) certas.push(opcoes.length);
    opcoes.push(texto);
  }
  if (opcoes.length < 2 || opcoes.length > 5) throw new Error(`${arquivo}: questão ${n} precisa de 2 a 5 opções`);
  if (certas.length !== 1) throw new Error(`${arquivo}: questão ${n} precisa de exatamente uma opção [x]`);
  return { enunciado, opcoes, correta: certas[0], explicacao };
}

/**
 * Lê um módulo. Recusa, com o nome do arquivo e o motivo: cabeçalho fora da
 * regra da 3-3, campo desconhecido, hash ausente ou diferente no aprovado,
 * hash no pendente, `[confirmar]` no aprovado, menos de um slide, fora de 3
 * a 5 questões, ou questão fora de 2 a 5 opções com exatamente uma certa.
 */
export function lerModuloDaTrilha(texto: string, arquivo: string): ModuloDaTrilha {
  const { cab, corpo } = cabecalhoECorpo(texto, arquivo);
  const desconhecido = Object.keys(cab).find((k) => !CAMPOS.has(k));
  if (desconhecido !== undefined) throw new Error(`${arquivo}: campo desconhecido no cabeçalho: ${desconhecido}`);
  const ordem = inteiro(cab.ordem, 1);
  const versao = inteiro(cab.versao, 1);
  const duracaoMinutos = inteiro(cab.duracao_minutos, 1);
  const notaMinima = inteiro(cab.nota_minima, 0, 100);
  if (!cab.chave || !cab.nome || ordem === null || versao === null || duracaoMinutos === null || notaMinima === null) {
    throw new Error(`${arquivo}: cabeçalho incompleto`);
  }
  const aprovacao = aprovacaoDoCabecalho(cab, arquivo);
  if (aprovacao === null) {
    if (cab.hash_do_texto !== undefined) throw new Error(`${arquivo}: hash do texto sem a situação APROVADO`);
  } else {
    if (!cab.hash_do_texto) throw new Error(`${arquivo}: aprovado sem o hash do texto`);
    if (cab.hash_do_texto !== hashDoCorpo(corpo)) throw new Error(`${arquivo}: o texto mudou depois da aprovação`);
    if (/\[confirmar\]/i.test(corpo)) throw new Error(`${arquivo}: aprovado com [confirmar] no texto`);
  }

  const partes = corpo.split(/^(?=## )/m);
  if (!partes[0].startsWith("## ")) {
    if (partes[0].trim() !== "") throw new Error(`${arquivo}: texto antes do primeiro slide`);
    partes.shift();
  }
  const slides: SlideDaTrilha[] = [];
  const questoes: QuestaoDaTrilha[] = [];
  for (const parte of partes) {
    const quebra = parte.indexOf("\n");
    const titulo = (quebra === -1 ? parte : parte.slice(0, quebra)).slice(3).trim();
    const resto = quebra === -1 ? "" : parte.slice(quebra + 1).trim();
    if (titulo.startsWith("Slide:")) {
      const t = titulo.slice(6).trim();
      const linhas = resto.split("\n");
      const bases = linhas.filter((l) => l.startsWith("Base: "));
      if (bases.length > 1) throw new Error(`${arquivo}: slide com mais de uma linha "Base:"`);
      const texto = linhas.filter((l) => !l.startsWith("Base: ")).join("\n").trim();
      if (!t || !texto) throw new Error(`${arquivo}: slide sem título ou sem texto`);
      if (questoes.length > 0) throw new Error(`${arquivo}: slide depois das questões`);
      slides.push({ titulo: t, corpo: texto, base: bases.length ? bases[0].slice(6).trim() : null });
    } else if (titulo === "Questão") {
      questoes.push(lerQuestao(resto, arquivo, questoes.length + 1));
    } else {
      throw new Error(`${arquivo}: seção desconhecida: ${titulo}`);
    }
  }
  if (slides.length < 1) throw new Error(`${arquivo}: módulo sem slide`);
  if (questoes.length < 3 || questoes.length > 5) throw new Error(`${arquivo}: o módulo precisa de 3 a 5 questões`);
  return { chave: cab.chave, nome: cab.nome, ordem, versao, duracaoMinutos, notaMinima, aprovacao, slides, questoes };
}

/** Os módulos da pasta, na ordem. Chave e ordem não se repetem. A pasta só muda por parâmetro. */
export function modulosDaTrilha(pasta = PASTA_DA_TRILHA): ModuloDaTrilha[] {
  const modulos = fs
    .readdirSync(pasta)
    .filter((f) => f.endsWith(".md"))
    .sort()
    .map((f) => lerModuloDaTrilha(fs.readFileSync(path.join(pasta, f), "utf8"), f));
  const chaves = new Set<string>();
  const ordens = new Set<number>();
  for (const m of modulos) {
    if (chaves.has(m.chave)) throw new Error(`trilha: chave repetida: ${m.chave}`);
    if (ordens.has(m.ordem)) throw new Error(`trilha: ordem repetida: ${m.ordem}`);
    chaves.add(m.chave);
    ordens.add(m.ordem);
  }
  return modulos.sort((a, b) => a.ordem - b.ordem);
}
