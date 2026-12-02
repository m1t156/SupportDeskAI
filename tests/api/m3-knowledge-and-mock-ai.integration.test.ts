import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  LocalPrivateStorage,
  MockAiProvider,
  type DraftGenerationRequest,
} from '@supportdesk/ai';
import {
  KnowledgeRepository,
  checkDatabaseReadiness,
  createPrismaClient,
} from '@supportdesk/db';
import { type Clock } from '@supportdesk/domain';
import { createApp } from '../../apps/api/src/app.js';
import {
  GENERATION_QUEUE_NAME,
  INGESTION_QUEUE_NAME,
  OutboxDispatcher,
} from '../../apps/api/src/outbox-dispatcher.js';
import { InMemoryLoginRateLimiter } from '../../apps/api/src/rate-limit.js';
import {
  processGenerationRun,
  processIngestionRun,
} from '../../apps/worker/src/processors.js';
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
redis.on('error', () => {
  // Handled explicitly in tests
});

class FixedClock implements Clock {
  constructor(private current: Date) {}
  now(): Date {
    return new Date(this.current.getTime());
  }
  set(date: Date): void {
    this.current = new Date(date.getTime());
  }
}

async function createSamplePdfBuffer(lines: string[]): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([600, 400]);
  lines.forEach((line, idx) => {
    page.drawText(line, { x: 40, y: 340 - idx * 20, size: 12, font });
  });
  return Buffer.from(await doc.save());
}

const clock = new FixedClock(new Date('2026-12-01T04:00:00Z'));
const rateLimiter = new InMemoryLoginRateLimiter(
  { maxFailures: 5, windowMs: 15 * 60 * 1000 },
  clock,
);

let tempStorageDir = '';
let storage: LocalPrivateStorage;
let app: ReturnType<typeof createApp>;
let codeMap: Record<string, string> = {};
let suppressExternalOutboxPoller = true;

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

