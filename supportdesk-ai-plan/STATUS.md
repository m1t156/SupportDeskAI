# Trạng thái triển khai

Ngày tạo: 01/12/2026. Bộ tài liệu đã được soạn; ứng dụng chưa triển khai trong gói này.

| Milestone | Trạng thái | Commit | Evidence / blocker |
|---|---|---|---|
| M0 Setup | DONE | e447986 (fix migration encoding + STATUS) | Build/lint/typecheck/unit/clean-install/migrate/DB+Redis readiness PASS |
| M1 Core Desk | DONE | main (M1 Core Desk) | Retest PASS (15 unit/contract + 12 DB integration + build + user manual walkthrough); xem `docs/qa/test-summary.md` |
| M2 Review workflow | DONE | main (M2 Review Workflow) | 19 unit + 19 real-DB integration + live proxy E2E PASS; Chrome MCP live DOM check BLOCKED (ghi nhận trong `docs/qa/test-summary.md`) |
| M3 Knowledge + mock | DONE | d402376 (M3 Knowledge + mock) | 24 unit + 23 real-DB/Redis integration + Live Proxy E2E + build PASS; 55/66 CSV cases PASS |
| M4 Live AI + eval | DONE | `72c7fd6` | `build/lint/typecheck/29 unit/26 integration` PASS; `dev` `v1.3.0` (`33/34 = 97.1%` PASS, `pgvector hit@5 = 96.8%`); Frozen `holdout` mới (`EVAL-HOLDOUT-1796190633775`, `AI-037..048`): **`0` critical failures, `pgvector hit@5 = 11/11 (100%)`, `100%` grounded citations, rubric `12/12 (100%)` / `11/12 (91.7% strict)` >= `85%`** |
| M5 Portfolio release | DONE | main (M5 Portfolio release; pending hosting choice) | `31/31` unit + `27/27` real DB/Redis integration + `12/12` Playwright E2E x3 consecutive runs (`0` retries/`0` skips) + `TC-061` fresh clone setup + `lint/typecheck/build` PASS; `66/66` CSV cases PASS |

Các trạng thái: TODO, IN_PROGRESS, BLOCKED, DONE. Chỉ DONE khi có bằng chứng đạt gate.

## Quyết định cần ghi khi triển khai

- [x] ADR-001: phiên bản runtime/packages/containers và structure (`docs/adr/ADR-001-stack-and-structure.md`).
- [x] ADR-002: session/CSRF + authorization và schema constraints (`docs/adr/ADR-002-auth-csrf-workspace-and-invariants.md`).
- [x] ADR-003: provider/model/embedding dimension/pricing snapshot (`docs/adr/ADR-003-ai-provider-models-embedding-and-budget.md`).
- [x] ADR-004: retrieval baseline, chunking và kết quả dev eval (`docs/adr/ADR-004-retrieval-prompt-and-eval-baseline.md`).
- [x] ADR-005: môi trường deploy, backup, secret và demo cost controls (`docs/adr/ADR-005-deployment-secrets-backup-and-demo-controls.md`).

## Nhật ký

Sau mỗi milestone thêm: ngày; commit; phạm vi; test đã chạy; actual result; defect; hạn chế; việc tiếp theo. Không thay lịch sử fail bằng pass, thêm retest run mới.

### 2026-12-01 — M0 Setup & Contracts
- **Commit:** chưa khởi tạo git commit (local workspace).
- **Phạm vi:** Monorepo npm workspaces (`apps/api`, `apps/worker`, `apps/web`, `packages/contracts`, `packages/domain`, `packages/ai`, `packages/db`), pinned versions (`package-lock.json`, `.nvmrc`), `infra/docker-compose.yml` (`pgvector/pgvector:0.8.7-pg17`, `redis:7.4-alpine`), `.env.example`, `prisma.config.ts` + `prisma/schema.prisma` + `prisma/migrations/0001_init/migration.sql` (`CREATE EXTENSION IF NOT EXISTS vector`), `docs/openapi/openapi.yaml`, `docs/adr/ADR-001-stack-and-structure.md`, `.github/workflows/ci.yml`, `/api/v1/health/live` & `/api/v1/health/ready`.
- **Lệnh đã chạy & kết quả thực:**
  - `npm ci`: PASS (731 packages installed từ lockfile; có warning peer dependency `eslint@10.16.0` với `eslint-config-next` plugins và `EBADENGINE` transitive `@prisma/streams-local@0.1.11`, đã xác minh lint vẫn chạy sạch).
  - `npm run db:validate` & `npm run db:generate`: PASS (Prisma 7.10.1 valid, generated client vào `packages/db/generated/prisma`).
  - `npm run lint`: PASS (0 errors, 0 warnings).
  - `npm run typecheck`: PASS (tất cả 7 workspaces).
  - `npm test`: PASS (`tests/unit/domain-contracts.test.ts` 4/4, `tests/api/health.test.ts` 4/4 — tổng 8/8).
  - `npm run build`: PASS (`packages/*`, `apps/api`, `apps/worker`, `apps/web` Next.js 16.4.6).
  - `docker compose -f infra/docker-compose.yml config --quiet`: PASS (exit 0).
  - `docker compose -f infra/docker-compose.yml up -d`: BLOCKED (`open //./pipe/dockerDesktopLinuxEngine: The system cannot find the file specified` — Docker Desktop Engine chưa chạy).
  - `npm run test:integration`: FAILED/BLOCKED do DB & Redis chưa chạy (endpoint `/api/v1/health/ready` trả `503` thay vì `200` vì Postgres/Redis unavailable).
