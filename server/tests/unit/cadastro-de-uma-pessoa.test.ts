import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  avisoDoResultado,
  chaveDoFormulario,
  faltaNoFormulario,
  FORMULARIO_VAZIO,
  funcoesDaFilial,
  papeisDoFormulario,
  pessoaDoFormulario,
} from "../../../client/src/lib/cadastro-de-uma-pessoa";

/** O formulário "Cadastrar uma pessoa" de Conta e usuários. */
const ok = { ...FORMULARIO_VAZIO, nome: "Ana", nascimento: "1990-05-10", cpf: "52998224725", matricula: "1023" };

describe("o que o formulário exige", () => {
  it("nome, nascimento, CPF e matrícula: o primeiro acesso pede os três últimos", () => {
    expect(faltaNoFormulario(ok, 1)).toBeNull();
    expect(faltaNoFormulario({ ...ok, nome: " " }, 1)).toBe("Informe o nome.");
    expect(faltaNoFormulario({ ...ok, nascimento: "" }, 1)).toMatch(/^Informe a data de nascimento/);
    expect(faltaNoFormulario({ ...ok, cpf: " " }, 1)).toBe(
      "Informe o CPF: o primeiro acesso pede matrícula, CPF e data de nascimento.",
    );
    expect(faltaNoFormulario({ ...ok, matricula: " " }, 1)).toBe(
      "Informe a matrícula: o primeiro acesso pede matrícula, CPF e data de nascimento.",
    );
  });

  it("a filial com mais de uma na empresa, e a contratada para terceirizado", () => {
    expect(faltaNoFormulario(ok, 2)).toBe("Escolha a filial.");
    expect(faltaNoFormulario({ ...ok, filialId: "f1" }, 2)).toBeNull();
    expect(faltaNoFormulario({ ...ok, vinculo: "CONTRACTOR" }, 1)).toBe("Escolha a empresa contratada.");
    expect(faltaNoFormulario({ ...ok, vinculo: "CONTRACTOR", contratadaId: "c1" }, 1)).toBeNull();
  });
});

describe("a pessoa que vai para a rota", () => {
  it("só o preenchido, aparado; a contratada só com terceirizado", () => {
    expect(pessoaDoFormulario({ ...ok, nome: " Ana ", matricula: " ", contratadaId: "c1" })).toEqual({
      name: "Ana",
      birth_date: "1990-05-10",
      tax_id: "52998224725",
      org_role: "COLABORADOR",
      bond: "EMPLOYEE",
    });
    expect(pessoaDoFormulario({ ...ok, vinculo: "CONTRACTOR", contratadaId: "c1" }).contractor_id).toBe("c1");
  });

  it("mudar qualquer campo muda a chave do que foi conferido", () => {
    expect(chaveDoFormulario(ok)).toBe(chaveDoFormulario({ ...ok }));
    expect(chaveDoFormulario({ ...ok, cpf: "11144477735" })).not.toBe(chaveDoFormulario(ok));
    expect(chaveDoFormulario({ ...ok, funcaoId: "j1" })).not.toBe(chaveDoFormulario(ok));
  });
});

describe("as listas", () => {
  it("as funções da filial escolhida; sem filial, nenhuma", () => {
    const funcoes = [
      { id: "a", establishment: { id: "f1" } },
      { id: "b", establishment: { id: "f2" } },
      { id: "c" },
    ];
    expect(funcoesDaFilial(funcoes, "f1").map((f) => f.id)).toEqual(["a"]);
    expect(funcoesDaFilial(funcoes, "")).toEqual([]);
  });

  it("Fiscal fora dos papéis", () => {
    expect(papeisDoFormulario(["COLABORADOR", "FISCAL", "RH"])).toEqual(["COLABORADOR", "RH"]);
  });
});

