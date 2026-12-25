const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const db = require('../config/db');
const ConfigModel = require('../models/config.model');
const JiraIssueModel = require('../models/jiraIssue.model');
const ProjectModel = require('../models/project.model');
const ExportArchiveModel = require('../models/export-archive.model');
const ExportJobModel = require('../models/export-job.model');
const ExportService = require('./export.service');
const ExportFlowService = require('./export-flow.service');
const EmailService = require('./email.service');

const STORAGE_ROOT = path.resolve(__dirname, '../../storage/exports');

class ScheduledExportService {
  static STORAGE_ROOT = STORAGE_ROOT;

  /**
   * Lấy ngày hiện tại chuẩn YYYY-MM-DD theo múi giờ Asia/Ho_Chi_Minh (GMT+7)
   */
  static getVietnamDate(date = new Date()) {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    return formatter.format(date);
  }

  /**
   * Tính mã băm SHA-256 ổn định của tập Jira Issues thuộc dự án để phát hiện thay đổi (Change Detection)
   */
  static computeDatasetFingerprint(issues = []) {
    const normalized = [...issues]
      .sort((a, b) => String(a.issue_key || '').localeCompare(String(b.issue_key || '')))
      .map((iss) => ({
        issue_key: iss.issue_key || '',
        summary: iss.summary || '',
        description: iss.description || '',
        issue_type: iss.issue_type || '',
        status: iss.status || '',
        status_category: iss.status_category || '',
        assignee: iss.assignee || '',
        parent_key: iss.parent_key || '',
        jira_url: iss.jira_url || '',
      }));

    const datasetHash = crypto
      .createHash('sha256')
      .update(JSON.stringify(normalized))
      .digest('hex');

    const doneStatuses = new Set(['DONE', 'CLOSED', 'RESOLVED', 'COMPLETED']);
    const doneCount = normalized.filter((iss) =>
      doneStatuses.has(String(iss.status_category || iss.status || '').trim().toUpperCase())
    ).length;

    return {
      datasetHash,
      issuesCount: normalized.length,
      doneCount,
    };
  }

  /**
   * Tính toán tóm tắt biến động so với phiên bản tài liệu thành công trước đó
   */
  static buildChangeSummary({ issuesCount, doneCount }, previousArchive = null) {
    if (!previousArchive) {
      return {
        isFirstVersion: true,
        previousVersion: null,
        totalIssuesDiff: issuesCount,
        doneCountDiff: doneCount,
        narrative: `Phiên bản khởi tạo đầu tiên (v1) gồm ${issuesCount} issue(s), đã hoàn thành ${doneCount}.`,
      };
    }

    const prevIssues = Number(previousArchive.issues_count || 0);
    const prevDone = Number(previousArchive.done_count || 0);
    const totalIssuesDiff = issuesCount - prevIssues;
    const doneCountDiff = doneCount - prevDone;

    const parts = [];
    if (totalIssuesDiff !== 0) {
      parts.push(`${totalIssuesDiff > 0 ? '+' : ''}${totalIssuesDiff} issues`);
    }
    if (doneCountDiff !== 0) {
      parts.push(`${doneCountDiff > 0 ? '+' : ''}${doneCountDiff} hoàn thành`);
    }

    const narrative =
      parts.length > 0
        ? `Cập nhật từ v${previousArchive.version_number}: ${parts.join(', ')} (Tổng hiện tại: ${issuesCount} issues, Done: ${doneCount}).`
        : `Nội dung chi tiết issue thay đổi so với v${previousArchive.version_number} (Tổng: ${issuesCount} issues, Done: ${doneCount}).`;

    return {
      isFirstVersion: false,
      previousVersion: previousArchive.version_number,
      totalIssuesDiff,
      doneCountDiff,
      narrative,
    };
  }

