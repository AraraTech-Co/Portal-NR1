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
  type CoberturaDoDia,
  type CoberturaDoMes,
  type Escala,
  type FaixaDaLoja,
} from "@/api/ferramenta-escala";
import { AjudaSolta, RotuloDoCampo, useAjuda } from "@/components/Ajuda";
import { SITUACAO } from "@/lib/escala-caminho";
import { Button } from "@/components/Button";
import { Chip } from "@/components/Chip";
import { Dialog } from "@/components/Dialog";
import { LoadingState } from "@/components/LoadingState";
import { DIAS_DA_SEMANA } from "@/lib/escala";
import { REFERENCIA_DE_MINIMOS, avisosDaCobertura, chaveDoMinimo, diasDaFaixa, feriadosSemTrabalho, mudancasDosMinimos } from "@/lib/escala-cobertura";
import { ROTULO_DO_NIVEL, diasApontados, resumoDaSituacao, situacaoDaEscala, type NivelDaEscala } from "@/lib/escala-situacao";
import "@/components/data-table.css";
import "./escala.css";

/**
 * Cobertura da loja (fatia 5x2-3A): o cadastro das faixas e dos mínimos, em
 * Padrões e regras, e as faltas do mês, na escala. Aqui nada
 * bloqueia; o que impede publicar está em `EscalaPublicar.tsx`. [5x2-3] [5x2-4A]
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

export type CoberturaLida = {
  dados: CoberturaDoMes | null;
  erro: string | null;
  /** A leitura é da escala que está na tela, e não da anterior à última mudança. */
  atual: boolean;
};

/** Relê quando a escala muda (editar o dia, gerar de novo, publicar). */
export function useCobertura(escala: Escala | null): CoberturaLida {
  const [lida, setLida] = useState<{ de: Escala; dados: CoberturaDoMes | null; erro: string | null } | null>(null);
  useEffect(() => {
    if (!escala?.pode.acompanhar) return;
    let vale = true;
    fetchCobertura(escala.id)
      .then((r) => vale && setLida({ de: escala, dados: r.cobertura, erro: null }))
      .catch((e) => vale && setLida({ de: escala, dados: null, erro: mensagem(e, "Falha ao conferir a cobertura.") }));
    return () => {
      vale = false;
    };
  }, [escala]);
  return { dados: lida?.dados ?? null, erro: lida?.erro ?? null, atual: lida !== null && lida.de === escala };
}

/** O nome da tela, com o link só para quem a abre. [5x2-4B] */
export function PadroesERegras({ abre }: { abre: boolean }) {
  return abre ? <Link to="/escalas/configuracao">Padrões e regras</Link> : <>Padrões e regras</>;
}

const TOM: Record<NivelDaEscala, "danger" | "warning" | "neutral" | "success"> = { CRITICO: "danger", ATENCAO: "warning", NAO_CONFERIDO: "neutral", REGULAR: "success" };

export function ChipDoNivel({ nivel }: { nivel: NivelDaEscala }) {
  return <Chip tone={TOM[nivel]}>{ROTULO_DO_NIVEL[nivel]}</Chip>;
}

