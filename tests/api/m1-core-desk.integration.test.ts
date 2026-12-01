import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { checkDatabaseReadiness, createPrismaClient } from '@supportdesk/db';
import type { Clock } from '@supportdesk/domain';
import { createApp } from '../../apps/api/src/app.js';
import { InMemoryLoginRateLimiter } from '../../apps/api/src/rate-limit.js';
import { deterministicUuid, runSeed } from '../../prisma/seed.js';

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

class MutableClock implements Clock {
  constructor(private current: Date) {}
  now(): Date {
    return new Date(this.current.getTime());
  }
  set(date: Date): void {
    this.current = new Date(date.getTime());
  }
  advanceMs(ms: number): void {
    this.current = new Date(this.current.getTime() + ms);
  }
}

const clock = new MutableClock(new Date('2026-12-01T03:00:00Z'));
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

async function loginAs(email: string, password = TEST_SEED_PASSWORD) {
  const agent = request.agent(app);
  const csrfRes = await agent.get('/api/v1/auth/csrf');
  expect(csrfRes.status).toBe(200);
  const preCsrf = csrfRes.body.data.csrfToken as string;

  const loginRes = await agent
    .post('/api/v1/auth/login')
    .set('Origin', ALLOWED_ORIGIN)
    .set('X-CSRF-Token', preCsrf)
    .send({ email, password });

  return {
    agent,
    loginRes,
    csrfToken: (loginRes.body?.data?.csrfToken as string | undefined) ?? '',
  };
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

describe('R01 Auth, Session, CSRF, and Rate Limit', () => {
  it('logs in cleanly, returns HttpOnly cookie and MeDto without passwordHash (TC-001)', async () => {
    const { agent, loginRes } = await loginAs('agent_a@supportdesk.invalid');
    expect(loginRes.status).toBe(200);
    const setCookies = loginRes.headers['set-cookie'] as string[];
    const sessionCookie = setCookies.find((c) => c.startsWith('sd_session='));
    expect(sessionCookie).toBeDefined();
    expect(sessionCookie).toContain('HttpOnly');
    expect(sessionCookie).toContain('SameSite=Lax');
    expect(JSON.stringify(loginRes.body)).not.toContain('passwordHash');

    const meRes = await agent.get('/api/v1/me');
    expect(meRes.status).toBe(200);
    expect(meRes.body.data.role).toBe('AGENT');
    expect(meRes.body.data.workspace.code).toBe('WS-A');
  });

  it('returns identical generic 401 for wrong password and unknown email (TC-002)', async () => {
    const wrongPw = await loginAs('agent_a@supportdesk.invalid', 'wrong-password');
    const unknownEmail = await loginAs('doesnotexist@supportdesk.invalid', 'wrong-password');

    expect(wrongPw.loginRes.status).toBe(401);
    expect(unknownEmail.loginRes.status).toBe(401);
    expect(wrongPw.loginRes.body.error.code).toBe('UNAUTHORIZED');
    expect(unknownEmail.loginRes.body.error.code).toBe('UNAUTHORIZED');
    expect(wrongPw.loginRes.body.error.message).toBe(unknownEmail.loginRes.body.error.message);
  });

  it('rate-limits after 5 failures and cannot be bypassed via email casing (TC-003)', async () => {
    const emails = [
      'agent_a@supportdesk.invalid',
      'AGENT_A@supportdesk.invalid',
      'Agent_A@SupportDesk.Invalid',
      'agent_a@SUPPORTDESK.invalid',
      'agent_A@supportdesk.invalid',
    ];
    for (const em of emails) {
      const attempt = await loginAs(em, 'bad-password');
      expect(attempt.loginRes.status).toBe(401);
    }

    const sixth = await loginAs('AGENT_A@SUPPORTDESK.INVALID', TEST_SEED_PASSWORD);
    expect(sixth.loginRes.status).toBe(429);
    expect(sixth.loginRes.body.error.code).toBe('RATE_LIMITED');
    expect(Number(sixth.loginRes.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('revokes session on logout (TC-004)', async () => {
    const { agent, csrfToken } = await loginAs('agent_a@supportdesk.invalid');
    const logoutRes = await agent
      .post('/api/v1/auth/logout')
      .set('Origin', ALLOWED_ORIGIN)
      .set('X-CSRF-Token', csrfToken);
    expect(logoutRes.status).toBe(204);

    const afterLogout = await agent.get('/api/v1/tickets');
    expect(afterLogout.status).toBe(401);
  });

  it('enforces idle expiry (30m) and absolute expiry cap (8h) (TC-005)', async () => {
    const { agent } = await loginAs('agent_a@supportdesk.invalid');

    // Before 30m idle: valid and extends idle window
    clock.advanceMs(29 * 60 * 1000);
    expect((await agent.get('/api/v1/me')).status).toBe(200);

    // At 29m + 30m = 59m (after extending at 29m), still valid before 8h
    clock.advanceMs(29 * 60 * 1000);
    expect((await agent.get('/api/v1/me')).status).toBe(200);

    // Idle expiry test: advance exact 30m without activity -> 401
    const second = await loginAs('agent_a2@supportdesk.invalid');
    clock.advanceMs(30 * 60 * 1000);
    expect((await second.agent.get('/api/v1/me')).status).toBe(401);

    // Absolute 8h cap test: keep touching every 20m up to 8h -> rejected at 8h
    clock.set(new Date('2026-12-01T03:00:00Z'));
    const abs = await loginAs('agent_a@supportdesk.invalid');
    for (let i = 0; i < 23; i++) {
      clock.advanceMs(20 * 60 * 1000);
      expect((await abs.agent.get('/api/v1/me')).status).toBe(200);
    }
    clock.advanceMs(20 * 60 * 1000); // 480 minutes = 8h exact
    expect((await abs.agent.get('/api/v1/me')).status).toBe(401);
  });

  it('blocks mutations missing CSRF, wrong CSRF, or disallowed Origin with 403 (TC-006)', async () => {
    const { agent, csrfToken } = await loginAs('agent_a@supportdesk.invalid');
    const ticketId = codeMap['T-MISSING-48H']!;

    const missingCsrf = await agent
      .post(`/api/v1/tickets/${ticketId}/claim`)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ expectedVersion: 1 });
    expect(missingCsrf.status).toBe(403);

    const wrongCsrf = await agent
      .post(`/api/v1/tickets/${ticketId}/claim`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('X-CSRF-Token', 'wrong-token')
      .send({ expectedVersion: 1 });
    expect(wrongCsrf.status).toBe(403);

    const badOrigin = await agent
      .post(`/api/v1/tickets/${ticketId}/claim`)
      .set('Origin', 'https://evil.invalid')
      .set('X-CSRF-Token', csrfToken)
      .send({ expectedVersion: 1 });
    expect(badOrigin.status).toBe(403);
  });
});

describe('R02 Workspace Isolation', () => {
  it('returns 404 for cross-workspace ticket/order detail and scopes list/search (TC-008..TC-010)', async () => {
    const { agent: agentB, csrfToken: csrfB } = await loginAs('agent_b@supportdesk.invalid');
    const ticketA = codeMap['T-MISSING-48H']!;
    const orderA = codeMap['O-A-01']!;

    const detailRes = await agentB.get(`/api/v1/tickets/${ticketA}`);
    expect(detailRes.status).toBe(404);
    expect(JSON.stringify(detailRes.body)).not.toContain('T-MISSING-48H');

    const orderRes = await agentB.get(`/api/v1/orders/${orderA}`);
    expect(orderRes.status).toBe(404);
    expect(JSON.stringify(orderRes.body)).not.toContain('SKU-CUP');

    const claimRes = await agentB
      .post(`/api/v1/tickets/${ticketA}/claim`)
      .set('X-CSRF-Token', csrfB)
      .send({ expectedVersion: 1 });
    expect(claimRes.status).toBe(404);

    // Spoofing workspaceId in query/header does not leak WS-A
    const listRes = await agentB
      .get(`/api/v1/tickets?workspaceId=${codeMap['WS-A']}&q=T-MISSING-48H`)
      .set('X-Workspace-Id', codeMap['WS-A']!);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data).toEqual([]);
  });
});

describe('R03–R06 Ticket Lifecycle, Concurrency, Messages, and Order Linking', () => {
  it('enforces order customer mismatch 422 and cross-workspace 404 (TC-022..TC-024)', async () => {
    const { agent, csrfToken } = await loginAs('agent_a@supportdesk.invalid');
    const ticketId = codeMap['T-MISSING-48H']!;

    // Wrong customer in same workspace
    const mismatchRes = await agent
      .patch(`/api/v1/tickets/${ticketId}/order`)
      .set('X-CSRF-Token', csrfToken)
      .send({ expectedVersion: 1, orderId: codeMap['O-A-OTHER'] });
    expect(mismatchRes.status).toBe(422);
    expect(mismatchRes.body.error.code).toBe('ORDER_CUSTOMER_MISMATCH');

    // Cross-workspace order
    const crossWsRes = await agent
      .patch(`/api/v1/tickets/${ticketId}/order`)
      .set('X-CSRF-Token', csrfToken)
      .send({ expectedVersion: 1, orderId: codeMap['O-B-01'] });
    expect(crossWsRes.status).toBe(404);

    // Valid link (same customer C-A-01)
    const validRes = await agent
      .patch(`/api/v1/tickets/${ticketId}/order`)
      .set('X-CSRF-Token', csrfToken)
      .send({ expectedVersion: 1, orderId: codeMap['O-A-01'] });
    expect(validRes.status).toBe(200);
    expect(validRes.body.data.version).toBe(2);
    expect(validRes.body.data.order.totalMinor).toBe(75000);
    expect(validRes.body.data.ruleEvaluation.missingOrDamaged48h).toBe('WITHIN_WINDOW');
  });

  it('prevents lost updates on concurrent claims (TC-016)', async () => {
    const a1 = await loginAs('agent_a@supportdesk.invalid');
    const a2 = await loginAs('agent_a2@supportdesk.invalid');

    const createRes = await a1.agent
      .post('/api/v1/tickets')
      .set('X-CSRF-Token', a1.csrfToken)
      .send({
        customerId: codeMap['C-A-01'],
        subject: 'Race claim ticket test',
        body: 'Initial customer message',
        receivedAt: '2026-12-01T02:00:00Z',
        language: 'vi',
      });
    expect(createRes.status).toBe(201);
    const raceTicketId = createRes.body.data.id as string;

    const [res1, res2] = await Promise.all([
      a1.agent
        .post(`/api/v1/tickets/${raceTicketId}/claim`)
        .set('X-CSRF-Token', a1.csrfToken)
        .send({ expectedVersion: 1 }),
      a2.agent
        .post(`/api/v1/tickets/${raceTicketId}/claim`)
        .set('X-CSRF-Token', a2.csrfToken)
        .send({ expectedVersion: 1 }),
    ]);

    const statuses = [res1.status, res2.status].sort();
    expect(statuses).toEqual([200, 409]);
  });

  it('enforces state transitions, resolve rules, inbound reopen, and CLOSED read-only (TC-017..TC-021)', async () => {
    const agent = await loginAs('agent_a@supportdesk.invalid');
    const admin = await loginAs('admin_a@supportdesk.invalid');

    const createRes = await agent.agent
      .post('/api/v1/tickets')
      .set('X-CSRF-Token', agent.csrfToken)
      .send({
        customerId: codeMap['C-A-01'],
        subject: 'State lifecycle verification',
        body: 'Thiếu hàng trong đơn',
        receivedAt: '2026-12-01T02:30:00Z',
        language: 'vi',
      });
    expect(createRes.status).toBe(201);
    const tid = createRes.body.data.id as string;

    // Shortcut OPEN -> resolve / close / generic status PATCH rejected
    expect(
      (
        await agent.agent
          .post(`/api/v1/tickets/${tid}/resolve`)
          .set('X-CSRF-Token', agent.csrfToken)
          .send({ expectedVersion: 1, reason: 'done' })
      ).status,
    ).toBe(409);

    expect(
      (
        await agent.agent
          .patch(`/api/v1/tickets/${tid}`)
          .set('X-CSRF-Token', agent.csrfToken)
          .send({ expectedVersion: 1, status: 'CLOSED' })
      ).status,
    ).toBe(422);

    // Claim -> IN_PROGRESS (v2)
    const claimRes = await agent.agent
      .post(`/api/v1/tickets/${tid}/claim`)
      .set('X-CSRF-Token', agent.csrfToken)
      .send({ expectedVersion: 1 });
    expect(claimRes.status).toBe(200);
    expect(claimRes.body.data.version).toBe(2);

    // INTERNAL_NOTE keeps status IN_PROGRESS (v3)
    const noteRes = await agent.agent
      .post(`/api/v1/tickets/${tid}/messages`)
      .set('X-CSRF-Token', agent.csrfToken)
      .send({
        expectedVersion: 2,
        type: 'INTERNAL_NOTE',
        body: 'Internal check only — never sent to customer.',
      });
    expect(noteRes.status).toBe(201);
    expect(noteRes.body.data.status).toBe('IN_PROGRESS');
    expect(noteRes.body.data.version).toBe(3);

    // Resolve without OUTBOUND -> 409
    const resolveFail = await agent.agent
      .post(`/api/v1/tickets/${tid}/resolve`)
      .set('X-CSRF-Token', agent.csrfToken)
      .send({ expectedVersion: 3, reason: 'No outbound yet' });
    expect(resolveFail.status).toBe(409);

    // Simulate an OUTBOUND message in DB (M2 sends via draft; here test resolve transition)
    await prisma.$transaction([
      prisma.message.create({
        data: {
          workspaceId: codeMap['WS-A']!,
          ticketId: tid,
          type: 'OUTBOUND',
          body: 'Simulated reply for resolve test.',
          authorId: codeMap['AGENT_A']!,
          receivedAt: new Date('2026-12-01T02:45:00Z'),
        },
      }),
      prisma.ticket.update({
        where: { id: tid },
        data: { version: 4 },
      }),
    ]);

    // Empty reason -> 422
    expect(
      (
        await agent.agent
          .post(`/api/v1/tickets/${tid}/resolve`)
          .set('X-CSRF-Token', agent.csrfToken)
          .send({ expectedVersion: 4, reason: '   ' })
      ).status,
    ).toBe(422);

    // Valid resolve -> RESOLVED (v5)
    const resolveOk = await agent.agent
      .post(`/api/v1/tickets/${tid}/resolve`)
      .set('X-CSRF-Token', agent.csrfToken)
      .send({ expectedVersion: 4, reason: 'Customer assisted.' });
    expect(resolveOk.status).toBe(200);
    expect(resolveOk.body.data.status).toBe('RESOLVED');
    expect(resolveOk.body.data.version).toBe(5);

    // Inbound on RESOLVED reopens to IN_PROGRESS atomically (v6)
    const reopenRes = await agent.agent
      .post(`/api/v1/tickets/${tid}/messages`)
      .set('X-CSRF-Token', agent.csrfToken)
      .send({
        expectedVersion: 5,
        type: 'INBOUND',
        body: 'Khách hỏi thêm sau khi resolve.',
        receivedAt: '2026-12-01T02:55:00Z',
      });
    expect(reopenRes.status).toBe(201);
    expect(reopenRes.body.data.status).toBe('IN_PROGRESS');
    expect(reopenRes.body.data.version).toBe(6);

    // Add outbound and resolve again -> v8
    await prisma.$transaction([
      prisma.message.create({
        data: {
          workspaceId: codeMap['WS-A']!,
          ticketId: tid,
          type: 'OUTBOUND',
          body: 'Final reply.',
          authorId: codeMap['AGENT_A']!,
          receivedAt: new Date('2026-12-01T02:56:00Z'),
        },
      }),
      prisma.ticket.update({
        where: { id: tid },
        data: { version: 7 },
      }),
    ]);
    const resolve2 = await agent.agent
      .post(`/api/v1/tickets/${tid}/resolve`)
      .set('X-CSRF-Token', agent.csrfToken)
      .send({ expectedVersion: 7, reason: 'Done.' });
    expect(resolve2.status).toBe(200);

    // AGENT cannot close -> 403
    const agentClose = await agent.agent
      .post(`/api/v1/tickets/${tid}/close`)
      .set('X-CSRF-Token', agent.csrfToken)
      .send({ expectedVersion: 8, reason: 'Try close' });
    expect(agentClose.status).toBe(403);

    // ADMIN closes -> 200 CLOSED (v9)
    const adminClose = await admin.agent
      .post(`/api/v1/tickets/${tid}/close`)
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ expectedVersion: 8, reason: 'Verified closed.' });
    expect(adminClose.status).toBe(200);
    expect(adminClose.body.data.status).toBe('CLOSED');

    // CLOSED is strictly read-only -> 409 TICKET_CLOSED
    const closedMsg = await admin.agent
      .post(`/api/v1/tickets/${tid}/messages`)
      .set('X-CSRF-Token', admin.csrfToken)
      .send({
        expectedVersion: 9,
        type: 'INBOUND',
        body: 'Should fail on closed ticket',
      });
    expect(closedMsg.status).toBe(409);
    expect(closedMsg.body.error.code).toBe('TICKET_CLOSED');
  });

  it('paginates deterministically without duplicates or gaps when updatedAt ties (TC-014)', async () => {
    const { agent } = await loginAs('agent_a@supportdesk.invalid');
    const sharedTime = new Date('2026-12-01T01:00:00Z');
    const wsId = codeMap['WS-A']!;
    const custId = codeMap['C-A-02']!;

    for (let i = 0; i < 25; i++) {
      const tid = deterministicUuid('tie-test', `ticket-${i}`);
      await prisma.$executeRaw`
        INSERT INTO "Ticket" ("id","workspaceId","customerId","subject","status","language","firstIssueReportedAt","version","createdAt","updatedAt")
        VALUES (${tid}::uuid, ${wsId}::uuid, ${custId}::uuid, ${`TiePagination-${i}`}, 'OPEN', 'vi', ${sharedTime}, 1, ${sharedTime}, ${sharedTime})
        ON CONFLICT ("id") DO NOTHING
      `;
    }

    const p1 = await agent.get('/api/v1/tickets?q=TiePagination-&limit=20');
    expect(p1.status).toBe(200);
    expect(p1.body.data).toHaveLength(20);
    expect(p1.body.meta.nextCursor).toBeTruthy();

    const p2 = await agent.get(
      `/api/v1/tickets?q=TiePagination-&limit=20&cursor=${encodeURIComponent(p1.body.meta.nextCursor)}`,
    );
    expect(p2.status).toBe(200);
    expect(p2.body.data).toHaveLength(5);
    expect(p2.body.meta.nextCursor).toBeNull();

    const allIds = new Set([
      ...p1.body.data.map((t: { id: string }) => t.id),
      ...p2.body.data.map((t: { id: string }) => t.id),
    ]);
    expect(allIds.size).toBe(25);
  });
});

