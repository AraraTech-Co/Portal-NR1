import { Router, type RequestHandler } from "express";
import custo from "../../controller/FerramentaCustoController";
import rescisao from "../../controller/FerramentaRescisaoController";
import desligamento from "../../controller/FerramentaDesligamentoController";
import escala from "../../controller/FerramentaEscalaController";
import escala5x2 from "../../controller/FerramentaEscala5x2Controller";
import cobertura from "../../controller/FerramentaCoberturaController";
import contrato from "../../controller/FerramentaContratoController";
import trilha from "../../controller/FerramentaTrilhaController";
import { verifyModule } from "../../model/lib/Auth";
import { exigirNaEscala, type PoderNaEscala } from "../../helper/escala-papeis";

/**
 * Ferramentas de RH, vendidas à parte. Toda rota daqui usa verifyModule com
 * um módulo de plano — a guarda confere o papel E o contrato da empresa.
 * Nunca verify("rh")/verify("owner"): a guarda antiga não confere contrato.
 * O teste de inventário lê este router e falha com rota fora da regra. [F0] [F1A]
 */
const custoLer = verifyModule("ferramenta_custo", "read");
const custoGravar = verifyModule("ferramenta_custo", "write");
const deslLer = verifyModule("ferramenta_desligamento", "read");
const deslGravar = verifyModule("ferramenta_desligamento", "write");
/* Na escala, ler e gravar não bastam: cada rota diz o poder que pede, conferido depois do papel e do contrato. [5x2-4B] */
function naEscala(nivel: "read" | "write", poder: PoderNaEscala): RequestHandler {
  const modulo = verifyModule("ferramenta_escala", nivel);
  const guarda = exigirNaEscala(poder);
  return (req, res, next) => modulo(req, res, () => guarda(req, res, next));
}
const escPublicada = naEscala("read", "LER_PUBLICADA");
const escAcompanhar = naEscala("read", "ACOMPANHAR");
const escMontar = naEscala("write", "MONTAR");
const escAprovar = naEscala("write", "APROVAR");
const escRegras = naEscala("write", "REGRAS");
const ctrLer = verifyModule("ferramenta_contrato", "read");
const ctrGravar = verifyModule("ferramenta_contrato", "write");
const trlLer = verifyModule("ferramenta_trilha", "read");
const trlGravar = verifyModule("ferramenta_trilha", "write");

const router = Router();

router.get("/api/ferramentas/custo/tabelas", custoLer, (req, res) => custo.listar(req, res));
router.post("/api/ferramentas/custo/tabelas", custoGravar, (req, res) => custo.criar(req, res));
router.patch("/api/ferramentas/custo/tabelas/:id", custoGravar, (req, res) => custo.atualizar(req, res));
router.delete("/api/ferramentas/custo/tabelas/:id", custoGravar, (req, res) => custo.apagar(req, res));

/* Simulação de rescisão: no mesmo módulo da calculadora (spec, fase 1A). [F1A-2] */
router.get("/api/ferramentas/custo/regras-de-rescisao", custoLer, (req, res) => rescisao.listar(req, res));
router.post("/api/ferramentas/custo/regras-de-rescisao", custoGravar, (req, res) => rescisao.criar(req, res));
router.patch("/api/ferramentas/custo/regras-de-rescisao/:id", custoGravar, (req, res) => rescisao.atualizar(req, res));
router.delete("/api/ferramentas/custo/regras-de-rescisao/:id", custoGravar, (req, res) => rescisao.apagar(req, res));

/* Checklist de desligamento. "abertos" antes de ":id". [F1B] */
const D = "/api/ferramentas/desligamento";
router.get(`${D}/modelos`, deslLer, (req, res) => desligamento.listarModelos(req, res));
router.post(`${D}/modelos`, deslGravar, (req, res) => desligamento.criarModelo(req, res));
router.post(`${D}/modelos/inicial`, deslGravar, (req, res) => desligamento.criarModeloInicial(req, res));
router.patch(`${D}/modelos/:id`, deslGravar, (req, res) => desligamento.atualizarModelo(req, res));
router.delete(`${D}/modelos/:id`, deslGravar, (req, res) => desligamento.apagarModelo(req, res));
router.get(`${D}/checklists`, deslLer, (req, res) => desligamento.historico(req, res));
router.get(`${D}/checklists/abertos`, deslLer, (req, res) => desligamento.abertos(req, res));
router.post(`${D}/checklists`, deslGravar, (req, res) => desligamento.abrir(req, res));
router.get(`${D}/checklists/:id`, deslLer, (req, res) => desligamento.ver(req, res));
router.patch(`${D}/checklists/:id/itens/:itemId`, deslGravar, (req, res) => desligamento.marcarItem(req, res));
router.post(`${D}/checklists/:id/concluir`, deslGravar, (req, res) => desligamento.concluir(req, res));
router.post(`${D}/checklists/:id/cancelar`, deslGravar, (req, res) => desligamento.cancelar(req, res));

