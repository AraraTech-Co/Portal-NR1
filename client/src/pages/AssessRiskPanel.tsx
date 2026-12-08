import { FormEvent, useCallback, useEffect, useState } from "react";
import {
  createAssessment,
  fetchAssessments,
  fetchMethodologies,
  validateAssessment,
  type Assessment,
  type MethodologyVersion,
} from "@/api/risks";
import { useAuth } from "@/auth/AuthContext";
import { Button } from "@/components/Button";
import { Chip } from "@/components/Chip";
import {
  avisoAoGravar,
  avisoAoValidar,
  painelDaAvaliacao,
  rotuloDeGravar,
  textoDaPrevia,
} from "@/lib/avaliacao";
import { formatDay, RISK_LEVEL_LABEL } from "@/lib/labels";
import "@/components/form.css";
import "./assess-risk.css";
import { ComAjuda, RotuloDoCampo } from "@/components/Ajuda";

function levelTone(level: string | null) {
  if (!level) return "neutral" as const;
  const key = `risk-${level.toLowerCase()}`;
  const known = [
    "risk-trivial",
    "risk-tolerable",
    "risk-moderate",
    "risk-substantial",
    "risk-intolerable",
  ];
  return (known.includes(key) ? key : "neutral") as
    | "risk-trivial"
    | "risk-tolerable"
    | "risk-moderate"
    | "risk-substantial"
    | "risk-intolerable"
    | "neutral";
}

/** Nome do nível pela própria metodologia; se ela não nomear, o nome padrão. */
function levelName(version: MethodologyVersion | null, id: string): string {
  return version?.levels.find((l) => l.id === id)?.label ?? RISK_LEVEL_LABEL[id] ?? id;
}

/**
 * Avaliar o risco: severidade × probabilidade pela matriz da metodologia, e
 * outra pessoa valida. O nível nunca é digitado — sai da matriz. [S2-A]
 */
