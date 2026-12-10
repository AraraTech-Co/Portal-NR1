import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
/* O React e o react-dom do próprio cliente: o servidor não tem React. */
import { createElement } from "../../../client/node_modules/react/index.js";
import { renderToStaticMarkup } from "../../../client/node_modules/react-dom/server.node.js";
import { AjudaSolta, RotuloDoCampo, useAjuda } from "../../../client/src/components/Ajuda.tsx";
import { CATALOGO_DE_AJUDA, type ChaveDeAjuda } from "../../../client/src/lib/ajuda";
import { AJUDA_FERRAMENTAS } from "../../../client/src/lib/ajuda/ferramentas";
import { AJUDA_RISCOS } from "../../../client/src/lib/ajuda/riscos";
import { AJUDA_PESSOAS } from "../../../client/src/lib/ajuda/pessoas";
import { AJUDA_SAUDE_ESCUTA } from "../../../client/src/lib/ajuda/saude-escuta";
import { AJUDA_ADMINISTRACAO } from "../../../client/src/lib/ajuda/administracao";
import {
  BALAO_FECHADO,
  ESPACO_DO_BALAO,
  MARGEM_DA_TELA,
  esconderBalao,
  juntarIds,
  modoDoBalao,
  mostrarBalao,
  posicaoDoBalao,
  proximoEstado,
  type EventoDoBalao,
} from "../../../client/src/lib/ajuda/balao";
import { EXCECOES_DE_PRAZO, TAMANHO_MAXIMO_DA_AJUDA, problemasDoCatalogo } from "../../../client/src/lib/ajuda/regras";

/**
 * O "i" de ajuda das Ferramentas de RH (U3-0): o catálogo não traz prazo nem
 * percentual, o balão abre e fecha certo com mouse, teclado e toque, o campo
 * é nomeado pelo rótulo e descrito pelo texto, e toda chave está numa tela.
 */

const CATALOGO = CATALOGO_DE_AJUDA as Record<string, string>;

describe("catálogo do i", () => {
  it("tem as chaves de cada inventário, sem repetir entre áreas, e nenhum problema", () => {
    expect(Object.keys(AJUDA_FERRAMENTAS)).toHaveLength(77);
    expect(Object.keys(AJUDA_RISCOS)).toHaveLength(79);
    expect(Object.keys(AJUDA_PESSOAS)).toHaveLength(72);
    expect(Object.keys(AJUDA_SAUDE_ESCUTA)).toHaveLength(105);
    expect(Object.keys(AJUDA_ADMINISTRACAO)).toHaveLength(49);
    expect(Object.keys(CATALOGO)).toHaveLength(77 + 79 + 72 + 105 + 49);
    expect(problemasDoCatalogo(CATALOGO, EXCECOES_DE_PRAZO)).toEqual([]);
  });

  it("recusa prazo em número, por extenso e percentual", () => {
    for (const texto of ["Vence em 30 dias.", "Conta 12 meses.", "Até 2 anos de casa.", "Multa de 40%.", "Quarenta por cento.", "Em trinta dias.", "Um ano completo."]) {
      expect(problemasDoCatalogo({ "x.y": texto }, []), texto).toEqual(["x.y: prazo ou percentual no texto"]);
    }
  });

  it("aceita texto sem prazo, inclusive com número que não é prazo", () => {
    expect(problemasDoCatalogo({ "x.y": "Frações como 1/12. Vira a linha 13º salário. Um paga tudo; zero não paga." }, [])).toEqual([]);
  });

  it("recusa texto vazio e texto longo", () => {
    expect(problemasDoCatalogo({ "x.y": "  " }, [])).toEqual(["x.y: texto vazio"]);
    expect(problemasDoCatalogo({ "x.y": "a".repeat(TAMANHO_MAXIMO_DA_AJUDA + 1) }, [])).toEqual([`x.y: ${TAMANHO_MAXIMO_DA_AJUDA + 1} caracteres`]);
    expect(problemasDoCatalogo({ "x.y": "a".repeat(TAMANHO_MAXIMO_DA_AJUDA) }, [])).toEqual([]);
  });

  it("exceção cobre só o trecho dela; outro prazo no mesmo texto reprova", () => {
    const motivo = "limite do próprio sistema";
    expect(problemasDoCatalogo({ "x.y": "De 2 a 60 dias." }, [{ chave: "x.y", trecho: "2 a 60 dias", motivo }])).toEqual([]);
    expect(problemasDoCatalogo({ "x.y": "De 2 a 60 dias. Vence em 5 dias." }, [{ chave: "x.y", trecho: "2 a 60 dias", motivo }])).toEqual([
      "x.y: prazo ou percentual no texto",
    ]);
  });

  it("exceção que sobrou, sem motivo ou de chave que não existe reprova", () => {
    expect(problemasDoCatalogo({ "x.y": "Sem número." }, [{ chave: "x.y", trecho: "60 dias", motivo: "m" }])).toEqual([
      'x.y: exceção desnecessária, o texto não tem mais "60 dias"',
    ]);
    expect(problemasDoCatalogo({ "x.y": "Uma regra." }, [{ chave: "x.y", trecho: "Uma regra", motivo: "m" }])).toEqual([
      'x.y: exceção desnecessária, "Uma regra" não casa com as regras',
    ]);
    expect(problemasDoCatalogo({ "x.y": "Em 60 dias." }, [{ chave: "x.y", trecho: "60 dias", motivo: " " }])).toEqual(["x.y: exceção sem motivo"]);
    expect(problemasDoCatalogo({}, [{ chave: "x.z", trecho: "60 dias", motivo: "m" }])).toEqual(["x.z: exceção para chave que não existe"]);
  });
});