/* Gerador de escalas. "iniciais" antes de ":id". [F2] */
const E = "/api/ferramentas/escala";
router.get(`${E}/padroes`, escMontar, (req, res) => escala.listarPadroes(req, res));
router.post(`${E}/padroes`, escRegras, (req, res) => escala.criarPadrao(req, res));
router.post(`${E}/padroes/iniciais`, escRegras, (req, res) => escala.criarPadroesIniciais(req, res));
router.patch(`${E}/padroes/:id`, escRegras, (req, res) => escala.atualizarPadrao(req, res));
router.get(`${E}/regras`, escRegras, (req, res) => escala.lerRegras(req, res));
router.put(`${E}/regras`, escRegras, (req, res) => escala.gravarRegras(req, res));
router.get(`${E}/pessoas`, escMontar, (req, res) => escala.pessoas(req, res));
router.get(`${E}/acesso`, escPublicada, (req, res) => escala.acesso(req, res));
router.get(`${E}/escalas`, escPublicada, (req, res) => escala.listarEscalas(req, res));
/* O painel do RH, antes de ":id". [5x2-5A] */
router.get(`${E}/escalas/painel`, escAcompanhar, (req, res) => escala.painel(req, res));
router.post(`${E}/escalas`, escMontar, (req, res) => escala.criarEscala(req, res));
router.get(`${E}/escalas/:id`, escPublicada, (req, res) => escala.verEscala(req, res));
router.post(`${E}/escalas/:id/gerar-de-novo`, escMontar, (req, res) => escala.gerarDeNovo(req, res));
router.patch(`${E}/escalas/:id/celulas`, escMontar, (req, res) => escala.editarCelulas(req, res));
router.post(`${E}/escalas/:id/pessoas`, escMontar, (req, res) => escala.incluirPessoa(req, res));
router.delete(`${E}/escalas/:id/pessoas/:pessoa`, escMontar, (req, res) => escala.tirarPessoa(req, res));
/* "Sai a partir de": a pessoa deixa a escala num dia do mês, como na transferência entre lojas. */
router.put(`${E}/escalas/:id/pessoas/:pessoa/saida`, escMontar, (req, res) => escala.marcarSaida(req, res));
router.delete(`${E}/escalas/:id`, escMontar, (req, res) => escala.excluirEscala(req, res));
/* Enviar, aprovar, devolver, publicar, voltar para rascunho e duplicar. [F2-2] [5x2-4B] */
router.get(`${E}/escalas/:id/conferencia`, escMontar, (req, res) => escala.conferencia(req, res));
router.get(`${E}/escalas/:id/versoes`, escAcompanhar, (req, res) => escala.versoes(req, res));
router.get(`${E}/escalas/:id/versoes/:numero`, escAcompanhar, (req, res) => escala.verVersao(req, res));
router.post(`${E}/escalas/:id/enviar`, escMontar, (req, res) => escala.enviar(req, res));
router.post(`${E}/escalas/:id/retirar-envio`, escMontar, (req, res) => escala.retirarEnvio(req, res));
router.post(`${E}/escalas/:id/aprovar`, escAprovar, (req, res) => escala.aprovar(req, res));
router.post(`${E}/escalas/:id/devolver`, escAprovar, (req, res) => escala.devolver(req, res));
router.post(`${E}/escalas/:id/publicar`, escAprovar, (req, res) => escala.publicar(req, res));
router.post(`${E}/escalas/:id/rascunho`, escAprovar, (req, res) => escala.voltarParaRascunho(req, res));
router.post(`${E}/escalas/:id/duplicar`, escMontar, (req, res) => escala.duplicar(req, res));

