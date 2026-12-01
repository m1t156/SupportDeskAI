# Trạng thái triển khai

Ngày tạo: 01/12/2026. Bộ tài liệu đã được soạn; ứng dụng chưa triển khai trong gói này.

| Milestone | Trạng thái | Commit | Evidence / blocker |
|---|---|---|---|
| M0 Setup | DONE | e447986 (fix migration encoding + STATUS) | Build/lint/typecheck/unit/clean-install/migrate/DB+Redis readiness PASS |
| M1 Core Desk | DONE | main (M1 Core Desk) | Retest PASS (15 unit/contract + 12 DB integration + build + user manual walkthrough); xem `docs/qa/test-summary.md` |
| M2 Review workflow | DONE | main (M2 Review Workflow) | 19 unit + 19 real-DB integration + live proxy E2E PASS; Chrome MCP live DOM check BLOCKED (ghi nhận trong `docs/qa/test-summary.md`) |
| M3 Knowledge + mock | DONE | main (M3 Knowledge + mock) | 24 unit + 23 real-DB/Redis integration + build + worker check-once PASS; 55/66 CSV cases PASS (no-key mock mode; real AI quality & Playwright UI thuộc M4/M5) |
| M4 Live AI + eval | TODO | — | Cần chọn provider và cấu hình secret/budget |
| M5 Portfolio release | TODO | — | — |

Các trạng thái: TODO, IN_PROGRESS, BLOCKED, DONE. Chỉ DONE khi có bằng chứng đạt gate.

## Quyết định cần ghi khi triển khai

- [x] ADR-001: phiên bản runtime/packages/containers và structure (`docs/adr/ADR-001-stack-and-structure.md`).
- [x] ADR-002: session/CSRF + authorization và schema constraints (`docs/adr/ADR-002-auth-csrf-workspace-and-invariants.md`).
- [ ] ADR-003: provider/model/embedding dimension/pricing snapshot.
- [ ] ADR-004: retrieval baseline, chunking và kết quả dev eval.
- [ ] ADR-005: môi trường deploy, backup, secret và demo cost controls.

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