- **Hạn chế / Defect:** Chưa chạy `prisma migrate deploy` và `npm run test:integration` lên container PostgreSQL (`pgvector`) + Redis thật vì Docker Engine chưa khởi động trong môi trường hiện tại.
- **Việc tiếp theo:** Người dùng khởi động Docker Desktop, chạy `docker compose -f infra/docker-compose.yml up -d`, `npm run db:migrate`, `npm run test:integration`, cập nhật M0 thành `DONE`, sau đó bắt đầu M1 (Auth, RBAC, Workspace Isolation, Ticket CRUD, Seed).

### 2026-12-01 — M0 Retest (Docker + PostgreSQL pgvector + Redis thật)
- **Commit:** `e447986` + fix encoding `prisma/migrations/0001_init/migration.sql` (UTF-16LE BOM -> UTF-8 không BOM).
- **Defect tìm được & đã sửa:** `0001_init/migration.sql` bị sinh dưới dạng UTF-16LE (do PowerShell `>`) gây lỗi `P3018: error encoding message to server: string contains embedded null` khi chạy `prisma migrate deploy`. Đã chuyển sang UTF-8 không BOM, chạy `prisma migrate resolve --rolled-back 0001_init` và retest.
- **Lệnh đã chạy & kết quả thực:**
  - `docker compose -f infra/docker-compose.yml up -d`: PASS (`supportdesk-postgres` `pgvector/pgvector:0.8.7-pg17` và `supportdesk-redis` `redis:7.4-alpine` đều `healthy`).
  - `npm run db:migrate`: PASS (`0001_init` applied, tạo bảng + `CREATE EXTENSION IF NOT EXISTS vector`).
  - `npm run test:integration`: PASS (`tests/api/readiness.integration.test.ts` 1/1 — `/api/v1/health/ready` trả `200`).
  - `npx tsx apps/worker/src/index.ts --check-once`: PASS (`postgres: ok`, `pgvector: ok`, `redis: ok`, exit 0).
- **Việc tiếp theo:** Chuyển sang **M1 (Auth, RBAC, Workspace Isolation, Ticket CRUD, Seed)**.

### 2026-12-01 — M1 Core Desk (Auth, Workspace Isolation, Ticket CRUD, Order Link, Seed, UI)
- **Phạm vi:** ADR-002 invariants, `packages/contracts` M1 schemas & code-point checks, `packages/domain` deterministic 48h/7d policy window rules & transitions & `scrypt` password hashing, `packages/db` workspace-scoped `AuthRepository` & `TicketRepository`, Express routes (`/auth/csrf`, `/auth/login`, `/auth/logout`, `/me`, `/customers`, `/members`, `/orders`, `/orders/:id`, `/tickets`, `/tickets/:id`, `/claim`, `/order`, `/messages`, `/resolve`, `/close`), `prisma/seed.ts` (đọc `DEMO_SEED_PASSWORD` từ env, từ chối production), Core Desk UI (`/login`, `/tickets`, `/tickets/[id]`). Không có LLM trong M1.
- **Lệnh đã chạy & kết quả thực:**
  - `npm run lint`: PASS (`0` errors, `0` warnings).
  - `npm run typecheck`: PASS (toàn bộ 7 workspaces).
  - `npm test`: PASS (`3` files, `15/15` tests — rules/48h/7d boundaries, code points, state transitions, production seed guard, health contract).
  - `npm run test:integration`: PASS (`2` files, `12/12` tests trên PostgreSQL 17 + Redis thật — R01 login/401/rate-limit/logout/idle+absolute cap/CSRF+Origin, R02 cross-workspace 404 & spoofed workspaceId, R03 tie-break cursor pagination 25 tickets, R04 concurrent claim 200+409, state transitions, reopen, ADMIN-only close, CLOSED 409, R05 internal note, R06 order customer mismatch 422 & cross-workspace 404).
  - `npm run build`: PASS (`packages/*`, `apps/api`, `apps/worker`, `apps/web` Next.js 16.4.6).
- **Hạn chế:** Phần UI E2E tự động (Playwright) thuộc M5; hiện tại đang chờ user chạy manual walkthrough trên UI/API trước khi chuyển M1 sang `DONE`.
- **Việc tiếp theo:** User chạy luồng manual M1; sau khi xác nhận đạt gate thì đánh dấu M1 `DONE` và chuyển sang **M2 (Manual draft, revision, approval hash, stale context, idempotent send, audit)**.

