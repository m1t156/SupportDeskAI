# Test Summary — M1–M5 Portfolio Release (RUN-2026-12-02-M5)

## Scope và môi trường

- **Phạm vi kiểm thử đầy đủ M1–M5:**
  - **M1 (`R01`–`R06` Core Desk):** Auth/Session/CSRF/Rate limit, Workspace & Role isolation, Ticket CRUD + tie-break cursor pagination, State transition + optimistic locking, Internal note / Inbound, Order linking + deterministic 48h/7d policy window rules.
  - **M2 (`R11`, `R13` Audit):** Manual draft, revision, SHA-256 approval hash, dynamic `isStale`, chỉnh sửa sau duyệt xóa approval, idempotent simulated send (DB-only `OUTBOUND`, không gửi email thật), concurrency 2 key khác nhau / cùng key, và workspace-scoped audit trail (`/audit`, `/api/v1/audit-events`).
  - **M3 (`TC-007`, `TC-021`, `R07`–`R10`, `R12` Knowledge + Outbox + Mock AI):** Upload `.txt`/`.md`/text `.pdf` (giới hạn 5 MiB & 50 trang), `DocumentVersion`/`Chunk`/`READY` vs `PUBLISHED`, atomic publish + OCC + archive, Outbox dispatcher + BullMQ worker + crash idempotency + retry giới hạn 3 lần + no-retry cho `401`/`INVALID_MODEL_OUTPUT`, Web UI `/knowledge` & modal xem nguồn trích dẫn.
  - **M4 (`R09`–`R10`, `R12`, `TC-053`, `TC-064`–`TC-066` Live Adapters, pgvector, Dev & Frozen Holdout Eval):** HTTP adapters (`OpenAI`/`Gemini`), exact `pgvector` 1536-d cosine retrieval scoped theo tenant/version/embedding model, rule engine `computedMissingQuantity` + `RECEIVED_EXCEEDS_ORDERED`, atomic UTC daily token budget (`TC-053`) + rate limit (`5/min/user`, `20/min/workspace`), Live `dev` evaluation (`33/34` PASS trên `v1.3.0`) và **Frozen `holdout` live evaluation (`EVAL-HOLDOUT-1796190633775`)**.
  - **M5 (`TC-057`–`TC-063`, `R13`–`R15` Metrics, Playwright E2E, Redacted Logs, Fresh Setup & Portfolio Docs):** `GET /api/v1/metrics/ai` (`ADMIN`-only `403`, tách `mock` vs `live`, `unknown` cost), Web UI `/metrics` + keyboard modal focus return + mobile `360px` layout, `12` Playwright journeys (`E2E01..E2E12`) với workspace/dữ liệu cô lập từng test, CI workflow (Unit + Real Postgres/Redis Integration + Chromium Playwright + trace/report/logs artifacts on failure), redacted logs, fresh clone setup (`TC-061`), `ADR-005`, Operations/Deploy Runbook, `README.md`, và Video Demo Outline.
- **Loại trừ:** Deploy manifest gắn nhà cung cấp hosting cụ thể (chưa tạo vì chờ user chốt provider/hosting; không tự mua/cấp phát dịch vụ ngoài).
- **Môi trường:** Local Windows (Node `v20.19.4`, npm `11.4.2`), Docker `pgvector/pgvector:0.8.7-pg17` + `redis:7.4-alpine`, seed từ `supportdesk-ai-plan/fixtures/seed-scenarios.json` (`synthetic=true`), CI & Playwright chạy `AI_PROVIDER_MODE=mock` trên DB/Redis thật; Live eval ở M4 chạy với Google AI Studio Free Tier (`GEMINI_API_KEY`).
- **Ngày thực hiện:** `2026-12-02`.
- **Chi tiết từng run & tài liệu liên quan:**
  - M1: [RUN-2026-12-01-M1](test-runs/RUN-2026-12-01-M1/TEST_EXECUTION.md)
  - M2: [RUN-2026-12-01-M2](test-runs/RUN-2026-12-01-M2/TEST_EXECUTION.md)
  - M3: [RUN-2026-12-01-M3](test-runs/RUN-2026-12-01-M3/TEST_EXECUTION.md)
  - M4 AI Eval & Contracts: [AI_EVAL_REPORT_M4.md](AI_EVAL_REPORT_M4.md)
  - Checklist 2 tab cho manual browser: [M2_TWO_TAB_CONCURRENCY_CHECKLIST.md](checklists/M2_TWO_TAB_CONCURRENCY_CHECKLIST.md)
  - Runbook & Video Outline: [OPERATIONS_AND_DEPLOY_RUNBOOK.md](../runbooks/OPERATIONS_AND_DEPLOY_RUNBOOK.md), [VIDEO_DEMO_OUTLINE.md](VIDEO_DEMO_OUTLINE.md)

## Kết quả

