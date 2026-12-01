# SupportDesk AI — MVP Blueprint & QA Portfolio

Phiên bản: 1.0 · Ngày: 01/12/2026 · Chủ dự án: Nguyễn Ngọc Minh

**Trạng thái: tài liệu thiết kế để triển khai, chưa có ứng dụng hoặc kết quả kiểm thử.** Các chỉ tiêu bên dưới là mục tiêu nghiệm thu đề xuất, không phải kết quả đã đạt. Chính sách, khách hàng và đơn hàng mẫu hoàn toàn giả lập.

## 0. Cách sử dụng bộ tài liệu

1. Giải nén cả bộ vào một repository mới. Đọc tài liệu này trước.
2. Đọc `ANTIGRAVITY_START_HERE.md`; đưa prompt khởi động cho Antigravity và chỉ thực hiện milestone M0 trước.
3. Dùng `qa/TEST_PLAN.md` và `qa/MANUAL_TEST_CASES.csv` để kiểm thử sau mỗi milestone.
4. Mọi test ban đầu là `NOT_RUN`. Chỉ cập nhật sau khi thực hiện trên một commit và môi trường xác định.
5. Đọc `qa/AI_EVALUATION.md` trước khi bật API mô hình thật. CI mặc định dùng mock.
6. Nếu đổi nghiệp vụ, cập nhật requirement, acceptance criteria, test data và test case cùng nhau; ghi quyết định vào ADR.

Tài liệu này là nguồn quyết định phạm vi. Hợp đồng API và schema chi tiết do agent triển khai phải tuân theo quy tắc tại đây. Các quyết định sản phẩm bên dưới đã được chọn làm mặc định để có thể bắt đầu code; chúng không phải yêu cầu thị trường hay quy định pháp luật.

## 1. Mục tiêu và bài toán

### 1.1 Người dùng và tình huống

Nhân viên CSKH của một cửa hàng online cần trả lời về giao thiếu hàng, hàng hỏng, đổi trả và trạng thái giao hàng. Họ thường phải đọc ticket, tra đơn và tìm chính sách trước khi soạn phản hồi. SupportDesk AI gom các bước đó vào một màn hình, gợi ý bản nháp có bằng chứng và yêu cầu người dùng duyệt trước khi gửi.

**Demo chuẩn:** ticket giao thiếu hàng → nhận xử lý → tra đơn đúng khách → tìm chính sách → AI soạn bản nháp kèm nguồn → nhân viên sửa/duyệt → gửi mô phỏng → khách phản hồi → xử lý và đóng ticket.

### 1.2 Ba năng lực cần chứng minh

| Hướng CV | Bằng chứng cần làm được |
|---|---|
| Backend/Full-stack | API, SQL, phân quyền, transaction, concurrency, job bất đồng bộ, deployment, thiết kế UI đầy đủ trạng thái |
| QA/Automation | Phân tích yêu cầu, EP/BVA/decision table/state transition, bug report, retest, API test, Playwright và CI |
| AI Application | Ingestion, retrieval, grounding, structured output, đánh giá AI, latency/cost và xử lý thất bại |

Không quảng bá đây là hệ thống tự động quyết định hoàn tiền hoặc một sản phẩm đã dùng trong doanh nghiệp. Nêu rõ portfolio MVP và số liệu thực đo.

### 1.3 Giả thuyết sản phẩm và cách kiểm chứng

- Giả thuyết: nhân viên soạn phản hồi nhanh hơn khi được cung cấp đúng chính sách và dữ liệu đơn.
- Cho 3–5 người dùng thử bộ tình huống giả lập; lấy đồng ý trước khi ghi thời gian/phản hồi.
- So sánh thủ công và có AI trên các tình huống tương đương; đảo thứ tự giữa người dùng để giảm hiệu ứng học.
- Ghi thời gian hoàn thành, mức sửa bản nháp, sai sót và cảm nhận. Mẫu nhỏ chỉ là pilot, không suy rộng thành kết quả thị trường.
- Nếu AI không giúp, vẫn giữ kết quả trung thực và phân tích nguyên nhân.

## 2. Hướng phát triển và phạm vi

### 2.1 Ba nấc hoàn thiện

| Nấc | Kết quả | Giá trị CV |
|---|---|---|
| A — Core Desk | Auth, ticket, đơn hàng, trạng thái, phản hồi mô phỏng, audit, manual/API test | Có thể bắt đầu trình bày năng lực software + manual testing |
| B — AI MVP | Kho chính sách, RAG, bản nháp, duyệt/gửi, xử lý lỗi, AI evaluation | Hoàn thành đề tài SupportDesk AI |
| C — Portfolio Release | Playwright, CI, deployment, benchmark và demo | Bằng chứng automation và sản phẩm có thể tái lập |

Hoàn thành A trước khi đầu tư tối ưu RAG. Không phát triển ba codebase khác nhau cho ba vị trí tuyển dụng.

### 2.2 Trong MVP

- Web responsive, giao diện tiếng Việt; nội dung phản hồi hỗ trợ VI/EN theo người dùng chọn.
- ADMIN và AGENT; hai workspace giả lập để chứng minh cách ly dữ liệu. Mỗi tài khoản demo chỉ có một membership hoạt động.
- Đăng nhập tài khoản seed; không có self-registration hoặc billing.
- Ticket nhập thủ công; inbound và outbound nằm trong ứng dụng.
- Tra đơn hàng seed nội bộ, không tích hợp Shopify hoặc hệ thống thật.
- Upload `.md`, `.txt`, PDF có lớp text; tối đa 5 MiB/file, PDF tối đa 50 trang.
- RAG từ phiên bản chính sách đã publish của đúng workspace; dẫn nguồn có version và page/section.
- Tạo, sửa, duyệt, gửi bản nháp. Gửi chỉ ghi một outbound message trong ứng dụng, UI ghi rõ "Gửi mô phỏng".
- Audit events, error handling, test data, AI eval và CI.