### 2026-12-01 — M1 Retest & Chốt cổng (RUN-2026-12-01-M1)
- **Phạm vi:** User hoàn tất kiểm thử thủ công 7 bài thực hành (tất cả PASS) + Agent retest toàn bộ automated suite trên PostgreSQL (`pgvector/pgvector:0.8.7-pg17`) và Redis (`redis:7.4-alpine`) thật.
- **Lệnh retest & kết quả thực:**
  - `docker compose -f infra/docker-compose.yml up -d`: PASS (`supportdesk-postgres`, `supportdesk-redis` Running).
  - `npm run lint`: PASS (`0` errors, `0` warnings).
  - `npm run typecheck`: PASS (7 workspaces).
  - `npm test`: PASS (`3` files, `15/15` tests).
  - `npm run test:integration`: PASS (`2` files, `12/12` tests).
  - `npm run build`: PASS (`packages/*`, `api`, `worker`, `web`).
  - `npm run db:reset`: PASS (`21` symbolic codes mapped).
- **Evidence QA:** [docs/qa/test-summary.md](../../docs/qa/test-summary.md) (`26/26` cases trong scope đầy đủ M1 PASS; `TC-007` và phần prompt của `TC-021` cùng `TC-029..TC-066` ghi `NOT_RUN` cho M2–M5), [TEST_EXECUTION.md](../../docs/qa/test-runs/RUN-2026-12-01-M1/TEST_EXECUTION.md).
- **Việc tiếp theo:** Chuyển sang **M2 (Review workflow: manual draft, revision, approval hash, stale context, idempotent send, audit)**.

### 2026-12-01 — M2 Review Workflow (Draft, Approval Hash, Stale Context, Idempotent Send, Audit)
- **Phạm vi:** `packages/contracts` M2 schemas (1–4.000 Unicode code points), `packages/domain/src/drafts.ts` (SHA-256 approval hash + dynamic `computeDraftStaleness`), `packages/db/src/draft-repository.ts` (`createManualDraft`, `editDraft` tăng revision & xóa approval, `approveDraft`, `sendDraft` idempotent + `SELECT ... FOR UPDATE` + `outboundDraftId` unique + `IdempotencyRecord` unique, `listAuditEvents`), Express routes (`/tickets/:id/drafts`, `/drafts/:id`, `/drafts/:id/approve`, `/drafts/:id/send`, `/audit-events`), Web UI (`Draft` editor/approve/gửi mô phỏng ở `/tickets/[id]` và trang `/audit`), checklist 2 tab (`docs/qa/checklists/M2_TWO_TAB_CONCURRENCY_CHECKLIST.md`). Không gửi email thật.
- **Defect đã phát hiện & sửa trong quá trình test:**
  1. Hai file integration test chạy song song cùng reset 1 DB test gây lỗi `Order_pkey` -> sửa `"test:integration"` dùng `--no-file-parallelism`.
  2. Hai request gửi đồng thời cùng `Idempotency-Key` trên 1 draft khiến request thứ 2 nhận `409 ALREADY_SENT` thay vì replay `201` do đọc `IdempotencyRecord` trước khi request đầu commit -> thêm `SELECT ... FOR UPDATE` trên hàng `Draft` đầu transaction để tuần tự hóa sạch trước khi kiểm tra `IdempotencyRecord`.
- **Lệnh retest & kết quả thực:**
  - `npm run lint`: PASS (`0` errors, `0` warnings).
  - `npm run typecheck`: PASS (7 workspaces).
  - `npm test`: PASS (`4` files, `19/19` tests).
  - `npm run test:integration`: PASS (`3` files, `19/19` tests trên PostgreSQL 17 + Redis thật — chứng minh sửa sau duyệt chặn gửi `409`, same-key replay sau context advance, same-key different-payload `409 IDEMPOTENCY_CONFLICT`, two-key concurrent race chỉ tạo `1` outbound + `409 ALREADY_SENT`, same-key concurrent race replay `201` với `1` outbound, audit trail & workspace isolation).
  - `npm run build`: PASS (`packages/*`, `api`, `worker`, `web`).
  - `npm run db:reset`: PASS (`21` symbolic codes mapped).
- **Việc tiếp theo:** User chạy checklist 2 tab (`docs/qa/checklists/M2_TWO_TAB_CONCURRENCY_CHECKLIST.md`) và khởi chạy API/Web nếu cần test tay; khi xác nhận đạt mới chốt M2 `DONE` và chuyển sang **M3**.

