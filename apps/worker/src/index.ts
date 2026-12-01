import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { Redis } from 'ioredis';
import { checkDatabaseReadiness, createPrismaClient } from '@supportdesk/db';

const rootEnv = path.resolve(process.cwd(), '../../.env');
dotenv.config({ path: fs.existsSync(rootEnv) ? rootEnv : undefined });

const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';
const prisma = createPrismaClient(
  process.env.DATABASE_URL ??
    'postgresql://supportdesk:supportdesk@localhost:5432/supportdesk?schema=public',
);

const redis = new Redis(redisUrl, {
  lazyConnect: true,
  maxRetriesPerRequest: 1,
  connectTimeout: 2000,
});

redis.on('error', () => {
  // Handled explicitly in readiness check
});

async function main() {
  const db = await checkDatabaseReadiness(prisma);
  let redisReady: boolean;
  try {
    await redis.connect();
    redisReady = (await redis.ping()) === 'PONG';
  } catch {
    redisReady = false;
  }

  console.log(
    JSON.stringify({
      event: 'worker.boot',
      mode: process.env.AI_PROVIDER_MODE ?? 'mock',
      dependencies: {
        postgres: db.postgres ? 'ok' : 'unavailable',
        pgvector: db.pgvector ? 'ok' : 'unavailable',
        redis: redisReady ? 'ok' : 'unavailable',
      },
    }),
  );

  if (process.argv.includes('--check-once')) {
    await Promise.allSettled([prisma.$disconnect(), redis.quit()]);
    process.exit(db.postgres && db.pgvector && redisReady ? 0 : 1);
  }
}

async function shutdown(signal: string) {
  console.log(JSON.stringify({ event: 'worker.stopping', signal }));
  await Promise.allSettled([prisma.$disconnect(), redis.quit()]);
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

void main();
