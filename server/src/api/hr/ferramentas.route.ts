import { Router } from "express";
import custo from "../../controller/FerramentaCustoController";
import { verifyModule } from "../../model/lib/Auth";

/**
 * Ferramentas de RH, vendidas à parte. Toda rota daqui usa verifyModule com
 * um módulo de plano — a guarda confere o papel E o contrato da empresa.
 * Nunca verify("rh")/verify("owner"): a guarda antiga não confere contrato.
 * O teste de inventário lê este router e falha com rota fora da regra. [F0] [F1A]
 */
const custoLer = verifyModule("ferramenta_custo", "read");
const custoGravar = verifyModule("ferramenta_custo", "write");

const router = Router();

router.get("/api/ferramentas/custo/tabelas", custoLer, (req, res) => custo.listar(req, res));
router.post("/api/ferramentas/custo/tabelas", custoGravar, (req, res) => custo.criar(req, res));
router.patch("/api/ferramentas/custo/tabelas/:id", custoGravar, (req, res) => custo.atualizar(req, res));
router.delete("/api/ferramentas/custo/tabelas/:id", custoGravar, (req, res) => custo.apagar(req, res));

export default router;
