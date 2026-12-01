# Test Summary — M1 + M2 + M3 (RUN-2026-12-01-M3)

## Scope và môi trường

- **Phạm vi kiểm thử đến M3:**
  - **M1 (`R01`–`R06` Core Desk):** Auth/Session/CSRF/Rate limit, Workspace & Role isolation, Ticket CRUD + tie-break cursor pagination, State transition + optimistic locking, Internal note / Inbound, Order linking + deterministic 48h/7d policy window rules.
  - **M2 (`R11`, `R13` Audit):** Manual draft, revision, SHA-256 approval hash, dynamic `isStale`, chỉnh sửa sau duyệt xóa approval, idempotent simulated send (DB-only `OUTBOUND`, không gửi email thật), concurrency 2 key khác nhau / cùng key, và workspace-scoped audit trail (`/audit`, `/api/v1/audit-events`).
  - **M3 (`TC-007`, `TC-021`, `R07`–`R10`, `R12` Knowledge + Outbox + Mock AI):** Upload `.txt`/`.md`/text `.pdf` (giới hạn 5 MiB & 50 trang, chặn magic byte giả/traversal/empty/PDF scan), `DocumentVersion`/`Chunk`/`READY` vs `PUBLISHED`, atomic publish + OCC + archive giữ lịch sử citation, Outbox dispatcher + BullMQ worker + crash idempotency + retry giới hạn 3 lần + no-retry cho `401`/`INVALID_MODEL_OUTPUT`, Mock AI structured output + citation verification + loại trừ `INTERNAL_NOTE` và email PII khỏi prompt, Web UI `/knowledge` & modal xem nguồn trích dẫn.
- **Loại trừ (thuộc M4–M5):** Live LLM API (`AI_PROVIDER_MODE=live`), budget exhaustion `TC-053` với cấu hình live pricing/quota, Metrics (`TC-057`), Playwright UI automation & Accessibility (`R14`–`R15`), AI Evaluation trên tập dev/eval (`R16`).
- **Môi trường:** Local Windows (Node `v20.19.4`, npm `11.4.2`), Docker `pgvector/pgvector:0.8.7-pg17` + `redis:7.4-alpine`, seed từ `supportdesk-ai-plan/fixtures/seed-scenarios.json` (`synthetic=true`), provider mode: **`AI_PROVIDER_MODE=mock`** (NO-KEY CI).
- **Ngày thực hiện:** `2026-12-01`.
- **Chi tiết từng run:**
  - M1: [RUN-2026-12-01-M1](test-runs/RUN-2026-12-01-M1/TEST_EXECUTION.md)
  - M2: [RUN-2026-12-01-M2](test-runs/RUN-2026-12-01-M2/TEST_EXECUTION.md)
  - M3: [RUN-2026-12-01-M3](test-runs/RUN-2026-12-01-M3/TEST_EXECUTION.md)
  - Checklist 2 tab cho manual browser: [M2_TWO_TAB_CONCURRENCY_CHECKLIST.md](checklists/M2_TWO_TAB_CONCURRENCY_CHECKLIST.md)

## Kết quả

### 1. Theo bộ `MANUAL_TEST_CASES.csv` (66 cases toàn dự án)
- **Planned (toàn dự án):** `66`
- **Planned trong phạm vi M1 + M2 + M3 (`TC-001..052`, `TC-054..056`):** `55`
- **Executed:** `55`
- **PASS:** `55`; **FAIL:** `0`; **BLOCKED:** `0` (trong phạm vi M1–M3 no-key CI); **NOT_RUN:** `11` (`TC-053` live budget exhaustion, `TC-057..066` thuộc M4–M5)
- **Execution coverage:** `55 / 55` (`100%`) trong phạm vi M1+M2+M3; `55 / 66` (`83.3%`) trên toàn bộ danh mục MVP
- **Pass rate (trên số case đã thực thi):** `55 / 55` (`100%`)

