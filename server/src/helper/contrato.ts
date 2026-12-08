import { createHash } from "node:crypto";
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

/** O aviso de todo resultado e documento das ferramentas de RH (spec, regra 5). */
export const AVISO_DE_APOIO = "Modelo de apoio. Revise com seu contador/advogado antes de usar.";

export const LIMITE_DO_CORPO = 100 * 1024;
export const LIMITE_DE_LIVRES = 30;
export const LIMITE_DO_VALOR = 500;
export const LIMITE_DO_NOME = 120;
const LIMITE_DA_CHAVE = 40;

export type TipoDeModelo = "CONTRACT" | "INTERNAL_RULES";
export const TIPOS_DE_MODELO: readonly TipoDeModelo[] = ["CONTRACT", "INTERNAL_RULES"];

/**
 * O endereço do canal de denúncia: sempre pedido quando o modelo o usa. A
 * tela preenche com o endereço deste portal, e o servidor confere o caminho
 * da empresa. [R3]
 */
export const CHAVE_DO_CANAL = "canal_de_denuncia";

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
  CHAVE_DO_CANAL,
] as const;
export type VariavelDaFicha = (typeof VARIAVEIS_DA_FICHA)[number];
const DA_FICHA: ReadonlySet<string> = new Set(VARIAVEIS_DA_FICHA);

/** O que o regimento pode usar: a empresa ou a filial, nunca a pessoa. [R2] */
export const VARIAVEIS_DO_REGIMENTO: readonly VariavelDaFicha[] = [
  "empregador",
  "cnpj",
  "unidade",
  "endereco_unidade",
  "data_de_hoje",
  CHAVE_DO_CANAL,
];
const DO_REGIMENTO: ReadonlySet<string> = new Set(VARIAVEIS_DO_REGIMENTO);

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
 * Lê o corpo do modelo pela regra do tipo: tamanho, sintaxe das variáveis,
 * chave com cara de salário e teto de campos livres. Qualquer "{{" ou "}}"
 * que não seja o começo ou o fim de uma variável exata recusa, dizendo a
 * linha. No regimento, variável da pessoa e salário recusam. É a única
 * leitura do corpo: salvar, mostrar, prévia e geração passam por aqui com o
 * tipo do modelo. [A1] [B2] [R2] [N2]
 */
