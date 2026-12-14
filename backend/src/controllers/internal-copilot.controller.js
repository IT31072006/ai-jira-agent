const CopilotModel = require('../models/copilot.model');
const CopilotService = require('../services/copilot.service');

class InternalCopilotController {
  /**
   * POST /api/internal/copilot/verify-access
   * MAIN 03: Xác minh quyền truy cập dự án của người dùng
   */
  static async verifyAccess(req, res) {
    try {
      const userId = req.body?.userId || req.query?.userId;
      const projectId = req.body?.projectId || req.query?.projectId;

      if (!userId || !projectId) {
        return res.status(400).json({
          success: false,
          allowed: false,
          statusCode: 400,
          error: 'BAD_REQUEST',
          message: 'Thiếu userId hoặc projectId.',
        });
      }

      const project = await CopilotService.verifyProjectAccess(userId, projectId);
      return res.status(200).json({
        success: true,
        allowed: true,
        data: {
          allowed: true,
          userId,
          project: {
            id: project.id,
            name: project.name,
            description: project.description || '',
            projectKey: project.project_key,
          },
          verifiedAt: new Date().toISOString(),
        },
      });
    } catch (error) {
      const status = error.statusCode || 500;
      return res.status(status).json({
        success: false,
        allowed: false,
        statusCode: status,
        error: status === 404 ? 'ACCESS_DENIED' : 'INTERNAL_ERROR',
        message: error.message,
      });
    }
  }

  /**
   * GET /api/internal/copilot/issues
   * MAIN 04: Lấy danh sách Jira issues, KPI, tiến độ Epic và task bị kẹt lâu
   */
  static async getIssues(req, res) {
    try {
      const userId = req.query.userId || req.body?.userId;
      const projectId = req.query.projectId || req.body?.projectId;

      const data = await CopilotService.getProjectIssuesAndMetrics({ userId, projectId });
      return res.status(200).json({
        success: true,
        data,
      });
    } catch (error) {
      return res.status(error.statusCode || 500).json({
        success: false,
        error: error.message,
      });
    }
  }

  /**
   * GET /api/internal/copilot/members
   * MAIN 05: Lấy hồ sơ kỹ năng thành viên và khối lượng công việc hiện tại trên dự án
   */
  static async getMembers(req, res) {
    try {
      const userId = req.query.userId || req.body?.userId;
      const projectId = req.query.projectId || req.body?.projectId;

      const data = await CopilotService.getTeamWorkloadAndSkills({ userId, projectId });
      return res.status(200).json({
        success: true,
        data,
      });
    } catch (error) {
      return res.status(error.statusCode || 500).json({
        success: false,
        error: error.message,
      });
    }
  }

  /**
   * GET /api/internal/copilot/history
   * MAIN 06: Lấy 7 snapshot gần nhất và lịch sử chat gần đây để AI nhớ mạch hội thoại
   */
  static async getHistory(req, res) {
    try {
      const userId = req.query.userId || req.body?.userId;
      const projectId = req.query.projectId || req.body?.projectId;

      await CopilotService.verifyProjectAccess(userId, projectId);
      const data = await CopilotService.getSnapshotsAndHistory({ userId, projectId });
      return res.status(200).json({
        success: true,
        data,
      });
    } catch (error) {
      return res.status(error.statusCode || 500).json({
        success: false,
        error: error.message,
      });
    }
  }

  /**
   * POST /api/internal/copilot/save-message
   * MAIN 10: Lưu cặp tin nhắn (user + assistant) vào project_copilot_messages
   */
  static async saveMessage(req, res) {
    try {
      const { userId, projectId, userContent, assistantContent, metadata = {} } = req.body || {};

      if (!userId || !projectId || !userContent || !assistantContent) {
        return res.status(400).json({
          success: false,
          error: 'Thiếu dữ liệu bắt buộc để lưu hội thoại (userId, projectId, userContent, assistantContent).',
        });
      }

      await CopilotService.verifyProjectAccess(userId, projectId);

      const userMessage = await CopilotModel.createMessage({
        projectId,
        userId,
        role: 'user',
        content: userContent,
        metadata: { hasDraft: Boolean(metadata?.contextStats?.hasDraft) },
      });

      const assistantMessage = await CopilotModel.createMessage({
        projectId,
        userId,
        role: 'assistant',
        content: assistantContent,
        metadata,
      });

      return res.status(200).json({
        success: true,
        data: {
          userMessage,
          assistantMessage,
        },
      });
    } catch (error) {
      return res.status(error.statusCode || 500).json({
        success: false,
        error: error.message,
      });
    }
  }

  /**
   * POST /api/internal/copilot/fallback-reply
   * Hỗ trợ n8n khi không có Gemini API Key hoặc Gemini lỗi -> sinh câu trả lời từ dữ liệu thật
   */
  static async fallbackReply(req, res) {
    try {
      const { project, message, issuesData, teamData, snapshots = [], draftSummary } = req.body || {};
      const reply = CopilotService.generateLocalFallbackReply({
        project,
        message,
        issuesData,
        teamData,
        snapshots,
        draftSummary,
      });
      return res.status(200).json({
        success: true,
        data: {
          reply,
          aiMode: 'n8n-local-fallback',
          modelUsed: 'rule-based-grounded-engine',
        },
      });
    } catch (error) {
      return res.status(error.statusCode || 500).json({
        success: false,
        error: error.message,
      });
    }
  }
}

module.exports = InternalCopilotController;
