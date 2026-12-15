import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  atualizarPadraoDeEscala,
  criarPadraoDeEscala,
  criarPadroesIniciais,
  fetchAcessoAsEscalas,
  fetchPadroesDeEscala,
  fetchRegrasDaEscala,
  gravarRegrasDaEscala,
  type AcessoAsEscalas,
  type CorpoDoPadrao,
  type PadraoDeEscala,
  type RegrasDaEscala,
} from "@/api/ferramenta-escala";
import { AjudaSolta, RotuloDoCampo, useAjuda } from "@/components/Ajuda";
import { Button } from "@/components/Button";
import { Chip } from "@/components/Chip";
import { Dialog } from "@/components/Dialog";
import { EmptyState } from "@/components/EmptyState";
import { LoadingState } from "@/components/LoadingState";
import { PageHeader } from "@/components/PageHeader";
import { Cadastro5x2, Jornada5x2 } from "./EscalaCadastro5x2";
import {
  AVISO_DAS_REGRAS,
  AVISO_DE_APOIO,
  DIAS_DA_SEMANA,
  MAX_CICLO,
  MIN_CICLO,
  MODELOS_INICIAIS,
  alternarPosicao,
  crescerCiclo,
  descricaoDoPadrao,
  encolherCiclo,
  horarioDosMinutos,
  horas,
  corpoDoPadrao,
  previaDoCiclo,
  problemaDoPadrao,
  type FormularioDoPadrao,
} from "@/lib/escala";
import { useModuleAccess } from "@/lib/module-access";
import "@/components/data-table.css";
import "./escala.css";

/**
 * Padrões de escala e os limites dos alertas da empresa. Os limites nascem
 * vazios (alerta desligado) e ficam marcados A VALIDAR JURIDICAMENTE. [F2]
 *
 * Ligar e desligar um padrão é um interruptor na linha; editar abre numa
 * janela; o ciclo é montado em quadradinhos e as horas vão em 08:00. [U1]
 */
export function EscalasConfiguracaoPage() {
  const [acesso, setAcesso] = useState<AcessoAsEscalas | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  useEffect(() => {
    fetchAcessoAsEscalas()
      .then(setAcesso)
      .catch((e) => setErro(e instanceof Error ? e.message : "Falha ao carregar."));
  }, []);
  if (erro) {
    return (
      <p className="form-error" role="alert">
        {erro}
      </p>
    );
  }
  if (!acesso) return <LoadingState label="Carregando…" />;
  if (!acesso.regras) {
    return (
      <div className="escala-pagina">
        <PageHeader title="Padrões e regras da escala" />
        <EmptyState title="Esta tela é do RH" description="Só Master, Dono e RH abrem os padrões e as regras da escala." />
        <div className="form-actions">
          <Link className="btn btn-secondary" to="/escalas">
            Voltar às escalas
          </Link>
        </div>
      </div>
    );
  }
  return <Configuracao />;
}

