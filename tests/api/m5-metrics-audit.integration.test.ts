import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MockAiProvider, MockEmbeddingProvider } from '@supportdesk/ai';
import { checkDatabaseReadiness, createPrismaClient } from '@supportdesk/db';
import { type Clock } from '@supportdesk/domain';
import { createApp } from '../../apps/api/src/app.js';
import { processGenerationRun } from '../../apps/worker/src/processors.js';
import { runSeed } from '../../prisma/seed.js';

const TEST_SEED_PASSWORD = 'demo-test-password-123';
const ALLOWED_ORIGIN = 'http://localhost:3000';
const databaseUrl =
  process.env.DATABASE_URL ??
  'postgresql://supportdesk:supportdesk@localhost:5432/supportdesk?schema=public';

const prisma = createPrismaClient(databaseUrl);

const fixedClock: Clock = {
  now: () => new Date('2026-12-02T04:00:00Z'),
};

let app: ReturnType<typeof createApp>;
let codeMap: Record<string, string> = {};

async function loginAs(email: string) {
  const agent = request.agent(app);
  const csrfRes = await agent.get('/api/v1/auth/csrf');
  const csrf = csrfRes.body.data.csrfToken as string;
  const loginRes = await agent
    .post('/api/v1/auth/login')
    .set('Origin', ALLOWED_ORIGIN)
    .set('X-CSRF-Token', csrf)
    .send({ email, password: TEST_SEED_PASSWORD });
  expect(loginRes.status).toBe(200);
  return {
    agent,
    csrfToken: loginRes.body.data.csrfToken as string,
  };
}

