import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createPrismaClient, type OrderStatus, type Role, type TicketStatus } from '@supportdesk/db';
import { hashPassword } from '@supportdesk/domain';

interface SeedFixture {
  version: string;
  synthetic: boolean;
  test_clock_utc: string;
  workspaces: Array<{ code: string; name: string }>;
  users: Array<{
    code: string;
    email: string;
    workspace: string;
    role: Role;
    password_env: string;
  }>;
  customers: Array<{
    code: string;
    workspace: string;
    name: string;
    email: string;
  }>;
  orders: Array<{
    code: string;
    workspace: string;
    customer: string;
    status: OrderStatus;
    deliveredAt: string | null;
    version: number;
    currency: string;
    items: Array<{
      sku: string;
      name: string;
      quantity: number;
      unitPriceMinor: number;
    }>;
    eta: string | null;
  }>;
  tickets: Array<{
    code: string;
    workspace: string;
    customer: string;
    order: string | null;
    subject: string;
    status: TicketStatus;
    assignee: string | null;
    version: number;
    language: 'vi' | 'en';
    initialInbound: {
      body: string;
      receivedAt: string;
    };
  }>;
}

export function deterministicUuid(namespace: string, code: string): string {
  const hash = crypto.createHash('sha256').update(`${namespace}:${code}`).digest();
  const bytes = Buffer.from(hash.subarray(0, 16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x50; // version 5
  bytes[8] = (bytes[8]! & 0x3f) | 0x80; // RFC 4122 variant
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function assertSafeSeedEnvironment(env: NodeJS.ProcessEnv): void {
  const nodeEnv = (env.NODE_ENV ?? '').toLowerCase();
  const appEnv = (env.APP_ENV ?? '').toLowerCase();
  if (nodeEnv === 'production' || appEnv === 'production') {
    throw new Error('Refusing to run demo seed/reset in production environment.');
  }

  const dbUrl = env.DATABASE_URL ?? '';
  if (
    dbUrl &&
    !/localhost|127\.0\.0\.1|postgres/i.test(dbUrl) &&
    env.ALLOW_DEMO_SEED !== 'true'
  ) {
    throw new Error(
      'Refusing to seed non-local DATABASE_URL without ALLOW_DEMO_SEED=true.',
    );
  }
}

export async function runSeed(options: { reset?: boolean; env?: NodeJS.ProcessEnv } = {}) {
  const env = options.env ?? process.env;
  assertSafeSeedEnvironment(env);

  const fixturePath = path.resolve(
    process.cwd(),
    'supportdesk-ai-plan/fixtures/seed-scenarios.json',
  );
  const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8')) as SeedFixture;
  if (!fixture.synthetic) {
    throw new Error('Fixture must be marked synthetic=true.');
  }

  const prisma = createPrismaClient(env.DATABASE_URL);
  const codeMap: Record<string, string> = {};

  try {
    if (options.reset) {
      await prisma.$transaction([
        prisma.auditEvent.deleteMany(),
        prisma.idempotencyRecord.deleteMany(),
        prisma.usageLedger.deleteMany(),
        prisma.outbox.deleteMany(),
        prisma.draftCitation.deleteMany(),
        prisma.message.deleteMany(),
        prisma.draft.deleteMany(),
        prisma.generationRun.deleteMany(),
        prisma.ingestionRun.deleteMany(),
        prisma.chunk.deleteMany(),
        prisma.documentVersion.deleteMany(),
        prisma.document.deleteMany(),
        prisma.ticket.deleteMany(),
        prisma.orderItem.deleteMany(),
        prisma.order.deleteMany(),
        prisma.customer.deleteMany(),
        prisma.session.deleteMany(),
        prisma.membership.deleteMany(),
        prisma.user.deleteMany(),
        prisma.workspace.deleteMany(),
      ]);
    }

    for (const ws of fixture.workspaces) {
      const wsId = deterministicUuid('workspace', ws.code);
      await prisma.workspace.upsert({
        where: { code: ws.code },
        update: { name: ws.name },
        create: { id: wsId, code: ws.code, name: ws.name },
      });
      const row = await prisma.workspace.findUniqueOrThrow({ where: { code: ws.code } });
      codeMap[ws.code] = row.id;
    }

    for (const u of fixture.users) {
      const password = env[u.password_env];
      if (!password || password.length < 8) {
        throw new Error(
          `Environment variable ${u.password_env} must be set (min 8 chars) to seed demo users.`,
        );
      }
      const userId = deterministicUuid('user', u.code);
      const emailNormalized = u.email.trim().toLowerCase();
      const passwordHash = await hashPassword(password);

      const user = await prisma.user.upsert({
        where: { email: emailNormalized },
        update: { displayName: u.code, passwordHash, isActive: true },
        create: {
          id: userId,
          email: emailNormalized,
          displayName: u.code,
          passwordHash,
          isActive: true,
        },
      });
      codeMap[u.code] = user.id;

      const workspaceId = codeMap[u.workspace];
      if (!workspaceId) {
        throw new Error(`Unknown workspace code in seed user: ${u.workspace}`);
      }
      await prisma.membership.upsert({
        where: {
          userId_workspaceId: { userId: user.id, workspaceId },
        },
        update: { role: u.role },
        create: {
          id: deterministicUuid('membership', `${u.code}:${u.workspace}`),
          userId: user.id,
          workspaceId,
          role: u.role,
        },
      });
    }

    for (const c of fixture.customers) {
      const workspaceId = codeMap[c.workspace]!;
      const customerId = deterministicUuid('customer', `${c.workspace}:${c.code}`);
      const customer = await prisma.customer.upsert({
        where: { workspaceId_code: { workspaceId, code: c.code } },
        update: { displayName: c.name, syntheticEmail: c.email },
        create: {
          id: customerId,
          workspaceId,
          code: c.code,
          displayName: c.name,
          syntheticEmail: c.email,
        },
      });
      codeMap[c.code] = customer.id;
    }

    for (const o of fixture.orders) {
      const workspaceId = codeMap[o.workspace]!;
      const customerId = codeMap[o.customer]!;
      const orderId = deterministicUuid('order', `${o.workspace}:${o.code}`);
      const existing = await prisma.order.findUnique({
        where: { workspaceId_code: { workspaceId, code: o.code } },
      });

      const order = existing
        ? existing
        : await prisma.order.create({
            data: {
              id: orderId,
              workspaceId,
              customerId,
              code: o.code,
              status: o.status,
              deliveredAt: o.deliveredAt ? new Date(o.deliveredAt) : null,
              eta: o.eta ? new Date(o.eta) : null,
              version: o.version,
              currency: o.currency,
              items: {
                create: o.items.map((item, idx) => ({
                  id: deterministicUuid('order-item', `${o.code}:${idx}:${item.sku}`),
                  sku: item.sku,
                  name: item.name,
                  quantity: item.quantity,
                  unitPriceMinor: item.unitPriceMinor,
                })),
              },
            },
          });
      codeMap[o.code] = order.id;
    }

    for (const t of fixture.tickets) {
      const workspaceId = codeMap[t.workspace]!;
      const customerId = codeMap[t.customer]!;
      const orderId = t.order ? codeMap[t.order]! : null;
      const assigneeId = t.assignee ? codeMap[t.assignee]! : null;
      const ticketId = deterministicUuid('ticket', `${t.workspace}:${t.code}`);
      const reportedAt = new Date(t.initialInbound.receivedAt);

      const existing = await prisma.ticket.findUnique({
        where: { workspaceId_code: { workspaceId, code: t.code } },
      });

      if (!existing) {
        await prisma.$transaction(async (tx) => {
          const created = await tx.ticket.create({
            data: {
              id: ticketId,
              workspaceId,
              customerId,
              orderId,
              code: t.code,
              subject: t.subject,
              status: t.status,
              assigneeId,
              language: t.language,
              firstIssueReportedAt: reportedAt,
              version: t.version,
            },
          });
          await tx.message.create({
            data: {
              id: deterministicUuid('message', `${t.code}:initial`),
              workspaceId,
              ticketId: created.id,
              type: 'INBOUND',
              body: t.initialInbound.body,
              receivedAt: reportedAt,
            },
          });
        });
        codeMap[t.code] = ticketId;
      } else {
        codeMap[t.code] = existing.id;
      }
    }

    return codeMap;
  } finally {
    await prisma.$disconnect();
  }
}

const isCli =
  process.argv[1] &&
  path.resolve(process.argv[1]).endsWith(path.join('prisma', 'seed.ts'));

if (isCli) {
  const reset = process.argv.includes('--reset');
  runSeed({ reset })
    .then((mapping) => {
      console.log(
        JSON.stringify(
          {
            event: 'seed.completed',
            reset,
            mappedCount: Object.keys(mapping).length,
            mapping,
          },
          null,
          2,
        ),
      );
    })
    .catch((err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    });
}

