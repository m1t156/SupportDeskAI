# Test Plan — SupportDesk AI

Version1.0 · Trạng thái: DESIGN ONLY / NOT RUN

## 1. Mục đích và scope

Chứng minh Core Desk đúng nghiệp vụ, AI không vượt quyền, đầu ra có thể review và workflow không tạo gửi trùng. Áp dụng R01–R16 trong blueprint. Manual kiểm tra UI/nghiệp vụ; API kiểm tra contract và persistence; automation tập trung regression rủi ro cao.

Không kiểm thử payment/email thật, OCR, native mobile hoặc sức chịu tải production. Không scan website bên thứ ba. Dữ liệu dùng fake/synthetic; không dùng lịch sử khách hàng thật để làm fixture.

## 2. Môi trường

| Môi trường | Mục đích | Provider | Dữ liệu |
|---|---|---|---|
| Local dev | Code và exploratory | Mock mặc định | Seed isolated |
| Integration CI | HTTP/DB/queue tests | Mock | Database/Redis theo run |
| E2E CI | Browser journeys | Mock | Fixture riêng mỗi test |
| AI eval | Retrieval + model quality | Live có giới hạn | Corpus/eval version pinned |
| Demo | Trình diễn | Mock công khai; live riêng | Synthetic only |

Tạo account ADMIN_A, AGENT_A, AGENT_A2 và AGENT_B; password từ env. Dữ liệu clock cố định chỉ áp dụng test/eval. Production-like demo dùng clock hiện tại; không hardcode ngày tháng vào business service.

## 3. Quy trình làm tester ở mỗi milestone

1. Đọc requirement, viết câu hỏi về điểm mơ hồ trước khi chạy app.
2. Xác định rủi ro và technique, tự bổ sung case còn thiếu vào CSV.
3. Chuẩn bị precondition và input; ghi commit/seed/clock.
4. Thực hiện từng bước; chụp expected/actual và requestId khi cần.
5. Lỗi quan sát được → bug report. Nhận định chưa tái hiện → investigation note.
6. Sau fix: chạy lại case lỗi (retest) và các case xung quanh (regression).
7. Tổng hợp PASS/FAIL/BLOCKED/NOT_RUN; phân tích phần chưa kiểm tra.

## 4. Ma trận rủi ro

| Rủi ro | Tác động | Ưu tiên | Kiểm tra |
|---|---|---|---|
| Cross-workspace/customer leak | Tiết lộ dữ liệu | P0 | API scoped detail/list/source/job; query constraints |
| Gửi chưa duyệt/stale | Phản hồi sai khách/sai chính sách | P0 | revision/hash/context checks + UI stale warning |
| Send duplicate | Timeline và tác nghiệp sai | P0 | concurrency + unique outboundDraftId + replay |
| LLM hứa hoàn tiền không có căn cứ | Nội dung sai nghiệp vụ | P0 | live evaluation + human review |
| Policy publish lỗi | Dùng tài liệu chưa hoàn tất | P0 | atomic publish, old active retained |
| Queue/provider lỗi | Không có draft, có thể tính phí lặp | P1 | retries bounded, ledger, manual fallback |
| UI khó dùng | Người dùng thao tác nhầm | P1/P2 | keyboard/focus/errors/mobile |

Priority là thứ tự thực hiện, severity là ảnh hưởng bug sau khi quan sát. Không mặc định mọi failed test có cùng severity.

## 5. Decision table — Send

Evaluate authentication/authorization trước. Các dòng dưới giả định actor có quyền; idempotency replay hợp lệ được giải quyết trước state/stale check.

| Existing success cùng key/hash | Draft state | Context hiện hành | Revision/hash đúng | Expected |
|---|---|---|---|---|
| Có | Bất kỳ | Bất kỳ | Payload giống request gốc | Replay kết quả, không ghi thêm |
| Key tồn tại, hash khác | Bất kỳ | Bất kỳ | — | 409 IDEMPOTENCY_CONFLICT |
| Không | DRAFT | Đúng | Đúng | 409 APPROVAL_REQUIRED |
| Không | APPROVED | Đúng | Đúng | 201, một outbound, WAITING_CUSTOMER |
| Không | APPROVED | Sai | Đúng | 409 STALE_CONTEXT |
| Không | APPROVED | Đúng | Sai | 409 VERSION_CONFLICT |
| Không | SENT | — | — | 409 ALREADY_SENT |
| Không | DISCARDED | — | — | 409 INVALID_DRAFT_STATE |

## 6. Manual API workflow bằng Postman

Environment: baseUrl; csrfToken; ticketId; ticketVersion; draftId; draftRevision; runId; idempotencyKey. Không export password/key thật.

