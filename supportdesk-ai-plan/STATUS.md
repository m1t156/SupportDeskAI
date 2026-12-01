# Trạng thái triển khai

Ngày tạo: 01/12/2026. Bộ tài liệu đã được soạn; ứng dụng chưa triển khai trong gói này.

| Milestone | Trạng thái | Commit | Evidence / blocker |
|---|---|---|---|
| M0 Setup | DONE | e447986 (fix migration encoding + STATUS) | Build/lint/typecheck/unit/clean-install/migrate/DB+Redis readiness PASS |
| M1 Core Desk | DONE | main (M1 Core Desk) | Retest PASS (15 unit/contract + 12 DB integration + build + user manual walkthrough); xem `docs/qa/test-summary.md` |
| M2 Review workflow | DONE | main (M2 Review Workflow) | 19 unit + 19 real-DB integration + live proxy E2E PASS; Chrome MCP live DOM check BLOCKED (ghi nhận trong `docs/qa/test-summary.md`) |
| M3 Knowledge + mock | TODO | — | — |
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
