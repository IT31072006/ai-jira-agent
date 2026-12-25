const db = require('../config/db');

class ExportArchiveModel {
  /**
   * Ghi nhận một bản ghi xuất tài liệu tự động (thành công, bỏ qua do không đổi, hoặc lỗi)
   */
  static async create({
    projectId,
    userId,
    versionNumber = 1,
    reportDate,
    format = 'pdf',
    fileName = null,
    filePath = null,
    fileSize = 0,
    datasetHash = null,
    issuesCount = 0,
    doneCount = 0,
    changeSummary = {},
    triggerSource = 'N8N_FLOW_12_DAILY_SCHEDULE',
    executionStatus = 'SUCCESS',
    emailDeliveryStatus = 'SKIPPED',
    recipientEmail = null,
    jobId = null,
    errorMessage = null,
  }) {
    const query = `
      INSERT INTO project_export_archives (
        project_id,
        user_id,
        version_number,
        report_date,
        format,
        file_name,
        file_path,
        file_size,
        dataset_hash,
        issues_count,
        done_count,
        change_summary,
        trigger_source,
        execution_status,
        email_delivery_status,
        recipient_email,
        job_id,
        error_message,
        updated_at
      )
      VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
        $11, $12, $13, $14, $15, $16, $17, $18, CURRENT_TIMESTAMP
      )
      RETURNING *;
    `;

    const values = [
      projectId,
      userId,
      versionNumber,
      reportDate,
      format,
      fileName,
      filePath,
      fileSize,
      datasetHash,
      issuesCount,
      doneCount,
      JSON.stringify(changeSummary || {}),
      triggerSource,
      executionStatus,
      emailDeliveryStatus,
      recipientEmail,
      jobId,
      errorMessage,
    ];

    const { rows } = await db.query(query, values);
    return rows[0];
  }

  /**
   * Lấy bản xuất thành công gần nhất của dự án theo định dạng (dùng cho Change Detection & Versioning)
   */
  static async findLatestSuccessfulByProject(projectId, format = 'pdf') {
    const query = `
      SELECT
        id, project_id, user_id, version_number,
        TO_CHAR(report_date, 'YYYY-MM-DD') AS report_date,
        format, file_name, file_path, file_size, dataset_hash,
        issues_count, done_count, change_summary,
        trigger_source, execution_status, email_delivery_status,
        recipient_email, job_id, error_message, created_at, updated_at
      FROM project_export_archives
      WHERE project_id = $1
        AND format = $2
        AND execution_status = 'SUCCESS'
      ORDER BY version_number DESC, created_at DESC
      LIMIT 1;
    `;
    const { rows } = await db.query(query, [projectId, format]);
    return rows[0] || null;
  }

  /**
   * Lấy số phiên bản lớn nhất từng được cấp cho dự án (bất kể định dạng)
   */
  static async getMaxVersionForProject(projectId, format = null) {
    let query = `
      SELECT COALESCE(MAX(version_number), 0)::int AS max_version
      FROM project_export_archives
      WHERE project_id = $1 AND execution_status = 'SUCCESS'
    `;
    const params = [projectId];
    if (format) {
      query += ` AND format = $2`;
      params.push(format);
    }
    const { rows } = await db.query(query, params);
    return rows[0]?.max_version || 0;
  }

  /**
   * Lấy danh sách lịch sử xuất tài liệu tự động của một dự án
   */
  static async findByProjectId(projectId, { limit = 20, format = null } = {}) {
    const parsedLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
    let query = `
      SELECT
        id, project_id, user_id, version_number,
        TO_CHAR(report_date, 'YYYY-MM-DD') AS report_date,
        format, file_name, file_size, dataset_hash,
        issues_count, done_count, change_summary,
        trigger_source, execution_status, email_delivery_status,
        recipient_email, job_id, error_message, created_at, updated_at
      FROM project_export_archives
      WHERE project_id = $1
    `;
    const params = [projectId];

    if (format) {
      params.push(format);
      query += ` AND format = $${params.length}`;
    }

    params.push(parsedLimit);
    query += ` ORDER BY created_at DESC LIMIT $${params.length};`;

    const { rows } = await db.query(query, params);
    return rows;
  }

  /**
   * Lấy chi tiết bản lưu trữ kèm file_path sau khi xác minh quyền sở hữu dự án
   */
  static async findByIdAndProjectId(archiveId, projectId, userId) {
    const query = `
      SELECT a.*
      FROM project_export_archives a
      JOIN projects p ON p.id = a.project_id
      WHERE a.id = $1
        AND a.project_id = $2
        AND p.user_id = $3
      LIMIT 1;
    `;
    const { rows } = await db.query(query, [archiveId, projectId, userId]);
    return rows[0] || null;
  }
}

module.exports = ExportArchiveModel;