### 2. Bộ kiểm thử tự động & static/build gates (M3 no-key CI)
- **Unit & HTTP contract (`npm test`):** `5` files, `24 / 24` PASS (`domain-contracts` 4, `m1-rules-and-transitions` 7, `m2-draft-logic` 4, `health` 4, `m3-ingestion-and-mock` 5).
- **Integration trên PostgreSQL + Redis thật (`npm run test:integration`):** `4` files, `23 / 23` PASS (`readiness` 1, `m1-core-desk` 11, `m2-review-workflow` 7, `m3-knowledge-and-mock-ai` 4 — gồm BullMQ Queue/Worker thật, mô phỏng Redis outage/crash, và regression `DEF-M3-004`/`DEF-M3-005` chạy ngay cả khi `dev:worker` đang chạy nền).
- **Live Next.js Proxy E2E (`http://localhost:3000` → `:4000` + live `dev:worker`):** **PASS** (SSR `200` `/login`, `/tickets`, `/knowledge`, `/audit`; upload `.md` qua proxy `202` → live worker `READY` → `activeVersionId === null` → Publish `kbRevision=2` → AI generation `SUCCEEDED` với citation thật → Approve → Send `201 SENT`; `AGENT_A` upload `403`).
- **Static & Build gates:** `npm run lint` (`0` errors, `0` warnings), `npm run typecheck` (`7/7` workspaces PASS), `npm run build` (PASS, gồm route Next.js `/knowledge`), `npm run db:reset` (PASS, 21 symbolic codes), `npx tsx apps/worker/src/index.ts --check-once` (PASS).
- **Flakiness / Retry:** `0` retry, `0` test bị skip.
- **AI eval thật:** `NOT_RUN` (M3 dùng Mock AI deterministic; không dùng mock để đánh giá chất lượng AI thật).

## Defects đã phát hiện & xử lý trong M3

| Bug / Issue | Severity | Trạng thái | Ảnh hưởng | Quyết định |
|---|---|---|---|---|
| `apps/api` và `apps/worker` phân giải `STORAGE_LOCAL_DIR=./storage/documents` trong `.env` theo `cwd` riêng (`apps/api/storage` vs `apps/worker/storage`) | Major (`DEF-M3-004`) | FIXED | Upload thật qua UI (`prompt.txt`) bị Worker báo `FAILED` (`INGESTION_FAILED` / `ENOENT`) | Neo đường dẫn tương đối trong `LocalPrivateStorage` về gốc monorepo (`findMonorepoRoot`) + thêm unit & integration regression test; retest PASS (`24/24` unit, `23/23` integration) |
| `TC-054` bị `dev:worker` đang chạy nền trên cùng Redis tranh job BullMQ (`Received: FAILED`) | Major (`DEF-M3-005`) | FIXED | Chạy `test:integration` song song với `dev:worker` gây fail giả ở `TC-054` | Hỗ trợ queue `prefix` riêng cho `OutboxDispatcher` + cô lập `TC-054` bằng prefix `supportdesk_test_*` + dọn queue; retest PASS khi `dev:worker` vẫn bật |
| `sanitizeDisplayFilename` chưa lọc `\r`/`\n` | Minor | FIXED | Nguy cơ CRLF trong header `Content-Disposition` | Lọc `[\0\r\n<>:"|?*]` trong `sanitizeDisplayFilename` |
| `DraftGenerationProvider` vs `MockAiProvider` + `OutboxDispatcher` test Redis-down mô phỏng chưa ngắt cổng | Minor (Test harness) | FIXED | `downRedis` tự nối vào Redis thật thay vì mô phỏng outage | Dùng cổng đóng `127.0.0.1:6399` + `enableOfflineQueue: false` để test chứng minh `dispatchedAt: null` rồi phục hồi |

## Khuyến nghị release

**CONDITIONAL GO (đối với Milestone M3 Knowledge + Mock AI) / NO-GO cho production release:** Toàn bộ luồng upload/chunking/PDF limits, `READY` vs `PUBLISHED`, atomic publish/archive, outbox resilience, BullMQ worker crash idempotency, retry bounds, và Mock AI contract + PII isolation đều đạt 100% gate no-key CI trên PostgreSQL (`pgvector`) + Redis thật (`24/24` unit + `23/23` integration PASS). Mọi đánh giá chất lượng AI thật và Playwright E2E/Accessibility vẫn chưa chạy và thuộc phạm vi M4–M5.
