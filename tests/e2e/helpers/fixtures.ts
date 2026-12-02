import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';
import {
  LocalPrivateStorage,
  MockEmbeddingProvider,
  buildStorageKey,
  computeContentHash,
} from '@supportdesk/ai';
import {
  KnowledgeRepository,
  createPrismaClient,
} from '@supportdesk/db';
import { hashPassword } from '@supportdesk/domain';
import { processIngestionRun } from '../../../apps/worker/src/processors.js';

const databaseUrl =
  process.env.DATABASE_URL ??
  'postgresql://supportdesk:supportdesk@localhost:5432/supportdesk?schema=public';

export const E2E_PASSWORD = 'e2e-test-password-123';

export interface IsolatedWorkspaceFixture {
  suffix: string;
  workspaceId: string;
  workspaceCode: string;
  adminEmail: string;
  agentEmail: string;
  agent2Email: string;
  customerId: string;
  order48hId: string;
  order48hCode: string;
  cleanup: () => Promise<void>;
}

export async function createIsolatedFixture(options: {
  withPublishedPolicy?: boolean;
} = {}): Promise<IsolatedWorkspaceFixture> {
  const prisma = createPrismaClient(databaseUrl);
  const suffix = crypto.randomUUID().slice(0, 8);
  const passwordHash = await hashPassword(E2E_PASSWORD);
  const workspaceCode = `WS-E2E-${suffix}`;
  const adminEmail = `admin-${suffix}@supportdesk.invalid`;
  const agentEmail = `agent-${suffix}@supportdesk.invalid`;
  const agent2Email = `agent2-${suffix}@supportdesk.invalid`;
  let tempStorageDir: string | null = null;

  try {
    const workspace = await prisma.workspace.create({
      data: {
        code: workspaceCode,
        name: `E2E Workspace ${suffix}`,
        kbRevision: 1,
        dailyTokenBudget: 100000,
      },
    });

    const [admin, agent, agent2] = await Promise.all([
      prisma.user.create({
        data: { email: adminEmail, displayName: `Admin ${suffix}`, passwordHash, isActive: true },
      }),
      prisma.user.create({
        data: { email: agentEmail, displayName: `Agent ${suffix}`, passwordHash, isActive: true },
      }),
      prisma.user.create({
        data: { email: agent2Email, displayName: `Agent2 ${suffix}`, passwordHash, isActive: true },
      }),
    ]);

    await prisma.membership.createMany({
      data: [
        { workspaceId: workspace.id, userId: admin.id, role: 'ADMIN' },
        { workspaceId: workspace.id, userId: agent.id, role: 'AGENT' },
        { workspaceId: workspace.id, userId: agent2.id, role: 'AGENT' },
      ],
    });

    const customer = await prisma.customer.create({
      data: {
        workspaceId: workspace.id,
        code: `C-E2E-${suffix}`,
        displayName: `Khách E2E ${suffix}`,
        syntheticEmail: `customer-${suffix}@customer.invalid`,
      },
    });

    const order48hCode = `O-E2E-${suffix}`;
    const order48h = await prisma.order.create({
      data: {
        workspaceId: workspace.id,
        customerId: customer.id,
        code: order48hCode,
        status: 'DELIVERED',
        deliveredAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
        version: 1,
        currency: 'VND',
        items: {
          create: [
            {
              sku: 'SKU-CUP',
              name: 'Cốc mẫu E2E',
              quantity: 3,
              unitPriceMinor: 25000,
            },
          ],
        },
      },
    });

    if (options.withPublishedPolicy) {
      tempStorageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'supportdesk-e2e-doc-'));
      const storage = new LocalPrivateStorage(tempStorageDir);
      const knowledgeRepo = new KnowledgeRepository(prisma);
      const policyBytes = Buffer.from(
        [
          '# P01 Chính sách giao thiếu hàng (48h)',
          'Khách thông báo giao thiếu hàng hoặc hàng bị hỏng trong vòng 48 giờ kể từ thời điểm đơn được ghi nhận đã giao. Thời điểm đúng 48 giờ vẫn trong hạn.',
          '',
          '# P02 Dữ kiện thiếu hàng',
          'Cần mã đơn, mã mặt hàng bị thiếu và số lượng thực nhận. Nếu chưa đủ, nhân viên hỏi bổ sung.',
        ].join('\n'),
        'utf8',
      );
      const docId = crypto.randomUUID();
      const versionId = crypto.randomUUID();
      const fileKey = buildStorageKey(workspace.id, docId, versionId);
      await storage.putObject(fileKey, policyBytes);

      const uploadRes = await knowledgeRepo.createDocumentUpload(
        workspace.id,
        admin.id,
        {
          title: `Policy E2E ${suffix}`,
          originalFilename: `policy-${suffix}.md`,
          mimeType: 'text/markdown',
          sizeBytes: policyBytes.length,
          contentHash: computeContentHash(policyBytes),
          kind: 'md',
          versionId,
          documentIdToCreate: docId,
          fileKey,
        },
        `e2e-seed-${suffix}`,
      );

      const ingRes = await processIngestionRun({
        prisma,
        storage,
        ingestionRunId: uploadRes.ingestionRunId,
        clock: { now: () => new Date() },
        embeddingProvider: new MockEmbeddingProvider(),
      });
      if (ingRes.status !== 'SUCCEEDED') {
        throw new Error(`E2E policy ingestion failed: ${ingRes.errorCode}`);
      }

      await knowledgeRepo.publishDocumentVersion(
        workspace.id,
        admin.id,
        'ADMIN',
        uploadRes.documentId,
        { versionId: uploadRes.versionId, expectedKbRevision: 1 },
        `e2e-publish-${suffix}`,
      );
    }

    return {
      suffix,
      workspaceId: workspace.id,
      workspaceCode,
      adminEmail,
      agentEmail,
      agent2Email,
      customerId: customer.id,
      order48hId: order48h.id,
      order48hCode,
      cleanup: async () => {
        const cleanupPrisma = createPrismaClient(databaseUrl);
        try {
          await cleanupPrisma.workspace.deleteMany({ where: { id: workspace.id } });
          await cleanupPrisma.user.deleteMany({
            where: { id: { in: [admin.id, agent.id, agent2.id] } },
          });
        } finally {
          await cleanupPrisma.$disconnect();
          if (tempStorageDir) {
            await fs.rm(tempStorageDir, { recursive: true, force: true }).catch(() => {});
          }
        }
      },
    };
  } finally {
    await prisma.$disconnect();
  }
}

export async function loginViaUi(page: Page, email: string, password = E2E_PASSWORD): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Mật khẩu').fill(password);
  await page.getByRole('button', { name: 'Đăng nhập' }).click();
  await expect(page).toHaveURL(/\/tickets$/);
}

export async function createTicketViaUi(
  page: Page,
  input: { subject: string; body: string; language?: 'vi' | 'en' },
): Promise<string> {
  await page.getByRole('button', { name: 'Tạo ticket mới' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Khách hàng')).not.toHaveValue('');
  await dialog.getByLabel(/Tiêu đề/).fill(input.subject);
  await dialog.getByLabel('Nội dung tin nhắn đầu của khách').fill(input.body);
  if (input.language) {
    await dialog.getByLabel('Ngôn ngữ phản hồi').selectOption(input.language);
  }
  const createBtn = dialog.getByRole('button', { name: 'Tạo ticket' });
  await expect(createBtn).toBeEnabled();
  await createBtn.click();
  await expect(page).toHaveURL(/\/tickets\/[0-9a-f-]+$/i);
  await expect(page.getByRole('heading', { name: input.subject })).toBeVisible();
  return page.url().split('/').pop()!;
}

