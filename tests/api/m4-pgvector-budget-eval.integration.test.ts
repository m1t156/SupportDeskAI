import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  LocalPrivateStorage,
  MockAiProvider,
  MockEmbeddingProvider,
} from '@supportdesk/ai';
import {
  KnowledgeRepository,
  checkDatabaseReadiness,
  createPrismaClient,
} from '@supportdesk/db';
import { type Clock } from '@supportdesk/domain';
import { createApp } from '../../apps/api/src/app.js';
import {
  InMemoryGenerationRateLimiter,
  InMemoryLoginRateLimiter,
} from '../../apps/api/src/rate-limit.js';
import {
  processGenerationRun,
  processIngestionRun,
} from '../../apps/worker/src/processors.js';
import { runEvaluationSuite } from '../../evals/run-eval.js';
import { runSeed } from '../../prisma/seed.js';

const TEST_SEED_PASSWORD = 'demo-test-password-123';
const ALLOWED_ORIGIN = 'http://localhost:3000';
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
redis.on('error', () => {});

class FixedClock implements Clock {
  constructor(private current: Date) {}
  now(): Date {
    return new Date(this.current.getTime());
  }
  set(date: Date): void {
    this.current = new Date(date.getTime());
  }
}

const clock = new FixedClock(new Date('2026-12-01T03:00:00Z'));
const loginLimiter = new InMemoryLoginRateLimiter(
  { maxFailures: 5, windowMs: 15 * 60 * 1000 },
  clock,
);
const generationLimiter = new InMemoryGenerationRateLimiter(
  { maxPerUserPerMin: 5, maxPerWorkspacePerMin: 20 },
  clock,
);

let tempStorageDir = '';
let storage: LocalPrivateStorage;
let app: ReturnType<typeof createApp>;
let codeMap: Record<string, string> = {};

async function loginAs(email: string) {
  const agent = request.agent(app);
  const csrfRes = await agent.get('/api/v1/auth/csrf');
  const preCsrf = csrfRes.body.data.csrfToken as string;
  const loginRes = await agent
    .post('/api/v1/auth/login')
    .set('Origin', ALLOWED_ORIGIN)
    .set('X-CSRF-Token', preCsrf)
    .send({ email, password: TEST_SEED_PASSWORD });
  expect(loginRes.status).toBe(200);
  return {
    agent,
    csrfToken: loginRes.body.data.csrfToken as string,
  };
}

