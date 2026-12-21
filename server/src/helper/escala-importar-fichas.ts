import { canonicalRegistration } from "./auth-attempts";
import { Recusa, temControleEmTextoLongo } from "./checklist-de-desligamento";
import { GRUPOS_DE_DOMINGO, MAX_MINUTOS, MAX_RESTRICOES, validarFicha, type GrupoDeDomingo } from "./escala-5x2";

/**
 * Escala 5x2-6: importar a ficha de escala por planilha. O Portal é o
 * cadastro oficial: a planilha só preenche o campo que está vazio na ficha.
 * Divergência aparece e nunca é gravada; ninguém é casado pelo nome, e a
 * matrícula que não casa, que repete ou que é de outra filial vai para
 * revisão. Funções puras: quem chama lê o banco e passa o que achou. [5x2-6]
 */

export const MAX_LINHAS_DA_IMPORTACAO = 1000;
export const MAX_CELULA = 500;
const MAX_NUMERO_DA_LINHA = 1_000_000;

export const COLUNAS_DA_LINHA = ["linha", "matricula", "nome", "codigo_empresa", "carga", "turno", "folga", "grupo", "restricoes"] as const;
type Coluna = Exclude<(typeof COLUNAS_DA_LINHA)[number], "linha">;

export type LinhaDaImportacao = { linha: number } & Record<Coluna, string>;

const objeto = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** As linhas como a tela mandou: texto de cada célula, vazio quando não veio. */
export function lerLinhas(raw: unknown): LinhaDaImportacao[] {
  if (!Array.isArray(raw)) throw new Recusa("Envie as linhas da planilha.");
  if (raw.length === 0) throw new Recusa("A planilha não tem linhas.");
  if (raw.length > MAX_LINHAS_DA_IMPORTACAO) throw new Recusa(`Até ${MAX_LINHAS_DA_IMPORTACAO} linhas por vez. Divida a planilha.`);
  const vistas = new Set<number>();
  return raw.map((r) => {
    if (!objeto(r)) throw new Recusa("Linha inválida.");
    const estranha = Object.keys(r).find((k) => !(COLUNAS_DA_LINHA as readonly string[]).includes(k));
    if (estranha !== undefined) throw new Recusa(`Campo desconhecido: ${estranha}.`);
    const n = r.linha;
    if (!Number.isInteger(n) || (n as number) < 1 || (n as number) > MAX_NUMERO_DA_LINHA) throw new Recusa("Número de linha inválido.");
    if (vistas.has(n as number)) throw new Recusa(`A linha ${n} veio duas vezes.`);
    vistas.add(n as number);
    const linha = { linha: n as number } as LinhaDaImportacao;
    for (const c of COLUNAS_DA_LINHA) {
      if (c === "linha") continue;
      const v = r[c];
      if (v === undefined || v === null) {
        linha[c] = "";
        continue;
      }
      if (typeof v !== "string") throw new Recusa(`Linha ${n}: ${c} tem de ser texto.`);
      if (v.length > MAX_CELULA) throw new Recusa(`Linha ${n}: ${c} passa de ${MAX_CELULA} caracteres.`);
      linha[c] = v.trim();
    }
    return linha;
  });
}

/** Sem acento, sem caixa e com um espaço só: para comparar nome e turno. */
export function textoComparavel(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/\s+/g, " ").trim();
}

/** "42" ou "42:00" (e "8:24"), em minutos. Número quebrado é recusado: no Excel ele costuma ser hora salva como fração do dia. */
export function cargaDoTexto(s: string): number | null {
  const t = s.trim().toLowerCase().replace(/\s+/g, "").replace(/h$/, "");
  const so = /^(\d{1,3})$/.exec(t);
  const hm = /^(\d{1,3})[:h]([0-5]\d)$/.exec(t);
  const minutos = so ? Number(so[1]) * 60 : hm ? Number(hm[1]) * 60 + Number(hm[2]) : null;
  if (minutos === null || minutos < 1 || minutos > MAX_MINUTOS) return null;
  return minutos;
}

const DIAS: Record<string, number> = {
  SEGUNDA: 1, SEG: 1,
  TERCA: 2, TER: 2,
  QUARTA: 3, QUA: 3,
  QUINTA: 4, QUI: 4,
  SEXTA: 5, SEX: 5,
  SABADO: 6, SAB: 6,
};

/** Segunda (1) a sábado (6), pelo nome ("Terça", "terça-feira", "Ter"). Número não: no Excel, 1 é domingo. */
export function diaDoTexto(s: string): number | "domingo" | null {
  const t = textoComparavel(s).replace(/-?\s*FEIRA$/, "").replace(/\.$/, "");
  if (t === "DOMINGO" || t === "DOM") return "domingo";
  return DIAS[t] ?? null;
}

export function grupoDoTexto(s: string): GrupoDeDomingo | null {
  const t = textoComparavel(s).replace(/^GRUPO\s*/, "");
  return (GRUPOS_DE_DOMINGO as readonly string[]).includes(t) ? (t as GrupoDeDomingo) : null;
}