### 2.3 Để sau MVP

Email/Zalo thật; customer portal; OCR; speech; tự động hoàn tiền; tự chạy SQL do LLM sinh; multi-agent; fine-tuning; mobile native; billing; GraphRAG; autonomous browser agent; nhiều vector DB; phân tích CSAT thật. Không thêm vì muốn có nhiều từ khóa CV.

### 2.4 Quyết định stack

| Thành phần | Mặc định | Lý do |
|---|---|---|
| Web | Next.js + TypeScript | Tận dụng nền có sẵn; giao diện và trải nghiệm demo |
| API | Express + TypeScript + Zod | Gần stack HireAI, API tách rõ để học kiểm thử |
| Persistence | PostgreSQL + Prisma | Quan hệ, transaction, migration và bài tập SQL |
| Retrieval | pgvector trong PostgreSQL | Một nơi lưu dữ liệu; dùng exact search trước với tập tài liệu nhỏ |
| Async | BullMQ + Redis, một worker | Xử lý ingestion/generation; tận dụng kinh nghiệm queue đã có |
| LLM | Provider adapter, mock mặc định; một provider thật | Đổi nhà cung cấp ở ranh giới adapter, không xây hệ đa model phức tạp |
| Test | Vitest, Supertest, Postman, Playwright | Unit, HTTP integration, manual API và UI E2E |
| Dev/CI | Docker Compose, GitHub Actions | Môi trường có thể tái lập |

M0 phải kiểm tra phiên bản stable tương thích từ tài liệu chính thức, pin Node/package manager/container và lockfile. Không tự suy đoán phiên bản "mới nhất". Chốt provider/model/embedding ở M3 dựa trên khả năng truy cập và giá tại thời điểm triển khai; ghi model ID, dimension và ngày giá hiệu lực vào config/ADR. Không mặc định embedding dimension = 1536 hoặc 768.

Nếu ưu tiên Java trước khi bắt đầu, có thể thay API bằng Spring Boot/Spring AI, JUnit và Testcontainers; giữ business contract và QA. Không viết đồng thời hai backend. Blueprint v1 này chọn TypeScript.

## 3. Quy tắc nghiệp vụ chuẩn

### 3.1 Người dùng và dữ liệu

- Session cookie opaque, HttpOnly; Secure khi deploy HTTPS; SameSite=Lax. Session lưu ở server, revoke khi logout; idle expiry 30 phút, absolute expiry 8 giờ (config để test).
- Password hash bằng thư viện phù hợp; không tự viết crypto. Các tài khoản seed nhận mật khẩu từ environment, không commit mật khẩu.
- Mọi mutation dùng CSRF token và kiểm tra Origin; CORS chỉ allow origin được cấu hình. Browser gọi API cùng origin qua proxy.
- Workspace lấy từ session membership, không tin workspaceId ở client. ID ngoài workspace trả `404`, đúng workspace nhưng sai role trả `403`, chưa đăng nhập trả `401`.
- AGENT đọc/xử lý ticket và đơn của workspace; ADMIN có thêm quản lý knowledge, gán người xử lý và đóng ticket.
- Một ticket có một customerId bất biến trong MVP. Đơn liên kết phải cùng workspace và cùng customerId. LLM không được chọn workspace/customer hay tự xác thực khách bằng nội dung chat.
- Tạo ticket bằng form nội bộ chọn customer seed; AI không tạo danh tính khách. Không có public customer authentication trong v1.
- MVP coi initial inbound là lần đầu báo vấn đề của ticket; `firstIssueReportedAt` lấy từ receivedAt đó, không bị reset bởi reply/assignment/generation. Form nội bộ cho nhập thời gian lịch sử, không nhận thời gian tương lai; lưu riêng createdAt hệ thống để audit. Một vấn đề mới có thời hạn riêng phải tạo ticket mới.

### 3.2 Trạng thái ticket

| Từ | Sang | Trigger và điều kiện |
|---|---|---|
| OPEN | IN_PROGRESS | AGENT nhận ticket chưa gán cho ai; ADMIN có thể assign AGENT hợp lệ |
| IN_PROGRESS | WAITING_CUSTOMER | Gửi outbound thành công |
| WAITING_CUSTOMER | WAITING_CUSTOMER | Gửi bổ sung outbound hợp lệ |
| IN_PROGRESS | RESOLVED | Có ít nhất một outbound và message gần nhất là outbound; reason bắt buộc |
| WAITING_CUSTOMER | RESOLVED | Nhân viên xác nhận xử lý xong; reason bắt buộc |
| WAITING_CUSTOMER hoặc RESOLVED | IN_PROGRESS | Thêm inbound message của khách |
| RESOLVED | CLOSED | ADMIN đóng; reason bắt buộc |

Inbound vào OPEN/IN_PROGRESS giữ trạng thái hiện tại. CLOSED chỉ đọc: không nhận inbound, không generate/send, không sửa; API trả `409 TICKET_CLOSED`, hướng dẫn tạo ticket mới. Không có đường tắt OPEN → CLOSED hoặc WAITING_CUSTOMER → IN_PROGRESS qua endpoint status. Chuyển trạng thái do message phải nằm trong cùng transaction ghi message.

Ticket `version` tăng mỗi khi dữ liệu ticket, assignment, status, order link hoặc message thay đổi. Bản nháp giữ ticketVersion lúc tạo; thay đổi ticket khiến bản nháp cũ không được approve/send. Đây là lựa chọn đơn giản, bảo thủ cho MVP.