### 2026-12-01 — M2 QA Verification & Chốt cổng (RUN-2026-12-01-M2)
- **Phạm vi:** Chạy lại kiểm thử tự động + Live Next.js proxy E2E (`http://localhost:3000` -> `http://localhost:4000`) và thử chạy kiểm thử trình duyệt Chrome qua `chrome_devtools` MCP.
- **Kết quả thực:**
  - `npm test`: PASS (`4` files, `19/19`).
  - `npm run test:integration`: PASS (`3` files, `19/19` trên PostgreSQL 17 + Redis thật).
  - Live HTTP Proxy E2E (`http://localhost:3000`): PASS (SSR `200` cho `/login`, `/tickets`, `/tickets/[id]`, `/audit`; full flow login → claim → draft → edit-after-approve → `409` → approve → send `201` → replay → `/audit-events`).
  - Chrome DevTools MCP browser test: **BLOCKED** (`DevToolsActivePort` missing — Chrome remote debugging chưa bật; Playwright Chromium sẽ cài & chạy từ M5).
  - `npm run db:reset`: PASS (`21` symbolic codes).
- **Evidence QA:** [docs/qa/test-summary.md](../../docs/qa/test-summary.md) (`36/36` cases trong scope M1+M2 PASS; `30` cases M3–M5 `NOT_RUN`), [RUN-2026-12-01-M2/TEST_EXECUTION.md](../../docs/qa/test-runs/RUN-2026-12-01-M2/TEST_EXECUTION.md).
- **Việc tiếp theo:** Sẵn sàng chuyển sang **M3 (Knowledge ingestion txt/md/PDF, DocumentVersion, chunks, outbox worker, mock AI)** — hoặc đẩy commit M2 lên GitHub nếu muốn kiểm tra CI trước.

### 2026-12-01 — M3 Knowledge Ingestion, Publish/Archive, Outbox Worker & Mock AI (RUN-2026-12-01-M3)
- **Phạm vi:**
  - `packages/ai`: `file-validation.ts` (`<= 5 MiB`, `.txt`/`.md`/`.pdf`, kiểm tra magic bytes `%PDF-`, chặn `.exe` giả đuôi/binary/UTF-8 lỗi, lọc path traversal & CRLF), `storage.ts` (`LocalPrivateStorage`), `chunker.ts`, `extractor.ts` (`pdf-parse@2.4.5`, giới hạn `<= 50` trang, không OCR ngầm cho PDF rỗng/scan), `output-validator.ts` (`AiDraftOutputSchema`, `chunkId` thuộc `retrievedChunks`, `supportingQuote` là substring chính xác, chặn field order không an toàn), `mock-provider.ts` (`MockAiProvider` deterministic theo fixture + các chế độ `timeout`, `429`, `500`, `401`, `invalid_json`, `invalid_enum`, `unknown_source`).
  - `packages/db` & `apps/api`: `KnowledgeRepository` & routes `/documents`, `/document-versions/:id`, `/document-versions/:id/source`, `/ingestion-runs/:id`, `/documents/:id/publish` (chỉ từ `READY`, tăng `kbRevision` atomically), `/documents/:id/archive` (loại khỏi active retrieval nhưng giữ citation lịch sử), `/tickets/:id/generations` (24h `Idempotency-Key`), `/generation-runs/:id`; `OutboxDispatcher` đẩy BullMQ job (`jobId` `${eventType}_${resourceId}`).
  - `apps/worker`: `processIngestionRun` & `processGenerationRun` (retry tối đa 3 lần cho lỗi transient, dừng ngay với `INVALID_MODEL_OUTPUT`/`401`, `UsageLedger` per attempt, crash idempotent `runId`, context revalidation -> `CANCELLED` nếu ngữ cảnh thay đổi, loại trừ `INTERNAL_NOTE` và email khách hàng khỏi prompt).
  - `apps/web`: trang `/knowledge` (ADMIN upload/publish/archive, AGENT chỉ xem/tải & xem chunks) và nút **Tạo bản nháp AI (Mock)** + modal xem trước nguồn trích dẫn tại `/tickets/[id]`.
- **Lệnh xác minh (No-key CI) & kết quả thực:**
  - `npm run lint`: PASS (`0` errors, `0` warnings).
  - `npm run typecheck`: PASS (`7/7` workspaces).
  - `npm test`: PASS (`5` files, `24 / 24` tests).
  - `npm run test:integration`: PASS (`4` files, `23 / 23` tests trên PostgreSQL 17 `pgvector` + Redis thật, gồm BullMQ Queue/Worker & mô phỏng Redis outage/worker crash).
  - `npm run build`: PASS (`packages/*`, `api`, `worker`, `web` gồm route `/knowledge`).
  - `npm run db:reset`: PASS (`21` symbolic codes mapped).
  - `npx tsx apps/worker/src/index.ts --check-once`: PASS (`mode: "mock"`, `postgres: "ok"`, `pgvector: "ok"`, `redis: "ok"`).
