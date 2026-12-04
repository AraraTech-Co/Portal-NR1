import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  editarCelulas,
  excluirEscala,
  fetchEscala,
  gerarEscalaDeNovo,
  type CelulaDaEscala,
  type Escala,
  type TipoDeDia,
} from "@/api/ferramenta-escala";
import { Button } from "@/components/Button";
import { Chip } from "@/components/Chip";
import { LoadingState } from "@/components/LoadingState";
import { PageHeader } from "@/components/PageHeader";
import { AVISO_DAS_REGRAS, AVISO_DE_APOIO, INICIAL_DO_DIA, TIPOS, descricaoDoPadrao, horas, mesPorExtenso, rotuloDoTipo, siglaDoTipo } from "@/lib/escala";
import { useModuleAccess } from "@/lib/module-access";
import "./escala.css";

/**
 * A grade de uma escala: uma linha por pessoa e uma coluna por dia, com o
 * resumo e os alertas calculados no servidor. Clicar numa célula edita o
 * dia; a célula editada fica marcada e sobrevive a "Gerar de novo". [F2]
 */
export function EscalaPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const { canWrite } = useModuleAccess("ferramenta_escala");
  const [escala, setEscala] = useState<Escala | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [editando, setEditando] = useState<{ pessoa: string; dia: string } | null>(null);
  const [ocupado, setOcupado] = useState(false);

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

  const porChave = useMemo(() => new Map((escala?.celulas ?? []).map((c) => [`${c.pessoa}|${c.dia}`, c])), [escala]);
  const nomeDe = useMemo(() => new Map((escala?.pessoas ?? []).map((p) => [p.id, p.nome])), [escala]);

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
          (r.apagadas_fora_da_escala ? `; ${r.apagadas_fora_da_escala} dia(s) depois de desligamento retirado(s).` : "."),
      );
      await carregar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível gerar de novo.");
    } finally {
      setOcupado(false);
    }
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

  const titulo = `${escala.filial.name}${escala.setor ? ` — ${escala.setor.name}` : ""}`;
  const resumoDe = new Map(escala.resumo.por_pessoa.map((r) => [r.pessoa, r]));
  const alertasGerais = escala.alertas.filter((a) => !a.pessoa);
  const alertasPorPessoa = escala.pessoas
    .map((p) => ({ p, alertas: escala.alertas.filter((a) => a.pessoa === p.id) }))
    .filter((x) => x.alertas.length > 0);

  return (
    <div className="escala-pagina">
      <PageHeader title={`Escala de ${mesPorExtenso(escala.mes)}`} description={titulo} />
      <p className="escala-aviso">{AVISO_DE_APOIO}</p>
      <div className="escala-meta">
        <Chip tone="info">Rascunho</Chip>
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
        {canWrite && (
          <>
            <Button type="button" variant="secondary" onClick={deNovo} disabled={ocupado}>
              Gerar de novo
            </Button>
            <Button type="button" variant="secondary" onClick={excluir} disabled={ocupado}>
              Excluir rascunho
            </Button>
          </>
        )}
      </div>
      {aviso && <p className="escala-ok">{aviso}</p>}
      {erro && (
        <p className="form-error" role="alert">
          {erro}
        </p>
      )}

      <div className="escala-legenda" aria-label="Legenda">
        {TIPOS.map((t) => (
          <span key={t.id} className={`escala-celula escala-${t.id}`}>
            {t.sigla} <span className="muted">{t.rotulo}</span>
          </span>
        ))}
        <span className="muted">• editada à mão · — fora da escala (desligado)</span>
      </div>

      <div className="escala-grade-wrap">
        <table className="escala-grade">
          <thead>
            <tr>
              <th scope="col" className="escala-nome">
                Pessoa
              </th>
              {escala.dias.map((d) => (
                <th
                  key={d.dia}
                  scope="col"
                  className={`${d.dia_da_semana === 0 ? "escala-domingo" : ""} ${d.feriado ? "escala-feriado" : ""}`}
                  title={d.feriado ? "Feriado" : undefined}
                >
                  <span>{Number(d.dia.slice(8))}</span>
                  <span className="escala-inicial">{INICIAL_DO_DIA[d.dia_da_semana]}</span>
                </th>
              ))}
              <th scope="col">Folgas</th>
              <th scope="col">Dom.</th>
              <th scope="col">Horas</th>
            </tr>
          </thead>
          <tbody>
            {escala.pessoas.map((p) => {
              const r = resumoDe.get(p.id);
              return (
                <tr key={p.id}>
                  <th scope="row" className="escala-nome">
                    {p.nome}
                    {p.funcao && <span className="muted"> {p.funcao}</span>}
                    {p.desligado_em && <Chip tone="warning">desligado em {p.desligado_em.slice(8, 10)}/{p.desligado_em.slice(5, 7)}</Chip>}
                  </th>
                  {escala.dias.map((d) => {
                    const fora = Boolean(p.desligado_em && d.dia > p.desligado_em);
                    const c = porChave.get(`${p.id}|${d.dia}`);
                    const rotulo = fora ? "fora da escala" : c ? descreverCelula(c) : "sem célula";
                    return (
                      <td key={d.dia} className={d.dia_da_semana === 0 ? "escala-domingo" : ""}>
                        {fora || !c ? (
                          <span className="escala-celula escala-fora" title={rotulo}>
                            —
                          </span>
                        ) : canWrite ? (
                          <button
                            type="button"
                            className={`escala-celula escala-${c.tipo} ${editando?.pessoa === p.id && editando.dia === d.dia ? "escala-selecionada" : ""}`}
                            title={`${p.nome}, ${d.dia.slice(8, 10)}/${d.dia.slice(5, 7)}: ${rotulo}`}
                            aria-label={`${p.nome}, dia ${Number(d.dia.slice(8))}: ${rotulo}`}
                            onClick={() => setEditando({ pessoa: p.id, dia: d.dia })}
                          >
                            {siglaDoTipo(c.tipo)}
                            {c.manual && <span className="escala-manual">•</span>}
                          </button>
                        ) : (
                          <span className={`escala-celula escala-${c.tipo}`} title={rotulo}>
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
                      <span className="muted" title="Dias de trabalho sem horário nem horas no padrão">
                        {" "}
                        {r.minutos > 0 ? "+ " : ""}
                        {r.dias_sem_horas} dia(s) sem horas
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" className="escala-nome">
                Trabalhando
              </th>
              {escala.resumo.por_dia.map((d) => (
                <td
                  key={d.dia}
                  className={escala.cobertura_minima !== null && d.trabalhando < escala.cobertura_minima ? "escala-abaixo" : ""}
                >
                  {d.trabalhando}
                </td>
              ))}
              <td colSpan={3} />
            </tr>
          </tfoot>
        </table>
      </div>

      {editando && canWrite && (
        <EditorDeCelula
          key={`${editando.pessoa}|${editando.dia}`}
          escala={id}
          nome={nomeDe.get(editando.pessoa) ?? ""}
          dia={editando.dia}
          atual={porChave.get(`${editando.pessoa}|${editando.dia}`) ?? null}
          pessoa={editando.pessoa}
          aoFechar={() => setEditando(null)}
          aoSalvar={async () => {
            setEditando(null);
            await carregar();
          }}
        />
      )}

      <section className="form-section">
        <h2>Alertas</h2>
        <p className="muted">{AVISO_DAS_REGRAS} Contam só os dias deste mês.</p>
        {escala.alertas.length === 0 && <p>Nenhum alerta com as regras atuais.</p>}
        {alertasGerais.length > 0 && (
          <ul className="escala-alertas">
            {alertasGerais.map((a, i) => (
              <li key={i}>{a.mensagem}</li>
            ))}
          </ul>
        )}
        {alertasPorPessoa.map(({ p, alertas }) => (
          <div key={p.id}>
            <h3>{p.nome}</h3>
            <ul className="escala-alertas">
              {alertas.map((a, i) => (
                <li key={i}>{a.mensagem}</li>
              ))}
            </ul>
          </div>
        ))}
        <p className="muted">
          Limites em <Link to="/escalas/configuracao">Padrões e regras</Link>.
        </p>
      </section>
    </div>
  );
}

function descreverCelula(c: CelulaDaEscala): string {
  const partes = [c.tipo === "LEAVE" && c.afastamento ? c.afastamento : rotuloDoTipo(c.tipo)];
  if (c.inicio && c.fim) partes.push(`${c.inicio}–${c.fim}`);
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
  aoFechar: () => void;
  aoSalvar: () => Promise<void>;
}) {
  const [tipo, setTipo] = useState<TipoDeDia>(props.atual?.tipo ?? "WORK");
  const [inicio, setInicio] = useState(props.atual?.inicio ?? "");
  const [fim, setFim] = useState(props.atual?.fim ?? "");
  const [observacao, setObservacao] = useState(props.atual?.observacao ?? "");
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  async function salvar() {
    setSalvando(true);
    setErro(null);
    try {
      await editarCelulas(props.escala, [
        { pessoa: props.pessoa, dia: props.dia, tipo, inicio: inicio || null, fim: fim || null, observacao: observacao.trim() || null },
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
                {t.rotulo}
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
