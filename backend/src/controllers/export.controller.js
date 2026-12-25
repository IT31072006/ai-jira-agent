const fs = require('fs');
const path = require('path');
const ExportService = require('../services/export.service');
const ExportFlowService = require('../services/export-flow.service');
const ScheduledExportService = require('../services/scheduled-export.service');
const ExportArchiveModel = require('../models/export-archive.model');
const ProjectModel = require('../models/project.model');
const UserModel = require('../models/user.model');

class ExportController {
  /**
   * Xuất tài liệu phân cấp yêu cầu phần mềm dưới dạng PDF hoặc Markdown
   * Điều phối qua n8n Flow 12 (12 MAIN Node) hoặc trực tiếp khi fallback
   * Hỗ trợ GET /api/projects/:projectId/export?format=pdf|markdown&source=jira|draft
   * và POST /api/projects/:projectId/export (truyền draftData trong body khi xuất bản nháp)
   */
  static async exportDocumentation(req, res, next) {
    try {
      const userId = req.user.id;
      const { projectId } = req.params;

      // Hỗ trợ cả Query Params (GET) và Request Body (POST)
      const format = (req.query.format || req.body?.format || 'pdf').toLowerCase().trim();
      const source = (req.query.source || req.body?.source || 'jira').toLowerCase().trim();
      const draftData = req.body?.draftData || null;
      const options = req.body?.options || {};

      // 1. Kiểm tra format hợp lệ
      if (format !== 'pdf' && format !== 'markdown' && format !== 'md') {
        const err = new Error('Định dạng export không hợp lệ. Hệ thống chỉ hỗ trợ format="pdf" hoặc format="markdown".');
        err.statusCode = 400;
        throw err;
      }

      // 2. Kiểm tra source hợp lệ
      if (source !== 'jira' && source !== 'draft') {
        const err = new Error('Nguồn dữ liệu không hợp lệ. Hệ thống chỉ hỗ trợ source="jira" (issue đã tạo) hoặc source="draft" (bản nháp AI).');
        err.statusCode = 400;
        throw err;
      }

      // 3. Phân quyền: Kiểm tra người dùng có quyền truy cập vào project này không
      const project = await ProjectModel.findByIdAndUserId(projectId, userId);
      if (!project) {
        const err = new Error('Dự án không tồn tại hoặc bạn không có quyền truy cập vào dự án này.');
        err.statusCode = 404;
        throw err;
      }

      // 4. Nếu là source draft nhưng không có dữ liệu draft
      if (source === 'draft' && (!draftData || (Array.isArray(draftData) && draftData.length === 0))) {
        const err = new Error('Không tìm thấy dữ liệu bản nháp AI để xuất. Vui lòng cung cấp danh sách bản nháp (draftData).');
        err.statusCode = 400;
        throw err;
      }

      // 5. Điều phối xuất file qua n8n Flow 12
      const result = await ExportFlowService.exportViaFlow12({
        userId,
        projectId,
        format,
        source,
        draftData,
        options,
      });

      const { stored, fileName, contentType } = result;

      // 6. Trả response nhị phân stream hoặc chuỗi văn bản về client
      if (stored.buffer) {
        res.setHeader('Content-Type', contentType || 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
        res.setHeader('Content-Length', stored.buffer.length);
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        return res.status(200).end(stored.buffer);
      } else {
        res.setHeader('Content-Type', contentType || 'text/markdown; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        return res.status(200).send(stored.content);
      }
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/projects/:projectId/exports/history
   * Lấy lịch sử các bản tài liệu được xuất tự động / lưu trữ phiên bản (Flow 12 Living Documentation)
   */
  static async getExportHistory(req, res, next) {
    try {
      const userId = req.user.id;
      const { projectId } = req.params;
      const { limit = 20, format = null } = req.query;

      const project = await ProjectModel.findByIdAndUserId(projectId, userId);
      if (!project) {
        return res.status(404).json({
          success: false,
          message: 'Dự án không tồn tại hoặc bạn không có quyền truy cập vào dự án này.',
        });
      }

      const archives = await ExportArchiveModel.findByProjectId(projectId, { limit, format });
      return res.status(200).json({
        success: true,
        data: {
          project: {
            id: project.id,
            name: project.name,
            projectKey: project.project_key,
          },
          schedule: {
            time: '18:00',
            timezone: 'Asia/Ho_Chi_Minh',
            frequency: 'daily',
          },
          archives,
          total: archives.length,
        },
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/projects/:projectId/exports/:archiveId/download
   * Tải lại file PDF/Markdown từ kho lưu trữ phiên bản bền vững của dự án
   */
  static async downloadArchivedExport(req, res, next) {
    try {
      const userId = req.user.id;
      const { projectId, archiveId } = req.params;

      const archive = await ExportArchiveModel.findByIdAndProjectId(archiveId, projectId, userId);
      if (!archive || archive.execution_status !== 'SUCCESS' || !archive.file_path) {
        return res.status(404).json({
          success: false,
          message: 'Bản lưu trữ tài liệu không tồn tại hoặc bạn không có quyền tải xuống.',
        });
      }

      const resolvedPath = path.resolve(archive.file_path);
      if (!resolvedPath.startsWith(ScheduledExportService.STORAGE_ROOT) || !fs.existsSync(resolvedPath)) {
        return res.status(404).json({
          success: false,
          message: 'File tài liệu không còn tồn tại trên bộ nhớ lưu trữ.',
        });
      }

      const contentType =
        archive.format === 'markdown'
          ? 'text/markdown; charset=utf-8'
          : 'application/pdf';
      const fileBuffer = fs.readFileSync(resolvedPath);

      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${archive.file_name}"`);
      res.setHeader('Content-Length', fileBuffer.length);
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      return res.status(200).end(fileBuffer);
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/projects/:projectId/exports/auto-run
   * Cho phép người dùng kích hoạt chạy thử quy trình xuất tài liệu tự động cho dự án của mình
   */
  static async triggerAutoExport(req, res, next) {
    try {
      const userId = req.user.id;
      const { projectId } = req.params;
      const {
        format = 'pdf',
        forceRefresh = false,
        sendEmail = true,
      } = req.body || {};

      if (format !== 'pdf' && format !== 'markdown' && format !== 'md') {
        return res.status(400).json({
          success: false,
          message: 'Định dạng không hợp lệ. Chỉ chấp nhận pdf hoặc markdown.',
        });
      }

      const project = await ProjectModel.findByIdAndUserId(projectId, userId);
      if (!project) {
        return res.status(404).json({
          success: false,
          message: 'Dự án không tồn tại hoặc bạn không có quyền truy cập vào dự án này.',
        });
      }

      const user = await UserModel.findById(userId);
      const enrichedProject = {
        ...project,
        user_email: user?.email || null,
        user_name: user?.name || null,
      };

      const reportDate = ScheduledExportService.getVietnamDate();
      const jobId = `flow12-manual-${Date.now()}`;

      const result = await ScheduledExportService.processProjectScheduledExport(enrichedProject, {
        reportDate,
        jobId,
        format,
        triggerSource: 'MANUAL_AUTO',
        forceRefresh: forceRefresh === true,
        sendEmail: sendEmail !== false,
      });

      return res.status(200).json({
        success: true,
        message: result.skipped
          ? result.message
          : `Đã tự động xuất và lưu thành công phiên bản v${result.versionNumber} (${result.fileName}).`,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }
}

module.exports = ExportController;
