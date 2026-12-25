# GIẢI THÍCH CHI TIẾT FLOW 12 — CƠ CHẾ 2: TÀI LIỆU SỐNG TỰ ĐỘNG (AUTOMATED LIVING DOCUMENTATION)

**Dự án:** AI Requirement-to-Jira Agent  
**Workflow n8n:** `AI Jira Agent - Flow 12 PDF & Markdown Export Engine` (`Flow12ExportDocumentation`)  
**Cấu trúc Workflow sau cải tạo:** **14 Node vật lý** = **12 MAIN Node** (Cơ chế 1 — On-demand) + **2 AUX Node** (Cơ chế 2 — Tự động 18:00 GMT+7)  
**Tệp Workflow:** [`n8n/workflows/flow-12-export-documentation.json`](file:///home/tmthang/Downloads/ai-jira-agent/n8n/workflows/flow-12-export-documentation.json)  
**Ngày tạo tài liệu:** 2026-12-25

---

## I. CƠ CHẾ 2 CỦA FLOW 12 LÀ GÌ? GIẢI QUYẾT VẤN ĐỀ NÀO?

### 1.1. Bối cảnh & bài toán thực tế
Trước khi cải tạo, Flow 12 chỉ có **Cơ chế 1 (On-demand)**: người dùng bắt buộc phải mở website và bấm nút **"Xuất tài liệu"** thì file PDF/Markdown mới được sinh ra, đồng thời file chỉ nằm tạm 10 phút trong RAM (`exportStore`) rồi bị xóa.

Điều này gây ra 3 hạn chế ngoài thực tế:
1. **Tài liệu nhanh bị lỗi thời:** Jira thay đổi tiến độ mỗi ngày nhưng tài liệu đặc tả không tự cập nhật nếu không có người bấm xuất tay.
2. **Không có lịch sử phiên bản:** Không lưu lại được các mốc `v1, v2, v3...` theo thời gian để đối chiếu biến động phạm vi dự án.
3. **Không chủ động bàn giao:** Quản lý dự án phải tự vào web tải từng file thay vì nhận sẵn trong hộp thư Gmail.

### 1.2. Giải pháp của Cơ chế 2 — Automated Living Documentation
**Cơ chế 2** nâng cấp Flow 12 thành một **luồng n8n tự động chạy nền hoàn toàn**:
- Đúng **18:00 hằng ngày** (giờ Việt Nam — `Asia/Ho_Chi_Minh`), n8n tự kích hoạt mà **không cần ai mở trình duyệt web**.
- Tự động quét các dự án có Jira issues, **kiểm tra xem dữ liệu có thực sự thay đổi không** bằng mã băm **SHA-256 (Change Detection)**.
- **Nếu có thay đổi:** tự gọi lại chính nhánh `MAIN 01 → MAIN 12` của Flow 12 để sinh bản đặc tả PDF/Markdown mới (`v1`, `v2`, `v3`...), **lưu bền vững ra ổ đĩa + PostgreSQL**, và **tự động gửi email đính kèm file PDF thẳng vào Gmail** của chủ dự án.
- **Nếu không có thay đổi:** tự bỏ qua (`SKIPPED_NO_CHANGES`), không tạo file trùng và không gửi email spam.

### 1.3. So sánh nhanh Cơ chế 1 và Cơ chế 2 trong cùng Workflow Flow 12

| Tiêu chí | Cơ chế 1 — On-demand (Giữ nguyên) | Cơ chế 2 — Tự động (Mới bổ sung) |
|---|---|---|
| **Trigger trên n8n** | `MAIN 01 — Webhook Trigger` (`POST /webhook/export-documentation`) | `AUX 01 — Daily Scheduled Export Trigger (18:00)` |
| **Cách kích hoạt** | Người dùng bấm **"Xuất tài liệu"** hoặc **"Xuất bản nháp"** | Tự động chạy ngầm lúc `18:00` GMT+7 (hoặc bấm chạy thử ở kho lưu trữ) |
| **Nguồn dữ liệu** | Jira Cloud (`jira`) hoặc Bản nháp AI (`draft`) | Jira Cloud đã đồng bộ trong PostgreSQL (`jira_issues`) |
| **Kiểm tra thay đổi** | Xuất ngay mọi lúc theo yêu cầu | **SHA-256 Change Detection** (chỉ xuất khi có thay đổi) |
| **Lưu trữ file** | RAM tạm (`exportStore`, TTL 10 phút) rồi stream tải ngay | **Lưu bền vững trên ổ đĩa + bảng `project_export_archives`** (`v1, v2...`) |
| **Phân phối tự động** | Tải xuống trình duyệt | **Tự gửi Email đính kèm file PDF/MD qua Gmail SMTP** + tải lại trên web |

---

## II. KIẾN TRÚC & SƠ ĐỒ HOẠT ĐỘNG CƠ CHẾ 2

```mermaid
flowchart TD
    A1["AUX 01 — Daily Scheduled Export Trigger<br/>(18:00 hằng ngày • Asia/Ho_Chi_Minh)"] --> A2["AUX 02 — HTTP POST<br/>/api/internal/export/scheduled/run<br/>Header: X-Internal-Service-Key"]
    A2 --> Auth{"internalAuthMiddleware<br/>Xác thực Service Key"}
    Auth -- "Sai / Thiếu" --> E401["HTTP 401 Unauthorized"]
    Auth -- "Hợp lệ" --> Idem{"Bước 1: Kiểm tra Batch Idempotency<br/>runId đã completed chưa?"}
    Idem -- "Đã xong & !forceRefresh" --> SkipJob["Bỏ qua (skipped_duplicate_job)"]
    Idem -- "Chưa xong" --> Loop["Bước 2: Lấy danh sách Project có Jira issues<br/>Ghi job 'running' vào export_scheduled_jobs"]

    Loop --> Hash["Bước 3: Tính SHA-256 dataset_hash<br/>So với bản SUCCESS gần nhất"]
    Hash -- "Giống hệt & !forceRefresh" --> SkipNoChange["Ghi nhận SKIPPED_NO_CHANGES<br/>Không xuất file, không gửi Gmail"]
    Hash -- "Có thay đổi / Bản đầu tiên" --> CallMain["Bước 4: Gọi lại Flow 12 (MAIN 01 → MAIN 12)<br/>Sinh PDF/Markdown (có Direct Fallback)"]

    CallMain --> Save["Bước 5: Lưu file bền vững vào ổ đĩa<br/>backend/storage/exports/{projectId}/...-vN.pdf"]
    Save --> Mail["Bước 6: Gửi Email đính kèm PDF qua Gmail SMTP<br/>(EmailService attachments)"]
    Mail --> DB["Lưu metadata phiên bản & biến động<br/>vào project_export_archives"]
    DB --> Done["Cập nhật export_scheduled_jobs<br/>(completed / partial_failed / failed)"]
```

> **Tại sao không tạo vòng lặp vô hạn Backend ↔ n8n?**  
> Nhánh tự động `AUX 01 → AUX 02` gọi `/api/internal/export/scheduled/run` → Backend gọi nhánh Webhook `MAIN 01 → MAIN 12` → `MAIN 12` trả kết quả về Backend là kết thúc. Nhánh `MAIN 01..12` tuyệt đối không nối dây với `AUX 01/02` và không bao giờ gọi lại `/scheduled/run`.

---

## III. CHI TIẾT CÁC THÀNH PHẦN KỸ THUẬT CỦA CƠ CHẾ 2

### 3.1. Hai AUX Node mới trên n8n (`flow-12-export-documentation.json`)

1. **`AUX 01 — Daily Scheduled Export Trigger (18:00)`** (`n8n-nodes-base.scheduleTrigger` v1.2)
   - Quy tắc lịch: `field: "days"`, `daysInterval: 1`, `triggerAtHour: 18`, `triggerAtMinute: 0`.
   - Múi giờ workflow (`settings.timezone`): `Asia/Ho_Chi_Minh`.
   - Không cần mở trình duyệt; chỉ cần container `ai_jira_n8n`, PostgreSQL và Backend đang chạy.

2. **`AUX 02 — Trigger Backend Scheduled Export`** (`n8n-nodes-base.httpRequest` v4.2)
   - Method: `POST`
   - URL: `={{ ($env.BACKEND_INTERNAL_URL || "http://localhost:5000").replace(/\/+$/, "") + "/api/internal/export/scheduled/run" }}`
   - Header bảo mật: `X-Internal-Service-Key: ={{ $env.INTERNAL_SERVICE_KEY }}` (không hardcode secret trong JSON).
   - Body JSON gửi sang Backend:
     ```json
     {
       "triggerSource": "N8N_FLOW_12_DAILY_SCHEDULE",
       "timezone": "Asia/Ho_Chi_Minh",
       "reportDate": "YYYY-MM-DD",
       "runId": "flow12-auto-YYYY-MM-DD",
       "format": "pdf",
       "sendEmail": true,
       "triggeredAt": "ISO-8601 timestamp"
     }
     ```
   - Timeout: `60000ms` (60 giây) để đủ thời gian xử lý nhiều dự án.

---

### 3.2. Quy trình 6 bước trong Backend (`ScheduledExportService`)
Tệp nguồn: [`backend/src/services/scheduled-export.service.js`](file:///home/tmthang/Downloads/ai-jira-agent/backend/src/services/scheduled-export.service.js)

1. **Chống chạy trùng phiên (Batch Idempotency):**
   - Kiểm tra `runId` (`flow12-auto-YYYY-MM-DD`) trong bảng `export_scheduled_jobs`. Nếu đã có phiên `completed` và không bật `forceRefresh` → trả về `skipped: true`, `status: 'skipped_duplicate_job'`.
2. **Chọn dự án hợp lệ (`getEligibleProjects`):**
   - Truy vấn các dự án có chủ sở hữu trong `users` và tồn tại ít nhất 1 issue trong bảng `jira_issues` (`EXISTS (SELECT 1 FROM jira_issues j WHERE j.project_id = p.id)`). Dự án trống (0 issue) tự động bỏ qua.
3. **Phát hiện thay đổi thông minh (`computeDatasetFingerprint` — SHA-256):**
   - Sắp xếp danh sách issue của dự án theo `issue_key`, chuẩn hóa các trường nội dung cốt lõi (`issue_key`, `summary`, `description`, `issue_type`, `status`, `status_category`, `assignee`, `parent_key`, `jira_url`) rồi băm `SHA-256` tạo `datasetHash`.
   - Không đưa `last_synced_at` vào chuỗi băm để tránh việc đồng bộ lại dữ liệu không đổi gây xuất giả.
   - So sánh với bản `SUCCESS` mới nhất trong `project_export_archives`:
     - **Trùng hash & `!forceRefresh`:** ghi log `SKIPPED_NO_CHANGES`, bỏ qua tạo file và bỏ qua gửi Gmail.
     - **Khác hash hoặc chưa có bản nào:** tăng `version_number = maxVersion + 1` và tạo `change_summary` (tính `totalIssuesDiff`, `doneCountDiff` và câu mô tả `narrative` tiếng Việt).
4. **Tái sử dụng lõi Flow 12 (`MAIN 01 → MAIN 12`):**
   - Gọi `ExportFlowService.exportViaFlow12({ userId, projectId, format, source: 'jira' })` để sinh file PDF A4 font `DejaVuSans` (hoặc Markdown UTF-8), giữ nguyên cơ chế `Direct Backend Fallback` nếu n8n tạm gián đoạn.
5. **Lưu trữ bền vững trên đĩa & PostgreSQL:**
   - Tên file theo chuẩn phiên bản: `AI-Jira-Agent-<PROJECT_KEY>-<YYYY-MM-DD>-v<N>.<pdf|md>`.
   - Lưu vật lý tại `backend/storage/exports/<projectId>/<fileName>` (phân thư mục theo `projectId` để 2 dự án cùng `project_key` như `SCRUM` không bao giờ ghi đè nhau; thư mục này đã được loại trừ trong `.gitignore`).
   - Ghi đầy đủ metadata vào bảng `project_export_archives`.
6. **Tự động gửi Email đính kèm PDF & Cô lập lỗi (`Fault Isolation`):**
   - Xác định người nhận theo thứ tự ưu tiên: `config.notification_email` → `config.jira_email` → `project.user_email`.
   - Gọi `EmailService.sendEmail({ to, subject, html, text, attachments: [{ filename, content: fileBuffer, contentType }] })` ([`email.service.js`](file:///home/tmthang/Downloads/ai-jira-agent/backend/src/services/email.service.js)).
   - Ghi trạng thái gửi mail (`SENT` / `SKIPPED` / `FAILED`) độc lập với trạng thái xuất file.
   - Mỗi dự án bọc `try/catch` riêng: dự án A lỗi ghi `FAILED` nhưng các dự án B, C vẫn tiếp tục xuất và gửi bình thường.

---

### 3.3. Bộ lập lịch dự phòng tại Backend (`ScheduledExportSchedulerService`)
- Tệp nguồn: [`backend/src/services/scheduledExportScheduler.service.js`](file:///home/tmthang/Downloads/ai-jira-agent/backend/src/services/scheduledExportScheduler.service.js), khởi động cùng [`backend/server.js`](file:///home/tmthang/Downloads/ai-jira-agent/backend/server.js).
- Kiểm tra mỗi 60 giây; đến `18:00` theo `Asia/Ho_Chi_Minh`, gọi `ScheduledExportService.runScheduledExport` với cùng `runId = flow12-auto-YYYY-MM-DD` và `forceRefresh: false`.
- Nếu n8n `AUX 01` đã chạy trước lúc `18:00`, lớp dự phòng tự động bị chặn bởi `Batch Idempotency` nên **không bao giờ chạy trùng 2 lần**.

---

## IV. CƠ SỞ DỮ LIỆU & API PHỤC VỤ CƠ CHẾ 2

### 4.1. Migration `014` ([`014_create_export_archives_tables.sql`](file:///home/tmthang/Downloads/ai-jira-agent/backend/src/migrations/014_create_export_archives_tables.sql))
Tạo 2 bảng độc lập (không sửa đổi bất kỳ bảng nào của Flow 1–13):
- **`project_export_archives`:** lưu lịch sử phiên bản (`version_number`, `report_date`, `format`, `file_name`, `file_path`, `file_size`, `dataset_hash`, `issues_count`, `done_count`, `change_summary`, `trigger_source`, `execution_status`, `email_delivery_status`, `recipient_email`, `job_id`, `error_message`).
- **`export_scheduled_jobs`:** lưu nhật ký phiên chạy batch (`run_id` `UNIQUE`, `report_date`, `trigger_source`, `status`, `projects_total`, `projects_exported`, `projects_skipped`, `projects_failed`, `started_at`, `finished_at`).

### 4.2. Danh sách API mới

| Endpoint | Method | Bảo mật | Vai trò |
|---|---|---|---|
| `/api/internal/export/scheduled/run` | `POST` | `internalAuthMiddleware` (`X-Internal-Service-Key`) | Endpoint nội bộ để n8n `AUX 02` kích hoạt xuất tự động toàn bộ dự án. |
| `/api/projects/:projectId/exports/history` | `GET` | JWT `authMiddleware` + kiểm tra chủ dự án | Lấy danh sách lịch sử phiên bản (`v1, v2...`) của dự án. |
| `/api/projects/:projectId/exports/:archiveId/download` | `GET` | JWT `authMiddleware` + kiểm tra chủ dự án + chống Path Traversal | Tải xuống trực tiếp file PDF/Markdown từ `backend/storage/exports/`. |
| `/api/projects/:projectId/exports/auto-run` | `POST` | JWT `authMiddleware` + kiểm tra chủ dự án | Cho phép người dùng kích hoạt chạy thử cơ chế tự động ngay cho dự án (`format`, `forceRefresh`, `sendEmail`). |

---

## V. GIAO DIỆN FRONTEND ([`ExportArchiveSection.jsx`](file:///home/tmthang/Downloads/ai-jira-agent/frontend/src/components/project/ExportArchiveSection.jsx))

Gắn ở cuối trang Chi tiết Dự án ([`ProjectDetailPage.jsx`](file:///home/tmthang/Downloads/ai-jira-agent/frontend/src/pages/ProjectDetailPage.jsx)):
- **Nhãn lịch tự động:** `Lịch tự động: 18:00 GMT+7`.
- **Thanh điều khiển:**
  - Chọn định dạng **PDF** / **Markdown**.
  - Tùy chọn **Gửi đính kèm Gmail** (mặc định bật).
  - Nút **"Kiểm tra & Xuất tự động"** (`forceRefresh: false`): chạy đúng thuật toán SHA-256 Change Detection — nếu Jira không đổi sẽ báo **`Không đổi`** và không spam mail.
  - Nút **"Ép xuất bản mới"** (`forceRefresh: true`): bỏ qua kiểm tra trùng để tạo ngay phiên bản kế tiếp (`v(n+1)`) và gửi file PDF vào Gmail (rất tiện khi demo trước hội đồng).
- **Bảng lịch sử phiên bản:** hiển thị cột *Phiên bản + nguồn kích hoạt*, *Thời điểm*, *Định dạng + dung lượng*, *Tóm tắt thay đổi & tên file*, *Trạng thái (`Đã xuất` / `Không đổi` / `Lỗi`)*, *Email (`Đã gửi` / `Bỏ qua` / `Lỗi gửi`)* và nút **Tải** trực tiếp.

---

## VI. KẾT QUẢ KIỂM THỬ THỰC TẾ (2026-12-25)

- [`test_flow_12.js`](file:///home/tmthang/Downloads/ai-jira-agent/backend/src/tests/test_flow_12.js): **42/42 PASS (100%)** (xác nhận cấu trúc 14 node và live n8n Webhook `Flow12ExportDocumentation`).
- [`test_flow_12_automation.js`](file:///home/tmthang/Downloads/ai-jira-agent/backend/src/tests/test_flow_12_automation.js): **54/54 PASS (100%)** (xác nhận `AUX 01/02`, bảo mật 401, SHA-256 Change Detection, Batch Idempotency, lưu file `%PDF` trên ổ đĩa, tăng version `v(n) → v(n+1)`, chặn cross-user 404, builder email PDF, in-process scheduler và bảo toàn Flow 1–11, 13).
- Regression tests: `test_flow_10.js` (**55/55 PASS**), `test_flow_11.js` (**46/46 PASS**), Frontend ESLint **0 lỗi**, `vite build` **thành công**.
