import { useEffect, useState } from "react";
import { devolverEscala, enviarEscala, fetchConferencia, type Conferencia, type Escala, type SituacaoDaEscala } from "@/api/ferramenta-escala";
import { RotuloDoCampo, useAjuda } from "@/components/Ajuda";
import { Button } from "@/components/Button";
import { Chip } from "@/components/Chip";
import { Dialog } from "@/components/Dialog";
import { LoadingState } from "@/components/LoadingState";
import { SITUACAO } from "@/lib/escala-caminho";
import { MAX_JUSTIFICATIVA, MIN_JUSTIFICATIVA } from "@/lib/escala-publicar";
import { formatDay } from "@/lib/labels";
import { PontosConferidos } from "./EscalaPublicar";

/** Enviar, devolver e onde a escala está no caminho até a publicação (fatia 5x2-4B). [5x2-4B] */

const mensagem = (e: unknown, senao: string) => (e instanceof Error ? e.message : senao);

export function ChipDaSituacao({ situacao }: { situacao: SituacaoDaEscala }) {
  return <Chip tone={SITUACAO[situacao].tom}>{SITUACAO[situacao].rotulo}</Chip>;
}

/** Quem enviou, quem aprovou ou por que voltou: o que vale agora, no topo da tela. */
export function CaminhoDaEscala({ caminho }: { caminho: NonNullable<Escala["caminho"]> }) {
  const { envio, aprovacao, devolucao } = caminho;
  const quem = (x: { em: string | null; por: string | null }) => `${x.por ? ` por ${x.por}` : ""}${x.em ? ` em ${formatDay(x.em)}` : ""}`;
  if (devolucao) {
    return (
      <div className="escala-aviso" role="status">
        <strong>Devolvida{quem(devolucao)}.</strong>
        <p className="conferencia-citada">{devolucao.motivo}</p>
      </div>
    );
  }
  if (!envio && !aprovacao) return null;
  return (
    <div>
      {envio && <p className="muted">Enviada{quem(envio)}.</p>}
      {aprovacao && <p className="muted">Aprovada{quem(aprovacao)}. Ainda não publicada: a filial não vê.</p>}
      {aprovacao?.justificativa && <p className="conferencia-citada">Justificativa: {aprovacao.justificativa}</p>}
    </div>
  );
}

/** Enviar aceita a escala com problema, e mostra antes o que quem aprova vai ver. */
export function EnviarEscala(props: { escala: Escala; aoFechar: () => void; aoEnviar: (mensagem: string) => Promise<void> }) {
  const [conferencia, setConferencia] = useState<Conferencia | null>(null);
  const [falhou, setFalhou] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const id = props.escala.id;
  useEffect(() => {
    let vale = true;
    fetchConferencia(id)
      .then((r) => vale && setConferencia(r.conferencia))
      .catch(() => vale && setFalhou(true));
    return () => {
      vale = false;
    };
  }, [id]);

  async function enviar() {
    setEnviando(true);
    setErro(null);
    try {
      await enviarEscala(id);
      await props.aoEnviar("Escala enviada para aprovação. Você recebe um aviso quando ela for publicada ou devolvida.");
    } catch (e) {
      setErro(mensagem(e, "Não foi possível enviar."));
      setEnviando(false);
    }
  }

  const c = conferencia;
  return (
    <Dialog title="Enviar para aprovação" description="Enquanto aguarda, ninguém muda a escala. Para voltar a editar, retire o envio." onClose={props.aoFechar}>
      {!c && !falhou && <LoadingState label="Conferindo a escala…" />}
      {falhou && <p className="escala-aviso">A conferência não carregou. Dá para enviar assim mesmo: quem aprova confere de novo.</p>}
      {c && c.impede.length > 0 && (
        <section aria-label="O que impede a publicação">
          <h3 className="conferencia-impede">Impede a publicação</h3>
          <p className="muted">Dá para enviar assim, mas a escala não é aprovada enquanto isto não for resolvido.</p>
          <PontosConferidos grupos={c.impede} />
        </section>
      )}
      {c && c.libera.length > 0 && (
        <section aria-label="O que pede justificativa">
          <h3>Pede justificativa de quem aprova</h3>
          <PontosConferidos grupos={c.libera} />
        </section>
      )}
      {c?.avisos.map((a) => (
        <p key={a} className="escala-aviso">
          {a}
        </p>
      ))}
      {c && c.impede.length === 0 && c.libera.length === 0 && <p>Nada apontado na conferência.</p>}
      {erro && (
        <p className="form-error" role="alert">
          {erro}
        </p>
      )}
      <div className="form-actions">
        <Button type="button" onClick={enviar} disabled={enviando || (!c && !falhou)}>
          {enviando ? "Enviando…" : "Enviar"}
        </Button>
        <Button type="button" variant="secondary" onClick={props.aoFechar} disabled={enviando}>
          Cancelar
        </Button>
      </div>
    </Dialog>
  );
}

export function DevolverEscala(props: { escala: Escala; aoFechar: () => void; aoDevolver: (mensagem: string) => Promise<void> }) {
  const [motivo, setMotivo] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const ajuda = useAjuda("escala.motivo_devolucao");

  async function devolver() {
    setEnviando(true);
    setErro(null);
    try {
      await devolverEscala(props.escala.id, motivo.trim());
      await props.aoDevolver("Escala devolvida. Ela voltou a ser rascunho.");
    } catch (e) {
      setErro(mensagem(e, "Não foi possível devolver."));
      setEnviando(false);
    }
  }

  return (
    <Dialog title="Devolver a escala" description="Ela volta a ser rascunho, e quem enviou recebe o motivo." onClose={props.aoFechar}>
      <label className="form-field">
        <RotuloDoCampo ajuda={ajuda}>Motivo</RotuloDoCampo>
        <textarea {...ajuda.campo} className="conferencia-motivo" value={motivo} maxLength={MAX_JUSTIFICATIVA} onChange={(e) => setMotivo(e.target.value)} />
      </label>
      <p className="muted">
        De {MIN_JUSTIFICATIVA} a {MAX_JUSTIFICATIVA} caracteres.
      </p>
      {erro && (
        <p className="form-error" role="alert">
          {erro}
        </p>
      )}
      <div className="form-actions">
        <Button type="button" onClick={devolver} disabled={enviando || motivo.trim().length < MIN_JUSTIFICATIVA}>
          {enviando ? "Devolvendo…" : "Devolver"}
        </Button>
        <Button type="button" variant="secondary" onClick={props.aoFechar} disabled={enviando}>
          Cancelar
        </Button>
      </div>
    </Dialog>
  );
}
