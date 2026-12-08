import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { enviarParaCiencia, fetchDocumento, type Documento } from "@/api/ferramenta-contrato";
import { useModuleAccess } from "@/lib/module-access";
import { RotuloDoCampo, useAjuda } from "@/components/Ajuda";
import { Button } from "@/components/Button";
import { DocumentoMarkdown } from "@/components/DocumentoMarkdown";
import { LoadingState } from "@/components/LoadingState";
import { AVISO_DE_APOIO } from "@/lib/escala";
import { formatDay } from "@/lib/labels";
import { MARCADOR_DO_SALARIO, trocarSalario } from "@/lib/markdown";
import { validadoEm } from "@/lib/validacao";
import "./document-view.css";
import "./contrato.css";

const MARCA = "RASCUNHO — MODELO NÃO VALIDADO JURIDICAMENTE";

/** Texto como string CSS, para a margem de baixo de cada folha. */
const stringCss = (t: string) => `"${t.replace(/[\\"]/g, (c) => `\\${c}`).replace(/[\n\r]/g, " ")}"`;

/**
 * O documento gerado, para imprimir em A4. O salário é digitado aqui e só
 * troca o marcador na tela: não vai em requisição, `localStorage` nem URL, e
 * reimprimir pede de novo. O documento pendente de validação sai com a marca
 * d'água em todas as folhas; o validado sai sem marca, com a linha da
 * validação no rodapé. O regimento validado pode ir para ciência, como
 * documento do RH, por quem publica documentos do RH. [F3] [N2] [A13] [C3] [C4]
 */
export function ContratoImpressaoPage() {
  const { id = "" } = useParams();
  const [doc, setDoc] = useState<Documento | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [salario, setSalario] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [erroDoEnvio, setErroDoEnvio] = useState<string | null>(null);
  const { canWrite: publicaDocumentos } = useModuleAccess("documentos_rh");
  const ajudaSalario = useAjuda("contrato.salario_impressao");

  useEffect(() => {
    fetchDocumento(id)
      .then((r) => setDoc(r.documento))
      .catch((e) => setErro(e instanceof Error ? e.message : "Falha ao carregar o documento."));
  }, [id]);

  /**
   * Strings separadas por quebra de linha do CSS ("\\A"): o aviso em cima, a
   * validação (só no documento validado) e o modelo com a versão embaixo.
   */
  const rodape = doc
    ? [AVISO_DE_APOIO, ...(doc.aprovado_em ? [validadoEm(doc.aprovado_em)] : []), `${doc.modelo.nome}, versão ${doc.modelo.versao}`]
        .map(stringCss)
        .join(' "\\A" ')
    : stringCss(AVISO_DE_APOIO);

  useEffect(() => {
    const html = document.documentElement;
    html.style.setProperty("--contrato-rodape", rodape);
    return () => {
      html.style.removeProperty("--contrato-rodape");
    };
  }, [rodape]);

  if (erro) {
    return (
      <div className="doc-view">
        <p className="page-error" role="alert">
          {erro}
        </p>
        <Link to="/contratos?aba=documentos">← Voltar aos documentos</Link>
      </div>
    );
  }
  if (!doc) return <LoadingState label="Carregando o documento…" />;

  const pendente = doc.situacao_juridica !== "APPROVED";
  const podeEnviar = doc.tipo === "INTERNAL_RULES" && !pendente && doc.ciencia === null && publicaDocumentos;

  async function enviar() {
    if (!doc) return;
    setErroDoEnvio(null);
    setEnviando(true);
    try {
      const r = await enviarParaCiencia(doc.id);
      setDoc({ ...doc, ciencia: { id: r.ciencia.id, enviado_em: r.ciencia.enviado_em } });
    } catch (e) {
      setErroDoEnvio(e instanceof Error ? e.message : "Falha ao enviar para ciência.");
    } finally {
      setEnviando(false);
    }
  }
  /* O regimento não tem salário: o campo só aparece quando o documento tem o marcador. [R5] */
  const temSalario = doc.conteudo.includes(MARCADOR_DO_SALARIO);

  return (
    <div className="doc-view contrato-impressao-pagina">
      <div className="doc-toolbar">
        <Link to="/contratos?aba=documentos" className="doc-back">
          ← Voltar aos documentos
        </Link>
        {temSalario && (
          <label className="form-field contrato-salario">
            <RotuloDoCampo ajuda={ajudaSalario}>Salário (só na impressão, não é gravado)</RotuloDoCampo>
            <input
              {...ajudaSalario.campo}
              type="text"
              name="salario-na-impressao"
              autoComplete="off"
              inputMode="decimal"
              value={salario}
              placeholder="R$ 0,00"
              onChange={(e) => setSalario(e.target.value)}
            />
          </label>
        )}
        {podeEnviar && (
          <Button type="button" variant="secondary" disabled={enviando} onClick={() => void enviar()}>
            Enviar para ciência
          </Button>
        )}
        {doc.ciencia && (
          <Link to="/documentos-rh" className="contrato-ciencia">
            Enviado para ciência em {formatDay(doc.ciencia.enviado_em)}
          </Link>
        )}
        <Button type="button" onClick={() => window.print()}>
          Imprimir
        </Button>
      </div>
      {erroDoEnvio && (
        <p className="form-error doc-toolbar-erro" role="alert">
          {erroDoEnvio}
        </p>
      )}

      <article className="contrato-folha">
        {pendente && (
          <div className="contrato-marca" aria-hidden="true">
            <span>
              RASCUNHO
              <br />
              MODELO NÃO VALIDADO JURIDICAMENTE
            </span>
          </div>
        )}
        {pendente && <p className="sr-only">{MARCA}</p>}
        <DocumentoMarkdown>{trocarSalario(doc.conteudo, salario)}</DocumentoMarkdown>
        <p className="contrato-rodape-tela">
          {AVISO_DE_APOIO} {doc.aprovado_em && `${validadoEm(doc.aprovado_em)} `}Gerado em {formatDay(doc.gerado_em)} por {doc.gerado_por ?? "—"} ·{" "}
          {doc.modelo.nome}, versão {doc.modelo.versao}.
        </p>
      </article>
    </div>
  );
}