/** O nível da escala e o que ficou sem conferir. O que impede publicar sai da conferência, na janela de publicar. [5x2-3B] [5x2-4A] */
export function SituacaoDaEscala({ escala, cobertura }: { escala: Escala; cobertura: CoberturaLida }) {
  const s = cobertura.atual ? situacaoDaEscala(escala, cobertura.dados) : null;
  return (
    <section className="form-section escala-bloco">
      <h2 aria-label="Situação da escala">
        Situação da escala <AjudaSolta chave="escala.situacao" rotulo="Situação da escala" />
      </h2>
      {!s && <LoadingState label="Conferindo…" />}
      {s && (
        <>
          <p className="escala-meta">
            <ChipDoNivel nivel={s.nivel} />
            <span>{resumoDaSituacao(s) || (s.nivel === "REGULAR" ? "Nada apontado nos limites e mínimos cadastrados." : "Nada apontado no que deu para conferir.")}</span>
          </p>
          {s.naoConferido.length > 0 && (
            <>
              <p>
                <strong>Não conferido, por falta de cadastro:</strong>
              </p>
              <ul className="escala-alertas">
                {s.naoConferido.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            </>
          )}
          <p className="muted">
            Os limites e mínimos são os que a empresa cadastrou em <PadroesERegras abre={escala.pode.regras} />. A semana incompleta, na virada do mês, só é conferida
            quando a escala do mês vizinho existe. Ao publicar, tudo é conferido de novo: a janela mostra o que impede e o que pede justificativa.
          </p>
        </>
      )}
    </section>
  );
}

export function CoberturaNaEscala({ escala, cobertura }: { escala: Escala; cobertura: CoberturaLida }) {
  const { dados } = cobertura;
  const [aberto, setAberto] = useState<string | null>(null);
  const [doDia, setDoDia] = useState<CoberturaDoDia | null>(null);
  const [erroDoDia, setErroDoDia] = useState<string | null>(null);

  useEffect(() => {
    if (!aberto) return;
    let vale = true;
    setDoDia(null);
    setErroDoDia(null);
    fetchCoberturaDoDia(escala.id, aberto)
      .then((r) => vale && setDoDia(r))
      .catch((e) => vale && setErroDoDia(mensagem(e, "Falha ao abrir o dia.")));
    return () => {
      vale = false;
    };
  }, [aberto, escala]);

  const semanaDe = new Map(escala.dias.map((d) => [d.dia, DIAS_DA_SEMANA[d.dia_da_semana]]));
  const avisos = dados ? avisosDaCobertura(dados) : [];
  const apontados = dados ? diasApontados(dados) : [];
  const feriados = dados ? feriadosSemTrabalho(dados.feriados_sem_trabalho) : null;
  const somadas = dados?.escalas.map((s) => `${s.setor ?? "filial inteira"} (${SITUACAO[s.situacao].rotulo.toLowerCase()})`).join(", ");
  const configurar = <PadroesERegras abre={escala.pode.regras} />;

  return (
    <section className="form-section escala-bloco">
      <h2>Cobertura da loja</h2>
      {!dados && !cobertura.erro && <LoadingState label="Conferindo a cobertura…" />}
      <Erro texto={cobertura.erro ?? erroDoDia} />
      {dados && !dados.tem_faixas && <p>Sem faixas de horário nesta loja: nem a cobertura nem o responsável foram conferidos. Cadastre em {configurar}.</p>}
      {dados && dados.tem_faixas && (
        <>
          <p className="muted">
            Onde a loja fica com menos gente do que o mínimo ou sem ninguém autorizado a responder por ela, sem contar quem está no almoço, de folga ou ausente. Soma as escalas da
            loja neste mês: {somadas}. Para publicar, só contam esta escala e as já publicadas.
          </p>
          {!dados.tem_minimos && <p>Sem mínimos cadastrados nesta loja: a quantidade de pessoas não foi conferida. Cadastre em {configurar}.</p>}
          {dados.responsavel === "NINGUEM_MARCADO" && (
            <p>
              <ChipDoNivel nivel="CRITICO" /> Ninguém da loja está marcado em "Pode responder pela loja". Marque na ficha de escala, em {configurar}.
            </p>
          )}
          {dados.responsavel === "FORA_DA_ESCALA" && (
            <p>
              <ChipDoNivel nivel="CRITICO" /> Nenhuma pessoa autorizada a responder pela loja está nas escalas deste mês.
            </p>
          )}
          {avisos.length > 0 && (
            <ul className="escala-alertas">
              {avisos.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          )}
          {apontados.length === 0 && (dados.tem_minimos || dados.responsavel === "CONFERIDO") && (
            <p>{avisos.length > 0 || !dados.tem_minimos || dados.responsavel !== "CONFERIDO" ? "No que deu para conferir, nenhum dia foi apontado." : "Nenhum dia foi apontado."}</p>
          )}
          {apontados.length > 0 && (
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Dia</th>
                    <th>O que falta</th>
                    <th>
                      <span className="sr-only">Ações</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {apontados.map((d) => (
                    <Fragment key={d.dia}>
                      <tr>
                        <td>
                          <strong>{ddmm(d.dia)}</strong> <span className="muted">{semanaDe.get(d.dia)}</span>
                        </td>
                        <td>
                          {d.semResponsavel && <Chip tone="danger">sem responsável</Chip>}
                          {d.funcoes.length > 0 && (
                            <div>
                              {d.funcoes.join(", ")} <span className="muted">{d.maiorFalta === 1 ? "falta 1" : `faltam até ${d.maiorFalta}`}</span>
                            </div>
                          )}
                        </td>
                        <td className="padrao-acoes">
                          <Button type="button" variant="secondary" size="compact" aria-expanded={aberto === d.dia} aria-label={`${aberto === d.dia ? "Fechar" : "Ver"} os horários de ${ddmm(d.dia)}`} onClick={() => setAberto(aberto === d.dia ? null : d.dia)}>
                            {aberto === d.dia ? "Fechar" : "Ver"}
                          </Button>
                        </td>
                      </tr>
                      {aberto === d.dia && (
                        <tr>
                          <td colSpan={3}>{doDia?.dia === d.dia ? <Trechos doDia={doDia} /> : !erroDoDia && <LoadingState label="Abrindo o dia…" />}</td>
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

const noAlmoco = (n: number) => (n > 0 ? ` · ${n === 1 ? "1 pessoa" : `${n} pessoas`} no almoço` : "");

function Trechos({ doDia }: { doDia: CoberturaDoDia }) {
  return (
    <ul className="cobertura-trechos">
      {doDia.sem_responsavel.map((t) => (
        <li key={`r-${t.inicio}`}>
          <strong>
            {t.inicio} às {t.fim}
          </strong>
          <span>
            <strong>sem responsável autorizado</strong>
            <span className="muted">{noAlmoco(t.no_almoco)}</span>
          </span>
        </li>
      ))}
      {doDia.trechos.map((t, i) => (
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
            {noAlmoco(t.no_almoco)}
          </span>
        </li>
      ))}
    </ul>
  );
}