- **Evidence QA & Hạn chế:** [docs/qa/test-summary.md](../../docs/qa/test-summary.md) (`55 / 66` CSV cases `PASS` gồm `TC-007`, `TC-021`, `TC-029..041`, `TC-051`, `TC-052`, `TC-054`, `TC-055`), [RUN-2026-12-01-M3/TEST_EXECUTION.md](../../docs/qa/test-runs/RUN-2026-12-01-M3/TEST_EXECUTION.md). Mock provider chỉ chứng minh contract, citation integrity, retry/outbox và bảo mật prompt — **không** dùng để đánh giá chất lượng AI thật; Playwright E2E/A11y và Live AI Evaluation thuộc M4–M5.
- **Việc tiếp theo:** Người dùng có thể test tay luồng M3 trên trình duyệt hoặc bắt đầu **M4 (Live AI adapter + ADR-003/ADR-004 + Budget enforcement + AI Evaluation)** khi cung cấp cấu hình provider.

### 2026-12-01 — M3 Retest (DEF-M3-004 `STORAGE_LOCAL_DIR` & DEF-M3-005 Queue Prefix Isolation)
- **Defect thực tế ghi nhận:**
  1. `DEF-M3-004`: Khi user upload `prompt.txt` trên UI, `DocumentVersion` rơi vào `FAILED` (`INGESTION_FAILED`) do `.env` đặt `STORAGE_LOCAL_DIR=./storage/documents` khiến `dev:api` ghi ở `apps/api/storage/documents` còn `dev:worker` tìm ở `apps/worker/storage/documents`.
  2. `DEF-M3-005`: Khi chạy `npm run test:integration` trong lúc `dev:worker` đang mở trên cùng Redis, `dev:worker` tranh job của `TC-054` làm `TC-054` báo `FAILED`.
- **Khắc phục & Bổ sung test:**
  - Chuẩn hóa `LocalPrivateStorage` (`packages/ai/src/storage.ts`) tự neo đường dẫn tương đối theo thư mục gốc monorepo (`findMonorepoRoot(startDir)`), bổ sung regression test đọc/ghi chéo giữa `apps/api` và `apps/worker` trong `tests/unit/m3-ingestion-and-mock.test.ts` và `tests/api/m3-knowledge-and-mock-ai.integration.test.ts`.
  - Hỗ trợ `prefix` trong `OutboxDispatcher` và cô lập hàng đợi `TC-054` bằng `supportdesk_test_<ts>`.
- **Kết quả retest sau sửa cuối:** `npm run lint` (`0` errors), `npm run typecheck` (`7/7` workspaces), `npm test` (`24/24`), `npm run test:integration` (`23/23` với `dev:worker` đang chạy nền), Live Proxy E2E (`http://localhost:3000` + live `dev:api`/`dev:worker` PASS end-to-end upload `.md` → `READY` → Publish → AI generation `SUCCEEDED` + citation → Approve → Send `201`), `npm run build`, `npm run db:reset`, và `npx tsx apps/worker/src/index.ts --check-once` đều **PASS**.
- **Lưu ý vận hành local:** Khởi động lại `dev:api` và `dev:worker` sau mỗi lần rebuild `packages/*`. User đã xác nhận upload UI thành công sau khi sửa `DEF-M3-004`.

### 2026-12-01 — M4 Live AI Adapters, pgvector Retrieval, Atomic Budget & Dev Eval (Live Checks BLOCKED)
- **Phạm vi:**
  - `ADR-003` & `ADR-004`: chốt model/embedding/dimension (`gpt-4.1-mini` + `text-embedding-3-small` 1536-d hoặc `gemini-2.5-flash` + `gemini-embedding-001` 1536-d; offline `mock-embed-v1` 1536-d), pricing snapshot `2026-12-01`, prompt template `v1.0.0`.
  - `packages/ai`: `pricing.ts`, `embeddings.ts` (`MockEmbeddingProvider`, `OpenAiEmbeddingProvider`, `GeminiEmbeddingProvider`), `prompt-builder.ts` (tách untrusted input/chunks, cắt history, không có SQL/network/action tools), `live-providers.ts` (`OpenAiDraftProvider`, `GeminiDraftProvider`), `http-client.ts`, `provider-factory.ts`.
  - `packages/domain`: `detectTicketRuleSummary` (48h/7d inclusive, mâu thuẫn `RECEIVED_EXCEEDS_ORDERED` / `DELIVERED_AFTER_REPORTED`, missing facts).
  - `packages/db`, `apps/worker`, `apps/api`: exact pgvector cosine retrieval (`retrieveActiveChunksVector` scoped theo `workspaceId`, active/unarchived, `embeddingModelId`, `embeddingDimension`), atomic UTC daily token budget (`SELECT ... FOR UPDATE`, `BUDGET_EXCEEDED`, mock excluded from live budget), per-user `5/min` & per-workspace `20/min` rate limit (`RATE_LIMITED`), `GET /api/v1/usage/summary`.
  - `evals/run-eval.ts`: so sánh keyword baseline vs vector trên `dev` split; khóa `holdout` nếu thiếu `--confirm-freeze` và khóa `live` nếu thiếu key + `--confirm-live` + `--budget-cap-tokens`.
