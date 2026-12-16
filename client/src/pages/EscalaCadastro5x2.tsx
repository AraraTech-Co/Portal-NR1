import { useCallback, useEffect, useRef, useState } from "react";
import {
  atualizarTurno,
  criarTurno,
  criarTurnosDeReferencia,
  fetchFichas,
  fetchFolgas,
  fetchJornada,
  fetchTurnos,
  gravarFicha,
  gravarFolga,
  gravarJornada,
  removerFolga,
  type FuncaoComFolga,
  type JornadaDaEscala,
  type ModoDeDomingo,
  type PaginaDeFichas,
  type PessoaComFicha,
  type TurnoDaLoja,
} from "@/api/ferramenta-escala";
import { fetchEstablishments, type Establishment } from "@/api/operation";
import { RotuloDoCampo, useAjuda } from "@/components/Ajuda";
import { Button } from "@/components/Button";
import { Chip } from "@/components/Chip";
import { Dialog } from "@/components/Dialog";
import { LoadingState } from "@/components/LoadingState";
import { horas } from "@/lib/escala";
import {
  AVISO_DA_JORNADA,
  DIAS_DA_FOLGA,
  domingoNoMeio,
  FOLGAS_DE_REFERENCIA,
  JORNADA_DE_REFERENCIA,
  MODOS_DE_DOMINGO,
  minutosDoTexto,
  problemaDaRegra,
  rotuloDoDia,
  rotuloDoDomingo,
  textoDosMinutos,
} from "@/lib/escala-5x2";
import { horariosDoTexto } from "@/lib/escala-cobertura";
import { CoberturaDaLoja } from "./EscalaCobertura";
import { ImportarFichas } from "./EscalaImportarFichas";
import "@/components/data-table.css";
import "./escala.css";

