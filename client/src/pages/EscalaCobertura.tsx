import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  atualizarFaixa,
  criarFaixa,
  fetchCadastroDaCobertura,
  fetchCobertura,
  fetchCoberturaDoDia,
  gravarMinimos,
  type CadastroDaCobertura,
  type CoberturaDoMes,
  type Escala,
  type FaixaDaLoja,
  type TrechoEmFalta,
} from "@/api/ferramenta-escala";
import { AjudaSolta, RotuloDoCampo, useAjuda } from "@/components/Ajuda";
import { Button } from "@/components/Button";
import { Chip } from "@/components/Chip";
import { Dialog } from "@/components/Dialog";
import { LoadingState } from "@/components/LoadingState";
import { DIAS_DA_SEMANA } from "@/lib/escala";
import { REFERENCIA_DE_MINIMOS, avisosDaCobertura, chaveDoMinimo, diasDaFaixa, feriadosSemTrabalho, mudancasDosMinimos } from "@/lib/escala-cobertura";
import "@/components/data-table.css";
import "./escala.css";

/**
 * Cobertura da loja (fatia 5x2-3A): o cadastro das faixas e dos mínimos, em
 * Padrões e regras, e as faltas do mês, na escala. Nada aqui bloqueia a
 * publicação. [5x2-3]
 */

const mensagem = (e: unknown, padrao: string) => (e instanceof Error ? e.message : padrao);

function Erro({ texto }: { texto: string | null }) {
  if (!texto) return null;
  return (
    <p className="form-error" role="alert">
      {texto}
    </p>
  );
}

// --------------------------------------------------------------- cadastro

