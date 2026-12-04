import fs from "node:fs";
import path from "node:path";
import { Recusa } from "./checklist-de-desligamento";
import { escaparMarkdown, linhaUnica } from "./markdown";

/**
 * Contrato e regimento (ferramentas de RH, fase 3): as regras puras do modelo
 * e da montagem do documento. Nada aqui lê ou grava banco. [F3]
 */

/**
 * O único marcador do salário, gravado sem escape. A página de impressão troca
 * só este texto pelo valor digitado, que nunca chega ao servidor. [N2]
 */
export const MARCADOR_DO_SALARIO = "[salário informado na impressão]";
export const CHAVE_DO_SALARIO = "salario";

export const LIMITE_DO_CORPO = 100 * 1024;
export const LIMITE_DE_LIVRES = 30;
export const LIMITE_DO_VALOR = 500;
export const LIMITE_DO_NOME = 120;
const LIMITE_DA_CHAVE = 40;

/** As variáveis que vêm da ficha e do cadastro. Fora desta lista, é campo livre. */
export const VARIAVEIS_DA_FICHA = [
  "nome",
  "cpf",
  "matricula",
  "cargo",
  "admissao",
  "nascimento",
  "unidade",
  "endereco_unidade",
  "empregador",
  "cnpj",
  "rg",
  "ctps",
  "pis",
  "endereco",
  "data_de_hoje",
] as const;
export type VariavelDaFicha = (typeof VARIAVEIS_DA_FICHA)[number];
const DA_FICHA: ReadonlySet<string> = new Set(VARIAVEIS_DA_FICHA);

const VARIAVEL = /\{\{([a-z][a-z0-9_]*)\}\}/g;

export type Analise = {
  /** Variáveis da ficha que o modelo usa, na ordem em que aparecem. */
  daFicha: VariavelDaFicha[];
  /** Campos livres, na ordem em que aparecem. */
  livres: string[];
  /** O modelo usa {{salario}}. */
  temSalario: boolean;
};

const semAcento = (t: string) => t.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Chave livre com cara de salário: o valor iria ao servidor e ficaria gravado. [B2] */
export function pareceSalario(chave: string): boolean {
  if (chave === CHAVE_DO_SALARIO) return false;
  const c = semAcento(chave);
  return c.includes("salar") || c.includes("remunera");
}

function linhaDe(corpo: string, pos: number) {
  const antes = corpo.slice(0, pos);
  const linha = antes.split("\n").length;
  const inicio = antes.lastIndexOf("\n") + 1;
  const fim = corpo.indexOf("\n", pos);
  const trecho = corpo.slice(inicio, fim === -1 ? undefined : fim).trim();
  return { linha, trecho: trecho.length > 60 ? `${trecho.slice(0, 57)}...` : trecho };
}

/**
 * Lê o corpo do modelo: tamanho, sintaxe das variáveis, chave com cara de
 * salário e teto de campos livres. Qualquer "{{" ou "}}" que não seja o
 * começo ou o fim de uma variável exata recusa, dizendo a linha. [A1] [B2]
 */
export function analisarModelo(corpo: string): Analise {
  if (Buffer.byteLength(corpo, "utf8") > LIMITE_DO_CORPO) throw new Recusa("O modelo passa de 100 KB.");
  if (/[\p{Cc}]/u.test(corpo.replace(/[\n\r\t]/g, ""))) throw new Recusa("O modelo tem caractere de controle.");

  const inicios = new Set<number>();
  const fins = new Set<number>();
  const chaves: { chave: string; pos: number }[] = [];
  for (const m of corpo.matchAll(VARIAVEL)) {
    const pos = m.index!;
    inicios.add(pos);
    fins.add(pos + m[0].length - 2);
    chaves.push({ chave: m[1], pos });
  }
  for (let i = corpo.indexOf("{{"); i !== -1; i = corpo.indexOf("{{", i + 1)) {
    if (!inicios.has(i)) {
      const { linha, trecho } = linhaDe(corpo, i);
      throw new Recusa(`Variável malformada na linha ${linha}: "${trecho}". Use {{chave}}, em minúsculas, sem espaço.`);
    }
  }
  for (let i = corpo.indexOf("}}"); i !== -1; i = corpo.indexOf("}}", i + 1)) {
    if (!fins.has(i)) {
      const { linha, trecho } = linhaDe(corpo, i);
      throw new Recusa(`Variável malformada na linha ${linha}: "${trecho}". Use {{chave}}, em minúsculas, sem espaço.`);
    }
  }

  const daFicha: VariavelDaFicha[] = [];
  const livres: string[] = [];
  let temSalario = false;
  for (const { chave, pos } of chaves) {
    const { linha } = linhaDe(corpo, pos);
    if (chave.length > LIMITE_DA_CHAVE) throw new Recusa(`Variável longa demais na linha ${linha}: até ${LIMITE_DA_CHAVE} caracteres.`);
    if (chave === CHAVE_DO_SALARIO) {
      temSalario = true;
    } else if (pareceSalario(chave)) {
      throw new Recusa(`Linha ${linha}: {{${chave}}}. Use {{salario}}: o salário não é gravado.`);
    } else if (DA_FICHA.has(chave)) {
      if (!daFicha.includes(chave as VariavelDaFicha)) daFicha.push(chave as VariavelDaFicha);
    } else if (!livres.includes(chave)) {
      livres.push(chave);
    }
  }
  if (livres.length > LIMITE_DE_LIVRES) throw new Recusa(`O modelo tem ${livres.length} campos livres: até ${LIMITE_DE_LIVRES}.`);
  return { daFicha, livres, temSalario };
}