/**
 * Escala 5x2, cadastro (fatia 5x2-1): turnos da loja, folga por função,
 * ficha de escala e parâmetros da jornada. Só cadastro: a geração das
 * escalas não muda nesta fatia. [5x2-1]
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

// ------------------------------------------------------------ por loja

export function Cadastro5x2({ podeGravar }: { podeGravar: boolean }) {
  const [filiais, setFiliais] = useState<Establishment[] | null>(null);
  const [filial, setFilial] = useState("");
  const [turnos, setTurnos] = useState<TurnoDaLoja[] | null>(null);
  const [funcoes, setFuncoes] = useState<FuncaoComFolga[] | null>(null);
  const [versao, setVersao] = useState(0);
  const [erro, setErro] = useState<string | null>(null);
  const ajudaFilial = useAjuda("escala.cadastro_filial");

  useEffect(() => {
    fetchEstablishments()
      .then((r) => {
        const ativas = r.establishments.filter((f) => !f.archivedAt);
        setFiliais(ativas);
        setFilial((atual) => atual || ativas[0]?.id || "");
      })
      .catch((e) => setErro(mensagem(e, "Falha ao carregar as filiais.")));
  }, []);

  const carregarTurnos = useCallback(async () => {
    if (!filial) return;
    try {
      setTurnos((await fetchTurnos(filial)).turnos);
    } catch (e) {
      setErro(mensagem(e, "Falha ao carregar os turnos."));
    }
  }, [filial]);
  const carregarFuncoes = useCallback(async () => {
    if (!filial) return;
    try {
      setFuncoes((await fetchFolgas(filial)).funcoes);
    } catch (e) {
      setErro(mensagem(e, "Falha ao carregar as funções."));
    }
  }, [filial]);

  useEffect(() => {
    setTurnos(null);
    setFuncoes(null);
    setErro(null);
    void carregarTurnos();
    void carregarFuncoes();
  }, [carregarTurnos, carregarFuncoes]);

  return (
    <>
      <section className="form-section">
        <h2>Escala 5x2: turnos, folgas e fichas</h2>
        <p className="muted">O cadastro de cada loja para a escala 5x2. Em Escalas, a opção "5x2 pelas regras de folga" gera o mês por ele.</p>
        {!filiais && !erro && <LoadingState label="Carregando…" />}
        {filiais && filiais.length === 0 && <p className="muted">Nenhuma filial ativa. Cadastre a filial em Operação.</p>}
        {filiais && filiais.length > 0 && (
          <label className="form-field escala-campo-medio">
            <RotuloDoCampo ajuda={ajudaFilial}>Filial</RotuloDoCampo>
            <select {...ajudaFilial.campo} value={filial} onChange={(e) => setFilial(e.target.value)}>
              {filiais.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <Erro texto={erro} />
      </section>
      {filial && (
        <>
          <Turnos
            key={`t-${filial}`}
            filial={filial}
            turnos={turnos}
            podeGravar={podeGravar}
            aoMudar={async () => {
              await carregarTurnos();
              setVersao((v) => v + 1);
            }}
          />
          <Folgas
            key={`f-${filial}`}
            funcoes={funcoes}
            podeGravar={podeGravar}
            aoMudar={async () => {
              await carregarFuncoes();
              setVersao((v) => v + 1);
            }}
          />
          <Fichas key={`p-${filial}`} filial={filial} funcoes={funcoes} turnos={turnos} podeGravar={podeGravar} versao={versao} />
          {podeGravar && (
            <ImportarFichas
              key={`i-${filial}`}
              filial={filial}
              nomeDaFilial={filiais?.find((f) => f.id === filial)?.name ?? ""}
              aoGravar={() => setVersao((v) => v + 1)}
            />
          )}
          <CoberturaDaLoja key={`c-${filial}`} filial={filial} podeGravar={podeGravar} />
        </>
      )}
    </>
  );
}

// ---------------------------------------------------------------- turnos

function Turnos(props: { filial: string; turnos: TurnoDaLoja[] | null; podeGravar: boolean; aoMudar: () => Promise<void> }) {
  const { turnos, podeGravar } = props;
  const [editando, setEditando] = useState<TurnoDaLoja | "novo" | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  async function referencia() {
    setErro(null);
    setOcupado(true);
    try {
      await criarTurnosDeReferencia(props.filial);
      await props.aoMudar();
    } catch (e) {
      setErro(mensagem(e, "Não foi possível criar os turnos."));
    } finally {
      setOcupado(false);
    }
  }

  async function alternar(t: TurnoDaLoja) {
    setErro(null);
    try {
      await atualizarTurno(t.id, { ativo: !t.ativo });
      await props.aoMudar();
    } catch (e) {
      setErro(mensagem(e, "Não foi possível mudar o turno."));
    }
  }

  const nomesAtivos = new Set((turnos ?? []).filter((t) => t.ativo).map((t) => t.nome.toLowerCase()));
  const faltaReferencia = ["t1 abertura", "t2 intermediário", "t3 pico", "t4 fechamento"].some((n) => !nomesAtivos.has(n));

  return (
    <section className="form-section">
      <div className="escala-cabeca">
        <div>
          <h3>Turnos da loja</h3>
          <p className="muted">Entrada, saída e almoço. As horas trabalhadas são a presença menos o almoço.</p>
        </div>
        {podeGravar && (
          <div className="form-actions">
            {faltaReferencia && (
              <Button type="button" variant="secondary" onClick={referencia} disabled={ocupado}>
                Criar os turnos de referência
              </Button>
            )}
            <Button type="button" onClick={() => setEditando("novo")}>
              Novo turno
            </Button>
          </div>
        )}
      </div>
      {podeGravar && faltaReferencia && (
        <p className="muted">Os turnos de referência são os quatro horários que o cliente mandou (abertura, intermediário, pico e fechamento). Entram só os que a loja ainda não tem, para você revisar.</p>
      )}
      {!turnos && <LoadingState label="Carregando…" />}
      {turnos && turnos.length === 0 && <p className="muted">Nenhum turno nesta loja ainda.</p>}
      {turnos && turnos.length > 0 && (
        <div className="data-table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Turno</th>
                <th>Horário</th>
                <th>Almoço</th>
                <th>Horas trabalhadas</th>
                <th>Situação</th>
                {podeGravar && (
                  <th>
                    <span className="sr-only">Ações</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {turnos.map((t) => (
                <tr key={t.id} className={t.ativo ? undefined : "padrao-inativo"}>
                  <td>
                    <strong>{t.nome}</strong>
                  </td>
                  <td>
                    {t.entrada} às {t.saida}
                    {t.saida < t.entrada && <span className="padrao-obs">termina no dia seguinte</span>}
                  </td>
                  <td>
                    {t.almoco_minutos ? horas(t.almoco_minutos) : "sem almoço"}
                    {t.almoco_minutos > 0 && <span className="padrao-obs">{t.almoco_inicios.length ? `às ${t.almoco_inicios.join(", ")}` : "sem hora marcada"}</span>}
                  </td>
                  <td>{horas(t.trabalho_minutos)}</td>
                  <td>{t.ativo ? <Chip tone="success">Ativo</Chip> : <Chip>Desativado</Chip>}</td>
                  {podeGravar && (
                    <td className="padrao-acoes">
                      <Button type="button" variant="secondary" size="compact" onClick={() => setEditando(t)}>
                        Editar
                      </Button>
                      <Button type="button" variant="ghost" size="compact" onClick={() => void alternar(t)}>
                        {t.ativo ? "Desativar" : "Reativar"}
                      </Button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Erro texto={erro} />
      {editando && (
        <EditorDeTurno
          key={editando === "novo" ? "novo" : editando.id}
          filial={props.filial}
          atual={editando === "novo" ? null : editando}
          aoFechar={() => setEditando(null)}
          aoSalvar={async () => {
            setEditando(null);
            await props.aoMudar();
          }}
        />
      )}
    </section>
  );
}

function EditorDeTurno(props: { filial: string; atual: TurnoDaLoja | null; aoFechar: () => void; aoSalvar: () => Promise<void> }) {
  const a = props.atual;
  const [nome, setNome] = useState(a?.nome ?? "");
  const [entrada, setEntrada] = useState(a?.entrada ?? "");
  const [saida, setSaida] = useState(a?.saida ?? "");
  const [almoco, setAlmoco] = useState(String(a?.almoco_minutos ?? 60));
  const [inicios, setInicios] = useState((a?.almoco_inicios ?? []).join(", "));
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const aj = {
    nome: useAjuda("escala.turno_nome"),
    entrada: useAjuda("escala.turno_entrada"),
    saida: useAjuda("escala.turno_saida"),
    almoco: useAjuda("escala.turno_almoco"),
    inicios: useAjuda("escala.turno_almoco_inicios"),
  };
  const primeiro = useRef<HTMLInputElement>(null);
  useEffect(() => primeiro.current?.focus(), []);

  async function salvar() {
    const minutos = Number(almoco);
    if (almoco.trim() === "" || !Number.isInteger(minutos) || minutos < 0) {
      setErro("Almoço: minutos, número inteiro (zero sem almoço).");
      return;
    }
    const horarios = horariosDoTexto(inicios);
    if (horarios === undefined) {
      setErro("Horários de almoço: use HH:MM, separados por vírgula.");
      return;
    }
    setSalvando(true);
    setErro(null);
    const corpo = { nome, entrada: entrada.trim(), saida: saida.trim(), almoco_minutos: minutos, almoco_inicios: horarios };
    try {
      if (a) await atualizarTurno(a.id, corpo);
      else await criarTurno(props.filial, corpo);
      await props.aoSalvar();
    } catch (e) {
      setErro(mensagem(e, "Não foi possível salvar."));
      setSalvando(false);
    }
  }

  return (
    <Dialog title={a ? `Editar ${a.nome}` : "Novo turno"} description="Mudar o turno muda a ficha de quem já o usa." onClose={() => !salvando && props.aoFechar()}>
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
            <input {...aj.nome.campo} ref={primeiro} type="text" maxLength={60} value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Ex.: T1 abertura" />
          </label>
          <label className="form-field">
            <RotuloDoCampo ajuda={aj.entrada}>Entrada</RotuloDoCampo>
            <input {...aj.entrada.campo} type="text" inputMode="numeric" maxLength={5} value={entrada} onChange={(e) => setEntrada(e.target.value)} placeholder="08:00" />
          </label>
          <label className="form-field">
            <RotuloDoCampo ajuda={aj.saida}>Saída</RotuloDoCampo>
            <input {...aj.saida.campo} type="text" inputMode="numeric" maxLength={5} value={saida} onChange={(e) => setSaida(e.target.value)} placeholder="17:24" />
          </label>
          <label className="form-field">
            <RotuloDoCampo ajuda={aj.almoco}>Almoço (minutos)</RotuloDoCampo>
            <input {...aj.almoco.campo} type="number" min={0} max={1439} value={almoco} onChange={(e) => setAlmoco(e.target.value)} />
          </label>
          <label className="form-field">
            <RotuloDoCampo ajuda={aj.inicios}>Horários de almoço</RotuloDoCampo>
            <input {...aj.inicios.campo} type="text" maxLength={80} value={inicios} onChange={(e) => setInicios(e.target.value)} placeholder="12:00, 13:00, 14:00" />
          </label>
        </div>
        <Erro texto={erro} />
        <div className="form-actions">
          <Button type="submit" disabled={salvando}>
            {salvando ? "Salvando…" : "Salvar turno"}
          </Button>
          <Button type="button" variant="secondary" onClick={props.aoFechar} disabled={salvando}>
            Cancelar
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

// ------------------------------------------------------- folga por função

const descricaoDaRegra = (r: FuncaoComFolga["regra"]) => {
  if (!r) return null;
  const fixa = r.folga_fixa ? `folga fixa ${rotuloDoDia(r.folga_fixa)?.toLowerCase()}` : "folga fixa na ficha";
  const compl = r.dias_complementares.length ? `; complementar: ${r.dias_complementares.map((d) => DIAS_DA_FOLGA.find((x) => x.id === d)?.curto).join(", ")}` : "";
  return `${fixa}; ${domingoNoMeio(r.domingo)}${compl}`;
};

function Folgas(props: { funcoes: FuncaoComFolga[] | null; podeGravar: boolean; aoMudar: () => Promise<void> }) {
  const { funcoes, podeGravar } = props;
  const [editando, setEditando] = useState<FuncaoComFolga | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  async function remover(f: FuncaoComFolga) {
    setErro(null);
    try {
      await removerFolga(f.id);
      await props.aoMudar();
    } catch (e) {
      setErro(mensagem(e, "Não foi possível remover."));
    }
  }

  return (
    <section className="form-section">
      <h3>Folga por função</h3>
      <p className="muted">O dia de folga fixa, o domingo e os dias da folga complementar de cada função da loja. A folga fixa da ficha da pessoa vale no lugar da folga da função.</p>
      {!funcoes && <LoadingState label="Carregando…" />}
      {funcoes && funcoes.length === 0 && <p className="muted">Nenhuma função nos setores desta loja. Cadastre em Operação.</p>}
      {funcoes && funcoes.length > 0 && (
        <div className="data-table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Função</th>
                <th>Regra de folga</th>
                {podeGravar && (
                  <th>
                    <span className="sr-only">Ações</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {funcoes.map((f) => (
                <tr key={f.id}>
                  <td>
                    <strong>{f.nome}</strong>
                    <span className="padrao-obs">{f.setor}</span>
                  </td>
                  <td>{f.regra ? descricaoDaRegra(f.regra) : <span className="muted">sem regra</span>}</td>
                  {podeGravar && (
                    <td className="padrao-acoes">
                      <Button type="button" variant="secondary" size="compact" onClick={() => setEditando(f)}>
                        {f.regra ? "Editar" : "Definir"}
                      </Button>
                      {f.regra && (
                        <Button type="button" variant="ghost" size="compact" onClick={() => void remover(f)}>
                          Remover
                        </Button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Erro texto={erro} />
      {editando && (
        <EditorDeFolga
          key={editando.id}
          funcao={editando}
          aoFechar={() => setEditando(null)}
          aoSalvar={async () => {
            setEditando(null);
            await props.aoMudar();
          }}
        />
      )}
    </section>
  );
}

function EditorDeFolga(props: { funcao: FuncaoComFolga; aoFechar: () => void; aoSalvar: () => Promise<void> }) {
  const r = props.funcao.regra;
  const [fixa, setFixa] = useState<number | null>(r?.folga_fixa ?? null);
  const [domingo, setDomingo] = useState<ModoDeDomingo>(r?.domingo ?? "ALTERNATE");
  const [dias, setDias] = useState<number[]>(r?.dias_complementares ?? [1, 2, 3, 4, 5]);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const aj = {
    referencia: useAjuda("escala.folga_referencia"),
    fixa: useAjuda("escala.folga_fixa"),
    domingo: useAjuda("escala.folga_domingo"),
    complementar: useAjuda("escala.folga_complementar"),
  };

  function aplicar(nome: string) {
    const ref = FOLGAS_DE_REFERENCIA.find((x) => x.nome === nome);
    if (!ref) return;
    setFixa(ref.folga_fixa);
    setDomingo(ref.domingo);
    setDias(ref.dias_complementares);
  }

  async function salvar() {
    const regra = { folga_fixa: fixa, domingo, dias_complementares: domingo === "FIXED_OFF" ? [] : dias };
    const p = problemaDaRegra(regra);
    if (p) {
      setErro(p);
      return;
    }
    setSalvando(true);
    setErro(null);
    try {
      await gravarFolga(props.funcao.id, regra);
      await props.aoSalvar();
    } catch (e) {
      setErro(mensagem(e, "Não foi possível salvar."));
      setSalvando(false);
    }
  }

  return (
    <Dialog title={`Folga de ${props.funcao.nome}`} description="Vale para todas as pessoas da função, menos quem tem folga fixa própria na ficha." onClose={() => !salvando && props.aoFechar()}>
      <form
        className="padrao-editor"
        onSubmit={(e) => {
          e.preventDefault();
          void salvar();
        }}
      >
        <label className="form-field">
          <RotuloDoCampo ajuda={aj.referencia}>Preencher com a referência do cliente</RotuloDoCampo>
          <select {...aj.referencia.campo} value="" onChange={(e) => aplicar(e.target.value)}>
            <option value="">Escolha uma linha da tabela…</option>
            {FOLGAS_DE_REFERENCIA.map((x) => (
              <option key={x.nome} value={x.nome}>
                {x.nome}
              </option>
            ))}
          </select>
        </label>
        <div className="escala-form">
          <label className="form-field">
            <RotuloDoCampo ajuda={aj.fixa}>Folga fixa</RotuloDoCampo>
            <select {...aj.fixa.campo} value={fixa ?? ""} onChange={(e) => setFixa(e.target.value === "" ? null : Number(e.target.value))}>
              <option value="">Na ficha de cada pessoa</option>
              {DIAS_DA_FOLGA.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.rotulo}
                </option>
              ))}
            </select>
          </label>
          <label className="form-field">
            <RotuloDoCampo ajuda={aj.domingo}>Domingo</RotuloDoCampo>
            <select {...aj.domingo.campo} value={domingo} onChange={(e) => setDomingo(e.target.value as ModoDeDomingo)}>
              {MODOS_DE_DOMINGO.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.rotulo}
                </option>
              ))}
            </select>
          </label>
        </div>
        {domingo !== "FIXED_OFF" && (
          <div className="form-field">
            <RotuloDoCampo ajuda={aj.complementar}>Folga complementar pode cair em</RotuloDoCampo>
            <div className="padrao-dias" role="group" {...aj.complementar.campo}>
              {DIAS_DA_FOLGA.map((d) => {
                const marcado = dias.includes(d.id);
                const bloqueado = d.id === fixa;
                return (
                  <button
                    key={d.id}
                    type="button"
                    aria-pressed={marcado && !bloqueado}
                    disabled={bloqueado}
                    aria-label={bloqueado ? `${d.rotulo}: é a folga fixa` : d.rotulo}
                    className={`escala-celula padrao-dia ${marcado && !bloqueado ? "escala-WORK" : "escala-OFF"}`}
                    onClick={() => setDias(marcado ? dias.filter((x) => x !== d.id) : [...dias, d.id].sort((x, y) => x - y))}
                  >
                    {d.curto}
                  </button>
                );
              })}
              <span className="padrao-ajuda">Clique no dia para marcar ou desmarcar. O dia da folga fixa fica de fora.</span>
            </div>
          </div>
        )}
        <Erro texto={erro} />
        <div className="form-actions">
          <Button type="submit" disabled={salvando}>
            {salvando ? "Salvando…" : "Salvar folga"}
          </Button>
          <Button type="button" variant="secondary" onClick={props.aoFechar} disabled={salvando}>
            Cancelar
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

// -------------------------------------------------------- ficha de escala

function Fichas(props: { filial: string; funcoes: FuncaoComFolga[] | null; turnos: TurnoDaLoja[] | null; podeGravar: boolean; versao: number }) {
  const { funcoes, podeGravar } = props;
  const [funcao, setFuncao] = useState("");
  const [pagina, setPagina] = useState(1);
  const [dados, setDados] = useState<PaginaDeFichas | null>(null);
  const [editando, setEditando] = useState<PessoaComFicha | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const ajudaFuncao = useAjuda("escala.ficha_funcao");

  const carregar = useCallback(async () => {
    try {
      setDados(await fetchFichas(props.filial, funcao || null, pagina));
    } catch (e) {
      setErro(mensagem(e, "Falha ao carregar as fichas."));
    }
  }, [props.filial, funcao, pagina]);
  useEffect(() => {
    void carregar();
  }, [carregar, props.versao]);

  const paginas = dados ? Math.max(1, Math.ceil(dados.total / dados.por_pagina)) : 1;

  return (
    <section className="form-section">
      <h3>Ficha de escala</h3>
      <p className="muted">Carga semanal, turno, folga fixa, grupo de domingo e restrições de cada pessoa ativa da loja. Sem salário e sem dado da folha.</p>
      {funcoes && funcoes.length > 0 && (
        <label className="form-field escala-campo-medio">
          <RotuloDoCampo ajuda={ajudaFuncao}>Função</RotuloDoCampo>
          <select
            {...ajudaFuncao.campo}
            value={funcao}
            onChange={(e) => {
              setFuncao(e.target.value);
              setPagina(1);
            }}
          >
            <option value="">Todas as funções</option>
            {funcoes.map((f) => (
              <option key={f.id} value={f.id}>
                {f.nome}
              </option>
            ))}
          </select>
        </label>
      )}
      {!dados && !erro && <LoadingState label="Carregando…" />}
      {dados && dados.total === 0 && <p className="muted">Nenhuma pessoa ativa {funcao ? "nesta função" : "nesta loja"}.</p>}
      {dados && dados.pessoas.length > 0 && (
        <div className="data-table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Pessoa</th>
                <th>Carga semanal</th>
                <th>Turno</th>
                <th>Folga fixa</th>
                <th>Domingo</th>
                <th>Restrições</th>
                {podeGravar && (
                  <th>
                    <span className="sr-only">Ações</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {dados.pessoas.map((p) => (
                <tr key={p.id}>
                  <td>
                    <strong>{p.nome}</strong>
                    <span className="padrao-obs">{p.funcao?.nome ?? "sem função"}</span>
                    {!p.ficha && <Chip>sem ficha</Chip>}
                    {p.ficha?.pode_responder && <Chip tone="info">responde pela loja</Chip>}
                  </td>
                  <td>{p.ficha?.carga_semanal_minutos ? horas(p.ficha.carga_semanal_minutos) : <span className="muted">—</span>}</td>
                  <td>
                    {p.ficha?.turno ? (
                      <>
                        {p.ficha.turno.nome}
                        {p.ficha.turma_almoco && <span className="padrao-obs">almoço às {p.ficha.turma_almoco}</span>}
                        {!p.ficha.turno.ativo && <span className="padrao-obs">turno desativado</span>}
                      </>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                  <td>
                    {p.folga_fixa.dia ? (
                      <>
                        {rotuloDoDia(p.folga_fixa.dia)}
                        <span className="padrao-obs">{p.folga_fixa.origem === "pessoa" ? "da pessoa" : "da função"}</span>
                      </>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                  <td>
                    {rotuloDoDomingo(p.domingo_da_funcao) ?? <span className="muted">função sem regra</span>}
                    {p.ficha?.grupo_domingo && <span className="padrao-obs">grupo {p.ficha.grupo_domingo}</span>}
                  </td>
                  <td>{p.ficha?.restricoes ? "Sim" : <span className="muted">—</span>}</td>
                  {podeGravar && (
                    <td className="padrao-acoes">
                      <Button type="button" variant="secondary" size="compact" onClick={() => setEditando(p)}>
                        {p.ficha ? "Editar" : "Preencher"}
                      </Button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {dados && paginas > 1 && (
        <div className="form-actions">
          <Button type="button" variant="secondary" size="compact" disabled={pagina <= 1} onClick={() => setPagina(pagina - 1)}>
            Anterior
          </Button>
          <span className="muted">
            Página {pagina} de {paginas} ({dados.total} pessoas)
          </span>
          <Button type="button" variant="secondary" size="compact" disabled={pagina >= paginas} onClick={() => setPagina(pagina + 1)}>
            Próxima
          </Button>
        </div>
      )}
      <Erro texto={erro} />
      {editando && (
        <EditorDeFicha
          key={editando.id}
          pessoa={editando}
          turnos={props.turnos ?? []}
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

function EditorDeFicha(props: { pessoa: PessoaComFicha; turnos: TurnoDaLoja[]; aoFechar: () => void; aoSalvar: () => Promise<void> }) {
  const f = props.pessoa.ficha;
  const [carga, setCarga] = useState(textoDosMinutos(f?.carga_semanal_minutos ?? null));
  const [turno, setTurno] = useState(f?.turno?.id ?? "");
  const [fixa, setFixa] = useState<number | null>(f?.folga_fixa ?? null);
  const [grupo, setGrupo] = useState<"A" | "B" | "">(f?.grupo_domingo ?? "");
  const [restricoes, setRestricoes] = useState(f?.restricoes ?? "");
  const [turma, setTurma] = useState(f?.turma_almoco ?? "");
  const [responde, setResponde] = useState(f?.pode_responder ?? false);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const aj = {
    carga: useAjuda("escala.ficha_carga"),
    turno: useAjuda("escala.ficha_turno"),
    fixa: useAjuda("escala.ficha_folga_fixa"),
    grupo: useAjuda("escala.ficha_grupo"),
    restricoes: useAjuda("escala.ficha_restricoes"),
    turma: useAjuda("escala.ficha_turma"),
    responde: useAjuda("escala.ficha_responde"),
  };
  const daFuncao = props.pessoa.folga_fixa.origem === "funcao" ? rotuloDoDia(props.pessoa.folga_fixa.dia) : null;
  /* O turno desativado só aparece para quem já o tem. */
  const opcoes = props.turnos.filter((t) => t.ativo || t.id === f?.turno?.id);
  const horariosDe = (id: string) => props.turnos.find((t) => t.id === id)?.almoco_inicios ?? [];
  /* A turma que saiu do turno só aparece para quem já a tem, no mesmo turno. */
  const turmaAntiga = turma !== "" && !horariosDe(turno).includes(turma);

  async function salvar() {
    const minutos = minutosDoTexto(carga);
    if (minutos === undefined) {
      setErro("Carga semanal: escreva em horas, como 42 ou 42:00.");
      return;
    }
    setSalvando(true);
    setErro(null);
    try {
      await gravarFicha(props.pessoa.id, {
        carga_semanal_minutos: minutos,
        turno: turno || null,
        folga_fixa: fixa,
        grupo_domingo: grupo || null,
        restricoes: restricoes.trim() || null,
        turma_almoco: turma || null,
        pode_responder: responde,
      });
      await props.aoSalvar();
    } catch (e) {
      setErro(mensagem(e, "Não foi possível salvar."));
      setSalvando(false);
    }
  }

  return (
    <Dialog title={`Ficha de escala de ${props.pessoa.nome}`} description={props.pessoa.funcao?.nome ?? "Sem função na ficha da pessoa."} onClose={() => !salvando && props.aoFechar()}>
      <form
        className="padrao-editor"
        onSubmit={(e) => {
          e.preventDefault();
          void salvar();
        }}
      >
        <div className="escala-form">
          <label className="form-field">
            <RotuloDoCampo ajuda={aj.carga}>Carga semanal (horas)</RotuloDoCampo>
            <input {...aj.carga.campo} type="text" inputMode="numeric" maxLength={6} value={carga} onChange={(e) => setCarga(e.target.value)} placeholder="42:00" />
          </label>
          <label className="form-field">
            <RotuloDoCampo ajuda={aj.turno}>Turno</RotuloDoCampo>
            <select
              {...aj.turno.campo}
              value={turno}
              onChange={(e) => {
                setTurno(e.target.value);
                if (!horariosDe(e.target.value).includes(turma)) setTurma("");
              }}
            >
              <option value="">Sem turno</option>
              {opcoes.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.nome} ({t.entrada} às {t.saida}){t.ativo ? "" : " — desativado"}
                </option>
              ))}
            </select>
          </label>
          <label className="form-field">
            <RotuloDoCampo ajuda={aj.turma}>Turma do almoço</RotuloDoCampo>
            <select {...aj.turma.campo} value={turma} disabled={horariosDe(turno).length === 0 && !turmaAntiga} onChange={(e) => setTurma(e.target.value)}>
              <option value="">{horariosDe(turno).length ? "A escala escolhe a cada dia" : "O turno não tem horários de almoço"}</option>
              {horariosDe(turno).map((h) => (
                <option key={h} value={h}>
                  Sempre às {h}
                </option>
              ))}
              {turmaAntiga && <option value={turma}>{turma} — não está mais no turno</option>}
            </select>
          </label>
          <label className="form-field">
            <RotuloDoCampo ajuda={aj.fixa}>Folga fixa</RotuloDoCampo>
            <select {...aj.fixa.campo} value={fixa ?? ""} onChange={(e) => setFixa(e.target.value === "" ? null : Number(e.target.value))}>
              <option value="">{daFuncao ? `A da função (${daFuncao})` : "A da função"}</option>
              {DIAS_DA_FOLGA.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.rotulo}
                </option>
              ))}
            </select>
          </label>
          <label className="form-field">
            <RotuloDoCampo ajuda={aj.grupo}>Grupo de domingo</RotuloDoCampo>
            <select {...aj.grupo.campo} value={grupo} onChange={(e) => setGrupo(e.target.value as "A" | "B" | "")}>
              <option value="">Sem grupo</option>
              <option value="A">Grupo A</option>
              <option value="B">Grupo B</option>
            </select>
          </label>
        </div>
        <label className="escala-check">
          <input type="checkbox" {...aj.responde.campo} checked={responde} onChange={(e) => setResponde(e.target.checked)} />
          <RotuloDoCampo ajuda={aj.responde}>Pode responder pela loja</RotuloDoCampo>
        </label>
        <label className="form-field">
          <RotuloDoCampo ajuda={aj.restricoes}>Restrições de horário</RotuloDoCampo>
          <textarea {...aj.restricoes.campo} rows={3} maxLength={500} value={restricoes} onChange={(e) => setRestricoes(e.target.value)} />
        </label>
        <Erro texto={erro} />
        <div className="form-actions">
          <Button type="submit" disabled={salvando}>
            {salvando ? "Salvando…" : "Salvar ficha"}
          </Button>
          <Button type="button" variant="secondary" onClick={props.aoFechar} disabled={salvando}>
            Cancelar
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

