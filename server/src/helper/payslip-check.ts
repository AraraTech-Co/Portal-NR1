/**
 * Confere se o holerite é MESMO da pessoa a quem o RH atribuiu o arquivo.
 *
 * O nome do arquivo não é prova de nada — quem manda o lote é o escritório de
 * contabilidade, e um arquivo trocado significa salário de um aparecendo para
 * outro. Então o que vale é o que está IMPRESSO no documento.
 *
 * Três travas (qualquer uma falhando, aquele holerite não é publicado):
 *   1. matrícula   2. nome   3. competência
 *
 * E uma confirmação, que avisa mas não trava: a data de admissão.
 *
 * Tudo aqui é função pura sobre o texto extraído do PDF — dá para testar sem
 * PDF, sem banco e sem rede.
 */

export type PayslipExpectation = {
  registration: string;
  name: string;
  /** Competência escolhida pelo RH no envio. */
  referenceMonth: number;
  referenceYear: number;
  admittedAt: Date | null;
  /**
   * O código da folha da filial da pessoa (0682, 0683). A mesma matrícula
   * existe em empresas diferentes do grupo para pessoas diferentes: o que
   * desempata é a empresa que paga, impressa antes da razão social. Sem
   * código no cadastro, ou sem o código legível no documento, não se confere.
   */
  payrollCode?: string | null;
  /**
   * O tipo que o RH escolheu. Só o 13º muda a leitura: a folha imprime a
   * competência dele como "13/2026", sem mês.
   */
  kind?: string;
};

export type PayslipCheck = {
  ok: boolean;
  /** Motivos de recusa, em português, prontos para a tela. */
  blockers: string[];
  /**
   * As recusas que nenhuma justificativa cobre.
   *
   * A exceção com justificativa nasceu para holerite CERTO em layout que o
   * portal não lê (outra contabilidade, PDF digitalizado) [CB-28]. Ela passou
   * a valer para qualquer recusa, inclusive documento com a matrícula e o
   * nome de OUTRA pessoa — e uma frase qualquer entregava o holerite de um
   * trabalhador a outro. [B3-3-A] [S5-G]
   *
   * A linha é esta: a justificativa cobre o que não se conseguiu ler; nunca o
   * que o documento afirma e contradiz a escolha do RH.
   */
  fatalBlockers: string[];
  /** Divergências que não impedem a publicação. */
  warnings: string[];
};

/** Há recusa, e ela é só de leitura: dá para publicar com justificativa. */
export function podeJustificar(check: PayslipCheck): boolean {
  return !check.ok && check.fatalBlockers.length === 0;
}

const MONTHS = [
  "janeiro", "fevereiro", "março", "abril", "maio", "junho",
  "julho", "agosto", "setembro", "outubro", "novembro", "dezembro",
];

const NAME_NOISE = new Set(["de", "da", "do", "das", "dos", "e"]);

function fold(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

function nameTokens(value: string): string[] {
  return fold(value)
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 2 && !NAME_NOISE.has(token) && !/^\d+$/.test(token));
}

/** O nome só com letras e números, separados por um espaço. */
function nomeCorrido(value: string): string {
  return fold(value).replace(/[^a-z0-9]+/g, " ").trim();
}

/**
 * A planilha da folha corta nome comprido no fim ("... DE OLIVEI"), e o
 * cadastro fica assim. Passa só quando falta uma palavra e o cadastro inteiro
 * é o começo do nome do documento: o mesmo nome, cortado. Ser o começo já
 * garante que a palavra que falta é a última, a cortada. Qualquer outra
 * diferença continua travando.
 */
function nomeCortadoNoFim(cadastro: string, documento: string, faltam: string[]): boolean {
  return faltam.length === 1 && nomeCorrido(documento).startsWith(nomeCorrido(cadastro));
}

/**
 * "000074" e "74" são a mesma matrícula: zero à esquerda é enfeite da folha.
 * Matrícula alfanumérica ("COL-001") é comparada como texto, sem diferenciar
 * maiúsculas — folha e cadastro divergem nisso com frequência.
 */
