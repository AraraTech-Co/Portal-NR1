import { FormEvent, useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useAuth } from "@/auth/AuthContext";
import { canCloseOccurrenceAnalysis } from "@/lib/module-access";
import {
  addOccurrenceAction,
  analyzeOccurrence,
  fetchOccurrence,
  type OccurrenceDetail,
} from "@/api/occurrences";
import { fetchAssessments } from "@/api/risks";
import { Button } from "@/components/Button";
import { Chip } from "@/components/Chip";
import { Dialog } from "@/components/Dialog";
import { EmptyState } from "@/components/EmptyState";
import { PageHeader } from "@/components/PageHeader";
import { PeoplePicker } from "@/components/PeoplePicker";
import {
  ACTION_PRIORITY_LABEL,
  ACTION_STATUS_LABEL,
  CRITERIO_HINT,
  CRITERIO_LABEL,
  formatDay,
  nivelParaPrazo,
  OCCURRENCE_TYPE_LABEL,
  RISK_LEVEL_LABEL,
  sugestaoDoNivel,
} from "@/lib/labels";
import "@/components/data-table.css";
import "@/components/form.css";
import "./occurrence-detail.css";
import { LoadingState } from "@/components/LoadingState";
import { ComAjuda, RotuloDoCampo } from "@/components/Ajuda";

/** O dia daqui a `days` dias, em Brasília, como AAAA-MM-DD. */
function isoInDays(days: number): string {
  return new Date(Date.now() - 3 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);
}