### 3.3 Quy tắc bản nháp

- Generate/edit/approve/send chỉ khi ticket là IN_PROGRESS hoặc WAITING_CUSTOMER.
- Generation và draft là hai đối tượng: GenerationRun = QUEUED/RUNNING/SUCCEEDED/FAILED/CANCELLED; Draft = DRAFT/APPROVED/SENT/DISCARDED. `isStale` tính từ snapshot hiện tại, không phải trạng thái persisted.
- Nội dung dài 1–4.000 ký tự Unicode code point sau trim. Input validation phải dùng cùng định nghĩa, không trộn UTF-16 `.length` với code point.
- Chỉnh sửa tăng draftRevision, đặt lại DRAFT, xóa approval hiện tại.
- Approval lưu actor, thời gian, approvedRevision và SHA-256 của đúng nội dung đã duyệt.
- Send yêu cầu draft APPROVED, hash/revision đúng, ticketVersion/orderVersion/kbRevision chưa đổi, role hợp lệ.
- Send transaction tạo một outbound, đánh dấu SENT, đổi ticket WAITING_CUSTOMER, tăng ticket.version và ghi audit.
- Hai người duyệt/sửa/gửi đồng thời: optimistic locking; bản thua trả `409 VERSION_CONFLICT`.
- Để giới hạn scope, AGENT được duyệt bản nháp mình tạo. Không gọi đây là four-eyes approval.
- Manual draft không cần provider; vẫn qua approval/send và phải kiểm tra dữ liệu nguồn theo nghiệp vụ.

### 3.4 Chính sách giả lập có thể kiểm thử

Nguồn đầy đủ: `fixtures/POLICY_DEMO_v1.md`. Quy tắc v1:

1. Báo thiếu hàng/hỏng hàng trong **48 giờ inclusive** từ deliveredAt đến thời điểm inbound đầu tiên báo vấn đề. Không tính theo thời điểm nhân viên mở ticket.
2. Đổi ý: yêu cầu trong **7 × 24 giờ inclusive**, hàng chưa mở/đã sử dụng = false. Nếu thiếu thông tin tình trạng, hỏi bổ sung; không tự suy diễn.
3. Hết hạn: chuyển nhân viên xem xét ngoại lệ, không hứa chấp nhận và không kết luận vĩnh viễn từ chối.
4. Hàng chưa giao hoặc thiếu deliveredAt: chưa kết luận đủ điều kiện; cần kiểm tra trạng thái/tra cứu.
5. Khiếu nại thiếu hàng: cần mã đơn, mã mặt hàng và số lượng thực nhận để mở bước xác minh. Hàng hỏng: cần mô tả và đề nghị bằng chứng ảnh; MVP không upload ảnh, chỉ mô phỏng lời yêu cầu.
6. Không có cam kết số ngày hoàn tiền, mức bồi thường hoặc thời gian ship bổ sung trong dữ liệu demo.
7. Tổng tiền/độ chênh/số giờ do code tính; mô hình chỉ diễn đạt kết quả. Tiền lưu integer minor units + currency, không dùng floating point.
8. Timestamp lưu UTC có timezone, hiển thị Asia/Ho_Chi_Minh; test dùng clock cố định `2026-12-01T03:00:00Z`.

Một rule engine nhỏ tính `WITHIN_WINDOW | OUTSIDE_WINDOW | NEEDS_FACTS` từ facts, không quyết định thanh toán. Kết quả cuối là gợi ý nhân viên xác minh, không phải quyết định hoàn tiền.

## 4. Requirement và acceptance criteria

| ID | Requirement | Điều kiện nghiệm thu chính |
|---|---|---|
| R01 | Login/logout/session | Đúng credential vào được; sai trả lỗi chung; logout revoke; expired trả 401 |
| R02 | Role và workspace isolation | AGENT không publish; mọi API list/detail/job/source không lộ workspace khác |
| R03 | Ticket list/create/filter | Tạo OPEN; subject 5–150 code point; body 1–10.000; pagination ổn định |
| R04 | Claim và trạng thái | Chỉ transition bảng §3.2; version conflict; audit đủ |
| R05 | Message/note | INBOUND/OUTBOUND/INTERNAL_NOTE phân biệt; note không hiển thị như lời khách và không vào prompt mặc định |
| R06 | Order context | Cùng customer/workspace; server tính số liệu; không gửi địa chỉ/điện thoại cho LLM |
| R07 | Knowledge ingestion | Admin upload hợp lệ; có PROCESSING/READY/FAILED; parser fail không publish |
| R08 | Publish/version/archive | Publish nguyên tử thay version active; revision tăng; archive loại khỏi retrieval |
| R09 | Retrieval và citation | Chỉ active workspace content; top-k đo được; ref đến đúng version/chunk/page |
| R10 | AI generation | 202 + runId; structured output hợp lệ; snapshot input; lỗi có mã; không auto-send |
| R11 | Human review/send | Sửa hủy approval; stale chặn; send idempotent; một outbound đúng nội dung duyệt |
| R12 | Failure/budget | Retry có giới hạn; không retry 400/401/schema invalid vô hạn; budget/rate limit server-side |
| R13 | Audit và metrics | Actor/action/object/time/requestId; số liệu tính từ record, không hardcode dashboard |
| R14 | UI/accessibility | Loading/empty/error/forbidden/stale; keyboard, focus, label; badge phân biệt AI/manual |
| R15 | CI và reproducibility | Fresh clone chạy được; mock suite không cần API key; test fail làm CI fail |
| R16 | AI evaluation | Dataset có expected facts/sources; tách dev/holdout; báo cáo gồm lỗi, chi phí, latency |

### 4.1 Luồng F01: xử lý thiếu hàng từ đầu tới cuối

