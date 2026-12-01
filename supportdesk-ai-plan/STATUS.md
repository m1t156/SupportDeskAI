# Trạng thái triển khai

Ngày tạo: 01/12/2026. Bộ tài liệu đã được soạn; ứng dụng chưa triển khai trong gói này.

| Milestone | Trạng thái | Commit | Evidence / blocker |
|---|---|---|---|
| M0 Setup | DONE | e447986 (fix migration encoding + STATUS) | Build/lint/typecheck/unit/clean-install/migrate/DB+Redis readiness PASS |
| M1 Core Desk | TODO | — | — |
| M2 Review workflow | TODO | — | — |
| M3 Knowledge + mock | TODO | — | — |
| M4 Live AI + eval | TODO | — | Cần chọn provider và cấu hình secret/budget |
| M5 Portfolio release | TODO | — | — |

Các trạng thái: TODO, IN_PROGRESS, BLOCKED, DONE. Chỉ DONE khi có bằng chứng đạt gate.

## Quyết định cần ghi khi triển khai

- [x] ADR-001: phiên bản runtime/packages/containers và structure (`docs/adr/ADR-001-stack-and-structure.md`).
- [ ] ADR-002: session/CSRF + authorization và schema constraints.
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
