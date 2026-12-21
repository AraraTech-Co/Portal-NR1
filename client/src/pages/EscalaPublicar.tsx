import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { aprovarEscala, fetchConferencia, fetchVersoes, publicarEscala, type Conferencia, type Escala, type GrupoConferido, type VersaoDaEscala } from "@/api/ferramenta-escala";
import { ApiError } from "@/api/client";
import { AjudaSolta, RotuloDoCampo, useAjuda } from "@/components/Ajuda";
import { Button } from "@/components/Button";
import { Dialog } from "@/components/Dialog";
import { LoadingState } from "@/components/LoadingState";
import { mensagemDePublicada } from "@/lib/escala";
import { rotuloDePublicar } from "@/lib/escala-caminho";
import { MAX_JUSTIFICATIVA, MIN_JUSTIFICATIVA, conferenciaDaRecusa, contarItens, podePublicar } from "@/lib/escala-publicar";
import { formatDay } from "@/lib/labels";
import { useModuleAccess } from "@/lib/module-access";

/**
 * Publicar a escala e as versões guardadas (fatia 5x2-4A). A conferência é do
 * servidor, refeita na hora de publicar; esta janela só antecipa o resultado. [5x2-4A]
 */

/** Cada tipo de ponto, fechado quando a lista é longa. */
export function PontosConferidos({ grupos }: { grupos: GrupoConferido[] }) {
  return (
    <div className="conferencia-grupos">
      {grupos.map((g) => (
        <details key={g.tipo} open={g.itens.length <= 5}>
          <summary>
            {g.titulo} <span className="muted">({g.itens.length})</span>
          </summary>
          <ul className="escala-alertas">
            {g.itens.map((x, i) => (
              <li key={i}>
                {x.pessoa && <strong>{x.pessoa}: </strong>}
                {x.mensagem}
              </li>
            ))}
          </ul>
        </details>
      ))}
    </div>
  );
}

const pontos = (n: number, um: string, varios: string) => (n === 1 ? `1 ponto ${um}` : `${n} pontos ${varios}`);

/**
 * A conferência, a justificativa do que o RH libera e o aviso no mural. Em
 * "aprovar", a mesma conferência sem o mural. [F2-2] [P4] [5x2-4A] [5x2-4B]
 */