  /**
   * Lấy danh sách dự án hợp lệ có dữ liệu Jira Issues để xuất bản tự động
   */
  static async getEligibleProjects() {
    const query = `
      SELECT
        p.id,
        p.user_id,
        p.name,
        p.project_key,
        p.description,
        p.created_at,
        u.email AS user_email,
        u.name AS user_name
      FROM projects p
      JOIN users u ON p.user_id = u.id
      WHERE EXISTS (
        SELECT 1 FROM jira_issues j WHERE j.project_id = p.id
      )
      ORDER BY p.created_at ASC;
    `;
    const { rows } = await db.query(query);
    return rows;
  }

  /**
   * Xây dựng nội dung Email đính kèm tài liệu đặc tả tự động (Flow 12)
   */
  static buildEmailContent({ project, versionNumber, reportDate, format, fileName, issuesCount, doneCount, changeSummary }) {
    const projectKey = (project.project_key || ProjectModel.generateDefaultKey(project.name)).toUpperCase();
    const formatLabel = format === 'markdown' ? 'Markdown (.md)' : 'PDF (.pdf)';
    const subject = `[AI Jira Agent] Tài liệu đặc tả tự động v${versionNumber} — Dự án ${project.name} (${projectKey}) [${reportDate}]`;

    const html = `
      <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #1e293b; max-width: 620px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 10px; overflow: hidden;">
        <div style="background: #0f172a; color: #ffffff; padding: 20px 24px;">
          <div style="font-size: 12px; letter-spacing: 0.08em; color: #38bdf8; font-weight: bold;">AI JIRA AGENT • FLOW 12 LIVING DOCUMENTATION</div>
          <h2 style="margin: 6px 0 0; font-size: 18px;">Bản đặc tả tài liệu tự động v${versionNumber}</h2>
        </div>
        <div style="padding: 20px 24px; background: #ffffff;">
          <p style="margin-top: 0;">Hệ thống <strong>Flow 12 — Automated Living Documentation</strong> vừa tự động xuất bản phiên bản mới của tài liệu đặc tả dự án do phát hiện thay đổi dữ liệu trên Jira.</p>
          <table style="width: 100%; border-collapse: collapse; margin: 14px 0; font-size: 14px;">
            <tr>
              <td style="padding: 8px 10px; background: #f8fafc; border: 1px solid #e2e8f0; width: 38%;"><strong>Dự án</strong></td>
              <td style="padding: 8px 10px; border: 1px solid #e2e8f0;">${project.name} (<code>${projectKey}</code>)</td>
            </tr>
            <tr>
              <td style="padding: 8px 10px; background: #f8fafc; border: 1px solid #e2e8f0;"><strong>Phiên bản / Ngày</strong></td>
              <td style="padding: 8px 10px; border: 1px solid #e2e8f0;"><strong>v${versionNumber}</strong> — ${reportDate} (GMT+7)</td>
            </tr>
            <tr>
              <td style="padding: 8px 10px; background: #f8fafc; border: 1px solid #e2e8f0;"><strong>Định dạng đính kèm</strong></td>
              <td style="padding: 8px 10px; border: 1px solid #e2e8f0;">${formatLabel} — <code>${fileName}</code></td>
            </tr>
            <tr>
              <td style="padding: 8px 10px; background: #f8fafc; border: 1px solid #e2e8f0;"><strong>Quy mô hiện tại</strong></td>
              <td style="padding: 8px 10px; border: 1px solid #e2e8f0;">${issuesCount} issues (Đã hoàn thành: ${doneCount})</td>
            </tr>
            <tr>
              <td style="padding: 8px 10px; background: #f8fafc; border: 1px solid #e2e8f0;"><strong>Tóm tắt thay đổi</strong></td>
              <td style="padding: 8px 10px; border: 1px solid #e2e8f0;">${changeSummary?.narrative || 'Cập nhật tự động định kỳ.'}</td>
            </tr>
          </table>
          <p style="font-size: 13px; color: #475569; margin-bottom: 0;">File tài liệu đã được đính kèm trực tiếp trong email này và lưu trữ bền vững tại mục <em>Kho lưu trữ tài liệu tự động</em> trên trang Chi tiết Dự án.</p>
        </div>
        <div style="background: #f8fafc; padding: 12px 24px; border-top: 1px solid #e2e8f0; font-size: 12px; color: #64748b;">
          Gửi tự động từ AI Requirement-to-Jira Agent • Flow 12 Scheduled Export Engine
        </div>
      </div>
    `;

    const text = `AI Jira Agent - Tài liệu đặc tả tự động v${versionNumber}\nDự án: ${project.name} (${projectKey})\nNgày: ${reportDate}\nFile đính kèm: ${fileName}\nQuy mô: ${issuesCount} issues (Done: ${doneCount})\nThay đổi: ${changeSummary?.narrative || ''}`;

    return { subject, html, text };
  }

