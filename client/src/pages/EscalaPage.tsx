import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  duplicarEscala,
  editarCelulas,
  excluirEscala,
  fetchCandidatos,
  fetchEscala,
  gerarEscalaDeNovo,
  retirarEnvioDaEscala,
  voltarParaRascunho,
  type CelulaDaEscala,
  type Escala,
  type PessoaCandidata,
  type TipoDeDia,
} from "@/api/ferramenta-escala";
import { AjudaSolta, RotuloDoCampo, useAjuda } from "@/components/Ajuda";
import { Button } from "@/components/Button";
import { Chip } from "@/components/Chip";
import { Dialog } from "@/components/Dialog";
import { LoadingState } from "@/components/LoadingState";
import { PageHeader } from "@/components/PageHeader";
import {
  AVISO_DAS_REGRAS,
  AVISO_DE_APOIO,
  INICIAL_DO_DIA,
  TIPOS,
  descricaoDoPadrao,
  horas,
  mesPorExtenso,
  mesSeguinte,
  rotuloDaCelula,
  rotuloNaLegenda,
  siglaDoTipo,
} from "@/lib/escala";
import { formatDay } from "@/lib/labels";
import { rotuloDePublicar } from "@/lib/escala-caminho";
import { CaminhoDaEscala, ChipDaSituacao, DevolverEscala, EnviarEscala } from "./EscalaCaminho";
import { ChipDoNivel, CoberturaNaEscala, PadroesERegras, SituacaoDaEscala, useCobertura } from "./EscalaCobertura";
import { IncluirPessoa, SaidaDaEscala, TirarPessoa } from "./EscalaPessoas";
import { PublicarEscala, VersoesDaEscala } from "./EscalaPublicar";
import { ControlesDoRecorte, MarcaDoTurno, avisoDaVizinha, colunasDoRecorte, turnoDaPessoa, useCoresDosTurnos, useRecorte, useVizinha, type Coluna } from "./EscalaRecorte";
import { agruparPorFuncao, filtrarPessoas } from "@/lib/escala-recorte";
import "./escala.css";

/**
 * A grade de uma escala: uma linha por pessoa e uma coluna por dia, com o
 * resumo e os alertas calculados no servidor. Clicar numa célula edita o
 * dia; a célula editada fica marcada e sobrevive a "Gerar de novo". A
 * publicada é só leitura: mostra "Ausente" sem o tipo do afastamento, o
 * aviso no mural e quem já leu, e abre a impressão e a duplicação. Os botões
 * seguem o que o servidor diz que o papel pode, na situação dela. [F2] [F2-2] [5x2-4B]
 */