export function OccurrenceDetailPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const podeAnalisar = canCloseOccurrenceAnalysis(user?.permission);
  const [row, setRow] = useState<OccurrenceDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [generatingSituation, setGeneratingSituation] = useState("");
  const [organizationalData, setOrganizationalData] = useState("");
  const [preventionReview, setPreventionReview] = useState("");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  /*
    Nenhuma tela abria ação a partir da ocorrência: o caminho existia só no
    servidor, e "Ações vinculadas" ficava sempre vazia. [B3-4-C]
  */
  const [abrindoAcao, setAbrindoAcao] = useState(false);
  const [tituloDaAcao, setTituloDaAcao] = useState("");
  const [criterioDaAcao, setCriterioDaAcao] = useState("");
  const [responsavel, setResponsavel] = useState("");
  const [prazo, setPrazo] = useState("");
  /*
    A mesma regra do Inventário: o nível do risco da ocorrência sugere a
    prioridade e o prazo, e o prazo do nível é limite — passar dele pede o
    motivo. A ação pela ocorrência saía sempre Alta e sem limite, e "Alta"
    era lido como o nível do risco. [CB-72]
  */
  const [avaliado, setAvaliado] = useState<{ nivel: string; validada: boolean } | null>(null);
  const [prioridade, setPrioridade] = useState("MEDIUM");
  const [justificativa, setJustificativa] = useState("");
  const [salvandoAcao, setSalvandoAcao] = useState(false);
  const [erroDaAcao, setErroDaAcao] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    const data = await fetchOccurrence(id);
    setRow(data.occurrence);
    setGeneratingSituation(data.occurrence.generatingSituation ?? "");
    setOrganizationalData(data.occurrence.organizationalData ?? "");
    setPreventionReview(data.occurrence.preventionReview ?? "");
  }, [id]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    load()
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Falha ao carregar");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [load]);

  async function onAnalyze(e: FormEvent) {
    e.preventDefault();
    if (!id) return;
    if (
      generatingSituation.trim().length < 3 ||
      organizationalData.trim().length < 3 ||
      preventionReview.trim().length < 3
    ) {
      setFormError("Preencha os três campos da análise (NR-1 1.5.5.5).");
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      await analyzeOccurrence(id, {
        generatingSituation: generatingSituation.trim(),
        organizationalData: organizationalData.trim(),
        preventionReview: preventionReview.trim(),
      });
      await load();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Falha ao salvar");
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <LoadingState label="Carregando ocorrência…" />;
  if (error) {
    return (
      <p className="page-error" role="alert">
        {error}
      </p>
    );
  }
  if (!row) {
    return (
      <EmptyState
        title="Ocorrência não encontrada"
        description="Ela pode ter sido removida ou não pertence a esta conta."
        action={
          <Link to="/ocorrencias" className="filter-toggle">
            Voltar à lista
          </Link>
        }
      />
    );
  }

  const analyzed = Boolean(
    row.analyzedAt &&
      row.generatingSituation &&
      row.organizationalData &&
      row.preventionReview,
  );

  /* O limite é o do nível do risco; sem nível, o prazo é livre. [CB-72] */
  const limiteDias = avaliado ? sugestaoDoNivel(avaliado.nivel).dias : null;
  const passouDoLimite =
    limiteDias !== null && Boolean(prazo) && prazo > isoInDays(limiteDias);

  return (
    <div>
      <p className="occ-back">
        <Link to="/ocorrencias">← Ocorrências</Link>
      </p>
      <PageHeader
        title={OCCURRENCE_TYPE_LABEL[row.type] ?? row.type}
        description={formatDay(row.occurredAt)}
        actions={
          analyzed ? (
            <Chip tone="success">Analisada</Chip>
          ) : (
            <Chip tone="warning">Análise pendente</Chip>
          )
        }
      />

      <section className="occ-block">
        <h2>O que aconteceu</h2>
        <p>{row.description}</p>
        <p className="muted">
          Registrado por {row.reportedBy.name}
          {row.establishment ? ` · ${row.establishment.name}` : ""}
        </p>
        {/*
          O risco aparecia só como texto, sem caminho para ele, para a ação
          nem para o histórico, onde se vê a reavaliação que esta análise
          pediu. [B3-4-C]
        */}
        {/* O link, no meio da frase e sem cor, lia-se como texto corrido e
            foi achado por acaso: fica na própria linha, com cara de link. [B4-D] */}
        {row.risk && (
          <>
            <p className="occ-risco">
              <strong>Risco:</strong> {row.risk.description}
            </p>
            <p className="occ-risco">
              <Link className="occ-risco-link" to={`/inventario?risco=${row.risk.id}`}>
                Ver o risco no inventário, com o histórico
              </Link>
            </p>
          </>
        )}
      </section>

      <section className="occ-block">
        <h2>Análise (NR-1 1.5.5.5)</h2>
        {analyzed ? (
          <>
            <dl className="occ-dl">
              <div>
                <dt>Situações geradoras</dt>
                <dd>{row.generatingSituation}</dd>
              </div>
              <div>
                <dt>Dados organizacionais</dt>
                <dd>{row.organizationalData}</dd>
              </div>
              <div>
                <dt>Revisão das medidas</dt>
                <dd>{row.preventionReview}</dd>
              </div>
            </dl>
            {row.analyzedBy && row.analyzedAt && (
              <p className="muted">
                Analisado por {row.analyzedBy.name} em{" "}
                {formatDay(row.analyzedAt)}
              </p>
            )}
          </>
        ) : !podeAnalisar ? (
          /* Quem viu relata; quem responde tecnicamente analisa e encerra.
             O formulário não aparece para quem não pode encerrar. [S3-E] */
          <p className="muted">
            Análise pendente. Quem responde tecnicamente pelo SST é quem
            analisa e encerra esta ocorrência.
          </p>
        ) : (
          <form className="form-grid" onSubmit={onAnalyze}>
            <p className="muted" style={{ margin: 0 }}>
              A fiscalização procura a análise escrita: o que gerou o problema e
              o que muda nas medidas de prevenção.
            </p>
            <ComAjuda chave="ocorrencia.situacoes_geradoras">
              {(aj) => (
                <label className="form-field">
                  <RotuloDoCampo ajuda={aj}>Situações geradoras (atividade, ambiente, organização do trabalho)</RotuloDoCampo>
                  <textarea {...aj.campo}
                    value={generatingSituation}
                    onChange={(e) => setGeneratingSituation(e.target.value)}
                    disabled={saving}
                    required
                  />
                </label>
              )}
            </ComAjuda>
            <ComAjuda chave="ocorrencia.dados_organizacionais">
              {(aj) => (
                <label className="form-field">
                  <RotuloDoCampo ajuda={aj}>Dados organizacionais / epidemiológicos / relatos</RotuloDoCampo>
                  <textarea {...aj.campo}
                    value={organizationalData}
                    onChange={(e) => setOrganizationalData(e.target.value)}
                    disabled={saving}
                    required
                  />
                </label>
              )}
            </ComAjuda>
            <ComAjuda chave="ocorrencia.revisao_medidas">
              {(aj) => (
                <label className="form-field">
                  <RotuloDoCampo ajuda={aj}>Revisão e aprimoramento das medidas existentes</RotuloDoCampo>
                  <textarea {...aj.campo}
                    value={preventionReview}
                    onChange={(e) => setPreventionReview(e.target.value)}
                    disabled={saving}
                    required
                  />
                </label>
              )}
            </ComAjuda>
            {formError && <p className="form-error">{formError}</p>}
            <div className="form-actions">
              <Button type="submit" disabled={saving}>
                {saving ? "Salvando…" : "Registrar análise"}
              </Button>
            </div>
          </form>
        )}
      </section>

      <section className="occ-block">
        <h2>Ações vinculadas</h2>
        <p className="muted">
          {row.risk
            ? "As ações do risco ligado, abertas antes ou depois desta ocorrência."
            : "Esta ocorrência não está ligada a um risco do inventário."}
        </p>
        {podeAnalisar && (
          <div className="form-actions">
            <Button
              type="button"
              size="compact"
              variant="secondary"
              onClick={async () => {
                setErroDaAcao(null);
                setTituloDaAcao("");
                setCriterioDaAcao("");
                setResponsavel("");
                setJustificativa("");
                let atual: { nivel: string; validada: boolean } | null = null;
                if (row.risk) {
                  try {
                    atual = nivelParaPrazo((await fetchAssessments(row.risk.id)).assessments);
                  } catch {
                    /* Sem ler o nível, a tela não sugere; o servidor cobra. */
                  }
                }
                const sugestao = sugestaoDoNivel(atual?.nivel ?? null);
                setAvaliado(atual);
                setPrioridade(sugestao.prioridade);
                setPrazo(atual ? isoInDays(sugestao.dias) : "");
                setAbrindoAcao(true);
              }}
            >
              Abrir ação a partir desta ocorrência
            </Button>
          </div>
        )}
        {row.actions.length === 0 ? (
          <p className="muted">Nenhuma ação para este risco, nem desta ocorrência.</p>
        ) : (
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Ação</th>
                  <th>De onde veio</th>
                  <th>Responsável</th>
                  <th>Situação</th>
                  <th>Prazo</th>
                </tr>
              </thead>
              <tbody>
                {row.actions.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <Link to={`/acoes?acao=${a.id}`}>{a.title}</Link>
                      <span className="muted occ-sub">
                        {ACTION_PRIORITY_LABEL[a.priority] ?? a.priority}
                      </span>
                    </td>
                    <td className="muted">
                      {a.from_occurrence ? "desta ocorrência" : "do risco"}
                    </td>
                    <td className="muted">{a.assignee?.name ?? "—"}</td>
                    <td>
                      {ACTION_STATUS_LABEL[a.status] ?? a.status}
                      {/* É a resposta a "o que mudou depois". [B3-4-C] */}
                      {a.validatedAt && (
                        <span className="muted occ-sub">
                          validada em {formatDay(a.validatedAt)}
                          {a.validatedBy ? ` por ${a.validatedBy.name}` : ""}
                        </span>
                      )}
                    </td>
                    <td>{formatDay(a.dueDate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {abrindoAcao && (
        <Dialog
          title="Abrir ação a partir desta ocorrência"
          description="A ação entra no Plano de ação ligada a esta ocorrência e ao risco dela. Responsável, prazo e critério de eficácia são obrigatórios."
          onClose={() => setAbrindoAcao(false)}
        >
          <form
            className="form-grid"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!id) return;
              setSalvandoAcao(true);
              setErroDaAcao(null);
              try {
                await addOccurrenceAction(id, {
                  title: tituloDaAcao.trim(),
                  assignee_id: responsavel,
                  due_date: prazo,
                  priority: prioridade,
                  deadline_justification: passouDoLimite ? justificativa.trim() : undefined,
                  effectiveness_criteria: criterioDaAcao.trim(),
                });
                setAbrindoAcao(false);
                await load();
              } catch (err) {
                setErroDaAcao(
                  err instanceof Error ? err.message : "Falha ao abrir a ação",
                );
              } finally {
                setSalvandoAcao(false);
              }
            }}
          >
            <ComAjuda chave="acao.o_que_sera_feito">
              {(aj) => (
                <label className="form-field">
                  <RotuloDoCampo ajuda={aj}>O que será feito</RotuloDoCampo>
                  <input {...aj.campo}
                    value={tituloDaAcao}
                    onChange={(e) => setTituloDaAcao(e.target.value)}
                    placeholder="Ex.: Instalar proteção com intertravamento"
                    disabled={salvandoAcao}
                    required
                  />
                </label>
              )}
            </ComAjuda>
            <ComAjuda chave="acao.responsavel">
              {(aj) => (
                <label className="form-field">
                  <RotuloDoCampo ajuda={aj}>Responsável</RotuloDoCampo>
                  <PeoplePicker campo={aj.campo}
                    value={responsavel}
                    onChange={(quem) => setResponsavel(quem)}
                    disabled={salvandoAcao}
                    required
                  />
                </label>
              )}
            </ComAjuda>
            <ComAjuda chave="ocorrencia.acao_prazo">
              {(aj) => (
                <label className="form-field">
                  <RotuloDoCampo ajuda={aj}>Prazo</RotuloDoCampo>
                  <input {...aj.campo}
                    type="date"
                    value={prazo}
                    min={isoInDays(0)}
                    onChange={(e) => setPrazo(e.target.value)}
                    disabled={salvandoAcao}
                    required
                  />
                  <span className="form-hint">
                    {avaliado
                      ? `${RISK_LEVEL_LABEL[avaliado.nivel] ?? avaliado.nivel}${
                          avaliado.validada ? "" : ", aguardando validação"
                        } → ${
                          ACTION_PRIORITY_LABEL[sugestaoDoNivel(avaliado.nivel).prioridade] ??
                          sugestaoDoNivel(avaliado.nivel).prioridade
                        } → até ${sugestaoDoNivel(avaliado.nivel).dias} dias.`
                      : row.risk
                        ? "Risco ainda sem avaliação: o prazo é livre — só não pode ser uma data que já passou."
                        : "Ocorrência sem risco do inventário: o prazo é livre — só não pode ser uma data que já passou."}
                  </span>
                </label>
              )}
            </ComAjuda>
            <ComAjuda chave="acao.prioridade">
              {(aj) => (
                <label className="form-field">
                  <RotuloDoCampo ajuda={aj}>Prioridade</RotuloDoCampo>
                  <select {...aj.campo}
                    value={prioridade}
                    onChange={(e) => setPrioridade(e.target.value)}
                    disabled={salvandoAcao}
                  >
                    {Object.entries(ACTION_PRIORITY_LABEL).map(([valor, rotulo]) => (
                      <option key={valor} value={valor}>
                        {rotulo}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </ComAjuda>
            {passouDoLimite && (
              <ComAjuda chave="acao.justificativa_prazo">
                {(aj) => (
                  <label className="form-field">
                    <RotuloDoCampo ajuda={aj}>Por que este prazo passa de {limiteDias} dias</RotuloDoCampo>
                    <input {...aj.campo}
                      value={justificativa}
                      onChange={(e) => setJustificativa(e.target.value)}
                      placeholder="Ex.: depende da parada de máquina de janeiro"
                      disabled={salvandoAcao}
                      required
                    />
                  </label>
                )}
              </ComAjuda>
            )}
            <ComAjuda chave="acao.criterio">
              {(aj) => (
                <label className="form-field">
                  <RotuloDoCampo ajuda={aj}>{CRITERIO_LABEL}</RotuloDoCampo>
                  <input {...aj.campo}
                    value={criterioDaAcao}
                    onChange={(e) => setCriterioDaAcao(e.target.value)}
                    disabled={salvandoAcao}
                    required
                  />
                  <span className="form-hint">{CRITERIO_HINT}</span>
                </label>
              )}
            </ComAjuda>
            {erroDaAcao && (
              <p className="form-error" role="alert">
                {erroDaAcao}
              </p>
            )}
            <div className="form-actions">
              <Button
                type="submit"
                disabled={
                  salvandoAcao ||
                  !tituloDaAcao.trim() ||
                  !responsavel ||
                  !prazo ||
                  !criterioDaAcao.trim() ||
                  (passouDoLimite && !justificativa.trim())
                }
              >
                {salvandoAcao ? "Abrindo…" : "Abrir ação"}
              </Button>
            </div>
          </form>
        </Dialog>
      )}
    </div>
  );
}
