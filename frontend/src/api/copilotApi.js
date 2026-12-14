import apiClient from './apiClient';

export const copilotApi = {
  /**
   * Lấy lịch sử trò chuyện và thống kê ngữ cảnh của AI Project Copilot (Flow 15)
   * @param {string} projectId
   * @param {number} [limit=50]
   */
  getHistory: async (projectId, limit = 50) => {
    const response = await apiClient.get(`/projects/${projectId}/copilot/history`, {
      params: { limit },
    });
    return response.data;
  },

  /**
   * Gửi câu hỏi tới AI Project Copilot (điều phối qua n8n Flow 15 + fallback Backend)
   * @param {string} projectId
   * @param {{ message: string, activeDraft?: Array|null }} payload
   */
  sendMessage: async (projectId, { message, activeDraft = null }) => {
    const response = await apiClient.post(
      `/projects/${projectId}/copilot/chat`,
      { message, activeDraft },
      { timeout: 45000 }
    );
    return response.data;
  },

  /**
   * Xóa toàn bộ lịch sử trò chuyện Copilot của dự án hiện tại
   * @param {string} projectId
   */
  clearHistory: async (projectId) => {
    const response = await apiClient.delete(`/projects/${projectId}/copilot/history`);
    return response.data;
  },
};

export default copilotApi;
