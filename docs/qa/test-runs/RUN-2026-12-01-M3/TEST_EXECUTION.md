# Test Execution Report — M3 Knowledge & Mock AI (RUN-2026-12-01-M3)

- **Run ID:** `RUN-2026-12-01-M3`
- **Ngày thực hiện:** `2026-12-01`
- **Milestone:** M3 — Knowledge Ingestion (`.txt`/`.md`/text `.pdf`), `DocumentVersion`/`Chunk`/Publish/Archive, Outbox + BullMQ Worker, Mock AI Provider & Citation Integrity
- **Cơ sở dữ liệu & Queue:** Docker `pgvector/pgvector:0.8.7-pg17` (`localhost:5432`) & `redis:7.4-alpine` (`localhost:6379`)
- **Provider mode:** `AI_PROVIDER_MODE=mock` (NO live API keys; **không dùng kết quả mock để kết luận chất lượng AI thật**)

## 1. Lệnh xác minh tự động (No-key CI) đã chạy sau lần sửa cuối

| Kiểm tra | Lệnh | Kết quả | Chi tiết |
|---|---|---|---|
| Static lint | `npm run lint` | PASS | `0` errors, `0` warnings across monorepo |
| TypeScript check | `npm run typecheck` | PASS | 7/7 workspaces (`contracts`, `domain`, `ai`, `db`, `api`, `worker`, `web`) |
| Unit & contract | `npm test` | PASS | 5 files, `24 / 24` PASS (`m3-ingestion-and-mock.test.ts` 5/5 + M0/M1/M2 regression 19/19) |
| Real DB + Redis integration | `npm run test:integration` | PASS | 4 files, `23 / 23` PASS (`m3-knowledge-and-mock-ai.integration.test.ts` 4/4 + `m2` 7/7 + `m1` 11/11 + `readiness` 1/1) |
| Production build | `npm run build` | PASS | `packages/*`, `@supportdesk/api`, `@supportdesk/worker`, `@supportdesk/web` (Next.js 16.4.6 gồm `/knowledge`) |
| Database reset & seed | `npm run db:reset` | PASS | `21` symbolic codes mapped từ `seed-scenarios.json` (`synthetic=true`) |
| Worker dependency probe | `npx tsx apps/worker/src/index.ts --check-once` | PASS | `mode: "mock"`, `postgres: "ok"`, `pgvector: "ok"`, `redis: "ok"` |

## 2. Kết quả chi tiết các test case CSV phạm vi M3 (`R07`–`R10`, `R12`, `TC-007`, `TC-021`)

