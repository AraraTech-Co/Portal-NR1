import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { fetchEscalaParaImprimir, type EscalaParaImprimir } from "@/api/ferramenta-escala";
import { useAuth } from "@/auth/AuthContext";
import { Button } from "@/components/Button";
import { LoadingState } from "@/components/LoadingState";
import { AVISO_DE_APOIO, INICIAL_DO_DIA, TIPOS, descricaoDoPadrao, horarioEspecial, mesPorExtenso, rotuloNaLegenda, siglaDoTipo } from "@/lib/escala";
import { formatDay } from "@/lib/labels";
import { agruparPorFuncao, filtrarPessoas, periodoPorExtenso } from "@/lib/escala-recorte";
import { almocoDoDia, almocosPorTurma, linhasDoExcel, nomeDoExcel, trabalha } from "@/lib/escala-exportar";
import { gerarXlsx } from "@/lib/xlsx";
import { ControlesDoRecorte, MarcaDoTurno, avisoDaVizinha, colunasDoRecorte, turnoDaPessoa, useCoresDosTurnos, useRecorte, useVizinha } from "./EscalaRecorte";
import "./document-view.css";
import "./escala.css";

function baixar(blob: Blob, nome: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = nome;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/**
 * A escala publicada impressa em A4 paisagem, para o quadro da filial. Usa só
 * a versão de impressão do servidor, que já vem sem observação, sem tipo de
 * afastamento, sem resumo e sem alertas: nada disso chega a esta página. O
 * cabeçalho se repete em cada folha, com a data da publicação e o aviso de
 * modelo de apoio; um rodapé repetido o Chrome desenha por cima do que vem
 * depois da tabela na última folha. [F2-2] [E3] [P2]
 *
 * Sai da última versão publicada. Na semana e na quinzena, cada dia traz o
 * horário e o almoço; no mês, o almoço vai numa tabela por turma, abaixo. O
 * PDF é o "Salvar como PDF" da impressão; o Excel tem uma linha por pessoa e
 * dia do recorte, com os mesmos filtros. [5x2-5C]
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
  /* A mesma semana, quinzena ou mês e os mesmos filtros da tela; o mês vizinho, só publicado. [5x2-5B] */
  const { recorte, filtros, mudar, dias, busca } = useRecorte(escala?.mes);
  const vizinha = useVizinha<EscalaParaImprimir>(escala, dias, true);
  const cores = useCoresDosTurnos(escala?.padrao);
  const turnoDe = useCallback((p: string) => (escala ? turnoDaPessoa(escala.padrao, p)?.nome ?? null : null), [escala]);
  const voltar = `/escalas/${encodeURIComponent(id)}${busca ? `?${busca}` : ""}`;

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

  const colunas = colunasDoRecorte<EscalaParaImprimir>(escala, dias, vizinha);
  const visiveis = filtrarPessoas(escala.pessoas, filtros, turnoDe);
  const grupos = filtros.agrupar ? agruparPorFuncao(visiveis) : [{ funcao: null, pessoas: visiveis }];
  const noRecorte = new Set(dias);
  const especiais = visiveis.flatMap((p) =>
    escala.celulas
      .filter((c) => c.pessoa === p.id && noRecorte.has(c.dia) && horarioEspecial(c, escala.padrao))
      .map((c) => `${p.nome}, ${c.dia.slice(8, 10)}/${c.dia.slice(5, 7)}: ${c.inicio}–${c.fim}`),
  );
  const aviso = avisoDaVizinha(vizinha, true);
  const titulo = recorte.visao === "mes" ? `Escala de ${mesPorExtenso(escala.mes)}` : `Escala de ${periodoPorExtenso(dias)}`;
  const onde = [escala.filial.name, escala.setor ? `setor ${escala.setor.name}` : null].filter(Boolean).join(" · ");
  const largura = colunas.length + 1;
  const porDia = recorte.visao !== "mes";
  const turmas = porDia ? [] : almocosPorTurma(visiveis, escala.celulas, noRecorte);
  const baixarExcel = () =>
    baixar(
      new Blob([gerarXlsx(linhasDoExcel(escala, visiveis, colunas), "Escala") as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }),
      nomeDoExcel(escala, dias),
    );

  return (
    <div className="doc-view escala-impressao-pagina">
      <div className="doc-toolbar">
        <Link to={voltar} className="doc-back">
          ← Voltar à escala
        </Link>
        <Button type="button" onClick={() => window.print()}>
          Imprimir ou salvar em PDF
        </Button>
        <Button type="button" variant="secondary" onClick={baixarExcel} disabled={visiveis.length === 0}>
          Baixar Excel
        </Button>
        <ControlesDoRecorte mes={escala.mes} recorte={recorte} filtros={filtros} dias={dias} pessoas={escala.pessoas} turnoDe={turnoDe} aoMudar={mudar} />
      </div>

      <table className="escala-impressao">
        {/* As larguras vêm daqui: com a grade fixa, a primeira linha (o cabeçalho que ocupa tudo) não as diz. */}
        <colgroup>
          <col className="escala-impressao-col-nome" />
          {colunas.map((d) => (
            <col key={d.dia} />
          ))}
        </colgroup>
        <thead>
          <tr>
            <th colSpan={largura} className="escala-impressao-cabeca">
              <span className="escala-impressao-titulo">{titulo}</span>
              <span>
                {user?.organization.name ? `${user.organization.name} · ` : ""}
                {onde}
              </span>
              <span>
                Padrão {escala.padrao.nome} · {descricaoDoPadrao(escala.padrao)}
              </span>
              <small className="escala-impressao-apoio">
                Publicada em {formatDay(escala.versao?.publicada_em ?? escala.publicada_em)}
                {escala.versao ? ` · versão ${escala.versao.numero}` : ""} · {AVISO_DE_APOIO}
              </small>
            </th>
          </tr>
          <tr>
            <th scope="col" className="escala-impressao-nome">
              Pessoa
            </th>
            {colunas.map((d) => (
              <th key={d.dia} scope="col" className={`${d.dia_da_semana === 0 ? "escala-domingo" : ""} ${d.feriado ? "escala-feriado" : ""}`}>
                <span>{Number(d.dia.slice(8))}</span>
                <span className="escala-inicial">{INICIAL_DO_DIA[d.dia_da_semana]}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {visiveis.length === 0 && (
            <tr>
              <td colSpan={largura}>Ninguém com esses filtros.</td>
            </tr>
          )}
          {grupos.map((g) => (
            <Fragment key={g.funcao ?? "—"}>
              {filtros.agrupar && (
                <tr>
                  <th scope="colgroup" colSpan={largura} className="escala-impressao-nome escala-impressao-grupo">
                    {g.funcao ?? "Sem função"}
                  </th>
                </tr>
              )}
              {g.pessoas.map((p) => {
                /* Na 5x2, o turno de cada pessoa fica ao lado do nome; o "*" é só o horário diferente dele. [5x2-2] */
                const turno = turnoDaPessoa(escala.padrao, p.id);
                return (
                  <tr key={p.id}>
                    <th scope="row" className="escala-impressao-nome">
                      {p.nome}
                      {turno && (
                        <span className="muted">
                          {" "}
                          · <MarcaDoTurno nome={turno.nome} cor={cores.get(turno.nome)} /> {turno.entrada}–{turno.saida}
                        </span>
                      )}
                    </th>
                    {colunas.map((d) => {
                      const daqui = d.de === "esta" ? escala : d.de === "vizinha" ? d.escala : null;
                      if (!daqui) return <td key={d.dia} className={d.dia_da_semana === 0 ? "escala-domingo" : ""} />;
                      const quem = daqui.pessoas.find((x) => x.id === p.id);
                      const fora = !quem || Boolean((quem.desligado_em && d.dia > quem.desligado_em) || (quem.sai_em && d.dia >= quem.sai_em));
                      const c = d.de === "esta" ? porChave.get(`${p.id}|${d.dia}`) : daqui.celulas.find((x) => x.pessoa === p.id && x.dia === d.dia);
                      /* Na semana e na quinzena, o horário e o almoço do dia, como foram publicados. [5x2-5C] */
                      const almoco = porDia && c && !fora ? almocoDoDia(c) : null;
                      return (
                        <td key={d.dia} className={`${d.dia_da_semana === 0 ? "escala-domingo" : ""} ${c && !fora ? `escala-${c.tipo}` : ""}`}>
                          {fora || !c ? "—" : siglaDoTipo(c.tipo)}
                          {!porDia && !fora && c && d.de === "esta" && horarioEspecial(c, escala.padrao) ? "*" : ""}
                          {porDia && c && !fora && trabalha(c.tipo) && c.inicio && c.fim && (
                            <small className="escala-impressao-horario">
                              {c.inicio}–{c.fim}
                            </small>
                          )}
                          {almoco && <small className="escala-impressao-horario escala-impressao-almoco">alm. {almoco}</small>}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </Fragment>
          ))}
        </tbody>
        {/*
          A legenda é a última linha da própria tabela: depois de uma tabela
          com cabeçalho repetido, o Chrome põe o que vem a seguir por cima da
          última linha, sem contar a altura do cabeçalho na última folha.
        */}
        <tbody>
          <tr>
            <td colSpan={largura} className="escala-impressao-notas">
              <p>
                {TIPOS.map((t) => `${t.sigla} = ${rotuloNaLegenda(t.id, true)}`).join(" · ")}
                {porDia ? " · alm. = almoço" : " · * horário especial"} · — fora da escala
              </p>
              {!porDia && especiais.length > 0 && <p>Horário especial: {especiais.join("; ")}.</p>}
              {turmas.length > 0 && (
                <div className="escala-impressao-almocos">
                  <p>
                    <strong>Almoço</strong>
                  </p>
                  <ul>
                    {turmas.map((t) => (
                      <li key={t.turma}>
                        <strong>{t.turma}:</strong> {t.pessoas.map((p) => (p.todos ? p.nome : `${p.nome} (${p.dias} ${p.dias === 1 ? "dia" : "dias"})`)).join(", ")}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {aviso && <p>{aviso}</p>}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