export function sameRegistration(a: string, b: string): boolean {
  const x = a.trim();
  const y = b.trim();
  if (x.toUpperCase() === y.toUpperCase()) return true;
  if (!/^\d+$/.test(x) || !/^\d+$/.test(y)) return false;
  return x.replace(/^0+/, "") === y.replace(/^0+/, "");
}

/**
 * "0682" e "682" são o mesmo código da folha, como na matrícula; código com
 * letra compara como texto, sem diferenciar maiúsculas.
 */
export function samePayrollCode(a: string, b: string): boolean {
  const canonico = (c: string) => {
    const u = c.trim().toUpperCase();
    return /^\d+$/.test(u) ? u.replace(/^0+(?=\d)/, "") : u;
  };
  return canonico(a) === canonico(b);
}

const CNPJ = /\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/;
/** Até onde, antes do CNPJ, ainda é o cabeçalho da empresa. */
const JANELA_DA_EMPRESA = 200;

/**
 * A empresa que paga, como a folha imprime no cabeçalho:
 * "1238 - RAZÃO SOCIAL LTDA  R ENDEREÇO, 260 - CIDADE 08.974.027/0001-97".
 *
 * O primeiro CNPJ do documento é o da empresa; o código é o PRIMEIRO
 * "número - nome" logo antes dele. O endereço também tem esse formato
 * ("260 - AMERICANA"), por isso vale o primeiro, não o mais perto do CNPJ.
 * Sem CNPJ não há cabeçalho de empresa para ler, e a resposta é `null`:
 * a conferência pela empresa fica de fora, como num layout que não se lê.
 *
 * O holerite ainda não traz o CPF da pessoa; quando trouxer, ele entra aqui
 * como a conferência mais forte.
 */
export function extractEmployer(text: string): { code: string; cnpj: string } | null {
  const cnpj = CNPJ.exec(text);
  if (!cnpj) return null;
  const inicio = Math.max(0, cnpj.index - JANELA_DA_EMPRESA);
  for (const match of text.matchAll(/(?<![\d.\/-])(\d{1,6})\s+-\s+[A-Za-zÀ-ÿ]/g)) {
    if (match.index >= cnpj.index) break;
    if (match.index >= inicio) return { code: match[1], cnpj: cnpj[0] };
  }
  return null;
}

/** Terminação de razão social: o cabeçalho da empresa tem o MESMO formato. */
const COMPANY_SUFFIX = /\b(ltda?|lt|s\/?a|sa|me|mei|eireli|epp|cia|companhia)\.?$/;

/**
 * Pares "matrícula - nome" do documento.
 *
 * O layout imprime "000074 - DANIEL MIRAGE POSELLA   25/04/2019" para a pessoa
 * — e "0683 - AG AMERICANA SERVIÇOS LT" para a EMPRESA, no mesmo formato. O que
 * separa os dois é a data de admissão logo depois do nome da pessoa; quando o
 * layout não a imprime, cai na segunda regra: razão social termina em LTDA, ME,
 * S/A e companhia. A segunda via repete o mesmo par, então deduplicamos.
 */
