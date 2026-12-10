import { Router } from "express";
import copia from "../../controller/EstablishmentCopyController";
import { moduleWrite } from "./middleware";

/**
 * Cópia entre filiais. A guarda da rota é a escrita na Operação; a regra de
 * quem copia (Master, SST, RH e Gerente geral; não o Dono) está no
 * controlador. A cópia leva também perigos, riscos, medidas e avaliações:
 * RH e Gerente geral copiam o inventário da outra filial mesmo só lendo o
 * Inventário (decisão do Leonardo, 10/12/2026), e a avaliação copiada chega
 * "em revisão", validada por quem não copiou. [C3-8]
 */
const write = moduleWrite("operacao");

const router = Router();

router.post("/api/establishments/:id/copia/previa", write, (req, res) => copia.preview(req, res));
router.post("/api/establishments/:id/copia", write, (req, res) => copia.copy(req, res));

export default router;