describe('M4 pgvector Retrieval, Atomic Daily Budget, Rate Limit & Dev Eval Suite', () => {
  beforeAll(async () => {
    tempStorageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'supportdesk-m4-int-'));
    storage = new LocalPrivateStorage(tempStorageDir);
    app = createApp({
      prisma,
      clock,
      rateLimiter: loginLimiter,
      generationLimiter,
      storage,
      authConfig: {
        sessionSecret: 'integration-test-session-secret-32chars',
        cookieSecure: false,
        idleTtlMs: 30 * 60 * 1000,
        absoluteTtlMs: 8 * 60 * 60 * 1000,
        allowedOrigins: [ALLOWED_ORIGIN],
      },
      checkDb: () => checkDatabaseReadiness(prisma),
      checkRedis: async () => {
        if (redis.status === 'wait') await redis.connect();
        return (await redis.ping()) === 'PONG';
      },
    });
  });

  afterAll(async () => {
    await prisma.$disconnect();
    await redis.quit().catch(() => {});
    if (tempStorageDir) {
      await fs.rm(tempStorageDir, { recursive: true, force: true });
    }
  });

  beforeEach(async () => {
    clock.set(new Date('2026-12-01T03:00:00Z'));
    loginLimiter.resetAll();
    generationLimiter.resetAll();
    codeMap = await runSeed({
      reset: true,
      env: {
        ...process.env,
        NODE_ENV: 'test',
        APP_ENV: 'test',
        DATABASE_URL: databaseUrl,
        DEMO_SEED_PASSWORD: TEST_SEED_PASSWORD,
      },
    });
    if (tempStorageDir) {
      await fs.rm(tempStorageDir, { recursive: true, force: true });
      await fs.mkdir(tempStorageDir, { recursive: true });
    }
  });

  it('stores 1536-d vectors in pgvector and enforces workspace, active version, and embedding model filters', async () => {
    const adminA = await loginAs('admin_a@supportdesk.invalid');
    const policyBytes = await fs.readFile(
      path.resolve(process.cwd(), 'supportdesk-ai-plan/fixtures/POLICY_DEMO_v1.md'),
    );

    const up = await adminA.agent
      .post('/api/v1/documents')
      .set('Origin', ALLOWED_ORIGIN)
      .set('X-CSRF-Token', adminA.csrfToken)
      .field('title', 'Policy Demo v1')
      .attach('file', policyBytes, { filename: 'POLICY_DEMO_v1.md', contentType: 'text/markdown' });
    expect(up.status).toBe(202);
    const { documentId, versionId, ingestionRunId } = up.body.data as {
      documentId: string;
      versionId: string;
      ingestionRunId: string;
    };

    const embedder = new MockEmbeddingProvider();
    const ing = await processIngestionRun({
      prisma,
      storage,
      ingestionRunId,
      clock,
      embeddingProvider: embedder,
    });
    expect(ing.status).toBe('SUCCEEDED');

    const storedVersion = await prisma.documentVersion.findUniqueOrThrow({ where: { id: versionId } });
    expect(storedVersion.embeddingModelId).toBe('mock-embed-v1');
    expect(storedVersion.embeddingDimension).toBe(1536);

    const repo = new KnowledgeRepository(prisma);
    const qVec = (await embedder.embedTexts(['Tôi muốn đổi ý vì chưa mở hàng trong 7 ngày']))
      .vectors[0]!;

    // Unpublished READY version must NOT be returned by pgvector search
    expect(
      await repo.retrieveActiveChunksVector(codeMap['WS-A']!, qVec, 'mock-embed-v1', 1536, 5),
    ).toHaveLength(0);

    // Publish -> WS-A retrieves relevant chunks, WS-B & mismatched model return 0
    await adminA.agent
      .post(`/api/v1/documents/${documentId}/publish`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('X-CSRF-Token', adminA.csrfToken)
      .send({ versionId, expectedKbRevision: 1 });

    const hitsA = await repo.retrieveActiveChunksVector(
      codeMap['WS-A']!,
      qVec,
      'mock-embed-v1',
      1536,
      5,
    );
    expect(hitsA.length).toBeGreaterThanOrEqual(1);
    expect(hitsA.some((h) => (h.section ?? '').includes('P04'))).toBe(true);

    expect(
      await repo.retrieveActiveChunksVector(codeMap['WS-B']!, qVec, 'mock-embed-v1', 1536, 5),
    ).toHaveLength(0);
    expect(
      await repo.retrieveActiveChunksVector(codeMap['WS-A']!, qVec, 'different-embed-model', 1536, 5),
    ).toHaveLength(0);
  });

  it('enforces atomic daily token budget (concurrent race), excludes mock spend from live budget, and enforces 5/min user rate limit', async () => {
    const agentA = await loginAs('agent_a@supportdesk.invalid');
    const wsAId = codeMap['WS-A']!;
    const ticketId = codeMap['T-MISSING-48H']!;

    await agentA.agent
      .post(`/api/v1/tickets/${ticketId}/claim`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('X-CSRF-Token', agentA.csrfToken)
      .send({ expectedVersion: 1 });

    // Set tight daily budget = 3000 tokens
    await prisma.workspace.update({
      where: { id: wsAId },
      data: { dailyTokenBudget: 3000 },
    });

    // Mock generation counts as mockTokensToday and NEVER consumes live dailyTokenBudget
    const mockGen = await agentA.agent
      .post(`/api/v1/tickets/${ticketId}/generations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('X-CSRF-Token', agentA.csrfToken)
      .send({ expectedVersion: 2, language: 'vi' });
    expect(mockGen.status).toBe(202);
    await processGenerationRun({
      prisma,
      provider: new MockAiProvider({ behavior: 'happy' }),
      generationRunId: mockGen.body.data.id,
      clock,
    });

    const usageResBeforeLive = await agentA.agent.get('/api/v1/usage/summary');
    expect(usageResBeforeLive.status).toBe(200);
    expect(usageResBeforeLive.body.data.remainingLiveTokensToday).toBe(3000);
    expect(usageResBeforeLive.body.data.mockTokensToday).toBeGreaterThan(0);

    // Concurrent live budget race: two 2000-token reservations against 3000 budget -> [allowed, blocked]
    const repo = new KnowledgeRepository(prisma);
    const runRowA = await prisma.generationRun.create({
      data: {
        workspaceId: wsAId,
        ticketId,
        ticketVersion: 2,
        kbRevision: 1,
        orderVersion: 1,
        language: 'vi',
        status: 'QUEUED',
        configSnapshot: { mode: 'live' },
      },
    });
    const runRowB = await prisma.generationRun.create({
      data: {
        workspaceId: wsAId,
        ticketId,
        ticketVersion: 2,
        kbRevision: 1,
        orderVersion: 1,
        language: 'vi',
        status: 'QUEUED',
        configSnapshot: { mode: 'live' },
      },
    });

    const [resA, resB] = await Promise.all([
      repo.reserveGenerationAttemptBudget({
        workspaceId: wsAId,
        runId: runRowA.id,
        attemptNo: 1,
        provider: 'openai',
        modelId: 'gpt-4.1-mini',
        reservedTokens: 2000,
        isMock: false,
        enforceBudget: true,
        now: clock.now(),
      }),
      repo.reserveGenerationAttemptBudget({
        workspaceId: wsAId,
        runId: runRowB.id,
        attemptNo: 1,
        provider: 'openai',
        modelId: 'gpt-4.1-mini',
        reservedTokens: 2000,
        isMock: false,
        enforceBudget: true,
        now: clock.now(),
      }),
    ]);
    expect([resA.allowed, resB.allowed].sort()).toEqual([false, true]);

    // Attempting worker execution with enforceBudget=true & remaining 1000 < reserve 1500 fails with BUDGET_EXCEEDED without calling provider
    let providerInvoked = false;
    const fakeLiveProvider = {
      mode: 'live' as const,
      providerName: 'openai',
      modelId: 'gpt-4.1-mini',
      generateDraft: async () => {
        providerInvoked = true;
        throw new Error('Should not be called when budget exceeded');
      },
    };
    const blockedWorker = await processGenerationRun({
      prisma,
      provider: fakeLiveProvider,
      generationRunId: runRowB.id,
      clock,
      enforceBudget: true,
      reserveTokens: 1500,
    });
    expect(blockedWorker.status).toBe('FAILED');
    expect(blockedWorker.errorCode).toBe('BUDGET_EXCEEDED');
    expect(providerInvoked).toBe(false);

    // Rate limit 5/min/user (1 already used in this test above -> 4 more succeed, 6th returns 429)
    for (let i = 0; i < 4; i += 1) {
      const okGen = await agentA.agent
        .post(`/api/v1/tickets/${ticketId}/generations`)
        .set('Origin', ALLOWED_ORIGIN)
        .set('X-CSRF-Token', agentA.csrfToken)
        .send({ expectedVersion: 2, language: 'vi' });
      expect(okGen.status).toBe(202);
    }
    const sixthGen = await agentA.agent
      .post(`/api/v1/tickets/${ticketId}/generations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('X-CSRF-Token', agentA.csrfToken)
      .send({ expectedVersion: 2, language: 'vi' });
    expect(sixthGen.status).toBe(429);
    expect(sixthGen.body.error.code).toBe('RATE_LIMITED');
  });

  it('runs dev split evaluation comparing keyword vs pgvector retrieval, verifies auth contracts, and blocks holdout/live without explicit flags', async () => {
    await expect(
      runEvaluationSuite({ split: 'holdout', confirmFreeze: false, databaseUrl }),
    ).rejects.toThrow(/freeze/i);

    const report = await runEvaluationSuite({
      split: 'dev',
      databaseUrl,
    });

    expect(report.split).toBe('dev');
    expect(report.embeddingDimension).toBe(1536);
    expect(report.contractSuite.authContractCases).toHaveLength(2);
    expect(report.contractSuite.authContractCases.every((c) => c.passed && !c.providerCalled)).toBe(true);
    expect(report.contractSuite.generationPromptContractPassed).toBe(
      report.contractSuite.generationPromptContractTotal,
    );
    expect(report.devRetrievalComparison.answerableWithExpectedSourcesCount).toBe(31);
    expect(report.liveGenerationStatus.status).toBe('BLOCKED');
  });
});