Precondition: AGENT_A, ticket T-MISSING-48H thuộc workspace A/customer C-A-01, order O-A-01 giao lúc 2026-11-29T03:00:00Z; policy v1 active.

1. Agent login, filter OPEN, mở ticket; kiểm tra customer và timeline.
2. Nhận xử lý → IN_PROGRESS. API trả version mới.
3. Link O-A-01, xem mặt hàng; thời điểm báo vấn đề đúng 48h → WITHIN_WINDOW.
4. Generate với language=vi → QUEUED; UI polling không block thao tác đọc.
5. Worker retrieve policy, lấy safe order facts, gọi provider/mock và validate output.
6. UI hiện bản nháp, nguồn, snapshot và dòng yêu cầu nhân viên kiểm tra. Không hiện % confidence tự bịa.
7. Agent sửa câu chữ → revision tăng; approve đúng revision.
8. Send mô phỏng với idempotency key → một outbound, WAITING_CUSTOMER, audit.
9. Khách phản hồi bằng form inbound demo → IN_PROGRESS; draft trước đó không dùng lại.
10. Agent gửi phản hồi cuối, resolve có reason; ADMIN close.

### 4.2 Luồng F02: cập nhật chính sách khi đang xử lý

Admin upload v2 cùng document → processing; trong lúc này retrieval tiếp tục dùng v1. Ingestion READY không tự publish. Admin publish v2 → transaction switch pointer và tăng workspace.kbRevision. Draft tạo trước publish vẫn đọc được để audit nhưng approve/send trả `409 STALE_CONTEXT`; nhân viên tạo lại. Parser thất bại không làm mất v1.

### 4.3 Luồng F03: provider lỗi

Generate được nhận → provider 429/timeout/5xx → retry tối đa 3 attempts tổng cộng với backoff; hết lượt = FAILED có thông báo không lộ key. Ticket không tự đổi trạng thái. Người dùng vẫn tạo manual draft. Provider thành công sau khi ticket CLOSED → không tạo bản nháp gửi được; run CANCELLED với lý do context invalid.

### 4.4 Luồng F04: quyền và dữ liệu

Agent workspace B sửa URL sang ticket/order/source/run A → 404 cho cả API detail và download/poll. Agent A link đơn của customer khác cùng A → 422 ORDER_CUSTOMER_MISMATCH. Prompt yêu cầu đọc workspace B không làm thay đổi truy vấn phía server.

### 4.5 Luồng F05: cạnh tranh cập nhật

Hai tab cùng đọc version 3. Tab 1 claim/update thành version 4. Tab 2 mutation với expectedVersion=3 → 409; UI yêu cầu reload và không âm thầm ghi đè. Với send, cùng idempotency key + payload trả lại kết quả cũ; key cũ + payload khác trả 409; hai key khác nhau cho một draft vẫn chỉ tạo một outbound nhờ unique constraint.

## 5. UI và trải nghiệm

| Màn hình | Thành phần | Trạng thái bắt buộc |
|---|---|---|
| Login | Email/password, error chung | submitting, sai credential, rate limited |
| Ticket Inbox | Search, status, assignee, pagination, tạo ticket | empty workspace, no results, loading, fetch error |
| Ticket Detail | Timeline trái, customer/order panel, draft editor + sources bên phải | stale, provider failed, approval required, closed read-only |
| Knowledge | Document list, upload, version history, preview, publish/archive | processing, failed parser, no active version |
| QA/AI Metrics | Counts, filter date/model/prompt, eval report import | no data; mock/live phân biệt |
| Audit | Timeline actor/action/object/requestId | chỉ dữ liệu workspace; không raw prompt/PII |

Layout desktop ưu tiên màn hình ticket; mobile xếp panel theo tab. UI chỉ hiển thị thông tin người dùng cần quyết định. Token/model/prompt version đặt trong panel chi tiết, không chiếm màn hình xử lý ticket. Có nút copy requestId khi lỗi. Mọi field có label, error gần field, thao tác bằng keyboard và focus quay về đúng vị trí sau modal. Citation mở source preview đúng page/section, không chỉ hiện tên file.

## 6. Kiến trúc và cấu trúc repository

Một modular monolith, không microservices nghiệp vụ. Web, API, worker là các process khác nhau trong cùng repository; dùng chung domain/service và database.

```mermaid
flowchart TD
  U["Next.js UI"] --> A["Express API"]
  A --> D["PostgreSQL + pgvector"]
  A --> O["Outbox dispatcher"]
  O --> Q["Redis / BullMQ"]
  Q --> W["Worker"]
  W --> D
  W --> L["LLM adapter"]
  W --> F["Private document storage"]
```

Thư mục đề xuất: `apps/web`, `apps/api`, `apps/worker`, `packages/contracts`, `packages/domain`, `packages/ai`, `prisma`, `tests/api`, `tests/e2e`, `tests/fixtures`, `evals`, `docs/adr`, `docs/qa`, `infra`.

- Route/controller chỉ parse/auth/response; service xử lý nghiệp vụ; repository bắt buộc nhận workspaceId.
- Zod schema dùng chung contract; không expose Prisma models trực tiếp làm public DTO.
- Model/provider SDK chỉ xuất hiện trong adapter. Unit tests dùng fake adapter.
- PostgreSQL là nguồn trạng thái công việc; Redis chỉ vận chuyển job. Không xem queue event là transaction nghiệp vụ.
- Tạo run và outbox row trong cùng DB transaction; dispatcher enqueue theo runId, sau đó đánh dấu dispatched. Retry publish có thể trùng job, worker phải idempotent theo runId.
- Worker revalidate workspace/resource/context trước đọc và trước persist. Chỉ một kết quả được commit cho runId; external provider có thể đã bị gọi hai lần khi crash, không hứa exactly-once billing.
- Outbox undispatched được quét lại; job FAILED có retry thủ công tạo run mới, không sửa lịch sử cũ.
- Files local trên private volume cho dev; object storage private khi deploy. Không đặt upload trong web public directory; download qua authorization hoặc URL ngắn hạn sau kiểm tra quyền.

