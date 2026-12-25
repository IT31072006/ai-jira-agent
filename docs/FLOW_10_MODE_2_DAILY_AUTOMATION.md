# GIẢI THÍCH CHI TIẾT FLOW 10 — CƠ CHẾ 2: THỐNG KÊ TỰ ĐỘNG HẰNG NGÀY LÚC 08:00 (SCHEDULED DAILY ANALYTICS)

**Dự án:** AI Requirement-to-Jira Agent  
**Workflow n8n:** `AI Jira Agent - Flow 10 Dashboard Analytics & Agile Metrics Engine` (`Flow10DashboardAnalytics`)  
**Cấu trúc Workflow sau hợp nhất:** **16 Node vật lý** = **12 MAIN Node** + **4 AUX Node** (trong đó `AUX 03` và `AUX 04` phục vụ Cơ chế 2 — Tự động lúc 08:00 GMT+7)  
**Tệp Workflow:** [`n8n/workflows/flow-10-dashboard-analytics.json`](file:///home/tmthang/Downloads/ai-jira-agent/n8n/workflows/flow-10-dashboard-analytics.json)  
**Ngày tạo tài liệu:** 2026-12-25

---

## I. CƠ CHẾ 2 CỦA FLOW 10 LÀ GÌ? GIẢI QUYẾT VẤN ĐỀ NÀO?

### 1.1. Bối cảnh & bài toán thực tế
Trước khi nâng cấp, Flow 10 chỉ có **Cơ chế 1 (On-demand Analytics)**: khi người dùng mở trang Dashboard, hệ thống tính toán và hiển thị trạng thái **tại thời điểm hiện tại**. Điều này dẫn tới 2 giới hạn:
1. **Không có lịch sử tiến độ:** Khi số lượng task `To Do / In Progress / Done` thay đổi qua từng ngày, người quản lý không thể nhìn lại dự án 7 ngày hay 30 ngày trước từng đạt tỷ lệ hoàn thành bao nhiêu %.
2. **Không tự phát hiện biến động:** Không biết hôm nay tăng/giảm bao nhiêu công việc mới, hoàn thành thêm bao nhiêu việc hay tỷ lệ hoàn thành đang tăng hay giảm so với hôm qua.

### 1.2. Giải pháp của Cơ chế 2 — Scheduled Daily Project Analytics (08:00 AM)
**Cơ chế 2** nâng cấp Flow 10 thành hệ thống tự động chụp ảnh tiến độ hằng ngày (**Daily Snapshot**) mà **không cần người dùng mở website**:
- Đúng **08:00 sáng mỗi ngày** theo múi giờ Việt Nam (`Asia/Ho_Chi_Minh`), n8n tự kích hoạt nhánh `AUX 03 → AUX 04`.
- Backend duyệt từng dự án hợp lệ, gọi lại chính nhánh `MAIN 01 → MAIN 12` của Flow 10 để thu thập KPI chính xác (tuyệt đối không dùng Story Points ước lượng giả).
- So sánh số liệu hôm nay với snapshot thành công của ngày liền kề trước đó để tính **biến động tiến độ (Fluctuation Detection)** và sinh nhận xét tiếng Việt tự động.
- Lưu bền vững vào PostgreSQL (`project_analytics_snapshots` & `dashboard_daily_jobs`), có cơ chế chống trùng ngày và hiển thị biểu đồ lịch sử **7 ngày / 30 ngày** ngay trên trang Dashboard (giữ nguyên toàn bộ phần thống kê realtime ở phía trên).

### 1.3. So sánh nhanh Cơ chế 1 và Cơ chế 2 trong cùng Workflow Flow 10

| Tiêu chí | Cơ chế 1 — On-demand Analytics (Giữ nguyên) | Cơ chế 2 — Scheduled Daily Analytics (Tự động) |
|---|---|---|
| **Trigger trên n8n** | `MAIN 01 — Dashboard Webhook Trigger` (`POST /webhook/dashboard-analytics`) | `AUX 03 — Daily Schedule Trigger (08:00)` |
| **Cách kích hoạt** | Người dùng mở `/dashboard`, đổi dự án hoặc bấm làm mới | Tự động chạy ngầm lúc `08:00` sáng GMT+7 (hoặc bấm nút **"Chạy thống kê ngay"** trên Dashboard) |
| **Phạm vi xử lý** | 1 dự án cụ thể hoặc toàn bộ workspace của user đang đăng nhập | Tự động quét tuần tự **tất cả các dự án hợp lệ** trong hệ thống |
| **Lưu trữ dữ liệu** | Trả trực tiếp về UI (cache ngắn 2.5s + promise collapsing) | Lưu **Snapshot theo ngày** vào `project_analytics_snapshots` + nhật ký job vào `dashboard_daily_jobs` |
| **Hiển thị trên UI** | 5 KPI Cards, Completion Banner và 3 biểu đồ realtime phía trên | Mục **Lịch sử thống kê tự động (08:00 AM)** phía dưới: 3 Delta Cards + 2 biểu đồ 7/30 ngày |

---

## II. KIẾN TRÚC & SƠ ĐỒ HOẠT ĐỘNG CƠ CHẾ 2

```mermaid
flowchart TD
    A3["AUX 03 — Daily Schedule Trigger (08:00)<br/>(Mỗi ngày 08:00 • Asia/Ho_Chi_Minh)"] --> A4["AUX 04 — HTTP POST<br/>/api/internal/dashboard/daily-analytics/run<br/>Header: X-Internal-Service-Key"]
    A4 --> Auth{"internalAuthMiddleware<br/>Xác thực Service Key"}
    Auth -- "Sai / Thiếu" --> E401["HTTP 401 Unauthorized"]
    Auth -- "Hợp lệ" --> Idem{"Bước 1: Kiểm tra Idempotency<br/>runId đã completed chưa?"}
    Idem -- "Đã xong & !forceRefresh" --> SkipJob["Bỏ qua chạy trùng (skipped: true)"]
    Idem -- "Chưa xong" --> Projects["Bước 2: Lấy danh sách Project hợp lệ<br/>Ghi job 'running' vào dashboard_daily_jobs"]

    Projects --> Loop["Bước 3: Xử lý độc lập từng Project (Fault Isolation)"]
    Loop --> CallMain["Gọi lại Flow 10 (MAIN 01 → MAIN 12)<br/>qua DashboardFlowService (có Local Fallback)"]
    CallMain --> CheckSP["Kiểm tra KPI & Story Points thật<br/>(Không suy diễn, trả null nếu thiếu)"]
    CheckSP --> Diff["Bước 4: Lấy Snapshot ngày liền kề trước<br/>Tính biến động (Δ Total, Δ Done, Δ Rate, Δ SP)"]
    Diff --> Upsert["Bước 5: Lưu Snapshot vào project_analytics_snapshots<br/>UNIQUE(project_id, snapshot_date) chống trùng ngày"]
    Upsert --> Finish["Bước 6: Cập nhật dashboard_daily_jobs<br/>(completed / partial_failed / failed)"]
    Finish --> UI["Frontend DashboardPage.jsx<br/>Truy vấn lịch sử 7/30 ngày & Delta Cards"]
```

> **Tại sao không tạo vòng lặp vô hạn Backend ↔ n8n?**  
> `AUX 03 → AUX 04` chỉ gọi `/api/internal/dashboard/daily-analytics/run`. Backend sau đó gọi nhánh Webhook `MAIN 01 → MAIN 12` (chỉ đọc dữ liệu từ 4 API `summary`, `status-distribution`, `issue-breakdown`, `creation-trend` rồi trả về `MAIN 12`). Nhánh `MAIN 01..12` tuyệt đối không nối sang `AUX 03/04` và không bao giờ gọi ngược lại `/daily-analytics/run`.

---

## III. CHI TIẾT CÁC THÀNH PHẦN KỸ THUẬT CỦA CƠ CHẾ 2

### 3.1. Hai AUX Node lập lịch trên n8n (`flow-10-dashboard-analytics.json`)

1. **`AUX 03 — Daily Schedule Trigger (08:00)`** (`n8n-nodes-base.scheduleTrigger` v1.2)
   - Cấu hình: `field: "days"`, `daysInterval: 1`, `triggerAtHour: 8`, `triggerAtMinute: 0`.
   - Múi giờ workflow (`settings.timezone`): `Asia/Ho_Chi_Minh`.
   - Nằm ở nhánh phía dưới trên canvas Flow 10, tách biệt trực quan với 14 node nhánh Dashboard (`MAIN 01..12` + `AUX 01/02`).

2. **`AUX 04 — Trigger Backend Daily Analytics`** (`n8n-nodes-base.httpRequest` v4.2)
   - Method: `POST`
   - URL: `={{ ($env.BACKEND_INTERNAL_URL || "").replace(/\/+$/, "") + "/api/internal/dashboard/daily-analytics/run" }}`
   - Header bảo mật: `X-Internal-Service-Key: ={{ $env.INTERNAL_SERVICE_KEY }}` (lấy từ biến môi trường n8n, không hardcode secret).
   - Body JSON gửi sang Backend:
     ```json
     {
       "triggerSource": "N8N_FLOW_10_DAILY_SCHEDULE",
       "timezone": "Asia/Ho_Chi_Minh",
       "reportDate": "YYYY-MM-DD",
       "runId": "flow10-daily-YYYY-MM-DD",
       "triggeredAt": "ISO-8601 timestamp"
     }
     ```
   - Timeout: `30000ms` (30 giây).

---

### 3.2. Quy trình xử lý trong Backend (`DailyAnalyticsService`)
Tệp nguồn: [`backend/src/services/daily-analytics.service.js`](file:///home/tmthang/Downloads/ai-jira-agent/backend/src/services/daily-analytics.service.js)

1. **Chuẩn hóa ngày Việt Nam (`getVietnamDate`):** Dùng `Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' })` để lấy ngày `YYYY-MM-DD` chính xác theo GMT+7, không bị lệch ngày do server chạy UTC.
2. **Chống chạy trùng phiên (`Batch Idempotency`):** Kiểm tra `runId` trong bảng `dashboard_daily_jobs`; nếu đã có phiên `status === 'completed'` và `!forceRefresh` thì bỏ qua ngay.
3. **Lựa chọn Project hợp lệ (`getEligibleProjects`):** Lấy tất cả các dự án thuộc người dùng hợp lệ (`projects JOIN users`).
4. **Gọi lại Flow 10 & Kiểm tra dữ liệu thật (`processProjectDailyAnalytics`):**
   - Kiểm tra chống trùng ngày theo `(project_id, snapshot_date)` nếu `!forceRefresh`.
   - Gọi `DashboardFlowService.fetchFromFlow10({ userId, projectId })` để lấy dữ liệu mới nhất từ nhánh `MAIN 01..12` (tự chuyển sang `Local Simulation Fallback` nếu n8n tạm gián đoạn).
   - Bảo đảm tính trung thực số liệu: `MAIN 09` và `DailyAnalyticsService` chỉ lưu `storyPoints` / `completedStoryPoints` khi có dữ liệu số xác thực; nếu chưa có thì lưu `NULL` (tuyệt đối không suy diễn 5 SP/Story hay 2 SP/Task).
5. **Phát hiện biến động tiến độ (`calculateFluctuations`):**
   - Tìm snapshot liền kề trước đó (`SnapshotModel.findPreviousByProjectId(projectId, snapshotDate)`).
   - Tính toán:
     - `totalIssuesChange` (phân biệt rõ số task mới bổ sung vào scope hay thu hẹp scope)
     - `doneIssuesChange`, `inProgressIssuesChange`, `toDoIssuesChange`
     - `completionRateChange` (chênh lệch điểm phần trăm làm tròn 2 chữ số)
     - `storyPointsChange` (chỉ tính khi **cả hai bản ghi** đều có số Story Points xác thực)
   - Sinh câu đánh giá tự động tiếng Việt (`narrative`) hiển thị trực tiếp lên Dashboard.
6. **Cô lập lỗi từng Project (`Fault Isolation`):**
   - Vòng lặp duyệt từng dự án bọc trong `try/catch` riêng. Nếu dự án A lỗi, Backend ghi snapshot `execution_status = 'FAILED'` cho dự án A và **vẫn tiếp tục hoàn tất** cho các dự án B, C; tổng hợp trạng thái job thành `completed`, `partial_failed` hoặc `failed`.

---

### 3.3. Bộ lập lịch dự phòng tại Backend (`DailyAnalyticsSchedulerService`)
- Tệp nguồn: [`backend/src/services/dailyAnalyticsScheduler.service.js`](file:///home/tmthang/Downloads/ai-jira-agent/backend/src/services/dailyAnalyticsScheduler.service.js), khởi chạy cùng [`backend/server.js`](file:///home/tmthang/Downloads/ai-jira-agent/backend/server.js).
- Kiểm tra chu kỳ mỗi 60 giây; đến `08:00` (`Asia/Ho_Chi_Minh`) sẽ kích hoạt dự phòng với `forceRefresh: false` để **không ghi đè** nếu n8n `AUX 03` đã chạy trước.

---

## IV. CƠ SỞ DỮ LIỆU & API PHỤC VỤ CƠ CHẾ 2

### 4.1. Migrations `011` & `012` (Độc lập, không sửa bảng của Flow 1–9, 11–13)
- **[`011_create_project_analytics_snapshots_table.sql`](file:///home/tmthang/Downloads/ai-jira-agent/backend/src/migrations/011_create_project_analytics_snapshots_table.sql)** — Bảng `project_analytics_snapshots`:
  - Lưu `project_id`, `user_id`, `snapshot_date`, `calculated_at`, `total_issues`, `to_do_issues`, `in_progress_issues`, `done_issues`, `completion_rate`, `story_points`, `completed_story_points`, `execution_status`, `job_id`, cùng các cột JSONB chi tiết (`summary_data`, `status_distribution`, `breakdown_data`, `trend_data`, `completion_metrics`, `fluctuations`).
  - Ràng buộc chống trùng tuyệt đối ở mức CSDL: `CONSTRAINT uq_project_analytics_snapshot_date UNIQUE (project_id, snapshot_date)` kết hợp `ON CONFLICT ... DO UPDATE` trong [`snapshot.model.js`](file:///home/tmthang/Downloads/ai-jira-agent/backend/src/models/snapshot.model.js).
- **[`012_create_dashboard_daily_jobs_table.sql`](file:///home/tmthang/Downloads/ai-jira-agent/backend/src/migrations/012_create_dashboard_daily_jobs_table.sql)** — Bảng `dashboard_daily_jobs`:
  - Lưu nhật ký phiên chạy theo `run_id` (`UNIQUE`), `report_date`, `trigger_source`, `status`, `projects_total`, `projects_succeeded`, `projects_failed`, `error_summary`, `started_at`, `finished_at` (Model: [`daily-job.model.js`](file:///home/tmthang/Downloads/ai-jira-agent/backend/src/models/daily-job.model.js)).

### 4.2. Danh sách API phục vụ Cơ chế 2

| Endpoint | Method | Bảo mật | Vai trò |
|---|---|---|---|
| `/api/internal/dashboard/daily-analytics/run` | `POST` | `internalAuthMiddleware` (`X-Internal-Service-Key`) | Endpoint nội bộ để n8n `AUX 04` chạy thống kê hằng ngày lúc 08:00. |
| `/api/dashboard/snapshots` | `GET` | JWT `authMiddleware` + kiểm tra quyền sở hữu project | Lấy lịch sử snapshot (7 ngày / 30 ngày, tối đa `limit=100`, lọc theo `projectId`). |
| `/api/dashboard/snapshots/latest` | `GET` | JWT `authMiddleware` + kiểm tra quyền sở hữu project | Lấy snapshot mới nhất kèm dữ liệu biến động (`fluctuations`) và `narrative`. |
| `/api/dashboard/daily-analytics/trigger` | `POST` | JWT `authMiddleware` + kiểm tra quyền sở hữu project | Cho phép người dùng chạy thử thống kê và tạo/cập nhật snapshot ngay lập tức (`forceRefresh: true`). |

---

## V. GIAO DIỆN FRONTEND ([`DashboardPage.jsx`](file:///home/tmthang/Downloads/ai-jira-agent/frontend/src/pages/DashboardPage.jsx))

Ở phần dưới của trang `/dashboard` (tách biệt hoàn toàn, không thay thế số liệu realtime ở trên), mục **Lịch sử tiến độ & Thống kê tự động (08:00 AM)** cung cấp:
- **Bộ lọc đồng bộ theo Project/Workspace:** Khi đổi dự án ở thanh lọc trên cùng, cả phần realtime lẫn phần lịch sử snapshot đều tự tải lại đúng phạm vi dự án đó.
- **Bộ chọn khung thời gian:** Chuyển đổi linh hoạt giữa **7 ngày qua** và **30 ngày qua**.
- **Nút "Chạy thống kê ngay":** Kích hoạt `dashboardApi.triggerDailyAnalytics(selectedProjectId)` để tạo/cập nhật bản snapshot của ngày hôm nay phục vụ kiểm thử & demo mà không cần đợi 08:00 sáng.
- **Banner Snapshot gần nhất:** Hiển thị ngày snapshot, thời điểm tính toán (`calculated_at`) và dòng **Đánh giá biến động (`narrative`)**.
- **3 Thẻ biến động (Delta Cards):**
  1. `Biến động hoàn thành (Δ Done)`
  2. `Biến động tỷ lệ hoàn thành (Δ Rate)`
  3. `Biến động phạm vi (Δ Total Issues)`
- **2 Biểu đồ Recharts lịch sử:**
  1. **Cơ cấu công việc theo ngày** (Stacked BarChart: `To Do`, `In Progress`, `Done`).
  2. **Diễn tiến Tỷ lệ hoàn thành (%)** (LineChart từ 0% đến 100%).

---

## VI. KẾT QUẢ KIỂM THỬ THỰC TẾ

- [`test_flow_10.js`](file:///home/tmthang/Downloads/ai-jira-agent/backend/src/tests/test_flow_10.js): **55/55 PASS (100%)** (cấu trúc 16 node = 12 MAIN + 4 AUX, bảo mật 401/403, live n8n webhook, fallback).
- [`test_flow_10_daily_automation.js`](file:///home/tmthang/Downloads/ai-jira-agent/backend/src/tests/test_flow_10_daily_automation.js): **69/69 PASS (100%)** (xác nhận `AUX 03` 08:00 GMT+7 & `AUX 04`, không suy diễn Story Points, bảo mật `/daily-analytics/run`, lưu snapshot DB & chống trùng ngày, tính biến động chính xác, cô lập lỗi từng project, API lịch sử, in-process scheduler và bảo toàn Flow 1–9, 11–13).
- [`test_dashboard_performance.js`](file:///home/tmthang/Downloads/ai-jira-agent/backend/src/tests/test_dashboard_performance.js): **PASS** (đúng 5 SQL queries không N+1; 4 API song song ~15ms trên ~440 issues).
