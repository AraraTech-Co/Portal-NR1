import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * O salário digitado na calculadora de custo e na simulação de rescisão, o
 * saldo do FGTS, os períodos vencidos e os resultados ficam na tela
 * (ferramentas de RH, fases 1A e 1A-2): nenhum arquivo da ferramenta
 * registra, guarda no navegador, põe na URL ou manda para fora da API das
 * tabelas e das regras. [F1A] [F1A-2]
 */
const semComentarios = (codigo: string) => codigo.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const ler = (arquivo: string) => semComentarios(readFileSync(join(__dirname, "../../../client/src", arquivo), "utf8"));

const PAGINA = ler("pages/CustoFuncionarioPage.tsx");
const CONTA = ler("lib/custo-funcionario.ts");
const API = ler("api/ferramenta-custo.ts");
const RESCISAO = ler("lib/rescisao.ts");
const ABA_RESCISAO = ler("pages/CustoRescisao.tsx");
const COMUM = ler("pages/custo-comum.ts");
const ARQUIVOS = { PAGINA, CONTA, API, RESCISAO, ABA_RESCISAO, COMUM };

const SAIDAS = [
  /\bconsole\./,
  /\bfetch\(/,
  /XMLHttpRequest/,
  /sendBeacon/,
  /localStorage/,
  /sessionStorage/,
  /indexedDB/,
  /document\.cookie/,
  /useSearchParams/,
  /URLSearchParams/,
  /\bnavigate\(/,
  /useNavigate/,
  /\bhistory\./,
  /window\.location/,
  /\bWebSocket\b/,
];

describe("a calculadora não leva o salário para fora da tela [F1A]", () => {
  it("nenhum arquivo da ferramenta registra, guarda, põe na URL ou chama rede por fora", () => {
    const achados: string[] = [];
    for (const [nome, codigo] of Object.entries(ARQUIVOS)) {
      for (const p of SAIDAS) if (p.test(codigo)) achados.push(`${nome}: ${p}`);
    }
    expect(achados).toEqual([]);
  });

  it("as contas são puras: a do custo não importa nada; a da rescisão, só a do custo", () => {
    expect(CONTA).not.toMatch(/^\s*import\s/m);
    expect([...RESCISAO.matchAll(/^\s*import[^;]*from "([^"]+)"/gm)].map((m) => m[1])).toEqual(["./custo-funcionario"]);
  });

  it("a API da ferramenta só fala com as rotas das tabelas e das regras, sem campo de salário nem de FGTS", () => {
    const caminhos = [...API.matchAll(/request<[\s\S]*?>\(\s*[`"]([^`"]+)[`"]/g)].map((m) => m[1]);
    expect(caminhos).toHaveLength(8);
    for (const c of caminhos) {
      expect(c).toMatch(/^\/api\/ferramentas\/custo\/(tabelas|regras-de-rescisao)(\/\$\{encodeURIComponent\(id\)\})?$/);
    }
    expect(API).not.toMatch(/sal[aá]rio|salary|fgts|saldo|periodo|total/i);
  });

  it("a página só importa a API das tabelas e a da ficha, e da ficha só lê pelo id", () => {
    const apis = [...PAGINA.matchAll(/from "@\/api\/([^"]+)"/g)].map((m) => m[1]).sort();
    expect(apis).toEqual(["ferramenta-custo", "people"]);
    expect(PAGINA).toMatch(/import \{ fetchDadosDaFolha, fetchEmployees, type EmployeeRow \} from "@\/api\/people";/);
    expect([...PAGINA.matchAll(/fetchDadosDaFolha\(([^)]*)\)/g)].map((m) => m[1])).toEqual(["pessoaId"]);
    expect([...PAGINA.matchAll(/fetchEmployees\(([^)]*)\)/g)].map((m) => m[1])).toEqual(["true"]);
    expect(ABA_RESCISAO).not.toMatch(/from "@\/api\/people"/);
    expect([...ABA_RESCISAO.matchAll(/from "@\/api\/([^"]+)"/g)].map((m) => m[1])).toEqual(["ferramenta-custo"]);
  });

  it("a parte da calculadora não grava nada: as chamadas de gravação ficam na aba das tabelas", () => {
    const inicio = PAGINA.indexOf("function Calculadora(");
    const fim = PAGINA.indexOf("function GrupoDeLinhas(");
    expect(inicio).toBeGreaterThan(-1);
    expect(fim).toBeGreaterThan(inicio);
    const calculadora = PAGINA.slice(inicio, fim);
    expect(calculadora).toMatch(/calcularCusto\(/);
    expect(calculadora).not.toMatch(/criarTabelaDeCusto|atualizarTabelaDeCusto|apagarTabelaDeCusto|request\(/);
  });

  it("a parte da rescisão não grava nada: as gravações ficam no editor das regras", () => {
    const inicio = ABA_RESCISAO.indexOf("export function Rescisao(");
    const fim = ABA_RESCISAO.indexOf("export function RegrasDeRescisaoSecao(");
    expect(inicio).toBeGreaterThan(-1);
    expect(fim).toBeGreaterThan(inicio);
    const aba = ABA_RESCISAO.slice(inicio, fim);
    expect(aba).toMatch(/calcularRescisao\(/);
    expect(aba).not.toMatch(/criarRegrasDeRescisao|atualizarRegrasDeRescisao|apagarRegrasDeRescisao|TabelaDeCusto\(|request\(/);
  });
});
