import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';

export * from '../generated/prisma/client.js';
export * from './auth-repository.js';
export * from './ticket-repository.js';
export * from './draft-repository.js';
export * from './knowledge-repository.js';

export function createPrismaClient(connectionString = process.env.DATABASE_URL): PrismaClient {
  if (!connectionString) {
    throw new Error('DATABASE_URL is required to initialize PrismaClient');
  }
  const adapter = new PrismaPg({ connectionString });
  return new PrismaClient({ adapter });
}

export async function checkDatabaseReadiness(
  prisma: PrismaClient,
): Promise<{ postgres: boolean; pgvector: boolean }> {
  try {
    await prisma.$queryRaw`SELECT 1`;
    const rows = await prisma.$queryRaw<Array<{ installed: boolean }>>`
      SELECT EXISTS(SELECT 1 FROM pg_extension WHERE extname = 'vector') AS installed
    `;
    const pgvector = Boolean(rows[0]?.installed);
    return { postgres: true, pgvector };
  } catch {
    return { postgres: false, pgvector: false };
  }
}
