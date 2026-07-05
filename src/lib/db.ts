import { PrismaClient } from '@prisma/client';

let prismaClient: PrismaClient | null = null;

export function getDatabase(): PrismaClient {
  prismaClient ??= new PrismaClient();

  return prismaClient;
}