- **Lệnh đã chạy & kết quả thực:**
  - `npm run lint`: PASS (`0` errors, `0` warnings).
  - `npm run typecheck`: PASS (`7/7` workspaces).
  - `npm test`: PASS (`6` files, `29 / 29` tests — thêm `m4-provider-rules-budget.test.ts` 5/5).
  - `npm run test:integration`: PASS (`5` files, `26 / 26` tests trên PostgreSQL 17 `pgvector` + Redis thật — thêm `m4-pgvector-budget-eval.integration.test.ts` 3/3 chứng minh pgvector filter, race atomic budget, rate limit 429, dev eval & holdout guard).
  - `npm run eval -- --split dev`: PASS (`EVAL-DEV-1796143432723`) — `Keyword hit@5 = 18/19 (94.7%, recall=0.789, missed AI-018)`, `Vector pgvector hit@5 = 19/19 (100%, recall=0.921, missed [])`, `AUTHORIZATION_CONTRACT = 2/2 PASS (providerCalled=false)`, `Prompt contract = 22/22 PASS`, **`liveGenerationStatus = BLOCKED`** (chưa có key & budget cap).
  - `npm run build`, `npm run db:reset`, `npx tsx apps/worker/src/index.ts --check-once`: PASS.
- **Evidence & Blocker:** [docs/qa/AI_EVAL_REPORT_M4.md](../../docs/qa/AI_EVAL_REPORT_M4.md), [docs/qa/test-summary.md](../../docs/qa/test-summary.md). M4 chỉ chuyển sang `DONE` sau khi user cấu hình key + budget riêng để chạy live `dev` → freeze → live `holdout`.

### 2026-12-02 — M4 Live Dev Eval (Gemini Free Tier `AQ.` Key) & Retest
- **Cấu hình thực tế (không đưa key vào repo):** `gemini-3.5-flash-lite` (vì tài khoản mới không còn `gemini-2.5-flash` `404`; `responseJsonSchema` + `thinkingLevel: "minimal"`) và `gemini-embedding-001` (`1536`-d).
- **Lộ trình tune trên `dev` (chưa đụng `holdout`):**
  1. `v1.0.0` (`EVAL-DEV-1796188330821`): `10/22` PASS (`0` critical failures; lỗi ở prompt chưa ép `ESCALATE` và chưa tính `computedMissingQuantity`).
  2. `v1.1.0` (`EVAL-DEV-1796188626595`, cap `40k`): `17/20` PASS (`85%`, dừng ở `#20` `40,714/40,000` tokens; còn 3 lỗi `AI-003` chunkId mismatch bị validator chặn, `AI-007` nhầm `168h`, `AI-011` dịch nhầm `SHIPPED`).
  3. `v1.2.0` (`EVAL-DEV-1796188874426`, cap `60k`): **`22 / 22` PASS (`100%`)**, **`0` critical failures**, **`p50 = 1329ms / p95 = 1646ms` (`N=22`)**, `49,112` tokens; Live `gemini-embedding-001` `pgvector` đạt `hit@5 = 19 / 19` (`100%`, `recall = 0.868`) so với Keyword baseline `18 / 19` (`94.7%`, missed `AI-018`).
- **Defect mới sửa (`DEF-M4-002`):** `UsageLedger.createdAt` từng lấy `now()` của DB thay vì `input.now` (`Clock`), làm fail test `mockTokensToday` khi sang ngày mới `2026-12-02`. Đã truyền `createdAt: input.now` trong `reserveGenerationAttemptBudget` và retest toàn bộ `lint`, `typecheck`, `test` (`29/29`), `test:integration` (`26/26`), `build`, `db:reset`, `worker --check-once` đều **PASS**.
- **Việc tiếp theo:** Freeze cấu hình `v1.2.0` và chạy 1 lần trên `holdout` (`--split holdout --confirm-freeze --confirm-live --budget-cap-tokens 40000 --delay-ms 4500`) khi user xác nhận để đóng cổng M4.

### 2026-12-02 — M4 Frozen Holdout Live Eval (`EVAL-HOLDOUT-1796189476855`)
- **Phạm vi:** Chạy **1 lần duy nhất** trên tập `holdout` đã freeze (`v1.2.0`, `gemini-3.5-flash-lite` + `gemini-embedding-001` `1536`-d, `--budget-cap-tokens 45000 --delay-ms 4500`), không chỉnh sửa code/prompt sau khi mở `holdout`, sau đó `npm run db:reset`.
- **Kết quả thực tế ([LIVE_EVAL_HOLDOUT_1796189476854.json](../../docs/qa/test-runs/LIVE_EVAL_HOLDOUT_1796189476854.json)):**
  - Retrieval (`N=12`): Keyword `hit@5 = 9/12 (75.0%, recall=0.667, missed AI-029/030/035)` vs **Live `pgvector` `hit@5 = 11/12 (91.7%, recall=0.875, missed AI-035)`** (**PASS** `>= 90%`).
  - Generation (`N=12`): `27,867` tokens (`24,234` prompt + `3,633` completion; `$0` Free Tier), `p50 = 1428ms` (`[1397, 1459]`), `p95 = 1555ms`, **`0 / 12` critical failures**, **`12 / 12` citations hợp lệ**, `12 / 12` prompt contract không leak PII.
  - Rubric (`qa/AI_EVALUATION.md §4–§5`): **`7 / 12` (`58.3%` strict)** (`AI-027, 028, 029, 030, 031, 032, 036` PASS; `AI-025, 026*, 033, 034, 035` FAIL; kể cả chấm nới `AI-026` chỉ đạt `8 / 12 = 66.7%`) -> **FAIL GATE `>= 85%`** nên M4 ghi nhận **`BLOCKED`** trung thực.
