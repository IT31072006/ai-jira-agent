const db = require('../config/db');

class CopilotModel {
  /**
   * Lưu một tin nhắn (user hoặc assistant) vào lịch sử Copilot của dự án
   */
  static async createMessage({ projectId, userId, role, content, metadata = {} }) {
    const query = `
      INSERT INTO project_copilot_messages (project_id, user_id, role, content, metadata)
      VALUES ($1::uuid, $2::uuid, $3, $4, $5::jsonb)
      RETURNING id, project_id, user_id, role, content, metadata, created_at;
    `;
    const values = [
      projectId,
      userId,
      role,
      String(content || '').trim(),
      JSON.stringify(metadata || {}),
    ];
    const { rows } = await db.query(query, values);
    return rows[0];
  }

  /**
   * Lấy lịch sử hội thoại của người dùng trong dự án theo thứ tự thời gian tăng dần
   */
  static async findByProjectAndUser(projectId, userId, { limit = 50 } = {}) {
    const safeLimit = Math.max(1, Math.min(200, parseInt(limit, 10) || 50));
    const query = `
      SELECT id, project_id, user_id, role, content, metadata, created_at
      FROM (
        SELECT id, project_id, user_id, role, content, metadata, created_at
        FROM project_copilot_messages
        WHERE project_id = $1::uuid AND user_id = $2::uuid
        ORDER BY created_at DESC, id DESC
        LIMIT $3
      ) recent
      ORDER BY created_at ASC, id ASC;
    `;
    const { rows } = await db.query(query, [projectId, userId, safeLimit]);
    return rows;
  }

  /**
   * Xóa toàn bộ lịch sử chat Copilot của người dùng trong một dự án
   */
  static async deleteByProjectAndUser(projectId, userId) {
    const query = `
      DELETE FROM project_copilot_messages
      WHERE project_id = $1::uuid AND user_id = $2::uuid
      RETURNING id;
    `;
    const { rows } = await db.query(query, [projectId, userId]);
    return rows.length;
  }
}

module.exports = CopilotModel;
