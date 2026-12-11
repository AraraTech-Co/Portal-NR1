import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { fetchEscalaParaImprimir, type EscalaParaImprimir } from "@/api/ferramenta-escala";
import { useAuth } from "@/auth/AuthContext";
import { Button } from "@/components/Button";
import { LoadingState } from "@/components/LoadingState";
import { AVISO_DE_APOIO, INICIAL_DO_DIA, TIPOS, descricaoDoPadrao, horarioEspecial, mesPorExtenso, rotuloNaLegenda, siglaDoTipo } from "@/lib/escala";
import { formatDay } from "@/lib/labels";
import "./document-view.css";
import "./escala.css";

/**
 * A escala publicada impressa em A4 paisagem, para o quadro da filial. Usa só
 * a versão de impressão do servidor, que já vem sem observação, sem tipo de
 * afastamento, sem resumo e sem alertas: nada disso chega a esta página. O
 * cabeçalho se repete em cada folha, com a data da publicação e o aviso de
 * modelo de apoio; um rodapé repetido o Chrome desenha por cima do que vem
 * depois da tabela na última folha. [F2-2] [E3] [P2]
 */
export function EscalaImpressaoPage() {
  const { id = "" } = useParams();
  const { user } = useAuth();
  const [escala, setEscala] = useState<EscalaParaImprimir | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    fetchEscalaParaImprimir(id)
      .then((r) => setEscala(r.escala))
      .catch((e) => setErro(e instanceof Error ? e.message : "Falha ao carregar a escala."));
  }, [id]);

  const porChave = useMemo(() => new Map((escala?.celulas ?? []).map((c) => [`${c.pessoa}|${c.dia}`, c])), [escala]);
  const voltar = `/escalas/${encodeURIComponent(id)}`;

  if (erro) {
    return (
      <div className="doc-view">
        <p className="page-error" role="alert">
          {erro}
        </p>
        <Link to={voltar}>← Voltar à escala</Link>
      </div>
    );
  }
  if (!escala) return <LoadingState label="Montando a impressão…" />;

  const especiais = escala.pessoas.flatMap((p) =>
    escala.celulas
      .filter((c) => c.pessoa === p.id && horarioEspecial(c, escala.padrao))
      .map((c) => `${p.nome}, ${c.dia.slice(8, 10)}: ${c.inicio}–${c.fim}`),
  );
  /* Na 5x2, o turno de cada pessoa fica ao lado do nome; o "*" é só o horário diferente dele. [5x2-2] */
  const turnoDe = (id: string) => {
    const t = escala.padrao.tipo === "FIVE_TWO" ? escala.padrao.pessoas?.[id]?.turno ?? null : null;
    return t ? `${t.entrada}–${t.saida}` : null;
  };
  const onde = [escala.filial.name, escala.setor ? `setor ${escala.setor.name}` : null].filter(Boolean).join(" · ");
  const colunas = escala.dias.length + 1;

  return (
    <div className="doc-view escala-impressao-pagina">
      <div className="doc-toolbar">
        <Link to={voltar} className="doc-back">
          ← Voltar à escala
        </Link>
        <Button type="button" onClick={() => window.print()}>
          Imprimir
        </Button>
      </div>

      <table className="escala-impressao">
        {/* As larguras vêm daqui: com a grade fixa, a primeira linha (o cabeçalho que ocupa tudo) não as diz. */}
        <colgroup>
          <col className="escala-impressao-col-nome" />
          {escala.dias.map((d) => (
            <col key={d.dia} />
          ))}
        </colgroup>
        <thead>
          <tr>
            <th colSpan={colunas} className="escala-impressao-cabeca">
              <span className="escala-impressao-titulo">Escala de {mesPorExtenso(escala.mes)}</span>
              <span>
                {user?.organization.name ? `${user.organization.name} · ` : ""}
                {onde}
              </span>
              <span>
                Padrão {escala.padrao.nome} · {descricaoDoPadrao(escala.padrao)}
              </span>
              <small className="escala-impressao-apoio">
                Publicada em {formatDay(escala.publicada_em)} · {AVISO_DE_APOIO}
              </small>
            </th>
          </tr>
          <tr>
            <th scope="col" className="escala-impressao-nome">
              Pessoa
            </th>
            {escala.dias.map((d) => (
              <th key={d.dia} scope="col" className={`${d.dia_da_semana === 0 ? "escala-domingo" : ""} ${d.feriado ? "escala-feriado" : ""}`}>
                <span>{Number(d.dia.slice(8))}</span>
                <span className="escala-inicial">{INICIAL_DO_DIA[d.dia_da_semana]}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {escala.pessoas.map((p) => (
            <tr key={p.id}>
              <th scope="row" className="escala-impressao-nome">
                {p.nome}
                {turnoDe(p.id) && <span className="muted"> · {turnoDe(p.id)}</span>}
              </th>
              {escala.dias.map((d) => {
                const fora = Boolean(p.desligado_em && d.dia > p.desligado_em);
                const c = porChave.get(`${p.id}|${d.dia}`);
                return (
                  <td key={d.dia} className={`${d.dia_da_semana === 0 ? "escala-domingo" : ""} ${c && !fora ? `escala-${c.tipo}` : ""}`}>
                    {fora || !c ? "—" : siglaDoTipo(c.tipo)}
                    {!fora && c && horarioEspecial(c, escala.padrao) ? "*" : ""}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
        {/*
          A legenda é a última linha da própria tabela: depois de uma tabela
          com cabeçalho repetido, o Chrome põe o que vem a seguir por cima da
          última linha, sem contar a altura do cabeçalho na última folha.
        */}
        <tbody>
          <tr>
            <td colSpan={colunas} className="escala-impressao-notas">
              <p>
                {TIPOS.map((t) => `${t.sigla} = ${rotuloNaLegenda(t.id, true)}`).join(" · ")} · * horário especial · — fora da escala
              </p>
              {especiais.length > 0 && <p>Horário especial: {especiais.join("; ")}.</p>}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
