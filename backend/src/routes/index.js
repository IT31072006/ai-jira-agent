const express = require('express');

const authRoutes = require('./auth.routes');
const projectRoutes = require('./project.routes');
const configRoutes = require('./config.routes');
const aiRoutes = require('./ai.routes');
const jiraRoutes = require('./jira.routes');
const dashboardRoutes = require('./dashboard.routes');
const JiraController = require('../controllers/jira.controller');
const NotificationController = require('../controllers/notification.controller');
const internalDashboardRoutes = require('./internal-dashboard.routes');
const internalNotificationRoutes = require('./internal-notification.routes');
const internalExportRoutes = require('./internal-export.routes');
const internalCopilotRoutes = require('./internal-copilot.routes');

const router = express.Router();

router.get('/test', (req, res) => {
  res.json({ message: 'Backend Express đã sẵn sàng nhận dữ liệu!' });
});

router.use('/auth', authRoutes);
router.use('/projects', projectRoutes);
router.use('/config', configRoutes);
router.use('/ai', aiRoutes);
router.use('/jira', jiraRoutes);
router.use('/dashboard', dashboardRoutes);

// Internal routes: n8n Workflow 10 Fetch & Verify APIs
router.use('/internal/dashboard', internalDashboardRoutes);

// Internal routes: n8n Workflow 11 Internal Notification APIs
router.use('/internal/notifications', internalNotificationRoutes);

// Internal routes: n8n Workflow 12 Documentation Export APIs
router.use('/internal/export', internalExportRoutes);

// Internal routes: n8n Workflow 15 AI Project Copilot APIs
router.use('/internal/copilot', internalCopilotRoutes);

// Alias cho webhook đồng bộ Jira theo chuẩn spec tài liệu
router.post('/webhooks/jira-sync', JiraController.handleWebhook);

// Internal route: n8n Workflow 11 dispatch email qua SMTP
router.post('/notifications/dispatch-email', NotificationController.dispatchEmail);

// Internal route (Read-only): n8n Workflow 13 MAIN 04 lấy ngữ cảnh Standup & Jira Issues (không gây vòng lặp)
router.post('/internal/standup/context', async (req, res, next) => {
  try {
    const AutomationService = require('../services/automation.service');
    const env = require('../config/env');
    const providedSecret =
      req.headers['x-automation-secret'] ||
      req.headers['x-internal-service-key'] ||
      req.body?.internalSecret ||
      '';

    const expectedSecrets = [
      AutomationService.AUTOMATION_WEBHOOK_SECRET,
      env.INTERNAL_SERVICE_KEY,
    ].filter(Boolean);

    if (!expectedSecrets.includes(String(providedSecret))) {
      return res.status(401).json({
        success: false,
        error: 'Unauthorized',
        message: 'X-Automation-Secret không hợp lệ.',
      });
    }

    const { userId, channel, standup_time, standupTime, standup_timezone, standupTimezone } = req.body || {};
    if (!userId) {
      return res.status(400).json({
        success: false,
        error: 'Bad Request',
        message: 'Thiếu userId.',
      });
    }

    const data = await AutomationService.getStandupContext(userId, {
      customChannel: channel || null,
      customTime: standup_time || standupTime || null,
      customTimezone: standup_timezone || standupTimezone || null,
    });

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    next(error);
  }
});

module.exports = router;

