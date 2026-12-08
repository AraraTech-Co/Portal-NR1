import { useEffect, useState } from "react";
import {
  apagarRegrasDeRescisao,
  atualizarRegrasDeRescisao,
  criarRegrasDeRescisao,
  type ConjuntoDeRegras,
  type TabelaDeCusto,
} from "@/api/ferramenta-custo";
import { Button } from "@/components/Button";
import { RotuloDoCampo, useAjuda, type Ajuda } from "@/components/Ajuda";
import type { ChaveDeAjuda } from "@/lib/ajuda";
import { juntarIds } from "@/lib/ajuda/balao";
import { useModuleAccess } from "@/lib/module-access";
import { AVISO_DE_APOIO, centavosDoTexto, reais } from "@/lib/custo-funcionario";
import {
  AVISO_CALENDARIO,
  AVISO_FGTS_ESTIMADO,
  AVISO_REGRAS_A_VALIDAR,
  AVISO_RESCISAO,
  AVISO_RESULTADO_A_VALIDAR,
  MAX_PERIODOS_VENCIDOS,
  calcularRescisao,
  faltaNaTabelaParaRescisao,
  faltaNasRegras,
  ultimoPeriodoCompletoEm,
  type RegrasDeRescisao,
  type ResultadoRescisao,
  type TipoDeDesligamento,
} from "@/lib/rescisao";
import { REGIME, dataBr, numeroDoTexto, numeroParaTexto, type Comum } from "./custo-comum";

/**
 * Simulação de rescisão (ferramentas de RH, fase 1A-2). O salário, o saldo
 * do FGTS, os períodos vencidos e o resultado ficam só nesta tela: a conta
 * roda aqui, sem ir ao servidor, à URL nem ao armazenamento do navegador.
 * Valem as regras e a tabela de alíquotas vigentes hoje. [F1A-2]
 */