export function validarNomeDoModelo(raw: unknown): string {
  if (typeof raw !== "string") throw new Recusa("Informe o nome do modelo.");
  const nome = linhaUnica(raw);
  if (!nome) throw new Recusa("Informe o nome do modelo.");
  if (nome.length > LIMITE_DO_NOME) throw new Recusa(`O nome do modelo vai até ${LIMITE_DO_NOME} caracteres.`);
  return nome;
}

export function validarCorpoDoModelo(raw: unknown): { corpo: string; analise: Analise } {
  if (typeof raw !== "string" || !raw.trim()) throw new Recusa("Escreva o texto do modelo.");
  const corpo = raw.replace(/\r\n?/g, "\n");
  return { corpo, analise: analisarModelo(corpo) };
}

// ---------------------------------------------------------------- dados

export type DadosDaFicha = {
  nome: string;
  cpf: string | null;
  matricula: string | null;
  cargo: string | null;
  admissao: Date | null;
  nascimento: Date | null;
  unidade: string | null;
  enderecoDaUnidade: string | null;
  razaoSocialDaFilial: string | null;
  cnpjDaFilial: string | null;
  nomeDaEmpresa: string;
  cnpjDaEmpresa: string | null;
  rg: string | null;
  ctpsNumero: string | null;
  ctpsSerie: string | null;
  ctpsUf: string | null;
  pis: string | null;
  endereco: string | null;
  complemento: string | null;
  bairro: string | null;
  cidade: string | null;
  hoje: Date;
};

const vazio = (t: string | null | undefined): t is null | undefined => !t || !t.trim();
const so = (t: string | null | undefined) => (vazio(t) ? null : t.trim());

export function formatarCpf(t: string | null): string | null {
  if (vazio(t)) return null;
  const d = t.replace(/\D/g, "");
  return d.length === 11 ? `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}` : t.trim();
}

export function formatarCnpj(t: string | null): string | null {
  if (vazio(t)) return null;
  const d = t.replace(/\D/g, "");
  return d.length === 14 ? `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}` : t.trim();
}

/** Data de calendário (gravada à meia-noite UTC) como dd/mm/aaaa. */
export function formatarData(d: Date | null): string | null {
  if (!d) return null;
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  return `${dd}/${mm}/${d.getUTCFullYear()}`;
}

/** O dia de hoje em Brasília, como dd/mm/aaaa. */
export function hojeEmBrasilia(agora: Date): string {
  const p = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric" }).format(agora);
  return p;
}

/** O valor de cada variável da ficha, ou null quando o cadastro não tem. */
export function valoresDaFicha(d: DadosDaFicha): Record<VariavelDaFicha, string | null> {
  const ctps = so(d.ctpsNumero)
    ? [so(d.ctpsNumero), so(d.ctpsSerie) ? `série ${so(d.ctpsSerie)}` : null, so(d.ctpsUf)].filter(Boolean).join(", ")
    : null;
  const endereco = [so(d.endereco), so(d.complemento), so(d.bairro), so(d.cidade)].filter(Boolean).join(", ") || null;
  return {
    nome: so(d.nome),
    cpf: formatarCpf(d.cpf),
    matricula: so(d.matricula),
    cargo: so(d.cargo),
    admissao: formatarData(d.admissao),
    nascimento: formatarData(d.nascimento),
    unidade: so(d.unidade),
    endereco_unidade: so(d.enderecoDaUnidade),
    empregador: so(d.razaoSocialDaFilial) ?? so(d.nomeDaEmpresa),
    cnpj: formatarCnpj(so(d.cnpjDaFilial) ?? so(d.cnpjDaEmpresa)),
    rg: so(d.rg),
    ctps,
    pis: so(d.pis),
    endereco,
    data_de_hoje: hojeEmBrasilia(d.hoje),
  };
}

