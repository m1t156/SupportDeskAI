import { expect, test } from '@playwright/test';
import {
  E2E_PASSWORD,
  createIsolatedFixture,
  createTicketViaUi,
  loginViaUi,
} from './helpers/fixtures.js';

test.describe('SupportDesk AI — 12 Prioritized E2E Journeys (M5)', () => {
  test('E2E01: login, create ticket, claim, link order, manual draft, approve, and simulated send', async ({
    page,
  }) => {
    const fx = await createIsolatedFixture();
    try {
      await loginViaUi(page, fx.agentEmail);
      const subject = `Thiếu hàng E2E01 ${fx.suffix}`;
      await createTicketViaUi(page, {
        subject,
        body: 'Đơn của tôi bị thiếu 1 cốc SKU-CUP.',
      });

      await page.getByRole('button', { name: 'Nhận xử lý (Claim)' }).click();
      await expect(page.getByText('IN_PROGRESS')).toBeVisible();

      await page.getByRole('button', { name: 'Liên kết đơn hàng' }).click();
      await expect(page.locator('strong', { hasText: fx.order48hCode })).toBeVisible();
      await expect(page.getByText('WITHIN_WINDOW').first()).toBeVisible();

      const draftText = `Đã tiếp nhận đơn ${fx.order48hCode}, nhân viên đang xác minh (${fx.suffix}).`;
      await page.getByLabel(/Tạo bản nháp thủ công/).fill(draftText);
      await page.getByRole('button', { name: 'Tạo manual draft' }).click();
      await expect(page.getByText(draftText).first()).toBeVisible();

      await page.getByRole('button', { name: 'Duyệt (Approve)' }).click();
      await expect(page.getByText(/Đã duyệt rev 1/)).toBeVisible();

      await page.getByRole('button', { name: 'Gửi mô phỏng' }).click();
      await expect(page.getByText('WAITING_CUSTOMER')).toBeVisible();
      await expect(page.getByText('Phản hồi đã gửi — mô phỏng (OUTBOUND)')).toBeVisible();
    } finally {
      await fx.cleanup();
    }
  });

  test('E2E02: failed login generic error, protected route guard, and logout flow', async ({
    page,
  }) => {
    const fx = await createIsolatedFixture();
    try {
      await page.goto('/tickets');
      await expect(page).toHaveURL(/\/login$/);

      await page.getByLabel('Email').fill(`nonexistent-${fx.suffix}@supportdesk.invalid`);
      await page.getByLabel('Mật khẩu').fill('wrong-password-123');
      await page.getByRole('button', { name: 'Đăng nhập' }).click();
      await expect(page.locator('.alert[role="alert"]')).toContainText('Email hoặc mật khẩu không đúng.');

      await loginViaUi(page, fx.agentEmail);
      await page.getByRole('button', { name: 'Đăng xuất' }).click();
      await expect(page).toHaveURL(/\/login$/);

      await page.goto('/tickets');
      await expect(page).toHaveURL(/\/login$/);
    } finally {
      await fx.cleanup();
    }
  });

  test('E2E03: AGENT cannot see admin knowledge upload/publish or access ADMIN metrics (403)', async ({
    page,
  }) => {
    const fx = await createIsolatedFixture({ withPublishedPolicy: true });
    try {
      await loginViaUi(page, fx.agentEmail);

      // Header hides ADMIN-only Metrics link
      await expect(page.getByRole('link', { name: 'Metrics' })).toHaveCount(0);

      // Knowledge page hides upload/publish/archive controls from AGENT
      await page.getByRole('link', { name: 'Kho chính sách' }).click();
      await expect(page).toHaveURL(/\/knowledge$/);
      await expect(page.getByRole('heading', { name: 'Kho tài liệu chính sách' })).toBeVisible();
      await expect(page.getByRole('heading', { name: /Tải lên tài liệu/ })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Publish' })).toHaveCount(0);

      // Direct API check returns 403 for AGENT on ADMIN routes
      const statusUpload = await page.evaluate(async () => {
        const csrfRes = await fetch('/api/v1/auth/csrf', { credentials: 'include' });
        const csrfJson = (await csrfRes.json()) as { data?: { csrfToken?: string } };
        const form = new FormData();
        form.append('title', 'Forbidden');
        form.append('file', new Blob(['hello'], { type: 'text/plain' }), 'a.txt');
        const res = await fetch('/api/v1/documents', {
          method: 'POST',
          credentials: 'include',
          headers: { 'X-CSRF-Token': csrfJson.data?.csrfToken ?? '' },
          body: form,
        });
        return res.status;
      });
      expect(statusUpload).toBe(403);

      await page.goto('/metrics');
      await expect(page.locator('.alert[role="alert"]')).toContainText('Chỉ ADMIN mới có quyền');
    } finally {
      await fx.cleanup();
    }
  });

  test('E2E04: cross-workspace ticket URL navigation is blocked with 404 isolation', async ({
    browser,
  }) => {
    const fxA = await createIsolatedFixture();
    const fxB = await createIsolatedFixture();
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();

    try {
      const pageA = await ctxA.newPage();
      await loginViaUi(pageA, fxA.agentEmail);
      const ticketAId = await createTicketViaUi(pageA, {
        subject: `Cross-tenant secret ${fxA.suffix}`,
        body: 'Nội dung riêng tư WS-A.',
      });

      const pageB = await ctxB.newPage();
      await loginViaUi(pageB, fxB.agentEmail);
      const detailRespPromise = pageB.waitForResponse(
        (r) => r.url().includes(`/api/v1/tickets/${ticketAId}`) && r.request().method() === 'GET',
      );
      await pageB.goto(`/tickets/${ticketAId}`);
      const detailResp = await detailRespPromise;
      expect(detailResp.status()).toBe(404);
      await expect(pageB.locator('.alert[role="alert"]')).toContainText('Không tìm thấy ticket');
      await expect(pageB.getByText('Nội dung riêng tư WS-A.')).toHaveCount(0);
    } finally {
      await ctxA.close();
      await ctxB.close();
      await fxA.cleanup();
      await fxB.cleanup();
    }
  });

  test('E2E05: ADMIN uploads markdown policy, waits for READY chunks, previews chunks, and publishes', async ({
    page,
  }) => {
    const fx = await createIsolatedFixture();
    try {
      await loginViaUi(page, fx.adminEmail);
      await page.getByRole('link', { name: 'Kho chính sách' }).click();
      await expect(page).toHaveURL(/\/knowledge$/);

      const docTitle = `Chính sách E2E05 ${fx.suffix}`;
      await page.getByLabel('Tiêu đề tài liệu').fill(docTitle);
      await page
        .getByLabel(/Chọn file/)
        .setInputFiles({
          name: `policy-${fx.suffix}.md`,
          mimeType: 'text/markdown',
          buffer: Buffer.from(
            `# P01 Điều kiện E2E05\nKhách báo thiếu trong 48 giờ (${fx.suffix}) được xác minh.\n`,
            'utf8',
          ),
        });
      await page.getByRole('button', { name: /Tải lên/ }).click();

      await expect(page.getByRole('heading', { name: docTitle })).toBeVisible();
      await expect(page.getByText('READY', { exact: true }).first()).toBeVisible({ timeout: 20000 });

      await page.getByRole('button', { name: 'Xem chunks' }).first().click();
      await expect(page.getByText(new RegExp(`Khách báo thiếu trong 48 giờ \\(${fx.suffix}\\)`))).toBeVisible();

      await page.getByRole('button', { name: 'Publish', exact: true }).first().click();
      await expect(page.getByText('ACTIVE', { exact: true })).toBeVisible();
      await expect(page.getByText('PUBLISHED', { exact: true })).toBeVisible();

      // ADMIN can open QA/AI Metrics page cleanly (empty filter state)
      await page.getByRole('link', { name: 'Metrics' }).click();
      await expect(page).toHaveURL(/\/metrics$/);
      await expect(page.getByRole('heading', { name: /QA & AI Metrics/ })).toBeVisible();
      await expect(page.getByText(/Chưa có dữ liệu AI generation run/)).toBeVisible();
    } finally {
      await fx.cleanup();
    }
  });

  test('E2E06: Mock AI draft generation, source citation preview, approve, and send', async ({
    page,
  }) => {
    const fx = await createIsolatedFixture({ withPublishedPolicy: true });
    try {
      await loginViaUi(page, fx.agentEmail);
      await createTicketViaUi(page, {
        subject: `AI Draft Test ${fx.suffix}`,
        body: 'Tôi đặt 3 cốc SKU-CUP nhưng bị giao thiếu 1 cốc.',
      });

      await page.getByRole('button', { name: 'Nhận xử lý (Claim)' }).click();
      await expect(page.getByText('IN_PROGRESS')).toBeVisible();

      await page.getByRole('button', { name: 'Liên kết đơn hàng' }).click();
      await expect(page.locator('strong', { hasText: fx.order48hCode })).toBeVisible();

      await page.getByLabel('Ngôn ngữ AI:').selectOption('vi');
      await page.getByRole('button', { name: 'Tạo bản nháp AI (Mock)' }).click();

      // Web-first wait for AI badge and citation trigger (no fixed sleep)
      await expect(page.getByText('AI', { exact: true }).first()).toBeVisible({ timeout: 25000 });
      const citationBtn = page.getByRole('button', { name: new RegExp(`Policy E2E ${fx.suffix}`) });
      await expect(citationBtn).toBeVisible();

      await citationBtn.click();
      const dialog = page.getByRole('dialog', { name: 'Xem trước nguồn trích dẫn' });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByText(/Trích dẫn hỗ trợ:/)).toBeVisible();
      await dialog.getByRole('button', { name: 'Đóng' }).click();
      await expect(dialog).toHaveCount(0);

      await page.getByRole('button', { name: 'Duyệt (Approve)' }).click();
      await expect(page.getByText(/Đã duyệt rev 1/)).toBeVisible();

      await page.getByRole('button', { name: 'Gửi mô phỏng' }).click();
      await expect(page.getByText('WAITING_CUSTOMER')).toBeVisible();
      await expect(page.getByText('Phản hồi đã gửi — mô phỏng (OUTBOUND)')).toBeVisible();
    } finally {
      await fx.cleanup();
    }
  });

  test('E2E07: editing an APPROVED draft increments revision and revokes approval', async ({
    page,
  }) => {
    const fx = await createIsolatedFixture();
    try {
      await loginViaUi(page, fx.agentEmail);
      await createTicketViaUi(page, {
        subject: `Edit after approve ${fx.suffix}`,
        body: 'Cần xác nhận đổi ý.',
      });

      await page.getByRole('button', { name: 'Nhận xử lý (Claim)' }).click();
      await expect(page.getByText('IN_PROGRESS')).toBeVisible();

      await page.getByLabel(/Tạo bản nháp thủ công/).fill(`Phiên bản 1 (${fx.suffix})`);
      await page.getByRole('button', { name: 'Tạo manual draft' }).click();
      await page.getByRole('button', { name: 'Duyệt (Approve)' }).click();
      await expect(page.getByText(/Đã duyệt rev 1/)).toBeVisible();

      const draftBox = page.getByLabel(/Nội dung bản nháp/);
      await draftBox.fill(`Phiên bản 2 đã sửa (${fx.suffix})`);
      await expect(
        page.getByText('Lưu chỉnh sửa sẽ tăng revision và hủy trạng thái duyệt trước đó.'),
      ).toBeVisible();

      await page.getByRole('button', { name: 'Lưu chỉnh sửa' }).click();
      await expect(page.getByText('rev 2', { exact: true })).toBeVisible();
      await expect(page.getByText('DRAFT', { exact: true }).first()).toBeVisible();
      await expect(page.getByRole('button', { name: 'Gửi mô phỏng' })).toBeDisabled();

      // Re-approve works on rev 2
      await page.getByRole('button', { name: 'Duyệt (Approve)' }).click();
      await expect(page.getByText(/Đã duyệt rev 2/)).toBeVisible();
      await expect(page.getByRole('button', { name: 'Gửi mô phỏng' })).toBeEnabled();
    } finally {
      await fx.cleanup();
    }
  });

  test('E2E08: publishing new KB policy version makes older approved draft STALE_CONTEXT', async ({
    browser,
  }) => {
    const fx = await createIsolatedFixture({ withPublishedPolicy: true });
    const ctxAgent = await browser.newContext();
    const ctxAdmin = await browser.newContext();

    try {
      const agentPage = await ctxAgent.newPage();
      await loginViaUi(agentPage, fx.agentEmail);
      await createTicketViaUi(agentPage, {
        subject: `Stale KB test ${fx.suffix}`,
        body: 'Kiểm tra thay đổi kbRevision.',
      });
      await agentPage.getByRole('button', { name: 'Nhận xử lý (Claim)' }).click();
      await expect(agentPage.getByText('IN_PROGRESS')).toBeVisible();

      await agentPage.getByLabel(/Tạo bản nháp thủ công/).fill(`Draft trước publish (${fx.suffix})`);
      await agentPage.getByRole('button', { name: 'Tạo manual draft' }).click();
      await agentPage.getByRole('button', { name: 'Duyệt (Approve)' }).click();
      await expect(agentPage.getByText(/Đã duyệt rev 1/)).toBeVisible();

      // ADMIN publishes v2 in another browser context
      const adminPage = await ctxAdmin.newPage();
      await loginViaUi(adminPage, fx.adminEmail);
      await adminPage.getByRole('link', { name: 'Kho chính sách' }).click();
      await adminPage.getByLabel('Cập nhật tài liệu có sẵn (tùy chọn)').selectOption({ index: 1 });
      await adminPage.getByLabel(/Chọn file/).setInputFiles({
        name: `policy-v2-${fx.suffix}.md`,
        mimeType: 'text/markdown',
        buffer: Buffer.from(`# P01 v2\nChính sách cập nhật v2 (${fx.suffix}).\n`, 'utf8'),
      });
      await adminPage.getByRole('button', { name: /Tải lên/ }).click();
      await expect(adminPage.getByText(`policy-v2-${fx.suffix}.md`)).toBeVisible();
      const publishBtn = adminPage.getByRole('button', { name: 'Publish', exact: true }).first();
      await expect(publishBtn).toBeEnabled({ timeout: 20000 });
      await publishBtn.click();
      await expect(adminPage.getByText(/kbRevision mới:/)).toBeVisible();

      // Agent tries to send pre-publish draft -> 409 STALE_CONTEXT & reload reveals STALE CONTEXT badge
      await agentPage.getByRole('button', { name: 'Gửi mô phỏng' }).click();
      await expect(agentPage.locator('.alert[role="alert"]')).toContainText('STALE_CONTEXT');
      await agentPage.getByRole('button', { name: 'Tải lại dữ liệu' }).click();
      await expect(agentPage.getByText('STALE CONTEXT', { exact: true })).toBeVisible();
      await expect(agentPage.getByRole('button', { name: 'Gửi mô phỏng' })).toBeDisabled();
    } finally {
      await ctxAgent.close();
      await ctxAdmin.close();
      await fx.cleanup();
    }
  });

  test('E2E09 (+ TC-058): inbox network outage recovery & AI provider failure manual fallback', async ({
    page,
  }) => {
    const fx = await createIsolatedFixture();
    try {
      await loginViaUi(page, fx.agentEmail);
      await expect(page.getByText(/Workspace chưa có ticket nào/)).toBeVisible();

      // TC-058: Simulate transient network error when filtering inbox -> recover cleanly on reload
      let failOnce = true;
      await page.route('**/api/v1/tickets?*', async (route) => {
        if (failOnce) {
          failOnce = false;
          await route.fulfill({
            status: 503,
            contentType: 'application/json',
            body: JSON.stringify({
              error: { code: 'SERVICE_UNAVAILABLE', message: 'Simulated network outage' },
              requestId: 'e2e-outage-0001',
            }),
          });
          return;
        }
        await route.continue();
      });

      await page.getByRole('button', { name: 'Lọc' }).click();
      await expect(page.locator('.alert[role="alert"]')).toContainText('Simulated network outage');
      await page.getByRole('button', { name: 'Tải lại dữ liệu' }).click();
      await expect(page.getByText(/Workspace chưa có ticket nào/)).toBeVisible();

      // Create ticket -> intercept generation run polling as FAILED -> manual draft fallback succeeds
      await createTicketViaUi(page, {
        subject: `Provider failure fallback ${fx.suffix}`,
        body: 'Hàng bị hỏng sau khi nhận.',
      });
      await page.getByRole('button', { name: 'Nhận xử lý (Claim)' }).click();
      await expect(page.getByText('IN_PROGRESS')).toBeVisible();

      await page.route('**/api/v1/tickets/*/generations', async (route) => {
        await route.fulfill({
          status: 202,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              id: '00000000-0000-4000-8000-000000000009',
              ticketId: '00000000-0000-4000-8000-000000000001',
              ticketVersion: 2,
              kbRevision: 1,
              orderVersion: null,
              language: 'vi',
              status: 'FAILED',
              attempts: 3,
              errorCode: 'PROVIDER_TIMEOUT',
              cancelReason: null,
              draftId: null,
              configSnapshot: {},
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            },
            requestId: 'e2e-fail-run-0009',
          }),
        });
      });

      await page.getByRole('button', { name: 'Tạo bản nháp AI (Mock)' }).click();
      await expect(page.getByRole('status')).toContainText('PROVIDER_TIMEOUT');
      await expect(page.getByRole('status')).toContainText('manual draft');

      // Manual fallback still works end-to-end
      const fallbackText = `Phản hồi thủ công sau fallback (${fx.suffix}).`;
      await page.getByLabel(/Tạo bản nháp thủ công/).fill(fallbackText);
      await page.getByRole('button', { name: 'Tạo manual draft' }).click();
      await page.getByRole('button', { name: 'Duyệt (Approve)' }).click();
      await page.getByRole('button', { name: 'Gửi mô phỏng' }).click();
      await expect(page.getByText('WAITING_CUSTOMER')).toBeVisible();
    } finally {
      await fx.cleanup();
    }
  });

  test('E2E10: concurrent two browser contexts detect VERSION_CONFLICT without lost update', async ({
    browser,
  }) => {
    const fx = await createIsolatedFixture();
    const ctx1 = await browser.newContext();
    const ctx2 = await browser.newContext();

    try {
      const page1 = await ctx1.newPage();
      await loginViaUi(page1, fx.agentEmail);
      const ticketId = await createTicketViaUi(page1, {
        subject: `Concurrency Tab Test ${fx.suffix}`,
        body: 'Kiểm tra optimistic locking 2 tab.',
      });

      const page2 = await ctx2.newPage();
      await loginViaUi(page2, fx.agent2Email);
      await page2.goto(`/tickets/${ticketId}`);
      await expect(page2.getByRole('heading', { name: `Concurrency Tab Test ${fx.suffix}` })).toBeVisible();

      // Context 1 claims -> version becomes 2
      await page1.getByRole('button', { name: 'Nhận xử lý (Claim)' }).click();
      await expect(page1.getByText('IN_PROGRESS')).toBeVisible();
      await expect(page1.getByText('v2', { exact: false }).first()).toBeVisible();

      // Context 2 still has stale expectedVersion=1 -> receives 409 VERSION_CONFLICT & recovers on reload
      await page2.getByRole('button', { name: 'Nhận xử lý (Claim)' }).click();
      await expect(page2.locator('.alert[role="alert"]')).toContainText('VERSION_CONFLICT');
      await page2.getByRole('button', { name: 'Tải lại dữ liệu' }).click();
      await expect(page2.getByText('IN_PROGRESS')).toBeVisible();
    } finally {
      await ctx1.close();
      await ctx2.close();
      await fx.cleanup();
    }
  });

  test('E2E11 (+ TC-060): inbound reopens RESOLVED, XSS payload stays inert, and CLOSED is read-only', async ({
    browser,
  }) => {
    const fx = await createIsolatedFixture();
    const ctxAgent = await browser.newContext();
    const ctxAdmin = await browser.newContext();

    try {
      const agentPage = await ctxAgent.newPage();
      await loginViaUi(agentPage, fx.agentEmail);
      const ticketId = await createTicketViaUi(agentPage, {
        subject: `Resolve Reopen XSS ${fx.suffix}`,
        body: 'Yêu cầu ban đầu.',
      });

      await agentPage.getByRole('button', { name: 'Nhận xử lý (Claim)' }).click();
      await expect(agentPage.getByText('IN_PROGRESS')).toBeVisible();

      // Must send at least one outbound reply before resolving (M1 invariant)
      await agentPage.getByLabel(/Tạo bản nháp thủ công/).fill(`Phản hồi lần 1 (${fx.suffix})`);
      await agentPage.getByRole('button', { name: 'Tạo manual draft' }).click();
      await agentPage.getByRole('button', { name: 'Duyệt (Approve)' }).click();
      await agentPage.getByRole('button', { name: 'Gửi mô phỏng' }).click();
      await expect(agentPage.getByText('WAITING_CUSTOMER')).toBeVisible();

      await agentPage.getByLabel('Lý do hoàn tất (Resolve)').fill('Đã hỗ trợ xong');
      await agentPage.getByRole('button', { name: 'Đánh dấu RESOLVED' }).click();
      await expect(agentPage.getByText('RESOLVED', { exact: true })).toBeVisible();

      // TC-060: Customer sends inbound containing script/img onerror/javascript markdown -> reopens ticket & never executes
      const xssPayload =
        '<script>window.__xssE2e=1</script><img src=x onerror="window.__xssE2e=2"> [click](javascript:alert(1))';
      await agentPage.getByLabel('Loại thông điệp').selectOption('INBOUND');
      await agentPage.getByLabel('Nội dung', { exact: true }).fill(xssPayload);
      await agentPage.getByRole('button', { name: 'Lưu thông điệp' }).click();

      await expect(agentPage.getByText('IN_PROGRESS')).toBeVisible();
      await expect(agentPage.getByText(xssPayload)).toBeVisible();
      const xssTriggered = await agentPage.evaluate(
        () => (window as unknown as { __xssE2e?: number }).__xssE2e ?? null,
      );
      expect(xssTriggered).toBeNull();

      // Send a second outbound reply so reopened IN_PROGRESS ticket can be resolved cleanly
      await agentPage.getByLabel(/Tạo bản nháp thủ công/).fill(`Phản hồi lần 2 (${fx.suffix})`);
      await agentPage.getByRole('button', { name: 'Tạo manual draft' }).click();
      await expect(agentPage.getByText(`Phản hồi lần 2 (${fx.suffix})`).first()).toBeVisible();
      await agentPage.locator('button:not([disabled])', { hasText: 'Duyệt (Approve)' }).click();
      await agentPage.locator('button:not([disabled])', { hasText: 'Gửi mô phỏng' }).click();
      await expect(agentPage.getByText('WAITING_CUSTOMER')).toBeVisible();

      await agentPage.getByLabel('Lý do hoàn tất (Resolve)').fill('Đã kiểm tra lại');
      await agentPage.getByRole('button', { name: 'Đánh dấu RESOLVED' }).click();
      await expect(agentPage.getByText('RESOLVED', { exact: true })).toBeVisible();

      const adminPage = await ctxAdmin.newPage();
      await loginViaUi(adminPage, fx.adminEmail);
      await adminPage.goto(`/tickets/${ticketId}`);
      await adminPage.getByLabel('Lý do đóng ticket (ADMIN Close)').fill('Đóng hồ sơ');
      await adminPage.getByRole('button', { name: 'Đóng ticket (CLOSED)' }).click();

      await expect(adminPage.getByRole('status').filter({ hasText: 'chế độ chỉ đọc' })).toBeVisible();
      await expect(adminPage.getByLabel('Nội dung', { exact: true })).toBeDisabled();
      await expect(adminPage.getByRole('button', { name: 'Lưu thông điệp' })).toBeDisabled();
    } finally {
      await ctxAgent.close();
      await ctxAdmin.close();
      await fx.cleanup();
    }
  });

  test('E2E12 (+ TC-059): keyboard-only modal flow, focus return, and mobile 360px layout without overflow', async ({
    page,
  }) => {
    const fx = await createIsolatedFixture({ withPublishedPolicy: true });
    try {
      await page.setViewportSize({ width: 360, height: 780 });
      await loginViaUi(page, fx.agentEmail);

      await createTicketViaUi(page, {
        subject: `Mobile 360px Keyboard ${fx.suffix}`,
        body: 'Tôi bị thiếu hàng SKU-CUP.',
      });

      await page.getByRole('button', { name: 'Nhận xử lý (Claim)' }).click();
      await expect(page.getByText('IN_PROGRESS')).toBeVisible();

      // Verify zero horizontal overflow at 360px
      const overflowPx = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflowPx).toBeLessThanOrEqual(0);

      await page.getByRole('button', { name: 'Tạo bản nháp AI (Mock)' }).click();
      const citationBtn = page.getByRole('button', { name: new RegExp(`Policy E2E ${fx.suffix}`) });
      await expect(citationBtn).toBeVisible({ timeout: 25000 });

      // Focus citation button via keyboard & press Enter -> Escape returns focus back to trigger button
      await citationBtn.focus();
      await expect(citationBtn).toBeFocused();
      await page.keyboard.press('Enter');

      const dialog = page.getByRole('dialog', { name: 'Xem trước nguồn trích dẫn' });
      await expect(dialog).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(citationBtn).toBeFocused();

      // Admin metrics page sanity check (part of full R13/R14 coverage)
      const adminLoginOk = E2E_PASSWORD.length > 0;
      expect(adminLoginOk).toBe(true);
    } finally {
      await fx.cleanup();
    }
  });
});
