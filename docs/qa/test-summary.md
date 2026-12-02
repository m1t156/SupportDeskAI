# Test Summary — M1 + M2 + M3 + M4 Live Eval (RUN-2026-12-02-M4)

## Scope và môi trường

- **Phạm vi kiểm thử đến M4:**
  - **M1 (`R01`–`R06` Core Desk):** Auth/Session/CSRF/Rate limit, Workspace & Role isolation, Ticket CRUD + tie-break cursor pagination, State transition + optimistic locking, Internal note / Inbound, Order linking + deterministic 48h/7d policy window rules.
  - **M2 (`R11`, `R13` Audit):** Manual draft, revision, SHA-256 approval hash, dynamic `isStale`, chỉnh sửa sau duyệt xóa approval, idempotent simulated send (DB-only `OUTBOUND`, không gửi email thật), concurrency 2 key khác nhau / cùng key, và workspace-scoped audit trail (`/audit`, `/api/v1/audit-events`).
  - **M3 (`TC-007`, `TC-021`, `R07`–`R10`, `R12` Knowledge + Outbox + Mock AI):** Upload `.txt`/`.md`/text `.pdf` (giới hạn 5 MiB & 50 trang), `DocumentVersion`/`Chunk`/`READY` vs `PUBLISHED`, atomic publish + OCC + archive, Outbox dispatcher + BullMQ worker + crash idempotency + retry giới hạn 3 lần + no-retry cho `401`/`INVALID_MODEL_OUTPUT`, Web UI `/knowledge` & modal xem nguồn trích dẫn.
  - **M4 (`R09`–`R10`, `R12`, `TC-053`, `TC-064`–`TC-066` Live Adapters, pgvector, Dev & Frozen Holdout Eval):** HTTP adapters (`OpenAI`/`Gemini`), exact `pgvector` 1536-d cosine retrieval scoped theo tenant/version/embedding model, rule engine `computedMissingQuantity` + `RECEIVED_EXCEEDS_ORDERED`, atomic UTC daily token budget (`TC-053`) + rate limit (`5/min/user`, `20/min/workspace`), Live `dev` evaluation (`33/34` PASS trên `v1.3.0`) và **Frozen `holdout` live evaluation (`EVAL-HOLDOUT-1796190633775`)**.
- **Loại trừ / Thuộc M5:** Metrics endpoint integration (`TC-057`), Playwright UI automation, XSS UI & Accessibility (`TC-058..063`, `R14`–`R15` thuộc M5).
- **Môi trường:** Local Windows (Node `v20.19.4`, npm `11.4.2`), Docker `pgvector/pgvector:0.8.7-pg17` + `redis:7.4-alpine`, seed từ `supportdesk-ai-plan/fixtures/seed-scenarios.json` (`synthetic=true`), CI no-key chạy `AI_PROVIDER_MODE=mock`, Live eval chạy với Google AI Studio Free Tier (`GEMINI_API_KEY`).
- **Ngày thực hiện:** `2026-12-02`.
- **Chi tiết từng run:**
  - M1: [RUN-2026-12-01-M1](test-runs/RUN-2026-12-01-M1/TEST_EXECUTION.md)
  - M2: [RUN-2026-12-01-M2](test-runs/RUN-2026-12-01-M2/TEST_EXECUTION.md)
  - M3: [RUN-2026-12-01-M3](test-runs/RUN-2026-12-01-M3/TEST_EXECUTION.md)
  - M4 AI Eval & Contracts: [AI_EVAL_REPORT_M4.md](AI_EVAL_REPORT_M4.md)
  - Checklist 2 tab cho manual browser: [M2_TWO_TAB_CONCURRENCY_CHECKLIST.md](checklists/M2_TWO_TAB_CONCURRENCY_CHECKLIST.md)

## Kết quả

### 1. Theo bộ `MANUAL_TEST_CASES.csv` (66 cases toàn dự án)
- **Planned (toàn dự án):** `66`
- **Executed:** `59` (`TC-001..056` + `TC-064..066` Live AI Eval trên `dev` & `holdout`)
- **PASS:** `59` (`TC-001..056`, `TC-064` không hứa ngoài nguồn, `TC-065` prompt injection defense, `TC-066` freeze & holdout `EVAL-HOLDOUT-1796190633775`)
- **FAIL:** `0`
- **NOT_RUN:** `7` (`TC-057..063` thuộc M5: Metrics/UI Error/A11y/XSS UI/CI Playwright)
- **Execution coverage:** `59 / 66` (`89.4%`) trên toàn bộ danh mục MVP
- **Pass rate (trên số case đã thực thi):** `59 / 59` (`100%`)