export function CoberturaDaLoja({ filial, podeGravar }: { filial: string; podeGravar: boolean }) {
  const [dados, setDados] = useState<CadastroDaCobertura | null>(null);
  const [edicoes, setEdicoes] = useState<Record<string, string>>({});
  const [editando, setEditando] = useState<FaixaDaLoja | "nova" | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const [salvando, setSalvando] = useState(false);

  const carregar = useCallback(async () => {
    try {
      setDados(await fetchCadastroDaCobertura(filial));
    } catch (e) {
      setErro(mensagem(e, "Falha ao carregar a cobertura."));
    }
  }, [filial]);
  useEffect(() => {
    void carregar();
  }, [carregar]);

  async function alternar(f: FaixaDaLoja) {
    setErro(null);
    try {
      await atualizarFaixa(f.id, { ativa: !f.ativa });
      await carregar();
    } catch (e) {
      setErro(mensagem(e, "Não foi possível mudar a faixa."));
    }
  }

  const ativas = dados?.faixas.filter((f) => f.ativa) ?? [];
  const gravado = new Map((dados?.minimos ?? []).map((m) => [chaveDoMinimo(m.faixa, m.funcao), m.minimo]));
  const { mudancas, erro: invalido } = mudancasDosMinimos(dados?.minimos ?? [], edicoes);

  async function salvar() {
    setOk(false);
    setErro(invalido);
    if (invalido || mudancas.length === 0) return;
    setSalvando(true);
    try {
      await gravarMinimos(filial, mudancas);
      setEdicoes({});
      await carregar();
      setOk(true);
    } catch (e) {
      setErro(mensagem(e, "Não foi possível salvar os mínimos."));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <section className="form-section cobertura-cadastro">
      <div className="escala-cabeca">
        <div>
          <h3>Cobertura da loja</h3>
          <p className="muted">As faixas de horário e quantas pessoas de cada função elas precisam. A escala do mês mostra onde falta gente, já sem quem está no almoço, de folga ou ausente.</p>
        </div>
        {podeGravar && (
          <Button type="button" onClick={() => setEditando("nova")}>
            Nova faixa
          </Button>
        )}
      </div>
      {!dados && !erro && <LoadingState label="Carregando…" />}
      {dados && dados.faixas.length === 0 && <p className="muted">Nenhuma faixa nesta loja ainda. Comece pela abertura e pelo fechamento.</p>}
      {dados && dados.faixas.length > 0 && (
        <div className="data-table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Faixa</th>
                <th>Horário</th>
                <th>Dias</th>
                <th>Situação</th>
                {podeGravar && (
                  <th>
                    <span className="sr-only">Ações</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {dados.faixas.map((f) => (
                <tr key={f.id} className={f.ativa ? undefined : "padrao-inativo"}>
                  <td>
                    <strong>{f.nome}</strong>
                  </td>
                  <td>
                    {f.inicio} às {f.fim}
                  </td>
                  <td>{diasDaFaixa(f.dias_da_semana)}</td>
                  <td>{f.ativa ? <Chip tone="success">Ativa</Chip> : <Chip>Desativada</Chip>}</td>
                  {podeGravar && (
                    <td className="padrao-acoes">
                      <Button type="button" variant="secondary" size="compact" onClick={() => setEditando(f)}>
                        Editar
                      </Button>
                      <Button type="button" variant="ghost" size="compact" onClick={() => void alternar(f)}>
                        {f.ativa ? "Desativar" : "Reativar"}
                      </Button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {dados && ativas.length > 0 && (
        <>
          <h4 aria-label="Mínimo de pessoas por função">
            Mínimo de pessoas por função <AjudaSolta chave="escala.minimos" rotulo="Mínimo de pessoas por função" />
          </h4>
          {podeGravar && <p className="muted">{REFERENCIA_DE_MINIMOS}</p>}
          {dados.repetidas.length > 0 && (
            <p className="escala-aviso">
              Função cadastrada mais de uma vez nesta loja: {dados.repetidas.join(", ")}. Cada uma conta separada. Arquive a repetida em Operação, "Todas as funções".
            </p>
          )}
          {dados.funcoes.length === 0 && <p className="muted">Nenhuma função nos setores desta loja. Cadastre em Operação.</p>}
          {dados.funcoes.length > 0 && (
            <div className="data-table-wrap">
              <table className="data-table cobertura-minimos">
                <thead>
                  <tr>
                    <th>Função</th>
                    {ativas.map((f) => (
                      <th key={f.id}>
                        {f.nome}
                        <span className="padrao-obs">
                          {f.inicio}–{f.fim}
                        </span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {dados.funcoes.map((fn) => (
                    <tr key={fn.id} className={fn.arquivada ? "padrao-inativo" : undefined}>
                      <td>
                        <strong>{fn.nome}</strong>
                        <span className="padrao-obs">{fn.setor}</span>
                        {fn.arquivada && <Chip>função arquivada</Chip>}
                      </td>
                      {ativas.map((f) => {
                        const chave = chaveDoMinimo(f.id, fn.id);
                        const valor = gravado.get(chave);
                        return (
                          <td key={f.id}>
                            {podeGravar ? (
                              <input
                                type="number"
                                min={1}
                                max={200}
                                className="cobertura-minimo"
                                aria-label={`Mínimo de ${fn.nome} (${fn.setor}) em ${f.nome}`}
                                value={edicoes[chave] ?? (valor === undefined ? "" : String(valor))}
                                onChange={(e) => {
                                  setOk(false);
                                  setEdicoes({ ...edicoes, [chave]: e.target.value });
                                }}
                              />
                            ) : (
                              (valor ?? <span className="muted">—</span>)
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      <Erro texto={erro} />
      {ok && <p className="escala-ok">Mínimos salvos.</p>}
      {podeGravar && dados && ativas.length > 0 && dados.funcoes.length > 0 && (
        <div className="form-actions">
          <Button type="button" onClick={salvar} disabled={salvando || (mudancas.length === 0 && !invalido)}>
            {salvando ? "Salvando…" : "Salvar mínimos"}
          </Button>
        </div>
      )}
      {editando && (
        <EditorDeFaixa
          key={editando === "nova" ? "nova" : editando.id}
          filial={filial}
          atual={editando === "nova" ? null : editando}
          aoFechar={() => setEditando(null)}
          aoSalvar={async () => {
            setEditando(null);
            await carregar();
          }}
        />
      )}
    </section>
  );
}

function EditorDeFaixa(props: { filial: string; atual: FaixaDaLoja | null; aoFechar: () => void; aoSalvar: () => Promise<void> }) {
  const a = props.atual;
  const [nome, setNome] = useState(a?.nome ?? "");
  const [inicio, setInicio] = useState(a?.inicio ?? "");
  const [fim, setFim] = useState(a?.fim ?? "");
  const [dias, setDias] = useState<number[]>(a?.dias_da_semana ?? [0, 1, 2, 3, 4, 5, 6]);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const aj = {
    nome: useAjuda("escala.faixa_nome"),
    inicio: useAjuda("escala.faixa_inicio"),
    fim: useAjuda("escala.faixa_fim"),
    dias: useAjuda("escala.faixa_dias"),
  };
  const primeiro = useRef<HTMLInputElement>(null);
  useEffect(() => primeiro.current?.focus(), []);

  async function salvar() {
    setSalvando(true);
    setErro(null);
    const corpo = { nome, inicio: inicio.trim(), fim: fim.trim(), dias_da_semana: dias };
    try {
      if (a) await atualizarFaixa(a.id, corpo);
      else await criarFaixa(props.filial, corpo);
      await props.aoSalvar();
    } catch (e) {
      setErro(mensagem(e, "Não foi possível salvar."));
      setSalvando(false);
    }
  }

  return (
    <Dialog title={a ? `Editar ${a.nome}` : "Nova faixa"} description="A cobertura é conferida em cada momento da faixa, não só no começo e no fim." onClose={() => !salvando && props.aoFechar()}>
      <form
        className="padrao-editor"
        onSubmit={(e) => {
          e.preventDefault();
          void salvar();
        }}
      >
        <div className="escala-form">
          <label className="form-field">
            <RotuloDoCampo ajuda={aj.nome}>Nome</RotuloDoCampo>
            <input {...aj.nome.campo} ref={primeiro} type="text" maxLength={60} value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Ex.: Abertura" />
          </label>
          <label className="form-field">
            <RotuloDoCampo ajuda={aj.inicio}>Início</RotuloDoCampo>
            <input {...aj.inicio.campo} type="text" inputMode="numeric" maxLength={5} value={inicio} onChange={(e) => setInicio(e.target.value)} placeholder="HH:MM" />
          </label>
          <label className="form-field">
            <RotuloDoCampo ajuda={aj.fim}>Fim</RotuloDoCampo>
            <input {...aj.fim.campo} type="text" inputMode="numeric" maxLength={5} value={fim} onChange={(e) => setFim(e.target.value)} placeholder="HH:MM" />
          </label>
        </div>
        <div className="form-field">
          <RotuloDoCampo ajuda={aj.dias}>Dias da semana</RotuloDoCampo>
          <div className="padrao-dias" role="group" {...aj.dias.campo}>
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
          </div>
        </div>
        <Erro texto={erro} />
        <div className="form-actions">
          <Button type="submit" disabled={salvando}>
            {salvando ? "Salvando…" : "Salvar faixa"}
          </Button>
          <Button type="button" variant="secondary" onClick={props.aoFechar} disabled={salvando}>
            Cancelar
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

// --------------------------------------------------------- as faltas do mês

const ddmm = (dia: string) => `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;

/** Relê quando a escala muda (editar o dia, gerar de novo, publicar). */
export function CoberturaNaEscala({ escala }: { escala: Escala }) {
  const [dados, setDados] = useState<CoberturaDoMes | null>(null);
  const [aberto, setAberto] = useState<string | null>(null);
  const [trechos, setTrechos] = useState<{ dia: string; lista: TrechoEmFalta[] } | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    let vale = true;
    fetchCobertura(escala.id)
      .then((r) => {
        if (!vale) return;
        setDados(r.cobertura);
        setErro(null);
      })
      .catch((e) => vale && setErro(mensagem(e, "Falha ao conferir a cobertura.")));
    return () => {
      vale = false;
    };
  }, [escala]);

  useEffect(() => {
    if (!aberto) return;
    let vale = true;
    setTrechos(null);
    fetchCoberturaDoDia(escala.id, aberto)
      .then((r) => vale && setTrechos({ dia: r.dia, lista: r.trechos }))
      .catch((e) => vale && setErro(mensagem(e, "Falha ao abrir o dia.")));
    return () => {
      vale = false;
    };
  }, [aberto, escala]);

  const semanaDe = new Map(escala.dias.map((d) => [d.dia, DIAS_DA_SEMANA[d.dia_da_semana]]));
  const avisos = dados ? avisosDaCobertura(dados) : [];
  const feriados = dados ? feriadosSemTrabalho(dados.feriados_sem_trabalho) : null;
  const somadas = dados?.escalas.map((s) => `${s.setor ?? "filial inteira"} (${s.situacao === "PUBLISHED" ? "publicada" : "rascunho"})`).join(", ");

  return (
    <section className="form-section">
      <h2>Cobertura da loja</h2>
      {!dados && !erro && <LoadingState label="Conferindo a cobertura…" />}
      <Erro texto={erro} />
      {dados && !dados.tem_minimos && (
        <p>
          Sem mínimos cadastrados nesta loja: a cobertura não foi conferida. Cadastre em <Link to="/escalas/configuracao">Padrões e regras</Link>.
        </p>
      )}
      {dados && dados.tem_minimos && (
        <>
          <p className="muted">
            Onde a loja fica com menos gente do que o mínimo, sem contar quem está no almoço, de folga ou ausente. Soma as escalas da loja neste mês: {somadas}. É um aviso e não
            impede publicar.
          </p>
          {avisos.length > 0 && (
            <ul className="escala-alertas">
              {avisos.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          )}
          {dados.dias.length === 0 && (
            <p>{avisos.length > 0 ? "No que deu para conferir, nenhum dia ficou abaixo do mínimo." : "Nenhum dia ficou abaixo do mínimo."}</p>
          )}
          {dados.dias.length > 0 && (
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Dia</th>
                    <th>Função</th>
                    <th>Faltam até</th>
                    <th>
                      <span className="sr-only">Ações</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {dados.dias.map((d) => (
                    <Fragment key={d.dia}>
                      <tr>
                        <td>
                          <strong>{ddmm(d.dia)}</strong> <span className="muted">{semanaDe.get(d.dia)}</span>
                        </td>
                        <td>{d.funcoes.join(", ")}</td>
                        <td>{d.maior_falta}</td>
                        <td className="padrao-acoes">
                          <Button type="button" variant="secondary" size="compact" aria-expanded={aberto === d.dia} aria-label={`${aberto === d.dia ? "Fechar" : "Ver"} os horários de ${ddmm(d.dia)}`} onClick={() => setAberto(aberto === d.dia ? null : d.dia)}>
                            {aberto === d.dia ? "Fechar" : "Ver"}
                          </Button>
                        </td>
                      </tr>
                      {aberto === d.dia && (
                        <tr>
                          <td colSpan={4}>{trechos?.dia === d.dia ? <Trechos lista={trechos.lista} /> : !erro && <LoadingState label="Abrindo o dia…" />}</td>
                        </tr>
                      )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {feriados && <p className="muted">{feriados}</p>}
        </>
      )}
    </section>
  );
}

function Trechos({ lista }: { lista: TrechoEmFalta[] }) {
  return (
    <ul className="cobertura-trechos">
      {lista.map((t, i) => (
        <li key={i}>
          <strong>
            {t.inicio} às {t.fim}
          </strong>
          <span>
            {t.funcao} <span className="muted">({t.setor})</span>
          </span>
          <span>
            mínimo {t.minimo}, {t.disponiveis === 1 ? "disponível 1" : `disponíveis ${t.disponiveis}`}, <strong>{t.faltam === 1 ? "falta 1" : `faltam ${t.faltam}`}</strong>
          </span>
          <span className="muted">
            faixa {t.faixa}
            {t.no_almoco > 0 ? ` · ${t.no_almoco === 1 ? "1 pessoa" : `${t.no_almoco} pessoas`} no almoço` : ""}
          </span>
        </li>
      ))}
    </ul>
  );
}
