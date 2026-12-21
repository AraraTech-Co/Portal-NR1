import { useCallback, useEffect, useMemo, useState } from "react";
import { fetchDadosDaFolha, fetchEmployees, type EmployeeRow } from "@/api/people";
import {
  apagarTabelaDeCusto,
  atualizarTabelaDeCusto,
  criarTabelaDeCusto,
  fetchRegrasDeRescisao,
  fetchTabelasDeCusto,
  type TabelaDeCusto,
} from "@/api/ferramenta-custo";
import { Button } from "@/components/Button";
import { PageHeader } from "@/components/PageHeader";
import { AprendaComoFazer } from "@/components/AprendaComoFazer";
import { AjudaSolta, RotuloDoCampo, useAjuda } from "@/components/Ajuda";
import type { ChaveDeAjuda } from "@/lib/ajuda";
import { useModuleAccess } from "@/lib/module-access";
import {
  AVISO_A_VALIDAR,
  AVISO_DE_APOIO,
  calcularCusto,
  centavosDoTexto,
  faltaNaTabela,
  reais,
  reaisNoCampo,
  regimeAutomatico,
  regimesVigentes,
  type Aliquotas,
  type Entradas,
  type Grupo,
} from "@/lib/custo-funcionario";
import "@/components/data-table.css";
import "@/components/form.css";
import {
  REGIME,
  numeroDoTexto,
  numeroParaTexto as texto,
  lerEntradas,
  type BeneficioNaTela,
  type Comum,
  type TextoDasEntradas,
} from "./custo-comum";
import { RegrasDeRescisaoSecao, Rescisao } from "./CustoRescisao";
import "./custo-funcionario.css";

/**
 * Calculadora de custo do funcionário (ferramentas de RH, fase 1A). O salário
 * é digitado aqui e fica só aqui: a conta roda na tela, sem ir ao servidor,
 * à URL nem ao armazenamento do navegador. [F1A]
 *
 * À vista, só o salário e os benefícios; os adicionais ficam recolhidos, e o
 * total aparece ao lado, somando enquanto se digita. [U2]
 */
const GRUPO: Record<Grupo, string> = {
  remuneracao: "Remuneração",
  encargos: "Encargos",
  provisoes: "Provisões",
  beneficios: "Benefícios",
};
type Campo = { chave: keyof Entradas; rotulo: string };
const CAMPOS: Campo[] = [
  { chave: "salario", rotulo: "Salário bruto mensal" },
  { chave: "horaExtra", rotulo: "Hora extra (média mensal)" },
  { chave: "adicionalNoturno", rotulo: "Adicional noturno" },
  { chave: "insalubridadePericulosidade", rotulo: "Insalubridade / periculosidade" },
  { chave: "valeTransporte", rotulo: "Vale-transporte (valor pago)" },
  { chave: "valeRefeicao", rotulo: "Vale-refeição / alimentação" },
  { chave: "planoDeSaude", rotulo: "Plano de saúde" },
  { chave: "outrosBeneficios", rotulo: "Outros benefícios" },
];
const ADICIONAIS: (keyof Entradas)[] = ["horaExtra", "adicionalNoturno", "insalubridadePericulosidade"];
const BENEFICIOS: (keyof Entradas)[] = ["valeTransporte", "valeRefeicao", "planoDeSaude"];
const AJUDA_DO_CAMPO: Partial<Record<keyof Entradas, ChaveDeAjuda>> = {
  salario: "custo.salario",
  valeTransporte: "custo.vale_transporte",
  valeRefeicao: "custo.vale_refeicao",
  planoDeSaude: "custo.plano_de_saude",
};
const campo = (chave: keyof Entradas) => CAMPOS.find((c) => c.chave === chave) as Campo;