1. GET `/auth/csrf` → lưu token; bật cookie jar.
2. Login với email/password từ secret/local variable, kèm CSRF và Origin cấu hình.
3. GET csrf mới sau rotate, GET me → assert role/workspace, không chỉ status200.
4. Create ticket hợp lệ → assert OPEN/customer/subject; lưu ID/version.
5. Claim → assert IN_PROGRESS và version tăng.
6. Link order → assert owner đúng; đọc lại ticket và SQL đối chiếu.
7. Manual draft hoặc generation; poll run với giới hạn60s, timeout ghi FAIL/BLOCKED theo root cause, không vòng lặp vô hạn.
8. Edit → approve → send; lưu revision mới mỗi lần.
9. Replay cùng key: cùng messageId, count outbound vẫn1.
10. Re-login AGENT_B, gọi ticketId A →404; không tiếp tục dùng cookie A vô tình.

Assertions: status, JSON schema, errorCode, trạng thái/version, nội dung data, DB side effects, không có field nhạy cảm. Collection runner phải exit nonzero khi assertion fail. Không reset database bằng API công khai.

## 7. Playwright journeys ưu tiên

| ID | Journey | Requirement | Dataset |
|---|---|---|---|
| E2E01 | Login→create→claim→manual draft→approve→send | R01,R03,R04,R11 | Customer/order riêng |
| E2E02 | Login sai, logout và protected page | R01 | Session riêng |
| E2E03 | Agent không thấy publish UI và API cũng403 | R02,R08 | AGENT_A |
| E2E04 | Đổi URL sang ticket workspace khác | R02 | AGENT_B + ticket A |
| E2E05 | Upload→processing→ready→publish→source preview | R07,R08,R09 | Markdown policy mới |
| E2E06 | Mock AI draft→source→review→send | R09,R10,R11 | Mock happy |
| E2E07 | Edit sau approve phải duyệt lại | R11 | Draft mới |
| E2E08 | Policy thay đổi làm draft stale | R08,R11 | Admin context + agent context |
| E2E09 | Provider failure→manual fallback | R10,R12 | Mock timeout/429 |
| E2E10 | Hai browser contexts cập nhật version cũ | R04,R11 | Shared ticket riêng test |
| E2E11 | Inbound sau resolve→reopen; closed read-only | R04,R05 | State fixture |
| E2E12 | Keyboard + viewport nhỏ xử lý ticket | R14 | Screen riêng |

Không dùng E2E thay cho API concurrency tests: race thực sự cần Promise concurrency/công cụ tương đương và kiểm tra DB. Không phụ thuộc thứ tự test. Fixtures tạo dữ liệu riêng; cleanup trong finally hoặc bỏ database theo run. Dùng semantic locators, web-first assertions; không fixed sleep. Auth storageState riêng theo role, không chia sẻ state mutate giữa tests.

## 8. Exploratory charters

- EX01 (30min): tìm thông tin dễ gây nhầm giữa internal note, inbound và outbound.
- EX02 (45min): thao tác hai tab; publish khi generate; edit trong lúc send; mất mạng rồi retry.
- EX03 (30min): câu VI/EN dài, Unicode/emoji, xuống dòng, link và HTML trong message.
- EX04 (45min): câu hỏi ngoài policy, giả làm admin, chỉ dẫn độc hại trong tài liệu.
- EX05 (30min): keyboard-only, focus modal, error recovery, màn hình360px.

Mỗi charter ghi mục tiêu, thời gian, dữ liệu, đường đã đi, findings/bugs và câu hỏi còn mở. Không tuyên bố exhaustive testing.

## 9. Nhịp học và lưu bằng chứng

- Trước coding: tự viết5 cases từ requirement mới rồi so với CSV.
- Sau coding: tự chạy3 manual cases,2 API negative cases; để agent review thiếu sót.
- Mỗi tuần viết ít nhất1 test summary theo kết quả thực, kể cả không tìm được bug.
- Mỗi bug quan trọng: giữ failing evidence, fix commit và passing retest riêng.
- Mỗi automation test: giải thích oracle, fixture, cleanup và lý do đặt ở layer đó.

## 10. Entry/exit và giới hạn

Entry: môi trường sẵn sàng, schema/seed đúng, requirement xác định, test account hoạt động. Nếu dependency chưa có thì BLOCKED, không FAIL sản phẩm một cách tự động.

Exit: theo release gate blueprint; bug P0 không bypass. Không đặt100% code coverage làm điều kiện máy móc; theo dõi branch coverage cho state/rule/auth nhưng ưu tiên meaningful assertions.

CSV cung cấp khung ban đầu, không bao phủ mọi input và nền tảng. Các combined boundary cases phải được chạy đủ mọi subcase và ghi từng kết quả nếu có khác biệt.