export function EscalaPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const [escala, setEscala] = useState<Escala | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [editando, setEditando] = useState<{ pessoa: string; dia: string } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [janela, setJanela] = useState<"publicar" | "aprovar" | "enviar" | "devolver" | "duplicar" | "incluir" | "tirar" | "saida" | null>(null);

  const carregar = useCallback(async () => {
    try {
      setEscala((await fetchEscala(id)).escala);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Falha ao carregar a escala.");
    }
  }, [id]);
  useEffect(() => {
    void carregar();
  }, [carregar]);

  const cobertura = useCobertura(escala);
  const porChave = useMemo(() => new Map((escala?.celulas ?? []).map((c) => [`${c.pessoa}|${c.dia}`, c])), [escala]);
  const nomeDe = useMemo(() => new Map((escala?.pessoas ?? []).map((p) => [p.id, p.nome])), [escala]);
  /* Semana, quinzena ou mês, os filtros e o mês vizinho: a conta é sempre a do mês inteiro. [5x2-5B] */
  const { recorte, filtros, mudar: mudarRecorte, dias, busca } = useRecorte(escala?.mes);
  const vizinha = useVizinha<Escala>(escala, dias, false);
  const cores = useCoresDosTurnos(escala?.padrao);
  const turnoDe = useCallback((p: string) => (escala ? turnoDaPessoa(escala.padrao, p)?.nome ?? null : null), [escala]);

  if (erro && !escala) {
    return (
      <p className="form-error" role="alert">
        {erro}
      </p>
    );
  }
  if (!escala) return <LoadingState label="Carregando a escala…" />;

  async function deNovo() {
    setOcupado(true);
    setErro(null);
    try {
      const r = await gerarEscalaDeNovo(id);
      setAviso(
        `Escala gerada de novo. ${r.manuais_mantidas} célula(s) editada(s) à mão mantida(s)` +
          (r.apagadas_fora_da_escala ? `; ${r.apagadas_fora_da_escala} dia(s) fora da escala (antes da entrada, depois do desligamento ou a partir da saída) retirado(s).` : "."),
      );
      await carregar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível gerar de novo.");
    } finally {
      setOcupado(false);
    }
  }

  async function voltar() {
    const comAviso = escala?.aviso && !escala.aviso.retirado;
    const pergunta = comAviso
      ? "Voltar para rascunho? A escala fica editável de novo e o aviso sai do mural. Ao publicar de novo, um aviso novo é criado."
      : "Voltar para rascunho? A escala fica editável de novo.";
    if (!window.confirm(pergunta)) return;
    setOcupado(true);
    setErro(null);
    try {
      const r = await voltarParaRascunho(id);
      setAviso(r.aviso_retirado ? "A escala voltou para rascunho e o aviso saiu do mural." : "A escala voltou para rascunho.");
      await carregar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível voltar para rascunho.");
    } finally {
      setOcupado(false);
    }
  }

  async function retirar() {
    if (!window.confirm("Retirar o envio? A escala volta a ser rascunho e fica editável.")) return;
    setOcupado(true);
    setErro(null);
    try {
      await retirarEnvioDaEscala(id);
      setAviso("Envio retirado. A escala voltou para rascunho.");
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível retirar o envio.");
    } finally {
      /* Se a recusa veio de uma decisão feita enquanto isso, a tela passa a mostrá-la. */
      await carregar();
      setOcupado(false);
    }
  }

  async function mudou(mensagem: string) {
    setJanela(null);
    setEditando(null);
    setErro(null);
    setAviso(mensagem);
    await carregar();
  }

  async function excluir() {
    if (!window.confirm("Excluir este rascunho de escala? As células editadas à mão também saem.")) return;
    setOcupado(true);
    try {
      await excluirEscala(id);
      navigate("/escalas");
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível excluir.");
      setOcupado(false);
    }
  }

  const publicada = escala.situacao === "PUBLISHED";
  const { pode } = escala;
  const editavel = pode.editar;
  /* Fora da gestão central, o afastamento aparece só como "Ausente", em qualquer situação. [5x2-4B] */
  const semTipo = publicada || !pode.regras;
  const titulo = `${escala.filial.name}${escala.setor ? ` — ${escala.setor.name}` : ""}`;
  const resumoDe = new Map(escala.resumo.por_pessoa.map((r) => [r.pessoa, r]));
  /* Os críticos primeiro; a ordem de dentro de cada nível é a do servidor. [5x2-3B] */
  const alertas = [...escala.alertas].sort((a, b) => Number(b.nivel === "CRITICO") - Number(a.nivel === "CRITICO"));
  const alertasGerais = alertas.filter((a) => !a.pessoa);
  const colunas = colunasDoRecorte<Escala>(escala, dias, vizinha);
  const visiveis = filtrarPessoas(escala.pessoas, filtros, turnoDe);
  const grupos = filtros.agrupar ? agruparPorFuncao(visiveis) : [{ funcao: null, pessoas: visiveis }];
  const noMes = recorte.visao === "mes" ? "" : " no mês";
  const trabalhandoDe = new Map(escala.resumo.por_dia.map((d) => [d.dia, d.trabalhando]));
  const trabalhandoNo = (d: Coluna<Escala>) =>
    d.de === "esta" ? trabalhandoDe.get(d.dia) ?? null : d.de === "vizinha" ? d.escala.resumo.por_dia.find((x) => x.dia === d.dia)?.trabalhando ?? null : null;
  const alertasPorPessoa = escala.pessoas
    .map((p) => ({ p, alertas: alertas.filter((a) => a.pessoa === p.id) }))
    .filter((x) => x.alertas.length > 0);

  return (
    <div className="escala-pagina">
      <PageHeader title={`Escala de ${mesPorExtenso(escala.mes)}`} description={titulo} />
      <p className="escala-aviso">{AVISO_DE_APOIO}</p>
      <div className="escala-meta">
        <ChipDaSituacao situacao={escala.situacao} />
        <span>
          Padrão: <strong>{escala.padrao.nome}</strong> · {descricaoDoPadrao(escala.padrao)}
        </span>
        <span>{escala.trabalha_feriado ? "Trabalha em feriado" : "Folga em feriado"}</span>
        {escala.cobertura_minima !== null && <span>Cobertura mínima: {escala.cobertura_minima} por dia</span>}
      </div>
      <div className="form-actions">
        <Link className="btn btn-secondary" to="/escalas">
          Voltar às escalas
        </Link>
        {pode.publicar && (
          <Button type="button" onClick={() => setJanela("publicar")} disabled={ocupado}>
            {rotuloDePublicar(escala.situacao)}
          </Button>
        )}
        {pode.aprovar && (
          <Button type="button" variant="secondary" onClick={() => setJanela("aprovar")} disabled={ocupado}>
            Aprovar sem publicar
          </Button>
        )}
        {pode.devolver && (
          <Button type="button" variant="secondary" onClick={() => setJanela("devolver")} disabled={ocupado}>
            Devolver
          </Button>
        )}
        {pode.enviar && (
          <Button type="button" variant={pode.publicar ? "secondary" : "primary"} onClick={() => setJanela("enviar")} disabled={ocupado}>
            Enviar para aprovação
          </Button>
        )}
        {/* Quem pode devolver com o motivo não precisa do atalho de quem enviou. */}
        {pode.retirar && !pode.devolver && (
          <Button type="button" variant="secondary" onClick={retirar} disabled={ocupado}>
            Retirar o envio
          </Button>
        )}
        {editavel && (
          <>
            <Button type="button" variant="secondary" onClick={deNovo} disabled={ocupado}>
              Gerar de novo
            </Button>
            <Button type="button" variant="secondary" onClick={() => setJanela("incluir")} disabled={ocupado}>
              Incluir pessoa
            </Button>
            <Button type="button" variant="secondary" onClick={() => setJanela("saida")} disabled={ocupado}>
              Saída da escala
            </Button>
            {escala.pessoas.some((p) => p.pode_tirar) && (
              <Button type="button" variant="secondary" onClick={() => setJanela("tirar")} disabled={ocupado}>
                Tirar da escala
              </Button>
            )}
            {escala.versoes === 0 && (
              <Button type="button" variant="secondary" onClick={excluir} disabled={ocupado}>
                Excluir rascunho
              </Button>
            )}
          </>
        )}
        {publicada && (
          <Link className="btn btn-secondary" to={`/escalas/${encodeURIComponent(id)}/imprimir${busca ? `?${busca}` : ""}`}>
            Imprimir
          </Link>
        )}
        {publicada && pode.duplicar && (
          <Button type="button" variant="secondary" onClick={() => setJanela("duplicar")} disabled={ocupado}>
            Duplicar para outro mês
          </Button>
        )}
        {pode.voltar && (
          <Button type="button" variant="secondary" onClick={voltar} disabled={ocupado}>
            Voltar para rascunho
          </Button>
        )}
      </div>
      {escala.caminho && <CaminhoDaEscala caminho={escala.caminho} />}
      {publicada && <Publicacao escala={escala} />}
      {aviso && <p className="escala-ok">{aviso}</p>}
      {erro && (
        <p className="form-error" role="alert">
          {erro}
        </p>
      )}

      {pode.acompanhar && <SituacaoDaEscala escala={escala} cobertura={cobertura} />}

      <div className="escala-legenda" aria-label="Legenda">
        {TIPOS.map((t) => (
          <span key={t.id} className={`escala-celula escala-${t.id}`}>
            {t.sigla} <span className="muted">{rotuloNaLegenda(t.id, semTipo)}</span>
          </span>
        ))}
        <span className="muted">• editada à mão · — fora da escala (antes da entrada, depois do desligamento ou a partir da saída)</span>
      </div>

      <ControlesDoRecorte
        mes={escala.mes}
        recorte={recorte}
        filtros={filtros}
        dias={dias}
        pessoas={escala.pessoas}
        turnoDe={turnoDe}
        aoMudar={mudarRecorte}
      />
      {avisoDaVizinha(vizinha, false) && <p className="muted recorte-aviso">{avisoDaVizinha(vizinha, false)}</p>}

      <div className="escala-grade-wrap">
        <table className="escala-grade">
          <thead>
            <tr>
              <th scope="col" className="escala-nome">
                Pessoa
              </th>
              {colunas.map((d) => (
                <th
                  key={d.dia}
                  scope="col"
                  className={`${d.dia_da_semana === 0 ? "escala-domingo" : ""} ${d.feriado ? "escala-feriado" : ""} ${d.de === "esta" ? "" : "escala-de-fora"}`}
                  title={d.feriado ? "Feriado" : d.de === "esta" ? undefined : `De ${mesPorExtenso(d.dia.slice(0, 7))}`}
                >
                  <span>{Number(d.dia.slice(8))}</span>
                  <span className="escala-inicial">{INICIAL_DO_DIA[d.dia_da_semana]}</span>
                </th>
              ))}
              <th scope="col">Folgas{noMes}</th>
              <th scope="col">Dom.{noMes}</th>
              <th scope="col">Horas{noMes}</th>
            </tr>
          </thead>
          <tbody>
            {visiveis.length === 0 && (
              <tr>
                <td colSpan={colunas.length + 4} className="muted">
                  Ninguém com esses filtros.
                </td>
              </tr>
            )}
            {grupos.map((g) => (
              <Fragment key={g.funcao ?? "—"}>
                {filtros.agrupar && (
                  <tr className="escala-grupo">
                    <th scope="colgroup" colSpan={colunas.length + 4}>
                      {g.funcao ?? "Sem função"} <span className="muted">· {g.pessoas.length}</span>
                    </th>
                  </tr>
                )}
                {g.pessoas.map((p) => {
              const r = resumoDe.get(p.id);
              const turno = turnoDaPessoa(escala.padrao, p.id);
              const cor = turno ? cores.get(turno.nome) : undefined;
              return (
                <tr key={p.id}>
                  <th scope="row" className="escala-nome">
                    {p.nome}
                    {p.funcao && !filtros.agrupar && <span className="muted"> {p.funcao}</span>}
                    {turno && <MarcaDoTurno nome={turno.nome} cor={cor} />}
                    {p.admitido_em && p.admitido_em > escala.dias[0].dia && (
                      <Chip tone="info">
                        começa em {p.admitido_em.slice(8, 10)}/{p.admitido_em.slice(5, 7)}
                      </Chip>
                    )}
                    {p.desligado_em && <Chip tone="warning">desligado em {p.desligado_em.slice(8, 10)}/{p.desligado_em.slice(5, 7)}</Chip>}
                    {p.sai_em && (
                      <Chip tone="warning">
                        sai em {p.sai_em.slice(8, 10)}/{p.sai_em.slice(5, 7)}
                      </Chip>
                    )}
                  </th>
                  {colunas.map((d) => {
                    if (d.de !== "esta") return <CelulaDeFora key={d.dia} coluna={d} pessoa={p.id} nome={p.nome} />;
                    const fora = Boolean((p.desligado_em && d.dia > p.desligado_em) || (p.admitido_em && d.dia < p.admitido_em) || (p.sai_em && d.dia >= p.sai_em));
                    const c = porChave.get(`${p.id}|${d.dia}`);
                    const rotulo = fora ? "fora da escala" : c ? descreverCelula(c, semTipo) : "sem célula";
                    const doTurno = c && cor !== undefined && (c.tipo === "WORK" || c.tipo === "HOLIDAY_WORKED") ? ` escala-com-turno turno-cor-${cor}` : "";
                    return (
                      <td key={d.dia} className={d.dia_da_semana === 0 ? "escala-domingo" : ""}>
                        {fora || !c ? (
                          <span className="escala-celula escala-fora" title={rotulo}>
                            —
                          </span>
                        ) : editavel ? (
                          <button
                            type="button"
                            className={`escala-celula escala-${c.tipo}${doTurno} ${editando?.pessoa === p.id && editando.dia === d.dia ? "escala-selecionada" : ""}`}
                            title={`${p.nome}, ${d.dia.slice(8, 10)}/${d.dia.slice(5, 7)}: ${rotulo}`}
                            aria-label={`${p.nome}, dia ${Number(d.dia.slice(8))}: ${rotulo}`}
                            onClick={() => setEditando({ pessoa: p.id, dia: d.dia })}
                          >
                            {siglaDoTipo(c.tipo)}
                            {c.manual && <span className="escala-manual">•</span>}
                          </button>
                        ) : (
                          <span className={`escala-celula escala-${c.tipo}${doTurno}`} title={rotulo}>
                            {siglaDoTipo(c.tipo)}
                            {c.manual && <span className="escala-manual">•</span>}
                          </span>
                        )}
                      </td>
                    );
                  })}
                  <td>{r?.folgas ?? 0}</td>
                  <td>{r?.domingos_trabalhados ?? 0}</td>
                  <td>
                    {r && r.minutos > 0 ? horas(r.minutos) : "—"}
                    {r && r.dias_sem_horas > 0 && (
                      <span className="muted">
                        {" "}
                        {r.minutos > 0 ? "+ " : ""}
                        {r.dias_sem_horas} dia(s) sem horas <AjudaSolta chave="escala.sem_horas" rotulo="Dias sem horas" />
                      </span>
                    )}
                  </td>
                </tr>
              );
                })}
              </Fragment>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" className="escala-nome">
                Trabalhando
              </th>
              {colunas.map((d) => {
                const t = trabalhandoNo(d);
                return (
                  <td key={d.dia} className={d.de === "esta" && escala.cobertura_minima !== null && t !== null && t < escala.cobertura_minima ? "escala-abaixo" : ""}>
                    {t ?? "—"}
                  </td>
                );
              })}
              <td colSpan={3} />
            </tr>
          </tfoot>
        </table>
      </div>

      {editando && editavel && (
        <EditorDeCelula
          key={`${editando.pessoa}|${editando.dia}`}
          escala={id}
          nome={nomeDe.get(editando.pessoa) ?? ""}
          dia={editando.dia}
          atual={porChave.get(`${editando.pessoa}|${editando.dia}`) ?? null}
          pessoa={editando.pessoa}
          semTipo={semTipo}
          comAlmoco={Boolean(escala.padrao.pessoas?.[editando.pessoa]?.turno?.almocoMinutos || porChave.get(`${editando.pessoa}|${editando.dia}`)?.intervalo)}
          aoFechar={() => setEditando(null)}
          aoSalvar={async () => {
            setEditando(null);
            await carregar();
          }}
        />
      )}

      {(janela === "publicar" || janela === "aprovar") && <PublicarEscala escala={escala} modo={janela} aoFechar={() => setJanela(null)} aoPublicar={mudou} />}
      {janela === "enviar" && <EnviarEscala escala={escala} aoFechar={() => setJanela(null)} aoEnviar={mudou} />}
      {janela === "devolver" && <DevolverEscala escala={escala} aoFechar={() => setJanela(null)} aoDevolver={mudou} />}
      {janela === "incluir" && <IncluirPessoa escala={escala} aoFechar={() => setJanela(null)} aoIncluir={mudou} />}
      {janela === "tirar" && <TirarPessoa escala={escala} aoFechar={() => setJanela(null)} aoTirar={mudou} />}
      {janela === "saida" && <SaidaDaEscala escala={escala} aoFechar={() => setJanela(null)} aoMudar={mudou} />}
      {janela === "duplicar" && <DuplicarEscala escala={escala} aoFechar={() => setJanela(null)} />}

      {pode.acompanhar && <CoberturaNaEscala escala={escala} cobertura={cobertura} />}

      {pode.acompanhar && (
        <section className="form-section">
          <h2>Alertas</h2>
          <p className="muted">{AVISO_DAS_REGRAS} Os dias seguidos e os descansos contam também as escalas da pessoa nos meses vizinhos.</p>
          {escala.alertas.length === 0 && <p>Nenhum alerta com as regras atuais.</p>}
          {alertasGerais.length > 0 && (
            <ul className="escala-alertas">
              {alertasGerais.map((a, i) => (
                <li key={i}>
                  <ChipDoNivel nivel={a.nivel} /> {a.mensagem}
                </li>
              ))}
            </ul>
          )}
          {alertasPorPessoa.map(({ p, alertas }) => (
            <div key={p.id}>
              <h3>{p.nome}</h3>
              <ul className="escala-alertas">
                {alertas.map((a, i) => (
                  <li key={i}>
                    <ChipDoNivel nivel={a.nivel} /> {a.mensagem}
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <p className="muted">
            Limites em <PadroesERegras abre={pode.regras} />.
          </p>
        </section>
      )}

      <VersoesDaEscala escala={escala} />
    </div>
  );
}

/** O dia de outro mês na semana ou quinzena: só leitura, da escala daquele mês ou vazio. [5x2-5B] */
function CelulaDeFora({ coluna: d, pessoa, nome }: { coluna: Exclude<Coluna<Escala>, { de: "esta" }>; pessoa: string; nome: string }) {
  const dom = d.dia_da_semana === 0 ? "escala-domingo " : "";
  if (d.de === "sem") {
    return (
      <td className={`${dom}escala-de-fora`}>
        <span className="escala-celula escala-fora" title="sem escala neste mês">
          ·
        </span>
      </td>
    );
  }
  const quem = d.escala.pessoas.find((p) => p.id === pessoa);
  const fora = !quem || Boolean((quem.desligado_em && d.dia > quem.desligado_em) || (quem.admitido_em && d.dia < quem.admitido_em) || (quem.sai_em && d.dia >= quem.sai_em));
  const c = fora ? undefined : d.escala.celulas.find((x) => x.pessoa === pessoa && x.dia === d.dia);
  const semTipo = d.escala.situacao === "PUBLISHED" || !d.escala.pode.regras;
  const rotulo = !quem ? "fora da escala deste mês" : fora ? "fora da escala" : c ? descreverCelula(c, semTipo) : "sem célula";
  return (
    <td className={`${dom}escala-de-fora`}>
      <span className={`escala-celula ${c ? `escala-${c.tipo}` : "escala-fora"}`} title={`${nome}, ${d.dia.slice(8, 10)}/${d.dia.slice(5, 7)}: ${rotulo}`}>
        {c ? siglaDoTipo(c.tipo) : "—"}
      </span>
    </td>
  );
}

function descreverCelula(c: CelulaDaEscala, semTipo: boolean): string {
  const partes = [rotuloDaCelula(c, semTipo)];
  if (c.inicio && c.fim) partes.push(`${c.inicio}–${c.fim}`);
  if (c.almoco) partes.push(`almoço às ${c.almoco}`);
  if (c.observacao) partes.push(c.observacao);
  if (c.manual) partes.push("editada à mão");
  return partes.join(" · ");
}

function EditorDeCelula(props: {
  escala: string;
  pessoa: string;
  nome: string;
  dia: string;
  atual: CelulaDaEscala | null;
  semTipo: boolean;
  /** A pessoa tem almoço no turno ou na célula: só aí há o que marcar. [5x2-3] */
  comAlmoco: boolean;
  aoFechar: () => void;
  aoSalvar: () => Promise<void>;
}) {
  const [tipo, setTipo] = useState<TipoDeDia>(props.atual?.tipo ?? "WORK");
  const [inicio, setInicio] = useState(props.atual?.inicio ?? "");
  const [fim, setFim] = useState(props.atual?.fim ?? "");
  const [almoco, setAlmoco] = useState(props.atual?.almoco ?? "");
  const [observacao, setObservacao] = useState(props.atual?.observacao ?? "");
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const ajudaAlmoco = useAjuda("escala.celula_almoco");
  /* O almoço só existe em dia de trabalho com horário; fora disso, não vai. */
  const temAlmoco = (tipo === "WORK" || tipo === "HOLIDAY_WORKED") && Boolean(inicio && fim);

  async function salvar() {
    setSalvando(true);
    setErro(null);
    try {
      await editarCelulas(props.escala, [
        { pessoa: props.pessoa, dia: props.dia, tipo, inicio: inicio || null, fim: fim || null, almoco: temAlmoco ? almoco || null : null, observacao: observacao.trim() || null },
      ]);
      await props.aoSalvar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível salvar.");
      setSalvando(false);
    }
  }

  return (
    <section className="form-section escala-editor" aria-label="Editar o dia">
      <h2>
        {props.nome}, {props.dia.slice(8, 10)}/{props.dia.slice(5, 7)}
      </h2>
      {props.atual?.tipo === "LEAVE" && props.atual.afastamento && <p className="muted">Pedido: {props.atual.afastamento}.</p>}
      <div className="escala-form">
        <label className="form-field">
          Tipo do dia
          <select value={tipo} onChange={(e) => setTipo(e.target.value as TipoDeDia)}>
            {TIPOS.map((t) => (
              <option key={t.id} value={t.id}>
                {rotuloNaLegenda(t.id, props.semTipo)}
              </option>
            ))}
          </select>
        </label>
        <label className="form-field">
          Início (opcional)
          <input type="time" value={inicio} onChange={(e) => setInicio(e.target.value)} />
        </label>
        <label className="form-field">
          Fim (opcional)
          <input type="time" value={fim} onChange={(e) => setFim(e.target.value)} />
        </label>
        {props.comAlmoco && (
          <label className="form-field">
            <RotuloDoCampo ajuda={ajudaAlmoco}>Início do almoço (opcional)</RotuloDoCampo>
            <input type="time" {...ajudaAlmoco.campo} value={temAlmoco ? almoco : ""} disabled={!temAlmoco} onChange={(e) => setAlmoco(e.target.value)} />
          </label>
        )}
        <label className="form-field">
          Observação (opcional)
          <input type="text" maxLength={200} value={observacao} onChange={(e) => setObservacao(e.target.value)} />
        </label>
      </div>
      <p className="muted">Fim antes do início atravessa a meia-noite (22:00 a 06:00 = 8h).</p>
      {erro && (
        <p className="form-error" role="alert">
          {erro}
        </p>
      )}
      <div className="form-actions">
        <Button type="button" onClick={salvar} disabled={salvando}>
          {salvando ? "Salvando…" : "Salvar o dia"}
        </Button>
        <Button type="button" variant="secondary" onClick={props.aoFechar} disabled={salvando}>
          Cancelar
        </Button>
      </div>
    </section>
  );
}

/** Quem publicou, quando, e o aviso no mural com "lido por N de M". [F2-2] */
function Publicacao({ escala }: { escala: Escala }) {
  const a = escala.aviso;
  return (
    <section className="escala-publicacao" aria-label="Publicação">
      <p>
        Publicada em {formatDay(escala.publicada_em)}
        {escala.publicada_por ? ` por ${escala.publicada_por}` : ""}. A escala está só leitura{escala.pode.voltar ? ": para mudar, volte para rascunho" : ""}.
      </p>
      {!a && <p className="muted">Publicada sem aviso no mural.</p>}
      {a && a.retirado && <p>O aviso desta escala foi retirado do mural.{escala.pode.voltar ? " Voltar para rascunho e publicar de novo cria um aviso novo." : ""}</p>}
      {a && !a.retirado && (
        <>
          <p>
            Aviso no mural: <strong>lido por {a.lidos} de {a.pessoas}</strong> {a.pessoas === 1 ? "pessoa" : "pessoas"} da escala.{" "}
            <Link to={`/mural?open=${encodeURIComponent(a.id)}`}>Abrir no mural</Link>
          </p>
          <p className="muted">
            "Lido" é a leitura do mural: abrir o aviso, tocar nele no sino ou marcar tudo como lido. Aqui contam só as pessoas da escala; o mural
            conta todos que receberam o aviso. Quem mudou de filial depois de gerada a escala não recebe o aviso e aparece como não lido.
            {a.corrigido ? " O texto do aviso foi corrigido no mural e pode não ser mais o gerado pela escala." : ""}
          </p>
        </>
      )}
    </section>
  );
}

/**
 * Duplicar para outro mês: filial, setor e padrão vêm da origem e não mudam.
 * As pessoas da origem que ainda são candidatas vêm marcadas, com a mesma
 * defasagem; as candidatas novas vêm desmarcadas. [F2-2]
 */
function DuplicarEscala(props: { escala: Escala; aoFechar: () => void }) {
  const e = props.escala;
  const navigate = useNavigate();
  const [mes, setMes] = useState(mesSeguinte(e.mes));
  const [cobertura, setCobertura] = useState(e.cobertura_minima === null ? "" : String(e.cobertura_minima));
  const [candidatas, setCandidatas] = useState<PessoaCandidata[] | null>(null);
  const [marcadas, setMarcadas] = useState<Record<string, boolean>>({});
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const ajudaMes = useAjuda("escala.duplicar_mes");
  const defasagemDe = useMemo(() => new Map(e.pessoas.map((p) => [p.id, p.defasagem])), [e]);
  /* Quem tem saída marcada deixou esta escala: vem desmarcado. */
  const sairamDaEscala = useMemo(() => new Set(e.pessoas.filter((p) => p.sai_em).map((p) => p.id)), [e]);

  useEffect(() => {
    fetchCandidatos(e.filial.id, e.setor?.id ?? null)
      .then((r) => {
        setCandidatas(r.pessoas);
        setMarcadas(Object.fromEntries(r.pessoas.map((p) => [p.id, defasagemDe.has(p.id) && !sairamDaEscala.has(p.id)])));
      })
      .catch((x) => setErro(x instanceof Error ? x.message : "Falha ao carregar as pessoas."));
  }, [e.filial.id, e.setor, defasagemDe, sairamDaEscala]);

  const novas = (candidatas ?? []).filter((p) => !defasagemDe.has(p.id));
  const daOrigem = (candidatas ?? []).filter((p) => defasagemDe.has(p.id));
  const sairam = e.pessoas.filter((p) => !(candidatas ?? []).some((c) => c.id === p.id));
  const escolhidas = (candidatas ?? []).filter((p) => marcadas[p.id]);

  async function duplicar() {
    setEnviando(true);
    setErro(null);
    try {
      const r = await duplicarEscala(e.id, {
        mes,
        pessoas: escolhidas.map((p) => ({ id: p.id, defasagem: defasagemDe.get(p.id) ?? null })),
        cobertura_minima: cobertura === "" ? null : Number(cobertura),
      });
      navigate(`/escalas/${encodeURIComponent(r.escala.id)}`);
    } catch (x) {
      setErro(x instanceof Error ? x.message : "Não foi possível duplicar.");
      setEnviando(false);
    }
  }

  const caixa = (p: PessoaCandidata) => (
    <li key={p.id}>
      <label className="escala-check">
        <input type="checkbox" checked={Boolean(marcadas[p.id])} onChange={(x) => setMarcadas({ ...marcadas, [p.id]: x.target.checked })} />
        {p.nome}
        {p.funcao && <span className="muted"> · {p.funcao}</span>}
        {defasagemDe.has(p.id) && e.padrao.tipo === "CYCLE" && <span className="muted"> · defasagem {defasagemDe.get(p.id)}</span>}
      </label>
    </li>
  );

  return (
    <Dialog
      title="Duplicar para outro mês"
      description="O rascunho novo usa o padrão desta escala, mesmo que o padrão tenha mudado, e os feriados e afastamentos do mês escolhido. Os dias editados à mão não vêm."
      onClose={props.aoFechar}
    >
      <dl className="escala-fixos">
        <dt>Filial</dt>
        <dd>{e.filial.name}</dd>
        <dt>Setor</dt>
        <dd>{e.setor?.name ?? "Filial inteira"}</dd>
        <dt>Padrão</dt>
        <dd>
          {e.padrao.nome} · {descricaoDoPadrao(e.padrao)}
        </dd>
        <dt>Feriado</dt>
        <dd>{e.trabalha_feriado ? "Trabalha em feriado" : "Folga em feriado"}</dd>
      </dl>
      <div className="escala-form">
        <label className="form-field">
          <RotuloDoCampo ajuda={ajudaMes}>Mês</RotuloDoCampo>
          <input type="month" {...ajudaMes.campo} value={mes} onChange={(x) => setMes(x.target.value)} />
        </label>
        <label className="form-field">
          Cobertura mínima por dia (opcional)
          <input type="number" min={1} max={200} value={cobertura} onChange={(x) => setCobertura(x.target.value)} placeholder="sem alerta" />
        </label>
      </div>
      {!candidatas && !erro && <LoadingState label="Carregando as pessoas…" />}
      {candidatas && (
        <fieldset className="escala-pessoas">
          <legend>
            Pessoas ({escolhidas.length} de {candidatas.length})
          </legend>
          {daOrigem.length > 0 && <ul>{daOrigem.map(caixa)}</ul>}
          {novas.length > 0 && (
            <>
              <p className="muted">Entraram na filial{e.setor ? " ou no setor" : ""} depois desta escala:</p>
              <ul>{novas.map(caixa)}</ul>
            </>
          )}
          {sairam.length > 0 && (
            <p className="muted">Não estão mais na filial{e.setor ? " ou no setor" : ""}, ou foram desligadas: {sairam.map((p) => p.nome).join(", ")}.</p>
          )}
        </fieldset>
      )}
      {erro && (
        <p className="form-error" role="alert">
          {erro}
        </p>
      )}
      <div className="form-actions">
        <Button type="button" onClick={duplicar} disabled={enviando || !mes || mes === e.mes || escolhidas.length === 0}>
          {enviando ? "Duplicando…" : "Criar o rascunho"}
        </Button>
        <Button type="button" variant="secondary" onClick={props.aoFechar} disabled={enviando}>
          Cancelar
        </Button>
      </div>
    </Dialog>
  );
}