const correr = (...eventos: EventoDoBalao[]) => eventos.reduce(proximoEstado, BALAO_FECHADO);

describe("estado do balão", () => {
  it("mouse: passar em cima abre e sair fecha", () => {
    const aberto = correr({ tipo: "ponteiro", ponteiro: "mouse" }, { tipo: "entrar", ponteiro: "mouse" });
    expect(aberto.aberto).toBe(true);
    expect(proximoEstado(aberto, { tipo: "sair", ponteiro: "mouse" }).aberto).toBe(false);
  });

  it("mouse: clique fixa, sair não fecha, segundo clique fecha", () => {
    const fixo = correr({ tipo: "entrar", ponteiro: "mouse" }, { tipo: "ponteiro", ponteiro: "mouse" }, { tipo: "foco" }, { tipo: "clique" });
    expect(fixo).toMatchObject({ aberto: true, fixo: true });
    const saiu = proximoEstado(fixo, { tipo: "sair", ponteiro: "mouse" });
    expect(saiu.aberto).toBe(true);
    expect(proximoEstado(saiu, { tipo: "desfoco" }).aberto).toBe(true);
    expect(proximoEstado(saiu, { tipo: "clique" })).toMatchObject({ aberto: false, fixo: false });
  });

  it("toque: a sequência real do navegador termina aberta, e o segundo toque fecha", () => {
    const toque: EventoDoBalao[] = [
      { tipo: "entrar", ponteiro: "touch" },
      { tipo: "ponteiro", ponteiro: "touch" },
      { tipo: "sair", ponteiro: "touch" },
      { tipo: "entrar" }, // mouseenter de compatibilidade
      { tipo: "foco" },
      { tipo: "clique" },
    ];
    const aberto = correr(...toque);
    expect(aberto.aberto).toBe(true);
    const fechado = toque.slice(1).reduce(proximoEstado, aberto);
    expect(fechado.aberto).toBe(false);
  });

  it("toque: aberto pelo toque não fica preso; o foco saindo fecha", () => {
    const aberto = correr({ tipo: "ponteiro", ponteiro: "touch" }, { tipo: "clique" });
    expect(aberto).toMatchObject({ aberto: true, fixo: false });
    expect(proximoEstado(aberto, { tipo: "desfoco" }).aberto).toBe(false);
  });

  it("toque: entrar sem ponteiro e foco não abrem sozinhos", () => {
    const depoisDoToque = correr({ tipo: "ponteiro", ponteiro: "touch" });
    expect(proximoEstado(depoisDoToque, { tipo: "entrar" }).aberto).toBe(false);
    expect(proximoEstado(depoisDoToque, { tipo: "foco" }).aberto).toBe(false);
    expect(proximoEstado({ ...depoisDoToque, aberto: true }, { tipo: "sair" }).aberto).toBe(true);
  });

  it("teclado: Tab abre, sair do campo fecha; tecla depois de toque volta a abrir no foco", () => {
    const foco = correr({ tipo: "tecla" }, { tipo: "foco" });
    expect(foco.aberto).toBe(true);
    expect(proximoEstado(foco, { tipo: "desfoco" }).aberto).toBe(false);
    expect(correr({ tipo: "ponteiro", ponteiro: "touch" }, { tipo: "tecla" }, { tipo: "foco" }).aberto).toBe(true);
  });

  it("Esc e clique fora fecham e soltam, mesmo fixo", () => {
    const fixo = correr({ tipo: "foco" }, { tipo: "clique" });
    expect(fixo.fixo).toBe(true);
    expect(proximoEstado(fixo, { tipo: "esc" })).toEqual({ ...fixo, aberto: false, fixo: false });
    expect(proximoEstado(fixo, { tipo: "fora" })).toEqual({ ...fixo, aberto: false, fixo: false });
  });
});

