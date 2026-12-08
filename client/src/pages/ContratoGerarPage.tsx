import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  buscarPessoas,
  fetchModelo,
  fetchPrevia,
  gerarDocumento,
  type Destino,
  type Modelo,
  type PessoaDoContrato,
  type Previa,
} from "@/api/ferramenta-contrato";
import { fetchEstablishments, type Establishment } from "@/api/operation";
import { useAuth } from "@/auth/AuthContext";
import { RotuloDoCampo, useAjuda } from "@/components/Ajuda";
import { Button } from "@/components/Button";
import { DocumentoMarkdown } from "@/components/DocumentoMarkdown";
import { LoadingState } from "@/components/LoadingState";
import { PageHeader } from "@/components/PageHeader";
import { canalUrl } from "@/lib/canal";
import { AVISO_DE_APOIO } from "@/lib/escala";
import { trocarSalario } from "@/lib/markdown";
import "./contrato.css";

const CHAVE_DO_CANAL = "canal_de_denuncia";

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
  [CHAVE_DO_CANAL]: "Canal de denúncia",
};

const rotulo = (chave: string) => ROTULO_DA_FICHA[chave] ?? chave.replace(/_/g, " ");

/** "" = ainda não escolheu; null = empresa inteira; texto = id da filial. */
type Alvo = { tipo: "pessoa"; pessoa: PessoaDoContrato } | { tipo: "regimento"; filial: string | null };

const destinoDe = (alvo: Alvo): Destino => (alvo.tipo === "pessoa" ? { pessoa: alvo.pessoa.id } : { filial: alvo.filial });

/**
 * Gerar o documento. No contrato, de uma pessoa; no regimento, da empresa
 * inteira ou de uma filial. O fluxo segue o tipo do modelo, como o servidor.
 * O dado vazio da ficha preenchido aqui entra só no documento, sem voltar ao
 * cadastro. O salário não é pedido aqui. O canal de denúncia vem preenchido
 * com o endereço desta empresa neste portal, só para leitura. [F3] [A2] [B2] [R3] [R5] [N1]
 */
