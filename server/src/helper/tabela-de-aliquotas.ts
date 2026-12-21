import { mesmoNome } from "./nome";

/**
 * As alíquotas da calculadora de custo (ferramentas de RH, fase 1A). Todo
 * número da conta vem daqui; o código não tem nenhum. A tabela nasce vazia
 * (campos nulos) e marcada A VALIDAR JURIDICAMENTE.
 *
 * Recusa sem cortar e sem gravar: versão 1 obrigatória, campo desconhecido em
 * qualquer nível, número fora da faixa, mais de 30 encargos, nome inválido ou
 * repetido, JSON acima de 8 KB. [F1A]
 */
export type Encargo = { nome: string; percentual: number | null };
export type Aliquotas = {
  versao: 1;
  encargos: Encargo[];
  fgtsPercentual: number | null;
  provisoes: {
    decimoTerceiroFracao: number | null;
    feriasFracao: number | null;
    tercoFeriasFracao: number | null;
    encargosSobreProvisoes: boolean;
  };
  valeTransporteDescontoPercentual: number | null;
};

export const MAX_ENCARGOS = 30;
export const MAX_NOME = 80;
export const MAX_BYTES = 8 * 1024;

export const TABELA_VAZIA: Aliquotas = {
  versao: 1,
  encargos: [],
  fgtsPercentual: null,
  provisoes: {
    decimoTerceiroFracao: null,
    feriasFracao: null,
    tercoFeriasFracao: null,
    encargosSobreProvisoes: false,
  },
  valeTransporteDescontoPercentual: null,
};

/** Caractere de controle (inclusive o NUL, que o Postgres recusa em texto). */
export function temCaractereDeControle(texto: string): boolean {
  // eslint-disable-next-line no-control-regex
  return /[\u0000-\u001f\u007f-\u009f]/.test(texto);
}

/** Recusa do validador: vira o 400, sem gravar nada. */
export class Recusa extends Error {}

export const objeto = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export function soEstasChaves(o: Record<string, unknown>, chaves: string[], onde: string) {
  const estranha = Object.keys(o).find((k) => !chaves.includes(k));
  if (estranha !== undefined) throw new Recusa(`Campo desconhecido em ${onde}: ${estranha}.`);
  const falta = chaves.find((k) => !(k in o));
  if (falta !== undefined) throw new Recusa(`Falta o campo ${falta} em ${onde}.`);
}

function numero(v: unknown, campo: string, max: number): number | null {
  if (v === null) return null;
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > max) {
    throw new Recusa(`${campo} precisa ser um número entre 0 e ${max}, ou vazio.`);
  }
  return v;
}

function nomeDoEncargo(v: unknown): string {
  if (typeof v !== "string") throw new Recusa("O nome de cada encargo é um texto.");
  const nome = v.trim();
  if (nome.length < 1 || nome.length > MAX_NOME) {
    throw new Recusa(`O nome de cada encargo tem de 1 a ${MAX_NOME} caracteres.`);
  }
  if (temCaractereDeControle(nome)) {
    throw new Recusa("O nome do encargo não pode ter caractere de controle.");
  }
  return nome;
}

/** As alíquotas validadas, ou a mensagem do 400. */
export function validarAliquotas(raw: unknown): { ok: true; aliquotas: Aliquotas } | { ok: false; message: string } {
  try {
    let bytes: number;
    try {
      bytes = Buffer.byteLength(JSON.stringify(raw) ?? "", "utf8");
    } catch {
      throw new Recusa("As alíquotas precisam ser um JSON.");
    }
    if (bytes > MAX_BYTES) throw new Recusa(`As alíquotas passam do limite de ${MAX_BYTES / 1024} KB.`);
    if (!objeto(raw)) throw new Recusa("As alíquotas precisam ser um objeto.");
    soEstasChaves(raw, ["versao", "encargos", "fgtsPercentual", "provisoes", "valeTransporteDescontoPercentual"], "alíquotas");
    if (raw.versao !== 1) throw new Recusa("Versão das alíquotas desconhecida: use versao 1.");

    if (!Array.isArray(raw.encargos)) throw new Recusa("encargos precisa ser uma lista.");
    if (raw.encargos.length > MAX_ENCARGOS) throw new Recusa(`No máximo ${MAX_ENCARGOS} encargos.`);
    const encargos: Encargo[] = raw.encargos.map((e, i) => {
      if (!objeto(e)) throw new Recusa(`O encargo ${i + 1} precisa ser um objeto.`);
      soEstasChaves(e, ["nome", "percentual"], `encargo ${i + 1}`);
      return { nome: nomeDoEncargo(e.nome), percentual: numero(e.percentual, `Percentual do encargo ${i + 1}`, 100) };
    });
    encargos.forEach((e, i) => {
      if (encargos.slice(0, i).some((o) => mesmoNome(o.nome, e.nome))) {
        throw new Recusa(`Encargo repetido: ${e.nome}.`);
      }
    });

    if (!objeto(raw.provisoes)) throw new Recusa("provisoes precisa ser um objeto.");
    const p = raw.provisoes;
    soEstasChaves(p, ["decimoTerceiroFracao", "feriasFracao", "tercoFeriasFracao", "encargosSobreProvisoes"], "provisões");
    if (typeof p.encargosSobreProvisoes !== "boolean") {
      throw new Recusa("encargosSobreProvisoes precisa ser verdadeiro ou falso.");
    }

    return {
      ok: true,
      aliquotas: {
        versao: 1,
        encargos,
        fgtsPercentual: numero(raw.fgtsPercentual, "FGTS", 100),
        provisoes: {
          decimoTerceiroFracao: numero(p.decimoTerceiroFracao, "Fração do 13º", 1),
          feriasFracao: numero(p.feriasFracao, "Fração de férias", 1),
          tercoFeriasFracao: numero(p.tercoFeriasFracao, "Fração do terço de férias", 1),
          encargosSobreProvisoes: p.encargosSobreProvisoes,
        },
        valeTransporteDescontoPercentual: numero(raw.valeTransporteDescontoPercentual, "Desconto do vale-transporte", 100),
      },
    };
  } catch (err) {
    if (err instanceof Recusa) return { ok: false, message: err.message };
    throw err;
  }
}
