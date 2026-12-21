import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { fetchPainelDasLojas, type EscalaNoPainel, type PainelDasLojas } from "@/api/ferramenta-escala";
import { Chip } from "@/components/Chip";
import { EmptyState } from "@/components/EmptyState";
import { LoadingState } from "@/components/LoadingState";
import { PageHeader } from "@/components/PageHeader";
import { mesPorExtenso, proximoMes } from "@/lib/escala";
import { ORDEM_NO_PAINEL, ROTULO_DO_FILTRO, SITUACAO_NO_PAINEL, filtrarPainel, resumoDoPainel, textoDosPontos, type FiltroDoPainel } from "@/lib/escala-painel";
import { formatDay } from "@/lib/labels";
import "@/components/data-table.css";
import "./escala.css";

const FILTROS: FiltroDoPainel[] = ["TODAS", "SEM_ESCALA", "IMPEDE", ...ORDEM_NO_PAINEL];

/**
 * O painel do RH (fatia 5x2-5A): todas as lojas do mês, inclusive a que ainda
 * não tem escala, com a situação de cada escala e o que a conferência aponta.
 * Cada um vê as lojas que o servidor diz que são dele. [5x2-5A]
 */
export function EscalasPainelPage() {
  const [mes, setMes] = useState(proximoMes());
  const [filtro, setFiltro] = useState<FiltroDoPainel>("TODAS");
  const [painel, setPainel] = useState<PainelDasLojas | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    if (!mes) return;
    let vale = true;
    setPainel(null);
    setErro(null);
    fetchPainelDasLojas(mes)
      .then((r) => vale && setPainel(r))
      .catch((e) => vale && setErro(e instanceof Error ? e.message : "Falha ao carregar o painel."));
    return () => {
      vale = false;
    };
  }, [mes]);

  const lojas = useMemo(() => (painel ? filtrarPainel(painel.lojas, filtro) : []), [painel, filtro]);

  return (
    <div className="escala-pagina">
      <PageHeader title="Painel das lojas" description="A situação da escala de cada loja no mês, do rascunho à publicação." />
      <div className="form-actions">
        <Link className="btn btn-secondary" to="/escalas">
          ← Voltar às escalas
        </Link>
      </div>

      <section className="form-section">
        <div className="escala-cabeca">
          <h2>{mes ? mesPorExtenso(mes) : "Escolha o mês"}</h2>
          <div className="painel-filtros">
          <label className="form-field escala-campo-curto">
            Mês
            <input type="month" value={mes} onChange={(e) => setMes(e.target.value)} />
          </label>
          <label className="form-field escala-campo-medio">
            Mostrar
            <select value={filtro} onChange={(e) => setFiltro(e.target.value as FiltroDoPainel)}>
              {FILTROS.map((f) => (
                <option key={f} value={f}>
                  {ROTULO_DO_FILTRO[f]}
                </option>
              ))}
            </select>
          </label>
          </div>
        </div>

        {erro && (
          <p className="form-error" role="alert">
            {erro}
          </p>
        )}
        {!painel && !erro && mes && <LoadingState label="Conferindo as escalas…" />}
        {painel && (
          <>
            <ul className="painel-totais" aria-label="Totais do mês">
              {resumoDoPainel(painel.totais).map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
            {painel.lojas.length === 0 && <EmptyState title="Nenhuma loja atribuída a você" description="As escalas aparecem por loja. Peça ao RH para atribuir a sua." />}
            {painel.lojas.length > 0 && lojas.length === 0 && <EmptyState title="Nenhuma loja neste filtro" />}
            {lojas.length > 0 && (
              <div className="data-table-wrap">
                <table className="data-table painel-tabela">
                  <thead>
                    <tr>
                      <th scope="col">Loja</th>
                      <th scope="col">Escala</th>
                      <th scope="col">Situação</th>
                      <th scope="col">Conferência</th>
                      <th scope="col">Caminho</th>
                      <th scope="col" />
                    </tr>
                  </thead>
                  <tbody>
                    {lojas.map((l) =>
                      l.escalas.length === 0 ? (
                        <tr key={l.id}>
                          <th scope="row">{l.nome}</th>
                          <td className="muted">—</td>
                          <td>
                            <Chip tone="neutral">Sem escala</Chip>
                          </td>
                          <td />
                          <td />
                          <td />
                        </tr>
                      ) : (
                        l.escalas.map((e, i) => <LinhaDaEscala key={e.id} loja={i === 0 ? { nome: l.nome, linhas: l.escalas.length } : null} escala={e} />)
                      ),
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}

/** A loja aparece só na primeira linha, ocupando as linhas de todas as escalas dela. */
function LinhaDaEscala({ loja, escala: e }: { loja: { nome: string; linhas: number } | null; escala: EscalaNoPainel }) {
  const pontos = textoDosPontos(e.pontos);
  const quem = (x: { em: string | null; por: string | null }) => `${x.por ? ` por ${x.por}` : ""}${x.em ? ` em ${formatDay(x.em)}` : ""}`;
  return (
    <tr>
      {loja && (
        <th scope="rowgroup" rowSpan={loja.linhas}>
          {loja.nome}
        </th>
      )}
      <td>
        {e.setor?.nome ?? "Filial inteira"}
        <span className="muted"> · {e.pessoas === 1 ? "1 pessoa" : `${e.pessoas} pessoas`}</span>
      </td>
      <td>
        <Chip tone={SITUACAO_NO_PAINEL[e.situacao].tom}>{SITUACAO_NO_PAINEL[e.situacao].rotulo}</Chip>
      </td>
      <td>{pontos ? <Chip tone={pontos.tom}>{pontos.texto}</Chip> : <span className="muted">Conferida ao publicar</span>}</td>
      <td>
        {e.envio && <span className="muted">Enviada{quem(e.envio)}</span>}
        {e.devolucao && (
          <>
            <span className="muted">Devolvida{quem(e.devolucao)}</span>
            {e.devolucao.motivo && <p className="conferencia-citada">{e.devolucao.motivo}</p>}
          </>
        )}
      </td>
      <td>
        <Link to={`/escalas/${encodeURIComponent(e.id)}`}>Abrir</Link>
      </td>
    </tr>
  );
}