export function Rescisao({
  tabelas,
  conjuntos,
  hoje,
  comum,
}: {
  tabelas: TabelaDeCusto[];
  conjuntos: ConjuntoDeRegras[];
  hoje: string;
  comum: Comum;
}) {
  const { pessoas, pessoaId, setPessoaId, regime, setRegime, texto, setTexto } = comum;
  const pessoa = pessoas.find((p) => p.id === pessoaId) ?? null;
  const [admissao, setAdmissao] = useState("");
  const [desligamento, setDesligamento] = useState(hoje);
  const [tipo, setTipo] = useState("");
  const [avisoIndenizado, setAvisoIndenizado] = useState(true);
  const [periodos, setPeriodos] = useState(0);
  const [saldoTexto, setSaldoTexto] = useState("");
  const [estimar, setEstimar] = useState(false);
  const ajuda = {
    colaborador: useAjuda("rescisao.colaborador"),
    salario: useAjuda("rescisao.salario"),
    admissao: useAjuda("rescisao.admissao"),
    desligamento: useAjuda("rescisao.desligamento"),
    tipo: useAjuda("rescisao.tipo"),
    ferias: useAjuda("rescisao.ferias_vencidas"),
    saldo: useAjuda("rescisao.saldo_fgts"),
    aviso: useAjuda("rescisao.aviso_indenizado"),
    estimar: useAjuda("rescisao.estimar_fgts"),
  };

  useEffect(() => {
    setAdmissao(pessoa?.admittedAt ? pessoa.admittedAt.slice(0, 10) : "");
    setDesligamento(pessoa?.dismissedAt ? pessoa.dismissedAt.slice(0, 10) : hoje);
  }, [pessoa?.id, pessoa?.admittedAt, pessoa?.dismissedAt, hoje]);

  const conjunto = conjuntos.find((c) => c.vigente) ?? null;
  const tabela = tabelas.find((t) => t.regime === regime && t.vigente) ?? null;
  const tipos = conjunto?.regras.tipos ?? [];
  useEffect(() => {
    if (!tipos.some((t) => t.chave === tipo)) setTipo(tipos[0]?.chave ?? "");
  }, [tipos, tipo]);

  const salario = centavosDoTexto(texto.salario);
  const saldoFgts = estimar ? null : centavosDoTexto(saldoTexto);
  const falta =
    conjunto && tabela ? [...faltaNasRegras(conjunto.regras, tipo), ...faltaNaTabelaParaRescisao(tabela.aliquotas, estimar)] : [];
  let resultado: ResultadoRescisao | null = null;
  let motivo: string | null = null;
  if (conjunto && tabela && falta.length === 0 && salario !== null && salario > 0 && (estimar || saldoFgts !== null)) {
    if (!admissao || !desligamento) motivo = "Informe a admissão e o desligamento.";
    else {
      try {
        resultado = calcularRescisao(
          { salario, admissao, desligamento, tipo, avisoIndenizado, periodosVencidos: periodos, saldoFgts },
          conjunto.regras,
          tabela.aliquotas,
        );
      } catch (e) {
        motivo = e instanceof Error ? e.message : "Não foi possível calcular.";
      }
    }
  }
  const tipoEscolhido = tipos.find((t) => t.chave === tipo) ?? null;
  const periodoCompleto = admissao && desligamento ? ultimoPeriodoCompletoEm(admissao, desligamento) : null;

  return (
    <>
      <section className="form-section custo-nao-imprime">
        <h2>Dados do desligamento</h2>
        <div className="custo-grid">
          <label className="form-field">
            <RotuloDoCampo ajuda={ajuda.colaborador}>Colaborador (opcional)</RotuloDoCampo>
            <select value={pessoaId} {...ajuda.colaborador.campo} onChange={(e) => setPessoaId(e.target.value)}>
              <option value="">— sem colaborador —</option>
              {pessoas.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.user.name}
                  {p.dismissedAt ? " (desligado)" : ""}
                </option>
              ))}
            </select>
          </label>
          <label className="form-field">
            Regime tributário da empresa
            <select value={regime} onChange={(e) => setRegime(e.target.value)}>
              {Object.entries(REGIME).map(([v, r]) => (
                <option key={v} value={v}>
                  {r}
                </option>
              ))}
            </select>
          </label>
          <label className="form-field">
            <RotuloDoCampo ajuda={ajuda.salario}>Salário bruto mensal</RotuloDoCampo>
            <input
              {...ajuda.salario.campo}
              inputMode="decimal"
              autoComplete="off"
              placeholder="0,00"
              value={texto.salario}
              onChange={(e) => setTexto((t) => ({ ...t, salario: e.target.value }))}
            />
          </label>
          <label className="form-field">
            <RotuloDoCampo ajuda={ajuda.admissao}>Admissão</RotuloDoCampo>
            <input type="date" {...ajuda.admissao.campo} value={admissao} onChange={(e) => setAdmissao(e.target.value)} />
          </label>
          <label className="form-field">
            <RotuloDoCampo ajuda={ajuda.desligamento}>Desligamento</RotuloDoCampo>
            <input type="date" {...ajuda.desligamento.campo} value={desligamento} onChange={(e) => setDesligamento(e.target.value)} />
          </label>
          <label className="form-field">
            <RotuloDoCampo ajuda={ajuda.tipo}>Tipo de desligamento</RotuloDoCampo>
            <select value={tipo} {...ajuda.tipo.campo} onChange={(e) => setTipo(e.target.value)} disabled={tipos.length === 0}>
              {tipos.length === 0 && <option value="">— nenhum tipo cadastrado —</option>}
              {tipos.map((t) => (
                <option key={t.chave} value={t.chave}>
                  {t.nome}
                </option>
              ))}
            </select>
          </label>
          <label className="form-field">
            <RotuloDoCampo ajuda={ajuda.ferias}>Férias vencidas não gozadas (períodos)</RotuloDoCampo>
            <select
              value={periodos}
              onChange={(e) => setPeriodos(Number(e.target.value))}
              aria-labelledby={ajuda.ferias.idDoRotulo}
              aria-describedby={juntarIds(ajuda.ferias.idDoTexto, periodoCompleto && "rescisao-periodo-completo")}
            >
              {Array.from({ length: MAX_PERIODOS_VENCIDOS + 1 }, (_, i) => (
                <option key={i} value={i}>
                  {i}
                </option>
              ))}
            </select>
            {periodoCompleto && (
              <span id="rescisao-periodo-completo" className="form-hint is-warning" role="note">
                Período aquisitivo completo em {dataBr(periodoCompleto)}: se não foi gozado, informe-o em férias vencidas.
              </span>
            )}
          </label>
          <label className="form-field">
            <RotuloDoCampo ajuda={ajuda.saldo}>Saldo do FGTS para fins rescisórios</RotuloDoCampo>
            <input
              {...ajuda.saldo.campo}
              inputMode="decimal"
              autoComplete="off"
              placeholder="0,00"
              value={saldoTexto}
              disabled={estimar}
              onChange={(e) => setSaldoTexto(e.target.value)}
            />
          </label>
          <label className="form-field custo-marcar">
            <input
              type="checkbox"
              {...ajuda.aviso.campo}
              checked={avisoIndenizado}
              onChange={(e) => setAvisoIndenizado(e.target.checked)}
            />
            <RotuloDoCampo ajuda={ajuda.aviso}>Aviso prévio indenizado</RotuloDoCampo>
          </label>
          <label className="form-field custo-marcar">
            <input type="checkbox" {...ajuda.estimar.campo} checked={estimar} onChange={(e) => setEstimar(e.target.checked)} />
            <RotuloDoCampo ajuda={ajuda.estimar}>Estimar o saldo do FGTS pela tabela</RotuloDoCampo>
          </label>
        </div>
        {salario === null && (
          <p className="form-error" role="alert">
            Valor inválido em Salário. Use o formato 1.234,56.
          </p>
        )}
        {!estimar && saldoFgts === null && (
          <p className="form-error" role="alert">
            Valor inválido em Saldo do FGTS. Use o formato 1.234,56.
          </p>
        )}
      </section>

      {!conjunto && (
        <p className="custo-aviso" role="note">
          Cadastre as regras de rescisão em "Tabelas e regras" para simular.
        </p>
      )}
      {!tabela && (
        <p className="custo-aviso" role="note">
          Cadastre a tabela de alíquotas de {REGIME[regime]} em "Tabelas e regras": as frações de 13º, férias e terço vêm
          dela.
        </p>
      )}
      {falta.length > 0 && (
        <p className="custo-aviso" role="note">
          Falta preencher: {falta.join(", ")}.
        </p>
      )}
      {motivo && (
        <p className="form-error" role="alert">
          {motivo}
        </p>
      )}

      {resultado && conjunto && tabela && tipoEscolhido && (
        <section className="form-section">
          <div className="custo-so-imprime">
            <h1>Simulação de rescisão — estimativa</h1>
            {pessoa && <p>{pessoa.user.name}</p>}
          </div>
          <h2>Resultado</h2>
          <p className="custo-aviso" role="note">
            {AVISO_DE_APOIO} {AVISO_RESULTADO_A_VALIDAR} {AVISO_RESCISAO}
          </p>
          <p className="muted">
            Regras: {conjunto.nome} (desde {dataBr(conjunto.vale_desde)}) · Tabela de alíquotas: {tabela.nome} (
            {REGIME[tabela.regime]}, desde {dataBr(tabela.vale_desde)}).
          </p>
          <p className="muted">
            {tipoEscolhido.nome} · admissão {dataBr(admissao)} · desligamento {dataBr(desligamento)} ·{" "}
            {resultado.anosCompletos} {resultado.anosCompletos === 1 ? "ano completo" : "anos completos"} ·{" "}
            {resultado.diasDeAviso} dias de aviso
            {resultado.dataFinal !== desligamento ? ` · projeção até ${dataBr(resultado.dataFinal)}` : ""}.
          </p>
          <p className="muted">
            Saldo do FGTS considerado: {reais(resultado.saldoFgts.centavos)}
            {resultado.saldoFgts.estimado ? ` (${AVISO_FGTS_ESTIMADO})` : "."}
          </p>
          <div className="data-table-wrap">
            <table className="data-table">
              <tbody>
                {resultado.linhas.map((l) => (
                  <tr key={l.nome}>
                    <td>
                      {l.nome}
                      {l.nota ? ` — ${l.nota}` : ""}
                    </td>
                    <td>{reais(l.centavos)}</td>
                  </tr>
                ))}
                <tr className="custo-total">
                  <th>Total estimado da rescisão</th>
                  <td>{reais(resultado.total)}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className="muted">{AVISO_CALENDARIO}</p>
          <div className="form-actions custo-nao-imprime">
            <Button type="button" onClick={() => window.print()}>
              Imprimir
            </Button>
          </div>
        </section>
      )}
    </>
  );
}

