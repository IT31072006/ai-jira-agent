const CopilotModel = require('../models/copilot.model');
const CopilotService = require('../services/copilot.service');
const CopilotFlowService = require('../services/copilot-flow.service');

class CopilotController {
  /**
   * GET /api/projects/:projectId/copilot/history
   * Lấy lịch sử hội thoại + thông tin ngữ cảnh + gợi ý câu hỏi nhanh của dự án
   */
  static async getHistory(req, res, next) {
    try {
      const userId = req.user.id;
      const { projectId } = req.params;
      const limit = parseInt(req.query.limit || '50', 10);

      const overview = await CopilotService.getContextOverview(userId, projectId);
      const messages = await CopilotModel.findByProjectAndUser(projectId, userId, { limit });

      return res.status(200).json({
        success: true,
        data: {
          ...overview,
          messages,
        },
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/projects/:projectId/copilot/chat
   * Gửi câu hỏi tới AI Project Copilot (ưu tiên n8n Flow 15 -> fallback Backend)
   */
  static async chat(req, res, next) {
    try {
      const userId = req.user.id;
      const { projectId } = req.params;
      const { message, activeDraft = null } = req.body || {};

      if (!message || typeof message !== 'string' || !message.trim()) {
        return res.status(400).json({
          success: false,
          error: 'Bad Request',
          message: 'Vui lòng nhập câu hỏi cho AI Project Copilot.',
        });
      }

      if (message.trim().length > 2000) {
        return res.status(400).json({
          success: false,
          error: 'Bad Request',
          message: 'Câu hỏi tối đa 2000 ký tự.',
        });
      }

      const result = await CopilotFlowService.chatViaFlow15({
        userId,
        projectId,
        message: message.trim(),
        activeDraft,
      });

      return res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * DELETE /api/projects/:projectId/copilot/history
   * Xóa toàn bộ lịch sử hội thoại Copilot của dự án hiện tại
   */
  static async clearHistory(req, res, next) {
    try {
      const userId = req.user.id;
      const { projectId } = req.params;

      await CopilotService.verifyProjectAccess(userId, projectId);
      const deletedCount = await CopilotModel.deleteByProjectAndUser(projectId, userId);

      return res.status(200).json({
        success: true,
        message: 'Đã xóa lịch sử trò chuyện Project Copilot.',
        deletedCount,
      });
    } catch (error) {
      next(error);
    }
  }
}

module.exports = CopilotController;
