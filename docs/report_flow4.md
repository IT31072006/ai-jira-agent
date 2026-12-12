# BÁO CÁO KỸ THUẬT CHI TIẾT — FLOW 4: AI REQUIREMENT ANALYSIS & DECOMPOSITION

**Dự án:** AI Requirement-to-Jira Agent  
**Workflow ID:** `Flow4AiRequirement`  
**Tên Workflow:** `AI Jira Agent - Flow 4 AI Requirement Analysis & Decomposition`  
**File Workflow:** `n8n/workflows/flow-4-ai-requirement.json`  
**Ngày lập báo cáo:** 2026-12-06  
**Trạng thái kiểm thử tính năng (Backend Fallback & Schema):**
- ✅ `test_acceptance_criteria.js`: **4/4 Tests Passed** (BDD Acceptance Criteria Given-When-Then + Export MD/PDF)
- ✅ `test_story_points_estimation.js`: **4/4 Tests Passed** (Story Points Fibonacci, Estimated Hours, Complexity Reason, KPI Metrics)

---

## I. TỔNG QUAN & VAI TRÒ CỦA FLOW 4

**Flow 4 (AI Requirement Analysis & Decomposition)** là luồng lõi sử dụng **AI (Google Gemini)** để tiếp nhận văn bản đặc tả yêu cầu phần mềm tự nhiên từ người dùng (Product Owner / Business Analyst) và tự động bóc tách thành **Cây phân cấp Agile 3 tầng**:

1. **Epic (Cấp 1):** Phân hệ hoặc nhóm tính năng lớn (`title`, `description`).
2. **User Story (Cấp 2):** Câu chuyện người dùng (`title`, `description`) kèm:
   - **`acceptance_criteria` / `acceptanceCriteria`:** Danh sách tiêu chí nghiệm thu chuẩn **BDD (Given – When – Then)** (prompt yêu cầu tối thiểu 2 tiêu chí/Story).
   - **Agile Effort Estimation:** `story_points` (dãy Fibonacci: `1, 2, 3, 5, 8, 13`), `estimated_hours`, `complexity_reason`.
3. **Task (Cấp 3):** Các đầu việc kỹ thuật chi tiết (`title`, `description`, `story_points`, `estimated_hours`, `complexity_reason`).

Sau khi Flow 4 bóc tách xong mảng `epics`, Backend tự động chuyển tiếp dữ liệu này sang **Flow 5 (`transformHierarchyTree`)** để gắn ID phân cấp, tính toán KPI tổng hợp và cấu hình hiển thị cây trên giao diện React.

---

## II. KIẾN TRÚC TỔNG THỂ & LUỒNG DỮ LIỆU END-TO-END

### 2.1. Luồng đi từ Frontend → Backend → n8n Flow 4 → Flow 5