/** Os campos que a tela pede: os livres e as variáveis da ficha que estão vazias. */
export function camposPedidos(a: Analise, valores: Record<VariavelDaFicha, string | null>): string[] {
  return [...a.daFicha.filter((k) => valores[k] === null), ...a.livres];
}

/**
 * `campos` estrito: só as chaves que o modelo pede, cada uma texto numa linha
 * só, até 500 caracteres. Qualquer outra chave, inclusive "salario" ou uma
 * variável da ficha que já tem valor, recusa sem gravar. [B2] [A2] [A3]
 */
export function validarCampos(raw: unknown, pedidos: readonly string[]): Record<string, string> {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) throw new Recusa("campos tem de ser um objeto.");
  const saida: Record<string, string> = {};
  for (const [chave, valor] of Object.entries(raw as Record<string, unknown>)) {
    if (chave === CHAVE_DO_SALARIO || pareceSalario(chave)) {
      throw new Recusa("O salário não vai ao servidor: ele é informado só na impressão.");
    }
    if (!pedidos.includes(chave)) throw new Recusa(`Campo não pedido por este modelo: ${chave}.`);
    if (typeof valor !== "string") throw new Recusa(`O campo ${chave} tem de ser texto.`);
    const v = linhaUnica(valor);
    if (v.length > LIMITE_DO_VALOR) throw new Recusa(`O campo ${chave} vai até ${LIMITE_DO_VALOR} caracteres.`);
    if (v) saida[chave] = v;
  }
  return saida;
}

/**
 * Troca as variáveis: o salário pelo marcador, sem escape; o resto pelo valor
 * da ficha ou do campo, numa linha só e com toda pontuação escapada. O que
 * falta sai marcado "[a preencher: chave]" e entra em `faltando`. [B1] [N2]
 */
export function montarDocumento(
  corpo: string,
  valores: Record<VariavelDaFicha, string | null>,
  campos: Record<string, string>,
): { conteudo: string; faltando: string[] } {
  const faltando: string[] = [];
  const conteudo = corpo.replace(VARIAVEL, (_todo, chave: string) => {
    if (chave === CHAVE_DO_SALARIO) return MARCADOR_DO_SALARIO;
    const v = DA_FICHA.has(chave) ? (valores[chave as VariavelDaFicha] ?? campos[chave] ?? null) : (campos[chave] ?? null);
    if (v === null) {
      if (!faltando.includes(chave)) faltando.push(chave);
      return escaparMarkdown(`[a preencher: ${chave}]`);
    }
    return escaparMarkdown(v);
  });
  return { conteudo, faltando };
}

// ---------------------------------------------------------------- modelos-base

export type ModeloBase = { chave: string; nome: string; versao: number; corpo: string };

const PASTA_DOS_MODELOS = path.resolve(__dirname, "../../config/modelos-de-documento");

/** Lê um arquivo-base: cabeçalho entre "---" com chave, nome, versão e situação. */
export function lerModeloBase(texto: string, arquivo: string): ModeloBase {
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(texto.replace(/\r\n?/g, "\n"));
  if (!m) throw new Error(`${arquivo}: sem cabeçalho`);
  const cab = Object.fromEntries(
    m[1].split("\n").map((l) => {
      const i = l.indexOf(":");
      return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
    }),
  );
  const versao = Number(cab.versao);
  if (!cab.chave || !cab.nome || !Number.isInteger(versao) || versao < 1) throw new Error(`${arquivo}: cabeçalho incompleto`);
  if (cab.situacao !== "A VALIDAR JURIDICAMENTE") throw new Error(`${arquivo}: falta "A VALIDAR JURIDICAMENTE"`);
  return { chave: cab.chave, nome: cab.nome, versao, corpo: m[2].trim() + "\n" };
}

export function modelosBase(pasta = PASTA_DOS_MODELOS): ModeloBase[] {
  return fs
    .readdirSync(pasta)
    .filter((f) => f.endsWith(".md"))
    .sort()
    .map((f) => lerModeloBase(fs.readFileSync(path.join(pasta, f), "utf8"), f));
}
