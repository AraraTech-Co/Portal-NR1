import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { buscarPessoas, fetchModelo, fetchPrevia, gerarDocumento, type Modelo, type PessoaDoContrato, type Previa } from "@/api/ferramenta-contrato";
import { Button } from "@/components/Button";
import { DocumentoMarkdown } from "@/components/DocumentoMarkdown";
import { LoadingState } from "@/components/LoadingState";
import { PageHeader } from "@/components/PageHeader";
import { AVISO_DE_APOIO } from "@/lib/escala";
import { trocarSalario } from "@/lib/markdown";
import "./contrato.css";

const ROTULO_DA_FICHA: Record<string, string> = {
  nome: "Nome",
  cpf: "CPF",
  matricula: "Matrícula",
  cargo: "Cargo",
  admissao: "Data de admissão",
  nascimento: "Data de nascimento",
  unidade: "Unidade",
  endereco_unidade: "Endereço da unidade",
  empregador: "Empregador",
  cnpj: "CNPJ",
  rg: "RG",
  ctps: "CTPS",
  pis: "PIS",
  endereco: "Endereço",
};

const rotulo = (chave: string) => ROTULO_DA_FICHA[chave] ?? chave.replace(/_/g, " ");

/**
 * Gerar o documento de uma pessoa: escolher, preencher o que falta, ver a
 * prévia e gerar. O dado vazio da ficha preenchido aqui entra só no
 * documento, sem voltar ao cadastro. O salário não é pedido aqui. [F3] [A2] [B2]
 */
export function ContratoGerarPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const [modelo, setModelo] = useState<Modelo | null>(null);
  const [busca, setBusca] = useState("");
  const [pessoas, setPessoas] = useState<PessoaDoContrato[] | null>(null);
  const [pessoa, setPessoa] = useState<PessoaDoContrato | null>(null);
  const [campos, setCampos] = useState<Record<string, string>>({});
  const [previa, setPrevia] = useState<Previa | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    fetchModelo(id)
      .then((r) => setModelo(r.modelo))
      .catch((e) => setErro(e instanceof Error ? e.message : "Falha ao carregar o modelo."));
  }, [id]);

  async function procurar() {
    setErro(null);
    try {
      setPessoas((await buscarPessoas(busca)).pessoas);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Falha na busca.");
    }
  }

  async function verPrevia(p: PessoaDoContrato, valores: Record<string, string>) {
    if (!modelo) return;
    setErro(null);
    try {
      const preenchidos = Object.fromEntries(Object.entries(valores).filter(([, v]) => v.trim()));
      setPrevia(await fetchPrevia(modelo.id, { versao: modelo.versao, pessoa: p.id, campos: preenchidos }));
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Falha na prévia.");
    }
  }

  async function escolher(p: PessoaDoContrato) {
    setPessoa(p);
    setCampos({});
    setPrevia(null);
    await verPrevia(p, {});
  }

  async function gerar() {
    if (!modelo || !pessoa) return;
    setErro(null);
    setEnviando(true);
    try {
      const preenchidos = Object.fromEntries(Object.entries(campos).filter(([, v]) => v.trim()));
      const r = await gerarDocumento({ modelo: modelo.id, versao: modelo.versao, pessoa: pessoa.id, campos: preenchidos });
      navigate(`/contratos/documentos/${encodeURIComponent(r.documento.id)}/imprimir`);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Falha ao gerar.");
      setEnviando(false);
    }
  }

  if (!modelo) {
    return erro ? (
      <p className="form-error" role="alert">
        {erro}
      </p>
    ) : (
      <LoadingState label="Carregando o modelo…" />
    );
  }

  const livres = previa?.pedidos.filter((p) => !p.da_ficha) ?? [];
  const daFicha = previa?.pedidos.filter((p) => p.da_ficha) ?? [];

  return (
    <div className="contrato-pagina">
      <PageHeader title={`Gerar: ${modelo.nome}`} description={`Versão ${modelo.versao}. O documento fica guardado como foi gerado.`} />
      <div className="form-actions">
        <Link to={`/contratos/modelos/${encodeURIComponent(modelo.id)}`}>← Modelo</Link>
      </div>
      <p className="contrato-aviso">{AVISO_DE_APOIO} Sai como rascunho, com marca d'água, até o modelo ser validado juridicamente.</p>

      <section className="form-section">
        <h2>1. Pessoa</h2>
        <form
          className="form-actions"
          onSubmit={(e) => {
            e.preventDefault();
            void procurar();
          }}
        >
          <label className="form-field">
            Nome ou matrícula
            <input value={busca} onChange={(e) => setBusca(e.target.value)} />
          </label>
          <Button type="submit" variant="secondary" disabled={busca.trim().length < 2}>
            Procurar
          </Button>
        </form>
        {pessoas && pessoas.length === 0 && <p>Ninguém encontrado. Terceirizados e pessoas desligadas não aparecem.</p>}
        {pessoas && pessoas.length > 0 && (
          <ul className="contrato-pessoas">
            {pessoas.map((p) => (
              <li key={p.id}>
                <button type="button" aria-pressed={pessoa?.id === p.id} onClick={() => void escolher(p)}>
                  {p.nome}
                  <small>{[p.matricula && `matrícula ${p.matricula}`, p.cargo, p.filial].filter(Boolean).join(" · ")}</small>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {pessoa && previa && (
        <section className="form-section">
          <h2>2. O que falta</h2>
          {previa.pedidos.length === 0 && <p>Nada: a ficha tem tudo o que o modelo usa.</p>}
          {daFicha.length > 0 && (
            <>
              <p className="form-hint">Vazio na ficha. O que você digitar entra só neste documento; o cadastro não muda.</p>
              <div className="contrato-campos">
                {daFicha.map((p) => (
                  <label key={p.chave} className="form-field">
                    {rotulo(p.chave)}
                    <input value={campos[p.chave] ?? ""} maxLength={500} onChange={(e) => setCampos({ ...campos, [p.chave]: e.target.value })} />
                  </label>
                ))}
              </div>
            </>
          )}
          {livres.length > 0 && (
            <>
              <p className="form-hint">Campos do modelo. Não digite o salário aqui: ele é informado só na impressão.</p>
              <div className="contrato-campos">
                {livres.map((p) => (
                  <label key={p.chave} className="form-field">
                    {rotulo(p.chave)}
                    <input value={campos[p.chave] ?? ""} maxLength={500} onChange={(e) => setCampos({ ...campos, [p.chave]: e.target.value })} />
                  </label>
                ))}
              </div>
            </>
          )}
          {previa.pedidos.length > 0 && (
            <div className="form-actions">
              <Button type="button" variant="secondary" onClick={() => void verPrevia(pessoa, campos)}>
                Atualizar a prévia
              </Button>
            </div>
          )}
        </section>
      )}

      {pessoa && previa && (
        <section className="form-section">
          <h2>3. Prévia</h2>
          <div className="contrato-previa">
            <DocumentoMarkdown>{trocarSalario(previa.conteudo, "")}</DocumentoMarkdown>
          </div>
          {previa.faltando.length > 0 && <p className="form-hint">Falta preencher: {previa.faltando.map(rotulo).join(", ")}.</p>}
          <div className="form-actions">
            <Button type="button" disabled={enviando || previa.faltando.some((k) => !campos[k]?.trim())} onClick={() => void gerar()}>
              Gerar documento
            </Button>
          </div>
        </section>
      )}

      {erro && (
        <p className="form-error" role="alert">
          {erro}
        </p>
      )}
    </div>
  );
}
