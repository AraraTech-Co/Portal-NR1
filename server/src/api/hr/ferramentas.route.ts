import { Router } from "express";
import custo from "../../controller/FerramentaCustoController";
import rescisao from "../../controller/FerramentaRescisaoController";
import desligamento from "../../controller/FerramentaDesligamentoController";
import { verifyModule } from "../../model/lib/Auth";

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

export default router;
