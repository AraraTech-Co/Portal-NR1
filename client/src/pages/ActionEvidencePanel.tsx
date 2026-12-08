import { FormEvent, useEffect, useRef, useState } from "react";
import {
  completeAction,
  fetchActionEvidences,
  fetchEvidenceBlob,
  reviewAction,
  sendActionEvidence,
  updateActionCriteria,
  type ActionRow,
  type EvidenceRow,
} from "@/api/actions";
import { fileToBase64 } from "@/api/payslips";
import { Button } from "@/components/Button";
import { Chip } from "@/components/Chip";
import {
  CRITERIO_HINT,
  CRITERIO_LABEL,
  formatDay,
  podeEditarCriterio,
} from "@/lib/labels";
import { openProtectedFile } from "@/lib/protected-file";
import "@/components/form.css";
import { ComAjuda, RotuloDoCampo } from "@/components/Ajuda";

const EVIDENCE_STATUS: Record<EvidenceRow["validationStatus"], { label: string; tone: "warning" | "success" | "danger" }> = {
  PENDING: { label: "Aguardando validação", tone: "warning" },
  ACCEPTED: { label: "Aceita", tone: "success" },
  REJECTED: { label: "Recusada", tone: "danger" },
};

function isImage(e: EvidenceRow) {
  return e.mimeType.startsWith("image/");
}

function openLabel(e: EvidenceRow) {
  if (e.mimeType === "application/pdf") return "Abrir PDF";
  if (e.mimeType.startsWith("video/")) return "Ver vídeo";
  return "Ver em tamanho real";
}

function openEvidence(e: EvidenceRow) {
  return openProtectedFile(`/api/evidences/${e.id}/file`);
}

function EvidenceThumb({ evidence }: { evidence: EvidenceRow }) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let url: string | null = null;
    let cancelled = false;
    fetchEvidenceBlob(evidence.id)
      .then((blob) => {
        if (cancelled) return;
        url = URL.createObjectURL(blob);
        setSrc(url);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [evidence.id]);

  if (failed) return <div className="evidence-thumb is-empty">Não foi possível carregar a foto</div>;
  if (!src) return <div className="evidence-thumb is-loading" aria-label="Carregando foto" />;
  return (
    <button
      type="button"
      className="evidence-thumb"
      onClick={() => void openEvidence(evidence)}
      aria-label={`Ver ${evidence.fileName} em tamanho real`}
    >
      <img src={src} alt={evidence.description || evidence.fileName} />
    </button>
  );
}

type Props = {
  action: ActionRow;
  userId: string | undefined;
  canReview: boolean;
  /** Quem cuida do plano completa o critério até a validação. [B3-4-A] */
  canEditCriteria: boolean;
  onReviewed: (action: ActionRow) => void;
};

/**
 * O critério de eficácia, à vista de todos, e o caminho para completá-lo.
 *
 * Não havia tela para mexer na ação depois de aberta: a validada sem
 * critério ficava para sempre como pendência no Painel. Até a validação,
 * quem cuida do plano completa ou corrige; depois, só a validada sem
 * critério o recebe, de quem valida, com nome e data. [B3-4-A]
 */