describe('M3 Knowledge ingestion, atomic publish/archive, outbox/worker & Mock AI (Real PostgreSQL + Redis)', () => {
  beforeAll(async () => {
    tempStorageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'supportdesk-m3-int-'));
    storage = new LocalPrivateStorage(tempStorageDir);
    app = createApp({
      prisma,
      clock,
      rateLimiter,
      storage,
      onOutboxCreated: async () => {
        if (suppressExternalOutboxPoller) {
          await prisma.outbox.updateMany({
            where: { dispatchedAt: null },
            data: { dispatchedAt: new Date() },
          });
        }
      },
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
    suppressExternalOutboxPoller = true;
    clock.set(new Date('2026-12-01T04:00:00Z'));
    rateLimiter.resetAll();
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

  it('TC-007 & TC-029..TC-032: enforces ADMIN RBAC, upload limits, READY != PUBLISHED, and preserves active v1 on failed v3', async () => {
    const admin = await loginAs('admin_a@supportdesk.invalid');
    const agentUser = await loginAs('agent_a@supportdesk.invalid');

    // TC-007: Agent cannot upload
    const agentUpload = await agentUser.agent
      .post('/api/v1/documents')
      .set('Origin', ALLOWED_ORIGIN)
      .set('X-CSRF-Token', agentUser.csrfToken)
      .field('title', 'Agent Denied Doc')
      .attach('file', Buffer.from('hello policy', 'utf8'), {
        filename: 'policy.txt',
        contentType: 'text/plain',
      });
    expect(agentUpload.status).toBe(403);
    expect(agentUpload.body.error.code).toBe('FORBIDDEN');

    // TC-030: Reject 5 MiB + 1 with 413 and spoofed .exe as .pdf with 415, leaving 0 docs
    const over5MiB = Buffer.alloc(5 * 1024 * 1024 + 1, 'x');
    const tooLargeRes = await admin.agent
      .post('/api/v1/documents')
      .set('Origin', ALLOWED_ORIGIN)
      .set('X-CSRF-Token', admin.csrfToken)
      .field('title', 'Oversized')
      .attach('file', over5MiB, { filename: 'big.txt', contentType: 'text/plain' });
    expect(tooLargeRes.status).toBe(413);

    const exeAsPdf = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(32, 1)]);
    const spoofRes = await admin.agent
      .post('/api/v1/documents')
      .set('Origin', ALLOWED_ORIGIN)
      .set('X-CSRF-Token', admin.csrfToken)
      .field('title', 'Spoofed PDF')
      .attach('file', exeAsPdf, { filename: 'evil.pdf', contentType: 'application/pdf' });
    expect(spoofRes.status).toBe(415);

    expect(await prisma.document.count()).toBe(0);
    expect(await prisma.documentVersion.count()).toBe(0);

    // TC-029: Upload valid markdown -> 202 PROCESSING, cannot publish until READY
    const mdContent = [
      '# Missing Item Policy',
      'Customers reporting missing items within 48 hours of delivery receive priority reshipment.',
      'Please verify unboxing photo when possible.',
    ].join('\n');

    const uploadMd = await admin.agent
      .post('/api/v1/documents')
      .set('Origin', ALLOWED_ORIGIN)
      .set('X-CSRF-Token', admin.csrfToken)
      .field('title', 'Return & Missing Item Policy')
      .attach('file', Buffer.from(mdContent, 'utf8'), {
        filename: 'return-policy.md',
        contentType: 'text/markdown',
      });
    expect(uploadMd.status).toBe(202);
    const { documentId, versionId: v1Id, ingestionRunId: run1Id } = uploadMd.body.data as {
      documentId: string;
      versionId: string;
      ingestionRunId: string;
    };

    // TC-033: Publishing while PROCESSING fails with 422 DOCUMENT_NOT_READY
    const publishEarly = await admin.agent
      .post(`/api/v1/documents/${documentId}/publish`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ versionId: v1Id, expectedKbRevision: 1 });
    expect(publishEarly.status).toBe(422);
    expect(publishEarly.body.error.code).toBe('DOCUMENT_NOT_READY');

    // Agent also cannot publish (403)
    const agentPublish = await agentUser.agent
      .post(`/api/v1/documents/${documentId}/publish`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('X-CSRF-Token', agentUser.csrfToken)
      .send({ versionId: v1Id, expectedKbRevision: 1 });
    expect(agentPublish.status).toBe(403);

    // Worker processes v1 -> READY, but still NOT PUBLISHED (activeVersionId === null)
    const ing1 = await processIngestionRun({
      prisma,
      storage,
      ingestionRunId: run1Id,
      clock,
    });
    expect(ing1.status).toBe('SUCCEEDED');

    const docsAfterIngest = await admin.agent.get('/api/v1/documents');
    expect(docsAfterIngest.status).toBe(200);
    expect(docsAfterIngest.body.data[0].activeVersionId).toBeNull();
    expect(docsAfterIngest.body.data[0].versions[0].processingStatus).toBe('READY');
    expect(docsAfterIngest.body.data[0].versions[0].chunkCount).toBeGreaterThanOrEqual(1);

    // Source download works & sanitizes headers
    const srcDownload = await agentUser.agent.get(`/api/v1/document-versions/${v1Id}/source`);
    expect(srcDownload.status).toBe(200);
    expect(srcDownload.text).toContain('priority reshipment');

    // Admin explicitly publishes v1 -> activeVersionId = v1Id, kbRevision = 2
    const publishV1 = await admin.agent
      .post(`/api/v1/documents/${documentId}/publish`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ versionId: v1Id, expectedKbRevision: 1 });
    expect(publishV1.status).toBe(200);
    expect(publishV1.body.data).toEqual({
      documentId,
      activeVersionId: v1Id,
      kbRevision: 2,
    });

    // TC-031: Upload text-layer PDF as v2 -> READY (v1 remains active until v2 is published)
    const pdfBuffer = await createSamplePdfBuffer([
      'Updated SupportDesk PDF Policy v2',
      'Missing item claims within 48 hours qualify for immediate replacement.',
    ]);
    const uploadPdfV2 = await admin.agent
      .post('/api/v1/documents')
      .set('Origin', ALLOWED_ORIGIN)
      .set('X-CSRF-Token', admin.csrfToken)
      .field('documentId', documentId)
      .attach('file', pdfBuffer, { filename: 'policy-v2.pdf', contentType: 'application/pdf' });
    expect(uploadPdfV2.status).toBe(202);
    const ing2 = await processIngestionRun({
      prisma,
      storage,
      ingestionRunId: uploadPdfV2.body.data.ingestionRunId,
      clock,
    });
    expect(ing2.status).toBe('SUCCEEDED');

    // Re-running same ingestionRunId is idempotent
    const ing2Replay = await processIngestionRun({
      prisma,
      storage,
      ingestionRunId: uploadPdfV2.body.data.ingestionRunId,
      clock,
    });
    expect(ing2Replay.status).toBe('ALREADY_TERMINAL');

    // TC-032: Upload blank/unextractable PDF as v3 -> worker fails FAILED while active v1 stays intact
    const blankPdf = await createSamplePdfBuffer([]);
    const uploadBlankV3 = await admin.agent
      .post('/api/v1/documents')
      .set('Origin', ALLOWED_ORIGIN)
      .set('X-CSRF-Token', admin.csrfToken)
      .field('documentId', documentId)
      .attach('file', blankPdf, { filename: 'scanned-empty.pdf', contentType: 'application/pdf' });
    expect(uploadBlankV3.status).toBe(202);
    const ing3 = await processIngestionRun({
      prisma,
      storage,
      ingestionRunId: uploadBlankV3.body.data.ingestionRunId,
      clock,
    });
    expect(ing3.status).toBe('FAILED');
    expect(ing3.errorCode).toBe('TEXT_EXTRACTION_EMPTY');

    const docsAfterV3Fail = await admin.agent.get('/api/v1/documents');
    expect(docsAfterV3Fail.body.data[0].activeVersionId).toBe(v1Id);
  });

  it('TC-034..TC-037: enforces concurrent publish OCC, cross-workspace 404 isolation, active-only retrieval, and archive citation history', async () => {
    const adminA = await loginAs('admin_a@supportdesk.invalid');
    const agentB = await loginAs('agent_b@supportdesk.invalid');

    // Upload & ingest Doc 1 (will publish) and Doc 2 (stays READY unpublished)
    const up1 = await adminA.agent
      .post('/api/v1/documents')
      .set('Origin', ALLOWED_ORIGIN)
      .set('X-CSRF-Token', adminA.csrfToken)
      .field('title', 'Policy Alpha Published')
      .attach('file', Buffer.from('# Refund\nRefund applies within 7 days if unopened.', 'utf8'), {
        filename: 'alpha-published.md',
        contentType: 'text/markdown',
      });
    const doc1 = up1.body.data as { documentId: string; versionId: string; ingestionRunId: string };
    await processIngestionRun({ prisma, storage, ingestionRunId: doc1.ingestionRunId, clock });

    const up2 = await adminA.agent
      .post('/api/v1/documents')
      .set('Origin', ALLOWED_ORIGIN)
      .set('X-CSRF-Token', adminA.csrfToken)
      .field('title', 'Policy Alpha Draft Only')
      .attach('file', Buffer.from('# SecretDraft\nUnpublished draft refund window 999 days.', 'utf8'), {
        filename: 'alpha-unpublished.txt',
        contentType: 'text/plain',
      });
    const doc2 = up2.body.data as { documentId: string; versionId: string; ingestionRunId: string };
    await processIngestionRun({ prisma, storage, ingestionRunId: doc2.ingestionRunId, clock });

    // TC-034: Concurrent publish with same expectedKbRevision -> [200, 409]
    const [pubA, pubB] = await Promise.all([
      adminA.agent
        .post(`/api/v1/documents/${doc1.documentId}/publish`)
        .set('Origin', ALLOWED_ORIGIN)
        .set('X-CSRF-Token', adminA.csrfToken)
        .send({ versionId: doc1.versionId, expectedKbRevision: 1 }),
      adminA.agent
        .post(`/api/v1/documents/${doc1.documentId}/publish`)
        .set('Origin', ALLOWED_ORIGIN)
        .set('X-CSRF-Token', adminA.csrfToken)
        .send({ versionId: doc1.versionId, expectedKbRevision: 1 }),
    ]);
    expect([pubA.status, pubB.status].sort((a, b) => a - b)).toEqual([200, 409]);

    // TC-036 & TC-037: WS-B gets 404 on WS-A knowledge endpoints and retrieves 0 WS-A chunks
    expect((await agentB.agent.get(`/api/v1/document-versions/${doc1.versionId}`)).status).toBe(404);
    expect((await agentB.agent.get(`/api/v1/document-versions/${doc1.versionId}/source`)).status).toBe(404);
    expect((await agentB.agent.get(`/api/v1/ingestion-runs/${doc1.ingestionRunId}`)).status).toBe(404);
    const crossPub = await agentB.agent
      .post(`/api/v1/documents/${doc1.documentId}/publish`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('X-CSRF-Token', agentB.csrfToken)
      .send({ versionId: doc1.versionId, expectedKbRevision: 2 });
    expect([403, 404]).toContain(crossPub.status);

    const repo = new KnowledgeRepository(prisma);
    const activeChunksA = await repo.retrieveActiveChunksKeyword(codeMap['WS-A']!, 'refund unopened');
    expect(activeChunksA.length).toBe(1);
    expect(activeChunksA[0]?.documentId).toBe(doc1.documentId);
    const activeChunksB = await repo.retrieveActiveChunksKeyword(codeMap['WS-B']!, 'refund unopened');
    expect(activeChunksB).toHaveLength(0);

    // Generate AI draft citing doc1 while active
    const agentA = await loginAs('agent_a@supportdesk.invalid');
    const claimRes = await agentA.agent
      .post(`/api/v1/tickets/${codeMap['T-MISSING-48H']}/claim`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('X-CSRF-Token', agentA.csrfToken)
      .send({ expectedVersion: 1 });
    expect(claimRes.status).toBe(200);

    const genRes = await agentA.agent
      .post(`/api/v1/tickets/${codeMap['T-MISSING-48H']}/generations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('X-CSRF-Token', agentA.csrfToken)
      .set('Idempotency-Key', 'gen-archive-check')
      .send({ expectedVersion: 2, language: 'en' });
    expect(genRes.status).toBe(202);

    const genWorkerRes = await processGenerationRun({
      prisma,
      provider: new MockAiProvider({ behavior: 'happy' }),
      generationRunId: genRes.body.data.id,
      clock,
    });
    expect(genWorkerRes.status).toBe('SUCCEEDED');

    // Cross-workspace generation run read is 404
    expect((await agentB.agent.get(`/api/v1/generation-runs/${genRes.body.data.id}`)).status).toBe(404);

    // TC-035: Archive published doc1 -> kbRevision bumps -> prior AI draft marked STALE, citations intact, active retrieval excludes doc1
    const archRes = await adminA.agent
      .post(`/api/v1/documents/${doc1.documentId}/archive`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('X-CSRF-Token', adminA.csrfToken)
      .send({ expectedKbRevision: 2 });
    expect(archRes.status).toBe(200);
    expect(archRes.body.data.kbRevision).toBe(3);

    expect(await repo.retrieveActiveChunksKeyword(codeMap['WS-A']!, 'refund unopened')).toHaveLength(0);

    const draftsAfterArchive = await agentA.agent.get(`/api/v1/tickets/${codeMap['T-MISSING-48H']}/drafts`);
    expect(draftsAfterArchive.status).toBe(200);
    const aiDraft = draftsAfterArchive.body.data[0];
    expect(aiDraft.origin).toBe('AI');
    expect(aiDraft.isStale).toBe(true);
    expect(aiDraft.staleReasons).toContain('KB_REVISION_CHANGED');
    expect(aiDraft.citations.length).toBeGreaterThanOrEqual(1);
    expect(aiDraft.citations[0].documentTitle).toBe('Policy Alpha Published');
  });

  it('TC-021, TC-038..TC-041: excludes INTERNAL_NOTE/email PII, validates mock output/idempotency, and cancels on context change', async () => {
    const adminA = await loginAs('admin_a@supportdesk.invalid');
    const agentA = await loginAs('agent_a@supportdesk.invalid');

    // Upload + publish policy doc
    const up = await adminA.agent
      .post('/api/v1/documents')
      .set('Origin', ALLOWED_ORIGIN)
      .set('X-CSRF-Token', adminA.csrfToken)
      .field('title', 'Missing Item 48h Guide')
      .attach(
        'file',
        Buffer.from('# Missing Item\nReport missing items within 48 hours for free replacement.', 'utf8'),
        { filename: 'missing-48h.md', contentType: 'text/markdown' },
      );
    const { documentId, versionId, ingestionRunId } = up.body.data;
    await processIngestionRun({ prisma, storage, ingestionRunId, clock });
    await adminA.agent
      .post(`/api/v1/documents/${documentId}/publish`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('X-CSRF-Token', adminA.csrfToken)
      .send({ versionId, expectedKbRevision: 1 });

    // Create & claim ticket with inbound + sensitive INTERNAL_NOTE
    const ticketRes = await agentA.agent
      .post('/api/v1/tickets')
      .set('Origin', ALLOWED_ORIGIN)
      .set('X-CSRF-Token', agentA.csrfToken)
      .send({
        customerId: codeMap['C-A-01'],
        subject: 'Order missing 1 ceramic mug on delivery',
        body: 'Hello, my package arrived today missing 1 mug.',
        receivedAt: '2026-12-01T02:00:00Z',
        language: 'en',
      });
    expect(ticketRes.status).toBe(201);
    const ticketId = ticketRes.body.data.id as string;

    await agentA.agent
      .post(`/api/v1/tickets/${ticketId}/claim`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('X-CSRF-Token', agentA.csrfToken)
      .send({ expectedVersion: 1 });

    const secretInternalNote = 'CONFIDENTIAL_VIP_INTERNAL_NOTE_DO_NOT_EXPOSE_TO_MODEL';
    await agentA.agent
      .post(`/api/v1/tickets/${ticketId}/messages`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('X-CSRF-Token', agentA.csrfToken)
      .send({
        expectedVersion: 2,
        type: 'INTERNAL_NOTE',
        body: secretInternalNote,
      });

    // Request generation with Idempotency-Key -> test replay & conflict
    const genReq1 = await agentA.agent
      .post(`/api/v1/tickets/${ticketId}/generations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('X-CSRF-Token', agentA.csrfToken)
      .set('Idempotency-Key', 'idem-gen-1')
      .send({ expectedVersion: 3, language: 'en' });
    expect(genReq1.status).toBe(202);
    const runId1 = genReq1.body.data.id as string;

    const genReplay = await agentA.agent
      .post(`/api/v1/tickets/${ticketId}/generations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('X-CSRF-Token', agentA.csrfToken)
      .set('Idempotency-Key', 'idem-gen-1')
      .send({ expectedVersion: 3, language: 'en' });
    expect(genReplay.status).toBe(202);
    expect(genReplay.headers['x-idempotent-replay']).toBe('true');
    expect(genReplay.body.data.id).toBe(runId1);

    const genConflict = await agentA.agent
      .post(`/api/v1/tickets/${ticketId}/generations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('X-CSRF-Token', agentA.csrfToken)
      .set('Idempotency-Key', 'idem-gen-1')
      .send({ expectedVersion: 3, language: 'vi' });
    expect(genConflict.status).toBe(409);
    expect(genConflict.body.error.code).toBe('IDEMPOTENCY_CONFLICT');

    // Capture exact payload sent to provider (TC-021)
    let capturedPromptInput: DraftGenerationRequest | null = null;
    const capturingProvider = new MockAiProvider({
      behavior: 'happy',
      onAttempt: (_attempt, reqInput) => {
        capturedPromptInput = reqInput;
      },
    });
    const runResult = await processGenerationRun({
      prisma,
      provider: capturingProvider,
      generationRunId: runId1,
      clock,
    });
    expect(runResult.status).toBe('SUCCEEDED');
    expect(capturedPromptInput).not.toBeNull();
    const serializedInput = JSON.stringify(capturedPromptInput);
    expect(serializedInput).not.toContain(secretInternalNote);
    expect(serializedInput).not.toContain('synthetic.example');
    expect(serializedInput).not.toContain('@');

    // Approve & simulated send AI draft end-to-end
    const draftId = runResult.draftId!;
    const approveRes = await agentA.agent
      .post(`/api/v1/drafts/${draftId}/approve`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('X-CSRF-Token', agentA.csrfToken)
      .send({ expectedRevision: 1 });
    expect(approveRes.status).toBe(200);

    const sendRes = await agentA.agent
      .post(`/api/v1/drafts/${draftId}/send`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('X-CSRF-Token', agentA.csrfToken)
      .set('Idempotency-Key', 'send-ai-draft-1')
      .send({ expectedRevision: 1 });
    expect(sendRes.status).toBe(201);
    expect(sendRes.body.data.draft.state).toBe('SENT');

    // TC-040: Invalid model JSON & unknown chunk source fail immediately in 1 attempt (no retries)
    for (const badMode of ['invalid_json', 'unknown_source'] as const) {
      const tCur = await agentA.agent.get(`/api/v1/tickets/${ticketId}`);
      const genBad = await agentA.agent
        .post(`/api/v1/tickets/${ticketId}/generations`)
        .set('Origin', ALLOWED_ORIGIN)
        .set('X-CSRF-Token', agentA.csrfToken)
        .send({ expectedVersion: tCur.body.data.version, language: 'en' });
      expect(genBad.status).toBe(202);

      const failRes = await processGenerationRun({
        prisma,
        provider: new MockAiProvider({ behavior: badMode }),
        generationRunId: genBad.body.data.id,
        clock,
      });
      expect(failRes.status).toBe('FAILED');
      expect(failRes.errorCode).toBe('INVALID_MODEL_OUTPUT');
      const runRow = await prisma.generationRun.findUniqueOrThrow({
        where: { id: genBad.body.data.id },
      });
      expect(runRow.attempts).toBe(1);
    }

    // TC-041: Context change while queued cancels run cleanly before saving draft
    const tBeforeCancel = await agentA.agent.get(`/api/v1/tickets/${ticketId}`);
    const genCancelReq = await agentA.agent
      .post(`/api/v1/tickets/${ticketId}/generations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('X-CSRF-Token', agentA.csrfToken)
      .send({ expectedVersion: tBeforeCancel.body.data.version, language: 'en' });
    expect(genCancelReq.status).toBe(202);

    // Customer sends new inbound message (ticket.version bumps) while run is queued
    await agentA.agent
      .post(`/api/v1/tickets/${ticketId}/messages`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('X-CSRF-Token', agentA.csrfToken)
      .send({
        expectedVersion: tBeforeCancel.body.data.version,
        type: 'INBOUND',
        body: 'Wait, actually 2 mugs were missing!',
      });

    const cancelledRes = await processGenerationRun({
      prisma,
      provider: new MockAiProvider({ behavior: 'happy' }),
      generationRunId: genCancelReq.body.data.id,
      clock,
    });
    expect(cancelledRes.status).toBe('CANCELLED');
    const cancelledDraft = await prisma.draft.findUnique({
      where: { runId: genCancelReq.body.data.id },
    });
    expect(cancelledDraft).toBeNull();
  });

  it('TC-051, TC-052, TC-054, TC-055: tests bounded retries, 401 no-retry, Redis-down outbox recovery, and crash idempotency', async () => {
    const adminA = await loginAs('admin_a@supportdesk.invalid');
    const agentA = await loginAs('agent_a@supportdesk.invalid');

    // Claim ticket first
    await agentA.agent
      .post(`/api/v1/tickets/${codeMap['T-MISSING-48H']}/claim`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('X-CSRF-Token', agentA.csrfToken)
      .send({ expectedVersion: 1 });

    // TC-051: 429 persistent -> bounded 3 attempts, 3 UsageLedger entries -> FAILED
    const genTimeout = await agentA.agent
      .post(`/api/v1/tickets/${codeMap['T-MISSING-48H']}/generations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('X-CSRF-Token', agentA.csrfToken)
      .send({ expectedVersion: 2, language: 'vi' });
    const timeoutRunId = genTimeout.body.data.id as string;

    const fail429 = await processGenerationRun({
      prisma,
      provider: new MockAiProvider({ behavior: '429', retryAfterMs: 1 }),
      generationRunId: timeoutRunId,
      clock,
      sleepMs: async () => {},
    });
    expect(fail429.status).toBe('FAILED');
    expect(fail429.errorCode).toBe('PROVIDER_RATE_LIMITED');
    expect(await prisma.usageLedger.count({ where: { runId: timeoutRunId } })).toBe(3);

    // 429 twice then succeed on attempt 3
    const genFlaky = await agentA.agent
      .post(`/api/v1/tickets/${codeMap['T-MISSING-48H']}/generations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('X-CSRF-Token', agentA.csrfToken)
      .send({ expectedVersion: 2, language: 'vi' });
    const flakyRunId = genFlaky.body.data.id as string;
    const flakyOk = await processGenerationRun({
      prisma,
      provider: new MockAiProvider({
        behavior: '429',
        failCountBeforeSuccess: 2,
        retryAfterMs: 1,
      }),
      generationRunId: flakyRunId,
      clock,
      sleepMs: async () => {},
    });
    expect(flakyOk.status).toBe('SUCCEEDED');
    expect(await prisma.usageLedger.count({ where: { runId: flakyRunId } })).toBe(3);

    // TC-052: 401 fails immediately without retrying
    const gen401 = await agentA.agent
      .post(`/api/v1/tickets/${codeMap['T-MISSING-48H']}/generations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('X-CSRF-Token', agentA.csrfToken)
      .send({ expectedVersion: 2, language: 'vi' });
    const authFail = await processGenerationRun({
      prisma,
      provider: new MockAiProvider({ behavior: '401' }),
      generationRunId: gen401.body.data.id,
      clock,
    });
    expect(authFail.status).toBe('FAILED');
    expect(authFail.errorCode).toBe('PROVIDER_AUTH_ERROR');
    expect(await prisma.usageLedger.count({ where: { runId: gen401.body.data.id } })).toBe(1);

    // TC-055: Simulated worker crash before commit -> replay produces 1 draft, never 2
    const genCrash = await agentA.agent
      .post(`/api/v1/tickets/${codeMap['T-MISSING-48H']}/generations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('X-CSRF-Token', agentA.csrfToken)
      .send({ expectedVersion: 2, language: 'en' });
    const crashRunId = genCrash.body.data.id as string;

    await expect(
      processGenerationRun({
        prisma,
        provider: new MockAiProvider({ behavior: 'happy' }),
        generationRunId: crashRunId,
        clock,
        crashBeforeCommit: () => {
          throw new Error('SIMULATED_WORKER_SIGKILL');
        },
      }),
    ).rejects.toThrow('SIMULATED_WORKER_SIGKILL');

    expect(await prisma.draft.count({ where: { runId: crashRunId } })).toBe(0);

    const recovered = await processGenerationRun({
      prisma,
      provider: new MockAiProvider({ behavior: 'happy' }),
      generationRunId: crashRunId,
      clock,
    });
    expect(recovered.status).toBe('SUCCEEDED');

    const replayAfterCommit = await processGenerationRun({
      prisma,
      provider: new MockAiProvider({ behavior: 'happy' }),
      generationRunId: crashRunId,
      clock,
    });
    expect(replayAfterCommit.status).toBe('ALREADY_TERMINAL');
    expect(await prisma.draft.count({ where: { runId: crashRunId } })).toBe(1);

    // TC-054: Outbox resilience when Redis is down, then recover & process via real BullMQ Queue + Worker
    suppressExternalOutboxPoller = false;
    const upOutbox = await adminA.agent
      .post('/api/v1/documents')
      .set('Origin', ALLOWED_ORIGIN)
      .set('X-CSRF-Token', adminA.csrfToken)
      .field('title', 'Outbox Recovery Policy')
      .attach('file', Buffer.from('# Outbox\nOutbox guarantees at-least-once enqueue.', 'utf8'), {
        filename: 'outbox-policy.md',
        contentType: 'text/markdown',
      });
    expect(upOutbox.status).toBe(202);
    const outboxDocRunId = upOutbox.body.data.ingestionRunId as string;

    // Simulate Redis unavailable (unreachable Redis port + offline queue disabled)
    const downRedis = new Redis('redis://127.0.0.1:6399', {
      lazyConnect: true,
      maxRetriesPerRequest: null,
      enableOfflineQueue: false,
      retryStrategy: () => null,
    });
    downRedis.on('error', () => {});
    const downDispatcher = new OutboxDispatcher(prisma, downRedis);
    await downDispatcher.flushOnce();

    const outboxBeforeRecovery = await prisma.outbox.findFirstOrThrow({
      where: { resourceId: outboxDocRunId },
    });
    expect(outboxBeforeRecovery.dispatchedAt).toBeNull();
    expect(outboxBeforeRecovery.attempts).toBeGreaterThanOrEqual(1);
    await downDispatcher.close();
    downRedis.disconnect();

    // Now Redis comes up -> isolate queue prefix from any live dev:worker & flush -> BullMQ Worker executes real job!
    const testQueuePrefix = `supportdesk_test_${Date.now()}`;
    const bullQueueRedis = new Redis(redisUrl, { maxRetriesPerRequest: null });
    const bullWorkerRedis = new Redis(redisUrl, { maxRetriesPerRequest: null });
    const ingQueue = new Queue(INGESTION_QUEUE_NAME, {
      connection: bullQueueRedis,
      prefix: testQueuePrefix,
    });
    const genQueue = new Queue(GENERATION_QUEUE_NAME, {
      connection: bullQueueRedis,
      prefix: testQueuePrefix,
    });
    await ingQueue.obliterate({ force: true });
    await genQueue.obliterate({ force: true });
    await ingQueue.close();
    await genQueue.close();

    const upDispatcher = new OutboxDispatcher(prisma, bullQueueRedis, { prefix: testQueuePrefix });
    const liveWorker = new Worker(
      INGESTION_QUEUE_NAME,
      async (job) => {
        const data = job.data as { ingestionRunId: string };
        await processIngestionRun({
          prisma,
          storage,
          ingestionRunId: data.ingestionRunId,
          clock,
        });
      },
      { connection: bullWorkerRedis, prefix: testQueuePrefix },
    );

    const flushResult = await upDispatcher.flushOnce();
    expect(flushResult.dispatchedCount).toBeGreaterThanOrEqual(1);

    const outboxAfterRecovery = await prisma.outbox.findFirstOrThrow({
      where: { resourceId: outboxDocRunId },
    });
    expect(outboxAfterRecovery.dispatchedAt).not.toBeNull();

    // Wait briefly for BullMQ Worker to process the queued ingestion job
    for (let i = 0; i < 40; i += 1) {
      const checkRun = await prisma.ingestionRun.findUniqueOrThrow({
        where: { id: outboxDocRunId },
      });
      if (checkRun.status === 'SUCCEEDED' || checkRun.status === 'FAILED') {
        break;
      }
      await new Promise((r) => setTimeout(r, 100));
    }

    const finishedRun = await prisma.ingestionRun.findUniqueOrThrow({
      where: { id: outboxDocRunId },
    });
    expect(finishedRun.status).toBe('SUCCEEDED');

    await liveWorker.close();
    const cleanupIng = new Queue(INGESTION_QUEUE_NAME, {
      connection: bullQueueRedis,
      prefix: testQueuePrefix,
    });
    const cleanupGen = new Queue(GENERATION_QUEUE_NAME, {
      connection: bullQueueRedis,
      prefix: testQueuePrefix,
    });
    await cleanupIng.obliterate({ force: true });
    await cleanupGen.obliterate({ force: true });
    await cleanupIng.close();
    await cleanupGen.close();
    await upDispatcher.close();
    await bullQueueRedis.quit();
    await bullWorkerRedis.quit();

    // Regression (DEF-M3-004): relative STORAGE_LOCAL_DIR='./storage/documents' across API & Worker cwds shares monorepo root
    const apiRelStorage = new LocalPrivateStorage(
      './storage/documents',
      path.resolve(process.cwd(), 'apps/api'),
    );
    const workerRelStorage = new LocalPrivateStorage(
      './storage/documents',
      path.resolve(process.cwd(), 'apps/worker'),
    );
    expect(apiRelStorage.getRootDir()).toBe(workerRelStorage.getRootDir());
    const crossKey = 'rel-storage-test/doc-1/ver-1.bin';
    await apiRelStorage.putObject(crossKey, Buffer.from('Cross workspace storage check', 'utf8'));
    try {
      const readBack = await workerRelStorage.getObject(crossKey);
      expect(readBack.toString('utf8')).toBe('Cross workspace storage check');
    } finally {
      await apiRelStorage.deleteObject(crossKey);
      await fs.rm(path.join(apiRelStorage.getRootDir(), 'rel-storage-test'), {
        recursive: true,
        force: true,
      });
    }
  });
});