describe("a tela", () => {
  const tela = readFileSync(join(__dirname, "../../../client/src/pages/CadastrarUmaPessoa.tsx"), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "");
  const conta = readFileSync(join(__dirname, "../../../client/src/pages/AccountPage.tsx"), "utf8");

  it("Cadastrar só depois de um Conferir sem erro, com os mesmos dados, e travado no envio", () => {
    expect(tela).toMatch(/const valeConferido = conferido !== null && conferido\.chave === chave;/);
    // Só o que vai gravar (conta nova ou ficha completada) libera o botão.
    expect(tela).toMatch(/const vaiGravar = valeConferido && \["created", "completed"\]\.includes\(conferido!\.resultado\.status\);/);
    expect(tela).toMatch(/const podeCadastrar = vaiGravar && !enviando;/);
    expect(tela).toMatch(/async function cadastrar\(\) \{\s*if \(!podeCadastrar\) return;/);
    expect(tela).toMatch(/disabled=\{!podeCadastrar\}/);
  });

  it("mudar um campo apaga a conferência, e trocar a filial limpa a função", () => {
    expect(tela).toMatch(/\.\.\.\(campo === "filialId" \? \{ funcaoId: "" \} : \{\}\),\s*\}\)\);\s*setConferido\(null\);/);
  });

  it("a mensagem final usa o login da resposta do cadastro", () => {
    expect(tela).toMatch(/const r = await cadastrarUmaPessoa\(pessoaDoFormulario\(form\), false\);\s*const resultado = r\.results\[0\]!;/);
    expect(tela).toMatch(/setFeito\(avisoDoResultado\(resultado, true\)\.texto\);/);
    expect(avisoDoResultado({ line: 1, name: "Ana", status: "created", login: "ana2" }, true).texto).toContain("Login: ana2.");
  });

  it("CPF e matrícula obrigatórios também no campo da tela", () => {
    expect(tela).toMatch(/onChange=\{\(e\) => mudar\("cpf", e\.target\.value\)\} inputMode="numeric" required \/>/);
    expect(tela).toMatch(/onChange=\{\(e\) => mudar\("matricula", e\.target\.value\)\} required \/>/);
  });

  it("as funções e os papéis vêm filtrados, e a tela está em Conta e usuários", () => {
    expect(tela).toMatch(/funcoesDaFilial\(funcoes, form\.filialId\)/);
    expect(tela).toMatch(/setPodeDar\(papeisDoFormulario\(p\.assignable\.org_roles\)\)/);
    expect(tela).toMatch(/const falta = faltaNoFormulario\(form, filiais\.length\);\s*if \(falta\) \{/);
    expect(conta).toMatch(/<CadastrarUmaPessoa onCadastrada=\{\(\) => setVersaoDasPessoas\(\(v\) => v \+ 1\)\} \/>/);
    expect(conta).toMatch(/<PessoasEAcessos key=\{versaoDasPessoas\} \/>/);
  });
});

describe("o que a tela diz depois de conferir e de cadastrar", () => {
  const base = { line: 1, name: "Ana" };
  const diferenca = { campo: "admitted_at", rotulo: "admissão", portal: "01/02/2024", planilha: "01/03/2024" };

  it("conta nova: login previsto na prévia, login e primeiro acesso depois de gravar", () => {
    const r = { ...base, status: "created" as const, login: "ana" };
    expect(avisoDoResultado(r, false)).toEqual({ texto: "Pronto para entrar. Login previsto: ana.", erro: false });
    expect(avisoDoResultado(r, true)).toEqual({
      texto: "Ana cadastrada. Login: ana. Aguarda o primeiro acesso por 30 dias.",
      erro: false,
    });
  });

  it("recusa do banco: diz que nada foi gravado, com a mensagem do servidor, e não que a pessoa já estava", () => {
    const r = {
      ...base,
      status: "skipped" as const,
      nada_gravado: true as const,
      message: "Já existe alguém com este login, CPF, matrícula ou e-mail.",
    };
    const aviso = avisoDoResultado(r, true);
    expect(aviso).toEqual({
      texto: "Nada foi gravado. Já existe alguém com este login, CPF, matrícula ou e-mail.",
      erro: true,
    });
    expect(aviso.texto).not.toMatch(/já estava no portal/);
  });

  it("já no portal com dados diferentes: mostra as diferenças e não diz 'sem nada a mudar'", () => {
    const r = { ...base, status: "skipped" as const, login: "ana", divergences: [diferenca] };
    for (const gravou of [false, true]) {
      const aviso = avisoDoResultado(r, gravou);
      expect(aviso.erro).toBe(true);
      expect(aviso.texto).toBe(
        "Ana já está no portal. Dados diferentes do portal, que este formulário não muda: admissão (no portal: 01/02/2024; aqui: 01/03/2024). Nada foi gravado.",
      );
    }
  });

  it("completada com diferença pendente: diz o que completou e a diferença", () => {
    const r = { ...base, status: "completed" as const, filled: ["função"], divergences: [diferenca] };
    expect(avisoDoResultado(r, true).texto).toBe(
      "Ana já estava no portal: a ficha foi completada (função). Dados diferentes do portal, que este formulário não muda: admissão (no portal: 01/02/2024; aqui: 01/03/2024).",
    );
    expect(avisoDoResultado(r, false).texto).toMatch(/^Ana já está no portal: a ficha seria completada \(função\)\./);
  });

  it("já no portal, igual: sem nada a mudar, sem erro; erro do servidor passa como veio", () => {
    expect(avisoDoResultado({ ...base, status: "skipped", login: "ana" }, false)).toEqual({
      texto: "Ana já está no portal, sem nada a mudar.",
      erro: false,
    });
    expect(avisoDoResultado({ ...base, status: "error", message: "A função escolhida é de outra filial." }, false)).toEqual({
      texto: "A função escolhida é de outra filial.",
      erro: true,
    });
  });
});