function CriterioDaAcao({
  action,
  canEdit,
  canValidate,
  onSaved,
}: {
  action: ActionRow;
  canEdit: boolean;
  canValidate: boolean;
  onSaved: (action: ActionRow) => void;
}) {
  const validada = action.status === "VALIDATED" || action.status === "CLOSED";
  const podeEditar = podeEditarCriterio(
    action.status,
    Boolean(action.effectivenessCriteria),
    canEdit,
    canValidate,
  );
  const [editando, setEditando] = useState(false);
  const [texto, setTexto] = useState(action.effectivenessCriteria ?? "");
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  async function salvar(e: FormEvent) {
    e.preventDefault();
    if (!texto.trim()) {
      setErro("Escreva o critério: como saber se a ação deu certo.");
      return;
    }
    setSalvando(true);
    setErro(null);
    try {
      const { action: atualizada } = await updateActionCriteria(action.id, texto.trim());
      setEditando(false);
      onSaved(atualizada);
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Falha ao registrar o critério");
    } finally {
      setSalvando(false);
    }
  }

  return (
    <div className="action-criterio">
      <p className={`action-panel-note${action.effectivenessCriteria ? "" : " is-danger"}`}>
        <strong>{CRITERIO_LABEL}:</strong>{" "}
        {action.effectivenessCriteria ?? "não registrado."}
        {action.effectivenessCriteriaLateAt && (
          <span className="action-criterio-tarde">
            Registrado depois da validação
            {action.effectivenessCriteriaLateBy
              ? ` por ${action.effectivenessCriteriaLateBy.name}`
              : ""}{" "}
            em {formatDay(action.effectivenessCriteriaLateAt)}.
          </span>
        )}
      </p>
      {podeEditar && !editando && (
        <Button
          type="button"
          size="compact"
          variant="secondary"
          onClick={() => {
            setTexto(action.effectivenessCriteria ?? "");
            setErro(null);
            setEditando(true);
          }}
        >
          {action.effectivenessCriteria ? "Corrigir o critério" : "Registrar o critério"}
        </Button>
      )}
      {editando && (
        <form className="action-criterio-form" onSubmit={salvar}>
          <ComAjuda chave="acao.criterio">
            {(aj) => (
              <label className="form-field">
                <RotuloDoCampo ajuda={aj}>{CRITERIO_LABEL}</RotuloDoCampo>
                <input {...aj.campo}
                  value={texto}
                  onChange={(e) => setTexto(e.target.value)}
                  disabled={salvando}
                  required
                />
                <span className="form-hint">
                  {CRITERIO_HINT}
                  {validada &&
                    " A ação já foi validada: o critério fica registrado com seu nome e a data, e não muda mais."}
                </span>
              </label>
            )}
          </ComAjuda>
          {erro && (
            <p className="form-error" role="alert">
              {erro}
            </p>
          )}
          <div className="form-actions">
            <Button type="submit" disabled={salvando || !texto.trim()}>
              {salvando ? "Salvando…" : "Salvar o critério"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setEditando(false)}
              disabled={salvando}
            >
              Cancelar
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

/**
 * Evidências da ação, com a foto à vista, e a validação no mesmo lugar:
 * quem valida decide olhando a prova. [S3-L]
 */
/** O responsável prova o que fez e conclui. [S3-C] */
function SendEvidence({
  actionId,
  onSent,
}: {
  actionId: string;
  onSent: () => Promise<void>;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [description, setDescription] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!file) {
      setError("Escolha a foto ou o arquivo da evidência.");
      return;
    }
    setSending(true);
    setError(null);
    try {
      await sendActionEvidence({
        action_id: actionId,
        type: file.type.startsWith("image/") ? "PHOTO" : "DOCUMENT",
        file_name: file.name,
        mime_type: file.type,
        content_base64: await fileToBase64(file),
        description: description.trim() || undefined,
      });
      setFile(null);
      setDescription("");
      if (input.current) input.current.value = "";
      await onSent();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao enviar");
    } finally {
      setSending(false);
    }
  }

  return (
    <form className="action-send" onSubmit={onSubmit}>
      <ComAjuda chave="acao.evidencia">
        {(aj) => (
          <label className="form-field">
            <RotuloDoCampo ajuda={aj}>Foto do que foi feito</RotuloDoCampo>
            <input {...aj.campo}
              ref={input}
              type="file"
              accept="image/jpeg,image/png,image/webp,application/pdf,video/mp4"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
            <span className="form-hint">No celular, dá para fotografar na hora. Até 20 MB.</span>
          </label>
        )}
      </ComAjuda>
      <label className="form-field">
        O que a foto mostra (opcional)
        <input value={description} onChange={(e) => setDescription(e.target.value)} />
      </label>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="form-actions">
        <Button type="submit" variant="secondary" disabled={sending || !file}>
          {sending ? "Enviando…" : "Enviar evidência"}
        </Button>
      </div>
    </form>
  );
}

export function ActionEvidencePanel({
  action,
  userId,
  canReview,
  canEditCriteria,
  onReviewed,
}: Props) {
  const [evidences, setEvidences] = useState<EvidenceRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [sending, setSending] = useState<"approve" | "reject" | null>(null);
  /*
    O servidor sempre aceitou marcar o risco para reavaliar na aprovação, mas
    nenhuma tela mandava: a proteção era instalada e o risco continuava com o
    nível de antes, enquanto o Inventário passava a dizer "Controles ok".
    [S3-N] [CB-20]
  */
  const [pedirReavaliacao, setPedirReavaliacao] = useState(true);
  const [reviewError, setReviewError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchActionEvidences(action.id)
      .then((data) => {
        if (!cancelled) setEvidences(data.evidences);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Falha ao carregar");
      });
    return () => {
      cancelled = true;
    };
  }, [action.id, action.status]);

  const waiting = action.status === "WAITING_VALIDATION";
  const executorId = action.assigneeId || action.createdById;
  const isExecutor = Boolean(userId && userId === executorId);
  const open = action.status === "OPEN" || action.status === "IN_PROGRESS";
  const [completing, setCompleting] = useState(false);

  /** Concluir manda para validação; exige ao menos uma evidência. [S3-C] */
  async function finish() {
    setCompleting(true);
    setReviewError(null);
    try {
      const { action: updated } = await completeAction(action.id);
      onReviewed(updated);
    } catch (err) {
      setReviewError(err instanceof Error ? err.message : "Falha ao concluir");
    } finally {
      setCompleting(false);
    }
  }

  async function decide(e: FormEvent, decision: "approve" | "reject") {
    e.preventDefault();
    setReviewError(null);
    if (decision === "reject" && !note.trim()) {
      setReviewError("Para recusar, escreva o que falta na evidência.");
      return;
    }
    setSending(decision);
    try {
      const { action: updated } = await reviewAction(
        action.id,
        decision === "approve"
          ? {
              decision,
              effectiveness_result: note.trim() || undefined,
              flag_reassessment: pedirReavaliacao,
            }
          : { decision, rejection_reason: note.trim() },
      );
      setNote("");
      onReviewed(updated);
    } catch (err) {
      setReviewError(err instanceof Error ? err.message : "Falha ao registrar a validação");
    } finally {
      setSending(null);
    }
  }

  return (
    <div className="action-panel">
      {/* A linha da tabela corta a descrição em 120 caracteres; aqui vai inteira. */}
      {action.description && action.description.length > 120 && (
        <p className="action-panel-description">{action.description}</p>
      )}

      {action.rejectionReason && action.status === "IN_PROGRESS" && (
        <p className="action-panel-note is-danger">
          <strong>Evidência recusada:</strong> {action.rejectionReason}
        </p>
      )}
      {action.status === "VALIDATED" && (
        <p className="action-panel-note is-success">
          <strong>
            Validada
            {action.validatedBy ? ` por ${action.validatedBy.name}` : ""}
            {action.validatedAt ? ` em ${formatDay(action.validatedAt)}` : ""}:
          </strong>{" "}
          {action.effectivenessResult ?? "sem observação."}
        </p>
      )}

      <CriterioDaAcao
        action={action}
        canEdit={canEditCriteria}
        canValidate={canReview}
        onSaved={onReviewed}
      />

      <h3 className="action-panel-title">Evidências</h3>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {!error && evidences === null && <p className="muted">Carregando evidências…</p>}
      {evidences && evidences.length === 0 && (
        <p className="muted">Nenhuma evidência enviada ainda.</p>
      )}
      {evidences && evidences.length > 0 && (
        <ul className="evidence-list">
          {evidences.map((ev) => {
            const status = EVIDENCE_STATUS[ev.validationStatus];
            const hasFile = ev.sizeBytes > 0;
            return (
              <li key={ev.id} className="evidence-item">
                {hasFile && isImage(ev) ? (
                  <EvidenceThumb evidence={ev} />
                ) : (
                  <div className="evidence-thumb is-empty">
                    {hasFile ? ev.mimeType.split("/")[1]?.toUpperCase() : "Sem arquivo"}
                  </div>
                )}
                <div className="evidence-meta">
                  <strong className="evidence-name">{ev.fileName}</strong>
                  {ev.description && <span>{ev.description}</span>}
                  <span className="muted">
                    Enviada por {ev.uploadedBy.name} em {formatDay(ev.uploadedAt)}
                    {ev.eventDate && ` · fato em ${formatDay(ev.eventDate)}`}
                  </span>
                  <span className="evidence-actions">
                    <Chip tone={status.tone}>{status.label}</Chip>
                    {hasFile && (
                      <Button type="button" variant="ghost" onClick={() => void openEvidence(ev)}>
                        {openLabel(ev)}
                      </Button>
                    )}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {open && isExecutor && (
        <div className="action-mine">
          <h3 className="action-panel-title">Sua ação</h3>
          <SendEvidence
            actionId={action.id}
            onSent={async () => {
              const data = await fetchActionEvidences(action.id);
              setEvidences(data.evidences);
            }}
          />
          <div className="form-actions">
            <Button
              type="button"
              disabled={completing || !evidences || evidences.length === 0}
              onClick={() => void finish()}
            >
              {completing ? "Concluindo…" : "Concluí: mandar para validação"}
            </Button>
            {evidences?.length === 0 && (
              <span className="muted">Envie ao menos uma evidência antes de concluir.</span>
            )}
          </div>
        </div>
      )}

      {open && !isExecutor && (
        <p className="muted">
          Esta ação é de outra pessoa. Quem é responsável envia a evidência e conclui.
        </p>
      )}

      {waiting && canReview && !isExecutor && (
        <form className="action-review" onSubmit={(e) => decide(e, "approve")}>
          <h3 className="action-panel-title">Validar</h3>
          <ComAjuda chave="acao.o_que_conferiu">
            {(aj) => (
              <label className="form-field">
                <RotuloDoCampo ajuda={aj}>O que você conferiu</RotuloDoCampo>
                <textarea {...aj.campo}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Ao aprovar: o que confirmou na evidência. Ao recusar: o que falta."
                />
              </label>
            )}
          </ComAjuda>
          {action.riskId && (
            <ComAjuda chave="acao.pedir_reavaliacao">
              {(aj) => (
                <label
                  className="form-field"
                  style={{ flexDirection: "row", alignItems: "center", gap: "0.55rem" }}
                >
                  <input
                    type="checkbox"
                    {...aj.campo}
                    checked={pedirReavaliacao}
                    onChange={(e) => setPedirReavaliacao(e.target.checked)}
                  />
                  <RotuloDoCampo ajuda={aj}>Pedir reavaliação do risco</RotuloDoCampo>
                </label>
              )}
            </ComAjuda>
          )}
          {reviewError && (
            <p className="form-error" role="alert">
              {reviewError}
            </p>
          )}
          <div className="form-actions">
            <Button type="submit" disabled={sending !== null || evidences === null}>
              {sending === "approve" ? "Aprovando…" : "Aprovar"}
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={sending !== null}
              onClick={(e) => void decide(e, "reject")}
            >
              {sending === "reject" ? "Recusando…" : "Recusar evidência"}
            </Button>
          </div>
        </form>
      )}
      {waiting && canReview && isExecutor && (
        <p className="action-panel-note">
          Você executou esta ação. A validação precisa ser feita por outra pessoa.
        </p>
      )}
      {/*
        Sem isto a tela ficava muda para quem escreve no plano mas não
        valida: via a ação parada e nenhuma explicação. [OB-6]
      */}
      {waiting && !canReview && (
        <p className="action-panel-note">
          Esta ação espera validação do técnico de SST, do dono da conta ou do
          master da empresa.
        </p>
      )}
    </div>
  );
}