```mermaid
flowchart TD
    UI["Frontend: RequirementAnalyzer.jsx<br/>handleSubmit() gọi analyzeRequirement()"] --> API["Frontend API: aiApi.js<br/>POST /api/ai/analyze (timeout: 120s)"]
    API --> Route["Backend Route: ai.routes.js<br/>POST /api/ai/analyze"]
    Route --> Ctrl["ai.controller.js: analyze()<br/>Kiểm tra requirement không rỗng"]
    Ctrl --> Svc["ai.service.js: analyzeRequirement()<br/>Retry tối đa 2 lần qua postToN8n()"]

    Svc -->|HTTP POST /webhook-test/ai-requirement<br/>hoặc fallback /webhook/ai-requirement| N1

    subgraph N8N_FLOW4 ["n8n Workflow: Flow 4 (15 Nodes)"]
        N1["Node 1: Webhook Trigger<br/>(POST /ai-requirement)"] --> N2["Node 2: Normalize Inbound Payload<br/>(Set: trim, charCount, requestId)"]
        N2 --> N3{"Node 3: Validate Input Data<br/>(charCount > 19 ?)"}

        N3 -- "False (< 20 ký tự)" --> N10["Node 10: Handle Input Validation Error"]
        N10 --> N11["Node 11: Respond Error (400)"]

        N3 -- "True (>= 20 ký tự)" --> N4["Node 4: Build Structured Agile AI Prompt<br/>(Code Node)"]
        N4 --> N5["Node 5: Google Gemini Engine<br/>(gemini-3.1-flash-lite, retry 3x)"]
        N5 --> N6{"Node 6: Check AI Output Presence"}

        N6 -- "False (Rỗng / Quota 429)" --> N12["Node 12: Handle AI Generation Error"]
        N12 --> N13["Node 13: Respond AI Error (502)"]

        N6 -- "True (Có nội dung)" --> N7["Node 7: Clean & Parse JSON Output<br/>(Lọc ```json, chuẩn hóa 3 tầng + KPI)"]
        N7 --> N8{"Node 8: Validate Epic Story Task Schema<br/>(isValidSchema === true ?)"}

        N8 -- "False (Sai JSON / thiếu epics)" --> N14["Node 14: Handle JSON & Schema Error"]
        N14 --> N15["Node 15: Respond Schema Error (422)"]

        N8 -- "True (Hợp lệ)" --> N9["Node 9: Respond Success (200 OK)"]
    end

    N11 & N13 & N15 -.->|Nếu Flow 4 lỗi / timeout / offline| Fallback["ai.service.js: getSmartFallback(requirement)<br/>(Simulation Engine: SmartRide / Auth / Generic)"]
    N9 --> Flow5["ai.service.js: transformHierarchyTree()<br/>Gửi epics sang Flow 5 (hoặc Local Hierarchy Fallback)"]
    Fallback --> Flow5
    Flow5 --> Res["Trả về Frontend: epics, treeData, kpiMetrics, metadata"]