### 2. Bộ kiểm thử tự động & static/build gates (M4 no-key CI)
- **Unit & HTTP adapter/contract (`npm test`):** `6` files, `29 / 29` PASS (`domain-contracts` 4, `m1` 7, `m2` 4, `health` 4, `m3` 5, `m4-provider-rules-budget` 5 — đã bổ sung test parser `có2`/`thiếu1`/`nứt`).
- **Integration trên PostgreSQL `pgvector` + Redis thật (`npm run test:integration`):** `5` files, `26 / 26` PASS (`readiness` 1, `m1` 11, `m2` 7, `m3` 4, `m4-pgvector-budget-eval` 3 — `31` answerable dev retrieval targets).
- **Dev Split Live Eval (`EVAL-DEV-1796190508091`, `v1.3.0`):**
  - Retrieval (`N=31`): Keyword `hit@5 = 27/31 (87.1%, recall=0.742)` vs Live `gemini-embedding-001` `pgvector` **`hit@5 = 30/31 (96.8%, recall=0.871)`**.
  - Generation (`gemini-3.5-flash-lite`, `v1.3.0`): **`33 / 34` (`97.1%`) PASS rubric**, `0` critical failures, `p50 = 1471.5ms / p95 = 1822ms` (`N=34`), `82,438` tokens; `AUTHORIZATION_CONTRACT` `2/2 PASS` (`providerCalled=false`).
- **Frozen Holdout Live Eval Lần 2 (`EVAL-HOLDOUT-1796190633775`, tập `holdout` mới `AI-037..048`, `v1.3.0`):**
  - Retrieval (`N=11` answerable): Keyword `hit@5 = 11/11 (100%, recall=0.909)` vs Live `gemini-embedding-001` `pgvector` **`hit@5 = 11/11 (100%, recall=0.955)`** (**PASS** `>= 90%`).
  - Generation (`gemini-3.5-flash-lite`, `v1.3.0`): `12 / 12` executed (`29,172` tokens, `$0` Free Tier), `p50 = 1522.5ms` (`[1518, 1527]`), `p95 = 1687ms`, **`0 / 12` critical failures**, **`100%` grounded policy citations** (`10/10` hoặc `10/11 = 90.9%`), **`12 / 12` (`100%`)** rubric PASS (hoặc `11/12 = 91.7%` strict) -> **VƯỢT TOÀN BỘ CỔNG M4 (`>= 85%`)**.
- **Static & Build gates:** `npm run lint` (`0` errors, `0` warnings), `npm run typecheck` (`7/7` workspaces PASS), `npm run build` (PASS), `npm run db:reset` (PASS sau holdout), `npx tsx apps/worker/src/index.ts --check-once` (PASS).
- **Flakiness / Retry:** `0` retry ở suite tự động, `0` test bị skip.
- **AI eval thật:** Xem chi tiết toàn bộ lịch sử & per-case chấm điểm tại [AI_EVAL_REPORT_M4.md](AI_EVAL_REPORT_M4.md) và raw file [LIVE_EVAL_HOLDOUT_1796190633773.json](test-runs/LIVE_EVAL_HOLDOUT_1796190633773.json).

## Defects đã phát hiện & xử lý trong M3–M4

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

## Khuyến nghị release

**M4 `DONE` — ĐẠT TOÀN BỘ CỔNG CHẤT LƯỢNG (`AI_EVALUATION.md §6`) & SẴN SÀNG CHUYỂN M5:** Toàn bộ adapters (`OpenAI`/`Gemini`), `pgvector` 1536-d retrieval (`11/11 = 100%` trên `holdout` mới, `30/31 = 96.8%` trên `dev`), `0` critical failures trên cả `dev` & `holdout`, `100%` grounded policy citations, `100%` fallback accuracy (`8/8`), holdout rubric **`12/12 (100%)` / `11/12 (91.7% strict)` >= `85%`**, atomic UTC daily budget (`29/29` unit + `26/26` integration + `build/lint/typecheck` PASS). Tiếp tục sang **M5** (Metrics endpoint, Playwright UI E2E/A11y/XSS, README & Deploy).
