# Checklist Kiểm Thử Hai Tab — Lost Update & Stale Context (M2)

Mục đích: Tự kiểm chứng bằng tay trên trình duyệt rằng hai tab mở cùng lúc không ghi đè mất dữ liệu nhau, sửa sau duyệt bị vô hiệu hóa, và ngữ cảnh thay đổi chặn gửi nhầm.

## Chuẩn bị
1. Đảm bảo Docker (`supportdesk-postgres`, `supportdesk-redis`) đang chạy và seed sạch:
   ```powershell
   npm run db:reset
   ```
2. Chạy API và Web (`npm run dev:api` và `npm run dev:web`).
3. Đăng nhập tại `http://localhost:3000/login` bằng `agent_a@supportdesk.invalid` (hoặc Tab 1 dùng `AGENT_A`, Tab 2 ở cửa sổ ẩn danh dùng `AGENT_A2`).
4. Mở cùng một ticket `IN_PROGRESS` (ví dụ Claim `[T-MISSING-48H]`) trên **Tab 1** và **Tab 2**.

---

## Kịch bản 1 — Hai tab cùng sửa / duyệt một Draft (Lost Update trên Draft Revision)
- [ ] **Bước 1:** Ở Tab 1, tạo một manual draft (`rev 1`, `DRAFT`).
- [ ] **Bước 2:** Bấm `F5` ở Tab 2 để cả Tab 1 và Tab 2 đều đang nhìn thấy đúng bản nháp `rev 1`.
- [ ] **Bước 3 (Tab 1):** Sửa nội dung bản nháp rồi bấm **Lưu chỉnh sửa** → thành công, bản nháp lên **`rev 2`**.
- [ ] **Bước 4 (Tab 2 — KHÔNG F5):** Giữ nguyên trạng thái cũ (`rev 1`), bấm **Duyệt (Approve)** hoặc sửa rồi bấm **Lưu chỉnh sửa**.
- **Kỳ vọng:** Tab 2 phải báo lỗi **`409 VERSION_CONFLICT`** kèm nút **Tải lại dữ liệu**; tuyệt đối **không** duyệt nhầm nội dung cũ hoặc ghi đè nội dung mới của Tab 1.

## Kịch bản 2 — Sửa sau khi đã duyệt (`TC-043`)
- [ ] **Bước 1:** Ở Tab 1, bấm **Duyệt (Approve)** bản nháp hiện tại → thấy badge `APPROVED` kèm `SHA-256` hash và nút **Gửi mô phỏng** bật sáng.
- [ ] **Bước 2:** Sửa lại 1 chữ trong ô nội dung bản nháp và bấm **Lưu chỉnh sửa**.
- **Kỳ vọng:**
  - Revision tăng lên `+1`.
  - Trạng thái quay về **`DRAFT`**, thông tin `Đã duyệt / SHA-256` biến mất.
  - Nút **Gửi mô phỏng** bị vô hiệu hóa (`disabled`) — bắt buộc phải bấm **Duyệt (Approve)** lại mới được gửi.

## Kịch bản 3 — Ngữ cảnh thay đổi sau khi duyệt (`STALE_CONTEXT` — `TC-047`)
- [ ] **Bước 1:** Ở Tab 1, tạo bản nháp mới và bấm **Duyệt (Approve)** (lúc này đang hợp lệ).
- [ ] **Bước 2:** Ở Tab 2 (cùng ticket đó), ở phần *Thêm ghi chú / phản hồi*, chọn **Khách phản hồi mô phỏng (`INBOUND`)** và bấm **Lưu thông điệp** (hoặc liên kết lại đơn hàng). Thao tác này làm `ticket.version` tăng lên `+1`.
- [ ] **Bước 3 (Tab 1 — KHÔNG F5):** Bấm **Gửi mô phỏng** trên bản nháp đã duyệt trước đó.
- **Kỳ vọng:**
  - Hệ thống chặn gửi với lỗi **`409 STALE_CONTEXT`**, không tạo `OUTBOUND` message trong Timeline.
  - Sau khi bấm **Tải lại dữ liệu**, bản nháp cũ hiện nhãn **`STALE CONTEXT`** (`TICKET_VERSION_CHANGED`) và khóa nút Duyệt / Gửi.

## Kịch bản 4 — Gửi mô phỏng & Idempotency / Audit (`TC-048`, `TC-056`)
- [ ] **Bước 1:** Tạo bản nháp mới ở `ticket.version` hiện tại, bấm **Duyệt (Approve)** rồi bấm **Gửi mô phỏng**.
- **Kỳ vọng:**
  - Timeline bên trái xuất hiện đúng **1** thẻ xanh lá **`Phản hồi đã gửi — mô phỏng (OUTBOUND)`** (không gửi email thật).
  - Trạng thái ticket chuyển sang **`WAITING_CUSTOMER`**, `ticket.version` tăng `+1`.
  - Bản nháp chuyển trạng thái **`SENT`** (không thể sửa/duyệt/gửi lại).
  - Vào mục **Audit** trên thanh menu (`/audit`), kiểm tra đủ các event `draft.created`, `draft.edited` (nếu có sửa), `draft.approved` (kèm `approvalHash`), `draft.sent` (kèm `outboundMessageId`, `simulated: true`, `requestId`).