```

---

## III. GIẢI THÍCH CHI TIẾT TỪNG NODE TRONG WORKFLOW FLOW 4 (15 NODES)

File định nghĩa: [`n8n/workflows/flow-4-ai-requirement.json`](file:///home/tmthang/Downloads/ai-jira-agent/n8n/workflows/flow-4-ai-requirement.json) (`active: true`, `executionOrder: "v1"`).  
Workflow gồm **9 Node luồng chính (Happy Path)** và **6 Node xử lý & phản hồi lỗi (Error Handling)**.

### 3.1. Nhóm 9 Node Luồng Chính (Happy Path)

#### 1. `Node 1 - Webhook Trigger (AI Requirement)`
- **Type:** `n8n-nodes-base.webhook` (v2) | **ID:** `f4-node-1-webhook`
- **Cấu hình:** HTTP `POST`, path `ai-requirement`, `responseMode: "responseNode"`.
- **Vai trò:** Cổng tiếp nhận yêu cầu phân tích từ Backend `ai.service.js`. Nhận payload JSON chứa `{ requirement, projectId, userId }` (có thể nằm trực tiếp hoặc trong `$json.body`). Nhờ chế độ `responseNode`, workflow chỉ đóng kết nối HTTP khi chạy tới một trong các node `Respond to Webhook` (`Node 9`, `11`, `13`, `15`).
- **Kết nối tiếp:** $\rightarrow$ `Node 2`.

#### 2. `Node 2 - Normalize Inbound Payload`
- **Type:** `n8n-nodes-base.set` (v3.4) | **ID:** `f4-node-2-normalize`
- **Vai trò:** Chuẩn hóa dữ liệu thô đầu vào về cấu trúc đồng nhất trước khi kiểm tra hợp lệ:
  - `requirement` (`string`): Lấy từ `$json.body?.requirement || $json.requirement || ''` và `.trim()`.
  - `projectId` (`string`): Ép chuỗi dự án (mặc định `''`).
  - `userId` (`string`): Lấy `userId` hoặc fallback `'system-user'`.
  - `requestId` (`string`): Dùng `requestId` truyền lên hoặc tự sinh `'req-ai-' + $now.toMillis()`.
  - `timestamp` (`string`): Thời điểm tiếp nhận ISO (`$now.toISO()`).
  - `charCount` (`number`): Độ dài chuỗi `requirement` sau khi `.trim()`, phục vụ bước kiểm tra ở Node 3.
- **Kết nối tiếp:** $\rightarrow$ `Node 3`.

#### 3. `Node 3 - Validate Input Data (If)`
- **Type:** `n8n-nodes-base.if` (v2) | **ID:** `f4-node-3-validate-input`
- **Điều kiện:** `$json.charCount > 19` (tức yêu cầu phải có **tối thiểu 20 ký tự** có nghĩa sau khi cắt khoảng trắng).
- **Vai trò:** Chặn sớm các nội dung quá ngắn hoặc vô nghĩa trước khi gọi AI nhằm tiết kiệm quota Google Gemini API.
- **Kết nối tiếp:**
  - **True:** $\rightarrow$ `Node 4`.
  - **False:** $\rightarrow$ `Node 10` (nhánh lỗi `400 Bad Request`).

#### 4. `Node 4 - Build Structured Agile AI Prompt`
- **Type:** `n8n-nodes-base.code` (v2, mode `runOnceForEachItem`) | **ID:** `f4-node-4-prompt-builder`
- **Vai trò:** Đóng vai trò **Prompt Engineering Layer**, ghép văn bản yêu cầu `item.requirement` vào khung System/Task Prompt chuẩn hóa:
  - Gán vai trò AI: *Chuyên gia Kiến trúc Phần mềm và AI Phân tích Yêu cầu Agile (Senior Product Owner / Business Analyst)*.
  - Yêu cầu bóc tách đúng 3 tầng `Epic → User Story → Task`.
  - Bắt buộc mỗi Story phải có mảng `acceptance_criteria` theo chuẩn **BDD (`Given - When - Then`)** (tối thiểu 2 tiêu chí).
  - Bắt buộc mỗi Story và Task phải có 3 trường ước lượng Agile: `story_points` (Fibonacci `1, 2, 3, 5, 8, 13`), `estimated_hours` (quy đổi tham chiếu: `1 SP = 2-4h`, `2 SP = 4-8h`, `3 SP = 8-12h`, `5 SP = 16-20h`, `8 SP = 32-40h`), và `complexity_reason`.
  - Ràng buộc định dạng: Chỉ trả về **1 đối tượng JSON duy nhất** khớp schema mẫu, **không bọc trong ` ```json `**.
- **Đầu ra:** Giữ nguyên các trường của `item` và gắn thêm thuộc tính `prompt`.
- **Kết nối tiếp:** $\rightarrow$ `Node 5`.

#### 5. `Node 5 - AI Generation Engine (Google Gemini)`
- **Type:** `@n8n/n8n-nodes-langchain.googleGemini` (v1.1) | **ID:** `f4-node-5-gemini`
- **Cấu hình:**
  - Model: `models/gemini-3.1-flash-lite`
  - Prompt đầu vào: `={{ $json.prompt }}`
  - `jsonOutput: true` (ép Gemini ưu tiên trả structured JSON).
  - Credential: `Google Gemini(PaLM) Api account` (`id: "JSBKgpWH4oIbMUSJ"`).
  - **Cơ chế chịu lỗi tại node:** `retryOnFail: true`, `maxTries: 3`, `waitBetweenTries: 2000` (2 giây), và **`continueOnFail: true`** (nếu lỗi API/Quota 429 vẫn cho đi tiếp sang Node 6 để trả lỗi 502 có kiểm soát thay vì treo execution).
- **Kết nối tiếp:** $\rightarrow$ `Node 6`.