/** Inteiro sem sinal; vazio → null; inválido → undefined. */
function inteiroDoTexto(t: string): number | null | undefined {
  const v = t.trim();
  if (v === "") return null;
  return /^\d+$/.test(v) ? Number(v) : undefined;
}
const inteiroParaTexto = (n: number | null) => (n === null ? "" : String(n));

/** Seção da aba "Tabelas e regras": as regras de rescisão, com a marca A VALIDAR. */
export function RegrasDeRescisaoSecao({
  dados,
  aoMudar,
}: {
  dados: { hoje: string; regras: ConjuntoDeRegras[] };
  aoMudar: () => Promise<void>;
}) {
  const { canWrite } = useModuleAccess("ferramenta_custo");
  const [nova, setNova] = useState({ nome: "", vale_desde: dados.hoje });
  const [editando, setEditando] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  async function criar() {
    setErro(null);
    try {
      const { regras } = await criarRegrasDeRescisao(nova);
      setNova({ nome: "", vale_desde: dados.hoje });
      await aoMudar();
      setEditando(regras.id);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Falha ao criar.");
    }
  }

  async function apagar(c: ConjuntoDeRegras) {
    if (!window.confirm(`Apagar as regras ${c.nome}?`)) return;
    setErro(null);
    try {
      await apagarRegrasDeRescisao(c.id);
      await aoMudar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Falha ao apagar.");
    }
  }

  const emEdicao = dados.regras.find((c) => c.id === editando) ?? null;

  return (
    <section className="form-section">
      <h2>Regras de rescisão</h2>
      <p className="custo-aviso" role="note">
        {AVISO_REGRAS_A_VALIDAR} Os dias, frações e multas são informados pela empresa; o portal não traz regra pronta. Vale o
        conjunto de data mais recente até hoje ({dataBr(dados.hoje)}).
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
            Vale a partir de
            <input type="date" value={nova.vale_desde} onChange={(e) => setNova({ ...nova, vale_desde: e.target.value })} />
          </label>
          <div className="form-actions">
            <Button type="button" disabled={!nova.nome.trim()} onClick={criar}>
              Criar regras vazias
            </Button>
          </div>
        </div>
      )}
      {dados.regras.length === 0 ? (
        <p className="muted">Nenhuma regra de rescisão cadastrada.</p>
      ) : (
        <div className="data-table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Regras</th>
                <th>Vale desde</th>
                <th>Tipos</th>
                <th>Situação</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {dados.regras.map((c) => (
                <tr key={c.id}>
                  <td>{c.nome}</td>
                  <td>{dataBr(c.vale_desde)}</td>
                  <td>{c.regras.tipos.length}</td>
                  <td>{c.vigente ? "Vigente" : c.vale_desde > dados.hoje ? "Futura" : "Anterior"}</td>
                  <td>
                    {canWrite && (
                      <div className="form-actions">
                        <Button type="button" variant="secondary" onClick={() => setEditando(editando === c.id ? null : c.id)}>
                          {editando === c.id ? "Fechar" : "Editar"}
                        </Button>
                        <Button type="button" variant="secondary" onClick={() => apagar(c)}>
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
      {emEdicao && <EditorDeRegras key={emEdicao.id} conjunto={emEdicao} aoSalvar={aoMudar} />}
    </section>
  );
}

type TipoEmTexto = Omit<TipoDeDesligamento, "avisoIndenizadoFracao" | "multaFgtsPercentual"> & {
  fracao: string;
  multa: string;
};

function EditorDeRegras({ conjunto, aoSalvar }: { conjunto: ConjuntoDeRegras; aoSalvar: () => Promise<void> }) {
  const r = conjunto.regras;
  const [diasDoMes, setDiasDoMes] = useState(inteiroParaTexto(r.diasDoMes));
  const [minimo, setMinimo] = useState(inteiroParaTexto(r.diasMinimosParaAvo));
  const [base, setBase] = useState(inteiroParaTexto(r.avisoPrevio.diasBase));
  const [porAno, setPorAno] = useState(inteiroParaTexto(r.avisoPrevio.diasPorAnoCompleto));
  const [maximo, setMaximo] = useState(inteiroParaTexto(r.avisoPrevio.diasMaximo));
  const [tipos, setTipos] = useState<TipoEmTexto[]>(
    r.tipos.map(({ avisoIndenizadoFracao, multaFgtsPercentual, ...resto }) => ({
      ...resto,
      fracao: numeroParaTexto(avisoIndenizadoFracao),
      multa: numeroParaTexto(multaFgtsPercentual),
    })),
  );
  const [mensagem, setMensagem] = useState<string | null>(null);
  const mudar = (i: number, parte: Partial<TipoEmTexto>) => setTipos((l) => l.map((t, j) => (j === i ? { ...t, ...parte } : t)));

  async function salvar() {
    setMensagem(null);
    const inteiros: [string, string][] = [
      ["dias do mês", diasDoMes],
      ["dias mínimos para o avo", minimo],
      ["dias base do aviso", base],
      ["dias por ano completo", porAno],
      ["máximo de dias do aviso", maximo],
    ];
    const ruimInteiro = inteiros.find(([, v]) => inteiroDoTexto(v) === undefined);
    if (ruimInteiro) {
      setMensagem(`Valor inválido em ${ruimInteiro[0]}: use um número inteiro.`);
      return;
    }
    const ruimNumero = tipos
      .flatMap((t): [string, string][] => [
        [`fração do aviso em ${t.nome || "tipo"}`, t.fracao],
        [`multa do FGTS em ${t.nome || "tipo"}`, t.multa],
      ])
      .find(([, v]) => numeroDoTexto(v) === undefined);
    if (ruimNumero) {
      setMensagem(`Valor inválido em ${ruimNumero[0]}. Use 40 ou 0,5; na fração, também 1/2.`);
      return;
    }
    const i = (v: string) => inteiroDoTexto(v) as number | null;
    const n = (v: string) => numeroDoTexto(v) as number | null;
    const regras: RegrasDeRescisao = {
      versao: 1,
      diasDoMes: i(diasDoMes),
      diasMinimosParaAvo: i(minimo),
      avisoPrevio: { diasBase: i(base), diasPorAnoCompleto: i(porAno), diasMaximo: i(maximo) },
      tipos: tipos.map(({ fracao, multa, ...resto }) => ({
        ...resto,
        avisoIndenizadoFracao: n(fracao),
        multaFgtsPercentual: n(multa),
      })),
    };
    try {
      await atualizarRegrasDeRescisao(conjunto.id, { regras });
      await aoSalvar();
      setMensagem("Regras salvas.");
    } catch (e) {
      setMensagem(e instanceof Error ? e.message : "Falha ao salvar.");
    }
  }

  const marca = (i: number, chave: keyof TipoEmTexto, rotulo: string, ajuda?: ChaveDeAjuda) => (
    <Marca rotulo={rotulo} ajuda={ajuda} marcado={Boolean(tipos[i][chave])} aoMudar={(v) => mudar(i, { [chave]: v })} />
  );

  return (
    <div className="form-section">
      <h3>Regras: {conjunto.nome}</h3>
      <p className="muted">Campo vazio é "não preenchido" e impede a simulação; 0 é "não paga".</p>
      <div className="custo-grid">
        <CampoInteiro rotulo="Dias do mês (divisor do salário)" ajuda="rescisao.dias_do_mes" valor={diasDoMes} aoMudar={setDiasDoMes} />
        <CampoInteiro rotulo="Dias mínimos no mês para contar o avo" ajuda="rescisao.dias_para_avo" valor={minimo} aoMudar={setMinimo} />
        <CampoInteiro rotulo="Aviso prévio: dias base" ajuda="rescisao.aviso_base" valor={base} aoMudar={setBase} />
        <CampoInteiro rotulo="Aviso prévio: dias por ano completo" ajuda="rescisao.aviso_por_ano" valor={porAno} aoMudar={setPorAno} />
        <CampoInteiro rotulo="Aviso prévio: máximo de dias" ajuda="rescisao.aviso_maximo" valor={maximo} aoMudar={setMaximo} />
      </div>
      <h4>Tipos de desligamento</h4>
      {tipos.map((t, i) => (
        <div key={i} className="form-section">
          <div className="custo-grid">
            <label className="form-field">
              Nome
              <input value={t.nome} maxLength={80} onChange={(e) => mudar(i, { nome: e.target.value })} />
            </label>
            <CampoDeTexto
              rotulo="Chave (minúsculas, números e _)"
              ajuda="rescisao.tipo_chave"
              valor={t.chave}
              maxLength={40}
              aoMudar={(v) => mudar(i, { chave: v })}
            />
            <CampoDeTexto
              rotulo="Parte do aviso indenizado paga pela empresa (0 a 1)"
              ajuda="rescisao.tipo_fracao"
              valor={t.fracao}
              aoMudar={(v) => mudar(i, { fracao: v })}
            />
            <CampoDeTexto
              rotulo="Multa do FGTS (%)"
              ajuda="rescisao.tipo_multa"
              valor={t.multa}
              inputMode="decimal"
              aoMudar={(v) => mudar(i, { multa: v })}
            />
            {marca(i, "avisoProjetaTempo", "O aviso indenizado conta como tempo", "rescisao.tipo_projeta")}
            {marca(i, "decimoTerceiroProporcional", "Paga 13º proporcional")}
            {marca(i, "feriasProporcionais", "Paga férias proporcionais")}
            {marca(i, "feriasVencidas", "Paga férias vencidas")}
          </div>
          <div className="form-actions">
            <Button type="button" variant="secondary" onClick={() => setTipos((l) => l.filter((_, j) => j !== i))}>
              Remover tipo
            </Button>
          </div>
        </div>
      ))}
      <div className="form-actions">
        <Button
          type="button"
          variant="secondary"
          disabled={tipos.length >= 20}
          onClick={() =>
            setTipos((l) => [
              ...l,
              {
                chave: "",
                nome: "",
                fracao: "",
                multa: "",
                avisoProjetaTempo: false,
                decimoTerceiroProporcional: false,
                feriasProporcionais: false,
                feriasVencidas: false,
              },
            ])
          }
        >
          Adicionar tipo
        </Button>
      </div>
      {mensagem && <p role="status">{mensagem}</p>}
      <div className="form-actions">
        <Button type="button" onClick={salvar}>
          Salvar regras
        </Button>
      </div>
    </div>
  );
}

function CampoInteiro(props: { rotulo: string; ajuda: ChaveDeAjuda; valor: string; aoMudar: (v: string) => void }) {
  return <CampoDeTexto {...props} inputMode="numeric" />;
}

function CampoDeTexto({
  rotulo,
  ajuda: chave,
  valor,
  aoMudar,
  maxLength,
  inputMode,
}: {
  rotulo: string;
  ajuda: ChaveDeAjuda;
  valor: string;
  aoMudar: (v: string) => void;
  maxLength?: number;
  inputMode?: "numeric" | "decimal";
}) {
  const ajuda = useAjuda(chave);
  return (
    <label className="form-field">
      <RotuloDoCampo ajuda={ajuda}>{rotulo}</RotuloDoCampo>
      <input {...ajuda.campo} inputMode={inputMode} maxLength={maxLength} value={valor} onChange={(e) => aoMudar(e.target.value)} />
    </label>
  );
}

function Marca({
  rotulo,
  ajuda: chave,
  marcado,
  aoMudar,
}: {
  rotulo: string;
  ajuda?: ChaveDeAjuda;
  marcado: boolean;
  aoMudar: (v: boolean) => void;
}) {
  const ajuda: Ajuda = useAjuda(chave);
  return (
    <label className="form-field custo-marcar">
      <input type="checkbox" {...ajuda.campo} checked={marcado} onChange={(e) => aoMudar(e.target.checked)} />
      <RotuloDoCampo ajuda={ajuda}>{rotulo}</RotuloDoCampo>
    </label>
  );
}