export function extractEmployeeEntries(text: string): { registration: string; name: string }[] {
  // A matrícula vem como dígitos ("000074") ou como código ("COL-001"); o que
  // identifica a linha da pessoa é o " - " seguido de um nome de gente.
  const pattern =
    /([A-Za-z0-9][A-Za-z0-9.\-\/]{1,19})\s+-\s+([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ'.\s]{4,60}?)(?=\s{2,}|\s*\d{2}\/\d{2}\/\d{4}|\n|$)/g;

  const withDate = new Map<string, string>();
  const withoutDate = new Map<string, string>();

  for (const match of text.matchAll(pattern)) {
    const registration = match[1];
    const name = match[2].replace(/\s+/g, " ").trim();
    // Linha de verba ("1520 ADIANTAMENTO DE SALÁRIO") também casa o formato;
    // o que separa é o nome ter ao menos duas palavras de gente.
    if (nameTokens(name).length < 2) continue;

    const after = text.slice(match.index + match[0].length, match.index + match[0].length + 24);
    const target = /\d{2}\/\d{2}\/\d{4}/.test(after) ? withDate : withoutDate;
    if (!target.has(registration)) target.set(registration, name);
  }

  const chosen =
    withDate.size > 0
      ? withDate
      : new Map([...withoutDate].filter(([, name]) => !COMPANY_SUFFIX.test(fold(name))));

  return [...chosen].map(([registration, name]) => ({ registration, name }));
}

/**
 * Competências do documento: "SETEMBRO/2026" ou "09/2026".
 *
 * Antes de procurar a forma numérica, as datas completas saem do texto: em
 * "Data do Crédito: 18/09/2026" o "09/2026" NÃO é competência, e ler assim
 * fazia o holerite de agosto passar por setembro (pego pelo teste de
 * integração em 18/09/2026).
 */
export function extractCompetences(text: string): { month: number; year: number }[] {
  const out: { month: number; year: number }[] = [];
  const seen = new Set<string>();
  const push = (month: number, year: number) => {
    const key = `${month}/${year}`;
    if (month >= 1 && month <= 12 && year >= 2000 && year <= 2100 && !seen.has(key)) {
      seen.add(key);
      out.push({ month, year });
    }
  };

  const folded = fold(text);
  for (const match of folded.matchAll(/([a-z]{4,9})\s*\/\s*(\d{4})/g)) {
    const month = MONTHS.findIndex((name) => fold(name) === match[1]);
    if (month >= 0) push(month + 1, Number(match[2]));
  }
  const semDatas = text.replace(/\d{1,2}\/\d{1,2}\/\d{2,4}/g, " ");
  for (const match of semDatas.matchAll(/(?<!\d)(0[1-9]|1[0-2])\s*\/\s*(\d{4})(?!\d)/g)) {
    push(Number(match[1]), Number(match[2]));
  }
  return out;
}

/**
 * Anos do 13º salário impressos como competência: a folha (IOB) escreve
 * "13/2026" no lugar do mês. Data dd/mm/aaaa nunca casa: "13/12/2026" tem o
 * mês depois do 13, e nenhum mês é 13.
 */
export function extractThirteenthYears(text: string): number[] {
  const anos = new Set<number>();
  for (const match of text.matchAll(/(?<!\d)13\s*\/\s*(\d{4})(?!\d)/g)) {
    const ano = Number(match[1]);
    if (ano >= 2000 && ano <= 2100) anos.add(ano);
  }
  return [...anos];
}

/** Datas dd/mm/aaaa do documento, para conferir a admissão. */
export function extractDates(text: string): string[] {
  return [...text.matchAll(/(\d{2})\/(\d{2})\/(\d{4})/g)].map(
    (m) => `${m[3]}-${m[2]}-${m[1]}`,
  );
}

function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

const MONTH_LABEL = (month: number, year: number) => `${MONTHS[month - 1]}/${year}`;

/**
 * A conferência em si. `text` é o texto extraído do PDF; vazio significa
 * documento sem camada de texto (digitalizado), e aí não há o que conferir.
 */
export function checkPayslip(text: string, expected: PayslipExpectation): PayslipCheck {
  const blockers: string[] = [];
  /*
    Recusa que o documento AFIRMA: outra pessoa, outra competência, mais de uma
    pessoa no arquivo. Justificativa nenhuma cobre isso. [B3-3-A]
  */
  const fatalBlockers: string[] = [];
  const warnings: string[] = [];
  const recusa = (message: string) => blockers.push(message);
  const recusaSemExcecao = (message: string) => {
    blockers.push(message);
    fatalBlockers.push(message);
  };

  if (text.trim().length < 40) {
    // Nada para ler: é o caso da exceção com justificativa. [CB-28]
    return {
      ok: false,
      blockers: [
        "Não foi possível ler o texto deste PDF — provavelmente é digitalizado. Peça ao escritório o arquivo gerado pela folha.",
      ],
      fatalBlockers: [],
      warnings,
    };
  }

  const entries = extractEmployeeEntries(text);
  if (entries.length === 0) {
    // Layout que o portal não lê: é o caso da exceção. [CB-28]
    recusa("Não encontrei matrícula e nome no documento.");
  } else if (entries.length > 1) {
    /*
      Publicar um arquivo com várias pessoas entrega a folha das outras a quem
      recebe. Não é layout: é documento errado.
    */
    recusaSemExcecao(
      `Este arquivo tem mais de uma pessoa (matrículas ${entries
        .map((entry) => entry.registration)
        .join(", ")}). Envie um PDF por colaborador.`,
    );
  } else {
    const [entry] = entries;

    if (!sameRegistration(entry.registration, expected.registration)) {
      recusaSemExcecao(
        `A matrícula do documento é ${entry.registration} e a da pessoa escolhida é ${expected.registration}.`,
      );
    }

    const expectedTokens = nameTokens(expected.name);
    const documentTokens = new Set(nameTokens(entry.name));
    const missing = expectedTokens.filter((token) => !documentTokens.has(token));
    if (nomeCortadoNoFim(expected.name, entry.name, missing)) {
      warnings.push(
        `O nome do cadastro está cortado no fim (${expected.name}); o documento traz ${entry.name}.`,
      );
    } else if (expectedTokens.length === 0 || missing.length > 0) {
      recusaSemExcecao(
        `O nome do documento é ${entry.name} e o do cadastro é ${expected.name}.`,
      );
    }
  }

  /*
    A empresa que paga. A matrícula 153 da loja e a 153 da AG são pessoas
    diferentes: o documento de uma empresa não vai para a ficha da outra, e
    justificativa nenhuma cobre isso — o documento afirma de quem é.
  */
  const employer = extractEmployer(text);
  if (employer && expected.payrollCode && !samePayrollCode(employer.code, expected.payrollCode)) {
    recusaSemExcecao(
      `O documento é da empresa código ${employer.code}, e a filial da pessoa tem o código ${expected.payrollCode}.`,
    );
  }

  const competences = extractCompetences(text);
  const matchesCompetence = competences.some(
    (competence) =>
      competence.month === expected.referenceMonth && competence.year === expected.referenceYear,
  );
  /*
    No 13º a folha imprime "13/2026": o documento diz o ano, e o mês é o que o
    RH escolheu. Só vale com o tipo 13º; nos outros tipos segue a regra de
    sempre.
  */
  const anosDo13 =
    expected.kind === "THIRTEENTH" && competences.length === 0 ? extractThirteenthYears(text) : [];
  if (anosDo13.length > 0) {
    if (!anosDo13.includes(expected.referenceYear)) {
      recusaSemExcecao(
        `O documento é do 13º salário de ${anosDo13[0]} e você está publicando o de ${expected.referenceYear}.`,
      );
    }
  } else if (competences.length === 0) {
    // Não se achou a competência: pode ser o layout. [CB-28]
    recusa("Não encontrei a competência (mês/ano) no documento.");
  } else if (!matchesCompetence) {
    /*
      O documento diz de que mês é, e não é o escolhido. O conserto é escolher
      a competência certa, não justificar.
    */
    recusaSemExcecao(
      `O documento é da competência ${MONTH_LABEL(competences[0].month, competences[0].year)} e você está publicando ${MONTH_LABEL(expected.referenceMonth, expected.referenceYear)}.`,
    );
  }

  if (expected.admittedAt) {
    const admitted = isoDay(expected.admittedAt);
    const dates = extractDates(text);
    if (dates.length > 0 && !dates.includes(admitted)) {
      warnings.push(
        `A data de admissão do cadastro (${admitted.split("-").reverse().join("/")}) não aparece no documento. Confira o cadastro.`,
      );
    }
  }

  return { ok: blockers.length === 0, blockers, fatalBlockers, warnings };
}
