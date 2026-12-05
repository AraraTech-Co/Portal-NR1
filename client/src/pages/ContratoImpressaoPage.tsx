import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { fetchDocumento, type Documento } from "@/api/ferramenta-contrato";
import { Button } from "@/components/Button";
import { DocumentoMarkdown } from "@/components/DocumentoMarkdown";
import { LoadingState } from "@/components/LoadingState";
import { AVISO_DE_APOIO } from "@/lib/escala";
import { formatDay } from "@/lib/labels";
import { MARCADOR_DO_SALARIO, trocarSalario } from "@/lib/markdown";
import "./document-view.css";
import "./contrato.css";

const MARCA = "RASCUNHO — MODELO NÃO VALIDADO JURIDICAMENTE";

/** Texto como string CSS, para a margem de baixo de cada folha. */
const stringCss = (t: string) => `"${t.replace(/[\\"]/g, (c) => `\\${c}`).replace(/[\n\r]/g, " ")}"`;

/**
 * O documento gerado, para imprimir em A4. O salário é digitado aqui e só
 * troca o marcador na tela: não vai em requisição, `localStorage` nem URL, e
 * reimprimir pede de novo. O documento pendente de validação sai com a marca
 * d'água em todas as folhas. [F3] [N2] [A13]
 */
export function ContratoImpressaoPage() {
  const { id = "" } = useParams();
  const [doc, setDoc] = useState<Documento | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [salario, setSalario] = useState("");

  useEffect(() => {
    fetchDocumento(id)
      .then((r) => setDoc(r.documento))
      .catch((e) => setErro(e instanceof Error ? e.message : "Falha ao carregar o documento."));
  }, [id]);

  /** Duas strings separadas por quebra de linha do CSS ("\\A"): o aviso em cima, o modelo e a versão embaixo. */
  const rodape = doc ? `${stringCss(AVISO_DE_APOIO)} "\\A" ${stringCss(`${doc.modelo.nome}, versão ${doc.modelo.versao}`)}` : stringCss(AVISO_DE_APOIO);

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
            Salário (só na impressão, não é gravado)
            <input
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
        <Button type="button" onClick={() => window.print()}>
          Imprimir
        </Button>
      </div>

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
          {AVISO_DE_APOIO} Gerado em {formatDay(doc.gerado_em)} por {doc.gerado_por ?? "—"} · {doc.modelo.nome}, versão {doc.modelo.versao}.
        </p>
      </article>
    </div>
  );
}
