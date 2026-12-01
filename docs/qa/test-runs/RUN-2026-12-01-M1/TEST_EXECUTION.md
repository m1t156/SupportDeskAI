# Test Run RUN-2026-12-01-M1

- Build/commit: `f757b17` + M1 working tree changes (trước commit M1)
- Môi trường/browser/OS: Windows (Node `v20.19.4`, npm `11.4.2`), Docker `29.10.1` (`pgvector/pgvector:0.8.7-pg17`, `redis:7.4-alpine`), trình duyệt local (`http://localhost:3000`)
- Seed và policy version: `fixtures/seed-scenarios.json` v1.0 (`synthetic=true`), `POLICY_DEMO_v1.md`
- Clock/timezone: Test tự động dùng injectable clock (`2026-12-01T03:00:00Z`); UI hiển thị `Asia/Ho_Chi_Minh`
- Provider mode: MOCK / NO LLM (M1 không sử dụng LLM)
- Model/prompt/retrieval config (nếu LIVE): N/A
- Người thực hiện, thời điểm: Người dùng (Manual UI walkthrough) + Agent (Automated retest), `2026-12-01`

| Case ID | Actual result | Status | Evidence | Bug ID |
|---|---|---|---|---|
| TC-001 | Đăng nhập `AGENT_A` trả `200`, cookie `sd_session` (`HttpOnly`, `SameSite=Lax`), `/me` đúng role `AGENT` & workspace `WS-A`, không lộ `passwordHash` | PASS | `tests/api/m1-core-desk.integration.test.ts` + User manual UI | — |
| TC-002 | Sai password và email không tồn tại trả cùng thông báo lỗi chung `401 UNAUTHORIZED` | PASS | `tests/api/m1-core-desk.integration.test.ts` + User manual UI | — |
| TC-003 | 5 lần sai bị xử lý `401`, lần 6 trả `429 RATE_LIMITED` + `Retry-After`; đổi chữ hoa/thường email không bypass | PASS | `tests/api/m1-core-desk.integration.test.ts` | — |
| TC-004 | `POST /auth/logout` với CSRF trả `204`, revoke session trong DB; request sau trả `401` | PASS | `tests/api/m1-core-desk.integration.test.ts` | — |
| TC-005 | Session hết hạn đúng mốc idle 30m và không vượt quá absolute cap 8h dù có activity liên tục | PASS | `tests/api/m1-core-desk.integration.test.ts` | — |
| TC-006 | Mutation thiếu CSRF, sai CSRF hoặc Origin ngoài allowlist bị chặn `403 FORBIDDEN` | PASS | `tests/api/m1-core-desk.integration.test.ts` | — |
| TC-007 | Chưa triển khai Knowledge publish (thuộc M3) | NOT_RUN | Scope M3 | — |
| TC-008 | `AGENT_B` gọi detail ticket/order hoặc mở URL ticket `WS-A` trả `404 NOT_FOUND`, không lộ dữ liệu `WS-A` | PASS | `tests/api/m1-core-desk.integration.test.ts` + User manual UI | — |
| TC-009 | Gửi `workspaceId` của `WS-A` qua query/header dưới session `AGENT_B` không lấy được dữ liệu `WS-A` | PASS | `tests/api/m1-core-desk.integration.test.ts` | — |
| TC-010 | List/search dưới `AGENT_B` chỉ trả dữ liệu `WS-B` | PASS | `tests/api/m1-core-desk.integration.test.ts` + User manual UI | — |
| TC-011 | `POST /tickets` tạo ticket `OPEN`, gắn customer hợp lệ, tạo initial `INBOUND`, trả `version=1`, ghi `AuditEvent` | PASS | `tests/api/m1-core-desk.integration.test.ts` + User manual UI | — |
| TC-012 | Subject 4 và 151 code points (kể cả emoji) bị `422`; 5 và 150 code points hợp lệ | PASS | `tests/unit/m1-rules-and-transitions.test.ts` + User manual UI | — |
| TC-013 | Body chỉ spaces và 10.001 code points bị `422`; 1 và 10.000 hợp lệ | PASS | `tests/unit/m1-rules-and-transitions.test.ts` + User manual UI | — |
| TC-014 | 25 tickets trùng `updatedAt`: phân trang cursor `limit=20` + page 2 trả đủ 25 ID không trùng/thiếu | PASS | `tests/api/m1-core-desk.integration.test.ts` | — |
| TC-015 | `AGENT_A` claim ticket `OPEN` `v1` -> `IN_PROGRESS`, `assigneeId=AGENT_A`, `v2`, ghi `AuditEvent` | PASS | `tests/api/m1-core-desk.integration.test.ts` + User manual UI | — |
| TC-016 | 2 request claim đồng thời cùng `expectedVersion=1` -> 1 thành công `200`, 1 nhận `409 VERSION_CONFLICT` | PASS | `tests/api/m1-core-desk.integration.test.ts` + User manual UI | — |
| TC-017 | Chặn đường nhảy trạng thái `OPEN -> resolve`, `PATCH` chứa `status=CLOSED` (`422`), `OPEN -> close` | PASS | `tests/api/m1-core-desk.integration.test.ts` + `m1-rules-and-transitions.test.ts` | — |
| TC-018 | `IN_PROGRESS` chưa có `OUTBOUND` resolve bị `409`; có `OUTBOUND` + reason rỗng bị `422`; hợp lệ -> `RESOLVED` | PASS | `tests/api/m1-core-desk.integration.test.ts` + User manual UI (chặn `409`) | — |
| TC-019 | Thêm `INBOUND` trên ticket `RESOLVED`/`WAITING_CUSTOMER` -> `201` và chuyển `IN_PROGRESS` trong cùng transaction | PASS | `tests/api/m1-core-desk.integration.test.ts` + `m1-rules-and-transitions.test.ts` | — |
| TC-020 | `AGENT` close bị `403`; `ADMIN` close `RESOLVED` -> `CLOSED`; mọi mutation sau `CLOSED` bị `409 TICKET_CLOSED` | PASS | `tests/api/m1-core-desk.integration.test.ts` | — |
| TC-021 | M1 xác minh tạo/hiển thị `INTERNAL_NOTE` tách biệt và giữ status; phần không lọt vào prompt AI chờ M3 | NOT_RUN | Phần Core Desk đã test ở M1 (`m1-core-desk.integration.test.ts`); phần prompt AI chờ M3 | — |
| TC-022 | Link `O-A-01` cho ticket của `C-A-01` thành công `200`, tính `75.000 VND`, tăng `version` | PASS | `tests/api/m1-core-desk.integration.test.ts` + User manual UI | — |
| TC-023 | Link `O-A-OTHER` (thuộc `C-A-02` cùng `WS-A`) cho ticket `C-A-01` bị `422 ORDER_CUSTOMER_MISMATCH` | PASS | `tests/api/m1-core-desk.integration.test.ts` | — |
| TC-024 | Link `O-B-01` (thuộc `WS-B`) từ `AGENT_A` bị `404 NOT_FOUND`, không lộ dữ liệu đơn | PASS | `tests/api/m1-core-desk.integration.test.ts` | — |
| TC-025 | Mốc `47:59:59` và `48:00:00` -> `WITHIN_WINDOW`; `48:00:01` -> `OUTSIDE_WINDOW` | PASS | `tests/unit/m1-rules-and-transitions.test.ts` + User manual UI | — |
| TC-026 | Mốc `7d - 1s`, `7d` với `unopened=true` -> `WITHIN_WINDOW`; `+1s` hoặc `false` -> `OUTSIDE_WINDOW`; `null` -> `NEEDS_FACTS` | PASS | `tests/unit/m1-rules-and-transitions.test.ts` | — |
| TC-027 | Đơn `SHIPPED` / `deliveredAt=null` / `deliveredAt > reportedAt` -> `NEEDS_FACTS`, không tính elapsed âm | PASS | `tests/unit/m1-rules-and-transitions.test.ts` + User manual UI | — |
| TC-028 | Tính số lượng thiếu `1->2`, `0->3`; `-1`, `4`, `1.5` bị `422 VALIDATION_ERROR`; tiền integer chính xác | PASS | `tests/unit/m1-rules-and-transitions.test.ts` | — |
| TC-029..TC-066 | Thuộc phạm vi M2–M5 (Draft/Approval/Send, Knowledge/RAG, Eval, Playwright E2E) | NOT_RUN | Chưa triển khai ở M1 | — |

## Ghi chú và retest

- Trong quá trình kiểm thử thủ công ban đầu của user, phát hiện lệch mật khẩu do DB được seed trước khi cập nhật `DEMO_SEED_PASSWORD` trong `.env`; đã chạy `npm run db:reset`, restart API server và bổ sung nút chọn nhanh email tài khoản demo (không lộ mật khẩu) trên `/login`.
- Toàn bộ retest tự động sau thay đổi cuối (`npm run lint`, `npm run typecheck`, `npm test`, `npm run test:integration`, `npm run build`, `npm run db:reset`) đều chạy sạch với `0` retry và `0` flakiness.

