import { useState } from "react";
import {
  importarFichas,
  previaDaImportacao,
  type LinhaConferida,
  type LinhaDeFicha,
  type PreviaDaImportacao,
} from "@/api/ferramenta-escala";
import { RotuloDoCampo, useAjuda } from "@/components/Ajuda";
import { Button } from "@/components/Button";
import { Chip } from "@/components/Chip";
import { LoadingState } from "@/components/LoadingState";
import { horas } from "@/lib/escala";
import { rotuloDoDia } from "@/lib/escala-5x2";
import {
  CABECALHO_DO_MODELO,
  ROTULO_DA_SITUACAO,
  ROTULO_DO_CAMPO,
  SITUACOES_QUE_GRAVAM,
  linhasDaPlanilhaDeFichas,
} from "@/lib/escala-importar-fichas";
import { PlanilhaIlegivel, gerarXlsx, lerXlsx, pareceOfficeProtegido, pareceXlsx } from "@/lib/xlsx";
import "@/components/data-table.css";
import "./escala.css";

/**
 * Escala 5x2-6: importar a ficha de escala por planilha, na filial da tela.
 * A prévia mostra o que é novo, o que falta e o que diverge; gravar preenche
 * só o que está vazio na ficha, das pessoas marcadas. Divergência fica para
 * o RH corrigir na ficha. [5x2-6]
 */

const mensagem = (e: unknown, padrao: string) => (e instanceof Error ? e.message : padrao);

const TOM: Record<string, "danger" | "warning" | "success" | "info" | "neutral"> = {
  revisao: "warning",
  erro: "danger",
  nova: "success",
  completa: "success",
  diverge: "info",
  igual: "neutral",
  sem_dado: "neutral",
};

const ORDEM = ["revisao", "erro", "nova", "completa", "diverge", "igual", "sem_dado"] as const;

function valor(campo: string, v: number | string | null): string {
  if (v === null || v === "") return "vazio";
  if (campo === "carga" && typeof v === "number") return horas(v);
  if (campo === "folga" && typeof v === "number") return rotuloDoDia(v) ?? String(v);
  return String(v);
}