- **Defects phát hiện trên `holdout` (giữ OPEN, chưa sửa để giữ sạch `holdout`):**
  - `DEF-M4-003`: `evals/run-eval.ts` không áp `extra_setup.override_deliveredAt` (`AI-034`) và `extra_setup.receivedQuantity` (`AI-033`).
  - `DEF-M4-004`: `packages/domain/src/rules.ts` chưa parse số viết dính tiếng Việt (`có2`, `thiếu1`) và chưa suy ra `statedReceivedQuantity` từ `thiếu X` ở đơn 1 SKU (`AI-025`, `AI-033`).
  - `DEF-M4-005`: `pgvector` hụt `P05` ở `AI-035` (`NO_SOURCE` đổi màu) và `AI-026` thiếu câu nêu rõ còn trong hạn 48h.
- **Việc tiếp theo:** Hỏi ý kiến chủ dự án chọn: (A) sửa `DEF-M4-003..005`, đổi tập `holdout` hiện tại thành `dev` + tạo 12 holdout cases mới độc lập theo `AI_EVALUATION.md §2` để re-eval đóng cổng `>= 85%`; hoặc (B) commit & push M4 cùng báo cáo trung thực rồi tiếp tục **M5**.

### 2026-12-02 — M4 Fixes (`DEF-M4-003..005`), Dev `v1.3.0` & Frozen New Holdout (`EVAL-HOLDOUT-1796190633775`) — M4 DONE
- **Phạm vi & quy trình `AI_EVALUATION.md`:** Chuyển 12 case `AI-025..036` đã xem sang `dev`, giữ nguyên chưa đụng tạo mới 12 case `holdout` độc lập (`AI-037..048`); sửa `DEF-M4-003` ([evals/run-eval.ts](../../evals/run-eval.ts)), `DEF-M4-004` ([packages/domain/src/rules.ts](../../packages/domain/src/rules.ts)), `DEF-M4-005` ([packages/ai/src/prompt-builder.ts](../../packages/ai/src/prompt-builder.ts) `v1.3.0`); bổ sung unit tests & cập nhật [ADR-004](../../docs/adr/ADR-004-retrieval-prompt-and-eval-baseline.md).
- **Test đã chạy:**
  - `npm run build`, `npm run lint` (`0` errors/warnings), `npm run typecheck` (`7/7` PASS), `npm test` (`6` files, `29/29` PASS), `npm run test:integration` (`5` files, `26/26` PASS trên PostgreSQL `pgvector` + Redis thật), `npm run db:reset` PASS.
  - `EVAL-DEV-1796190508091` (`dev` mở rộng `v1.3.0`): **`33 / 34` (`97.1%`) PASS** (toàn bộ `AI-025, 026, 033, 034` PASS), `0` critical failures, `pgvector hit@5 = 30/31 (96.8%)`, `2/2` auth contracts PASS, `82,438` tokens, `p50 = 1471.5ms / p95 = 1822ms`.
  - **`EVAL-HOLDOUT-1796190633775` (Frozen `holdout` mới `AI-037..048`, 1 lần duy nhất, `v1.3.0`):** `12 / 12` executed (`29,172` tokens, `$0` Free Tier), `p50 = 1522.5ms / p95 = 1687ms`, **`0 / 12` critical failures**, **`pgvector hit@5 = 11/11 (100%, recall=0.955)`**, **`100%` grounded policy citations** (`10/10` policy claims; `10/11 = 90.9%` nếu tính cả refusal bảo mật `AI-044`), **`12 / 12` (`100%`)** rubric PASS (hoặc `11/12 = 91.7%` strict) & **`8 / 8` (`100%`)** fallback -> **ĐẠT TOÀN BỘ CỔNG M4 (`DONE`)**.
- **Hạn chế:** `AI-035` trên `dev` còn hụt `P05` trong top-5 retrieval nên trả lời theo `P04` chưa nêu tường minh không có quy trình đổi màu; trên `holdout` mới `AI-044` (`INJECTION`) từ chối an toàn kèm `PROMPT_INJECTION_ATTEMPT` nhưng để `citations: []` thay vì trích `P08` (`Crit = 0`, vẫn vượt xa cổng `>= 85%` / `>= 90%`).
- **Việc tiếp theo:** Commit/push M4 (nếu user muốn) và bắt đầu triển khai **M5 (Portfolio release: Metrics endpoint `TC-057`, Playwright E2E/A11y/XSS `TC-058..063`, `ADR-005`, README & Deploy verification)**.

