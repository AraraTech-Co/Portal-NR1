import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { adicionarModulo, fetchTrilha, type ModuloDaTrilha } from "@/api/ferramenta-trilha";
import { ApiError } from "@/api/client";
import { Button } from "@/components/Button";
import { Chip } from "@/components/Chip";
import { EmptyState } from "@/components/EmptyState";
import { LoadingState } from "@/components/LoadingState";
import { PageHeader } from "@/components/PageHeader";
import { AVISO_DE_APOIO } from "@/lib/escala";
import { formatDay } from "@/lib/labels";
import { useModuleAccess } from "@/lib/module-access";
import "@/components/data-table.css";
import "./contrato.css";

/** A cópia mais nova que a empresa já fez do módulo, se fez. */
function ultimaCopia(m: ModuloDaTrilha) {
  return m.adicionados.reduce<ModuloDaTrilha["adicionados"][number] | null>((maior, a) => (!maior || a.versao > maior.versao ? a : maior), null);
}

/**
 * Trilha de prevenção trabalhista (ferramentas de RH, fase 4): os módulos
 * aprovados pelo jurídico, que a empresa adiciona como curso da gestão. O
 * curso adicionado vive em Treinamentos; aqui só se adiciona e se aponta
 * para ele. Módulo em validação não aparece. [F4-2]
 */
export function TrilhaPage() {
  const { canWrite } = useModuleAccess("ferramenta_trilha");
  const [dados, setDados] = useState<{ modulos: ModuloDaTrilha[]; pendentes: number } | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  const carregar = useCallback(() => {
    fetchTrilha()
      .then((d) => {
        setDados(d);
        setErro(null);
      })
      .catch((e: unknown) => setErro(e instanceof Error ? e.message : "Não foi possível ler a trilha agora."));
  }, []);

  useEffect(carregar, [carregar]);

  async function adicionar(m: ModuloDaTrilha) {
    setEnviando(m.chave);
    setAviso(null);
    try {
      await adicionarModulo(m.chave);
      setAviso(`"${m.nome}" foi adicionado aos treinamentos da empresa.`);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) setAviso(`"${m.nome}" já estava nos treinamentos da empresa.`);
      else setAviso(e instanceof Error ? e.message : "Não foi possível adicionar o módulo.");
    } finally {
      setEnviando(null);
      carregar();
    }
  }

  return (
    <div className="contrato-pagina">
      <PageHeader
        title="Trilha de prevenção trabalhista"
        description="Cursos curtos para a gestão: jornada, horas extras, admissão, desligamento, documentos, assédio e NR-1."
      />
      <p className="contrato-aviso">
        {AVISO_DE_APOIO} Cada módulo é orientação geral; a convenção ou o acordo coletivo da categoria pode trazer regra diferente.
      </p>
      {aviso && (
        <p role="status" className="muted">
          {aviso}
        </p>
      )}
      {erro && <p role="alert">{erro}</p>}
      {!dados && !erro && <LoadingState />}
      {dados && dados.modulos.length === 0 && (
        <EmptyState
          title="Os módulos estão em validação jurídica"
          description={
            dados.pendentes > 0
              ? `${dados.pendentes} ${dados.pendentes === 1 ? "módulo aparece" : "módulos aparecem"} aqui quando o jurídico aprovar.`
              : "Nenhum módulo disponível ainda."
          }
        />
      )}
      {dados && dados.modulos.length > 0 && (
        <>
          <table className="data-table">
            <thead>
              <tr>
                <th>Módulo</th>
                <th>Duração</th>
                <th>Conteúdo</th>
                <th>Aprovado em</th>
                <th>Na empresa</th>
              </tr>
            </thead>
            <tbody>
              {dados.modulos.map((m) => {
                const copia = ultimaCopia(m);
                const desatualizada = copia !== null && copia.versao < m.versao;
                return (
                  <tr key={m.chave}>
                    <td>
                      {m.ordem}. {m.nome}
                    </td>
                    <td>{m.duracao_minutos} min</td>
                    <td>
                      {m.slides} slides, {m.questoes} questões
                    </td>
                    <td>{formatDay(m.aprovado_em)}</td>
                    <td>
                      <div className="form-actions">
                        {copia && (
                          <Link to={`/treinamentos/${copia.training_id}`}>
                            {copia.arquivado ? "Adicionado (arquivado)" : "Adicionado"}
                          </Link>
                        )}
                        {desatualizada && <Chip tone="warning">Versão {m.versao} disponível</Chip>}
                        {canWrite && (!copia || desatualizada) && (
                          <Button type="button" disabled={enviando !== null} onClick={() => adicionar(m)}>
                            {enviando === m.chave ? "Adicionando…" : desatualizada ? `Adicionar versão ${m.versao}` : "Adicionar à empresa"}
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {dados.pendentes > 0 && (
            <p className="muted">
              {dados.pendentes} {dados.pendentes === 1 ? "módulo ainda está" : "módulos ainda estão"} em validação jurídica.
            </p>
          )}
        </>
      )}
    </div>
  );
}