// ------------------------------------------------------------- conferência

export type TurnoDaLoja = { id: string; nome: string; ativo: boolean };

export type FichaAtual = {
  id: string;
  weeklyMinutes: number | null;
  shiftId: string | null;
  fixedDayOff: number | null;
  sundayGroup: GrupoDeDomingo | null;
  restrictions: string | null;
  breakStart: string | null;
  leadsStoreId: string | null;
};

export type PessoaDaFilial = { id: string; nome: string; desligada: boolean; ficha: FichaAtual | null };
export type PessoaDeOutraFilial = { nome: string; filial: string };

export type Campo = "carga" | "turno" | "folga" | "grupo" | "restricoes";
export const CAMPOS: readonly Campo[] = ["carga", "turno", "folga", "grupo", "restricoes"];
const COLUNA_DO_BANCO = {
  carga: "weeklyMinutes",
  turno: "shiftId",
  folga: "fixedDayOff",
  grupo: "sundayGroup",
  restricoes: "restrictions",
} as const satisfies Record<Campo, keyof FichaAtual>;

export type EstadoDoCampo = "falta" | "igual" | "diverge" | "invalido";
export type ValorDoCampo = number | string | null;
export type CampoConferido = { campo: Campo; estado: EstadoDoCampo; portal: ValorDoCampo; planilha: ValorDoCampo; motivo?: string };

export type Situacao = "revisao" | "erro" | "nova" | "completa" | "diverge" | "igual" | "sem_dado";

export type LinhaConferida = {
  linha: number;
  matricula: string;
  nome: string;
  situacao: Situacao;
  motivos: string[];
  pessoa: { id: string; nome: string } | null;
  campos: CampoConferido[];
  /** O que seria gravado: só os campos vazios no Portal, com o valor já do banco. */
  gravar: Partial<Pick<FichaAtual, (typeof COLUNA_DO_BANCO)[Campo]>>;
};

export type Contexto = {
  /** Código da folha da filial ("0683"), ou null quando a filial não tem. */
  codigoDaFilial: string | null;
  /** Pela matrícula canônica. */
  pessoasDaFilial: Map<string, PessoaDaFilial>;
  /** A mesma matrícula em outra filial da empresa, pela matrícula canônica. */
  outrasFiliais: Map<string, PessoaDeOutraFilial[]>;
  turnos: TurnoDaLoja[];
};

const nomeDoTurno = (turnos: TurnoDaLoja[], id: string | null) => (id ? turnos.find((t) => t.id === id)?.nome ?? null : null);

/** O turno pelo nome. Ativo primeiro; desativado só se já é o da ficha. */
function turnoDoTexto(texto: string, turnos: TurnoDaLoja[], atual: string | null): { id: string } | { motivo: string } {
  const alvo = textoComparavel(texto);
  const iguais = turnos.filter((t) => textoComparavel(t.nome) === alvo);
  const ativo = iguais.find((t) => t.ativo);
  if (ativo) return { id: ativo.id };
  const oDaFicha = iguais.find((t) => t.id === atual);
  if (oDaFicha) return { id: oDaFicha.id };
  if (iguais.length > 0) return { motivo: `o turno "${texto}" está desativado nesta loja` };
  return { motivo: `não há turno "${texto}" nesta loja` };
}

/** O valor da planilha já no formato do banco, ou o motivo de não servir. */
function valorDaPlanilha(campo: Campo, texto: string, ctx: Contexto, ficha: FichaAtual | null): { valor: ValorDoCampo } | { motivo: string } {
  switch (campo) {
    case "carga": {
      const m = cargaDoTexto(texto);
      return m === null ? { motivo: `carga "${texto}": escreva em horas, como 42 ou 42:00` } : { valor: m };
    }
    case "turno": {
      const t = turnoDoTexto(texto, ctx.turnos, ficha?.shiftId ?? null);
      return "id" in t ? { valor: t.id } : t;
    }
    case "folga": {
      const d = diaDoTexto(texto);
      if (d === "domingo") return { motivo: "a folga fixa é de segunda a sábado; o domingo segue a regra da função" };
      return d === null ? { motivo: `folga fixa "${texto}": escreva o dia, de segunda a sábado` } : { valor: d };
    }
    case "grupo": {
      const g = grupoDoTexto(texto);
      return g === null ? { motivo: `grupo de domingo "${texto}": A ou B` } : { valor: g };
    }
    case "restricoes": {
      if (temControleEmTextoLongo(texto)) return { motivo: "restrições com caractere de controle" };
      if (texto.length > MAX_RESTRICOES) return { motivo: `restrições: até ${MAX_RESTRICOES} caracteres` };
      return { valor: texto };
    }
  }
}

/** Para a tela: o turno pelo nome, o resto como está. */
function paraMostrar(campo: Campo, v: ValorDoCampo, ctx: Contexto): ValorDoCampo {
  return campo === "turno" && typeof v === "string" ? nomeDoTurno(ctx.turnos, v) : v;
}