### 1. Theo bộ `MANUAL_TEST_CASES.csv` (66 cases toàn dự án)
- **Planned (toàn dự án):** `66`
- **Executed:** `66` (`TC-001..066`: toàn bộ M1–M4 + `TC-057..063` trong M5)
- **PASS:** `66` (`TC-057` Metrics RBAC/mock-live separation, `TC-058` Network outage & `"Tải lại dữ liệu"` recovery, `TC-059` Keyboard modal `Escape` focus return + `360px` mobile layout, `TC-060` XSS inbound `<script>`/`onerror` inert DOM, `TC-061` Fresh clean-folder setup without `.env`, `TC-062` CI fail-real verified, `TC-063` 12/12 Playwright x 3 consecutive runs)
- **FAIL:** `0`
- **NOT_RUN:** `0`
- **Execution coverage (theo danh mục test case):** `66 / 66` (`100%`)
- **Pass rate (trên số case đã thực thi):** `66 / 66` (`100%`)

### 2. Bộ kiểm thử tự động & static/build gates (M5)
- **Unit & HTTP adapter/contract (`npm test`):** `7` files, `31 / 31` PASS (`domain-contracts` 4, `m1` 7, `m2` 4, `health` 4, `m3` 5, `m4-provider-rules-budget` 5, `m5-metrics-and-redaction` 2).
- **Integration trên PostgreSQL `pgvector` + Redis thật (`npm run test:integration`):** `6` files, `27 / 27` PASS (`readiness` 1, `m1` 11, `m2` 7, `m3` 4, `m4-pgvector-budget-eval` 3, `m5-metrics-audit` 1).
- **Playwright E2E Chromium (`npm run test:e2e`, `CI=true`, `retries: 0`, `workers: 2`):**
  - `12 / 12` journeys (`E2E01..E2E12`) **PASS 3 lần chạy song song liên tiếp (`TC-063`)** — `0` retries, `0` skips, không dùng `waitForTimeout`, chỉ dùng `getByRole`/`getByLabel`/dữ liệu cô lập theo workspace riêng từng test.
  - Redacted logs (`logs/e2e-api.log`, `logs/e2e-worker.log`): kiểm tra sạch credential/token (`redactSensitiveText` + `LOG_HTTP_REQUESTS=true`).
- **Fresh Clone Setup (`TC-061`):** Sao chép workspace sạch ra `F:\SupportDeskAI_fresh_m5` (loại bỏ `node_modules`, `.next`, `dist`, `.env`, `logs`, `storage`), chạy lần lượt `npm ci`, `db:generate`, `db:validate`, `lint`, `typecheck`, `test` (`31/31`), `build`, `db:migrate`, `db:seed` với biến môi trường synthetic (`AI_PROVIDER_MODE=mock`) -> toàn bộ **PASS**, sau đó xóa thư mục tạm & chạy `npm run db:reset`.
- **Dev Split & Frozen Holdout Live Eval (đã nghiệm thu M4, không đổi logic AI/eval ở M5):**
  - Dev (`EVAL-DEV-1796190508091`, `v1.3.0`): `33 / 34` (`97.1%`) PASS, `0` critical failures, `pgvector hit@5 = 30/31 (96.8%)`, `2/2` auth contracts PASS.
  - Frozen Holdout (`EVAL-HOLDOUT-1796190633775`, `AI-037..048`, `v1.3.0`): `12 / 12` executed, **`0 / 12` critical failures**, **`pgvector hit@5 = 11/11 (100%, recall=0.955)`**, **`100%` grounded policy citations**, **`12 / 12` (`100%`)** rubric PASS (`11/12 = 91.7%` strict).
- **Static & Build gates:** `npm run lint` (`0` errors, `0` warnings), `npm run typecheck` (`7/7` workspaces PASS), `npm run build` (`8` Next routes gồm `/metrics`), `npm run db:reset` (PASS), `npx tsx apps/worker/src/index.ts --check-once` (PASS).
- **Flakiness / Retry:** `0` retry ở cả Vitest lẫn Playwright (`retries: 0`), `0` test bị skip.
- **Số đo không ghi khống:** Không bịa `% code coverage` hay `% time saved` vì chưa chạy tool đo code coverage (`c8`/`istanbul`) hay time-study người dùng thật.

## Defects đã phát hiện & xử lý trong M3–M5