| Case ID | Requirement | Kịch bản kiểm thử | Kết quả | Bằng chứng / Ghi chú |
|---|---|---|---|---|
| `TC-007` | R02 | `AGENT_A` bị chặn `403 FORBIDDEN` khi upload hoặc publish tài liệu; UI `/knowledge` ẩn khu vực Upload/Publish/Archive với `AGENT` | **PASS** | `m3-knowledge-and-mock-ai.integration.test.ts` + inspection `apps/web/src/app/knowledge/page.tsx` |
| `TC-021` | R05 | `INTERNAL_NOTE` và PII (`syntheticEmail`) hoàn toàn bị loại khỏi `DraftGenerationRequest` gửi tới AI provider | **PASS** | `capturingProvider` trong `m3-knowledge-and-mock-ai.integration.test.ts` xác nhận payload không chứa note nội bộ hay `@` |
| `TC-029` | R07 | Upload `.txt`/`.md` trả `202 PROCESSING`, worker tách chunk và đưa version về `READY` (nhưng `activeVersionId` vẫn `null` đến khi Admin Publish) | **PASS** | Unit + API/Worker integration |
| `TC-030` | R07 | Từ chối file `5 MiB + 1` (`413`), file `.exe` đổi đuôi `.pdf` (`415`), binary `\0` (`415`); không để lại orphan DB/file | **PASS** | `validateUploadFile` unit + integration (`document.count() === 0`) |
| `TC-031` | R07 | Upload PDF có text layer (1 trang & 50 trang) trích xuất đúng `page` và `text` | **PASS** | `pdf-lib` real PDF generation trong `m3-ingestion-and-mock.test.ts` & integration (`v2` PDF) |
| `TC-032` | R07 | PDF `> 50` trang (`51` trang -> `PDF_TOO_MANY_PAGES`), PDF trống/scan (`TEXT_EXTRACTION_EMPTY`), PDF hỏng (`PDF_MALFORMED`) thất bại sạch (`FAILED`); `v1` đang publish vẫn nguyên vẹn | **PASS** | Unit (`51` pages / blank / malformed) + integration (`activeVersionId` giữ nguyên `v1`) |
| `TC-033` | R08 | Publish version đang `PROCESSING` bị chặn `422 DOCUMENT_NOT_READY`; chỉ publish được khi `READY` và tăng `kbRevision` atomically | **PASS** | `m3-knowledge-and-mock-ai.integration.test.ts` |
| `TC-034` | R08 | Hai request publish đồng thời cùng `expectedKbRevision` cho kết quả `[200, 409]` | **PASS** | `Promise.all` concurrent publish trong `m3-knowledge-and-mock-ai.integration.test.ts` |
| `TC-035` | R08 | Archive document làm `kbRevision` tăng, AI draft cũ tự thành `STALE` (`KB_REVISION_CHANGED`), active retrieval loại trừ doc đã archive nhưng `DraftCitation` lịch sử vẫn còn đọc được | **PASS** | Integration test kiểm tra `retrieveActiveChunksKeyword` = `[]` và `GET /tickets/:id/drafts` giữ nguyên `citations` |
| `TC-036` | R01 | Cross-workspace `GET /document-versions/:id`, `/source`, `GET /ingestion-runs/:id`, `GET /generation-runs/:id` trả `404`; publish chéo workspace bị chặn `[403, 404]` | **PASS** | `AGENT_B` kiểm thử chéo `WS-A` |
| `TC-037` | R01 | Retrieval (`retrieveActiveChunksKeyword`) của `WS-B` và chunk chưa publish của `WS-A` tuyệt đối không trả về chunk ngoài phạm vi/chưa publish | **PASS** | `m3-knowledge-and-mock-ai.integration.test.ts` |
| `TC-038` | R09 | `POST /tickets/:id/generations` trả `202 QUEUED`, hỗ trợ replay theo `Idempotency-Key` (`X-Idempotent-Replay: true`) và chặn sai payload (`409 IDEMPOTENCY_CONFLICT`) | **PASS** | Integration test + worker |
| `TC-039` | R09 | Mock provider tạo `Draft` (`origin: AI`, `state: DRAFT`) với `citations` trỏ vào `retrievedChunks` và `supportingQuote` là substring chính xác; sau đó duyệt (`approve`) và gửi mô phỏng (`send`) thành công | **PASS** | Integration test end-to-end |
| `TC-040` | R10 | Mock mode `invalid_json`, `invalid_enum`, `unknown_source`, và trích dẫn bịa không nằm trong `chunk.text` bị `validateModelDraftOutput` chặn ngay với `INVALID_MODEL_OUTPUT` (chỉ `1` attempt, không retry loop) | **PASS** | Unit + integration |
| `TC-041` | R10 | Ticket nhận message mới (`version` tăng) khi job đang `QUEUED` -> worker re-validate phát hiện sai ngữ cảnh -> đánh dấu `GenerationRun` là `CANCELLED`, không tạo draft | **PASS** | Integration test (`TC-041`) |
| `TC-051` | R12 | Lỗi transient (`429`/`timeout`) retry có giới hạn tối đa `3` lần và ghi đủ `UsageLedger` mỗi attempt; ca lỗi tạm thời 2 lần rồi thành công ở lần 3 kết thúc `SUCCEEDED` | **PASS** | Integration test |
| `TC-052` | R12 | Lỗi auth provider (`401`) dừng ngay sau `1` attempt (`retryable=false`, `PROVIDER_AUTH_ERROR`) | **PASS** | Integration test |
| `TC-054` | R12 | Khi Redis down (`127.0.0.1:6399`), `Outbox` giữ nguyên `dispatchedAt: null`; khi Redis khôi phục, `OutboxDispatcher` đẩy job vào BullMQ và `Worker` thật xử lý thành công (`SUCCEEDED`) | **PASS** | Real Redis + BullMQ `Queue`/`Worker` integration test |
| `TC-055` | R12 | Mô phỏng crash worker (`crashBeforeCommit`) trước khi commit DB và chạy lại job cùng `generationRunId`: chỉ tạo duy nhất `1` `Draft` | **PASS** | Integration test (`prisma.draft.count({ where: { runId } }) === 1`) |

## 3. Hạn chế được ghi nhận minh bạch