export function PublicarEscala(props: { escala: Escala; modo: "publicar" | "aprovar"; aoFechar: () => void; aoPublicar: (mensagem: string) => Promise<void> }) {
  const aprovando = props.modo === "aprovar";
  const acao = aprovando ? "Aprovar" : rotuloDePublicar(props.escala.situacao);
  const { canWrite: escreveNoMural } = useModuleAccess("mural");
  const [mural, setMural] = useState(escreveNoMural);
  const [conferencia, setConferencia] = useState<Conferencia | null>(null);
  const [justificativa, setJustificativa] = useState("");
  /** O motivo dado na aprovação, quando a lista ainda é a mesma. [5x2-4B] */
  const [jaJustificada, setJaJustificada] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const ajuda = useAjuda("escala.justificativa");
  const id = props.escala.id;

  const conferir = useCallback(() => {
    setErro(null);
    fetchConferencia(id)
      .then((r) => {
        setConferencia(r.conferencia);
        setJaJustificada(r.justificativa_aprovada);
      })
      .catch((e) => setErro(e instanceof Error ? e.message : "Não foi possível conferir a escala."));
  }, [id]);
  useEffect(() => conferir(), [conferir]);

  async function publicar() {
    if (!conferencia) return;
    setEnviando(true);
    setErro(null);
    try {
      const decisao = {
        justificativa: conferencia.libera.length > 0 && jaJustificada === null ? justificativa.trim() : null,
        assinatura: conferencia.assinatura,
      };
      if (aprovando) {
        await aprovarEscala(id, decisao);
        await props.aoPublicar("Escala aprovada. A filial só a vê depois de publicada.");
        return;
      }
      const r = await publicarEscala(id, { mural, ...decisao });
      await props.aoPublicar(`${r.aviso ? mensagemDePublicada(r.avisados) : "Escala publicada sem aviso no mural."} Versão ${r.versao} guardada.`);
    } catch (e) {
      /* A recusa traz a conferência refeita: a lista na tela passa a ser ela, e o texto escrito fica. */
      const nova = e instanceof ApiError ? conferenciaDaRecusa(e.body) : null;
      if (nova) {
        setConferencia(nova);
        setJaJustificada(null);
      }
      setErro(e instanceof Error ? e.message : aprovando ? "Não foi possível aprovar." : "Não foi possível publicar.");
      setEnviando(false);
    }
  }

  const c = conferencia;
  return (
    <Dialog
      title={`${acao} a escala`}
      description={aprovando ? "Aprovar não publica: a filial só vê a escala depois de publicada." : "A escala publicada fica só leitura. Para mudar, volte para rascunho."}
      onClose={props.aoFechar}
    >
      {!c && !erro && <LoadingState label="Conferindo a escala…" />}
      {c && c.impede.length > 0 && (
        <section aria-label="O que impede a publicação">
          <h3 className="conferencia-impede">{pontos(contarItens(c.impede), "impede a publicação", "impedem a publicação")}</h3>
          <p className="muted">Corrija cada um e abra esta janela de novo. Nenhuma justificativa libera estes pontos.</p>
          <PontosConferidos grupos={c.impede} />
        </section>
      )}
      {c?.avisos.map((a) => (
        <p key={a} className="escala-aviso">
          {a}
        </p>
      ))}
      {c && c.libera.length > 0 && (
        <section aria-label="O que pede justificativa">
          <h3>{pontos(contarItens(c.libera), "pede justificativa", "pedem justificativa")}</h3>
          <PontosConferidos grupos={c.libera} />
          {c.impede.length === 0 && jaJustificada !== null && <p className="conferencia-citada">Justificativa dada na aprovação: {jaJustificada}</p>}
          {c.impede.length === 0 && jaJustificada === null && (
            <>
              <label className="form-field">
                <RotuloDoCampo ajuda={ajuda}>Justificativa</RotuloDoCampo>
                <textarea {...ajuda.campo} className="conferencia-motivo" value={justificativa} maxLength={MAX_JUSTIFICATIVA} onChange={(e) => setJustificativa(e.target.value)} />
              </label>
              <p className="muted">
                De {MIN_JUSTIFICATIVA} a {MAX_JUSTIFICATIVA} caracteres. Libera a falta de pessoas. Não libera limite de jornada nem falta de responsável.
              </p>
            </>
          )}
        </section>
      )}
      {c && c.impede.length === 0 && c.libera.length === 0 && <p>Nada apontado na conferência.</p>}
      {c && c.impede.length === 0 && !aprovando && (
        <>
          <label className="escala-check">
            <input type="checkbox" checked={mural} disabled={!escreveNoMural} onChange={(e) => setMural(e.target.checked)} />
            Avisar no mural da filial
          </label>
          {escreveNoMural ? (
            <p className="muted">
              O aviso vai para a filial {props.escala.filial.name} inteira e para quem atende todas as filiais, como no mural
              {props.escala.setor ? `; a escala do setor ${props.escala.setor.name} também é vista pela filial toda` : ""}. O aviso mostra só
              "ausente", sem o tipo do afastamento, e nenhuma observação.
            </p>
          ) : (
            <p className="muted">Seu papel não publica no mural: a escala é publicada sem aviso.</p>
          )}
        </>
      )}
      {erro && (
        <p className="form-error" role="alert">
          {erro}
        </p>
      )}
      <div className="form-actions">
        {c && c.impede.length === 0 && (
          <Button type="button" onClick={publicar} disabled={enviando || !podePublicar(c, justificativa, jaJustificada)}>
            {enviando ? (aprovando ? "Aprovando…" : "Publicando…") : acao}
          </Button>
        )}
        {!c && erro && (
          <Button type="button" onClick={conferir}>
            Conferir de novo
          </Button>
        )}
        <Button type="button" variant="secondary" onClick={props.aoFechar} disabled={enviando}>
          {c && c.impede.length > 0 ? "Fechar" : "Cancelar"}
        </Button>
      </div>
    </Dialog>
  );
}

/** A lista das versões publicadas, sem o conteúdo: ele vem só na versão aberta. [5x2-4A] */
export function VersoesDaEscala({ escala }: { escala: Escala }) {
  const [versoes, setVersoes] = useState<VersaoDaEscala[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  useEffect(() => {
    if (escala.versoes === 0) return;
    let vale = true;
    fetchVersoes(escala.id)
      .then((r) => vale && setVersoes(r.versoes))
      .catch((e) => vale && setErro(e instanceof Error ? e.message : "Falha ao carregar as versões."));
    return () => {
      vale = false;
    };
  }, [escala.id, escala.versoes]);
  if (escala.versoes === 0) return null;
  return (
    <section className="form-section escala-bloco">
      <h2 aria-label="Versões">
        Versões <AjudaSolta chave="escala.versoes" rotulo="Versões" />
      </h2>
      {erro && (
        <p className="form-error" role="alert">
          {erro}
        </p>
      )}
      {!versoes && !erro && <LoadingState label="Carregando as versões…" />}
      {versoes && (
        <ul className="escala-versoes">
          {versoes.map((v) => (
            <li key={v.numero}>
              <Link to={`/escalas/${encodeURIComponent(escala.id)}/versoes/${v.numero}`}>Versão {v.numero}</Link>
              <span>
                publicada em {formatDay(v.publicada_em)}
                {v.publicada_por ? ` por ${v.publicada_por}` : ""}
              </span>
              <span className="muted">{v.liberados.length > 0 ? "com justificativa" : "sem nada a liberar"}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
