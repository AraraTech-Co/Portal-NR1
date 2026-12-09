import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import {
  fetchMedicalCertificates,
  markMedicalCertificateRead,
  reviewMedicalCertificate,
  sendMedicalCertificate,
  type MedicalCertificateRow,
} from "@/api/modules";
import { fileToBase64 } from "@/api/payslips";
import { useAuth } from "@/auth/AuthContext";
import { AjudaSolta, ComAjuda, RotuloDoCampo } from "@/components/Ajuda";
import { Button } from "@/components/Button";
import { Chip } from "@/components/Chip";
import { EmptyState } from "@/components/EmptyState";
import { LoadingState } from "@/components/LoadingState";
import { PageHeader } from "@/components/PageHeader";
import { CERTIFICATE_STATUS_LABEL, formatDay } from "@/lib/labels";
import { canChangePersonnelRecord, useModuleAccess } from "@/lib/module-access";
import { openProtectedFile } from "@/lib/protected-file";
import "@/components/data-table.css";
import "@/components/form.css";
import "./atestados.css";

const ACCEPT = "image/jpeg,image/png,image/webp,application/pdf";

function todayIso(): string {
  return new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 10);
}

/** Último dia do afastamento, contando o primeiro. */
function lastDay(startDate: string, days: number): string {
  const d = new Date(startDate);
  d.setUTCDate(d.getUTCDate() + Math.max(days, 1) - 1);
  return formatDay(d.toISOString());
}

function statusTone(status: MedicalCertificateRow["status"]): "warning" | "success" | "danger" {
  if (status === "APPROVED") return "success";
  if (status === "REJECTED") return "danger";
  return "warning";
}

/** Enviar o próprio atestado — foto do celular ou PDF. [S4-B] */
function SendForm({ onSent }: { onSent: () => Promise<void> }) {
  const [startDate, setStartDate] = useState(todayIso());
  const [days, setDays] = useState("1");
  /** Declaração de comparecimento: o afastamento é de horas. [S5-C] */
  const [medida, setMedida] = useState<"dias" | "horas">("dias");
  const [hours, setHours] = useState("2");
  const [reason, setReason] = useState("");
  const [cid, setCid] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setOk(null);
    const emHoras = medida === "horas";
    const n = Number(emHoras ? hours : days);
    if (!Number.isInteger(n) || n < 1) {
      setError(
        emHoras
          ? "Informe quantas horas (1 ou mais)."
          : "Informe quantos dias de afastamento (1 ou mais).",
      );
      return;
    }
    if (emHoras && n > 24) {
      setError("Mais de 24 horas não cabe num dia: informe em dias.");
      return;
    }
    if (!file) {
      setError("Anexe a foto ou o PDF do atestado.");
      return;
    }
    setSending(true);
    try {
      await sendMedicalCertificate({
        start_date: startDate,
        days: emHoras ? 0 : n,
        hours: emHoras ? n : undefined,
        reason: reason.trim() || undefined,
        cid: cid.trim() || undefined,
        file_name: file.name,
        mime_type: file.type,
        content_base64: await fileToBase64(file),
      });
      setOk("Atestado enviado. O RH vai analisar e você vê a resposta aqui.");
      setReason("");
      setCid("");
      setDays("1");
      setHours("2");
      setFile(null);
      if (fileInput.current) fileInput.current.value = "";
      await onSent();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao enviar");
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="form-section">
      <h2>Enviar atestado</h2>
      <form className="form-grid" onSubmit={onSubmit}>
        <div className="form-grid cols-2">
          <ComAjuda chave="atestado.primeiro_dia">
            {(aj) => (
              <label className="form-field">
                <RotuloDoCampo ajuda={aj}>Primeiro dia de afastamento</RotuloDoCampo>
                <input {...aj.campo} type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} required />
              </label>
            )}
          </ComAjuda>
          <ComAjuda chave="atestado.medida">
            {(aj) => (
              <label className="form-field">
                {/* Só havia dias: duas horas de comparecimento viravam "1 dia"
                    de afastamento na ficha. [S5-C] */}
                <RotuloDoCampo ajuda={aj}>O atestado é de</RotuloDoCampo>
                <select {...aj.campo}
                  value={medida}
                  onChange={(e) => setMedida(e.target.value as "dias" | "horas")}
                >
                  <option value="dias">Dias de afastamento</option>
                  <option value="horas">Horas (comparecimento)</option>
                </select>
              </label>
            )}
          </ComAjuda>
          <ComAjuda chave="atestado.quantidade">
            {(aj) => (
              <label className="form-field">
                <RotuloDoCampo ajuda={aj}>{medida === "horas" ? "Quantas horas" : "Quantos dias"}</RotuloDoCampo>
                <input {...aj.campo}
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={medida === "horas" ? 24 : undefined}
                  value={medida === "horas" ? hours : days}
                  onChange={(e) =>
                    medida === "horas"
                      ? setHours(e.target.value)
                      : setDays(e.target.value)
                  }
                  required
                />
                {medida === "horas" && (
                  <span className="form-hint">
                    Declaração de comparecimento não é um dia inteiro de falta.
                  </span>
                )}
              </label>
            )}
          </ComAjuda>
        </div>
        <ComAjuda chave="atestado.arquivo">
          {(aj) => (
            <label className="form-field">
              <RotuloDoCampo ajuda={aj}>Foto ou PDF do atestado</RotuloDoCampo>
              <input {...aj.campo}
                ref={fileInput}
                type="file"
                accept={ACCEPT}
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                required
              />
              <span className="form-hint">No celular, dá para tirar a foto na hora. Até 20 MB.</span>
            </label>
          )}
        </ComAjuda>
        <div className="form-grid cols-2">
          <ComAjuda chave="atestado.motivo">
            {(aj) => (
              <label className="form-field">
                <RotuloDoCampo ajuda={aj}>Motivo (opcional)</RotuloDoCampo>
                <input {...aj.campo} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
              </label>
            )}
          </ComAjuda>
          <ComAjuda chave="atestado.cid">
            {(aj) => (
              <label className="form-field">
                <RotuloDoCampo ajuda={aj}>CID (opcional)</RotuloDoCampo>
                <input {...aj.campo} value={cid} onChange={(e) => setCid(e.target.value)} maxLength={10} />
                <span className="form-hint">Só se quiser informar. É dado de saúde e fica só com o RH.</span>
              </label>
            )}
          </ComAjuda>
        </div>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {ok && (
          <p className="muted" role="status">
            {ok}
          </p>
        )}
        <div className="form-actions">
          <Button type="submit" disabled={sending}>
            {sending ? "Enviando…" : "Enviar atestado"}
          </Button>
        </div>
      </form>
    </section>
  );
}