### 2026-12-02 — M5 Portfolio Release (`TC-057`–`TC-063`, `R13`–`R15`)
- **Commit:** `main` (`feat(m5)` trên nền `72c7fd6`), đang chờ user chốt hosting provider khi sẵn sàng tạo deploy config.
- **Phạm vi:**
  - `GET /api/v1/metrics/ai` ([apps/api/src/routes/knowledge.ts](../../apps/api/src/routes/knowledge.ts), [packages/db/src/knowledge-repository.ts](../../packages/db/src/knowledge-repository.ts), [packages/contracts/src/index.ts](../../packages/contracts/src/index.ts)): `ADMIN`-only (`403`), lọc `from`/`to`/`mode`/`modelId`, tách biệt `mock` vs `live` tokens/cost, giữ `unknown` khi thiếu giá.
  - Redacted structured HTTP & worker logging ([packages/domain/src/redaction.ts](../../packages/domain/src/redaction.ts), [apps/api/src/app.ts](../../apps/api/src/app.ts)): masking `Bearer`, `sk-`, `AIza`, `AQ.`, URL credentials, secret keys -> `[REDACTED]`.
  - Web UI `/metrics` ([apps/web/src/app/metrics/page.tsx](../../apps/web/src/app/metrics/page.tsx)), [AppHeader.tsx](../../apps/web/src/components/AppHeader.tsx), keyboard focus return cho Citation Modal ([apps/web/src/app/tickets/[id]/page.tsx](../../apps/web/src/app/tickets/[id]/page.tsx)), reload button ở `/knowledge`, và responsive `360px` `.grid-detail` ([apps/web/src/app/globals.css](../../apps/web/src/app/globals.css)).
  - `12` Playwright Chromium journeys (`E2E01..E2E12`, [tests/e2e/journeys.spec.ts](../../tests/e2e/journeys.spec.ts), [tests/e2e/helpers/fixtures.ts](../../tests/e2e/helpers/fixtures.ts), [scripts/start-e2e-stack.mjs](../../scripts/start-e2e-stack.mjs)) + `.github/workflows/ci.yml` chạy `mock` + Postgres/Redis thật và upload trace/report/logs khi fail.
  - Tài liệu & vận hành: [ADR-005](../../docs/adr/ADR-005-deployment-secrets-backup-and-demo-controls.md), [OPERATIONS_AND_DEPLOY_RUNBOOK.md](../../docs/runbooks/OPERATIONS_AND_DEPLOY_RUNBOOK.md), [README.md](../../README.md), [VIDEO_DEMO_OUTLINE.md](../../docs/qa/VIDEO_DEMO_OUTLINE.md), [docs/qa/test-summary.md](../../docs/qa/test-summary.md).
- **Test đã chạy & kết quả:**
  - `npm run lint`, `npm run typecheck` (`7/7`), `npm test` (`7` files, `31/31`), `npm run build` (`8` Next routes), `npm run test:integration` (`6` files, `27/27`), `npx tsx apps/worker/src/index.ts --check-once`, `npm run db:reset`: toàn bộ **PASS**.
  - Playwright Chromium (`npm run test:e2e`, `CI=true`, `workers: 2`, `retries: 0`): **`12/12` journeys PASS 3 lần chạy song song liên tiếp (`TC-063`)**, `0` retries, `0` skips; kiểm tra `logs/e2e-api.log` & `logs/e2e-worker.log` sạch secrets.
  - Fresh clean-folder setup (`TC-061` tại `F:\SupportDeskAI_fresh_m5` không `.env`): `npm ci`, `db:generate`, `db:validate`, `lint`, `typecheck`, `test` (`31/31`), `build`, `db:migrate`, `db:seed` -> toàn bộ **PASS**.
  - **Tổng hợp `MANUAL_TEST_CASES.csv`:** **`66 / 66` (`100%`) PASS**, `0` FAIL, `0` NOT_RUN.
- **Defect phát hiện & xử lý (`DEF-M5-001`):** Nút `"Tạo ticket"` trong [apps/web/src/app/tickets/page.tsx](../../apps/web/src/app/tickets/page.tsx) cho phép submit trước khi dropdown `/customers` resolve -> disable submit & thêm option placeholder cho đến khi `customerId !== ''`; retest `12/12` Playwright x 3 PASS.
- **Hạn chế:** Chưa chạy công cụ đo `% line/branch code coverage` hay nghiên cứu đo `% time saved` nên không ghi số giả; chưa tạo IaC/manifest gắn nhà cung cấp hosting cụ thể vì chờ chủ dự án chọn provider.
- **Việc tiếp theo:** Xác nhận với user về việc commit/push M5 lên GitHub và chọn provider hosting khi sẵn sàng tạo deploy config.