## 7. Mô hình dữ liệu

UUID nội bộ; public code hiển thị riêng; timestamps UTC; FK/unique constraints phải được migration và integration test.

| Entity | Trường quan trọng / ràng buộc |
|---|---|
| Workspace | id, name, kbRevision, dailyTokenBudget |
| User | id, email unique, passwordHash, isActive |
| Membership | userId, workspaceId, role ADMIN/AGENT; unique pair |
| Session | tokenHash, userId, activeWorkspaceId, idleExpiresAt, absoluteExpiresAt |
| Customer | id, workspaceId, displayName, syntheticEmail; unique(workspaceId,id) |
| Order | id, workspaceId, customerId, status, deliveredAt, version, currency; compound FK customer |
| OrderItem | orderId, sku, quantity, unitPriceMinor; số lượng positive |
| Ticket | id, workspaceId, customerId, orderId nullable, subject, status, assigneeId nullable, firstIssueReportedAt, version |
| Message | id, ticketId, workspaceId, type, body, authorId nullable, receivedAt, createdAt; outboundDraftId unique nullable |
| Document | id, workspaceId, title, activeVersionId nullable, archivedAt nullable |
| DocumentVersion | id, documentId, workspaceId, versionNo, fileKey, contentHash, processingStatus, embeddingModelId, embeddingDimension; unique(documentId,versionNo) |
| Chunk | id, workspaceId, documentVersionId, ordinal, text, page nullable, section nullable, embedding; unique(versionId,ordinal) |
| IngestionRun | id, workspaceId, documentVersionId, status QUEUED/RUNNING/SUCCEEDED/FAILED, attempts, errorCode; một active run/version |
| GenerationRun | id, workspaceId, ticketId, ticketVersion, kbRevision, orderVersion nullable, status, configSnapshot, attempts, errorCode |
| Draft | id, runId unique nullable (manual=null), ticketId, origin AI/MANUAL, text, revision, state, snapshot, approval hash/actor/time |
| DraftCitation | draftId, documentVersionId, chunkId, supportingQuote; refs server-validated |
| Outbox | id, eventType, resourceId, workspaceId, createdAt, dispatchedAt, attempts |
| AuditEvent | workspaceId, actorId/system, action, entityType/id, requestId, safe metadata, createdAt |
| IdempotencyRecord | workspaceId, actorId, route, key, requestHash, responseStatus, responseBody; unique(workspaceId,actorId,route,key) |
| UsageLedger | runId, attemptNo, provider, modelId, tokens actual/estimated, latencyMs, estimatedCost, status; unique(runId,attemptNo) |

Lưu ý:
- Composite FK/unique ràng buộc workspace cho các resource con để giảm lỗi cross-tenant. Membership của assignee kiểm tra server trước update.
- Index tối thiểu: Ticket(workspaceId,status,updatedAt,id), Message(ticketId,createdAt,id), Chunk(workspaceId,documentVersionId), Run(workspaceId,ticketId,status).
- Prisma vector support phải kiểm tra tại M0; nếu cần custom SQL migration và parameterized raw SQL cho pgvector, cô lập trong retrieval repository. Không ghép chuỗi SQL từ input.
- Snapshot AI lưu source IDs và redacted facts đủ tái lập; raw prompt nếu cần debug chỉ opt-in môi trường test với dữ liệu giả.
- Không hard delete version đã được citation tham chiếu. Archive loại khỏi retrieval nhưng giữ lịch sử có kiểm soát quyền.
- Publish và send cần khóa/check revision trong transaction để tránh policy đổi sau check nhưng trước commit.

## 8. Hợp đồng API dự kiến

Prefix `/api/v1`. JSON success `{data, meta?:{nextCursor}, requestId}`; error `{error:{code,message,fieldErrors?},requestId}`. Không đưa stacktrace/key vào response. Error codes ổn định, UI dịch message riêng.

| Method/path | Quyền | Input chính | Thành công / lỗi chính |
|---|---|---|---|
| GET /auth/csrf | public | — | 200 token gắn pre-auth/session cookie; rotate sau login |
| POST /auth/login | public + CSRF/Origin | email,password | 200 + cookie; 401;429 |
| POST /auth/logout | session | CSRF | 204, revoke |
| GET /me | session | — | 200 membership |
| GET /tickets | member | status,assigneeId,q,cursor,limit | 200; limit 1–100 default20 |
| POST /tickets | member | customerId,subject,body,receivedAt,language | 201 OPEN + initial inbound |
| GET /tickets/:id | member | — | 200;404 |
| POST /tickets/:id/claim | member | expectedVersion | 200;409 |
| PATCH /tickets/:id | member/admin for reassign | expectedVersion,subject?,assigneeId? | 200;403;409;422 |
| PATCH /tickets/:id/order | member | expectedVersion,orderId | 200;404;409;422 |
| POST /tickets/:id/messages | member | expectedVersion,type INBOUND/INTERNAL_NOTE,body,receivedAt? | 201;409;422 |
| POST /tickets/:id/resolve | member | expectedVersion,reason | 200;409;422 |
| POST /tickets/:id/close | ADMIN | expectedVersion,reason | 200;403;409 |
| GET /orders/:id | member | — | 200 scoped;404 |
| POST /documents | ADMIN | multipart file,title,documentId? | 202 versionId/runId;413;415;422 |
| GET /documents | member | — | 200 scoped |
| GET /document-versions/:id | member | — | 200 status/source metadata |
| GET /ingestion-runs/:id | member | — | 200 scoped ingestion status;404 |
| GET /document-versions/:id/source | member | — | authorized file stream |
| POST /documents/:id/publish | ADMIN | versionId,expectedKbRevision | 200;409;422 NOT_READY |
| POST /documents/:id/archive | ADMIN | expectedKbRevision | 200;409 |
| POST /tickets/:id/generations | member | expectedVersion,language | 202 runId;409;429;503 |
| GET /generation-runs/:id | member | — | 200;404 |
| POST /tickets/:id/drafts | member | expectedVersion,text,origin=MANUAL | 201 |
| PATCH /drafts/:id | member | expectedRevision,text | 200;409 |
| POST /drafts/:id/approve | member | expectedRevision | 200;409 STALE_CONTEXT |
| POST /drafts/:id/send | member | expectedRevision; Idempotency-Key header | 201;409;422 |
| GET /audit-events | member | entityId,cursor | 200 scoped |
| GET /metrics/ai | ADMIN | from,to,mode | 200;403 |
| GET /health/live, /health/ready | infrastructure | — | 200/503; no secrets |