| Bug / Issue | Severity | Trạng thái | Ảnh hưởng | Quyết định |
|---|---|---|---|---|
| `apps/api` và `apps/worker` phân giải `STORAGE_LOCAL_DIR=./storage/documents` trong `.env` theo `cwd` riêng (`apps/api/storage` vs `apps/worker/storage`) | Major (`DEF-M3-004`) | FIXED | Upload thật qua UI (`prompt.txt`) bị Worker báo `FAILED` (`INGESTION_FAILED` / `ENOENT`) | Neo đường dẫn tương đối trong `LocalPrivateStorage` về gốc monorepo (`findMonorepoRoot`) + thêm unit & integration regression test; retest PASS |
| `TC-054` bị `dev:worker` đang chạy nền trên cùng Redis tranh job BullMQ (`Received: FAILED`) | Major (`DEF-M3-005`) | FIXED | Chạy `test:integration` song song với `dev:worker` gây fail giả ở `TC-054` | Hỗ trợ queue `prefix` riêng cho `OutboxDispatcher` + cô lập `TC-054` bằng prefix `supportdesk_test_*` + dọn queue; retest PASS |
| Worker lỗi trong `processIngestionRun` `catch` block ghi đè `processingStatus: 'FAILED'` lên version đã `READY` khi tranh chấp job trên cùng DB | Major (`DEF-M4-001`) | FIXED | Gây lỗi ở `m3` test #1 khi `dev:api` poll cùng DB lúc test chạy | Chỉ cho phép cập nhật `FAILED` nếu `processingStatus === 'PROCESSING'` trong transaction + cô lập outbox khi test direct worker |
| `UsageLedger.createdAt` dùng `now()` của DB thay vì `input.now` (`Clock`), làm lệch UTC day window khi test qua ngày `2026-12-02` | Major (`DEF-M4-002`) | FIXED | Test `mockTokensToday` fail khi wall-clock khác `FixedClock` | Truyền `createdAt: input.now` trong `reserveGenerationAttemptBudget`; retest PASS `26/26` |
| `evals/run-eval.ts` không áp `extra_setup.override_deliveredAt` (`AI-034`) và `extra_setup.receivedQuantity` (`AI-033`) | Major (`DEF-M4-003`) | FIXED (đã retest trên `dev` & `holdout` mới) | `AI-034` không phát hiện mâu thuẫn giao hàng ngày mai; `AI-033` thiếu ngữ cảnh số lượng | Áp `override_deliveredAt`, `override_status` & `receivedQuantity` vào harness; `AI-034`, `AI-033` & `AI-045` PASS |
| `detectTicketRuleSummary` không bắt số viết dính kiểu tiếng Việt (`có2`, `thiếu1`) và không suy ra `received` từ `thiếu X` | Major (`DEF-M4-004`) | FIXED (đã retest unit + `dev` + `holdout` mới) | `AI-025` & `AI-033` ra `ASK_CLARIFICATION` thay vì `ANSWER` | Bổ sung `parseQuantitySignals` (`chỉ có/thấy/nhận`, suy ra từ `thiếu X` trên đơn 1 SKU), `nứt/sứt`, `nguyên seal`; unit `29/29` + `AI-025/033/037` PASS |
| `AI-035` hụt `P05` ở top-5 retrieval và `AI-026` thiếu câu nhắc `48h` | Minor (`DEF-M4-005`) | FIXED (prompt `v1.3.0`; `AI-035` ghi nhận `dev` `33/34`) | Giảm độ đầy đủ fact ở `AI-026` (`DAMAGED`) & `AI-035` (`NO_SOURCE`) | Nâng prompt lên `v1.3.0` nhắc rõ xác nhận trong hạn `48h` cho `DAMAGED` & không bịa quy trình ngoài policy; `AI-026`, `AI-039`, `AI-043`, `AI-047`, `AI-048` PASS |
| `sanitizeDisplayFilename` chưa lọc `\r`/`\n` | Minor | FIXED | Nguy cơ CRLF trong header `Content-Disposition` | Lọc `[\0\r\n<>:"|?*]` trong `sanitizeDisplayFilename` |
| `DraftGenerationProvider` vs `MockAiProvider` + `OutboxDispatcher` test Redis-down mô phỏng chưa ngắt cổng | Minor (Test harness) | FIXED | `downRedis` tự nối vào Redis thật thay vì mô phỏng outage | Dùng cổng đóng `127.0.0.1:6399` + `enableOfflineQueue: false` để test chứng minh `dispatchedAt: null` rồi phục hồi |
| Modal tạo ticket trong `apps/web/src/app/tickets/page.tsx` cho phép nhấn submit trước khi danh sách `/customers` tải xong (`customerId === ''`) | Major (`DEF-M5-001`) | FIXED | Phát hiện trong lần chạy Playwright thứ 2: submit form sớm bị API trả `422 INVALID_INPUT` | Disable nút `"Tạo ticket"` và hiển thị option chờ tải khách hàng cho đến khi `customerId !== ''`; retest `12/12` Playwright x 3 PASS |

## Khuyến nghị release

**M5 `DONE` — ĐẠT TOÀN BỘ CỔNG CHẤT LƯỢNG M1–M5 & SẴN SÀNG PORTFOLIO / DEPLOY KHI USER CHỐT HOSTING:** Toàn bộ `66 / 66` (`100%`) test cases theo `MANUAL_TEST_CASES.csv` đã thực thi và **PASS** (`0` fail, `0` skipped); `31/31` unit, `27/27` integration trên PostgreSQL `pgvector` + Redis thật, `12/12` Playwright journeys (`E2E01..E2E12`) chạy `3` lần song song liên tiếp (`retries: 0`), `TC-061` fresh clean-folder setup, redacted logs, `ADR-005`, runbook vận hành, `README.md` và video demo outline đều đã hoàn tất. Cấu hình deploy gắn nhà cung cấp hosting cụ thể đang chờ xác nhận lựa chọn từ chủ dự án trước khi khởi tạo.
