/**
 * Imprime o hash do texto de um arquivo-base (módulo da trilha ou modelo de
 * contrato e regimento), para o PR que registra a aprovação do advogado
 * (`hash_do_texto` no cabeçalho). Usa a mesma função dos dois leitores: o
 * corpo depois de "\r\n" virar "\n" e do trim. [F4-2] [F3-4]
 *
 * Uso: npx tsx scripts/hash-da-trilha.ts server/config/trilha-base/m1-jornada.md
 *      npx tsx scripts/hash-da-trilha.ts server/config/modelos-de-documento/regimento-interno.md
 */
import fs from "node:fs";
import path from "node:path";
import { hashDoArquivo } from "../server/src/helper/trilha";

const arquivo = process.argv[2];
if (!arquivo) {
  console.error("Uso: npx tsx scripts/hash-da-trilha.ts <arquivo do módulo da trilha ou do modelo-base>");
  process.exit(2);
}
process.stdout.write(hashDoArquivo(fs.readFileSync(arquivo, "utf8"), path.basename(arquivo)) + "\n");
