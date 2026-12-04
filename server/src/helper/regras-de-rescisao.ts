import { mesmoNome } from "./nome";
import { MAX_BYTES, Recusa, objeto, soEstasChaves, temCaractereDeControle } from "./tabela-de-aliquotas";

/**
 * As regras da simulação de rescisão (ferramentas de RH, fase 1A-2). Todo
 * número da conta vem daqui ou da tabela de alíquotas; o código não tem
 * nenhum. As regras nascem vazias (números nulos, nenhum tipo) e marcadas
 * A VALIDAR JURIDICAMENTE.
 *
 * `null` é "não preenchido": a conta não roda com ele. 0 é "não paga". Os
 * booleanos não aceitam `null`. Recusa sem cortar e sem gravar, como a
 * tabela de alíquotas. [F1A-2]
 */
export type TipoDeDesligamento = {
  chave: string;
  nome: string;
  avisoIndenizadoFracao: number | null;
  avisoProjetaTempo: boolean;
  decimoTerceiroProporcional: boolean;
  feriasProporcionais: boolean;
  feriasVencidas: boolean;
  multaFgtsPercentual: number | null;
};
export type RegrasDeRescisao = {
  versao: 1;
  diasDoMes: number | null;
  diasMinimosParaAvo: number | null;
  avisoPrevio: { diasBase: number | null; diasPorAnoCompleto: number | null; diasMaximo: number | null };
  tipos: TipoDeDesligamento[];
};

export const MAX_TIPOS = 20;
export const MAX_NOME_DO_TIPO = 80;
export const MAX_DIAS_DO_AVISO = 365;

export const REGRAS_VAZIAS: RegrasDeRescisao = {
  versao: 1,
  diasDoMes: null,
  diasMinimosParaAvo: null,
  avisoPrevio: { diasBase: null, diasPorAnoCompleto: null, diasMaximo: null },
  tipos: [],
};

function inteiro(v: unknown, campo: string, min: number, max: number): number | null {
  if (v === null) return null;
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) {
    throw new Recusa(`${campo} precisa ser um número inteiro entre ${min} e ${max}, ou vazio.`);
  }
  return v;
}

function numero(v: unknown, campo: string, max: number): number | null {
  if (v === null) return null;
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > max) {
    throw new Recusa(`${campo} precisa ser um número entre 0 e ${max}, ou vazio.`);
  }
  return v;
}

function booleano(v: unknown, campo: string): boolean {
  if (typeof v !== "boolean") throw new Recusa(`${campo} precisa ser verdadeiro ou falso.`);
  return v;
}

function nomeDoTipo(v: unknown): string {
  if (typeof v !== "string") throw new Recusa("O nome de cada tipo é um texto.");
  const nome = v.trim();
  if (nome.length < 1 || nome.length > MAX_NOME_DO_TIPO) {
    throw new Recusa(`O nome de cada tipo tem de 1 a ${MAX_NOME_DO_TIPO} caracteres.`);
  }
  if (temCaractereDeControle(nome)) throw new Recusa("O nome do tipo não pode ter caractere de controle.");
  return nome;
}

function chaveDoTipo(v: unknown): string {
  if (typeof v !== "string" || !/^[a-z0-9_]{1,40}$/.test(v)) {
    throw new Recusa("A chave de cada tipo tem de 1 a 40 caracteres: letras minúsculas sem acento, números e _.");
  }
  return v;
}

const CHAVES_DO_TIPO = [
  "chave",
  "nome",
  "avisoIndenizadoFracao",
  "avisoProjetaTempo",
  "decimoTerceiroProporcional",
  "feriasProporcionais",
  "feriasVencidas",
  "multaFgtsPercentual",
];

/** As regras validadas, ou a mensagem do 400. */
export function validarRegrasDeRescisao(
  raw: unknown,
): { ok: true; regras: RegrasDeRescisao } | { ok: false; message: string } {
  try {
    let bytes: number;
    try {
      bytes = Buffer.byteLength(JSON.stringify(raw) ?? "", "utf8");
    } catch {
      throw new Recusa("As regras precisam ser um JSON.");
    }
    if (bytes > MAX_BYTES) throw new Recusa(`As regras passam do limite de ${MAX_BYTES / 1024} KB.`);
    if (!objeto(raw)) throw new Recusa("As regras precisam ser um objeto.");
    soEstasChaves(raw, ["versao", "diasDoMes", "diasMinimosParaAvo", "avisoPrevio", "tipos"], "regras");
    if (raw.versao !== 1) throw new Recusa("Versão das regras desconhecida: use versao 1.");

    if (!objeto(raw.avisoPrevio)) throw new Recusa("avisoPrevio precisa ser um objeto.");
    const aviso = raw.avisoPrevio;
    soEstasChaves(aviso, ["diasBase", "diasPorAnoCompleto", "diasMaximo"], "aviso prévio");

    if (!Array.isArray(raw.tipos)) throw new Recusa("tipos precisa ser uma lista.");
    if (raw.tipos.length > MAX_TIPOS) throw new Recusa(`No máximo ${MAX_TIPOS} tipos de desligamento.`);
    const tipos: TipoDeDesligamento[] = raw.tipos.map((t, i) => {
      const onde = `tipo ${i + 1}`;
      if (!objeto(t)) throw new Recusa(`O ${onde} precisa ser um objeto.`);
      soEstasChaves(t, CHAVES_DO_TIPO, onde);
      return {
        chave: chaveDoTipo(t.chave),
        nome: nomeDoTipo(t.nome),
        avisoIndenizadoFracao: numero(t.avisoIndenizadoFracao, `Fração do aviso indenizado do ${onde}`, 1),
        avisoProjetaTempo: booleano(t.avisoProjetaTempo, `avisoProjetaTempo do ${onde}`),
        decimoTerceiroProporcional: booleano(t.decimoTerceiroProporcional, `decimoTerceiroProporcional do ${onde}`),
        feriasProporcionais: booleano(t.feriasProporcionais, `feriasProporcionais do ${onde}`),
        feriasVencidas: booleano(t.feriasVencidas, `feriasVencidas do ${onde}`),
        multaFgtsPercentual: numero(t.multaFgtsPercentual, `Multa do FGTS do ${onde}`, 100),
      };
    });
    tipos.forEach((t, i) => {
      const antes = tipos.slice(0, i);
      if (antes.some((o) => o.chave === t.chave)) throw new Recusa(`Chave de tipo repetida: ${t.chave}.`);
      if (antes.some((o) => mesmoNome(o.nome, t.nome))) throw new Recusa(`Tipo repetido: ${t.nome}.`);
    });

    return {
      ok: true,
      regras: {
        versao: 1,
        diasDoMes: inteiro(raw.diasDoMes, "Dias do mês", 1, 31),
        diasMinimosParaAvo: inteiro(raw.diasMinimosParaAvo, "Dias mínimos para o avo", 1, 31),
        avisoPrevio: {
          diasBase: inteiro(aviso.diasBase, "Dias base do aviso", 0, MAX_DIAS_DO_AVISO),
          diasPorAnoCompleto: inteiro(aviso.diasPorAnoCompleto, "Dias por ano completo", 0, MAX_DIAS_DO_AVISO),
          diasMaximo: inteiro(aviso.diasMaximo, "Máximo de dias do aviso", 0, MAX_DIAS_DO_AVISO),
        },
        tipos,
      },
    };
  } catch (err) {
    if (err instanceof Recusa) return { ok: false, message: err.message };
    throw err;
  }
}
