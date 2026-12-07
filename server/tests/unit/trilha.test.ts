import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MODULOS_POR_TELA, cursosDaTela } from "../../../client/src/lib/trilha.ts";
import { hashDoArquivo, hashDoCorpo, lerModuloDaTrilha, modulosDaTrilha } from "../../src/helper/trilha";

/**
 * O leitor da trilha (fatia 4-2): os sete módulos reais, a regra de
 * aprovação da 3-3 com o hash do texto, as recusas de formato, o script do
 * hash igual ao leitor e o mapa "Aprenda como fazer". [F4-2] [A1]–[A3]
 */

const RAIZ = path.resolve(__dirname, "../../..");
const PASTA = path.join(RAIZ, "server/config/trilha-base");
const SCRIPT = path.join(RAIZ, "scripts/hash-da-trilha.ts");
const TSX = path.join(RAIZ, "node_modules/.bin/tsx");

const QUESTAO = (n: number) => `## Questão\nPergunta ${n}?\n- Errada\n- [x] Certa\n- Outra\nExplicação: Porque sim.\n`;
const CORPO = `## Slide: Um\nTexto um.\nBase: CLT, art. 1º\n\n## Slide: Dois\nTexto dois.\n\n${QUESTAO(1)}\n${QUESTAO(2)}\n${QUESTAO(3)}`;
const CAB = "chave: mx\nnome: Módulo X\nordem: 1\nversao: 1\nduracao_minutos: 15\nnota_minima: 70";
const arquivo = (situacao: string, corpo = CORPO, cab = CAB) => `---\n${cab}\n${situacao}\n---\n${corpo}`;
const PENDENTE = "situacao: A VALIDAR JURIDICAMENTE";
/** O cabeçalho aprovado com o hash do corpo dado, calculado como o script calcula. */
const aprovado = (corpo = CORPO, extra = "") => {
  const semHash = arquivo(`situacao: APROVADO\naprovado_em: 2026-12-01\nparecer: PJ-2026-001${extra}`, corpo);
  return arquivo(`situacao: APROVADO\naprovado_em: 2026-12-01\nparecer: PJ-2026-001\nhash_do_texto: ${hashDoArquivo(semHash, "x.md")}${extra}`, corpo);
};
const recusa = (texto: string) => {
  try {
    lerModuloDaTrilha(texto, "x.md");
    return null;
  } catch (e) {
    return (e as Error).message;
  }
};

describe("os sete módulos reais", () => {
  const modulos = modulosDaTrilha();

  it("passam no leitor, na ordem de 1 a 7, com chave única", () => {
    expect(modulos.map((m) => [m.ordem, m.chave])).toEqual([
      [1, "m1-jornada"],
      [2, "m2-horas-extras"],
      [3, "m3-admissao"],
      [4, "m4-desligamento"],
      [5, "m5-documentos"],
      [6, "m6-assedio-e-canal"],
      [7, "m7-nr1"],
    ]);
    for (const m of modulos) {
      expect(m.questoes.length, m.chave).toBeGreaterThanOrEqual(3);
      expect(m.slides[0].titulo, m.chave).toBe("Antes de começar");
      /* A explicação aparece sozinha na revisão da prova (4-3): começa como frase. */
      for (const q of m.questoes) expect(q.explicacao, `${m.chave}: ${q.explicacao}`).toMatch(/^\p{Lu}/u);
    }
  });

  it("estão todos A VALIDAR JURIDICAMENTE: nenhum chega ao cliente antes do parecer", () => {
    expect(modulos.filter((m) => m.aprovacao !== null).map((m) => m.chave)).toEqual([]);
  });

  it("nenhum cabeçalho traz nome ou registro de quem revisa", () => {
    const arquivos = fs.readdirSync(PASTA).filter((f) => f.endsWith(".md"));
    expect(arquivos).toHaveLength(7);
    for (const f of arquivos) {
      const cab = /^---\n([\s\S]*?)\n---/.exec(fs.readFileSync(path.join(PASTA, f), "utf8"))![1];
      expect(cab, f).not.toMatch(/oab|revisor|advogad/i);
    }
  });

  it("toda tela do 'Aprenda como fazer' aponta um módulo que existe", () => {
    const chaves = new Set(modulos.map((m) => m.chave));
    const faltam = Object.entries(MODULOS_POR_TELA).flatMap(([tela, lista]) => lista.filter((c) => !chaves.has(c)).map((c) => `${tela}: ${c}`));
    expect(faltam).toEqual([]);
  });
});

