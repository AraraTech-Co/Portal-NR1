import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as { prisma: PrismaClient };

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    /*
      Fora do desenvolvimento, o Prisma não imprime o erro: a mensagem dele
      repete os argumentos da chamada, com os valores. O erro continua
      chegando a quem chamou, e a rota registra o resumo (`helper/falha.ts`).
    */
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["warn"],
  });

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}

export default prisma;
