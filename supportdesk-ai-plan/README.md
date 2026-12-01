# SupportDesk AI — bộ khởi động triển khai và kiểm thử

Bộ tài liệu v1.0, 01/12/2026. Đây là **spec và test design**, chưa phải source code ứng dụng; mọi test có trạng thái NOT_RUN.

Gói gồm 14 file: 10 Markdown, 2 CSV, 1 JSON seed và 1 JSONL evaluation. Có 66 test cases/16 requirements, 36 AI scenarios (24 dev, 12 holdout; 2 dev cases là authorization contract, không gọi model).

## Đọc theo thứ tự

1. [Blueprint](SUPPORTDESK_AI_MVP_BLUEPRINT.md): nghiệp vụ, scope, UI, kiến trúc, dữ liệu, API, AI và lộ trình.
2. [Antigravity Start Here](ANTIGRAVITY_START_HERE.md): prompt thực hiện từng milestone, cách tự học và review.
3. [Test Plan](qa/TEST_PLAN.md): cách thực hiện manual/API/automation và lưu evidence.
4. [AI Evaluation](qa/AI_EVALUATION.md): rubric, dev/holdout và cách báo cáo.
5. `qa/MANUAL_TEST_CASES.csv`: test case thiết kế sẵn; `qa/TRACEABILITY.csv`: mapping requirement/test.
6. `qa/AI_EVAL_CASES.jsonl`: bộ tình huống đánh giá mẫu, chưa chạy.
7. `fixtures/`: chính sách và dữ liệu giả lập; `qa/templates/`: biểu mẫu báo lỗi/kết quả.

## Bắt đầu

Mở thư mục này trong Antigravity, đọc và dán prompt khởi động trong `ANTIGRAVITY_START_HERE.md`. Yêu cầu agent chỉ làm M0. Chưa tạo API key thật để chạy M0–M3; dùng mock theo spec.

Sau đó thực hiện lần lượt M1–M5. Đổi trạng thái `STATUS.md` khi có evidence thực. Không import cả bộ test case rồi ghi PASS hàng loạt; mỗi kết quả phải gắn môi trường và commit.

CSV dùng UTF-8 BOM để mở bằng Excel. JSON dùng UTF-8; các mã như T-MISSING-48H là mã fixture, seed script sẽ map sang UUID thực.

## Portfolio

Mục tiêu là một ứng dụng có thể demo và giải thích, kèm hồ sơ kiểm thử. Không cần hoàn thành mọi V2. Chủ dự án có thể dùng cùng repository để ứng tuyển Dev, QA hoặc AI Application, nhưng CV từng vị trí cần nhấn mạnh bằng chứng phù hợp.
