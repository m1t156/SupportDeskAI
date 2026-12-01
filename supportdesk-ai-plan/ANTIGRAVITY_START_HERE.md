# Làm việc với Antigravity theo từng milestone

Đây là prompt để bạn chủ động gửi cho coding agent; không giả định IDE tự đọc file này hoặc tự nhận các rule file. Nếu đã có repository, yêu cầu agent kiểm tra cấu trúc và hướng dẫn hiện hành trước khi thay đổi.

## 1. Prompt khởi động — copy nguyên khối

```text
Tôi xây SupportDesk AI để chứng minh năng lực Full-stack/Backend, QA Automation
và AI Application ở cấp intern/fresher. Hãy đọc:
1) SUPPORTDESK_AI_MVP_BLUEPRINT.md
2) qa/TEST_PLAN.md
3) fixtures/POLICY_DEMO_v1.md
4) STATUS.md

Trước tiên kiểm tra repository và hướng dẫn hiện có. Nếu repository chưa có
code, triển khai mới theo blueprint. Chỉ thực hiện M0 trong lượt này.

Lập implementation plan nêu phạm vi, cấu trúc thư mục, package versions đã
kiểm tra từ tài liệu chính thức, schema/API contract dự kiến, rủi ro và các
lệnh xác minh. Giữ default TypeScript/Next.js/Express/PostgreSQL/Prisma.
Không tự đổi stack, không thêm microservices hoặc multi-agent.

Sau đó thực hiện M0, chạy các kiểm tra phù hợp và cập nhật STATUS.md.
M0 chưa cần provider key thật. Nếu môi trường thiếu dependency hoặc không
chạy được lệnh, báo chính xác BLOCKED; không ghi PASS hoặc bịa kết quả.

Kết thúc bằng: file đã thay đổi; quyết định quan trọng; lệnh đã chạy và
kết quả; việc tôi cần tự kiểm tra; phạm vi M1 tiếp theo. Giải thích ngắn
gọn những phần tôi phải hiểu để có thể tự debug và trình bày khi phỏng vấn.
```

Antigravity có workflow implementation plan/artifacts theo tài liệu chính thức. Bạn có thể dùng Planning mode hoặc `/plan` nếu phiên bản đang dùng hỗ trợ; tên nút và chính sách review có thể thay đổi. Các prompt ở đây không phụ thuộc một đường dẫn UI cụ thể.

## 2. Prompt cho M1 — nền nghiệp vụ

```text
Đọc blueprint §3–8 và test cases R01–R06. Tiếp tục M1 từ code hiện tại.
Trước code hãy liệt kê invariants về workspace, customer/order và state
transition. Triển khai login/session/CSRF, ticket CRUD có version, claim,
message/status và order link. Mỗi repository query phải scope workspace.
Tạo seed script từ fixtures/seed-scenarios.json, map symbolic codes sang UUID.
Mật khẩu demo nhận từ env, không commit. Seed/reset phải từ chối production.
Chạy unit/API integration cho negative cases, có DB thật. Cung cấp một
luồng manual hoàn chỉnh để tôi tự làm trước khi báo milestone hoàn thành.
Không thêm LLM vào M1. Update STATUS.md bằng kết quả thực.
```

## 3. Prompt cho M2 — approval và concurrency

```text
Triển khai M2 theo blueprint: manual draft, revision, approval hash, stale
context, idempotency send và audit. Không gửi email thật. Gửi mô phỏng chỉ
tạo outbound trong database. Chứng minh bằng integration tests rằng sửa
sau duyệt bị chặn, cùng key không tạo trùng và hai key cho cùng draft cũng
không tạo hai message. Ghi rõ transaction và unique constraints được dùng.
Tạo checklist hai tab để tôi tự kiểm thử lost update. Không chuyển M3 khi
các tình huống quan trọng còn fail mà không được ghi nhận.
```

## 4. Prompt cho M3 — knowledge và mock AI