1. **Mock AI ≠ đánh giá chất lượng AI thật:** Toàn bộ kiểm thử M3 chạy với `MockAiProvider` (`AI_PROVIDER_MODE=mock`). Đánh giá chất lượng retrieval/generation trên model thật thuộc **M4 (AI Evaluation)**.
2. **Playwright E2E trình duyệt cho `/knowledge` và modal trích dẫn:** Đã hoàn tất SSR/Next.js production build (`npm run build` PASS) và kiểm tra TypeScript/ESLint React Compiler; kiểm thử trình duyệt E2E tự động + Accessibility thuộc phạm vi **M5**.

## 4. Defect thực tế ghi nhận khi thao tác tay & Retest (DEF-M3-004, DEF-M3-005)

| Defect ID | Phát hiện lúc | Mô tả lỗi thực tế | Nguyên nhân gốc | Khắc phục & Test hồi quy | Trạng thái retest |
|---|---|---|---|---|---|
| `DEF-M3-004` | Manual upload `prompt.txt` trên UI (`22:57`) | File `.txt` upload qua `/knowledge` chuyển sang `FAILED` (`errorCode: INGESTION_FAILED` trong bảng `DocumentVersion`) | `.env` khai báo đường dẫn tương đối `STORAGE_LOCAL_DIR=./storage/documents`. Khi chạy `npm run dev:api` và `npm run dev:worker` qua npm workspaces (`cwd` lần lượt là `apps/api` và `apps/worker`), API lưu file vào `apps/api/storage/documents/...` còn Worker đọc ở `apps/worker/storage/documents/...` -> lỗi `ENOENT` | Sửa `LocalPrivateStorage` trong [storage.ts](../../../../packages/ai/src/storage.ts) để tự neo đường dẫn tương đối vào thư mục gốc monorepo (`findMonorepoRoot(startDir)`). Bổ sung test hồi quy trong `tests/unit/m3-ingestion-and-mock.test.ts` và `tests/api/m3-knowledge-and-mock-ai.integration.test.ts` (mô phỏng ghi từ `apps/api`, đọc từ `apps/worker`) | **FIXED & PASS** (đã xác minh cả 2 `cwd` cùng trỏ `F:\SupportDesk AI\storage\documents`; cần restart `dev:api` & `dev:worker` để nạp bản `@supportdesk/ai` mới build) |
| `DEF-M3-005` | Chạy `npm run test:integration` khi `dev:worker` đang mở (`23:00`) | Case `TC-054` fail (`Expected: SUCCEEDED, Received: FAILED`) | `dev:worker` đang chạy ngoài terminal tranh lấy job BullMQ trên queue mặc định của Redis, nhưng file test nằm trong `os.tmpdir()` | Thêm tùy chọn `prefix` cho `OutboxDispatcher` và cô lập hàng đợi test (`supportdesk_test_<ts>`) trong `TC-054` + dọn queue sau khi chạy | **FIXED & PASS** (`23/23` integration tests PASS ngay cả khi `dev:worker` đang chạy nền) |

## 5. Xác nhận Live Proxy E2E & Chốt cổng Retest cuối (`23:19`)

- **Live Proxy E2E (`http://localhost:3000` Web UI + API `:4000` + Live `dev:worker` + Redis + Postgres):** **PASS**
  - SSR `200` cho `/login`, `/tickets`, `/knowledge`, `/audit`.
  - `AGENT_A` bị chặn `403` khi upload qua `/api/v1/documents`.
  - `ADMIN_A` upload `.md` qua Next.js proxy → `202` → `dev:worker` xử lý thật sang `READY` (`SUCCEEDED`) nhưng `activeVersionId` vẫn `null` (`READY ≠ PUBLISHED`) → `ADMIN_A` Publish (`kbRevision: 2`) → Claim ticket → `POST /tickets/:id/generations` (`202`) → `dev:worker` tạo AI draft (`origin: AI`, `citationCount: 1`) → Approve → Send (`201`, `state: SENT`).
- **Bộ lệnh retest tổng thể chạy sau sửa cuối (`23:15–23:19`):** `npm run lint` (`0` errors), `npm run typecheck` (`7/7` workspaces PASS), `npm test` (`24/24` PASS), `npm run test:integration` (`23/23` PASS), `npm run build` (PASS), `npm run db:reset` (PASS, `21` symbolic codes), `npx tsx apps/worker/src/index.ts --check-once` (PASS).



