const express = require('express');
const InternalCopilotController = require('../controllers/internal-copilot.controller');
const internalAuthMiddleware = require('../middleware/internal-auth.middleware');

const router = express.Router();

// Tất cả internal routes phục vụ n8n Flow 15 Project Copilot đều phải qua internalAuthMiddleware
router.use(internalAuthMiddleware);

// MAIN 03: Xác minh quyền sở hữu dự án
router.post('/verify-access', InternalCopilotController.verifyAccess);

// MAIN 04: Lấy danh sách Jira issues, KPI, tiến độ Epic & task kẹt
router.get('/issues', InternalCopilotController.getIssues);

// MAIN 05: Lấy hồ sơ kỹ năng & khối lượng công việc thành viên
router.get('/members', InternalCopilotController.getMembers);

// MAIN 06: Lấy snapshots & lịch sử hội thoại gần nhất
router.get('/history', InternalCopilotController.getHistory);

// MAIN 10: Lưu cặp hội thoại user + assistant vào PostgreSQL
router.post('/save-message', InternalCopilotController.saveMessage);

// Hỗ trợ fallback sinh câu trả lời dựa trên dữ liệu thật nếu Gemini không khả dụng
router.post('/fallback-reply', InternalCopilotController.fallbackReply);

module.exports = router;
