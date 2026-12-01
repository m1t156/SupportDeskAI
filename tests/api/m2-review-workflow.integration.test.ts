import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { checkDatabaseReadiness, createPrismaClient } from '@supportdesk/db';
import { computeDraftApprovalHash, type Clock } from '@supportdesk/domain';
import { createApp } from '../../apps/api/src/app.js';
import { InMemoryLoginRateLimiter } from '../../apps/api/src/rate-limit.js';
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
  // Handled in tests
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

const clock = new FixedClock(new Date('2026-12-01T03:00:00Z'));
const rateLimiter = new InMemoryLoginRateLimiter(
  { maxFailures: 5, windowMs: 15 * 60 * 1000 },
  clock,
);

const app = createApp({
  prisma,
  clock,
  rateLimiter,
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

async function createClaimedTicket(
  actor: { agent: ReturnType<typeof request.agent>; csrfToken: string },
  subject: string,
) {
  const createRes = await actor.agent
    .post('/api/v1/tickets')
    .set('X-CSRF-Token', actor.csrfToken)
    .send({
      customerId: codeMap['C-A-01'],
      subject,
      body: 'Khách báo thiếu 1 cốc SKU-CUP.',
      receivedAt: '2026-12-01T02:00:00Z',
      language: 'vi',
    });
  expect(createRes.status).toBe(201);
  const tid = createRes.body.data.id as string;

  const claimRes = await actor.agent
    .post(`/api/v1/tickets/${tid}/claim`)
    .set('X-CSRF-Token', actor.csrfToken)
    .send({ expectedVersion: 1 });
  expect(claimRes.status).toBe(200);
  return { ticketId: tid, version: claimRes.body.data.version as number };
}

beforeAll(async () => {
  codeMap = await runSeed({
    reset: true,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      DATABASE_URL: databaseUrl,
      DEMO_SEED_PASSWORD: TEST_SEED_PASSWORD,
    },
  });
});

beforeEach(() => {
  clock.set(new Date('2026-12-01T03:00:00Z'));
  rateLimiter.resetAll();
});

afterAll(async () => {
  await Promise.allSettled([prisma.$disconnect(), redis.quit()]);
});

describe('M2 Draft Review, Approval Hash, Stale Context, and Idempotent Send', () => {
  it('blocks send before approval and invalidates approval on edit (TC-042, TC-043)', async () => {
    const actor = await loginAs('agent_a@supportdesk.invalid');
    const { ticketId, version } = await createClaimedTicket(actor, 'M2 edit clears approval');

    // Create manual draft -> rev 1, state DRAFT
    const draftRes = await actor.agent
      .post(`/api/v1/tickets/${ticketId}/drafts`)
      .set('X-CSRF-Token', actor.csrfToken)
      .send({
        expectedVersion: version,
        text: 'Chào bạn, bên mình đã tiếp nhận kiểm tra đơn hàng.',
        origin: 'MANUAL',
      });
    expect(draftRes.status).toBe(201);
    const draftId = draftRes.body.data.id as string;
    expect(draftRes.body.data.revision).toBe(1);
    expect(draftRes.body.data.state).toBe('DRAFT');

    // TC-042: Send before approve -> 409 APPROVAL_REQUIRED, 0 outbound
    const unapprovedSend = await actor.agent
      .post(`/api/v1/drafts/${draftId}/send`)
      .set('X-CSRF-Token', actor.csrfToken)
      .set('Idempotency-Key', 'key-unapproved-1')
      .send({ expectedRevision: 1 });
    expect(unapprovedSend.status).toBe(409);
    expect(unapprovedSend.body.error.code).toBe('APPROVAL_REQUIRED');
    expect(
      await prisma.message.count({ where: { ticketId, type: 'OUTBOUND' } }),
    ).toBe(0);

    // Approve rev 1 -> APPROVED + SHA-256 hash
    const approve1 = await actor.agent
      .post(`/api/v1/drafts/${draftId}/approve`)
      .set('X-CSRF-Token', actor.csrfToken)
      .send({ expectedRevision: 1 });
    expect(approve1.status).toBe(200);
    expect(approve1.body.data.state).toBe('APPROVED');
    expect(approve1.body.data.approvedRevision).toBe(1);
    expect(approve1.body.data.approvalHash).toBe(
      computeDraftApprovalHash('Chào bạn, bên mình đã tiếp nhận kiểm tra đơn hàng.'),
    );

    // TC-043: Edit after approve -> rev 2, state DRAFT, approval cleared!
    const editRes = await actor.agent
      .patch(`/api/v1/drafts/${draftId}`)
      .set('X-CSRF-Token', actor.csrfToken)
      .send({
        expectedRevision: 1,
        text: 'Chào bạn, vui lòng cung cấp mã mặt hàng và số lượng thực nhận.',
      });
    expect(editRes.status).toBe(200);
    expect(editRes.body.data.revision).toBe(2);
    expect(editRes.body.data.state).toBe('DRAFT');
    expect(editRes.body.data.approvalHash).toBeNull();
    expect(editRes.body.data.approvedRevision).toBeNull();

    // Send with old revision 1 OR new revision 2 (unapproved) must BOTH fail!
    const sendOldRev = await actor.agent
      .post(`/api/v1/drafts/${draftId}/send`)
      .set('X-CSRF-Token', actor.csrfToken)
      .set('Idempotency-Key', 'key-after-edit-oldrev')
      .send({ expectedRevision: 1 });
    expect(sendOldRev.status).toBe(409);
    expect(sendOldRev.body.error.code).toBe('APPROVAL_REQUIRED');

    const sendNewRevUnapproved = await actor.agent
      .post(`/api/v1/drafts/${draftId}/send`)
      .set('X-CSRF-Token', actor.csrfToken)
      .set('Idempotency-Key', 'key-after-edit-newrev')
      .send({ expectedRevision: 2 });
    expect(sendNewRevUnapproved.status).toBe(409);
    expect(sendNewRevUnapproved.body.error.code).toBe('APPROVAL_REQUIRED');
    expect(
      await prisma.message.count({ where: { ticketId, type: 'OUTBOUND' } }),
    ).toBe(0);
  });

  it('rejects stale revision across two tabs (TC-045)', async () => {
    const tab1 = await loginAs('agent_a@supportdesk.invalid');
    const tab2 = await loginAs('agent_a2@supportdesk.invalid');
    const { ticketId, version } = await createClaimedTicket(tab1, 'M2 two tab draft race');

    const draftRes = await tab1.agent
      .post(`/api/v1/tickets/${ticketId}/drafts`)
      .set('X-CSRF-Token', tab1.csrfToken)
      .send({ expectedVersion: version, text: 'Draft v1 text', origin: 'MANUAL' });
    const draftId = draftRes.body.data.id as string;

    // Tab 1 edits rev 1 -> rev 2
    const edit1 = await tab1.agent
      .patch(`/api/v1/drafts/${draftId}`)
      .set('X-CSRF-Token', tab1.csrfToken)
      .send({ expectedRevision: 1, text: 'Draft v2 updated by tab 1' });
    expect(edit1.status).toBe(200);
    expect(edit1.body.data.revision).toBe(2);

    // Tab 2 tries to approve unseen rev 1 -> 409 VERSION_CONFLICT
    const staleApprove = await tab2.agent
      .post(`/api/v1/drafts/${draftId}/approve`)
      .set('X-CSRF-Token', tab2.csrfToken)
      .send({ expectedRevision: 1 });
    expect(staleApprove.status).toBe(409);
    expect(staleApprove.body.error.code).toBe('VERSION_CONFLICT');
  });

  it('blocks approve/send with 409 STALE_CONTEXT when ticket or kbRevision changes (TC-046, TC-047)', async () => {
    const actor = await loginAs('agent_a@supportdesk.invalid');
    const { ticketId, version } = await createClaimedTicket(actor, 'M2 stale context check');

    const draftRes = await actor.agent
      .post(`/api/v1/tickets/${ticketId}/drafts`)
      .set('X-CSRF-Token', actor.csrfToken)
      .send({ expectedVersion: version, text: 'Initial policy-based reply', origin: 'MANUAL' });
    const draftId = draftRes.body.data.id as string;

    const approveRes = await actor.agent
      .post(`/api/v1/drafts/${draftId}/approve`)
      .set('X-CSRF-Token', actor.csrfToken)
      .send({ expectedRevision: 1 });
    expect(approveRes.status).toBe(200);

    // Ticket changes (customer sends new inbound -> version++)
    const msgRes = await actor.agent
      .post(`/api/v1/tickets/${ticketId}/messages`)
      .set('X-CSRF-Token', actor.csrfToken)
      .send({
        expectedVersion: version,
        type: 'INBOUND',
        body: 'Khách bổ sung thông tin mới!',
        receivedAt: '2026-12-01T02:10:00Z',
      });
    expect(msgRes.status).toBe(201);

    // Trying to send old approved draft -> 409 STALE_CONTEXT
    const staleSendTicket = await actor.agent
      .post(`/api/v1/drafts/${draftId}/send`)
      .set('X-CSRF-Token', actor.csrfToken)
      .set('Idempotency-Key', 'key-stale-ticket')
      .send({ expectedRevision: 1 });
    expect(staleSendTicket.status).toBe(409);
    expect(staleSendTicket.body.error.code).toBe('STALE_CONTEXT');

    // Create new draft at new ticket version, approve, then bump workspace.kbRevision -> 409 STALE_CONTEXT
    const newVersion = msgRes.body.data.version as number;
    const draft2Res = await actor.agent
      .post(`/api/v1/tickets/${ticketId}/drafts`)
      .set('X-CSRF-Token', actor.csrfToken)
      .send({ expectedVersion: newVersion, text: 'Reply for new ticket version', origin: 'MANUAL' });
    const draft2Id = draft2Res.body.data.id as string;

    expect(
      (
        await actor.agent
          .post(`/api/v1/drafts/${draft2Id}/approve`)
          .set('X-CSRF-Token', actor.csrfToken)
          .send({ expectedRevision: 1 })
      ).status,
    ).toBe(200);

    await prisma.workspace.update({
      where: { id: codeMap['WS-A']! },
      data: { kbRevision: { increment: 1 } },
    });

    const staleSendKb = await actor.agent
      .post(`/api/v1/drafts/${draft2Id}/send`)
      .set('X-CSRF-Token', actor.csrfToken)
      .set('Idempotency-Key', 'key-stale-kb')
      .send({ expectedRevision: 1 });
    expect(staleSendKb.status).toBe(409);
    expect(staleSendKb.body.error.code).toBe('STALE_CONTEXT');
    expect(
      await prisma.message.count({ where: { ticketId, type: 'OUTBOUND' } }),
    ).toBe(0);
  });

  it('replays identical idempotency key after context advances and rejects key reuse with different payload (TC-048, TC-049)', async () => {
    const actor = await loginAs('agent_a@supportdesk.invalid');
    const { ticketId, version } = await createClaimedTicket(actor, 'M2 idempotent replay');

    const draftRes = await actor.agent
      .post(`/api/v1/tickets/${ticketId}/drafts`)
      .set('X-CSRF-Token', actor.csrfToken)
      .send({ expectedVersion: version, text: 'Approved simulated reply', origin: 'MANUAL' });
    const draftId = draftRes.body.data.id as string;

    await actor.agent
      .post(`/api/v1/drafts/${draftId}/approve`)
      .set('X-CSRF-Token', actor.csrfToken)
      .send({ expectedRevision: 1 });

    // First send with key-replay-1
    const send1 = await actor.agent
      .post(`/api/v1/drafts/${draftId}/send`)
      .set('X-CSRF-Token', actor.csrfToken)
      .set('Idempotency-Key', 'key-replay-1')
      .send({ expectedRevision: 1 });
    expect(send1.status).toBe(201);
    const outboundId = send1.body.data.outboundMessage.id as string;
    const versionAfterSend = send1.body.data.ticketVersion as number;

    // Advance ticket version via inbound reply -> status IN_PROGRESS
    const inboundRes = await actor.agent
      .post(`/api/v1/tickets/${ticketId}/messages`)
      .set('X-CSRF-Token', actor.csrfToken)
      .send({
        expectedVersion: versionAfterSend,
        type: 'INBOUND',
        body: 'Khách cảm ơn!',
        receivedAt: '2026-12-01T02:20:00Z',
      });
    expect(inboundRes.status).toBe(201);

    // TC-048: Replay exact same key+payload -> still returns 201 and same outboundMessage.id (before stale check!)
    const replay = await actor.agent
      .post(`/api/v1/drafts/${draftId}/send`)
      .set('X-CSRF-Token', actor.csrfToken)
      .set('Idempotency-Key', 'key-replay-1')
      .send({ expectedRevision: 1 });
    expect(replay.status).toBe(201);
    expect(replay.headers['x-idempotent-replay']).toBe('true');
    expect(replay.body.data.outboundMessage.id).toBe(outboundId);
    expect(
      await prisma.message.count({ where: { outboundDraftId: draftId } }),
    ).toBe(1);

    // TC-049: Same key with different payload -> 409 IDEMPOTENCY_CONFLICT
    const conflictPayload = await actor.agent
      .post(`/api/v1/drafts/${draftId}/send`)
      .set('X-CSRF-Token', actor.csrfToken)
      .set('Idempotency-Key', 'key-replay-1')
      .send({ expectedRevision: 2 });
    expect(conflictPayload.status).toBe(409);
    expect(conflictPayload.body.error.code).toBe('IDEMPOTENCY_CONFLICT');
  });

  it('prevents duplicate outbound when two different keys race or run sequentially on the same draft (TC-050)', async () => {
    const actor = await loginAs('agent_a@supportdesk.invalid');
    const { ticketId, version } = await createClaimedTicket(actor, 'M2 concurrent different keys');

    const draftRes = await actor.agent
      .post(`/api/v1/tickets/${ticketId}/drafts`)
      .set('X-CSRF-Token', actor.csrfToken)
      .send({ expectedVersion: version, text: 'Concurrent send guard check', origin: 'MANUAL' });
    const draftId = draftRes.body.data.id as string;

    await actor.agent
      .post(`/api/v1/drafts/${draftId}/approve`)
      .set('X-CSRF-Token', actor.csrfToken)
      .send({ expectedRevision: 1 });

    // Concurrent race with TWO DIFFERENT keys
    const [r1, r2] = await Promise.all([
      actor.agent
        .post(`/api/v1/drafts/${draftId}/send`)
        .set('X-CSRF-Token', actor.csrfToken)
        .set('Idempotency-Key', 'key-race-alpha')
        .send({ expectedRevision: 1 }),
      actor.agent
        .post(`/api/v1/drafts/${draftId}/send`)
        .set('X-CSRF-Token', actor.csrfToken)
        .set('Idempotency-Key', 'key-race-beta')
        .send({ expectedRevision: 1 }),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([201, 409]);
    const loser = r1.status === 409 ? r1 : r2;
    expect(loser.body.error.code).toBe('ALREADY_SENT');

    // Sequential third key -> still 409 ALREADY_SENT
    const third = await actor.agent
      .post(`/api/v1/drafts/${draftId}/send`)
      .set('X-CSRF-Token', actor.csrfToken)
      .set('Idempotency-Key', 'key-race-gamma')
      .send({ expectedRevision: 1 });
    expect(third.status).toBe(409);
    expect(third.body.error.code).toBe('ALREADY_SENT');

    // DB guarantees exactly ONE outbound message for this draft
    expect(
      await prisma.message.count({ where: { outboundDraftId: draftId } }),
    ).toBe(1);
  });

  it('handles concurrent identical-key send requests cleanly without duplicate message', async () => {
    const actor = await loginAs('agent_a@supportdesk.invalid');
    const { ticketId, version } = await createClaimedTicket(actor, 'M2 concurrent same key');

    const draftRes = await actor.agent
      .post(`/api/v1/tickets/${ticketId}/drafts`)
      .set('X-CSRF-Token', actor.csrfToken)
      .send({ expectedVersion: version, text: 'Same key race check', origin: 'MANUAL' });
    const draftId = draftRes.body.data.id as string;

    await actor.agent
      .post(`/api/v1/drafts/${draftId}/approve`)
      .set('X-CSRF-Token', actor.csrfToken)
      .send({ expectedRevision: 1 });

    const [r1, r2] = await Promise.all([
      actor.agent
        .post(`/api/v1/drafts/${draftId}/send`)
        .set('X-CSRF-Token', actor.csrfToken)
        .set('Idempotency-Key', 'key-same-race')
        .send({ expectedRevision: 1 }),
      actor.agent
        .post(`/api/v1/drafts/${draftId}/send`)
        .set('X-CSRF-Token', actor.csrfToken)
        .set('Idempotency-Key', 'key-same-race')
        .send({ expectedRevision: 1 }),
    ]);

    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);
    expect(r1.body.data.outboundMessage.id).toBe(r2.body.data.outboundMessage.id);
    expect(
      await prisma.message.count({ where: { outboundDraftId: draftId } }),
    ).toBe(1);
  });

  it('scopes draft mutations and audit events strictly by workspace (TC-056, R02)', async () => {
    const actorA = await loginAs('agent_a@supportdesk.invalid');
    const actorB = await loginAs('agent_b@supportdesk.invalid');
    const { ticketId, version } = await createClaimedTicket(actorA, 'M2 audit and scope');

    const draftRes = await actorA.agent
      .post(`/api/v1/tickets/${ticketId}/drafts`)
      .set('X-CSRF-Token', actorA.csrfToken)
      .send({ expectedVersion: version, text: 'Draft v1', origin: 'MANUAL' });
    const draftId = draftRes.body.data.id as string;

    await actorA.agent
      .post(`/api/v1/drafts/${draftId}/approve`)
      .set('X-CSRF-Token', actorA.csrfToken)
      .send({ expectedRevision: 1 });

    const sendRes = await actorA.agent
      .post(`/api/v1/drafts/${draftId}/send`)
      .set('X-CSRF-Token', actorA.csrfToken)
      .set('Idempotency-Key', 'key-audit-1')
      .send({ expectedRevision: 1 });
    expect(sendRes.status).toBe(201);

    // Editing or approving after SENT is blocked -> 409 ALREADY_SENT
    const editSent = await actorA.agent
      .patch(`/api/v1/drafts/${draftId}`)
      .set('X-CSRF-Token', actorA.csrfToken)
      .send({ expectedRevision: 1, text: 'Try edit after send' });
    expect(editSent.status).toBe(409);
    expect(editSent.body.error.code).toBe('ALREADY_SENT');

    // Cross-workspace B cannot see or mutate A's draft or audit events
    expect(
      (
        await actorB.agent
          .patch(`/api/v1/drafts/${draftId}`)
          .set('X-CSRF-Token', actorB.csrfToken)
          .send({ expectedRevision: 1, text: 'Steal' })
      ).status,
    ).toBe(404);

    const auditA = await actorA.agent.get(`/api/v1/audit-events?entityId=${draftId}`);
    expect(auditA.status).toBe(200);
    const actions = (auditA.body.data as Array<{ action: string }>).map((e) => e.action);
    expect(actions).toContain('draft.created');
    expect(actions).toContain('draft.approved');
    expect(actions).toContain('draft.sent');

    const auditB = await actorB.agent.get(`/api/v1/audit-events?entityId=${draftId}`);
    expect(auditB.status).toBe(200);
    expect(auditB.body.data).toEqual([]);
  });
});

