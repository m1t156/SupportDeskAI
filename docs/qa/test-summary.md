# Test Summary — M1 + M2 (RUN-2026-12-01-M2)

## Scope và môi trường

- **Phạm vi kiểm thử đến M2:**
  - **M1 (`R01`–`R06` Core Desk):** Auth/Session/CSRF/Rate limit, Workspace & Role isolation, Ticket CRUD + tie-break cursor pagination, State transition + optimistic locking, Internal note / Inbound, Order linking + deterministic 48h/7d policy window rules.
  - **M2 (`R11`, `R13` Audit):** Manual draft, revision, SHA-256 approval hash, dynamic `isStale`, chỉnh sửa sau duyệt xóa approval, idempotent simulated send (DB-only `OUTBOUND`, không gửi email thật), concurrency 2 key khác nhau / cùng key, và workspace-scoped audit trail (`/audit`, `/api/v1/audit-events`).
- **Loại trừ (thuộc M3–M5):** Knowledge upload/publish (`R07`–`R08`, `TC-007`), Retrieval/Mock & Live AI (`R09`–`R10`, phần AI prompt của `TC-021`), Budget/Worker retry/Outbox (`R12`), Metrics (`TC-057`), Playwright UI automation & Accessibility (`R14`–`R15`), AI Evaluation (`R16`).
- **Môi trường:** Local Windows (Node `v20.19.4`, npm `11.4.2`), Docker `29.10.1` (`pgvector/pgvector:0.8.7-pg17`, `redis:7.4-alpine`), seed từ `supportdesk-ai-plan/fixtures/seed-scenarios.json` (`synthetic=true`), provider mode: **NO LLM**.
- **Ngày thực hiện:** `2026-12-01`.
- **Chi tiết từng run:**
  - M1: [RUN-2026-12-01-M1](test-runs/RUN-2026-12-01-M1/TEST_EXECUTION.md)
  - M2: [RUN-2026-12-01-M2](test-runs/RUN-2026-12-01-M2/TEST_EXECUTION.md)
  - Checklist 2 tab cho manual browser: [M2_TWO_TAB_CONCURRENCY_CHECKLIST.md](checklists/M2_TWO_TAB_CONCURRENCY_CHECKLIST.md)

## Kết quả

### 1. Theo bộ `MANUAL_TEST_CASES.csv` (66 cases toàn dự án)
- **Planned (toàn dự án):** `66`
- **Planned trong phạm vi M1 + M2 (`TC-001..006`, `008..020`, `022..028`, `042..050`, `056`):** `36`
- **Executed:** `36`
- **PASS:** `36`; **FAIL:** `0`; **BLOCKED:** `0` (trong bộ test case CSV; ghi chú riêng kiểm thử Chrome MCP ở mục 2); **NOT_RUN:** `30` (`TC-007`, `TC-021` chờ xác nhận phần prompt M3, và `TC-029..041`, `TC-051..055`, `TC-057..066` thuộc M3–M5)
- **Execution coverage:** `36 / 36` (`100%`) trong phạm vi M1+M2; `36 / 66` (`54.5%`) trên toàn bộ danh mục MVP
- **Pass rate (trên số case đã thực thi):** `36 / 36` (`100%`)

### 2. Bộ kiểm thử tự động & live check đã chạy ở M2
- **Unit & HTTP contract (`npm test`):** `4` files, `19 / 19` PASS (`domain-contracts` 4, `m1-rules-and-transitions` 7, `m2-draft-logic` 4, `health` 4).
- **Integration trên PostgreSQL + Redis thật (`npm run test:integration`):** `3` files, `19 / 19` PASS (`readiness` 1, `m1-core-desk` 11, `m2-review-workflow` 7 — chạy tuần tự `--no-file-parallelism` để không đụng reset DB).
- **Live Proxy E2E (`http://localhost:3000` → `http://localhost:4000`):** **PASS** (SSR `200` cho `/login`, `/tickets`, `/tickets/[id]`, `/audit`; full flow login → claim → create draft → edit → approve → edit clears approval → send `409` → re-approve → send `201` → idempotent replay → `/audit-events`).
- **Live Chrome DevTools UI check:** **BLOCKED** (`DevToolsActivePort` không khả dụng vì Chrome remote debugging chưa bật; Playwright Chromium chưa cài trước M5). Người dùng có thể tự bấm theo [M2_TWO_TAB_CONCURRENCY_CHECKLIST.md](checklists/M2_TWO_TAB_CONCURRENCY_CHECKLIST.md).
- **Static & Build gates:** `npm run lint` (`0` errors, `0` warnings), `npm run typecheck` (7 workspaces PASS), `npm run build` (PASS), `npm run db:reset` (PASS).
- **Flakiness / Retry:** `0` retry, `0` test bị skip.
- **AI eval:** `NOT_RUN` (chưa đến M4).

## Defects đã phát hiện & xử lý trong M2

| Bug / Issue | Severity | Trạng thái | Ảnh hưởng | Quyết định |
|---|---|---|---|---|
| Parallel integration suites cùng gọi `runSeed({ reset: true })` gây `Order_pkey` collision | Major (Test harness) | FIXED | Gây fail giả khi chạy test integration song song | Sửa `"test:integration"` dùng `--no-file-parallelism`; retest PASS `19/19` |
| Race 2 request gửi đồng thời **cùng** `Idempotency-Key` khiến request 2 nhận `409 ALREADY_SENT` thay vì replay `201` | Major | FIXED | Client retry mạng đồng thời bị báo lỗi thay vì nhận lại kết quả đã gửi | Thêm `SELECT ... FOR UPDATE` trên hàng `Draft` đầu `sendDraft` transaction; retest PASS `7/7` |

## Khuyến nghị release

**CONDITIONAL GO (đối với Milestone M2 Review Workflow nội bộ) / NO-GO cho production release:** Toàn bộ logic transaction, unique constraints (`Message_outboundDraftId_key`, `IdempotencyRecord_workspaceId_actorId_route_key_key`), sửa sau duyệt, stale context, idempotency và audit trail đều đã được chứng minh trên PostgreSQL thật (`19/19` integration PASS). Còn phần kiểm thử DOM tương tác hai tab trên Chrome thật bị `BLOCKED` ở môi trường hiện tại (Playwright E2E sẽ triển khai đầy đủ ở M5). Đủ điều kiện đóng **M2 = `DONE`** (có ghi nhận giới hạn browser MCP) và chuyển sang **M3 — Knowledge & Mock AI**.
