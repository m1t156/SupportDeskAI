import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../apps/api/src/app.js';

describe('API health contract', () => {
  it('returns 200 on /api/v1/health/live with requestId envelope', async () => {
    const app = createApp({
      checkDb: async () => ({ postgres: true, pgvector: true }),
      checkRedis: async () => true,
    });

    const res = await request(app)
      .get('/api/v1/health/live')
      .set('X-Request-Id', 'test-req-0001');

    expect(res.status).toBe(200);
    expect(res.headers['x-request-id']).toBe('test-req-0001');
    expect(res.body.requestId).toBe('test-req-0001');
    expect(res.body.data.status).toBe('ok');
    expect(res.body.data.service).toBe('api');
  });

  it('returns 200 on /api/v1/health/ready when postgres, pgvector, and redis are ok', async () => {
    const app = createApp({
      checkDb: async () => ({ postgres: true, pgvector: true }),
      checkRedis: async () => true,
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

  it('returns 503 on /api/v1/health/ready without leaking connection strings', async () => {
    const app = createApp({
      checkDb: async () => {
        throw new Error('postgres://secret:password@host:5432/db');
      },
      checkRedis: async () => false,
    });

    const res = await request(app).get('/api/v1/health/ready');

    expect(res.status).toBe(503);
    expect(res.body.data.status).toBe('unavailable');
    expect(res.body.data.dependencies).toEqual({
      postgres: 'unavailable',
      pgvector: 'unavailable',
      redis: 'unavailable',
    });
    expect(JSON.stringify(res.body)).not.toContain('secret');
    expect(JSON.stringify(res.body)).not.toContain('postgres://');
  });

  it('returns 404 JSON error envelope for unknown routes', async () => {
    const app = createApp({
      checkDb: async () => ({ postgres: true, pgvector: true }),
      checkRedis: async () => true,
    });

    const res = await request(app).get('/api/v1/does-not-exist');

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(typeof res.body.requestId).toBe('string');
  });
});