/* Escala 5x2, cadastro: turnos da loja, folga por função, ficha e jornada. [5x2-1] */
router.get(`${E}/turnos`, escRegras, (req, res) => escala5x2.listarTurnos(req, res));
router.post(`${E}/turnos`, escRegras, (req, res) => escala5x2.criarTurno(req, res));
router.post(`${E}/turnos/referencia`, escRegras, (req, res) => escala5x2.criarTurnosDeReferencia(req, res));
router.patch(`${E}/turnos/:id`, escRegras, (req, res) => escala5x2.atualizarTurno(req, res));
router.get(`${E}/folgas`, escRegras, (req, res) => escala5x2.listarRegrasDeFolga(req, res));
router.put(`${E}/folgas/:funcao`, escRegras, (req, res) => escala5x2.gravarRegraDeFolga(req, res));
router.delete(`${E}/folgas/:funcao`, escRegras, (req, res) => escala5x2.removerRegraDeFolga(req, res));
router.get(`${E}/fichas`, escRegras, (req, res) => escala5x2.listarFichas(req, res));
router.put(`${E}/fichas/:pessoa`, escRegras, (req, res) => escala5x2.gravarFicha(req, res));
/* Importar a ficha por planilha: a prévia não grava; a gravação só preenche o vazio. [5x2-6] */
router.post(`${E}/fichas/importacao/previa`, escRegras, (req, res) => escala5x2.previaDaImportacao(req, res));
router.post(`${E}/fichas/importacao`, escRegras, (req, res) => escala5x2.importarFichas(req, res));
router.get(`${E}/jornada`, escRegras, (req, res) => escala5x2.lerJornada(req, res));
router.put(`${E}/jornada`, escRegras, (req, res) => escala5x2.gravarJornada(req, res));

/* Cobertura da loja: faixas, mínimos por função e a conta do mês. [5x2-3] */
router.get(`${E}/cobertura`, escRegras, (req, res) => cobertura.ler(req, res));
router.post(`${E}/cobertura/faixas`, escRegras, (req, res) => cobertura.criarFaixa(req, res));
router.patch(`${E}/cobertura/faixas/:id`, escRegras, (req, res) => cobertura.atualizarFaixa(req, res));
router.patch(`${E}/cobertura/minimos`, escRegras, (req, res) => cobertura.gravarMinimos(req, res));
router.get(`${E}/escalas/:id/cobertura`, escAcompanhar, (req, res) => cobertura.daEscala(req, res));

/* Contrato e regimento. "modelos-base" antes de ":id". [F3] */
const C = "/api/ferramentas/contrato";
router.get(`${C}/modelos-base`, ctrLer, (req, res) => contrato.listarModelosBase(req, res));
router.get(`${C}/modelos`, ctrLer, (req, res) => contrato.listarModelos(req, res));
router.post(`${C}/modelos`, ctrGravar, (req, res) => contrato.criarModelo(req, res));
router.get(`${C}/modelos/:id`, ctrLer, (req, res) => contrato.verModelo(req, res));
router.patch(`${C}/modelos/:id`, ctrGravar, (req, res) => contrato.atualizarModelo(req, res));
router.post(`${C}/modelos/:id/arquivar`, ctrGravar, (req, res) => contrato.arquivarModelo(req, res));
router.post(`${C}/modelos/:id/previa`, ctrGravar, (req, res) => contrato.previa(req, res));
router.get(`${C}/pessoas`, ctrLer, (req, res) => contrato.pessoas(req, res));
router.get(`${C}/documentos`, ctrLer, (req, res) => contrato.listarDocumentos(req, res));
router.post(`${C}/documentos`, ctrGravar, (req, res) => contrato.gerar(req, res));
router.get(`${C}/documentos/:id`, ctrLer, (req, res) => contrato.verDocumento(req, res));
router.post(`${C}/documentos/:id/ciencia`, ctrGravar, (req, res) => contrato.enviarParaCiencia(req, res));

/* Trilha de prevenção trabalhista: só os módulos aprovados. [F4-2] */
const T = "/api/ferramentas/trilha";
router.get(T, trlLer, (req, res) => trilha.listar(req, res));
router.post(`${T}/:chave/adicionar`, trlGravar, (req, res) => trilha.adicionar(req, res));

export default router;