#### 6. `Node 6 - Check AI Output Presence (If)`
- **Type:** `n8n-nodes-base.if` (v2) | **ID:** `f4-node-6-check-ai-output`
- **Điều kiện:** Kiểm tra chuỗi trích xuất từ một trong các đường dẫn phản hồi khả dĩ của Gemini/LangChain (`$json.content`, `$json.text`, `$json.parts[0]?.text`, `$json.message?.content`, `$json.response?.text`, `$json.candidates[0]?.content?.parts[0]?.text`) sau khi `.trim()` phải khác rỗng (`notEquals ""`).
- **Vai trò:** Phát hiện trường hợp Node 5 bị lỗi âm thầm (do `continueOnFail: true`), hết quota 429, hoặc AI trả về rỗng.
- **Kết nối tiếp:**
  - **True:** $\rightarrow$ `Node 7`.
  - **False:** $\rightarrow$ `Node 12` (nhánh lỗi `502 Bad Gateway`).

#### 7. `Node 7 - Clean & Parse JSON Output`
- **Type:** `n8n-nodes-base.code` (v2, mode `runOnceForEachItem`) | **ID:** `f4-node-7-clean-parse-json`
- **Vai trò:** Xử lý hậu kỳ (Post-processing) & chuẩn hóa dữ liệu AI trả về qua 4 bước:
  1. **Trích xuất văn bản thô:** Dò theo thứ tự `item.content?.parts?.[0]?.text` $\rightarrow$ `item.parts?.[0]?.text` $\rightarrow$ `item.candidates?.[0]?.content?.parts?.[0]?.text` $\rightarrow$ `item.content` $\rightarrow$ `item.text` $\rightarrow$ `item.response?.text` $\rightarrow$ `JSON.stringify(item)`.
  2. **Làm sạch & Parse JSON:** Loại bỏ thẻ markdown ` ```json ` / ` ``` `; thử `JSON.parse(cleanText)`, nếu lỗi do AI chèn chữ thừa bên ngoài thì cắt đoạn từ `{` đầu tiên đến `}` cuối cùng để parse lại.
  3. **Chuẩn hóa 3 tầng (`sanitizedEpics`):**
     - Duyệt `epics` (`parsed.epics || parsed.Epics || parsed.modules`), chuẩn hóa tên trường song song cả `snake_case` và `camelCase` (`story_points`/`storyPoints`, `estimated_hours`/`estimatedHours`, `complexity_reason`/`complexityReason`, `acceptance_criteria`/`acceptanceCriteria`) để tương thích cả Backend và Frontend.
     - Nếu thiếu điểm ở Task: mặc định `storyPoints = 2`, `estimatedHours = tPoints * 4`.
     - Nếu thiếu điểm ở Story: tự động cộng dồn từ danh sách Tasks con (hoặc mặc định `3 SP`, `defaultStoryPoints * 4` giờ nếu chưa có Task).
  4. **Tổng hợp Metadata:** Tính `totalEpics`, `totalStories`, `totalTasks`, `totalStoryPoints`, `totalEstimatedHours`, gắn `model: 'models/gemini-3.1-flash-lite'`. Nếu không có mảng `epics` hợp lệ, trả về `{ isValidSchema: false, schemaErrorDetails, rawOutput: cleanText.slice(0, 300) }`.
- **Kết nối tiếp:** $\rightarrow$ `Node 8`.

#### 8. `Node 8 - Validate Epic Story Task Schema (If)`
- **Type:** `n8n-nodes-base.if` (v2) | **ID:** `f4-node-8-validate-schema`
- **Điều kiện:** `$json.isValidSchema === true`.
- **Vai trò:** Cổng kiểm định schema cuối cùng trước khi trả về Backend.
- **Kết nối tiếp:**
  - **True:** $\rightarrow$ `Node 9`.
  - **False:** $\rightarrow$ `Node 14` (nhánh lỗi `422 Unprocessable Entity`).

