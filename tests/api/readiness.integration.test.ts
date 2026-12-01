import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { checkDatabaseReadiness, createPrismaClient } from '@supportdesk/db';
import { createApp } from '../../apps/api/src/app.js';

const databaseUrl =
  process.env.DATABASE_URL ??
  'postgresql://supportdesk:supportdesk@localhost:5432/supportdesk?schema=public';
const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';

const prisma = createPrismaClient(databaseUrl);
const redis = new Redis(redisUrl, {
  lazyConnect: true,
  maxRetriesPerRequest: 1,
  connectTimeout: 2000,
  commandTimeout: 2000,
});
redis.on('error', () => {
  // Handled by assertion
});

afterAll(async () => {
  await Promise.allSettled([prisma.$disconnect(), redis.quit()]);
});

describe('API readiness against real PostgreSQL (pgvector) and Redis', () => {
  it('connects to PostgreSQL, verifies vector extension, and pings Redis', async () => {
    const app = createApp({
      checkDb: () => checkDatabaseReadiness(prisma),
      checkRedis: async () => {
        if (redis.status === 'wait') {
          await redis.connect();
        }
        return (await redis.ping()) === 'PONG';
      },
    });

    const res = await request(app).get('/api/v1/health/ready');

    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('ok');
    expect(res.body.data.dependencies).toEqual({
      postgres: 'ok',
      pgvector: 'ok',
      redis: 'ok',
    });
  });
});