export function CustoFuncionarioPage() {
  const [aba, setAba] = useState<"calculadora" | "rescisao" | "tabelas">("calculadora");
  const [dados, setDados] = useState<Awaited<ReturnType<typeof fetchTabelasDeCusto>> | null>(null);
  const [regras, setRegras] = useState<Awaited<ReturnType<typeof fetchRegrasDeRescisao>> | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  /* Salário, pessoa e regime valem para a calculadora e para a rescisão; ficam só aqui, na memória da tela. */
  const [regime, setRegime] = useState("SIMPLES");
  const [texto, setTexto] = useState<TextoDasEntradas>(
    () => Object.fromEntries(CAMPOS.map((c) => [c.chave, ""])) as TextoDasEntradas,
  );
  const [outros, setOutros] = useState<BeneficioNaTela[]>([]);
  const [pessoas, setPessoas] = useState<EmployeeRow[]>([]);
  const [pessoaId, setPessoaId] = useState("");
  const comum: Comum = { pessoas, pessoaId, setPessoaId, regime, setRegime, texto, setTexto, outros, setOutros };

  const recarregar = useCallback(async () => {
    try {
      const [t, r] = await Promise.all([fetchTabelasDeCusto(), fetchRegrasDeRescisao()]);
      setDados(t);
      setRegras(r);
      setErro(null);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Falha ao carregar as tabelas.");
    }
  }, []);
  useEffect(() => {
    void recarregar();
  }, [recarregar]);
  /* O regime sai das tabelas vigentes, no estado comum: a rescisão usa o mesmo. Roda de novo quando as tabelas mudam. [U2] */
  useEffect(() => {
    if (dados) setRegime((atual) => regimeAutomatico(dados.tabelas, atual));
  }, [dados]);
  useEffect(() => {
    /* Com os desligados: a rescisão pré-preenche a data de quem já saiu. */
    fetchEmployees(true)
      .then(setPessoas)
      .catch(() => setPessoas([]));
  }, []);

  return (
    <div className="custo-pagina">
      <div className="custo-nao-imprime">
        <PageHeader
          title="Custo do funcionário"
          description="Estimativa do custo mensal e anual de um colaborador para a empresa."
        />
        <AprendaComoFazer tela={aba === "rescisao" ? "rescisao" : "custo"} />
        <div className="form-actions" role="tablist">
          <Button type="button" variant={aba === "calculadora" ? undefined : "secondary"} onClick={() => setAba("calculadora")}>
            Calculadora
          </Button>
          <Button type="button" variant={aba === "rescisao" ? undefined : "secondary"} onClick={() => setAba("rescisao")}>
            Rescisão
          </Button>
          <Button type="button" variant={aba === "tabelas" ? undefined : "secondary"} onClick={() => setAba("tabelas")}>
            Tabelas e regras
          </Button>
        </div>
      </div>
      {erro && (
        <p className="form-error" role="alert">
          {erro}
        </p>
      )}
      {dados && aba === "calculadora" && (
        <Calculadora tabelas={dados.tabelas} comum={comum} irParaTabelas={() => setAba("tabelas")} />
      )}
      {dados && regras && aba === "rescisao" && (
        <Rescisao tabelas={dados.tabelas} conjuntos={regras.regras} hoje={regras.hoje} comum={comum} />
      )}
      {dados && aba === "tabelas" && <Tabelas dados={dados} aoMudar={recarregar} />}
      {regras && aba === "tabelas" && <RegrasDeRescisaoSecao dados={regras} aoMudar={recarregar} />}
    </div>
  );
}

/** Campo em reais: aceita "2500" ou "2.500,00" e, ao sair, mostra "2.500,00". */
function CampoReais(props: {
  rotulo: string;
  valor: string;
  aoMudar: (v: string) => void;
  destaque?: boolean;
  invalido?: boolean;
  ajuda?: ChaveDeAjuda;
}) {
  const ajuda = useAjuda(props.ajuda);
  return (
    <label className={`form-field${props.destaque ? " custo-campo-destaque" : ""}`}>
      <RotuloDoCampo ajuda={ajuda}>{props.rotulo}</RotuloDoCampo>
      <span className={`custo-reais${props.invalido ? " custo-reais-invalido" : ""}`}>
        <span aria-hidden="true">R$</span>
        <input
          inputMode="decimal"
          autoComplete="off"
          placeholder="0,00"
          value={props.valor}
          {...ajuda.campo}
          aria-invalid={props.invalido || undefined}
          onChange={(e) => props.aoMudar(e.target.value)}
          onBlur={(e) => props.aoMudar(reaisNoCampo(e.target.value))}
        />
      </span>
    </label>
  );
}