  /**
   * Xử lý xuất bản tài liệu tự động cho MỘT dự án cụ thể (có Change Detection, Versioning, Archive & Email)
   */
  static async processProjectScheduledExport(
    project,
    {
      reportDate = this.getVietnamDate(),
      jobId = `flow12-manual-${Date.now()}`,
      format = 'pdf',
      triggerSource = 'N8N_FLOW_12_DAILY_SCHEDULE',
      forceRefresh = false,
      sendEmail = true,
    } = {}
  ) {
    const normFormat = format === 'md' || format === 'markdown' ? 'markdown' : 'pdf';
    const projectId = project.id;
    const userId = project.user_id;
    const projectKey = (project.project_key || ProjectModel.generateDefaultKey(project.name)).toUpperCase();

    // 1. Lấy danh sách issue hiện tại của dự án để kiểm tra Change Detection
    const issues = await JiraIssueModel.findByProjectForExport({
      projectId,
      projectKey,
      userId,
    });

    if (issues.length === 0 && !forceRefresh) {
      return {
        projectId,
        projectName: project.name,
        projectKey,
        format: normFormat,
        skipped: true,
        status: 'SKIPPED_EMPTY',
        message: 'Dự án chưa có Jira issue nào để xuất tài liệu tự động.',
      };
    }

    const { datasetHash, issuesCount, doneCount } = this.computeDatasetFingerprint(issues);

    // 2. Đối chiếu với phiên bản thành công gần nhất (Change Detection bằng SHA-256)
    const latestSuccess = await ExportArchiveModel.findLatestSuccessfulByProject(projectId, normFormat);

    if (!forceRefresh && latestSuccess && latestSuccess.dataset_hash === datasetHash) {
      const skippedSummary = {
        isFirstVersion: false,
        previousVersion: latestSuccess.version_number,
        totalIssuesDiff: 0,
        doneCountDiff: 0,
        narrative: `Không phát hiện thay đổi dữ liệu Jira so với phiên bản v${latestSuccess.version_number} (${latestSuccess.report_date || reportDate}).`,
      };

      const skippedArchive = await ExportArchiveModel.create({
        projectId,
        userId,
        versionNumber: latestSuccess.version_number,
        reportDate,
        format: normFormat,
        fileName: latestSuccess.file_name,
        filePath: latestSuccess.file_path,
        fileSize: latestSuccess.file_size,
        datasetHash,
        issuesCount,
        doneCount,
        changeSummary: skippedSummary,
        triggerSource,
        executionStatus: 'SKIPPED_NO_CHANGES',
        emailDeliveryStatus: 'SKIPPED',
        jobId,
      });

      return {
        projectId,
        projectName: project.name,
        projectKey,
        format: normFormat,
        skipped: true,
        status: 'SKIPPED_NO_CHANGES',
        versionNumber: latestSuccess.version_number,
        datasetHash,
        archiveId: skippedArchive.id,
        changeSummary: skippedSummary,
        message: skippedSummary.narrative,
      };
    }

    // 3. Có thay đổi (hoặc forceRefresh) -> tính số phiên bản mới & gọi lại chính Flow 12 (MAIN 01 -> MAIN 12)
    const maxVersion = await ExportArchiveModel.getMaxVersionForProject(projectId, normFormat);
    const nextVersion = maxVersion + 1;
    const changeSummary = this.buildChangeSummary({ issuesCount, doneCount }, latestSuccess);

    const exportResult = await ExportFlowService.exportViaFlow12({
      userId,
      projectId,
      format: normFormat,
      source: 'jira',
    });

    const { stored, executionSource } = exportResult;
    const fileBuffer = stored.buffer
      ? stored.buffer
      : Buffer.from(stored.content || '', 'utf8');
    const contentType =
      exportResult.contentType ||
      (normFormat === 'pdf' ? 'application/pdf' : 'text/markdown; charset=utf-8');

    // 4. Lưu file bền vững ra ổ đĩa theo thư mục projectId (tránh trùng tên khi 2 project cùng project_key)
    const versionedFileName = ExportService.generateVersionedFileName(
      projectKey,
      normFormat,
      nextVersion,
      reportDate
    );
    const projectDir = path.join(STORAGE_ROOT, String(projectId));
    fs.mkdirSync(projectDir, { recursive: true });
    const fullFilePath = path.join(projectDir, versionedFileName);
    fs.writeFileSync(fullFilePath, fileBuffer);

    // 5. Tự động gửi Email đính kèm file PDF/MD (nếu bật sendEmail & có SMTP)
    let emailDeliveryStatus = 'SKIPPED';
    let recipientEmail = null;
    let emailError = null;

    if (sendEmail) {
      try {
        const config = await ConfigModel.findByUserId(userId);
        recipientEmail = config?.notification_email || config?.jira_email || project.user_email || null;

        if (recipientEmail && EmailService.isConfigured()) {
          const { subject, html, text } = this.buildEmailContent({
            project,
            versionNumber: nextVersion,
            reportDate,
            format: normFormat,
            fileName: versionedFileName,
            issuesCount,
            doneCount,
            changeSummary,
          });

          const emailRes = await EmailService.sendEmail({
            to: recipientEmail,
            subject,
            html,
            text,
            attachments: [
              {
                filename: versionedFileName,
                content: fileBuffer,
                contentType,
              },
            ],
          });

          if (emailRes.success) {
            emailDeliveryStatus = 'SENT';
          } else {
            emailDeliveryStatus = 'FAILED';
            emailError = emailRes.error;
          }
        }
      } catch (mailErr) {
        emailDeliveryStatus = 'FAILED';
        emailError = mailErr.message;
        console.warn(`[ScheduledExportService] Lỗi gửi email đính kèm cho dự án ${project.name}:`, mailErr.message);
      }
    }

    // 6. Ghi nhận bản lưu trữ vào PostgreSQL
    const savedArchive = await ExportArchiveModel.create({
      projectId,
      userId,
      versionNumber: nextVersion,
      reportDate,
      format: normFormat,
      fileName: versionedFileName,
      filePath: fullFilePath,
      fileSize: fileBuffer.length,
      datasetHash,
      issuesCount,
      doneCount,
      changeSummary,
      triggerSource,
      executionStatus: 'SUCCESS',
      emailDeliveryStatus,
      recipientEmail,
      jobId,
      errorMessage: emailError,
    });

    return {
      projectId,
      projectName: project.name,
      projectKey,
      format: normFormat,
      skipped: false,
      success: true,
      status: 'SUCCESS',
      versionNumber: nextVersion,
      fileName: versionedFileName,
      fileSize: fileBuffer.length,
      datasetHash,
      issuesCount,
      doneCount,
      changeSummary,
      executionSource,
      emailDeliveryStatus,
      recipientEmail,
      archiveId: savedArchive.id,
      downloadUrl: `/api/projects/${projectId}/exports/${savedArchive.id}/download`,
    };
  }