function baixarModelo() {
  const blob = new Blob([gerarXlsx([CABECALHO_DO_MODELO], "Fichas") as BlobPart], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "modelo-fichas-de-escala.xlsx";
  a.click();
  URL.revokeObjectURL(url);
}

function Detalhe({ l }: { l: LinhaConferida }) {
  return (
    <>
      {l.motivos.map((m) => (
        <span key={m} className="padrao-obs">
          {m}
        </span>
      ))}
      {l.campos
        .filter((c) => c.estado !== "invalido")
        .map((c) => (
          <span key={c.campo} className="padrao-obs">
            {ROTULO_DO_CAMPO[c.campo]}:{" "}
            {c.estado === "falta"
              ? `grava ${valor(c.campo, c.planilha)}`
              : c.estado === "igual"
                ? "igual"
                : `diverge: no Portal ${valor(c.campo, c.portal)}, na planilha ${valor(c.campo, c.planilha)} (não grava)`}
          </span>
        ))}
    </>
  );
}

export function ImportarFichas(props: { filial: string; nomeDaFilial: string; aoGravar: () => void }) {
  const [arquivo, setArquivo] = useState<string | null>(null);
  const [linhas, setLinhas] = useState<LinhaDeFicha[] | null>(null);
  const [previa, setPrevia] = useState<PreviaDaImportacao | null>(null);
  const [marcadas, setMarcadas] = useState<Set<string>>(new Set());
  const [conferindo, setConferindo] = useState(false);
  const [gravando, setGravando] = useState(false);
  const [resultado, setResultado] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const ajudaArquivo = useAjuda("escala.importar_arquivo");

  async function conferir(ls: LinhaDeFicha[]) {
    setConferindo(true);
    setErro(null);
    try {
      const p = await previaDaImportacao(props.filial, ls);
      setPrevia(p);
      setMarcadas(new Set(p.linhas.filter((l) => l.pessoa && (SITUACOES_QUE_GRAVAM as readonly string[]).includes(l.situacao)).map((l) => l.pessoa!.id)));
    } catch (e) {
      setErro(mensagem(e, "Falha ao conferir a planilha."));
    } finally {
      setConferindo(false);
    }
  }

  async function escolher(f: File | null) {
    setArquivo(f?.name ?? null);
    setLinhas(null);
    setPrevia(null);
    setResultado(null);
    setErro(null);
    if (!f) return;
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      if (pareceOfficeProtegido(bytes)) throw new PlanilhaIlegivel("Este arquivo está protegido por senha ou é do Excel antigo (.xls). Salve como .xlsx sem senha.");
      if (!pareceXlsx(bytes)) throw new PlanilhaIlegivel("Envie a planilha .xlsx: o modelo ou a planilha da folha.");
      const lido = linhasDaPlanilhaDeFichas(await lerXlsx(bytes));
      if ("erro" in lido) throw new PlanilhaIlegivel(lido.erro);
      setLinhas(lido.linhas);
      await conferir(lido.linhas);
    } catch (e) {
      setErro(e instanceof PlanilhaIlegivel ? e.message : "Não consegui ler este arquivo. Envie a planilha .xlsx.");
    }
  }

  async function gravar() {
    if (!linhas) return;
    setGravando(true);
    setErro(null);
    try {
      const r = await importarFichas(props.filial, linhas, [...marcadas]);
      const partes = [`${r.gravadas.length} ficha(s) gravada(s).`];
      if (r.mudaram.length > 0) partes.push(`Mudaram desde a conferência e não foram gravadas: ${r.mudaram.map((m) => `${m.nome} (linha ${m.linha})`).join(", ")}.`);
      setResultado(partes.join(" "));
      props.aoGravar();
      await conferir(linhas);
    } catch (e) {
      setErro(mensagem(e, "Falha ao gravar as fichas."));
    } finally {
      setGravando(false);
    }
  }

  const ordenadas = previa ? [...previa.linhas].sort((a, b) => ORDEM.indexOf(a.situacao) - ORDEM.indexOf(b.situacao) || a.linha - b.linha) : [];
  const gravaveis = previa ? previa.linhas.filter((l) => l.pessoa && (SITUACOES_QUE_GRAVAM as readonly string[]).includes(l.situacao)) : [];

  return (
    <section className="form-section">
      <h3>Importar fichas por planilha</h3>
      <p className="muted">
        Para a filial {props.nomeDaFilial}. A planilha só preenche o que está vazio na ficha. O que diverge do Portal aparece aqui e não é gravado: corrija na
        ficha, se for o caso. Ninguém é achado pelo nome, só pela matrícula.
      </p>
      <div className="form-actions">
        <label className="form-field escala-campo-medio">
          <RotuloDoCampo ajuda={ajudaArquivo}>Planilha (.xlsx)</RotuloDoCampo>
          <input
            {...ajudaArquivo.campo}
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={(e) => void escolher(e.target.files?.[0] ?? null)}
          />
        </label>
        <Button type="button" variant="secondary" size="compact" onClick={baixarModelo}>
          Baixar modelo
        </Button>
      </div>
      {conferindo && <LoadingState label="Conferindo…" />}
      {previa && !conferindo && (
        <>
          <p className="escala-importar-resumo">
            {ORDEM.filter((s) => previa.resumo[s] > 0).map((s) => (
              <Chip key={s} tone={TOM[s]}>
                {ROTULO_DA_SITUACAO[s]}: {previa.resumo[s]}
              </Chip>
            ))}
          </p>
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>
                    <span className="sr-only">Gravar</span>
                  </th>
                  <th>Linha</th>
                  <th>Matrícula</th>
                  <th>Pessoa</th>
                  <th>Situação</th>
                </tr>
              </thead>
              <tbody>
                {ordenadas.map((l) => {
                  const grava = l.pessoa !== null && (SITUACOES_QUE_GRAVAM as readonly string[]).includes(l.situacao);
                  return (
                    <tr key={l.linha}>
                      <td>
                        {grava && (
                          <input
                            type="checkbox"
                            aria-label={`Gravar a ficha de ${l.pessoa!.nome}`}
                            checked={marcadas.has(l.pessoa!.id)}
                            onChange={(e) => {
                              const n = new Set(marcadas);
                              if (e.target.checked) n.add(l.pessoa!.id);
                              else n.delete(l.pessoa!.id);
                              setMarcadas(n);
                            }}
                          />
                        )}
                      </td>
                      <td>{l.linha}</td>
                      <td>{l.matricula || <span className="muted">—</span>}</td>
                      <td>
                        <strong>{l.nome || l.pessoa?.nome || "—"}</strong>
                        <Detalhe l={l} />
                      </td>
                      <td>
                        <Chip tone={TOM[l.situacao]}>{ROTULO_DA_SITUACAO[l.situacao]}</Chip>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {gravaveis.length > 0 && (
            <div className="form-actions">
              <Button type="button" onClick={() => void gravar()} disabled={gravando || marcadas.size === 0}>
                {gravando ? "Gravando…" : `Gravar ${marcadas.size} ficha(s)`}
              </Button>
            </div>
          )}
        </>
      )}
      {arquivo && !previa && !conferindo && !erro && <p className="muted">{arquivo}</p>}
      {resultado && (
        <p className="form-hint" role="status">
          {resultado}
        </p>
      )}
      {erro && (
        <p className="form-error" role="alert">
          {erro}
        </p>
      )}
    </section>
  );
}
