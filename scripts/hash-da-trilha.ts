/**
 * Imprime o hash do texto de um módulo da trilha-base, para o PR que registra
 * a aprovação do advogado (`hash_do_texto` no cabeçalho). Usa a mesma função
 * do leitor: o corpo depois de "\r\n" virar "\n" e do trim. [F4-2]
 *
 * Uso: npx tsx scripts/hash-da-trilha.ts server/config/trilha-base/m1-jornada.md
 */
import fs from "node:fs";
import path from "node:path";
import { hashDoArquivo } from "../server/src/helper/trilha";

const arquivo = process.argv[2];
if (!arquivo) {
  console.error("Uso: npx tsx scripts/hash-da-trilha.ts <arquivo do módulo>");
  process.exit(2);
}
process.stdout.write(hashDoArquivo(fs.readFileSync(arquivo, "utf8"), path.basename(arquivo)) + "\n");