export function AssessRiskPanel({
  riskId,
  canWrite,
  onChanged,
}: {
  riskId: string;
  canWrite: boolean;
  onChanged?: () => Promise<void> | void;
}) {
  const { user } = useAuth();
  const [version, setVersion] = useState<MethodologyVersion | null>(null);
  const [methodologyName, setMethodologyName] = useState("");
  const [assessments, setAssessments] = useState<Assessment[] | null>(null);
  const [severity, setSeverity] = useState<number | null>(null);
  const [probability, setProbability] = useState<number | null>(null);
  const [severityReason, setSeverityReason] = useState("");
  const [probabilityReason, setProbabilityReason] = useState("");
  const [controlsConsidered, setControlsConsidered] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /*
    Depois de validar, a tela não dizia nada, e logo abaixo aparecia o
    formulário vazio com "Reavaliar": quem validou não tinha certeza de que
    tinha validado. Agora a tela confirma, e a reavaliação fica atrás de um
    botão. [B3-2-E]
  */
  const [aviso, setAviso] = useState<string | null>(null);
  const [reavaliando, setReavaliando] = useState(false);

  const reload = useCallback(async () => {
    const d = await fetchAssessments(riskId);
    setAssessments(d.assessments);
  }, [riskId]);

  useEffect(() => {
    fetchMethodologies()
      .then((d) => {
        const m = d.methodologies.find((x) => x.isDefault) ?? d.methodologies[0];
        setMethodologyName(m?.name ?? "");
        setVersion(m?.versions[0] ?? null);
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Falha ao carregar"));
  }, []);

  useEffect(() => {
    reload().catch((err) => setError(err instanceof Error ? err.message : "Falha ao carregar"));
  }, [reload]);

  // O nível aparece enquanto a pessoa escolhe, direto da matriz.
  const preview =
    version && severity != null && probability != null
      ? version.matrix[`${severity}-${probability}`] ?? null
      : null;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!version || severity == null || probability == null) {
      setError("Escolha a severidade e a probabilidade.");
      return;
    }
    setBusy(true);
    setError(null);
    setAviso(null);
    const eraReavaliacao = validated != null;
    try {
      await createAssessment({
        risk_id: riskId,
        methodology_version_id: version.id,
        severity,
        probability,
        severity_reason: severityReason.trim() || undefined,
        probability_reason: probabilityReason.trim() || undefined,
        controls_considered: controlsConsidered.trim() || undefined,
      });
      setSeverity(null);
      setProbability(null);
      setSeverityReason("");
      setProbabilityReason("");
      setControlsConsidered("");
      setReavaliando(false);
      setAviso(avisoAoGravar(eraReavaliacao));
      await reload();
      await onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao salvar");
    } finally {
      setBusy(false);
    }
  }

  async function onValidate(avaliacao: Assessment) {
    setBusy(true);
    setError(null);
    setAviso(null);
    try {
      await validateAssessment(avaliacao.id);
      setAviso(avisoAoValidar(levelName(version, avaliacao.resultingLevel)));
      await reload();
      await onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao validar");
    } finally {
      setBusy(false);
    }
  }

  /* A copiada de outra filial chega em revisão: também aguarda validação. [C4-2] */
  const draft = assessments?.find((a) => a.status === "DRAFT" || a.status === "IN_REVIEW") ?? null;
  const copiada = draft?.status === "IN_REVIEW";
  const validated = assessments?.find((a) => a.status === "VALIDATED") ?? null;

  const painel = painelDaAvaliacao({
    podeEscrever: canWrite,
    temMetodologia: version != null,
    temRascunho: draft != null,
    temValidada: validated != null,
    reavaliando,
  });
  const previa = textoDaPrevia(validated ? levelName(version, validated.resultingLevel) : null);

  return (
    <div className="assess">
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {aviso && (
        <p className="assess-ok" role="status">
          {aviso}
        </p>
      )}

      {validated && (
        <p className="assess-current">
          Vale hoje:{" "}
          <Chip tone={levelTone(validated.resultingLevel)}>
            {levelName(version, validated.resultingLevel)}
          </Chip>{" "}
          <span className="muted">
            severidade {validated.severity} · probabilidade {validated.probability} · validada em{" "}
            {formatDay(validated.validatedAt)}
          </span>
        </p>
      )}

      {draft && (
        <div className="assess-draft">
          <p>
            {copiada ? "Avaliação em revisão:" : "Avaliação aguardando validação:"}{" "}
            <Chip tone={levelTone(draft.resultingLevel)}>{levelName(version, draft.resultingLevel)}</Chip>{" "}
            <span className="muted">
              severidade {draft.severity} · probabilidade {draft.probability} ·{" "}
              {copiada
                ? `copiada da filial ${draft.copied_from_establishment ?? "de origem"} em ${formatDay(draft.copiedAt ?? draft.assessedAt)}`
                : `feita em ${formatDay(draft.assessedAt)}`}
            </span>
          </p>
          {canWrite &&
            (draft.assessorId === user?.id ? (
              <p className="muted">
                {copiada
                  ? "Você copiou esta avaliação. Outra pessoa precisa validar."
                  : "Você fez esta avaliação. Outra pessoa precisa validar."}
              </p>
            ) : (
              <Button type="button" disabled={busy} onClick={() => void onValidate(draft)}>
                {busy ? "Validando…" : "Validar avaliação"}
              </Button>
            ))}
        </div>
      )}

      {painel.botaoReavaliar && (
        <div>
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              setAviso(null);
              setReavaliando(true);
            }}
          >
            Fazer uma reavaliação
          </Button>
        </div>
      )}

      {painel.formulario && version && (
        <form className="form-grid" onSubmit={onSubmit}>
          <p className="muted assess-method">
            {methodologyName} · versão {version.version}
          </p>
          <div className="form-grid cols-2">
            <ComAjuda chave="perigo.severidade">
              {(aj) => (
                <label className="form-field">
                  <RotuloDoCampo ajuda={aj}>Severidade</RotuloDoCampo>
                  <select {...aj.campo}
                    value={severity ?? ""}
                    onChange={(e) => setSeverity(e.target.value === "" ? null : Number(e.target.value))}
                    required
                  >
                    <option value="">Escolha…</option>
                    {version.severityScale.map((s) => (
                      <option key={s.value} value={s.value}>
                        {s.value} — {s.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </ComAjuda>
            <ComAjuda chave="perigo.probabilidade">
              {(aj) => (
                <label className="form-field">
                  <RotuloDoCampo ajuda={aj}>Probabilidade</RotuloDoCampo>
                  <select {...aj.campo}
                    value={probability ?? ""}
                    onChange={(e) => setProbability(e.target.value === "" ? null : Number(e.target.value))}
                    required
                  >
                    <option value="">Escolha…</option>
                    {version.probabilityScale.map((p) => (
                      <option key={p.value} value={p.value}>
                        {p.value} — {p.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </ComAjuda>
          </div>

          {severity != null && probability != null && (
            <p className="assess-preview">
              {preview ? (
                <>
                  {previa.antes}{" "}
                  <Chip tone={levelTone(preview)}>{levelName(version, preview)}</Chip>
                  {previa.depois}
                </>
              ) : (
                <span className="form-error">
                  A matriz desta metodologia não define {severity} × {probability}. Escolha outra
                  combinação ou ajuste a metodologia.
                </span>
              )}
            </p>
          )}

          <div className="form-grid cols-2">
            <ComAjuda chave="perigo.motivo_da_avaliacao">
              {(aj) => (
                <label className="form-field">
                  <RotuloDoCampo ajuda={aj}>Por que esta severidade</RotuloDoCampo>
                  <input {...aj.campo} value={severityReason} onChange={(e) => setSeverityReason(e.target.value)} />
                </label>
              )}
            </ComAjuda>
            <ComAjuda chave="perigo.motivo_da_avaliacao">
              {(aj) => (
                <label className="form-field">
                  <RotuloDoCampo ajuda={aj}>Por que esta probabilidade</RotuloDoCampo>
                  <input {...aj.campo} value={probabilityReason} onChange={(e) => setProbabilityReason(e.target.value)} />
                </label>
              )}
            </ComAjuda>
          </div>
          <ComAjuda chave="perigo.controles_considerados">
            {(aj) => (
              <label className="form-field">
                <RotuloDoCampo ajuda={aj}>Controles considerados</RotuloDoCampo>
                <input {...aj.campo}
                  value={controlsConsidered}
                  onChange={(e) => setControlsConsidered(e.target.value)}
                  placeholder="O que já existe hoje e foi levado em conta"
                />
              </label>
            )}
          </ComAjuda>
          <div className="form-actions">
            <Button type="submit" disabled={busy || !preview}>
              {rotuloDeGravar(validated != null, busy)}
            </Button>
            {validated && (
              <Button type="button" variant="ghost" onClick={() => setReavaliando(false)}>
                Cancelar
              </Button>
            )}
          </div>
        </form>
      )}

      {canWrite && !draft && !version && <p className="muted">Nenhuma metodologia cadastrada.</p>}
    </div>
  );
}
