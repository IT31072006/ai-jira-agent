const db = require('../config/db');

class ExportJobModel {
  /**
   * Tạo hoặc cập nhật phiên chạy tự động xuất tài liệu Flow 12
   */
  static async create({
    reportDate,
    runId,
    triggerSource = 'N8N_FLOW_12_DAILY_SCHEDULE',
    projectsTotal = 0,
    status = 'running',
  }) {
    const query = `
      INSERT INTO export_scheduled_jobs (
        report_date,
        run_id,
        trigger_source,
        status,
        started_at,
        projects_total,
        created_at,
        updated_at
      )
      VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP, $5, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
      ON CONFLICT (run_id) DO UPDATE SET
        trigger_source = EXCLUDED.trigger_source,
        status = EXCLUDED.status,
        projects_total = EXCLUDED.projects_total,
        started_at = CURRENT_TIMESTAMP,
        updated_at = CURRENT_TIMESTAMP
      RETURNING *;
    `;
    const values = [reportDate, runId, triggerSource, status, projectsTotal];
    const { rows } = await db.query(query, values);
    return rows[0];
  }

  /**
   * Tìm job theo runId (Idempotency key)
   */
  static async findByRunId(runId) {
    const query = `SELECT * FROM export_scheduled_jobs WHERE run_id = $1 LIMIT 1;`;
    const { rows } = await db.query(query, [runId]);
    return rows[0] || null;
  }

  /**
   * Cập nhật kết quả khi hoàn tất phiên chạy
   */
  static async updateCompletion(runId, {
    status = 'completed',
    projectsExported = 0,
    projectsSkipped = 0,
    projectsFailed = 0,
    errorSummary = null,
  }) {
    const query = `
      UPDATE export_scheduled_jobs
      SET
        status = $1,
        finished_at = CURRENT_TIMESTAMP,
        projects_exported = $2,
        projects_skipped = $3,
        projects_failed = $4,
        error_summary = $5,
        updated_at = CURRENT_TIMESTAMP
      WHERE run_id = $6
      RETURNING *;
    `;
    const values = [
      status,
      projectsExported,
      projectsSkipped,
      projectsFailed,
      errorSummary,
      runId,
    ];
    const { rows } = await db.query(query, values);
    return rows[0] || null;
  }

  /**
   * Lấy danh sách phiên chạy gần nhất
   */
  static async findRecent(limit = 10) {
    const query = `SELECT * FROM export_scheduled_jobs ORDER BY started_at DESC LIMIT $1;`;
    const { rows } = await db.query(query, [limit]);
    return rows;
  }
}

module.exports = ExportJobModel;