describe("o formato do módulo", () => {
  it("lê slides, a linha Base fora do corpo, questões com a certa e a explicação", () => {
    const m = lerModuloDaTrilha(arquivo(PENDENTE), "x.md");
    expect(m.aprovacao).toBeNull();
    expect(m.slides).toEqual([
      { titulo: "Um", corpo: "Texto um.", base: "CLT, art. 1º" },
      { titulo: "Dois", corpo: "Texto dois.", base: null },
    ]);
    expect(m.questoes[0]).toEqual({ enunciado: "Pergunta 1?", opcoes: ["Errada", "Certa", "Outra"], correta: 1, explicacao: "Porque sim." });
    expect([m.duracaoMinutos, m.notaMinima, m.versao]).toEqual([15, 70, 1]);
  });

  it.each([
    ["campo desconhecido", arquivo(`${PENDENTE}\nrevisor: Fulano`), "x.md: campo desconhecido no cabeçalho: revisor"],
    ["cabeçalho incompleto", arquivo(PENDENTE, CORPO, CAB.replace("nota_minima: 70", "nota_minima: 101")), "x.md: cabeçalho incompleto"],
    ["texto antes do primeiro slide", arquivo(PENDENTE, `Solto.\n\n${CORPO}`), "x.md: texto antes do primeiro slide"],
    ["seção desconhecida", arquivo(PENDENTE, `${CORPO}\n## Extra\nTexto.\n`), "x.md: seção desconhecida: Extra"],
    ["slide sem texto", arquivo(PENDENTE, `## Slide: Vazio\nBase: CLT\n\n${QUESTAO(1)}\n${QUESTAO(2)}\n${QUESTAO(3)}`), "x.md: slide sem título ou sem texto"],
    ["duas linhas Base", arquivo(PENDENTE, CORPO.replace("Base: CLT, art. 1º", "Base: A\nBase: B")), 'x.md: slide com mais de uma linha "Base:"'],
    ["slide depois das questões", arquivo(PENDENTE, `${CORPO}\n## Slide: Tarde\nTexto.\n`), "x.md: slide depois das questões"],
    ["sem slide", arquivo(PENDENTE, `${QUESTAO(1)}\n${QUESTAO(2)}\n${QUESTAO(3)}`), "x.md: módulo sem slide"],
    ["duas questões", arquivo(PENDENTE, CORPO.replace(`\n${QUESTAO(3)}`, "")), "x.md: o módulo precisa de 3 a 5 questões"],
    ["seis questões", arquivo(PENDENTE, `${CORPO}\n${QUESTAO(4)}\n${QUESTAO(5)}\n${QUESTAO(6)}`), "x.md: o módulo precisa de 3 a 5 questões"],
    ["questão sem explicação", arquivo(PENDENTE, CORPO.replace("- Outra\nExplicação: Porque sim.\n", "- Outra\n")), 'x.md: questão 1 sem a linha "Explicação:" depois das opções'],
    ["duas certas", arquivo(PENDENTE, CORPO.replace("- Errada\n- [x] Certa", "- [x] Errada\n- [x] Certa")), "x.md: questão 1 precisa de exatamente uma opção [x]"],
    ["nenhuma certa", arquivo(PENDENTE, CORPO.replace("- [x] Certa", "- Certa")), "x.md: questão 1 precisa de exatamente uma opção [x]"],
    ["uma opção", arquivo(PENDENTE, CORPO.replace("- Errada\n- [x] Certa\n- Outra\n", "- [x] Certa\n")), "x.md: questão 1 precisa de 2 a 5 opções"],
    ["texto entre as opções", arquivo(PENDENTE, CORPO.replace("- [x] Certa\n", "- [x] Certa\nsolto\n")), "x.md: questão 1 com texto entre as opções"],
    ["questão sem enunciado", arquivo(PENDENTE, CORPO.replace("Pergunta 1?\n", "")), "x.md: questão 1 sem enunciado"],
  ])("recusa: %s", (_nome, texto, mensagem) => {
    expect(recusa(texto)).toBe(mensagem);
  });

  it("chave ou ordem repetida na pasta recusam a pasta inteira", () => {
    const pasta = fs.mkdtempSync(path.join(os.tmpdir(), "trilha-"));
    try {
      fs.writeFileSync(path.join(pasta, "a.md"), arquivo(PENDENTE));
      fs.writeFileSync(path.join(pasta, "b.md"), arquivo(PENDENTE, CORPO, CAB.replace("ordem: 1", "ordem: 2")));
      expect(() => modulosDaTrilha(pasta)).toThrow("trilha: chave repetida: mx");
      fs.writeFileSync(path.join(pasta, "b.md"), arquivo(PENDENTE, CORPO, CAB.replace("chave: mx", "chave: my")));
      expect(() => modulosDaTrilha(pasta)).toThrow("trilha: ordem repetida: 1");
    } finally {
      fs.rmSync(pasta, { recursive: true, force: true });
    }
  });
});