export function MedicalCertificatesPage() {
  const { user } = useAuth();
  const { canWrite: escreve, canManage } = useModuleAccess("atestados");
  /* Aceitar ou recusar é só do RH, de Master e de Dono (P-6). [C4-15] */
  const decideAtestado = canChangePersonnelRecord(user?.permission);
  /*
    Quem tem ficha ativa envia o próprio atestado, qualquer que seja o papel.
    A regra vem da sessão (`send_own_modules`), a mesma da porta da rota: a
    tela olhava a consulta própria, que deixa de fora quem já LÊ o módulo —
    e o gerente ficava sem o formulário. [C4-4]
  */
  const canWrite = escreve || (user?.send_own_modules ?? []).includes("atestados");
  const [rows, setRows] = useState<MedicalCertificateRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<{ id: string; reason: string } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setRows(await fetchMedicalCertificates());
  }, []);

  useEffect(() => {
    reload()
      .catch((err) => setError(err instanceof Error ? err.message : "Falha ao carregar"))
      .finally(() => setLoading(false));
  }, [reload]);

  /** RH decide olhando o arquivo. [S5-B] */
  async function decide(id: string, status: "APPROVED" | "REJECTED", reason?: string) {
    setBusyId(id);
    setActionError(null);
    try {
      await reviewMedicalCertificate(id, {
        status,
        ...(status === "REJECTED" ? { rejection_reason: reason } : {}),
      });
      setRejecting(null);
      await reload();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Falha ao registrar a decisão");
    } finally {
      setBusyId(null);
    }
  }

  async function acknowledge(id: string) {
    setBusyId(id);
    try {
      await markMedicalCertificateRead(id);
      await reload();
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div>
      <PageHeader
        title="Atestados"
        description={
          canManage
            ? "Atestados enviados pela equipe. Abra o arquivo e aceite ou recuse."
            : canWrite
              ? "Envie seu atestado e acompanhe a resposta do RH."
              : /* Só consulta os próprios: sem formulário, sem "envie". [C2-1] */
                "Seus atestados e a resposta do RH."
        }
      />

      {canWrite && <SendForm onSent={reload} />}

      {loading && <LoadingState />}
      {!loading && error && (
        <p className="page-error" role="alert">
          {error}
        </p>
      )}
      {!loading && !error && rows.length === 0 && (
        <EmptyState
          title="Nenhum atestado"
          description={
            canManage
              ? "Atestados enviados pela equipe aparecem aqui."
              : canWrite
                ? "Os atestados que você enviar aparecem aqui."
                : "Nenhum atestado seu registrado no portal."
          }
        />
      )}
      {actionError && (
        <p className="form-error" role="alert">
          {actionError}
        </p>
      )}
      {!loading && !error && rows.length > 0 && (
        <section className="form-section">
          <h2>{canManage ? "Atestados recebidos" : "Meus atestados"}</h2>
          <div className="data-table-wrap atestados-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  {canManage && <th>Pessoa</th>}
                  <th>Afastamento</th>
                  <th>Motivo</th>
                  <th aria-label="Situação">
                    Situação <AjudaSolta chave="atestado.situacao" rotulo="Situação" />
                  </th>
                  <th aria-label="Ações" />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const mine = r.user.id === user?.id;
                  const pending = r.status === "PENDING";
                  const unreadRejection = mine && r.status === "REJECTED" && !r.readByWorkerAt;
                  return (
                    <tr key={r.id}>
                      {canManage && (
                        <td>
                          <strong>{r.user.name}</strong>
                        </td>
                      )}
                      <td>
                        {/* Atestado de horas não é um dia de falta. [S5-C] */}
                        {r.hours
                          ? formatDay(r.startDate)
                          : `${formatDay(r.startDate)} a ${lastDay(r.startDate, r.days)}`}
                        <div className="muted">
                          {r.hours
                            ? r.hours === 1
                              ? "1 hora"
                              : `${r.hours} horas`
                            : r.days === 1
                              ? "1 dia"
                              : `${r.days} dias`}{" "}
                          · enviado em {formatDay(r.createdAt)}
                        </div>
                      </td>
                      <td>
                        {r.reason ?? <span className="muted">—</span>}
                        {r.cid && <div className="muted">CID {r.cid}</div>}
                      </td>
                      <td>
                        <Chip tone={statusTone(r.status)}>{CERTIFICATE_STATUS_LABEL[r.status] ?? r.status}</Chip>
                        {r.status === "REJECTED" && r.rejectionReason && (
                          <div className="atestado-motivo">Motivo: {r.rejectionReason}</div>
                        )}
                        {r.reviewedBy && r.reviewedAt && (
                          <div className="muted">
                            por {r.reviewedBy.name} em {formatDay(r.reviewedAt)}
                          </div>
                        )}
                      </td>
                      <td>
                        <div className="form-actions atestado-actions">
                          {(r.can_open_file ?? r.has_file) && (
                            <Button
                              type="button"
                              variant="ghost"
                              onClick={() => void openProtectedFile(`/api/medical-certificates/${r.id}/file`)}
                            >
                              Abrir arquivo
                            </Button>
                          )}
                          {decideAtestado && pending && !mine && (
                            <>
                              <Button
                                type="button"
                                disabled={busyId === r.id}
                                onClick={() => void decide(r.id, "APPROVED")}
                              >
                                Aceitar
                              </Button>
                              <Button
                                type="button"
                                variant="secondary"
                                disabled={busyId === r.id}
                                onClick={() => setRejecting({ id: r.id, reason: "" })}
                              >
                                Recusar
                              </Button>
                            </>
                          )}
                          {decideAtestado && pending && mine && (
                            <span className="muted">Outra pessoa do RH decide o seu.</span>
                          )}
                          {unreadRejection && (
                            <Button
                              type="button"
                              variant="secondary"
                              disabled={busyId === r.id}
                              onClick={() => void acknowledge(r.id)}
                            >
                              Entendi
                            </Button>
                          )}
                        </div>
                        {rejecting?.id === r.id && (
                          <div className="atestado-recusa">
                            <ComAjuda chave="atestado.recusa_motivo">
                              {(aj) => (
                                <label className="form-field">
                                  <RotuloDoCampo ajuda={aj}>O que falta ou está errado</RotuloDoCampo>
                                  <input {...aj.campo}
                                    autoFocus
                                    value={rejecting.reason}
                                    onChange={(e) => setRejecting({ id: r.id, reason: e.target.value })}
                                    placeholder="Ex.: atestado sem assinatura do médico"
                                  />
                                </label>
                              )}
                            </ComAjuda>
                            <div className="form-actions">
                              <Button
                                type="button"
                                variant="secondary"
                                disabled={busyId === r.id || !rejecting.reason.trim()}
                                onClick={() => void decide(r.id, "REJECTED", rejecting.reason.trim())}
                              >
                                Confirmar recusa
                              </Button>
                              <Button type="button" variant="ghost" onClick={() => setRejecting(null)}>
                                Cancelar
                              </Button>
                            </div>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
