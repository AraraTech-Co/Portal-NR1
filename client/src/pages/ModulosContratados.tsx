import { useEffect, useState } from "react";
import { AjudaSolta } from "@/components/Ajuda";
import { definirModuloDePlano, fetchModulosDePlano, type ModuloDePlano } from "@/api/modulos-de-plano";

/** O nome de cada ferramenta de RH, vendida à parte. [F0] */
const NOME: Record<string, string> = {
  ferramenta_custo: "Calculadora de custo do funcionário",
  ferramenta_desligamento: "Checklist de desligamento",
  ferramenta_escala: "Gerador de escalas",
  ferramenta_contrato: "Contrato e regimento interno",
  ferramenta_trilha: "Trilha de prevenção trabalhista",
};

/**
 * Liga e desliga as ferramentas de RH contratadas pela empresa ativa. Só o
 * Master vê esta seção (o servidor também recusa os outros). [F0]
 */
export function ModulosContratados() {
  const [modulos, setModulos] = useState<ModuloDePlano[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [mudando, setMudando] = useState<string | null>(null);

  useEffect(() => {
    let cancelado = false;
    fetchModulosDePlano()
      .then((d) => {
        if (!cancelado) setModulos(d.modulos);
      })
      .catch((e) => {
        if (!cancelado) setErro(e instanceof Error ? e.message : "Falha ao carregar.");
      });
    return () => {
      cancelado = true;
    };
  }, []);

  async function alternar(m: ModuloDePlano) {
    setMudando(m.id);
    setErro(null);
    try {
      await definirModuloDePlano(m.id, !m.ligado);
      const d = await fetchModulosDePlano();
      setModulos(d.modulos);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Falha ao salvar.");
    } finally {
      setMudando(null);
    }
  }

  return (
    <section className="form-section">
      <h2 aria-label="Módulos contratados">
        Módulos contratados <AjudaSolta chave="modulo.contratado" rotulo="Módulos contratados" />
      </h2>
      <p className="muted">Ferramentas de RH vendidas à parte.</p>
      {erro && (
        <p className="form-error" role="alert">
          {erro}
        </p>
      )}
      {modulos && (
        <div className="data-table-wrap">
          <table className="data-table">
            <tbody>
              {modulos.map((m) => (
                <tr key={m.id}>
                  <th>{NOME[m.id] ?? m.id}</th>
                  <td>
                    <label className="form-field" style={{ flexDirection: "row", alignItems: "center", gap: "0.4rem" }}>
                      <input
                        type="checkbox"
                        checked={m.ligado}
                        disabled={mudando === m.id}
                        onChange={() => alternar(m)}
                        aria-label={`${NOME[m.id] ?? m.id}: ${m.ligado ? "ligado" : "desligado"}`}
                      />
                      <span>{m.ligado ? "Ligado" : "Desligado"}</span>
                    </label>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