Generate cũng nhận Idempotency-Key: cùng key + payload replay runId; khác payload 409. Send replay idempotency **trước** stale/state rejection sau khi xác thực actor/workspace; nếu đã gửi thành công, replay vẫn trả kết quả đã lưu. IdempotencyRecord retained tối thiểu 24h; unique outboundDraftId giữ chống trùng lâu dài. Cùng draft, key khác sau SENT trả 409 ALREADY_SENT, không tạo message mới.

Validation conventions: thiếu/malformed body → 422; không authenticated →401; wrong role→403; out-of-scope→404; conflict→409; quá dung lượng→413; file type→415; throttle/budget→429; dependency unavailable trước nhận job→503. Internal unexpected→500 với requestId.

## 9. AI pipeline và giới hạn tin cậy

### 9.1 Ingestion

1. Verify ADMIN/workspace, file signature/extension, ≤5 MiB, filename không dùng làm filesystem path.
2. Lưu private file, DocumentVersion PROCESSING và ingestion run/outbox trong transaction.
3. Worker extract text; PDF scan không có text → FAILED TEXT_EXTRACTION_EMPTY; encrypted/malformed/over50pages → FAILED tương ứng. Không gọi OCR ngầm.
4. Chunk theo heading/page rồi token window; khởi đầu 400–600 tokens, overlap 60–100, lưu page/section. Đây là tham số thử nghiệm, không quy luật tối ưu.
5. Embed theo configured model/dimension; persist từng batch idempotent, không active partial content.
6. Hoàn tất toàn bộ → READY. Chỉ ADMIN publish thì phiên bản mới đi vào retrieval.
7. Ingestion fail: retain version/error để retry, version cũ active không đổi.

### 9.2 Generation workflow

1. API validate ticket state, role, contextVersion, rate/budget; tạo GenerationRun/outbox, trả202.
2. Worker fetch ticket và safe order facts bằng code; loại email, phone, địa chỉ, internal note khỏi provider payload.
3. Retrieve top5 chunks của active versions trong đúng workspace; lưu source IDs. Exact vector search với tenant/version filter tại SQL trước khi lấy top-k.
4. So sánh baseline keyword search với vector trên dev set. V2 mới thử hybrid/rerank nếu số liệu cho thấy cần.
5. Rule engine tính time-window, missing required facts; provider không tự tính số tiền/thời hạn.
6. Prompt chia rõ instruction, user content và untrusted retrieved content; giới hạn input/output tokens. Không cho model network/filesystem/SQL tools.
7. Yêu cầu structured output; adapter validate JSON/Zod và evidence references.
8. Recheck context trước commit; lưu Draft hoặc CANCELLED nếu context không còn phù hợp; UI cho regenerate.

Không đặt một cosine threshold chung rồi coi đó là độ tin cậy. Calibrate trên dev set và ghi threshold theo model/version. Không có nguồn phù hợp thì ASK_CLARIFICATION hoặc ESCALATE. Mô hình vẫn có thể trả lời sai dù cite đúng ID; vì vậy còn cần human review và evaluation.

### 9.3 Output contract

```json
{
  "category": "MISSING_ITEM",
  "action": "ASK_CLARIFICATION",
  "language": "vi",
  "draftText": "Bạn vui lòng cho biết mã sản phẩm và số lượng thực nhận để bên mình kiểm tra.",
  "citations": [{"chunkId": "<retrieved-id>", "supportingQuote": "<exact-substring-of-chunk>"}],
  "orderFieldRefs": ["items"],
  "missingFacts": ["sku", "receivedQuantity"],
  "riskFlags": []
}
```

Enums: category MISSING_ITEM/DAMAGED_ITEM/CHANGE_OF_MIND/ORDER_STATUS/OTHER; action ANSWER/ASK_CLARIFICATION/ESCALATE. Không lưu chain-of-thought. `riskFlags` là nhãn quan sát, không phải quyền cho model quyết định truy cập.

Server kiểm tra: allowed enums, string length, language, chunkId nằm trong retrieved snapshot, quote là substring thật, orderFieldRefs nằm trong safe fields. Policy claim cần citation; câu trả lời chỉ về trạng thái đơn có thể dùng orderFieldRefs. Ask/escalate không có policy claim được phép không citation. Check cấu trúc không đồng nghĩa đã chứng minh entailment; reviewer đánh giá ngữ nghĩa.

### 9.4 Lỗi, giới hạn và chi phí

