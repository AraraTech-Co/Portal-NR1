import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { fetchVersao, type ConteudoDaVersao, type VersaoDaEscala } from "@/api/ferramenta-escala";
import { Chip } from "@/components/Chip";
import { LoadingState } from "@/components/LoadingState";
import { PageHeader } from "@/components/PageHeader";
import { AVISO_DE_APOIO, INICIAL_DO_DIA, TIPOS, descricaoDoPadrao, mesPorExtenso, rotuloNaLegenda, siglaDoTipo } from "@/lib/escala";
import { diasDaFaixa } from "@/lib/escala-cobertura";
import { limiteEmHoras } from "@/lib/escala-publicar";
import { formatDay } from "@/lib/labels";
import { PontosConferidos } from "./EscalaPublicar";
import "./escala.css";

const quantos = (n: number | null) => (n === null ? "sem limite" : String(n));

/**
 * Uma versão como foi publicada: a grade, os nomes daquele dia, os limites e
 * as faixas usados e o que foi liberado. Só leitura, e nada é relido do
 * cadastro de agora. Afastamento é só "Ausente". [5x2-4A] [E3]
 */
export function EscalaVersaoPage() {
  const { id = "", numero = "" } = useParams();
  const [versao, setVersao] = useState<(VersaoDaEscala & { conteudo: ConteudoDaVersao }) | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  useEffect(() => {
    let vale = true;
    fetchVersao(id, numero)
      .then((r) => vale && setVersao(r.versao))
      .catch((e) => vale && setErro(e instanceof Error ? e.message : "Falha ao carregar a versão."));
    return () => {
      vale = false;
    };
  }, [id, numero]);
  const porChave = useMemo(() => new Map((versao?.conteudo.celulas ?? []).map((c) => [`${c.pessoa}|${c.dia}`, c])), [versao]);
  const voltar = (
    <Link className="btn btn-secondary" to={`/escalas/${encodeURIComponent(id)}`}>
      Voltar à escala
    </Link>
  );
  if (erro) {
    return (
      <div>
        <p className="form-error" role="alert">
          {erro}
        </p>
        {voltar}
      </div>
    );
  }
  if (!versao) return <LoadingState label="Carregando a versão…" />;

  const c = versao.conteudo;
  const limites: [string, string][] = [
    ["Dias seguidos de trabalho", quantos(c.limites.max_dias_seguidos)],
    ["Domingos trabalhados seguidos", quantos(c.limites.max_domingos_seguidos)],
    ["Horas na semana", limiteEmHoras(c.limites.max_minutos_na_semana)],
    ["Descanso entre jornadas", limiteEmHoras(c.limites.descanso_entre_jornadas)],
    ["Descanso semanal", limiteEmHoras(c.limites.descanso_semanal)],
  ];
  return (
    <div className="escala-pagina">
      <PageHeader title={`Versão ${versao.numero} da escala de ${mesPorExtenso(c.mes)}`} description={`${c.filial.name}${c.setor ? ` — ${c.setor.name}` : ""}`} />
      <p className="escala-aviso">{AVISO_DE_APOIO}</p>
      <div className="escala-meta">
        <Chip tone="info">Só leitura</Chip>
        <span>
          Publicada em {formatDay(versao.publicada_em)}
          {versao.publicada_por ? ` por ${versao.publicada_por}` : ""}
          {versao.aprovada_por ? `, aprovada por ${versao.aprovada_por}` : ""}
        </span>
        <span>
          Padrão: <strong>{c.padrao.nome}</strong> · {descricaoDoPadrao(c.padrao)}
        </span>
        <span>{c.trabalha_feriado ? "Trabalha em feriado" : "Folga em feriado"}</span>
        {c.cobertura_minima !== null && <span>Cobertura mínima: {c.cobertura_minima} por dia</span>}
      </div>
      <div className="form-actions">{voltar}</div>

      {versao.liberados.length > 0 && (
        <section className="form-section escala-bloco">
          <h2>Liberado com justificativa</h2>
          <blockquote className="conferencia-citada">{versao.justificativa}</blockquote>
          <PontosConferidos grupos={versao.liberados} />
        </section>
      )}

      <div className="escala-legenda" aria-label="Legenda">
        {TIPOS.map((t) => (
          <span key={t.id} className={`escala-celula escala-${t.id}`}>
            {t.sigla} <span className="muted">{rotuloNaLegenda(t.id, true)}</span>
          </span>
        ))}
        <span className="muted">— fora da escala</span>
      </div>
      <div className="escala-grade-wrap">
        <table className="escala-grade">
          <thead>
            <tr>
              <th scope="col" className="escala-nome">
                Pessoa
              </th>
              {c.dias.map((d) => (
                <th key={d.dia} scope="col" className={`${d.dia_da_semana === 0 ? "escala-domingo" : ""} ${d.feriado ? "escala-feriado" : ""}`} title={d.feriado ? "Feriado" : undefined}>
                  <span>{Number(d.dia.slice(8))}</span>
                  <span className="escala-inicial">{INICIAL_DO_DIA[d.dia_da_semana]}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {c.pessoas.map((p) => (
              <tr key={p.id}>
                <th scope="row" className="escala-nome">
                  {p.nome}
                  {p.funcao && <span className="muted"> {p.funcao}</span>}
                </th>
                {c.dias.map((d) => {
                  const x = porChave.get(`${p.id}|${d.dia}`);
                  const rotulo = x
                    ? [rotuloNaLegenda(x.tipo, true), x.inicio && x.fim ? `${x.inicio}–${x.fim}` : null, x.almoco ? `almoço às ${x.almoco}` : null].filter(Boolean).join(" · ")
                    : "fora da escala";
                  return (
                    <td key={d.dia} className={d.dia_da_semana === 0 ? "escala-domingo" : ""}>
                      <span className={`escala-celula escala-${x ? x.tipo : "fora"}`} title={rotulo}>
                        {x ? siglaDoTipo(x.tipo) : "—"}
                      </span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <section className="form-section escala-bloco">
        <h2>Limites e faixas usados</h2>
        <dl className="escala-fixos">
          {limites.map(([nome, valor]) => [<dt key={`${nome}-t`}>{nome}</dt>, <dd key={`${nome}-d`}>{valor}</dd>])}
        </dl>
        {c.faixas.length === 0 ? (
          <p className="muted">A loja não tinha faixas de horário.</p>
        ) : (
          <ul className="escala-alertas">
            {c.faixas.map((f) => (
              <li key={f.nome}>
                <strong>{f.nome}</strong>, das {f.inicio} às {f.fim} ({diasDaFaixa(f.dias_da_semana)}):{" "}
                {f.minimos.length > 0 ? f.minimos.map((x) => `${x.funcao} (${x.setor}) ${x.minimo}`).join(", ") : "sem mínimo"}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