describe("posição do balão", () => {
  const janela = { width: 400, height: 800 };
  const balao = { width: 200, height: 60 };

  it("acima do i, centrado", () => {
    const p = posicaoDoBalao({ top: 300, left: 190, width: 20, height: 20 }, balao, janela);
    expect(p).toEqual({ top: 300 - ESPACO_DO_BALAO - 60, left: 100, lado: "acima" });
  });

  it("abaixo quando não cabe acima", () => {
    const p = posicaoDoBalao({ top: 40, left: 190, width: 20, height: 20 }, balao, janela);
    expect(p).toEqual({ top: 40 + 20 + ESPACO_DO_BALAO, left: 100, lado: "abaixo" });
    expect(posicaoDoBalao({ top: MARGEM_DA_TELA + ESPACO_DO_BALAO + 60, left: 190, width: 20, height: 20 }, balao, janela).lado).toBe("acima");
  });

  it("preso dentro da tela nas duas bordas", () => {
    expect(posicaoDoBalao({ top: 300, left: 0, width: 20, height: 20 }, balao, janela).left).toBe(MARGEM_DA_TELA);
    expect(posicaoDoBalao({ top: 300, left: 390, width: 20, height: 20 }, balao, janela).left).toBe(400 - 200 - MARGEM_DA_TELA);
  });
});

describe("sem Popover API", () => {
  it("o modo vem da existência da função", () => {
    expect(modoDoBalao({ showPopover: () => undefined })).toBe("popover");
    expect(modoDoBalao({})).toBe("em-linha");
    expect(modoDoBalao({ showPopover: true })).toBe("em-linha");
    expect(modoDoBalao(null)).toBe("em-linha");
  });

  it("mostrar e esconder num elemento sem a API não lançam e não chamam nada", () => {
    expect(() => mostrarBalao({}, "popover")).not.toThrow();
    expect(() => esconderBalao({}, "popover")).not.toThrow();
    const chamadas: string[] = [];
    const el = { showPopover: () => chamadas.push("mostrar"), hidePopover: () => chamadas.push("esconder") };
    mostrarBalao(el, "em-linha");
    esconderBalao(el, "em-linha");
    expect(chamadas).toEqual([]);
    mostrarBalao(el, "popover");
    esconderBalao(el, "popover");
    expect(chamadas).toEqual(["mostrar", "esconder"]);
  });

  it("juntarIds tira os vazios", () => {
    expect(juntarIds("a", false, null, "", "b")).toBe("a b");
    expect(juntarIds(undefined, false)).toBeUndefined();
  });
});