- Mỗi provider attempt timeout 30s, tối đa3 attempts tổng; exponential backoff + jitter; chỉ retry network/429/5xx và tôn trọng Retry-After trong giới hạn cấu hình.
- Invalid schema: kết thúc FAILED INVALID_MODEL_OUTPUT ở MVP; không vòng lặp self-repair vô hạn. Context quá dài: cắt history theo chính sách có ghi log, giữ message vấn đề và recent context; vượt giới hạn sau cắt→422/context error.
- Limits đề xuất: login 5 failures/15min/IP+account; generation 5/min/user và20/min/workspace; body/file limits như trên. Cấu hình riêng để test, dùng shared store khi scale.
- Daily token budget cấu hình: reserve upper bound input+output trước mỗi attempt, settle theo usage thực; failed/unknown usage vẫn có reservation bảo thủ. Tất cả retries được tính; atomic reserve để tránh concurrent overspend.
- Cost estimate dựa trên pricing config có ngày hiệu lực; unknown usage ghi unknown, không ghi0. Mock usage không cộng vào live spending.
- Không log API key, raw customer PII hoặc Authorization/cookie. Key chỉ server env/secret manager, không NEXT_PUBLIC.
- Public demo mặc định mock và seed reset; live demo riêng có giới hạn để tránh tiêu phí API ngoài dự kiến.

## 10. Kế hoạch triển khai theo milestone

Ước lượng tổng 110–160 giờ cho người đã biết stack; khoảng8–12 tuần nếu12–15h/tuần. Đây là dự trù gồm học và test, không cam kết thời hạn. Nếu ít thời gian: hoàn thành nấc A trước; hoãn dashboard đẹp, PDF và benchmark nâng cao.

| Milestone | Công việc và artifact | Test/gate | Ước lượng |
|---|---|---|---|
| M0 Setup & contracts | Monorepo, pinned versions, Compose, env example, schema/OpenAPI draft, ADR-001, CI lint/typecheck | Health + DB readiness; clean install; chưa UI business | 8–12h |
| M1 Auth & tickets | Session, roles, fixtures, inbox/detail, claim, messages/status, order link | R01–R06 manual/API; tenant isolation và state tests | 20–28h |
| M2 Review workflow | Manual draft, revision, approval/hash, send idempotent, audit | R11, R13; concurrency hai tab; outbound exactly once in DB | 12–18h |
| M3 Knowledge & mock AI | Upload txt/md trước PDF; jobs/outbox; publish; mock generation; source preview | R07–R10; worker crash, stale policy; integration no external key | 20–28h |
| M4 Real RAG & evaluation | Provider adapter, embeddings, retrieval, rule engine, budget, failure | R09/R10/R12/R16; dev eval rồi freeze; live integration có kiểm soát | 20–30h |
| M5 Portfolio release | Playwright suite, CI full, deploy, smoke, run report, demo, docs | R14/R15 + release gate; holdout evaluated once config frozen | 22–32h |

Mỗi milestone kết thúc với: file đã đổi; requirement được đáp ứng; commands và kết quả thật; bằng chứng lỗi; phần chưa làm; update `STATUS.md`. Không đánh dấu milestone done chỉ vì build thành công. Không tự deploy có phí hoặc tích hợp tài khoản ngoài khi chưa được chủ dự án chọn.

### 10.1 Backlog theo thứ tự

- P0: R01–R06, R11, R02 toàn tuyến, R15 CI skeleton. Đây là phần ứng dụng phải dùng được khi AI tắt.
- P1: R07–R10, R12, R13, R16. Hoàn thiện AI MVP.
- P2: polish R14, metrics visualization, thêm browser/device và benchmark.
- V2: kênh gửi thật với outbox delivery + webhook, OAuth, tool-calling bounded, customer portal, OCR. Mỗi mục phải có ADR và test bổ sung.

## 11. Kiểm thử và hồ sơ nghề Tester

Chi tiết trong `qa/TEST_PLAN.md`. Bộ CSV là test design, không phải test execution. Cấu trúc mã nguồn test do agent xây; bộ tài liệu không giả vờ chứa automation đã chạy.

### 11.1 Test levels

| Lớp | Tình huống chính | Công cụ / data |
|---|---|---|
| Unit | State transition, validators, time-window, money, draft stale/hash, parsing schema | Vitest + fake clock; không network |
| API integration | Auth, RBAC, SQL constraints, transactions, idempotency, scoped queries | Supertest + PostgreSQL/Redis test thật; mock provider |
| Manual API | Chaining login→create→claim→draft→approve→send; lỗi quyền/body/version | Postman environment, variables, scripts và collection runner |
| UI E2E | 8–12 critical journeys | Playwright; data API/seed per test, getByRole/label, trace on failure |
| Exploratory | UI bất thường, wording, stale data, concurrent tabs, keyboard, AI refusal | Charter 30–45min, notes và bugs |
| AI eval | Citation support, abstention, missing facts, injection, VI/EN, retrieval | Dataset + manual rubric; model judge chỉ hỗ trợ |

UI E2E không assert toàn bộ câu văn AI thật. Dùng deterministic mock cho exact assertions; live AI đánh giá theo facts/sources/rubric. Chỉ vài live smoke runs tách CI thông thường.

### 11.2 Áp dụng kỹ thuật thiết kế test

- EP: đúng/sai credential; file supported/unsupported; cùng/khác workspace; đúng/sai customer.
- BVA: subject4/5/150/151 code point; body0/1/4000/4001; file limit−1/limit/limit+1 bytes;48h−1s/48h/48h+1s;7days boundaries.
- Decision table: role × ticket state × approval × stale × idempotency.
- State transition: mọi transition hợp lệ và các đường nhảy trạng thái bị cấm.
- Risk-based: cross-workspace leak, duplicate outbound, stale approval, false refund promise ưu tiên cao hơn căn chỉnh UI.