#### 9. `Node 9 - Respond Success (200 OK)`
- **Type:** `n8n-nodes-base.respondToWebhook` (v1.5) | **ID:** `f4-node-9-respond-success`
- **Vai trò:** Phản hồi kết quả thành công (`responseCode: 200`, body `={{ $json }}` gồm `{ success: true, isValidSchema: true, epics, metadata }`) về Express Backend.

---

### 3.2. Nhóm 6 Node Xử Lý & Phản Hồi Lỗi (Error Handling)

| Node | Type | Kích hoạt từ | HTTP Status | Payload trả về |
|---|---|---|---:|---|
| **Node 10 - Handle Input Validation Error** | `Set` (v3.4) | `Node 3` (False) | — | `{ success: false, error: "INVALID_REQUIREMENT_INPUT", message: "...tối thiểu 20 ký tự.", receivedLength, requestId, timestamp }` |
| **Node 11 - Respond Validation Error (400)** | `Respond to Webhook` (v1.5) | `Node 10` | **400** | Trả JSON từ Node 10 về Backend. |
| **Node 12 - Handle AI Generation Error** | `Set` (v3.4) | `Node 6` (False) | — | `{ success: false, error: "AI_GENERATION_FAILED", message: "...không phản hồi hoặc vượt Quota 429.", requestId, timestamp }` |
| **Node 13 - Respond AI Error (502)** | `Respond to Webhook` (v1.5) | `Node 12` | **502** | Trả JSON từ Node 12 về Backend. |
| **Node 14 - Handle JSON & Schema Error** | `Set` (v3.4) | `Node 8` (False) | — | `{ success: false, error: "INVALID_JSON_OR_SCHEMA", message: schemaErrorDetails, rawOutput (max 300 chars), requestId, timestamp }` |
| **Node 15 - Respond Schema Error (422)** | `Respond to Webhook` (v1.5) | `Node 14` | **422** | Trả JSON từ Node 14 về Backend. |

---

## IV. MÃ NGUỒN BACKEND & FRONTEND LIÊN QUAN

