import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import {
  LocalPrivateStorage,
  createDraftProviderFromEnv,
  createEmbeddingProviderFromEnv,
} from '@supportdesk/ai';
import { checkDatabaseReadiness, createPrismaClient } from '@supportdesk/db';
import { systemClock } from '@supportdesk/domain';
import {
  GENERATION_QUEUE_NAME,
  INGESTION_QUEUE_NAME,
  processGenerationRun,
  processIngestionRun,
} from './processors.js';

const rootEnv = path.resolve(process.cwd(), '../../.env');
dotenv.config({ path: fs.existsSync(rootEnv) ? rootEnv : undefined });

const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';
const prisma = createPrismaClient(
  process.env.DATABASE_URL ??
    'postgresql://supportdesk:supportdesk@localhost:5432/supportdesk?schema=public',
);

const redis = new Redis(redisUrl, {
  lazyConnect: true,
  maxRetriesPerRequest: null,
  connectTimeout: 2000,
});

redis.on('error', () => {
  // Handled explicitly
});

let ingestionWorker: Worker | null = null;
let generationWorker: Worker | null = null;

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

  const storage = new LocalPrivateStorage();
  const provider = createDraftProviderFromEnv();
  const embeddingProvider = createEmbeddingProviderFromEnv();

  ingestionWorker = new Worker(
    INGESTION_QUEUE_NAME,
    async (job) => {
      const data = job.data as { ingestionRunId: string };
      await processIngestionRun({
        prisma,
        storage,
        ingestionRunId: data.ingestionRunId,
        clock: systemClock,
        embeddingProvider,
      });
    },
    { connection: redis },
  );

  generationWorker = new Worker(
    GENERATION_QUEUE_NAME,
    async (job) => {
      const data = job.data as { generationRunId: string };
      await processGenerationRun({
        prisma,
        provider,
        embeddingProvider,
        generationRunId: data.generationRunId,
        clock: systemClock,
      });
    },
    { connection: redis },
  );

  ingestionWorker.on('failed', (job, err) => {
    console.error(
      JSON.stringify({
        event: 'worker.ingestion.error',
        jobId: job?.id ?? null,
        message: err.message,
      }),
    );
  });

  generationWorker.on('failed', (job, err) => {
    console.error(
      JSON.stringify({
        event: 'worker.generation.error',
        jobId: job?.id ?? null,
        message: err.message,
      }),
    );
  });

  console.log(JSON.stringify({ event: 'worker.listening', queues: [INGESTION_QUEUE_NAME, GENERATION_QUEUE_NAME] }));
}

async function shutdown(signal: string) {
  console.log(JSON.stringify({ event: 'worker.stopping', signal }));
  await Promise.allSettled([
    ingestionWorker?.close(),
    generationWorker?.close(),
    prisma.$disconnect(),
    redis.quit(),
  ]);
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

void main();
