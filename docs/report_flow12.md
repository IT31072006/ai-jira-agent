# BÁO CÁO KỸ THUẬT CHI TIẾT — FLOW 12: AUTOMATED LIVING DOCUMENTATION & EXPORT ENGINE

**Dự án:** AI Requirement-to-Jira Agent  
**Workflow ID:** `Flow12ExportDocumentation`  
**Tên Workflow:** `AI Jira Agent - Flow 12 PDF & Markdown Export Engine`  
**File Workflow:** [`n8n/workflows/flow-12-export-documentation.json`](file:///home/tmthang/Downloads/ai-jira-agent/n8n/workflows/flow-12-export-documentation.json)  
**Cập nhật lần cuối:** 2026-12-25 (Nâng cấp Dual-Trigger tự động 18:00 GMT+7 + Change Detection + Kho lưu trữ phiên bản + Email đính kèm PDF)  
**Trạng thái kiểm thử thực tế:**
- ✅ [`test_flow_12.js`](file:///home/tmthang/Downloads/ai-jira-agent/backend/src/tests/test_flow_12.js): **42/42 Tests Passed (100%)** (trực tiếp qua n8n Flow 12 14-node đang Active)
- ✅ [`test_flow_12_automation.js`](file:///home/tmthang/Downloads/ai-jira-agent/backend/src/tests/test_flow_12_automation.js): **54/54 Tests Passed (100%)**
- ✅ Regression check: [`test_flow_10.js`](file:///home/tmthang/Downloads/ai-jira-agent/backend/src/tests/test_flow_10.js) (**55/55 PASS**), [`test_flow_11.js`](file:///home/tmthang/Downloads/ai-jira-agent/backend/src/tests/test_flow_11.js) (**46/46 PASS**)
- ✅ Frontend ESLint (`ExportArchiveSection.jsx`, `ProjectDetailPage.jsx`, `exportApi.js`): **0 errors, 0 warnings** & `vite build` **Success**

---

## I. TỔNG QUAN & KIẾN TRÚC 2 CHẾ ĐỘ (DUAL-TRIGGER 14 NODE)

**Flow 12 (Automated Living Documentation & PDF/Markdown Export Engine)** là hệ thống xuất bản và lưu trữ tài liệu đặc tả yêu cầu phần mềm 3 tầng (**Epic $\rightarrow$ User Story $\rightarrow$ Task / Sub-task**) hoạt động theo mô hình **2 trong 1** trên cùng một workflow n8n duy nhất (**12 MAIN Node + 2 AUX Node = 14 Node vật lý**, múi giờ `Asia/Ho_Chi_Minh`):

### 1.1. Chế độ 1 — Xuất tài liệu theo yêu cầu (On-demand Export — 12 MAIN Nodes)
- Kích hoạt khi người dùng bấm **"Xuất tài liệu"** ([ProjectDetailPage.jsx](file:///home/tmthang/Downloads/ai-jira-agent/frontend/src/pages/ProjectDetailPage.jsx)) hoặc **"Xuất bản nháp"** ([RequirementAnalyzer.jsx](file:///home/tmthang/Downloads/ai-jira-agent/frontend/src/components/ai/RequirementAnalyzer.jsx)).
- Hỗ trợ 2 nguồn dữ liệu: **Jira Cloud (`source='jira'`)** và **Bản nháp AI (`source='draft'`)** kèm Story Points, Estimated Hours và BDD Acceptance Criteria.
- Hỗ trợ 2 định dạng: **PDF A4 Unicode (`DejaVuSans.ttf`)** và **Markdown UTF-8 (`.md`)**.
- Có tầng dự phòng **Direct Backend Fallback** đảm bảo tải file 100% kể cả khi n8n tạm gián đoạn.

### 1.2. Chế độ 2 — Tài liệu Sống tự động hằng ngày 18:00 (Scheduled Living Documentation — 2 AUX Nodes)
- Tự động kích hoạt lúc **18:00 hằng ngày (`Asia/Ho_Chi_Minh`)** bởi `AUX 01 — Daily Scheduled Export Trigger (18:00)` $\rightarrow$ `AUX 02 — Trigger Backend Scheduled Export` mà **không cần người dùng mở website**.
- **Phát hiện thay đổi thông minh (Change Detection bằng SHA-256):** So sánh mã băm tập Jira Issues hiện tại với phiên bản thành công gần nhất; chỉ sinh phiên bản mới (`v1`, `v2`, `v3`...) khi dữ liệu thực sự thay đổi, tự bỏ qua (`SKIPPED_NO_CHANGES`) nếu không có thay đổi để tránh xuất rác và spam email.
- **Lưu trữ bền vững (Persistent Storage + PostgreSQL):** Lưu file vật lý vào `backend/storage/exports/<projectId>/` kèm metadata phiên bản và tóm tắt biến động vào bảng `project_export_archives`, nhật ký job vào `export_scheduled_jobs` (Migration `014`).
- **Tự động bàn giao qua Email đính kèm PDF:** Sử dụng `EmailService` (Nodemailer SMTP hỗ trợ `attachments`) tự động gửi báo cáo đặc tả kèm file PDF đính kèm tới hộp thư của chủ dự án.
- **Lớp dự phòng Backend:** `ScheduledExportSchedulerService` chạy cùng `backend/server.js` kiểm tra lúc `18:00` dùng chung `runId` (`flow12-auto-YYYY-MM-DD`, `forceRefresh: false`) để dự phòng nếu n8n tắt mà không bao giờ gây chạy trùng.

---

## II. SƠ ĐỒ LUỒNG THỰC THI N8N FLOW 12 (14 NODES)

```mermaid
flowchart LR
    subgraph MODE_1 ["Chế độ 1 — On-demand Export (12 MAIN Nodes)"]
        M1["MAIN 01<br/>Webhook Trigger<br/>(/export-documentation)"] --> M2{"MAIN 02<br/>Validate Request"}
        M2 -- "False (400)" --> M12["MAIN 12<br/>Respond to Export Request"]
        M2 -- "True" --> M3["MAIN 03<br/>Verify Permission"]
        M3 --> M4["MAIN 04<br/>Fetch Project Data"]
        M4 --> M5{"MAIN 05<br/>Validate Dataset"}
        M5 -- "False (422)" --> M12
        M5 -- "True" --> M6{"MAIN 06<br/>Switch Format"}
        M6 -- "pdf" --> M7["MAIN 07<br/>Prepare PDF Config"] --> M8["MAIN 08<br/>Generate PDF"] --> M11["MAIN 11<br/>Normalize Result"]
        M6 -- "markdown" --> M9["MAIN 09<br/>Prepare MD Config"] --> M10["MAIN 10<br/>Generate Markdown"] --> M11
        M11 --> M12
    end

    subgraph MODE_2 ["Chế độ 2 — Scheduled Living Documentation (2 AUX Nodes)"]
        A1["AUX 01<br/>Daily Scheduled Export Trigger<br/>(18:00 Asia/Ho_Chi_Minh)"] --> A2["AUX 02<br/>HTTP POST<br/>/api/internal/export/scheduled/run"]
    end

    A2 -.->|"Backend kiểm tra SHA-256 Change Detection,<br/>gọi lại MAIN 01 sinh file, lưu Archive & gửi Gmail"| M1
```

---

## III. DANH SÁCH 14 NODE TRONG WORKFLOW (`flow-12-export-documentation.json`)

### 3.1. 12 MAIN Nodes (Giữ nguyên 100%)

| STT | Tên Node | Type & Version | Vai trò kỹ thuật |
|:---:|:---|:---|:---|
| **01** | `MAIN 01 — Export Webhook Trigger` | `n8n-nodes-base.webhook` (v2) | Nhận `POST /webhook/export-documentation` (`responseMode: "responseNode"`). |
| **02** | `MAIN 02 — Validate Export Request` | `n8n-nodes-base.if` (v2.2) | Kiểm tra `projectId` không rỗng và `format` thuộc `['pdf', 'markdown', 'md']`. |
| **03** | `MAIN 03 — Verify Project Permission` | `n8n-nodes-base.httpRequest` (v4.2) | Gọi `POST /api/internal/export/verify-permission` xác minh quyền dự án. |
| **04** | `MAIN 04 — Fetch Project Export Data` | `n8n-nodes-base.httpRequest` (v4.2) | Gọi `POST /api/internal/export/fetch-data` lấy cây 3 tầng từ PostgreSQL hoặc AI draft. |
| **05** | `MAIN 05 — Validate Hierarchy Dataset` | `n8n-nodes-base.if` (v2.2) | Kiểm tra `$json.success === true && $json.data.model`. |
| **06** | `MAIN 06 — Route Export Format` | `n8n-nodes-base.switch` (v3.2) | Định tuyến Output 0 (`pdf`) hoặc Output 1 (`markdown`/`md`). |
| **07** | `MAIN 07 — Prepare PDF Configuration` | `n8n-nodes-base.set` (v3.4) | Thiết lập A4, margin 45pt, font `DejaVuSans`, banner `#0f172a`, số trang. |
| **08** | `MAIN 08 — Generate PDF via Backend` | `n8n-nodes-base.httpRequest` (v4.2) | Gọi `POST /api/internal/export/generate-pdf` sinh buffer PDF qua `PDFKit`. |
| **09** | `MAIN 09 — Prepare Markdown Configuration` | `n8n-nodes-base.set` (v3.4) | Thiết lập cấu hình UTF-8, stats, checklists và Jira links. |
| **10** | `MAIN 10 — Generate Markdown via Backend` | `n8n-nodes-base.httpRequest` (v4.2) | Gọi `POST /api/internal/export/generate-markdown` sinh nội dung `.md`. |
| **11** | `MAIN 11 — Normalize Export Result` | `n8n-nodes-base.code` (v2) | Hội tụ 2 nhánh PDF/MD không cần Merge Node; chuẩn hóa `exportId`, `fileName`, `downloadUrl`. |
| **12** | `MAIN 12 — Respond to Export Request` | `n8n-nodes-base.respondToWebhook` (v1.5) | Trả JSON + dynamic HTTP status code (`200`, `400`, `403`, `422`, `500`). |

### 3.2. 2 AUX Nodes (Nhánh Tự động hóa 18:00)

| STT | Tên Node | Type & Version | Cấu hình & Vai trò |
|:---:|:---|:---|:---|
| **01** | `AUX 01 — Daily Scheduled Export Trigger (18:00)` | `n8n-nodes-base.scheduleTrigger` (v1.2) | Chu kỳ hằng ngày (`daysInterval: 1`), kích hoạt lúc `18:00` múi giờ `Asia/Ho_Chi_Minh`. |
| **02** | `AUX 02 — Trigger Backend Scheduled Export` | `n8n-nodes-base.httpRequest` (v4.2) | Gửi `POST {$env.BACKEND_INTERNAL_URL}/api/internal/export/scheduled/run` (timeout 60s), xác thực bằng header `X-Internal-Service-Key: {{ $env.INTERNAL_SERVICE_KEY }}`, truyền `reportDate`, `runId: flow12-auto-YYYY-MM-DD`, `format: 'pdf'`, `sendEmail: true`. |

---

## IV. BACKEND APIS, DATABASE & FRONTEND

### 4.1. Danh sách API Backend Flow 12
- **Public APIs (`/api/projects/:projectId/...`, bảo vệ JWT `authMiddleware`):**
  - `GET / POST /api/projects/:projectId/export` — Xuất & tải trực tiếp PDF/Markdown (On-demand cũ, giữ nguyên 100%).
  - `GET /api/projects/:projectId/exports/history` — Lấy danh sách lịch sử các phiên bản tài liệu tự động (`v1`, `v2`...).
  - `GET /api/projects/:projectId/exports/:archiveId/download` — Tải lại bất kỳ phiên bản đã lưu nào trên ổ đĩa (xác minh chủ sở hữu dự án + chống path traversal).
  - `POST /api/projects/:projectId/exports/auto-run` — Kích hoạt chạy kiểm tra & xuất tự động cho dự án (hỗ trợ `format`, `forceRefresh`, `sendEmail`).
- **Internal APIs (`/api/internal/export/*`, bảo vệ `internalAuthMiddleware`):**
  - `POST /verify-permission`, `POST /fetch-data`, `POST /generate-pdf`, `POST /generate-markdown`, `GET /download/:exportId`.
  - `POST /scheduled/run` — Endpoint mới cho `AUX 02` kích hoạt phiên xuất batch toàn hệ thống.

### 4.2. Database PostgreSQL ([`014_create_export_archives_tables.sql`](file:///home/tmthang/Downloads/ai-jira-agent/backend/src/migrations/014_create_export_archives_tables.sql))
- **`project_export_archives`:** Lưu `project_id`, `user_id`, `version_number`, `report_date`, `format`, `file_name`, `file_path`, `file_size`, `dataset_hash` (SHA-256), `issues_count`, `done_count`, `change_summary` (JSONB), `trigger_source`, `execution_status` (`SUCCESS` / `SKIPPED_NO_CHANGES` / `FAILED`), `email_delivery_status` (`SENT` / `SKIPPED` / `FAILED`), `recipient_email`, `job_id`.
- **`export_scheduled_jobs`:** Lưu nhật ký batch job theo `run_id` (`UNIQUE`) phục vụ chống chạy trùng và thống kê `projects_total`, `projects_exported`, `projects_skipped`, `projects_failed`.

### 4.3. Giao diện Frontend ReactJS
- **[`ExportArchiveSection.jsx`](file:///home/tmthang/Downloads/ai-jira-agent/frontend/src/components/project/ExportArchiveSection.jsx)** tích hợp trên [`ProjectDetailPage.jsx`](file:///home/tmthang/Downloads/ai-jira-agent/frontend/src/pages/ProjectDetailPage.jsx):
  - Hiển thị lịch chạy tự động `18:00 GMT+7`, chọn định dạng PDF/Markdown, tùy chọn **Gửi đính kèm Gmail**.
  - 2 nút thao tác trực quan phục vụ sử dụng & demo: **"Kiểm tra & Xuất tự động"** (chạy với Change Detection) và **"Ép xuất bản mới"** (`forceRefresh: true`).
  - Bảng lịch sử phiên bản (`v1`, `v2`...) kèm mô tả thay đổi, trạng thái xuất, trạng thái gửi Email và nút **Tải** trực tiếp.
- Giữ nguyên [`ExportModal.jsx`](file:///home/tmthang/Downloads/ai-jira-agent/frontend/src/components/project/ExportModal.jsx) và nút xuất bản nháp trong [`RequirementAnalyzer.jsx`](file:///home/tmthang/Downloads/ai-jira-agent/frontend/src/components/ai/RequirementAnalyzer.jsx).

---

## V. BẰNG CHỨNG KIỂM THỬ THỰC TẾ (2026-12-25)

| Bộ kiểm thử | Nội dung xác minh | Kết quả |
|---|---|---|
| [`test_flow_12.js`](file:///home/tmthang/Downloads/ai-jira-agent/backend/src/tests/test_flow_12.js) | Cấu trúc 14 node (12 MAIN + 2 AUX), xuất PDF/MD hợp lệ, lỗi 400/404, dự án trống, phân cấp 3 tầng, Unicode tiếng Việt `DejaVuSans`, Direct Fallback, gọi trực tiếp n8n Webhook `Flow12ExportDocumentation`. | **42/42 PASS (100%)** |
| [`test_flow_12_automation.js`](file:///home/tmthang/Downloads/ai-jira-agent/backend/src/tests/test_flow_12_automation.js) | `AUX 01` (18:00 GMT+7) & `AUX 02` (`X-Internal-Service-Key`), bảo mật 401 `/scheduled/run`, SHA-256 Change Detection, batch xuất 8/8 dự án + lưu file PDF thật trên ổ đĩa, chặn chạy trùng `runId`, tự bỏ qua 8/8 dự án khi không đổi (`SKIPPED_NO_CHANGES`), Public APIs `history` / `download` (`%PDF`) / `auto-run` tăng version (`v3 -> v4`), chặn cross-user 404, builder email PDF, in-process scheduler, bảo toàn Flow 1–11 & 13. | **54/54 PASS (100%)** |
| [`test_flow_10.js`](file:///home/tmthang/Downloads/ai-jira-agent/backend/src/tests/test_flow_10.js) | Regression test Flow 10 | **55/55 PASS (100%)** |
| [`test_flow_11.js`](file:///home/tmthang/Downloads/ai-jira-agent/backend/src/tests/test_flow_11.js) | Regression test Flow 11 | **46/46 PASS (100%)** |
| Frontend Lint & Build | `npx eslint` (0 errors/warnings) + `npm run build` (1.14s) | **PASS (100%)** |