describe('M5 API Integration: AI Metrics RBAC, Mock/Live Separation & Unknown Cost (TC-057)', () => {
  beforeAll(() => {
    app = createApp({
      prisma,
      clock: fixedClock,
      authConfig: {
        sessionSecret: 'integration-test-session-secret-32chars',
        cookieSecure: false,
        idleTtlMs: 30 * 60 * 1000,
        absoluteTtlMs: 8 * 60 * 60 * 1000,
        allowedOrigins: [ALLOWED_ORIGIN],
      },
      checkDb: () => checkDatabaseReadiness(prisma),
      checkRedis: async () => true,
    });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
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
  });

  it('TC-057: enforces ADMIN RBAC (AGENT 403), excludes mock from live spend, preserves unknown cost, and filters by mode/model/date', async () => {
    const adminA = await loginAs('admin_a@supportdesk.invalid');
    const agentA = await loginAs('agent_a@supportdesk.invalid');
    const wsAId = codeMap['WS-A']!;
    const ticketId = codeMap['T-MISSING-48H']!;

    // AGENT gets 403 FORBIDDEN on /metrics/ai
    const forbiddenRes = await agentA.agent.get('/api/v1/metrics/ai');
    expect(forbiddenRes.status).toBe(403);
    expect(forbiddenRes.body.error.code).toBe('FORBIDDEN');

    // Claim ticket and run one real mock generation via worker
    await agentA.agent
      .post(`/api/v1/tickets/${ticketId}/claim`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('X-CSRF-Token', agentA.csrfToken)
      .send({ expectedVersion: 1 });

    const mockGenRes = await agentA.agent
      .post(`/api/v1/tickets/${ticketId}/generations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('X-CSRF-Token', agentA.csrfToken)
      .send({ expectedVersion: 2, language: 'vi' });
    expect(mockGenRes.status).toBe(202);

    const mockWorkerRes = await processGenerationRun({
      prisma,
      provider: new MockAiProvider({ behavior: 'happy' }),
      embeddingProvider: new MockEmbeddingProvider(),
      generationRunId: mockGenRes.body.data.id,
      clock: fixedClock,
    });
    expect(mockWorkerRes.status).toBe('SUCCEEDED');

    // Insert 2 live fixtures: one with known gpt-4.1-mini cost, one with unknown cost (null)
    const knownRun = await prisma.generationRun.create({
      data: {
        workspaceId: wsAId,
        ticketId,
        ticketVersion: 2,
        kbRevision: 1,
        orderVersion: 1,
        language: 'vi',
        status: 'SUCCEEDED',
        attempts: 1,
        configSnapshot: {
          mode: 'live',
          provider: 'openai',
          modelId: 'gpt-4.1-mini',
          promptVersion: 'v1.3.0',
        },
        createdAt: new Date('2026-12-02T02:00:00Z'),
      },
    });
    await prisma.usageLedger.create({
      data: {
        workspaceId: wsAId,
        runId: knownRun.id,
        attemptNo: 1,
        provider: 'openai',
        modelId: 'gpt-4.1-mini',
        promptTokens: 1000,
        completionTokens: 500,
        totalTokens: 1500,
        reservedTokens: 2500,
        isEstimated: false,
        isMock: false,
        latencyMs: 900,
        estimatedCostMicros: 1200,
        status: 'SETTLED',
        createdAt: new Date('2026-12-02T02:00:00Z'),
      },
    });

    const unknownRun = await prisma.generationRun.create({
      data: {
        workspaceId: wsAId,
        ticketId,
        ticketVersion: 2,
        kbRevision: 1,
        orderVersion: 1,
        language: 'vi',
        status: 'SUCCEEDED',
        attempts: 1,
        configSnapshot: {
          mode: 'live',
          provider: 'gemini',
          modelId: 'gemini-3.5-flash-lite',
          promptVersion: 'v1.3.0',
        },
        createdAt: new Date('2026-12-02T03:00:00Z'),
      },
    });
    await prisma.usageLedger.create({
      data: {
        workspaceId: wsAId,
        runId: unknownRun.id,
        attemptNo: 1,
        provider: 'gemini',
        modelId: 'gemini-3.5-flash-lite',
        promptTokens: 2000,
        completionTokens: 300,
        totalTokens: 2300,
        reservedTokens: 2500,
        isEstimated: false,
        isMock: false,
        latencyMs: 1400,
        estimatedCostMicros: null,
        status: 'SETTLED',
        createdAt: new Date('2026-12-02T03:00:00Z'),
      },
    });

    const allRes = await adminA.agent.get('/api/v1/metrics/ai');
    expect(allRes.status).toBe(200);
    expect(allRes.body.data.totals.totalRuns).toBe(3);
    expect(allRes.body.data.totals.mockAttempts).toBe(1);
    expect(allRes.body.data.totals.mockTokens).toBeGreaterThan(0);
    expect(allRes.body.data.totals.liveAttempts).toBe(2);
    expect(allRes.body.data.totals.liveTokens).toBe(3800);
    expect(allRes.body.data.totals.liveKnownCostMicros).toBe(1200);
    expect(allRes.body.data.totals.hasUnknownLiveCost).toBe(true);

    // Filter mode=mock -> zero live attempts or live cost
    const mockOnlyRes = await adminA.agent.get('/api/v1/metrics/ai?mode=mock');
    expect(mockOnlyRes.status).toBe(200);
    expect(mockOnlyRes.body.data.totals.totalRuns).toBe(1);
    expect(mockOnlyRes.body.data.totals.liveTokens).toBe(0);
    expect(mockOnlyRes.body.data.totals.liveKnownCostMicros).toBe(0);
    expect(mockOnlyRes.body.data.totals.hasUnknownLiveCost).toBe(false);

    // Filter mode=live + modelId=gemini-3.5-flash-lite -> unknown cost remains null/true
    const geminiOnly = await adminA.agent.get(
      '/api/v1/metrics/ai?mode=live&modelId=gemini-3.5-flash-lite',
    );
    expect(geminiOnly.status).toBe(200);
    expect(geminiOnly.body.data.totals.totalRuns).toBe(1);
    expect(geminiOnly.body.data.totals.liveKnownCostMicros).toBe(0);
    expect(geminiOnly.body.data.totals.hasUnknownLiveCost).toBe(true);
    expect(geminiOnly.body.data.recentRuns[0]?.estimatedCostMicros).toBeNull();

    // Filter date window excluding 02:00Z & 03:00Z -> returns only 04:00Z mock run
    const dateFiltered = await adminA.agent.get(
      '/api/v1/metrics/ai?from=2026-12-02T03:30:00Z&to=2026-12-02T05:00:00Z',
    );
    expect(dateFiltered.status).toBe(200);
    expect(dateFiltered.body.data.totals.totalRuns).toBe(1);
    expect(dateFiltered.body.data.totals.mockAttempts).toBe(1);

    // Invalid mode filter rejected cleanly
    const badFilter = await adminA.agent.get('/api/v1/metrics/ai?mode=bogus');
    expect(badFilter.status).toBe(422);
  });
});