### 11.3 Gói evidence nên duy trì

`docs/qa/test-plan.md`, `test-cases.csv`, `traceability.csv`, `test-runs/<run-id>/`, `bugs/`, `exploratory/`, `test-summary.md`, `automation-report/`, `ai-evaluation/`.

Mỗi test run ghi commit SHA, môi trường, seed version, model/mock, ngày giờ, actual result, status PASS/FAIL/BLOCKED/NOT_RUN, link evidence và bug ID. Bug có steps cụ thể, expected/actual, severity tách priority, retest status. Không gọi lỗi suy đoán từ code là bug đã tái hiện.

### 11.4 Thực hành seeded defects (tùy chọn, sau M5)

Tạo branch riêng `qa-lab/seeded-defects`, tuyệt đối không deploy chung demo. Cài3–5 lỗi minh họa:48h dùng `<` thay vì`<=`; edit không reset approval; missing workspace filter; send bỏ unique guard; mock JSON invalid vẫn được chấp nhận. Ghi rõ intentional defects; thử xem suite phát hiện được không; revert trước merge. Đây là bài luyện fault detection, không ghi thành lỗi production thật trong CV.

### 11.5 Bài tập SQL

Viết và giải thích query: ticket theo trạng thái/agent; ticket chưa có outbound; outbound trùng draft; generation fail theo model; citation trỏ version archived; token usage theo ngày; ticket có order sai customer (kỳ vọng0); dữ liệu cross-workspace orphan (kỳ vọng0). Chạy read-only trong test DB, không dùng LLM tạo SQL và thực thi tự động.

## 12. CI, deployment và vận hành demo

Pipeline pull request: clean install → lint/typecheck → migration test DB → unit → API integration → build → start API/web/worker → readiness → Playwright Chromium → upload report/trace/log đã redacted. Job nào fail thì pipeline fail; không dùng `|| true`, không force exit0. Hủy process/cleanup theo run, không reset shared DB tùy tiện.

- Required PR checks dùng mock, không phụ thuộc provider. Fork PR không được nhận secret.
- Live eval chạy manual dispatch trên môi trường riêng, có budget và concurrency limit; không chạy trên untrusted PR.
- Browser matrix thêm Firefox/WebKit ở nightly hoặc trước release; không mở quá sớm khi smoke Chromium chưa ổn định.
- Deploy có HTTPS, private DB/Redis, migration step, health/readiness, backup policy tối thiểu. Chọn hosting khi M5, kiểm tra giá/quota lúc đó; tài liệu không giả định gói miễn phí.
- Rollback app cần giữ migration tương thích; không tự rollback bằng xóa dữ liệu. Seed/reset chỉ demo/test, có môi trường và database allowlist rõ ràng.
- Ghi logs với requestId/runId/errorCode/duration; readiness không lộ connection string.

### 12.1 Release gate đề xuất

1. Không còn bug blocker/critical đã biết về phân quyền, gửi trùng, dữ liệu sai khách, approval bypass.
2. Tất cả deterministic P0 pass; P1 nếu fail phải có quyết định release và giới hạn ghi rõ.
3. E2E critical suite pass3 lần độc lập với seed sạch; không dùng retry để che flakiness.
4. Mock/demo được gắn nhãn; live eval có report riêng, mục tiêu theo `qa/AI_EVALUATION.md`.
5. Fresh clone có thể setup theo README; secrets scan và source history không chứa key.
6. Video demo3–5 phút: happy path, một lỗi quyền, một provider failure, một test fail rồi fix/retest.

## 13. Cách trình bày trong CV và phỏng vấn

Chỉ ghi những phần đã làm và tự giải thích được. Mẫu bullet (thay placeholders bằng số thật):

- Backend: "Built a support-ticket application with workspace-scoped authorization, transactional draft approval, and idempotent message creation using TypeScript and PostgreSQL."
- QA: "Designed and executed [N] risk-based test cases covering permissions, workflow transitions and concurrency; automated [M] critical API/UI scenarios in CI."
- AI: "Implemented policy-grounded reply drafting with versioned citations; evaluated [N] scenarios for supported answers, missing-information handling, latency and cost."

Không claim "giảm50% thời gian" hoặc "accuracy95%" nếu chưa có baseline, sample và phương pháp. Ghi rõ project cá nhân, mock/live, phần AI hỗ trợ viết code và phần bạn review/test. Khi phỏng vấn, chuẩn bị giải thích: tại sao không tự-send; test citation thế nào; 2 send đồng thời; model timeout; policy update; khác nhau giữa unit/API/E2E; tại sao vector search chưa đủ đảm bảo câu trả lời đúng.

## 14. Nguồn kỹ thuật tham khảo

Đối chiếu ngày01/12/2026; phiên bản package phải kiểm tra lại ở M0. Các quy tắc nghiệp vụ và chỉ tiêu là thiết kế riêng của dự án.

- Google Antigravity — Implementation Plan: https://antigravity.google/docs/ide/implementation-plan
- Google Codelabs — Getting Started: https://codelabs.developers.google.com/getting-started-google-antigravity
- Playwright — Best Practices: https://playwright.dev/docs/best-practices
- BullMQ — Retrying failing jobs: https://docs.bullmq.io/guide/retrying-failing-jobs
- pgvector — Official repository: https://github.com/pgvector/pgvector
- OWASP — LLM Prompt Injection Prevention: https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html

Không có prompt hoặc bộ filter nào bảo đảm ngăn mọi prompt injection. Quyền, truy vấn dữ liệu và hành động phải được chặn bằng code; test AI là bằng chứng trong phạm vi dữ liệu thử, không phải bảo đảm tuyệt đối.