### 4.1. Backend ExpressJS
1. **Route ([`backend/src/routes/ai.routes.js`](file:///home/tmthang/Downloads/ai-jira-agent/backend/src/routes/ai.routes.js)):**
   - Định nghĩa `POST /api/ai/analyze` gắn trực tiếp vào `analyze` (gắn tại `/api/ai` trong [`routes/index.js`](file:///home/tmthang/Downloads/ai-jira-agent/backend/src/routes/index.js#L24)).
   - *Lưu ý thực tế:* Route `/api/ai` hiện không gắn `authMiddleware`, nên `ai.controller.js` dùng `req.user?.id || 'system-user'`.
2. **Controller ([`backend/src/controllers/ai.controller.js`](file:///home/tmthang/Downloads/ai-jira-agent/backend/src/controllers/ai.controller.js#L3-L24)):**
   - Kiểm tra `!requirement || !requirement.trim()` $\rightarrow$ trả `400` (`'Requirement không được để trống'`).
   - Gọi `analyzeRequirement(requirement, { projectId, userId, requestId })`.
3. **Service ([`backend/src/services/ai.service.js`](file:///home/tmthang/Downloads/ai-jira-agent/backend/src/services/ai.service.js#L593-L691)):**
   - `postToN8n` gửi tới `N8N_WEBHOOK_URL` (mặc định `http://localhost:5678/webhook-test/ai-requirement`), tự động fallback giữa `/webhook-test/` và `/webhook/` khi gặp `404`, timeout mặc định của `postToN8n` là `7000ms`.
   - Thử lại tối đa 2 lần (`attempt = 1..2`, nghỉ `1000ms` giữa 2 lần, dừng ngay nếu `status === 500`).
   - Hỗ trợ bóc tách nhiều dạng dữ liệu trả về từ n8n (`rawData.epics`, `rawData.data?.epics`, `parts[0].text`, `content`, `text`, hoặc chuỗi JSON bọc ` ```json `).
   - **AI Simulation Fallback (`getSmartFallback`, dòng 44–420):** Nếu n8n Flow 4 không khả dụng hoặc trả về rỗng, Backend tự sinh cây phân cấp mẫu thông minh theo 3 nhánh ngữ cảnh:
     1. Kịch bản đặt xe / SmartRide (`xe`, `tài xế`, `định vị`, `smartride`, `chuyến đi`)
     2. Kịch bản xác thực / quên mật khẩu (`mật khẩu`, `đăng nhập`, `tài khoản`, `auth`, `otp`)
     3. Kịch bản tổng quát (tách câu theo dấu câu `\n.;,` để dựng Story & Task tương ứng)
     *(Cả 3 kịch bản đều sinh đầy đủ BDD `acceptance_criteria`, `storyPoints`, `estimatedHours`, `complexityReason`).*
   - **Liên kết Flow 5 (`transformHierarchyTree`, dòng 562–591):** Sau khi có `rawEpics`, Backend gửi tiếp sang Flow 5 (`hierarchy-tree`) hoặc dùng `getLocalHierarchyFallback` để gắn ID nút, cấp độ và KPIs trước khi trả kết quả hợp nhất về Frontend.

### 4.2. Frontend ReactJS
1. **API Client ([`frontend/src/api/aiApi.js`](file:///home/tmthang/Downloads/ai-jira-agent/frontend/src/api/aiApi.js#L3-L11)):**
   - `analyzeRequirement(requirement, projectId)` gửi `POST /ai/analyze` với `timeout: 120000` (2 phút) để chờ các yêu cầu AI phân tích lớn.
2. **Component UI ([`frontend/src/components/ai/RequirementAnalyzer.jsx`](file:///home/tmthang/Downloads/ai-jira-agent/frontend/src/components/ai/RequirementAnalyzer.jsx)):**
   - `handleSubmit` (dòng 743–774): Bật trạng thái loading, xóa bản nháp `localStorage` cũ của dự án (`ai_jira_project_draft_${project.id}`), gọi `analyzeRequirement(requirement.trim(), project?.id)` và đưa dữ liệu qua `normalizeEpics(data)` (dòng 55–120).
   - `renderFormattedBdd` (dòng 31–52): Tô màu nổi bật các từ khóa `Given`, `When`, `Then` trong từng tiêu chí nghiệm thu của User Story.

---

## V. ĐỐI CHIẾU CẢI TIẾN SO VỚI TÀI LIỆU CŨ

Trong tài liệu kiểm toán cũ ([`AUDIT_12_FLOWS_144_STEPS.md`](file:///home/tmthang/Downloads/ai-jira-agent/docs/AUDIT_12_FLOWS_144_STEPS.md#L136)), Flow 4 trước đây chỉ có **3 node** (`Webhook` $\rightarrow$ `Message a model` $\rightarrow$ `Respond to Webhook`). Phiên bản hiện tại trong [`flow-4-ai-requirement.json`](file:///home/tmthang/Downloads/ai-jira-agent/n8n/workflows/flow-4-ai-requirement.json) đã được nâng cấp lên **15 node hoàn chỉnh**:
- Tách riêng bước chuẩn hóa payload (`Node 2`) và kiểm tra độ dài tối thiểu 20 ký tự (`Node 3` + nhánh `400`).
- Tách riêng Code Node xây dựng Prompt Agile tích hợp BDD & Story Points (`Node 4`).
- Bổ sung kiểm tra đầu ra Gemini (`Node 6` + nhánh `502` xử lý `Quota 429` với `continueOnFail: true`).
- Bổ sung Code Node dọn dẹp JSON và kiểm định schema `epics -> stories -> tasks` (`Node 7`, `Node 8` + nhánh `422`).
- Tự động kết nối đầu ra sang **Flow 5** ở tầng `ai.service.js` để chuẩn hóa cây và tính KPI.