// ---------------------------------------------------- parâmetros da jornada

export function Jornada5x2({ podeGravar }: { podeGravar: boolean }) {
  const [jornada, setJornada] = useState<JornadaDaEscala | null>(null);
  const [form, setForm] = useState({ entre: "", semanal: "", dia: "", ancora: "" });
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const aj = {
    entre: useAjuda("escala.jornada_descanso_entre"),
    semanal: useAjuda("escala.jornada_descanso_semanal"),
    dia: useAjuda("escala.jornada_minutos_dia"),
    ancora: useAjuda("escala.jornada_ancora"),
  };

  const preencher = (j: Omit<JornadaDaEscala, "nome">) =>
    setForm({
      entre: textoDosMinutos(j.descanso_entre_jornadas_minutos),
      semanal: textoDosMinutos(j.descanso_semanal_minutos),
      dia: textoDosMinutos(j.minutos_por_dia),
      ancora: j.domingo_ancora ?? "",
    });

  useEffect(() => {
    fetchJornada()
      .then((r) => {
        setJornada(r.jornada);
        preencher(r.jornada);
      })
      .catch((e) => setErro(mensagem(e, "Falha ao carregar a jornada.")));
  }, []);

  async function salvar() {
    setErro(null);
    setOk(false);
    const entre = minutosDoTexto(form.entre);
    const semanal = minutosDoTexto(form.semanal);
    const dia = minutosDoTexto(form.dia);
    if (entre === undefined || semanal === undefined || dia === undefined) {
      setErro("Escreva as horas como 11:00 ou 8:24.");
      return;
    }
    try {
      const r = await gravarJornada({ descanso_entre_jornadas_minutos: entre, descanso_semanal_minutos: semanal, minutos_por_dia: dia, domingo_ancora: form.ancora || null });
      setJornada(r.jornada);
      setOk(true);
    } catch (e) {
      setErro(mensagem(e, "Não foi possível salvar."));
    }
  }

  return (
    <section className="form-section">
      <h2>{jornada?.nome ?? "Parâmetros da jornada"}</h2>
      <p className="escala-aviso">{AVISO_DA_JORNADA}</p>
      <p className="muted">Campo vazio: não usado. Nenhum número vem preenchido.</p>
      {!jornada && !erro && <LoadingState label="Carregando…" />}
      {jornada && (
        <div className="escala-form">
          <label className="form-field">
            <RotuloDoCampo ajuda={aj.entre}>Descanso entre jornadas</RotuloDoCampo>
            <input {...aj.entre.campo} type="text" inputMode="numeric" maxLength={6} value={form.entre} disabled={!podeGravar} onChange={(e) => setForm({ ...form, entre: e.target.value })} placeholder="HH:MM" />
          </label>
          <label className="form-field">
            <RotuloDoCampo ajuda={aj.semanal}>Descanso semanal</RotuloDoCampo>
            <input {...aj.semanal.campo} type="text" inputMode="numeric" maxLength={6} value={form.semanal} disabled={!podeGravar} onChange={(e) => setForm({ ...form, semanal: e.target.value })} placeholder="HH:MM" />
          </label>
          <label className="form-field">
            <RotuloDoCampo ajuda={aj.dia}>Jornada diária</RotuloDoCampo>
            <input {...aj.dia.campo} type="text" inputMode="numeric" maxLength={6} value={form.dia} disabled={!podeGravar} onChange={(e) => setForm({ ...form, dia: e.target.value })} placeholder="HH:MM" />
          </label>
          <label className="form-field">
            <RotuloDoCampo ajuda={aj.ancora}>Domingo de referência do grupo A</RotuloDoCampo>
            <input {...aj.ancora.campo} type="date" value={form.ancora} disabled={!podeGravar} onChange={(e) => setForm({ ...form, ancora: e.target.value })} />
          </label>
        </div>
      )}
      <Erro texto={erro} />
      {ok && <p className="escala-ok">Parâmetros salvos.</p>}
      {podeGravar && jornada && (
        <div className="form-actions">
          <Button type="button" onClick={salvar}>
            Salvar parâmetros
          </Button>
          <Button type="button" variant="secondary" onClick={() => preencher(JORNADA_DE_REFERENCIA)}>
            Preencher com os valores do cliente
          </Button>
        </div>
      )}
    </section>
  );
}
