import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { Redis } from 'ioredis';
import { LocalPrivateStorage } from '@supportdesk/ai';
import { checkDatabaseReadiness, createPrismaClient } from '@supportdesk/db';
import { createApp } from './app.js';
import { OutboxDispatcher } from './outbox-dispatcher.js';

const rootEnv = path.resolve(process.cwd(), '../../.env');
dotenv.config({ path: fs.existsSync(rootEnv) ? rootEnv : undefined });

const port = Number(process.env.API_PORT ?? 4000);
const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';
const prisma = createPrismaClient(
  process.env.DATABASE_URL ??
    'postgresql://supportdesk:supportdesk@localhost:5432/supportdesk?schema=public',
);

const redis = new Redis(redisUrl, {
  lazyConnect: true,
  maxRetriesPerRequest: 1,
  connectTimeout: 2000,
  commandTimeout: 2000,
});

redis.on('error', () => {
  // Handled per readiness check; avoid unhandled error event crash
});

const outboxRedis = new Redis(redisUrl, {
  maxRetriesPerRequest: null,
  connectTimeout: 2000,
});
outboxRedis.on('error', () => {
  // Outbox stays pending in PostgreSQL while Redis is unavailable
});

const outboxDispatcher = new OutboxDispatcher(prisma, outboxRedis);
outboxDispatcher.startPolling(2000);

const storage = new LocalPrivateStorage();

const app = createApp({
  prisma,
  storage,
  onOutboxCreated: () => {
    void outboxDispatcher.flushOnce().catch(() => {});
  },
  checkDb: () => checkDatabaseReadiness(prisma),
  checkRedis: async () => {
    try {
      if (redis.status === 'wait') {
        await redis.connect();
      }
      const pong = await redis.ping();
      return pong === 'PONG';
    } catch {
      return false;
    }
  },
});

const server = app.listen(port, () => {
  console.log(JSON.stringify({ event: 'api.started', port }));
});

async function shutdown(signal: string) {
  console.log(JSON.stringify({ event: 'api.stopping', signal }));
  server.close(async () => {
    await Promise.allSettled([
      outboxDispatcher.close(),
      outboxRedis.quit(),
      prisma.$disconnect(),
      redis.quit(),
    ]);
    process.exit(0);
  });
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