```text
Triển khai M3. Bắt đầu txt/md trước, sau đó PDF text với size/page limits.
Thêm DocumentVersion, chunks, processing status, atomic publish và archive.
Tạo outbox dispatcher + worker có idempotency; test worker retry/crash.
Mock provider trả structured output cố định theo fixture và hỗ trợ chế độ
timeout/429/invalid JSON để test. Citation phải thuộc retrieved snapshot.
Không dùng mock để tuyên bố chất lượng AI thật. Run no-key CI và báo cáo
manual cases liên quan R07–R10/R11. Hãy giải thích sự khác biệt READY/PUBLISHED.
```

## 5. Prompt cho M4 — AI thật và đánh giá

```text
Đọc qa/AI_EVALUATION.md. Triển khai provider adapter và pgvector retrieval,
safe order context, rule engine và usage/budget. Trước khi cần secret,
đưa tên environment variable và cách cấu hình riêng; không yêu cầu dán key
vào chat hoặc đưa key vào repo. Chốt model/embedding/dimension trong ADR.
So sánh keyword baseline và vector trên dev split; không dùng holdout để
tune. Ghi exact model/prompt/config/knowledge versions và các lỗi quan sát.
Chỉ chạy live eval khi tôi đã cấu hình budget và key. Không cho model quyền
network/SQL/action ngoài pipeline. Nếu chưa có key, hoàn thiện adapter +
contract tests với mock và đánh dấu live checks BLOCKED, không tự bỏ gate.
```

## 6. Prompt cho M5 — automation và portfolio

```text
Triển khai M5 từ code hiện tại. Tạo 8–12 Playwright journeys ưu tiên theo
TEST_PLAN; test độc lập với dữ liệu riêng; không hard wait; dùng role/label.
CI dùng mock provider, DB/Redis thật trong môi trường test và fail thật khi
assertion sai. Giữ trace/report khi fail, redacted logs. Chuẩn bị deploy
instructions, runbook, test summary và video-demo outline. Kiểm tra fresh
clone setup. Đừng ghi số coverage/accuracy/time saved nếu chưa đo.
Sau khi tôi chốt provider/hosting, mới cấu hình deploy phù hợp; không tự
mua dịch vụ, phát hành public hoặc gửi thông tin ra hệ thống ngoài.
```

## 7. Các prompt giúp tự học, không giao hết tư duy cho agent

**Trước khi agent viết test:**
```text
Chỉ giải thích yêu cầu và rủi ro của feature này, chưa đưa test cases.
Tôi sẽ tự đề xuất happy path, negative, boundary và permission cases.
Sau khi tôi trả lời, hãy review phần thiếu và giải thích lý do.
```

**Khi tôi tìm được lỗi:**
```text
Đọc bug report của tôi. Kiểm tra khả năng tái hiện và phân biệt symptom
với root cause. Giữ nguyên evidence gốc. Thêm một regression test fail
với code cũ rồi mới sửa. Báo lại test fail trước fix và pass sau fix nếu
thực sự đã chạy; nếu không tái hiện được, ghi NEEDS_REPRODUCTION.
```

**Trước phỏng vấn:**
```text
Hỏi tôi từng câu về code thực tế của dự án: transaction, isolation,
idempotency, async worker, retrieval, test design và AI evaluation.
Đợi tôi trả lời từng câu rồi phản biện. Đừng tự viết câu trả lời thay tôi.
```

## 8. Nguyên tắc làm việc

- Một milestone/lượt yêu cầu; implementation plan bám code hiện tại.
- Chọn scope nhỏ có nghiệm thu; không sinh toàn bộ app từ một prompt rồi coi là hoàn thành.
- Ghi ADR khi đổi kiến trúc; sửa spec/test data nếu đổi business rule.
- Không hardcode metrics, bỏ assert, tăng timeout vô hạn hoặc skip test để CI xanh.
- Không sửa test expected chỉ để khớp behavior sai; xác định requirement trước.
- Không deploy seeded-defect branch. Không thử xâm nhập dịch vụ thật.
- Người học phải tự chạy và giải thích ít nhất một scenario của mỗi nhóm test.
- Repo mới là lựa chọn mặc định; không sửa TESTDII/HireAI trong quá trình này.
