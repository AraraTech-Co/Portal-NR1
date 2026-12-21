import { zonedDate } from "./business-days";
import { temCaractereDeControle } from "./tabela-de-aliquotas";

/**
 * Checklist de desligamento (ferramentas de RH, fase 1B): validação do modelo
 * e das entradas, e o dia do desligamento. Nenhum prazo nem base legal no
 * código: o modelo inicial nasce sem prazo e sem fundamentação, marcado
 * A VALIDAR JURIDICAMENTE. [F1B]
 */
export const MAX_NOME_DO_MODELO = 120;
export const MAX_ITENS = 50;
export const MAX_TITULO = 200;
export const MAX_TEXTO = 2000;
export const MAX_DIAS = 365;
export const MAX_MOTIVO = 500;

export const NOME_DO_MODELO_INICIAL = "Modelo inicial — A VALIDAR JURIDICAMENTE";
/** Os itens de exemplo da spec. Viram linhas editáveis ao criar o modelo inicial. */
export const ITENS_DO_MODELO_INICIAL = [
  "Comunicação do aviso",
  "Exame demissional",
  "Devolução de equipamentos e crachá",
  "Baixa de acessos",
  "Cálculo e pagamento da rescisão",
  "Entrega de documentos",
  "Baixa em sistemas e eSocial",
  "Termo de quitação",
];

export type ItemDoModelo = {
  titulo: string;
  descricao: string | null;
  obrigatorio: boolean;
  prazoDias: number | null;
  fundamentacao: string | null;
};
export type Modelo = { nome: string; ativo: boolean; itens: ItemDoModelo[] };

export class Recusa extends Error {}

const objeto = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Texto longo (descrição, fundamentação, observação, motivo): aceita quebra de
 * linha e tabulação; recusa o resto dos caracteres de controle, inclusive o
 * NUL, que o Postgres não grava em texto. [D3]
 */
export function temControleEmTextoLongo(texto: string): boolean {
  // eslint-disable-next-line no-control-regex
  return /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/.test(texto);
}

/** Texto curto obrigatório: 1 a `max` caracteres, sem nenhum caractere de controle. */
export function textoCurto(raw: unknown, max: number, campo: string): string {
  if (typeof raw !== "string") throw new Recusa(`Informe ${campo}.`);
  const t = raw.trim();
  if (t.length < 1 || t.length > max) throw new Recusa(`Informe ${campo} (até ${max} caracteres).`);
  if (temCaractereDeControle(t)) throw new Recusa(`${campo[0].toUpperCase()}${campo.slice(1)} não pode ter caractere de controle.`);
  return t;
}

/** Texto longo opcional: ausente, null ou em branco vira null. */
export function textoLongo(raw: unknown, max: number, campo: string): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") throw new Recusa(`${campo} tem de ser texto.`);
  if (temControleEmTextoLongo(raw)) throw new Recusa(`${campo} não pode ter caractere de controle.`);
  const t = raw.trim();
  if (t.length > max) throw new Recusa(`${campo}: até ${max} caracteres.`);
  return t.length ? t : null;
}

function booleano(raw: unknown, campo: string): boolean {
  if (typeof raw !== "boolean") throw new Recusa(`${campo} tem de ser verdadeiro ou falso.`);
  return raw;
}

const CHAVES_DO_ITEM = ["titulo", "descricao", "obrigatorio", "prazo_dias", "fundamentacao"];

function item(raw: unknown, n: number): ItemDoModelo {
  const onde = `item ${n}`;
  if (!objeto(raw)) throw new Recusa(`O ${onde} é inválido.`);
  const estranha = Object.keys(raw).find((k) => !CHAVES_DO_ITEM.includes(k));
  if (estranha !== undefined) throw new Recusa(`Campo desconhecido no ${onde}: ${estranha}.`);
  const prazo = raw.prazo_dias;
  if (prazo !== undefined && prazo !== null && !(Number.isInteger(prazo) && (prazo as number) >= 0 && (prazo as number) <= MAX_DIAS)) {
    throw new Recusa(`Prazo do ${onde}: dias inteiros de 0 a ${MAX_DIAS}, ou vazio.`);
  }
  return {
    titulo: textoCurto(raw.titulo, MAX_TITULO, `o título do ${onde}`),
    descricao: textoLongo(raw.descricao, MAX_TEXTO, `A descrição do ${onde}`),
    obrigatorio: booleano(raw.obrigatorio, `Obrigatório no ${onde}`),
    prazoDias: (prazo ?? null) as number | null,
    fundamentacao: textoLongo(raw.fundamentacao, MAX_TEXTO, `A fundamentação do ${onde}`),
  };
}

function itens(raw: unknown): ItemDoModelo[] {
  if (!Array.isArray(raw)) throw new Recusa("Os itens têm de ser uma lista.");
  if (raw.length < 1 || raw.length > MAX_ITENS) throw new Recusa(`O modelo tem de 1 a ${MAX_ITENS} itens.`);
  return raw.map((x, i) => item(x, i + 1));
}

const CHAVES_DO_MODELO = ["nome", "ativo", "itens"];

/**
 * O corpo do modelo. Na criação, nome e itens são obrigatórios e `ativo` vale
 * true quando ausente; na edição, cada campo é opcional. Recusa sem gravar. [D6]
 */
export function validarModelo(
  raw: unknown,
  parcial: boolean,
): { ok: true; modelo: Partial<Modelo> } | { ok: false; message: string } {
  try {
    if (!objeto(raw)) throw new Recusa("Corpo inválido.");
    const estranha = Object.keys(raw).find((k) => !CHAVES_DO_MODELO.includes(k));
    if (estranha !== undefined) throw new Recusa(`Campo desconhecido: ${estranha}.`);
    const modelo: Partial<Modelo> = {};
    if (!parcial || raw.nome !== undefined) modelo.nome = textoCurto(raw.nome, MAX_NOME_DO_MODELO, "o nome do modelo");
    if (raw.ativo !== undefined) modelo.ativo = booleano(raw.ativo, "Ativo");
    else if (!parcial) modelo.ativo = true;
    if (!parcial || raw.itens !== undefined) modelo.itens = itens(raw.itens);
    return { ok: true, modelo };
  } catch (e) {
    if (e instanceof Recusa) return { ok: false, message: e.message };
    throw e;
  }
}

/**
 * O dia do desligamento, como a ficha mostra (`calendarDay` em
 * client/src/lib/labels.ts): meia-noite UTC exata é o dia UTC; qualquer outro
 * instante é o dia em São Paulo. Devolve o dia à meia-noite UTC. [D4]
 */
export function diaDoDesligamento(instante: Date): Date {
  const meiaNoiteUtc =
    instante.getUTCHours() === 0 &&
    instante.getUTCMinutes() === 0 &&
    instante.getUTCSeconds() === 0 &&
    instante.getUTCMilliseconds() === 0;
  if (meiaNoiteUtc) return instante;
  const { year, month, day } = zonedDate(instante);
  return new Date(Date.UTC(year, month - 1, day));
}

/** `dias` corridos depois de `dia` (meia-noite UTC). */
export function somarDias(dia: Date, dias: number): Date {
  return new Date(Date.UTC(dia.getUTCFullYear(), dia.getUTCMonth(), dia.getUTCDate() + dias));
}