export function ContratoGerarPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const canal = user ? canalUrl(window.location.origin, user.organization.id) : "";
  const [modelo, setModelo] = useState<Modelo | null>(null);
  const [busca, setBusca] = useState("");
  const [pessoas, setPessoas] = useState<PessoaDoContrato[] | null>(null);
  const [filiais, setFiliais] = useState<Establishment[] | null>(null);
  const [alvo, setAlvo] = useState<Alvo | null>(null);
  const [campos, setCampos] = useState<Record<string, string>>({});
  const [previa, setPrevia] = useState<Previa | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const ajudaAlvo = useAjuda("contrato.alvo_regimento");
  const ajudaCanal = useAjuda("contrato.canal");

  const regimento = modelo?.tipo === "INTERNAL_RULES";

  useEffect(() => {
    fetchModelo(id)
      .then((r) => setModelo(r.modelo))
      .catch((e) => setErro(e instanceof Error ? e.message : "Falha ao carregar o modelo."));
  }, [id]);

  useEffect(() => {
    if (!regimento) return;
    fetchEstablishments()
      .then((r) => setFiliais(r.establishments.filter((e) => !e.archivedAt)))
      .catch(() => setFiliais([]));
  }, [regimento]);

  /** O que vai ao servidor: os campos preenchidos e, se o modelo usa o canal, o endereço deste portal. */
  function camposParaEnviar(valores: Record<string, string>) {
    const preenchidos = Object.fromEntries(Object.entries(valores).filter(([k, v]) => k !== CHAVE_DO_CANAL && v.trim()));
    return modelo?.variaveis.da_ficha.includes(CHAVE_DO_CANAL) ? { ...preenchidos, [CHAVE_DO_CANAL]: canal } : preenchidos;
  }

  async function verPrevia(a: Alvo, valores: Record<string, string>) {
    if (!modelo) return;
    setErro(null);
    try {
      setPrevia(await fetchPrevia(modelo.id, { versao: modelo.versao, campos: camposParaEnviar(valores), ...destinoDe(a) }));
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Falha na prévia.");
    }
  }

  async function procurar() {
    setErro(null);
    try {
      setPessoas((await buscarPessoas(busca)).pessoas);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Falha na busca.");
    }
  }

  async function escolher(a: Alvo) {
    setAlvo(a);
    setCampos({});
    setPrevia(null);
    await verPrevia(a, {});
  }

  async function gerar() {
    if (!modelo || !alvo) return;
    setErro(null);
    setEnviando(true);
    try {
      const r = await gerarDocumento({ modelo: modelo.id, versao: modelo.versao, campos: camposParaEnviar(campos), ...destinoDe(alvo) });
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

  const pedidosEditaveis = previa?.pedidos.filter((p) => p.chave !== CHAVE_DO_CANAL) ?? [];
  const livres = pedidosEditaveis.filter((p) => !p.da_ficha);
  const daFicha = pedidosEditaveis.filter((p) => p.da_ficha);
  const pedeCanal = previa?.pedidos.some((p) => p.chave === CHAVE_DO_CANAL) ?? false;
  const valorDe = (k: string) => (k === CHAVE_DO_CANAL ? canal : campos[k]);

  return (
    <div className="contrato-pagina">
      <PageHeader title={`Gerar: ${modelo.nome}`} description={`Versão ${modelo.versao}. O documento fica guardado como foi gerado.`} />
      <div className="form-actions">
        <Link to={`/contratos/modelos/${encodeURIComponent(modelo.id)}`}>← Modelo</Link>
      </div>
      <p className="contrato-aviso">{AVISO_DE_APOIO} Sai como rascunho, com marca d'água, até o modelo ser validado juridicamente.</p>

      {regimento ? (
        <section className="form-section">
          <h2>1. Para quem</h2>
          {!filiais && <LoadingState label="Carregando as filiais…" />}
          {filiais && (
            <label className="form-field">
              <RotuloDoCampo ajuda={ajudaAlvo}>Empresa inteira ou uma filial</RotuloDoCampo>
              <select
                {...ajudaAlvo.campo}
                value={alvo?.tipo === "regimento" ? (alvo.filial ?? "") : "-"}
                onChange={(e) => void escolher({ tipo: "regimento", filial: e.target.value === "" ? null : e.target.value })}
              >
                <option value="-" disabled>
                  Escolha…
                </option>
                <option value="">Empresa inteira</option>
                {filiais.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </section>
      ) : (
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
                  <button
                    type="button"
                    aria-pressed={alvo?.tipo === "pessoa" && alvo.pessoa.id === p.id}
                    onClick={() => void escolher({ tipo: "pessoa", pessoa: p })}
                  >
                    {p.nome}
                    <small>{[p.matricula && `matrícula ${p.matricula}`, p.cargo, p.filial].filter(Boolean).join(" · ")}</small>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {alvo && previa && (
        <section className="form-section">
          <h2>2. O que falta</h2>
          {pedidosEditaveis.length === 0 && !pedeCanal && <p>Nada: o cadastro tem tudo o que o modelo usa.</p>}
          {pedeCanal && (
            <label className="form-field">
              <RotuloDoCampo ajuda={ajudaCanal}>Canal de denúncia (endereço desta empresa)</RotuloDoCampo>
              <input {...ajudaCanal.campo} value={canal} readOnly />
            </label>
          )}
          {daFicha.length > 0 && (
            <>
              <p className="form-hint">Vazio no cadastro. O que você digitar entra só neste documento; o cadastro não muda.</p>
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
              <p className="form-hint">
                Campos do modelo.{!regimento && " Não digite o salário aqui: ele é informado só na impressão."}
              </p>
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
          {pedidosEditaveis.length > 0 && (
            <div className="form-actions">
              <Button type="button" variant="secondary" onClick={() => void verPrevia(alvo, campos)}>
                Atualizar a prévia
              </Button>
            </div>
          )}
        </section>
      )}

      {alvo && previa && (
        <section className="form-section">
          <h2>3. Prévia</h2>
          <div className="contrato-previa">
            <DocumentoMarkdown>{trocarSalario(previa.conteudo, "")}</DocumentoMarkdown>
          </div>
          {previa.faltando.length > 0 && <p className="form-hint">Falta preencher: {previa.faltando.map(rotulo).join(", ")}.</p>}
          <div className="form-actions">
            <Button type="button" disabled={enviando || previa.faltando.some((k) => !valorDe(k)?.trim())} onClick={() => void gerar()}>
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