export function analisarModelo(corpo: string, tipo: TipoDeModelo): Analise {
  if (!TIPOS_DE_MODELO.includes(tipo)) throw new Recusa("Tipo de modelo desconhecido.");
  const regimento = tipo === "INTERNAL_RULES";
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
    if (regimento && (chave === CHAVE_DO_SALARIO || pareceSalario(chave))) {
      throw new Recusa(`Linha ${linha}: {{${chave}}}. O regimento não leva salário.`);
    } else if (regimento && DA_FICHA.has(chave) && !DO_REGIMENTO.has(chave)) {
      throw new Recusa(`Linha ${linha}: {{${chave}}} é da ficha de uma pessoa; o regimento é da empresa.`);
    } else if (chave === CHAVE_DO_SALARIO) {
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

export function validarCorpoDoModelo(raw: unknown, tipo: TipoDeModelo): { corpo: string; analise: Analise } {
  if (typeof raw !== "string" || !raw.trim()) throw new Recusa("Escreva o texto do modelo.");
  const corpo = raw.replace(/\r\n?/g, "\n");
  return { corpo, analise: analisarModelo(corpo, tipo) };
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
    canal_de_denuncia: null,
  };
}

export type DadosDaEmpresa = {
  unidade: string | null;
  enderecoDaUnidade: string | null;
  razaoSocialDaFilial: string | null;
  cnpjDaFilial: string | null;
  nomeDaEmpresa: string;
  cnpjDaEmpresa: string | null;
  hoje: Date;
};

/**
 * Os valores do regimento: a filial, quando há, senão a empresa. Nada da
 * pessoa. Na empresa inteira, unidade e endereço da unidade ficam vazios e
 * viram campo a preencher se o modelo os usa. [R2] [A2]
 */
export function valoresDaEmpresa(d: DadosDaEmpresa): Record<VariavelDaFicha, string | null> {
  const valores = Object.fromEntries(VARIAVEIS_DA_FICHA.map((k) => [k, null])) as Record<VariavelDaFicha, string | null>;
  return {
    ...valores,
    unidade: so(d.unidade),
    endereco_unidade: so(d.enderecoDaUnidade),
    empregador: so(d.razaoSocialDaFilial) ?? so(d.nomeDaEmpresa),
    cnpj: formatarCnpj(so(d.cnpjDaFilial) ?? so(d.cnpjDaEmpresa)),
    data_de_hoje: hojeEmBrasilia(d.hoje),
  };
}

export const CANAL_ERRADO = "O endereço do canal de denúncia não confere com o desta empresa.";

/**
 * O endereço do canal tem de ser `http(s)://host[:porta]/canal/<empresa>`,
 * e, quando a requisição traz `Origin`, no mesmo host dela. É conferência de
 * correção, não de segurança: quem grava já escreve qualquer endereço no
 * corpo do modelo. Ela impede o canal de sair, por engano, com outra empresa,
 * outro caminho ou outro domínio. [R3] [N4]
 */
export function conferirCanal(valor: string, organizationId: string, origem: string | undefined): void {
  const caminho = `/canal/${encodeURIComponent(organizationId)}`.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = new RegExp(`^https?://([A-Za-z0-9.-]+(?::\\d{1,5})?)${caminho}$`).exec(valor);
  if (!m) throw new Recusa(CANAL_ERRADO);
  if (origem !== undefined && origem !== "null") {
    let host: string;
    try {
      host = new URL(origem).host;
    } catch {
      throw new Recusa(CANAL_ERRADO);
    }
    if (host.toLowerCase() !== m[1].toLowerCase()) throw new Recusa(CANAL_ERRADO);
  }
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

export type SecaoDoModeloBase = { titulo: string; corpo: string };

/** A aprovação do advogado: a data e o código do parecer. Nome e OAB nunca entram aqui (o repositório é público). [C1] */
export type AprovacaoDaBase = { aprovadoEm: string; parecer: string };

export type ModeloBase = {
  chave: string;
  nome: string;
  versao: number;
  tipo: TipoDeModelo;
  corpo: string;
  /** null = A VALIDAR JURIDICAMENTE. [C1] */
  aprovacao: AprovacaoDaBase | null;
  /** Só no regimento: o texto antes da primeira seção e as seções "## ", na ordem do arquivo. [R1] */
  preambulo: string | null;
  secoes: SecaoDoModeloBase[] | null;
};

/** Divide o regimento em preâmbulo e seções, cada uma a partir de uma linha "## Título". [R1] */
export function dividirEmSecoes(corpo: string): { preambulo: string; secoes: SecaoDoModeloBase[] } {
  const partes = corpo.split(/^(?=## )/m);
  const preambulo = partes[0].startsWith("## ") ? "" : partes.shift()!.trim();
  const secoes = partes.map((p) => {
    const quebra = p.indexOf("\n");
    const titulo = (quebra === -1 ? p : p.slice(0, quebra)).slice(3).trim();
    return { titulo, corpo: quebra === -1 ? "" : p.slice(quebra + 1).trim() };
  });
  return { preambulo, secoes };
}

const PASTA_DOS_MODELOS = path.resolve(__dirname, "../../config/modelos-de-documento");

/** O código do parecer: ano e número, sem nada que identifique o advogado. [C1] */
const PARECER = /^PJ-\d{4}-\d{3}$/;

/** AAAA-MM-DD que existe no calendário. */
function dataDoCalendario(s: string | undefined): boolean {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/**
 * A situação do cabeçalho: "A VALIDAR JURIDICAMENTE", sem campo de aprovação,
 * ou "APROVADO" com `aprovado_em` (data do calendário) e `parecer`
 * (PJ-AAAA-NNN). Qualquer outra combinação recusa o arquivo. [C1]
 */
export function aprovacaoDoCabecalho(cab: Record<string, string>, arquivo: string): AprovacaoDaBase | null {
  if (cab.situacao === "A VALIDAR JURIDICAMENTE") {
    if (cab.aprovado_em !== undefined || cab.parecer !== undefined) throw new Error(`${arquivo}: aprovação sem a situação APROVADO`);
    return null;
  }
  if (cab.situacao !== "APROVADO") throw new Error(`${arquivo}: situação desconhecida`);
  if (!dataDoCalendario(cab.aprovado_em)) throw new Error(`${arquivo}: aprovado_em inválido`);
  if (!PARECER.test(cab.parecer ?? "")) throw new Error(`${arquivo}: parecer inválido`);
  return { aprovadoEm: cab.aprovado_em, parecer: cab.parecer };
}

/**
 * O cabeçalho entre "---" e o corpo de um arquivo-base, como todo leitor os
 * vê: "\r\n" vira "\n" e o corpo sai aparado, com uma quebra no fim. A trilha
 * (fase 4) usa a mesma função, e o hash do texto aprovado é deste corpo. [F4-2]
 */
export function cabecalhoECorpo(texto: string, arquivo: string): { cab: Record<string, string>; corpo: string } {
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(texto.replace(/\r\n?/g, "\n"));
  if (!m) throw new Error(`${arquivo}: sem cabeçalho`);
  const cab = Object.fromEntries(
    m[1].split("\n").map((l) => {
      const i = l.indexOf(":");
      return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
    }),
  );
  return { cab, corpo: m[2].trim() + "\n" };
}

/** O sha256, em hexadecimal minúsculo, do corpo como o leitor o produz. [F4-2] [F3-4] */
export function hashDoCorpo(corpo: string): string {
  return createHash("sha256").update(corpo, "utf8").digest("hex");
}

/** O hash que vai no cabeçalho do texto aprovado. É o que o script imprime. [F4-2] [F3-4] */
export function hashDoArquivo(texto: string, arquivo: string): string {
  return hashDoCorpo(cabecalhoECorpo(texto, arquivo).corpo);
}

/**
 * A aprovação de um arquivo-base (modelo da 3-3 ou módulo da trilha), amarrada
 * ao texto que o advogado leu: além do cabeçalho, o aprovado leva o hash do
 * corpo e não tem `[confirmar]`; o pendente não leva hash. É a única regra dos
 * dois leitores. [F4-2] [F3-4]
 */
export function aprovacaoDoTexto(cab: Record<string, string>, corpo: string, arquivo: string): AprovacaoDaBase | null {
  const aprovacao = aprovacaoDoCabecalho(cab, arquivo);
  if (aprovacao === null) {
    if (cab.hash_do_texto !== undefined) throw new Error(`${arquivo}: hash do texto sem a situação APROVADO`);
    return null;
  }
  if (!cab.hash_do_texto) throw new Error(`${arquivo}: aprovado sem o hash do texto`);
  if (cab.hash_do_texto !== hashDoCorpo(corpo)) throw new Error(`${arquivo}: o texto mudou depois da aprovação`);
  if (/\[confirmar\]/i.test(corpo)) throw new Error(`${arquivo}: aprovado com [confirmar] no texto`);
  return aprovacao;
}

/** Os campos do cabeçalho do modelo-base. Fora desta lista, o arquivo é recusado. [F3-4] */
const CAMPOS_DO_MODELO = new Set(["chave", "nome", "versao", "tipo", "situacao", "aprovado_em", "parecer", "hash_do_texto"]);

/** Lê um arquivo-base: cabeçalho entre "---" com chave, nome, versão, situação e, no regimento, tipo; o aprovado leva o hash do corpo. [F3-4] */
export function lerModeloBase(texto: string, arquivo: string): ModeloBase {
  const { cab, corpo } = cabecalhoECorpo(texto, arquivo);
  const desconhecido = Object.keys(cab).find((k) => !CAMPOS_DO_MODELO.has(k));
  if (desconhecido !== undefined) throw new Error(`${arquivo}: campo desconhecido no cabeçalho: ${desconhecido}`);
  const versao = Number(cab.versao);
  if (!cab.chave || !cab.nome || !Number.isInteger(versao) || versao < 1) throw new Error(`${arquivo}: cabeçalho incompleto`);
  const aprovacao = aprovacaoDoTexto(cab, corpo, arquivo);
  const tipo = (cab.tipo ?? "CONTRACT") as TipoDeModelo;
  if (!TIPOS_DE_MODELO.includes(tipo)) throw new Error(`${arquivo}: tipo desconhecido`);
  if (tipo === "CONTRACT") return { chave: cab.chave, nome: cab.nome, versao, tipo, corpo, aprovacao, preambulo: null, secoes: null };
  const { preambulo, secoes } = dividirEmSecoes(corpo);
  if (secoes.length === 0) throw new Error(`${arquivo}: regimento sem seções`);
  return { chave: cab.chave, nome: cab.nome, versao, tipo, corpo, aprovacao, preambulo, secoes };
}

export function modelosBase(pasta = PASTA_DOS_MODELOS): ModeloBase[] {
  return fs
    .readdirSync(pasta)
    .filter((f) => f.endsWith(".md"))
    .sort()
    .map((f) => lerModeloBase(fs.readFileSync(path.join(pasta, f), "utf8"), f));
}

// ---------------------------------------------------------------- situação jurídica

export type SituacaoJuridica = "APPROVED" | "PENDING";
type ModeloComBase = { baseKey: string | null; baseVersion: number | null; body: string };

/**
 * A aprovação que vale para um modelo da empresa: a do texto-base da mesma
 * chave e versão, aprovado, com o corpo idêntico byte a byte. Sem
 * normalizar nada: qualquer edição volta o modelo a rascunho. É a única
 * regra; a coluna `legalReviewStatus` do modelo não é lida. [C2]
 */
export function aprovacaoDoModelo(m: ModeloComBase, bases: readonly ModeloBase[]): AprovacaoDaBase | null {
  if (m.baseKey === null || m.baseVersion === null) return null;
  const b = bases.find((x) => x.chave === m.baseKey);
  if (!b || b.versao !== m.baseVersion || b.aprovacao === null) return null;
  return m.body === b.corpo ? b.aprovacao : null;
}

export function situacaoJuridica(m: ModeloComBase, bases: readonly ModeloBase[]): SituacaoJuridica {
  return aprovacaoDoModelo(m, bases) ? "APPROVED" : "PENDING";
}

/** O texto-base atual do modelo, para a tela avisar de versão validada mais nova. null sem base. [C2] */
export function baseAtual(m: { baseKey: string | null }, bases: readonly ModeloBase[]): { versao: number; situacao: SituacaoJuridica } | null {
  if (m.baseKey === null) return null;
  const b = bases.find((x) => x.chave === m.baseKey);
  return b ? { versao: b.versao, situacao: b.aprovacao ? "APPROVED" : "PENDING" } : null;
}
