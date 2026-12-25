const express = require('express');
const ProjectController = require('../controllers/project.controller');
const authMiddleware = require('../middleware/auth.middleware');

const ExportController = require('../controllers/export.controller');
const CopilotController = require('../controllers/copilot.controller');

const router = express.Router();

// Tất cả các API quản lý project đều yêu cầu xác thực JWT từ Flow 1
router.use(authMiddleware);

router.get('/', ProjectController.getAll);
router.get('/:id', ProjectController.getById);
router.post('/', ProjectController.create);
router.put('/:id', ProjectController.update);
router.delete('/:id', ProjectController.delete);

// Luồng 12: Export Documentation (PDF & Markdown) — On-demand & Living Documentation Auto-Archive
router.get('/:projectId/export', ExportController.exportDocumentation);
router.post('/:projectId/export', ExportController.exportDocumentation);
router.get('/:projectId/exports/history', ExportController.getExportHistory);
router.get('/:projectId/exports/:archiveId/download', ExportController.downloadArchivedExport);
router.post('/:projectId/exports/auto-run', ExportController.triggerAutoExport);

// Luồng 15: AI Project Copilot (Chat hỏi-đáp theo ngữ cảnh dữ liệu thật của dự án)
router.get('/:projectId/copilot/history', CopilotController.getHistory);
router.post('/:projectId/copilot/chat', CopilotController.chat);
router.delete('/:projectId/copilot/history', CopilotController.clearHistory);

module.exports = router;