function Configuracao() {
  const { canWrite } = useModuleAccess("ferramenta_escala");
  const [padroes, setPadroes] = useState<PadraoDeEscala[] | null>(null);
  const [editando, setEditando] = useState<PadraoDeEscala | "novo" | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    try {
      setPadroes((await fetchPadroesDeEscala()).padroes);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Falha ao carregar os padrões.");
    }
  }, []);
  useEffect(() => {
    void carregar();
  }, [carregar]);

  const trocar = (salvo: PadraoDeEscala) => setPadroes((ps) => ps?.map((p) => (p.id === salvo.id ? salvo : p)) ?? ps);

  return (
    <div className="escala-pagina">
      <PageHeader title="Padrões e regras da escala" description="Os formatos de escala da empresa, os limites dos alertas e o cadastro da escala 5x2 por loja." />
      <p className="escala-aviso">{AVISO_DE_APOIO}</p>
      <div className="form-actions">
        <Link className="btn btn-secondary" to="/escalas">
          Voltar às escalas
        </Link>
      </div>
      {erro && (
        <p className="form-error" role="alert">
          {erro}
        </p>
      )}

      <section className="form-section">
        <div className="escala-cabeca">
          <div>
            <h2>Padrões</h2>
            <p className="muted">Só os padrões ativos aparecem ao gerar uma escala. Mudar um padrão não muda as escalas já geradas.</p>
          </div>
          {canWrite && padroes && padroes.length > 0 && (
            <Button type="button" onClick={() => setEditando("novo")}>
              Novo padrão
            </Button>
          )}
        </div>
        {!padroes && !erro && <LoadingState label="Carregando…" />}
        {padroes && padroes.length === 0 && !canWrite && <p className="muted">Nenhum padrão cadastrado ainda.</p>}
        {padroes && padroes.length === 0 && canWrite && (
          <EscolherIniciais existentes={[]} aoCriar={carregar} aoNovo={() => setEditando("novo")} />
        )}
        {padroes && padroes.length > 0 && (
          <div className="data-table-wrap">
            <table className="data-table padrao-tabela">
              <thead>
                <tr>
                  <th>Nome</th>
                  <th>Formato</th>
                  <th>Horas por dia</th>
                  <th>Ativo</th>
                  {canWrite && (
                    <th>
                      <span className="sr-only">Ações</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {padroes.map((p) => (
                  <tr key={p.id} className={p.ativo ? undefined : "padrao-inativo"}>
                    <td>
                      <strong>{p.nome}</strong>
                      {p.observacao && <span className="padrao-obs">{p.observacao}</span>}
                    </td>
                    <td>
                      <FitaDoPadrao tipo={p.tipo} dias={p.dias_da_semana} ciclo={p.ciclo} />
                    </td>
                    <td>{p.minutos_por_dia ? horas(p.minutos_por_dia) : <span className="muted">sem horas</span>}</td>
                    <td>
                      {canWrite ? (
                        <InterruptorAtivo padrao={p} aoMudar={trocar} />
                      ) : p.ativo ? (
                        <Chip tone="success">Ativo</Chip>
                      ) : (
                        <Chip>Desativado</Chip>
                      )}
                    </td>
                    {canWrite && (
                      <td className="padrao-acoes">
                        <Button type="button" variant="secondary" size="compact" onClick={() => setEditando(p)}>
                          Editar
                        </Button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {canWrite && padroes && padroes.length > 0 && <EscolherIniciais existentes={padroes.map((p) => p.nome)} aoCriar={carregar} />}
        {editando && (
          <EditorDePadrao
            key={editando === "novo" ? "novo" : editando.id}
            atual={editando === "novo" ? null : editando}
            aoFechar={() => setEditando(null)}
            aoSalvar={async () => {
              setEditando(null);
              await carregar();
            }}
          />
        )}
      </section>

      <Regras podeGravar={canWrite} />
      <Jornada5x2 podeGravar={canWrite} />
      <Cadastro5x2 podeGravar={canWrite} />
    </div>
  );
}

/** O formato em quadradinhos: a semana (Dom a Sáb) ou o ciclo, com o resumo em texto para leitor de tela. */
function FitaDoPadrao({ tipo, dias, ciclo }: { tipo: "WEEKLY" | "CYCLE"; dias: number[]; ciclo: string | null }) {
  const posicoes =
    tipo === "WEEKLY"
      ? DIAS_DA_SEMANA.map((dia, d) => ({ chave: d, trabalha: dias.includes(d), rotulo: dia }))
      : [...(ciclo ?? "")].map((c, i) => ({ chave: i, trabalha: c === "T", rotulo: c === "T" ? "T" : "F" }));
  return (
    <div className="padrao-fita">
      <span className="padrao-quadros" aria-hidden="true">
        {posicoes.map((x) => (
          <span
            key={x.chave}
            className={`escala-celula padrao-quadro${tipo === "WEEKLY" ? " padrao-quadro-dia" : ""} ${x.trabalha ? "escala-WORK" : "escala-OFF"}`}
          >
            {x.rotulo}
          </span>
        ))}
      </span>
      <span className="padrao-fita-texto">
        {tipo === "WEEKLY" ? "Semana fixa" : `Ciclo de ${ciclo?.length ?? 0} dias`}
        <span className="sr-only">: {descricaoDoPadrao({ tipo, dias_da_semana: dias, ciclo })}</span>
      </span>
    </div>
  );
}

/** Liga e desliga na hora. Se o servidor recusar, volta e diz por quê. */
function InterruptorAtivo({ padrao, aoMudar }: { padrao: PadraoDeEscala; aoMudar: (p: PadraoDeEscala) => void }) {
  const [ligado, setLigado] = useState(padrao.ativo);
  const [gravando, setGravando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  useEffect(() => setLigado(padrao.ativo), [padrao.ativo]);

  async function alternar() {
    const novo = !ligado;
    setLigado(novo);
    setGravando(true);
    setErro(null);
    try {
      const { padrao: salvo } = await atualizarPadraoDeEscala(padrao.id, { ativo: novo });
      aoMudar(salvo);
    } catch (e) {
      setLigado(!novo);
      setErro(e instanceof Error ? e.message : "Não foi possível mudar agora.");
    } finally {
      setGravando(false);
    }
  }

  return (
    <div className="padrao-interruptor-celula">
      <button
        type="button"
        role="switch"
        aria-checked={ligado}
        aria-label={`${padrao.nome}: ${ligado ? "ativo" : "desativado"}`}
        className="padrao-interruptor"
        disabled={gravando}
        onClick={alternar}
      >
        <span className="padrao-interruptor-trilho" aria-hidden="true">
          <span className="padrao-interruptor-bola" />
        </span>
        <span className="padrao-interruptor-rotulo">{ligado ? "Ativo" : "Desativado"}</span>
      </button>
      {erro && (
        <span className="form-error padrao-interruptor-erro" role="alert">
          {erro}
        </span>
      )}
    </div>
  );
}

/**
 * Os modelos prontos: a empresa marca quais quer, e nada nasce sem ser
 * pedido. Com a lista já tendo padrões, os que já existem (pelo nome)
 * aparecem como criados; com os quatro criados, o bloco some. [U1]
 */
function EscolherIniciais(props: { existentes: string[]; aoCriar: () => Promise<void>; aoNovo?: () => void }) {
  const [marcados, setMarcados] = useState<string[]>([]);
  const [criando, setCriando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const trava = useRef(false);
  const vazia = props.existentes.length === 0;

  if (MODELOS_INICIAIS.every((m) => props.existentes.includes(m.nome))) return null;

  async function criar() {
    if (trava.current || marcados.length === 0) return;
    trava.current = true;
    setCriando(true);
    setErro(null);
    try {
      await criarPadroesIniciais(MODELOS_INICIAIS.filter((m) => marcados.includes(m.nome)).map((m) => m.nome));
      setMarcados([]);
      await props.aoCriar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível criar os padrões.");
    } finally {
      trava.current = false;
      setCriando(false);
    }
  }

  return (
    <div className="padrao-iniciais">
      {vazia ? (
        <p>Nenhum padrão ainda. Marque os formatos que a empresa usa; as horas por dia você ajusta depois.</p>
      ) : (
        <h3 className="padrao-iniciais-titulo">Modelos prontos</h3>
      )}
      <ul className="padrao-modelos">
        {MODELOS_INICIAIS.map((m) => {
          const criado = props.existentes.includes(m.nome);
          const marcado = marcados.includes(m.nome);
          return (
            <li key={m.nome}>
              <label className={`padrao-modelo${marcado ? " padrao-modelo-marcado" : ""}${criado ? " padrao-modelo-criado" : ""}`}>
                {criado ? (
                  <Chip tone="success">Já criado</Chip>
                ) : (
                  <input
                    type="checkbox"
                    checked={marcado}
                    disabled={criando}
                    onChange={(e) => setMarcados((xs) => (e.target.checked ? [...xs, m.nome] : xs.filter((x) => x !== m.nome)))}
                  />
                )}
                <span className="padrao-modelo-corpo">
                  <strong>{m.nome}</strong>
                  <span className="muted">{m.resumo}</span>
                  <FitaDoPadrao tipo={m.tipo} dias={m.dias_da_semana} ciclo={m.ciclo} />
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      {erro && (
        <p className="form-error" role="alert">
          {erro}
        </p>
      )}
      <div className="form-actions">
        <Button type="button" onClick={criar} disabled={criando || marcados.length === 0}>
          {criando ? "Criando…" : marcados.length > 1 ? `Criar os ${marcados.length} marcados` : "Criar o marcado"}
        </Button>
        {props.aoNovo && (
          <Button type="button" variant="secondary" onClick={props.aoNovo} disabled={criando}>
            Criar outro do zero
          </Button>
        )}
      </div>
    </div>
  );
}

function EditorDePadrao(props: { atual: PadraoDeEscala | null; aoFechar: () => void; aoSalvar: () => Promise<void> }) {
  const a = props.atual;
  const [nome, setNome] = useState(a?.nome ?? "");
  const [tipo, setTipo] = useState<"WEEKLY" | "CYCLE">(a?.tipo ?? "WEEKLY");
  const [dias, setDias] = useState<number[]>(a?.dias_da_semana.length ? a.dias_da_semana : [1, 2, 3, 4, 5]);
  const [ciclo, setCiclo] = useState(a?.ciclo ?? "TTTTTTF");
  const [horario, setHorario] = useState(horarioDosMinutos(a?.minutos_por_dia ?? null));
  const [observacao, setObservacao] = useState(a?.observacao ?? "");
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const ajudaHoras = useAjuda("escala.padrao_horas");
  const primeiro = useRef<HTMLInputElement>(null);
  useEffect(() => primeiro.current?.focus(), []);

  const formulario: FormularioDoPadrao = { nome, tipo, dias, ciclo, horario, observacao };

  async function salvar() {
    const p = problemaDoPadrao(formulario);
    if (p) {
      setErro(p);
      return;
    }
    setSalvando(true);
    setErro(null);
    try {
      if (a) await atualizarPadraoDeEscala(a.id, corpoDoPadrao(formulario, true));
      else await criarPadraoDeEscala(corpoDoPadrao(formulario, false) as CorpoDoPadrao);
      await props.aoSalvar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível salvar.");
      setSalvando(false);
    }
  }

  const previa = previaDoCiclo(ciclo);

  return (
    <Dialog
      title={a ? `Editar ${a.nome}` : "Novo padrão"}
      description="Mudar um padrão não muda as escalas já geradas: cada escala guarda o padrão que usou."
      onClose={() => !salvando && props.aoFechar()}
    >
      <form
        className="padrao-editor"
        onSubmit={(e) => {
          e.preventDefault();
          void salvar();
        }}
      >
        <div className="escala-form">
          <label className="form-field">
            Nome
            <input ref={primeiro} type="text" maxLength={80} value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Ex.: 6x1 da loja" />
          </label>
          <label className="form-field">
            <RotuloDoCampo ajuda={ajudaHoras}>Horas por dia (opcional)</RotuloDoCampo>
            <input
              {...ajudaHoras.campo}
              type="text"
              inputMode="numeric"
              maxLength={5}
              value={horario}
              onChange={(e) => setHorario(e.target.value)}
              placeholder="08:00"
            />
          </label>
        </div>

        <fieldset className="padrao-bloco" aria-label="Formato">
          <legend>
            Formato <AjudaSolta chave="escala.padrao_formato" rotulo="Formato" />
          </legend>
          <div className="padrao-segmentos" role="radiogroup" aria-label="Formato">
            {(
              [
                ["WEEKLY", "Dias fixos da semana"],
                ["CYCLE", "Ciclo que se repete"],
              ] as const
            ).map(([v, rotulo]) => (
              <label key={v} className={`padrao-segmento${tipo === v ? " padrao-segmento-ativo" : ""}`}>
                <input type="radio" name="padrao-tipo" value={v} checked={tipo === v} onChange={() => setTipo(v)} />
                {rotulo}
              </label>
            ))}
          </div>

          {tipo === "WEEKLY" ? (
            <div className="padrao-dias" role="group" aria-label="Dias de trabalho">
              {DIAS_DA_SEMANA.map((rotulo, d) => {
                const marcado = dias.includes(d);
                return (
                  <button
                    key={d}
                    type="button"
                    aria-pressed={marcado}
                    className={`escala-celula padrao-dia ${marcado ? "escala-WORK" : "escala-OFF"}`}
                    onClick={() => setDias(marcado ? dias.filter((x) => x !== d) : [...dias, d].sort((x, y) => x - y))}
                  >
                    {rotulo}
                  </button>
                );
              })}
              <span className="padrao-ajuda">Clique no dia para marcar trabalho ou folga.</span>
            </div>
          ) : (
            <div className="padrao-ciclo">
              <div className="padrao-ciclo-linha">
                <div className="padrao-ciclo-quadros" role="group" aria-label="Dias do ciclo">
                  {[...ciclo].map((c, i) => (
                    <button
                      key={i}
                      type="button"
                      aria-pressed={c === "T"}
                      aria-label={`Dia ${i + 1}: ${c === "T" ? "trabalha" : "folga"}`}
                      className={`escala-celula padrao-quadro-botao ${c === "T" ? "escala-WORK" : "escala-OFF"}`}
                      onClick={() => setCiclo(alternarPosicao(ciclo, i))}
                    >
                      {c}
                    </button>
                  ))}
                </div>
                <div className="padrao-ciclo-tamanho">
                  <Button
                    type="button"
                    variant="secondary"
                    size="compact"
                    onClick={() => setCiclo(encolherCiclo(ciclo))}
                    disabled={ciclo.length <= MIN_CICLO}
                    aria-label="Um dia a menos"
                  >
                    −
                  </Button>
                  <span aria-live="polite">{ciclo.length} dias</span>
                  <Button
                    type="button"
                    variant="secondary"
                    size="compact"
                    onClick={() => setCiclo(crescerCiclo(ciclo))}
                    disabled={ciclo.length >= MAX_CICLO}
                    aria-label="Um dia a mais"
                  >
                    +
                  </Button>
                </div>
              </div>
              <span className="padrao-ajuda">
                Clique no quadradinho para trocar entre trabalha (T) e folga (F). De {MIN_CICLO} a {MAX_CICLO} dias.
              </span>
              <div className="padrao-previa">
                <span className="padrao-ajuda">Próximos 14 dias</span>
                <span className="padrao-quadros" aria-hidden="true">
                  {previa.map((c, i) => (
                    <span key={i} className={`escala-celula padrao-quadro ${c === "T" ? "escala-WORK" : "escala-OFF"}`}>
                      {c}
                    </span>
                  ))}
                </span>
              </div>
            </div>
          )}
        </fieldset>

        <label className="form-field">
          Observação (opcional)
          <input type="text" maxLength={500} value={observacao} onChange={(e) => setObservacao(e.target.value)} />
        </label>
        {erro && (
          <p className="form-error" role="alert">
            {erro}
          </p>
        )}
        <div className="form-actions">
          <Button type="submit" disabled={salvando}>
            {salvando ? "Salvando…" : a ? "Salvar alterações" : "Criar padrão"}
          </Button>
          <Button type="button" variant="secondary" onClick={props.aoFechar} disabled={salvando}>
            Cancelar
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function Regras({ podeGravar }: { podeGravar: boolean }) {
  const [regras, setRegras] = useState<RegrasDaEscala | null>(null);
  const [form, setForm] = useState({ dias: "", domingos: "", minutos: "" });
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const ajuda = {
    dias: useAjuda("escala.regra_dias"),
    domingos: useAjuda("escala.regra_domingos"),
    minutos: useAjuda("escala.regra_minutos"),
  };

  useEffect(() => {
    fetchRegrasDaEscala()
      .then((r) => {
        setRegras(r.regras);
        const t = (n: number | null) => (n === null ? "" : String(n));
        setForm({ dias: t(r.regras.max_dias_seguidos), domingos: t(r.regras.max_domingos_seguidos), minutos: t(r.regras.max_minutos_na_semana) });
      })
      .catch((e) => setErro(e instanceof Error ? e.message : "Falha ao carregar as regras."));
  }, []);

  async function salvar() {
    setErro(null);
    setOk(false);
    const n = (v: string) => (v === "" ? null : Number(v));
    try {
      const r = await gravarRegrasDaEscala({ max_dias_seguidos: n(form.dias), max_domingos_seguidos: n(form.domingos), max_minutos_na_semana: n(form.minutos) });
      setRegras(r.regras);
      setOk(true);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível salvar.");
    }
  }

  return (
    <section className="form-section">
      <h2>{regras?.nome ?? "Regras"}</h2>
      <p className="escala-aviso">{AVISO_DAS_REGRAS}</p>
      <p className="muted">Campo vazio desliga o alerta. Nenhum número vem preenchido: os limites são da empresa.</p>
      {!regras && !erro && <LoadingState label="Carregando…" />}
      {regras && (
        <div className="escala-form">
          <label className="form-field">
            <RotuloDoCampo ajuda={ajuda.dias}>Dias seguidos de trabalho, no máximo</RotuloDoCampo>
            <input type="number" {...ajuda.dias.campo} min={1} max={10000} value={form.dias} disabled={!podeGravar} onChange={(e) => setForm({ ...form, dias: e.target.value })} />
          </label>
          <label className="form-field">
            <RotuloDoCampo ajuda={ajuda.domingos}>Domingos trabalhados seguidos, no máximo</RotuloDoCampo>
            <input
              {...ajuda.domingos.campo}
              type="number"
              min={1}
              max={10000}
              value={form.domingos}
              disabled={!podeGravar}
              onChange={(e) => setForm({ ...form, domingos: e.target.value })}
            />
          </label>
          <label className="form-field">
            <RotuloDoCampo ajuda={ajuda.minutos}>Minutos na semana, no máximo</RotuloDoCampo>
            <input
              {...ajuda.minutos.campo}
              type="number"
              min={1}
              max={10000}
              value={form.minutos}
              disabled={!podeGravar}
              onChange={(e) => setForm({ ...form, minutos: e.target.value })}
            />
          </label>
        </div>
      )}
      {erro && (
        <p className="form-error" role="alert">
          {erro}
        </p>
      )}
      {ok && <p className="escala-ok">Regras salvas.</p>}
      {podeGravar && regras && (
        <div className="form-actions">
          <Button type="button" onClick={salvar}>
            Salvar regras
          </Button>
        </div>
      )}
    </section>
  );
}