function revisao(l: LinhaDaImportacao, motivos: string[], pessoa: PessoaDaFilial | null = null): LinhaConferida {
  return {
    linha: l.linha,
    matricula: l.matricula,
    nome: l.nome,
    situacao: "revisao",
    motivos,
    pessoa: pessoa ? { id: pessoa.id, nome: pessoa.nome } : null,
    campos: [],
    gravar: {},
  };
}

/** Cada linha com a situação e o que seria gravado. Não grava nada. */
export function conferirLinhas(linhas: LinhaDaImportacao[], ctx: Contexto): LinhaConferida[] {
  const porMatricula = new Map<string, number[]>();
  for (const l of linhas) {
    if (!l.matricula) continue;
    const k = canonicalRegistration(l.matricula);
    porMatricula.set(k, [...(porMatricula.get(k) ?? []), l.linha]);
  }
  const codigoDaFilial = ctx.codigoDaFilial ? canonicalRegistration(ctx.codigoDaFilial) : null;

  return linhas.map((l) => {
    if (!l.matricula) return revisao(l, ["sem matrícula: a planilha não casa pessoa pelo nome"]);
    const chave = canonicalRegistration(l.matricula);
    const repetidas = porMatricula.get(chave)!;
    if (repetidas.length > 1) return revisao(l, [`matrícula repetida na planilha (linhas ${repetidas.join(", ")})`]);
    if (l.codigo_empresa && codigoDaFilial && canonicalRegistration(l.codigo_empresa) !== codigoDaFilial) {
      return revisao(l, [`Cód. Empresa ${l.codigo_empresa} é de outra filial: importe na filial dele`]);
    }

    const pessoa = ctx.pessoasDaFilial.get(chave);
    if (!pessoa) {
      const fora = ctx.outrasFiliais.get(chave) ?? [];
      const mesmoNome = l.nome ? fora.find((p) => textoComparavel(p.nome) === textoComparavel(l.nome)) : undefined;
      if (mesmoNome) return revisao(l, [`possível transferência: a matrícula está em ${mesmoNome.filial}`]);
      return revisao(l, ["não está nesta filial do Portal: cadastre em Pessoas → Importar"]);
    }
    if (pessoa.desligada) return revisao(l, ["a pessoa está desligada no Portal"], pessoa);
    if (l.nome && textoComparavel(l.nome) !== textoComparavel(pessoa.nome)) {
      return revisao(l, [`o nome não confere: no Portal a matrícula é de ${pessoa.nome}`], pessoa);
    }

    const ficha = pessoa.ficha;
    const campos: CampoConferido[] = [];
    const gravar: LinhaConferida["gravar"] = {};
    const motivos: string[] = [];
    for (const campo of CAMPOS) {
      const texto = l[campo];
      if (!texto) continue;
      const coluna = COLUNA_DO_BANCO[campo];
      const noPortal = (ficha?.[coluna] ?? null) as ValorDoCampo;
      const lido = valorDaPlanilha(campo, texto, ctx, ficha);
      if ("motivo" in lido) {
        motivos.push(lido.motivo);
        campos.push({ campo, estado: "invalido", portal: paraMostrar(campo, noPortal, ctx), planilha: texto, motivo: lido.motivo });
        continue;
      }
      const estado: EstadoDoCampo = noPortal === null ? "falta" : noPortal === lido.valor ? "igual" : "diverge";
      if (estado === "falta") (gravar as Record<string, ValorDoCampo>)[coluna] = lido.valor;
      campos.push({ campo, estado, portal: paraMostrar(campo, noPortal, ctx), planilha: paraMostrar(campo, lido.valor, ctx) });
    }

    const base = { linha: l.linha, matricula: l.matricula, nome: l.nome, pessoa: { id: pessoa.id, nome: pessoa.nome }, campos };
    if (motivos.length > 0) return { ...base, situacao: "erro", motivos, gravar: {} };

    /* A ficha que ficaria passa pela mesma regra da tela. */
    if (Object.keys(gravar).length > 0) {
      const junto = { ...(ficha ?? {}), ...gravar } as Partial<FichaAtual>;
      try {
        validarFicha({
          carga_semanal_minutos: junto.weeklyMinutes ?? null,
          turno: junto.shiftId ?? null,
          folga_fixa: junto.fixedDayOff ?? null,
          grupo_domingo: junto.sundayGroup ?? null,
          restricoes: junto.restrictions ?? null,
          turma_almoco: junto.breakStart ?? null,
          pode_responder: (junto.leadsStoreId ?? null) !== null,
        });
      } catch (e) {
        if (!(e instanceof Recusa)) throw e;
        return { ...base, situacao: "erro", motivos: [e.message], gravar: {} };
      }
    }

    const diverge = campos.some((c) => c.estado === "diverge");
    const situacao: Situacao =
      Object.keys(gravar).length > 0 ? (ficha ? "completa" : "nova") : diverge ? "diverge" : campos.length > 0 ? "igual" : "sem_dado";
    return { ...base, situacao, motivos: [], gravar };
  });
}