/** Atributos de cada elemento com id, e o texto dentro dele. */
function porId(html: string) {
  const mapa = new Map<string, string>();
  for (const m of html.matchAll(/<(\w+)[^>]*\sid="([^"]+)"[^>]*>([\s\S]*?)<\/\1>/g)) mapa.set(m[2], m[3].replace(/<[^>]+>/g, ""));
  return mapa;
}
const atributo = (html: string, tag: string, nome: string) => html.match(new RegExp(`<${tag}\\b[^>]*\\s${nome}="([^"]*)"`))?.[1];

function Campo({ chave }: { chave?: ChaveDeAjuda }) {
  const ajuda = useAjuda(chave);
  return createElement(
    "label",
    null,
    createElement(RotuloDoCampo, { ajuda }, "Salário bruto mensal"),
    createElement("input", { ...ajuda.campo }),
  );
}

describe("o campo com o i, renderizado", () => {
  const html = renderToStaticMarkup(createElement(Campo, { chave: "custo.salario" }));
  const ids = porId(html);

  it("o campo é nomeado só pelo rótulo e descrito pelo texto do catálogo", () => {
    const rotulo = atributo(html, "input", "aria-labelledby")!;
    const texto = atributo(html, "input", "aria-describedby")!;
    expect(ids.get(rotulo)).toBe("Salário bruto mensal");
    expect(ids.get(texto)).toBe(CATALOGO["custo.salario"]);
  });

  it("o botão diz Ajuda e o nome do campo, e é descrito pelo mesmo texto", () => {
    const [proprio, rotulo] = atributo(html, "button", "aria-labelledby")!.split(" ");
    expect(atributo(html, "button", "aria-label")).toBe("Ajuda:");
    expect(atributo(html, "button", "id")).toBe(proprio);
    expect(ids.get(rotulo)).toBe("Salário bruto mensal");
    expect(atributo(html, "button", "aria-describedby")).toBe(atributo(html, "input", "aria-describedby"));
    expect(atributo(html, "button", "type")).toBe("button");
    expect(atributo(html, "button", "aria-expanded")).toBe("false");
  });

  it("fechado e sem Popover API, o texto aparece uma vez só (no oculto)", () => {
    expect(html.split(CATALOGO["custo.salario"]).length - 1).toBe(1);
    expect(html).not.toContain("ajuda-balao");
  });

  it("sem chave, nada de i nem de aria", () => {
    const sem = renderToStaticMarkup(createElement(Campo, {}));
    expect(sem).toBe("<label><span>Salário bruto mensal</span><input/></label>");
  });

  it("o i solto: o texto e o nome ficam fora do título onde ele mora", () => {
    const solto = renderToStaticMarkup(createElement("h4", null, "Encargos ", createElement(AjudaSolta, { chave: "custo.encargo", rotulo: "Encargos" })));
    const idsSolto = porId(solto);
    const [, rotulo] = atributo(solto, "button", "aria-labelledby")!.split(" ");
    const texto = atributo(solto, "button", "aria-describedby")!;
    expect(idsSolto.get(rotulo)).toBe("Encargos");
    expect(idsSolto.get(texto)).toBe(CATALOGO["custo.encargo"]);
    expect(solto).toMatch(new RegExp(`id="${texto}" hidden`));
    expect(solto).toMatch(new RegExp(`id="${rotulo}" hidden`));
  });
});

