import { Router } from "express";
import modulos from "../../controller/ModulosDePlanoController";
import { verify } from "../../model/lib/Auth";

/** Módulos contratados pela empresa (ferramentas de RH): só o Master. [F0] */
const router = Router();
const logado = verify("user");

router.get("/api/modulos-de-plano", logado, (req, res) => modulos.listar(req, res));
router.put("/api/modulos-de-plano/:moduleId", logado, (req, res) => modulos.definir(req, res));

export default router;
