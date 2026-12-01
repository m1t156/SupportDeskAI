# Test Summary — M1 Core Desk (RUN-2026-12-01-M1)

## Scope và môi trường

- **Phạm vi kiểm thử:** Milestone M1 Core Desk (`R01`–`R06`: Auth/Session/CSRF/Rate limit, Workspace & Role isolation, Ticket CRUD + cursor pagination, State transition + optimistic locking, Internal note / Inbound message, Order linking + deterministic 48h/7d policy window rules).
- **Loại trừ trong M1:** Knowledge upload/publish (`R07`–`R08`, `TC-007`), Retrieval/AI generation (`R09`–`R10`, phần kiểm tra prompt của `TC-021`), Draft approval/idempotent send (`R11`), Budget/Rate limit AI (`R12`), Metrics/Eval/Playwright (`R13`–`R16`).
- **Môi trường:** Local Windows (Node `v20.19.4`, npm `11.4.2`), Docker `29.10.1` (`pgvector/pgvector:0.8.7-pg17`, `redis:7.4-alpine`), dữ liệu seed từ `supportdesk-ai-plan/fixtures/seed-scenarios.json` (`synthetic=true`), provider mode: **NO LLM / MOCK** (M1 không dùng mô hình AI).
- **Ngày thực hiện:** `2026-12-01`.
- **Chi tiết từng case:** [TEST_EXECUTION.md](test-runs/RUN-2026-12-01-M1/TEST_EXECUTION.md).

## Kết quả

### 1. Theo bộ `MANUAL_TEST_CASES.csv` (66 cases toàn dự án)
- **Planned (toàn dự án):** `66`
- **Planned (trong phạm vi đầy đủ của M1 — R01..R06 trừ `TC-007` M3 và phần AI prompt của `TC-021`):** `26`
- **Executed:** `26` (kết hợp kiểm thử tự động API/Unit + user manual walkthrough)
- **PASS:** `26`; **FAIL:** `0`; **BLOCKED:** `0`; **NOT_RUN:** `40` (`TC-007`, `TC-021` chờ xác nhận phần prompt M3 dù phần Core Desk đã PASS, và `TC-029..TC-066` thuộc M2–M5)
- **Execution coverage:** `26 / 26` (`100%`) trong phạm vi đầy đủ M1; `26 / 66` (`39.4%`) trên toàn bộ danh mục MVP
- **Pass rate (trên số case đã thực thi):** `26 / 26` (`100%`)

### 2. Bộ kiểm thử tự động đã chạy sau chỉnh sửa cuối
- **Unit & HTTP contract (`npm test`):** `3` files, `15 / 15` PASS (`domain-contracts`, `m1-rules-and-transitions`, `health`).
- **Integration trên PostgreSQL + Redis thật (`npm run test:integration`):** `2` files, `12 / 12` PASS (`readiness`, `m1-core-desk`).
- **Static & Build gates:** `npm run lint` (`0` errors, `0` warnings), `npm run typecheck` (7 workspaces PASS), `npm run build` (PASS), `npm run db:reset` (PASS, `21` symbolic codes).
- **Flakiness / Retry:** `0` retry, `0` test bị skip hoặc nới lỏng assertion.
- **AI eval:** `NOT_RUN` (chưa đến M4; không gộp test logic rule engine hay mock vào chất lượng AI).

## Defects và rủi ro còn lại

| Bug | Severity | Trạng thái | Ảnh hưởng | Quyết định |
|---|---|---|---|---|
| Không phát hiện defect hở trên phạm vi M1 | — | — | — | Chấp nhận đóng cổng M1 |

*Rủi ro / lưu ý vận hành đã ghi nhận:* Khi thay đổi `DEMO_SEED_PASSWORD` trong `.env`, cần chạy `npm run db:seed` (hoặc `db:reset`) để đồng bộ hash mật khẩu vào DB; các nút UI kiểm thử sâu cho `OUTBOUND` / `WAITING_CUSTOMER` sẽ được mở ở **M2**.

## Khuyến nghị release

**CONDITIONAL GO (đối với Milestone M1 Core Desk nội bộ) / NO-GO cho production release:** Đạt toàn bộ cổng nghiệm thu kỹ thuật và nghiệp vụ của **M1 Core Desk** (`R01`–`R06` Core Desk); đủ điều kiện chốt **M1 = `DONE`** và chuyển sang triển khai **M2 (Review workflow: Manual draft, revision, approval hash, idempotent send, audit)**. Chưa đủ điều kiện phát hành MVP đầy đủ cho đến khi hoàn thành M2–M5 và các gate trong `SUPPORTDESK_AI_MVP_BLUEPRINT.md` §12.1.