  /**
   * Chạy batch xuất bản tài liệu tự động cho toàn bộ dự án hợp lệ (được gọi bởi n8n AUX 02 hoặc scheduler nội bộ)
   */
  static async runScheduledExport({
    triggerSource = 'N8N_FLOW_12_DAILY_SCHEDULE',
    timezone = 'Asia/Ho_Chi_Minh',
    reportDate = null,
    runId = null,
    format = 'pdf',
    forceRefresh = false,
    sendEmail = true,
  } = {}) {
    const startTime = Date.now();
    const effectiveDate = reportDate || this.getVietnamDate();
    const effectiveRunId = runId || `flow12-auto-${effectiveDate}`;
    const normFormat = format === 'md' || format === 'markdown' ? 'markdown' : 'pdf';

    // 1. Chống chạy trùng phiên theo runId (Batch Idempotency)
    if (!forceRefresh) {
      const existingJob = await ExportJobModel.findByRunId(effectiveRunId);
      if (existingJob && existingJob.status === 'completed') {
        console.log(
          `[ScheduledExportService] Job ${effectiveRunId} đã hoàn tất trước đó, bỏ qua chạy trùng (Idempotency).`
        );
        return {
          success: true,
          jobId: effectiveRunId,
          reportDate: effectiveDate,
          timezone,
          skipped: true,
          status: 'skipped_duplicate_job',
          message: 'Phiên xuất tài liệu tự động cho ngày hôm nay đã hoàn tất trước đó.',
          job: existingJob,
        };
      }
    }

    console.log(
      `[ScheduledExportService] Bắt đầu Flow 12 Scheduled Export (${timezone}) - Ngày: ${effectiveDate}, Job: ${effectiveRunId}`
    );

    // 2. Xác định các dự án có issue hợp lệ
    const projects = await this.getEligibleProjects();

    await ExportJobModel.create({
      reportDate: effectiveDate,
      runId: effectiveRunId,
      triggerSource,
      projectsTotal: projects.length,
      status: 'running',
    });

    const results = [];
    let exportedCount = 0;
    let skippedCount = 0;
    let failedCount = 0;
    const errors = [];

    // 3. Xử lý độc lập từng dự án (Fault Isolation: 1 dự án lỗi không ảnh hưởng dự án khác)
    for (const project of projects) {
      try {
        const projResult = await this.processProjectScheduledExport(project, {
          reportDate: effectiveDate,
          jobId: effectiveRunId,
          format: normFormat,
          triggerSource,
          forceRefresh,
          sendEmail,
        });

        results.push(projResult);
        if (projResult.skipped) {
          skippedCount++;
        } else {
          exportedCount++;
        }
      } catch (err) {
        console.error(
          `[ScheduledExportService] Thất bại khi xuất tự động dự án "${project.name}" (${project.id}):`,
          err.message
        );
        failedCount++;
        errors.push(`${project.name}: ${err.message}`);

        try {
          await ExportArchiveModel.create({
            projectId: project.id,
            userId: project.user_id,
            versionNumber: 0,
            reportDate: effectiveDate,
            format: normFormat,
            triggerSource,
            executionStatus: 'FAILED',
            emailDeliveryStatus: 'SKIPPED',
            jobId: effectiveRunId,
            errorMessage: err.message,
          });
        } catch (dbErr) {
          console.error('[ScheduledExportService] Lỗi khi ghi nhận bản ghi FAILED:', dbErr.message);
        }

        results.push({
          projectId: project.id,
          projectName: project.name,
          success: false,
          status: 'FAILED',
          error: err.message,
        });
      }
    }

    const executionMs = Date.now() - startTime;
    const finalStatus =
      failedCount === 0
        ? 'completed'
        : exportedCount + skippedCount > 0
          ? 'partial_failed'
          : 'failed';
    const errorSummary = errors.length > 0 ? errors.slice(0, 5).join('; ') : null;

    await ExportJobModel.updateCompletion(effectiveRunId, {
      status: finalStatus,
      projectsExported: exportedCount,
      projectsSkipped: skippedCount,
      projectsFailed: failedCount,
      errorSummary,
    });

    console.log(
      `[ScheduledExportService] Hoàn tất Flow 12 Scheduled Export: ${exportedCount} đã xuất, ${skippedCount} bỏ qua (không đổi), ${failedCount} lỗi trong ${executionMs}ms.`
    );

    return {
      success: finalStatus !== 'failed',
      jobId: effectiveRunId,
      reportDate: effectiveDate,
      triggerSource,
      timezone,
      format: normFormat,
      status: finalStatus,
      totalProjects: projects.length,
      exported: exportedCount,
      skipped: skippedCount,
      failed: failedCount,
      executionMs,
      results,
    };
  }
}

module.exports = ScheduledExportService;
