const axios = require('axios');
const env = require('../config/env');
const CopilotService = require('./copilot.service');

/**
 * Gửi HTTP POST tới webhook n8n với cơ chế tự động thử lại /webhook/ <-> /webhook-test/
 */
async function postToN8n(primaryUrl, payload, headers, timeout = 30000) {
  try {
    return await axios.post(primaryUrl, payload, { headers, timeout });
  } catch (err) {
    if (err.response?.status === 404) {
      let fallbackUrl = null;
      if (primaryUrl.includes('/webhook/')) {
        fallbackUrl = primaryUrl.replace('/webhook/', '/webhook-test/');
      } else if (primaryUrl.includes('/webhook-test/')) {
        fallbackUrl = primaryUrl.replace('/webhook-test/', '/webhook/');
      }
      if (fallbackUrl) {
        console.log(`[CopilotFlowService] Thử fallback URL n8n: ${fallbackUrl}`);
        return await axios.post(fallbackUrl, payload, { headers, timeout });
      }
    }
    throw err;
  }
}

class CopilotFlowService {
  /**
   * Điều phối hội thoại AI Project Copilot qua n8n Flow 15 (12 MAIN + 2 AUX Nodes)
   * Tự động chuyển sang Backend Fallback nếu n8n chưa chạy hoặc workflow chưa được kích hoạt.
   */
  static async chatViaFlow15({ userId, projectId, message, activeDraft = null }) {
    const cleanMessage = String(message || '').trim();
    if (!cleanMessage) {
      const err = new Error('Nội dung câu hỏi không được để trống.');
      err.statusCode = 400;
      throw err;
    }

    // Xác minh quyền truy cập ngay tại lớp cổng trước khi gọi n8n
    await CopilotService.verifyProjectAccess(userId, projectId);

    const geminiApiKey = await CopilotService.resolveGeminiApiKey(userId);
    const webhookUrl = env.N8N_COPILOT_WEBHOOK_URL;
    const backendUrl = process.env.BACKEND_INTERNAL_URL || `http://localhost:${env.PORT || 5000}`;
    const internalSecret = env.INTERNAL_SERVICE_KEY;

    const payload = {
      userId,
      projectId,
      message: cleanMessage,
      activeDraft: Array.isArray(activeDraft) ? activeDraft : null,
      geminiApiKey: geminiApiKey || '',
      geminiModel: env.GEMINI_COPILOT_MODEL || 'gemini-3.5-flash-lite',
      backendUrl,
      internalSecret,
      requestId: `req-cop-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
    };

    const headers = {
      'Content-Type': 'application/json',
      'X-Internal-Service-Key': internalSecret,
    };

    try {
      const response = await postToN8n(webhookUrl, payload, headers, 30000);
      const result = response.data;

      if (result && result.success === true && result.reply) {
        return {
          userMessage: result.userMessage || null,
          assistantMessage: result.assistantMessage || null,
          reply: result.reply,
          referencedIssues: Array.isArray(result.referencedIssues) ? result.referencedIssues : [],
          contextStats: result.contextStats || {},
          executionSource: 'n8n-flow-15',
          aiMode: result.aiMode || 'n8n-gemini',
          modelUsed: result.modelUsed || env.GEMINI_COPILOT_MODEL,
          executionMs: result.executionMs || 0,
          warning: result.warning || null,
        };
      }

      if (result && result.success === false && [400, 403, 404].includes(result.statusCode)) {
        const err = new Error(result.message || 'Yêu cầu Project Copilot bị từ chối.');
        err.statusCode = result.statusCode;
        throw err;
      }

      throw new Error(result?.message || 'n8n Flow 15 không trả về phản hồi hợp lệ.');
    } catch (err) {
      if (err.response?.data?.success === false && [400, 403, 404].includes(err.response.status)) {
        const clientErr = new Error(err.response.data.message || err.message);
        clientErr.statusCode = err.response.status;
        throw clientErr;
      }
      if (err.statusCode && [400, 403, 404].includes(err.statusCode)) {
        throw err;
      }

      console.warn(
        `[CopilotFlowService] n8n Flow 15 không khả dụng (${err.message}). Kích hoạt Direct Backend Fallback Engine.`
      );
      return await CopilotService.chatDirect({
        userId,
        projectId,
        message: cleanMessage,
        activeDraft,
      });
    }
  }
}

module.exports = CopilotFlowService;