const semComentarios = (codigo: string) => codigo.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\{\/\*[\s\S]*?\*\/\}/g, "");
const CLIENTE = join(__dirname, "../../../client/src");
const telas = ["pages", "components"].flatMap((pasta) =>
  readdirSync(join(CLIENTE, pasta))
    .filter((f) => f.endsWith(".tsx"))
    .map((f) => ({ f, codigo: semComentarios(readFileSync(join(CLIENTE, pasta, f), "utf8")) })),
);

describe("fiação nas telas", () => {
  it("toda chave do catálogo está em alguma tela", () => {
    const sobrando = Object.keys(CATALOGO).filter((c) => !telas.some((t) => t.codigo.includes(`"${c}"`)));
    expect(sobrando).toEqual([]);
  });

  it("chave usada em mais de um campo continua em todos eles", () => {
    // Apagar uma das ligações não tira a chave de todas as telas; a contagem pega.
    const vezes = Object.fromEntries(
      Object.keys(CATALOGO)
        .map((c) => [c, telas.reduce((n, t) => n + t.codigo.split(`"${c}"`).length - 1, 0)] as const)
        .filter(([, n]) => n > 1),
    );
    expect(vezes).toEqual({
      "operacao.estabelecimento_nome": 3,
      "operacao.atividade_como": 2,
      "operacao.atividade_quem_executa": 2,
      "aep.unidade": 2,
      "perigo.motivo_da_avaliacao": 2,
      "acao.criterio": 4,
      "acao.o_que_sera_feito": 3,
      "acao.responsavel": 3,
      "acao.prioridade": 3,
      "acao.justificativa_prazo": 2,
      "pessoa.matricula": 2,
      "pessoa.cpf": 2,
      "pessoa.nascimento": 2,
      "pessoa.funcao": 2,
      "pessoa.admissao": 2,
      "pessoa.vinculo": 2,
      "pessoa.empresa_contratada": 2,
      "holerite.competencia": 2,
      "holerite.tipo": 2,
      "holerite.situacao": 2,
      "treinamento.quem_ministra": 2,
      "treinamento.quem_ministra_qualificacao": 2,
      "treinamento.responsavel_tecnico": 2,
      "treinamento.responsavel_tecnico_qualificacao": 2,
      "turma.presentes": 2,
      "denuncia.protocolo": 2,
      "denuncia.codigo": 2,
      "comite.primeira_providencia": 2,
      "mural.titulo": 2,
      "mural.conteudo": 2,
      "mural.data_evento": 2,
      "acesso.fiscal_ate": 2,
      "conta.link_usos": 2,
      "feriado.onde_vale": 2,
    });
  });

  it("todo ComAjuda nomeia o campo pelo rótulo dele", () => {
    // Sem o aj.campo, o rótulo mostra o i mas o campo fica sem nome e sem descrição.
    let blocos = 0;
    const soltos: string[] = [];
    for (const { f, codigo } of telas) {
      for (const m of codigo.matchAll(/<ComAjuda\b[^>]*>([\s\S]*?)<\/ComAjuda>/g)) {
        blocos++;
        const par = /\{\s*\((\w+)\)\s*=>/.exec(m[1])?.[1];
        const liga = par && m[1].includes(`ajuda={${par}}`) &&
          (m[1].includes(`{...${par}.campo}`) || m[1].includes(`campo={${par}.campo}`));
        if (!liga) soltos.push(`${f}: ${m[0].slice(0, 60)}`);
      }
      for (const m of codigo.matchAll(/<RotuloDoCampo ajuda=\{(\w+)\}/g)) {
        if (m[1] === "aj" || m[1] === "ajuda" && f === "Ajuda.tsx") continue;
        if (!codigo.includes(`{...${m[1]}.campo}`) && !codigo.includes(`campo={${m[1]}.campo}`)) soltos.push(`${f}: ${m[1]}`);
      }
    }
    expect(blocos).toBe(256);
    expect(soltos).toEqual([]);
  });

  it("atributo escrito depois do aj.campo junta, e não descarta, o nome e a ajuda", () => {
    // Um aria-describedby próprio depois do spread vence o dele: a dica entra, a ajuda sai.
    let juntados = 0;
    const descartados: string[] = [];
    for (const { f, codigo } of telas) {
      for (const m of codigo.matchAll(/\{\.\.\.(\w+)\.campo\}/g)) {
        // O resto da tag de abertura: até o ">" fora de chaves.
        let fundo = 0;
        let fim = m.index! + m[0].length;
        for (; fim < codigo.length; fim++) {
          const c = codigo[fim];
          if (c === "{") fundo++;
          else if (c === "}") fundo--;
          else if (c === ">" && fundo === 0) break;
        }
        const resto = codigo.slice(m.index! + m[0].length, fim);
        for (const attr of ["aria-describedby", "aria-labelledby"]) {
          if (!resto.includes(`${attr}=`)) continue;
          const id = attr === "aria-describedby" ? "idDoTexto" : "idDoRotulo";
          if (resto.includes(`${m[1]}.campo["${attr}"]`) || resto.includes(`${m[1]}.${id}`)) juntados++;
          else descartados.push(`${f}: ${attr} depois de {...${m[1]}.campo}`);
        }
      }
    }
    expect(juntados).toBe(3);
    expect(descartados).toEqual([]);
  });

  it("o seletor de pessoas entrega o nome ao select e ao grupo de várias pessoas", () => {
    const seletor = telas.find((t) => t.f === "PeoplePicker.tsx")!.codigo;
    expect(seletor.split("{...props.campo}").length - 1).toBe(1);
    expect(seletor.split("campo={props.campo}").length - 1).toBe(1);
    expect(seletor).toMatch(/role="group"\s*\{\.\.\.campo\}/);
  });

  it("só o balao.ts chama showPopover e hidePopover", () => {
    const arquivos = telas;
    expect(arquivos.some((a) => a.f === "Ajuda.tsx")).toBe(true);
    expect(arquivos.filter((a) => /\.(show|hide)Popover\(/.test(a.codigo)).map((a) => a.f)).toEqual([]);
  });

  it("i solto em coluna, legenda, resumo ou título não entra no nome deles", () => {
    // O nome de th, fieldset (pela legend), summary e h* vem do texto de dentro, e o botão
    // do i somaria "Ajuda: …" ao nome; o aria-label do contêiner fixa o nome só no rótulo.
    const achados: string[] = [];
    const semNome: string[] = [];
    for (const { f, codigo } of telas) {
      // O i do rótulo do campo também conta quando o rótulo mora num título.
      for (const m of codigo.matchAll(/<(?:AjudaSolta|RotuloDoCampo)\b/g)) {
        const antes = codigo.slice(0, m.index);
        // Tag fechada nela mesma (<th … />) não contém nada.
        const abre = [...antes.matchAll(/<(th|legend|summary|h[1-6])\b([^>]*)>/g)].filter((t) => !t[2].trim().endsWith("/")).pop();
        if (!abre || antes.lastIndexOf(`</${abre[1]}>`) > abre.index!) continue;
        let atributos = abre[2];
        if (abre[1] === "legend") atributos = [...antes.matchAll(/<fieldset\b([^>]*)>/g)].pop()![1];
        achados.push(`${f}:${abre[1]}`);
        if (!/aria-label=/.test(atributos)) semNome.push(`${f}:${abre[1]}`);
      }
    }
    expect(achados.length).toBe(67);
    expect(semNome).toEqual([]);
  });

  it("o title da grade virou i e a dica de horas saiu da tela", () => {
    const escala = telas.find((t) => t.f === "EscalaPage.tsx")!.codigo;
    expect(escala).not.toContain("title=\"Dias de trabalho sem horário");
    const configuracao = telas.find((t) => t.f === "EscalasConfiguracaoPage.tsx")!.codigo;
    expect(configuracao).not.toContain("padrao-horas-ajuda");
    expect(configuracao).not.toContain("Vazio: o padrão não marca horas.");
  });
});