describe("a aprovação e o hash do texto [A1]", () => {
  it("o aprovado com o hash certo sai aprovado, com a data e o parecer", () => {
    expect(lerModuloDaTrilha(aprovado(), "x.md").aprovacao).toEqual({ aprovadoEm: "2026-12-01", parecer: "PJ-2026-001" });
  });

  it("a regra da 3-3 vale aqui: parecer fora do formato e data inválida recusam", () => {
    expect(recusa(aprovado().replace("PJ-2026-001", "PJ-26-1"))).toBe("x.md: parecer inválido");
    expect(recusa(aprovado().replace("2026-12-01", "2026-02-30"))).toBe("x.md: aprovado_em inválido");
    expect(recusa(arquivo(`${PENDENTE}\nparecer: PJ-2026-001`))).toBe("x.md: aprovação sem a situação APROVADO");
    expect(recusa(arquivo("situacao: APROVADA"))).toBe("x.md: situação desconhecida");
  });

  it("uma letra mudada depois da aprovação tira a aprovação do módulo", () => {
    expect(recusa(aprovado().replace("Texto dois.", "Texto 2."))).toBe("x.md: o texto mudou depois da aprovação");
    expect(recusa(aprovado().replace("Explicação: Porque sim.", "Explicação: Porque não."))).toBe("x.md: o texto mudou depois da aprovação");
    expect(recusa(aprovado().replace("Base: CLT, art. 1º", "Base: CLT, art. 2º"))).toBe("x.md: o texto mudou depois da aprovação");
  });

  it("aprovado sem hash e hash sem aprovação recusam", () => {
    expect(recusa(arquivo("situacao: APROVADO\naprovado_em: 2026-12-01\nparecer: PJ-2026-001"))).toBe("x.md: aprovado sem o hash do texto");
    expect(recusa(arquivo(`${PENDENTE}\nhash_do_texto: ${hashDoCorpo(CORPO)}`))).toBe("x.md: hash do texto sem a situação APROVADO");
  });

  it("[confirmar] em qualquer grafia impede a aprovação, mesmo com o hash certo", () => {
    for (const marca of ["[confirmar]", "[Confirmar]", "[CONFIRMAR]"]) {
      expect(recusa(aprovado(CORPO.replace("Base: CLT, art. 1º", `Base: CLT ${marca}`))), marca).toBe("x.md: aprovado com [confirmar] no texto");
    }
    expect(lerModuloDaTrilha(arquivo(PENDENTE, CORPO.replace("Base: CLT, art. 1º", "Base: CLT [confirmar]")), "x.md").aprovacao).toBeNull();
  });

  it("\\r\\n e espaço no fim não mudam o hash: é o corpo como o leitor o produz", () => {
    const texto = aprovado();
    expect(lerModuloDaTrilha(texto.replace(/\n/g, "\r\n") + "\r\n\r\n", "x.md").aprovacao).not.toBeNull();
  });

  it("o script imprime o hash que o leitor confere, num módulo real", () => {
    const real = path.join(PASTA, "m1-jornada.md");
    const doScript = execFileSync(TSX, [SCRIPT, real], { encoding: "utf8" }).trim();
    expect(doScript).toMatch(/^[0-9a-f]{64}$/);
    const texto = fs.readFileSync(real, "utf8").replace(
      "situacao: A VALIDAR JURIDICAMENTE",
      `situacao: APROVADO\naprovado_em: 2026-12-01\nparecer: PJ-2026-001\nhash_do_texto: ${doScript}`,
    );
    // O m1 tem [confirmar]: sem ele, o hash do script é o que o leitor aceita; com ele, a recusa é a do [confirmar], não a do hash.
    expect(recusa(texto)).toBe("x.md: aprovado com [confirmar] no texto");
    const limpo = texto.replace(/ ?\[confirmar\]/gi, "");
    const hashLimpo = execFileSync(TSX, [SCRIPT, "/dev/stdin"], { encoding: "utf8", input: limpo }).trim();
    expect(lerModuloDaTrilha(limpo.replace(doScript, hashLimpo), "m1.md").aprovacao).toEqual({ aprovadoEm: "2026-12-01", parecer: "PJ-2026-001" });
    expect(hashLimpo).not.toBe(doScript);
  });
});

describe("'Aprenda como fazer': os cursos que a tela aponta", () => {
  const curso = (id: string, baseKey: string | null, baseVersion: number | null, archivedAt: string | null = null) => ({
    id,
    title: `Curso ${id}`,
    baseKey,
    baseVersion,
    archivedAt,
  });

  it("na ordem do mapa, da mesma chave a versão mais nova, sem arquivado e sem curso feito à mão", () => {
    const lista = [
      curso("m5-v1", "m5-documentos", 1),
      curso("manual", null, null),
      curso("m3-v2", "m3-admissao", 2),
      curso("m3-v3-arq", "m3-admissao", 3, "2026-12-01T00:00:00.000Z"),
      curso("m3-v1", "m3-admissao", 1),
      curso("m1", "m1-jornada", 1),
    ];
    expect(cursosDaTela("contratos", lista)).toEqual([
      { id: "m3-v2", title: "Curso m3-v2" },
      { id: "m5-v1", title: "Curso m5-v1" },
    ]);
  });

  it("sem curso adicionado da tela, nada", () => {
    expect(cursosDaTela("escalas", [curso("m3", "m3-admissao", 1), curso("m1-arq", "m1-jornada", 1, "2026-12-01T00:00:00.000Z")])).toEqual([]);
  });
});