function NomeDoBeneficio({ valor, aoMudar }: { valor: string; aoMudar: (v: string) => void }) {
  const ajuda = useAjuda("custo.outro_beneficio");
  return (
    <label className="form-field">
      <RotuloDoCampo ajuda={ajuda}>Nome do benefício</RotuloDoCampo>
      <input value={valor} maxLength={60} placeholder="Ex.: auxílio-creche" {...ajuda.campo} onChange={(e) => aoMudar(e.target.value)} />
    </label>
  );
}

function Calculadora({ tabelas, comum, irParaTabelas }: { tabelas: TabelaDeCusto[]; comum: Comum; irParaTabelas: () => void }) {
  const { pessoas, pessoaId, setPessoaId, regime, setRegime, texto, setTexto, outros, setOutros } = comum;
  const ajudaColaborador = useAjuda("custo.colaborador");
  const ajudaRegime = useAjuda("custo.regime");
  const [dependentes, setDependentes] = useState<number | null>(null);
  /* Na tela estreita, o resumo preso ao rodapé mostra só o total até abrir. */
  const [detalhes, setDetalhes] = useState(false);
  useEffect(() => {
    setDependentes(null);
    if (!pessoaId) return;
    let cancelado = false;
    fetchDadosDaFolha(pessoaId)
      .then((d) => {
        if (!cancelado) setDependentes(d.dados?.dependents ?? null);
      })
      .catch(() => undefined);
    return () => {
      cancelado = true;
    };
  }, [pessoaId]);

  const pessoa = pessoas.find((p) => p.id === pessoaId) ?? null;
  const vigentes = regimesVigentes(tabelas);
  const tabela = tabelas.find((t) => t.regime === regime && t.vigente) ?? null;
  const falta = tabela ? faltaNaTabela(tabela.aliquotas) : [];
  const entradas = useMemo(() => lerEntradas(texto, outros, CAMPOS), [texto, outros]);
  const resultado =
    tabela && falta.length === 0 && entradas.valores && entradas.valores.salario > 0
      ? calcularCusto(entradas.valores, tabela.aliquotas, entradas.outros)
      : null;
  const adicionaisPreenchidos = ADICIONAIS.filter((k) => (centavosDoTexto(texto[k]) ?? 1) > 0).length;
  const invalido = (chave: keyof Entradas) => entradas.invalidos.campos.includes(chave);
  const mudar = (chave: keyof Entradas) => (v: string) => setTexto((t) => ({ ...t, [chave]: v }));

  function acrescentar() {
    setOutros((xs) => [...xs, { id: (xs.reduce((m, x) => Math.max(m, x.id), 0) || 0) + 1, nome: "", valor: "" }]);
  }

  return (
    <>
      <div className="custo-layout">
        <section className="form-section custo-nao-imprime custo-entrada">
          <h2>Dados</h2>
          <div className="custo-grid">
            <label className="form-field">
              <RotuloDoCampo ajuda={ajudaColaborador}>Colaborador (opcional)</RotuloDoCampo>
              <select value={pessoaId} {...ajudaColaborador.campo} onChange={(e) => setPessoaId(e.target.value)}>
                <option value="">— sem colaborador —</option>
                {pessoas.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.user.name}
                    {p.dismissedAt ? " (desligado)" : ""}
                  </option>
                ))}
              </select>
            </label>
            <CampoReais
              rotulo={campo("salario").rotulo}
              valor={texto.salario}
              aoMudar={mudar("salario")}
              destaque
              invalido={invalido("salario")}
              ajuda={AJUDA_DO_CAMPO.salario}
            />
          </div>
          {pessoa && (
            <p className="muted">
              {pessoa.jobRole?.name ?? "Sem função"} · {pessoa.establishment?.name ?? "Sem filial"}
              {pessoa.admittedAt ? ` · admissão ${pessoa.admittedAt.slice(0, 10).split("-").reverse().join("/")}` : ""}
              {dependentes !== null ? ` · ${dependentes} dependente(s)` : ""}
            </p>
          )}
          {vigentes.length > 1 ? (
            <label className="form-field custo-regime">
              <RotuloDoCampo ajuda={ajudaRegime}>Regime tributário da empresa</RotuloDoCampo>
              <select value={regime} {...ajudaRegime.campo} onChange={(e) => setRegime(e.target.value)}>
                {vigentes.map((v) => (
                  <option key={v} value={v}>
                    {REGIME[v] ?? v}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            tabela && (
              <p className="muted custo-regime">
                Regime: {REGIME[tabela.regime]} · tabela {tabela.nome}
              </p>
            )
          )}

          <h3 className="custo-subtitulo">Benefícios</h3>
          <div className="custo-grid">
            {BENEFICIOS.map((k) => (
              <CampoReais key={k} rotulo={campo(k).rotulo} valor={texto[k]} aoMudar={mudar(k)} invalido={invalido(k)} ajuda={AJUDA_DO_CAMPO[k]} />
            ))}
          </div>
          {outros.length > 0 && (
            <ul className="custo-outros">
              {outros.map((o, i) => (
                <li key={o.id} className="custo-outro">
                  <NomeDoBeneficio
                    valor={o.nome}
                    aoMudar={(v) => setOutros((xs) => xs.map((x) => (x.id === o.id ? { ...x, nome: v } : x)))}
                  />
                  <CampoReais
                    rotulo="Valor mensal"
                    valor={o.valor}
                    invalido={entradas.invalidos.outros.includes(o.id)}
                    aoMudar={(v) => setOutros((xs) => xs.map((x) => (x.id === o.id ? { ...x, valor: v } : x)))}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="compact"
                    className="custo-outro-remover"
                    aria-label={`Remover ${o.nome.trim() || `benefício ${i + 1}`}`}
                    onClick={() => setOutros((xs) => xs.filter((x) => x.id !== o.id))}
                  >
                    Remover
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <div className="form-actions">
            <Button type="button" variant="secondary" onClick={acrescentar}>
              + Adicionar benefício
            </Button>
          </div>

          <details className="custo-adicionais">
            <summary aria-label="Adicionais de remuneração">
              Adicionais de remuneração <AjudaSolta chave="custo.adicionais" rotulo="Adicionais de remuneração" />
              <span className="muted">
                {" "}
                (hora extra, noturno, insalubridade){adicionaisPreenchidos ? ` · ${adicionaisPreenchidos} preenchido(s)` : ""}
              </span>
            </summary>
            <p className="muted">Entram na base dos encargos e das provisões.</p>
            <div className="custo-grid">
              {ADICIONAIS.map((k) => (
                <CampoReais key={k} rotulo={campo(k).rotulo} valor={texto[k]} aoMudar={mudar(k)} invalido={invalido(k)} />
              ))}
            </div>
          </details>

          {entradas.invalidos.rotulos.length > 0 && (
            <p className="form-error" role="alert">
              Valor inválido em {entradas.invalidos.rotulos.join(", ")}. Use o formato 1.234,56.
            </p>
          )}
        </section>

        <aside className={`custo-resumo custo-nao-imprime${detalhes ? " custo-resumo-aberto" : ""}`} aria-label="Resumo do custo">
          {!tabela ? (
            <div className="custo-sem-tabela">
              <strong>Para calcular, cadastre a tabela de alíquotas</strong>
              <p className="muted">
                A conta usa a tabela de {REGIME[regime]} que a empresa informa; o portal não traz alíquota pronta.
              </p>
              <Button type="button" onClick={irParaTabelas}>
                Abrir Tabelas e regras
              </Button>
            </div>
          ) : falta.length > 0 ? (
            <div className="custo-sem-tabela">
              <strong>A tabela {tabela.nome} está incompleta</strong>
              <p className="muted">Falta {falta.join(", ")}.</p>
              <Button type="button" onClick={irParaTabelas}>
                Abrir Tabelas e regras
              </Button>
            </div>
          ) : (
            <>
              <div className="custo-resumo-topo">
                <div>
                  <p className="custo-resumo-rotulo">Custo mensal</p>
                  <p className="custo-resumo-total" aria-live="polite">
                    {resultado ? reais(resultado.mensal) : "—"}
                  </p>
                </div>
                {resultado && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="compact"
                    className="custo-resumo-alternar"
                    aria-expanded={detalhes}
                    onClick={() => setDetalhes((d) => !d)}
                  >
                    {detalhes ? "Ocultar detalhes" : "Ver detalhes"}
                  </Button>
                )}
              </div>
              {!resultado && (
                <p className="muted">
                  {entradas.invalidos.rotulos.length > 0
                    ? "Corrija o valor marcado para ver o custo."
                    : "Digite o salário para ver o custo."}
                </p>
              )}
              {resultado && (
                <div className="custo-resumo-mais">
                  <dl className="custo-resumo-numeros">
                    <div>
                      <dt>Anual (12 meses)</dt>
                      <dd>{reais(resultado.anual)}</dd>
                    </div>
                    <div>
                      <dt>Sobre o salário</dt>
                      <dd>{resultado.multiplicador.replace(".", ",")}×</dd>
                    </div>
                  </dl>
                  <ul className="custo-resumo-grupos">
                    {(Object.keys(GRUPO) as Grupo[]).map((g) =>
                      resultado.linhas.some((l) => l.grupo === g) ? (
                        <li key={g}>
                          <details>
                            <summary>
                              <span>{GRUPO[g]}</span>
                              <span>{reais(resultado.porGrupo[g])}</span>
                            </summary>
                            <ul>
                              {resultado.linhas
                                .map((l, i) => ({ l, i }))
                                .filter(({ l }) => l.grupo === g)
                                .map(({ l, i }) => (
                                  <li key={i}>
                                    <span>{l.nome}</span>
                                    <span>{reais(l.centavos)}</span>
                                  </li>
                                ))}
                            </ul>
                          </details>
                        </li>
                      ) : null,
                    )}
                  </ul>
                  <div className="form-actions">
                    <Button type="button" variant="secondary" onClick={() => window.print()}>
                      Imprimir
                    </Button>
                  </div>
                </div>
              )}
              <p className="custo-resumo-aviso custo-resumo-mais">
                {AVISO_DE_APOIO} {AVISO_A_VALIDAR} Tabela usada: {tabela.nome} ({REGIME[tabela.regime]}, desde{" "}
                {tabela.vale_desde.split("-").reverse().join("/")}).
              </p>
            </>
          )}
        </aside>
      </div>

      {resultado && tabela && (
        <section className="form-section custo-so-imprime">
          <h1>Custo do funcionário — estimativa</h1>
          {pessoa && (
            <p>
              {pessoa.user.name} · {pessoa.jobRole?.name ?? "Sem função"} · {pessoa.establishment?.name ?? "Sem filial"}
            </p>
          )}
          <h2>Resultado</h2>
          <p className="custo-aviso" role="note">
            {AVISO_DE_APOIO} {AVISO_A_VALIDAR} Tabela usada: {tabela.nome} ({REGIME[tabela.regime]}, desde{" "}
            {tabela.vale_desde.split("-").reverse().join("/")}).
          </p>
          <div className="data-table-wrap">
            <table className="data-table">
              <tbody>
                {(Object.keys(GRUPO) as Grupo[]).map((g) =>
                  resultado.linhas.some((l) => l.grupo === g) ? (
                    <GrupoDeLinhas key={g} grupo={g} resultado={resultado} />
                  ) : null,
                )}
                <tr className="custo-total">
                  <th>Custo mensal total</th>
                  <td>{reais(resultado.mensal)}</td>
                </tr>
                <tr className="custo-total">
                  <th>Custo anual (12 meses)</th>
                  <td>{reais(resultado.anual)}</td>
                </tr>
                <tr>
                  <th>Multiplicador sobre o salário</th>
                  <td>{resultado.multiplicador.replace(".", ",")}×</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}

function GrupoDeLinhas({ grupo, resultado }: { grupo: Grupo; resultado: ReturnType<typeof calcularCusto> }) {
  return (
    <>
      <tr>
        <th colSpan={2}>{GRUPO[grupo]}</th>
      </tr>
      {resultado.linhas
        .map((l, i) => ({ l, i }))
        .filter(({ l }) => l.grupo === grupo)
        .map(({ l, i }) => (
          <tr key={i}>
            <td>{l.nome}</td>
            <td>{reais(l.centavos)}</td>
          </tr>
        ))}
      <tr>
        <th>Subtotal {GRUPO[grupo].toLowerCase()}</th>
        <td>{reais(resultado.porGrupo[grupo])}</td>
      </tr>
    </>
  );
}


function Tabelas({
  dados,
  aoMudar,
}: {
  dados: Awaited<ReturnType<typeof fetchTabelasDeCusto>>;
  aoMudar: () => Promise<void>;
}) {
  const { canWrite } = useModuleAccess("ferramenta_custo");
  const ajudaRegime = useAjuda("custo.tabela_regime");
  const ajudaValeDesde = useAjuda("custo.tabela_vale_desde");
  const [nova, setNova] = useState({ nome: "", regime: "SIMPLES", vale_desde: dados.hoje });
  const [editando, setEditando] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  async function criar() {
    setErro(null);
    try {
      const { tabela } = await criarTabelaDeCusto(nova);
      setNova({ nome: "", regime: nova.regime, vale_desde: dados.hoje });
      await aoMudar();
      setEditando(tabela.id);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Falha ao criar.");
    }
  }

  async function apagar(t: TabelaDeCusto) {
    if (!window.confirm(`Apagar a tabela ${t.nome}?`)) return;
    setErro(null);
    try {
      await apagarTabelaDeCusto(t.id);
      await aoMudar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Falha ao apagar.");
    }
  }

  return (
    <section className="form-section">
      <h2>Tabelas de alíquotas</h2>
      <p className="custo-aviso" role="note">
        {AVISO_A_VALIDAR} Os valores são informados pela empresa; o portal não traz alíquota pronta. Vale, em cada
        regime, a tabela de data mais recente até hoje ({dados.hoje.split("-").reverse().join("/")}).
      </p>
      {erro && (
        <p className="form-error" role="alert">
          {erro}
        </p>
      )}
      {canWrite && (
        <div className="custo-grid">
          <label className="form-field">
            Nome
            <input value={nova.nome} onChange={(e) => setNova({ ...nova, nome: e.target.value })} maxLength={120} />
          </label>
          <label className="form-field">
            <RotuloDoCampo ajuda={ajudaRegime}>Regime</RotuloDoCampo>
            <select value={nova.regime} {...ajudaRegime.campo} onChange={(e) => setNova({ ...nova, regime: e.target.value })}>
              {Object.entries(REGIME).map(([v, r]) => (
                <option key={v} value={v}>
                  {r}
                </option>
              ))}
            </select>
          </label>
          <label className="form-field">
            <RotuloDoCampo ajuda={ajudaValeDesde}>Vale a partir de</RotuloDoCampo>
            <input
              type="date"
              value={nova.vale_desde}
              {...ajudaValeDesde.campo}
              onChange={(e) => setNova({ ...nova, vale_desde: e.target.value })}
            />
          </label>
          <div className="form-actions">
            <Button type="button" disabled={!nova.nome.trim()} onClick={criar}>
              Criar tabela vazia
            </Button>
          </div>
        </div>
      )}
      {dados.tabelas.length === 0 ? (
        <p className="muted">Nenhuma tabela cadastrada.</p>
      ) : (
        <div className="data-table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Tabela</th>
                <th>Regime</th>
                <th>Vale desde</th>
                <th>Situação</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {dados.tabelas.map((t) => (
                <tr key={t.id}>
                  <td>{t.nome}</td>
                  <td>{REGIME[t.regime]}</td>
                  <td>{t.vale_desde.split("-").reverse().join("/")}</td>
                  <td>
                    {t.vigente ? "Vigente" : t.vale_desde > dados.hoje ? "Futura" : "Anterior"}
                    {faltaNaTabela(t.aliquotas).length > 0 ? " · incompleta" : ""}
                  </td>
                  <td>
                    {canWrite && (
                      <div className="form-actions">
                        <Button type="button" variant="secondary" onClick={() => setEditando(editando === t.id ? null : t.id)}>
                          {editando === t.id ? "Fechar" : "Editar"}
                        </Button>
                        <Button type="button" variant="secondary" onClick={() => apagar(t)}>
                          Apagar
                        </Button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editando && dados.tabelas.some((t) => t.id === editando) && (
        <EditorDeAliquotas
          key={editando}
          tabela={dados.tabelas.find((t) => t.id === editando)!}
          aoSalvar={async () => {
            await aoMudar();
          }}
        />
      )}
    </section>
  );
}

function EditorDeAliquotas({ tabela, aoSalvar }: { tabela: TabelaDeCusto; aoSalvar: () => Promise<void> }) {
  const a = tabela.aliquotas;
  const [encargos, setEncargos] = useState(a.encargos.map((e) => ({ nome: e.nome, percentual: texto(e.percentual) })));
  const [fgts, setFgts] = useState(texto(a.fgtsPercentual));
  const [decimo, setDecimo] = useState(texto(a.provisoes.decimoTerceiroFracao));
  const [ferias, setFerias] = useState(texto(a.provisoes.feriasFracao));
  const [terco, setTerco] = useState(texto(a.provisoes.tercoFeriasFracao));
  const [sobreProvisoes, setSobreProvisoes] = useState(a.provisoes.encargosSobreProvisoes);
  const [vt, setVt] = useState(texto(a.valeTransporteDescontoPercentual));
  const [mensagem, setMensagem] = useState<string | null>(null);
  const ajudaFgts = useAjuda("custo.fgts");
  const ajudaDecimo = useAjuda("custo.decimo_terceiro");
  const ajudaFerias = useAjuda("custo.ferias");
  const ajudaTerco = useAjuda("custo.terco_ferias");
  const ajudaVt = useAjuda("custo.desconto_vt");
  const ajudaSobre = useAjuda("custo.sobre_provisoes");

  async function salvar() {
    setMensagem(null);
    const campos: [string, string][] = [
      ["FGTS", fgts],
      ["fração do 13º", decimo],
      ["fração de férias", ferias],
      ["fração do terço", terco],
      ["desconto do vale-transporte", vt],
      ...encargos.map((e) => [`percentual de ${e.nome || "encargo"}`, e.percentual] as [string, string]),
    ];
    const invalido = campos.find(([, v]) => numeroDoTexto(v) === undefined);
    if (invalido) {
      setMensagem(`Valor inválido em ${invalido[0]}. Use 8 ou 8,5; nas frações, também 1/12.`);
      return;
    }
    const n = (v: string) => numeroDoTexto(v) as number | null;
    const aliquotas: Aliquotas = {
      versao: 1,
      encargos: encargos.map((e) => ({ nome: e.nome, percentual: n(e.percentual) })),
      fgtsPercentual: n(fgts),
      provisoes: {
        decimoTerceiroFracao: n(decimo),
        feriasFracao: n(ferias),
        tercoFeriasFracao: n(terco),
        encargosSobreProvisoes: sobreProvisoes,
      },
      valeTransporteDescontoPercentual: n(vt),
    };
    try {
      await atualizarTabelaDeCusto(tabela.id, { aliquotas });
      await aoSalvar();
      setMensagem("Tabela salva.");
    } catch (e) {
      setMensagem(e instanceof Error ? e.message : "Falha ao salvar.");
    }
  }

  return (
    <div className="form-section">
      <h3>Alíquotas de {tabela.nome}</h3>
      <p className="muted">Percentuais de 0 a 100. Frações de 0 a 1, como 0,0833 ou 1/12.</p>
      <h4 aria-label="Encargos sobre a remuneração">
        Encargos sobre a remuneração <AjudaSolta chave="custo.encargo" rotulo="Encargos sobre a remuneração" />
      </h4>
      {encargos.map((e, i) => (
        <div key={i} className="custo-grid">
          <label className="form-field">
            Nome
            <input
              value={e.nome}
              maxLength={80}
              onChange={(ev) => setEncargos((l) => l.map((x, j) => (j === i ? { ...x, nome: ev.target.value } : x)))}
            />
          </label>
          <label className="form-field">
            Percentual (%)
            <input
              inputMode="decimal"
              value={e.percentual}
              onChange={(ev) => setEncargos((l) => l.map((x, j) => (j === i ? { ...x, percentual: ev.target.value } : x)))}
            />
          </label>
          <div className="form-actions">
            <Button type="button" variant="secondary" onClick={() => setEncargos((l) => l.filter((_, j) => j !== i))}>
              Remover
            </Button>
          </div>
        </div>
      ))}
      <div className="form-actions">
        <Button
          type="button"
          variant="secondary"
          disabled={encargos.length >= 30}
          onClick={() => setEncargos((l) => [...l, { nome: "", percentual: "" }])}
        >
          Adicionar encargo
        </Button>
      </div>
      <div className="custo-grid">
        <label className="form-field">
          <RotuloDoCampo ajuda={ajudaFgts}>FGTS (%)</RotuloDoCampo>
          <input inputMode="decimal" value={fgts} {...ajudaFgts.campo} onChange={(e) => setFgts(e.target.value)} />
        </label>
        <label className="form-field">
          <RotuloDoCampo ajuda={ajudaDecimo}>Fração do 13º por mês</RotuloDoCampo>
          <input value={decimo} {...ajudaDecimo.campo} onChange={(e) => setDecimo(e.target.value)} />
        </label>
        <label className="form-field">
          <RotuloDoCampo ajuda={ajudaFerias}>Fração de férias por mês</RotuloDoCampo>
          <input value={ferias} {...ajudaFerias.campo} onChange={(e) => setFerias(e.target.value)} />
        </label>
        <label className="form-field">
          <RotuloDoCampo ajuda={ajudaTerco}>Fração do terço sobre as férias</RotuloDoCampo>
          <input value={terco} {...ajudaTerco.campo} onChange={(e) => setTerco(e.target.value)} />
        </label>
        <label className="form-field">
          <RotuloDoCampo ajuda={ajudaVt}>Desconto do vale-transporte (% do salário)</RotuloDoCampo>
          <input inputMode="decimal" value={vt} {...ajudaVt.campo} onChange={(e) => setVt(e.target.value)} />
        </label>
        <label className="form-field" style={{ flexDirection: "row", alignItems: "center", gap: "0.4rem" }}>
          <input type="checkbox" checked={sobreProvisoes} {...ajudaSobre.campo} onChange={(e) => setSobreProvisoes(e.target.checked)} />
          <RotuloDoCampo ajuda={ajudaSobre}>Encargos e FGTS também sobre as provisões</RotuloDoCampo>
        </label>
      </div>
      {mensagem && <p role="status">{mensagem}</p>}
      <div className="form-actions">
        <Button type="button" onClick={salvar}>
          Salvar alíquotas
        </Button>
      </div>
    </div>
  );
}
