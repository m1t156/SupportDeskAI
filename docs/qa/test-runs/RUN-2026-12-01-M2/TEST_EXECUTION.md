# Test Run RUN-2026-12-01-M2

- Build/commit: `4597433` + M2 working tree changes (trước commit M2)
- Môi trường/browser/OS: Windows (Node `v20.19.4`, npm `11.4.2`), Docker `29.10.1` (`pgvector/pgvector:0.8.7-pg17`, `redis:7.4-alpine`), Next.js proxy `http://localhost:3000` -> Express API `http://localhost:4000`
- Seed và policy version: `fixtures/seed-scenarios.json` v1.0 (`synthetic=true`), `POLICY_DEMO_v1.md`
- Clock/timezone: Injectable clock (`2026-12-01T03:00:00Z`) cho API/unit tests; `Asia/Ho_Chi_Minh` hiển thị trên UI
- Provider mode: NO LLM (M2 chỉ hỗ trợ manual draft và gửi mô phỏng trong DB)
- Model/prompt/retrieval config (nếu LIVE): N/A
- Người thực hiện, thời điểm: Agent (Automated Unit + Real DB Integration + Live HTTP Proxy E2E), `2026-12-01`

| Case ID | Actual result | Status | Evidence | Bug ID |
|---|---|---|---|---|
| TC-042 | Gửi trước duyệt trả `409 APPROVAL_REQUIRED`, `0` outbound trong DB | PASS | `tests/api/m2-review-workflow.integration.test.ts` + Live proxy E2E | — |
| TC-043 | Draft `APPROVED` khi edit tăng revision (`+1`), đặt lại `DRAFT`, xóa `approvalHash`/`approvedBy`/`approvedAt`/`approvedRevision`; send sau edit bị `409 APPROVAL_REQUIRED` | PASS | `tests/api/m2-review-workflow.integration.test.ts` + Live proxy E2E | — |
| TC-044 | BVA độ dài draft text (`0`, `1`, `4000`, `4001` Unicode code points kể cả emoji `😀`): `0` và `4001` bị `422`, `1` và `4000` hợp lệ | PASS | `tests/unit/m2-draft-logic.test.ts` | — |
| TC-045 | Tab 1 edit rev 1 -> rev 2; Tab 2 approve rev 1 bị `409 VERSION_CONFLICT` | PASS | `tests/api/m2-review-workflow.integration.test.ts` | — |
| TC-046 | Tăng `Workspace.kbRevision` sau duyệt -> approve/send trả `409 STALE_CONTEXT`, `0` outbound | PASS | `tests/api/m2-review-workflow.integration.test.ts` | — |
| TC-047 | Thêm `INBOUND` (tăng `ticket.version`) sau duyệt -> send trả `409 STALE_CONTEXT`, `0` outbound | PASS | `tests/api/m2-review-workflow.integration.test.ts` | — |
| TC-048 | Gửi thành công key K -> `201` (`WAITING_CUSTOMER`, 1 outbound). Sau khi thêm `INBOUND` (tăng version), replay key K + payload cũ vẫn trả `201` (`X-Idempotent-Replay: true`) cùng `outboundMessage.id`, tổng outbound vẫn `1` | PASS | `tests/api/m2-review-workflow.integration.test.ts` + Live proxy E2E | — |
| TC-049 | Reuse key K với `expectedRevision` khác -> `409 IDEMPOTENCY_CONFLICT`, không mutate DB | PASS | `tests/api/m2-review-workflow.integration.test.ts` | — |
| TC-050 | Race đồng thời 2 key khác nhau (`key-race-alpha` & `key-race-beta`) + race 2 request cùng key trên 1 `APPROVED` draft -> chỉ có đúng `1` outbound trong PostgreSQL (`Message_outboundDraftId_key`), key thứ hai bị `409 ALREADY_SENT`; cùng key race cùng replay `201` nhờ `SELECT ... FOR UPDATE` | PASS | `tests/api/m2-review-workflow.integration.test.ts` | — |
| TC-056 | `GET /api/v1/audit-events` trả đủ `draft.created`, `draft.edited`, `draft.approved`, `draft.sent` kèm `actorId`, `entityId`, `requestId`, `metadata` (`simulated: true`), cô lập theo workspace (`AGENT_B` nhận `[]`) | PASS | `tests/api/m2-review-workflow.integration.test.ts` + Live proxy E2E | — |
| UI-LIVE-CHROME | Kiểm thử tương tác DOM 2 tab trên trình duyệt Chrome qua `chrome_devtools` MCP | BLOCKED | Chrome remote debugging (`DevToolsActivePort`) chưa bật và Playwright Chromium chưa cài (thuộc M5); đã xác minh SSR HTML `200` cho `/login`, `/tickets`, `/tickets/[id]`, `/audit` và luồng qua proxy `localhost:3000` bằng Node HTTP E2E | — |
| TC-001..TC-028 (trừ TC-007, TC-021 AI) | Regression M1 chạy lại sau thay đổi M2: `11/11` M1 DB integration + `7/7` M1 unit PASS | PASS | `tests/api/m1-core-desk.integration.test.ts`, `tests/unit/m1-rules-and-transitions.test.ts` | — |
| TC-007, TC-021(AI), TC-029..TC-041, TC-051..TC-055, TC-057..TC-066 | Thuộc phạm vi M3–M5 (Knowledge, Mock/Live AI, Budget/Worker, Playwright, Eval) | NOT_RUN | Chưa triển khai ở M2 | — |

## Ghi chú và retest

- **Defect concurrency phát hiện trong lần test M2 đầu tiên (đã sửa và retest PASS):**
  1. `tests/api/m1-core-desk.integration.test.ts` và `m2-review-workflow.integration.test.ts` chạy song song cùng reset DB test gây `Unique constraint failed: Order_pkey` → cập nhật `test:integration` chạy `--no-file-parallelism`.
  2. Race hai request đồng thời dùng **cùng** `Idempotency-Key` trên một `APPROVED` draft khiến request thứ hai nhận `409 ALREADY_SENT` thay vì replay `201` → bổ sung `SELECT "id" FROM "Draft" ... FOR UPDATE` ở đầu `sendDraft` transaction trong `packages/db/src/draft-repository.ts`, retest PASS `7/7`.
- **Chi tiết SQL / Constraints bảo đảm toàn vẹn:**
  - `Message_outboundDraftId_key` (`@unique` trên `Message.outboundDraftId`).
  - `IdempotencyRecord_workspaceId_actorId_route_key_key` (`@@unique([workspaceId, actorId, route, key])`).
  - Conditional optimistic update theo `Draft.revision` và `Ticket.version` trong `prisma.$transaction`.

