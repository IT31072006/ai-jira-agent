const axios = require('axios');
const crypto = require('crypto');
const db = require('../config/db');
const ConfigModel = require('../models/config.model');
const ProjectModel = require('../models/project.model');
const UserModel = require('../models/user.model');
const JiraIssueModel = require('../models/jiraIssue.model');
const AutomationLogModel = require('../models/automationLog.model');
const CryptoService = require('./crypto.service');
const EmailService = require('./email.service');

const N8N_BASE_URL = (process.env.N8N_BASE_URL || 'http://localhost:5678').replace(/\/+$/, '');

const N8N_STANDUP_WEBHOOK_URL =
  process.env.N8N_STANDUP_WEBHOOK_URL ||
  `${N8N_BASE_URL}/webhook/daily-standup`;

const AUTOMATION_WEBHOOK_SECRET =
  process.env.AUTOMATION_WEBHOOK_SECRET ||
  'ai_jira_agent_standup_secret_key_2026';

const BACKEND_INTERNAL_URL = (
  process.env.BACKEND_INTERNAL_URL ||
  `http://localhost:${process.env.PORT || 5000}`
).replace(/\/+$/, '');

/**
 * Gửi HTTP POST sang n8n Flow 13 webhook, tự động fallback giữa /webhook/ (Active) và /webhook-test/ (Test Mode)
 */
async function postToN8nStandup(primaryUrl, payload, headers = {}, timeout = 8000) {
  try {
    return await axios.post(primaryUrl, payload, { headers, timeout });
  } catch (err) {
    if (err.response?.status === 404) {
      let fallbackUrl = null;
      if (primaryUrl.includes('/webhook-test/')) {
        fallbackUrl = primaryUrl.replace('/webhook-test/', '/webhook/');
      } else if (primaryUrl.includes('/webhook/')) {
        fallbackUrl = primaryUrl.replace('/webhook/', '/webhook-test/');
      }
      if (fallbackUrl) {
        return await axios.post(fallbackUrl, payload, { headers, timeout });
      }
    }
    throw err;
  }
}

class AutomationService {
  /**
   * Định dạng giờ cấu hình (HH:mm) thành chuỗi hiển thị thân thiện, luôn phản ánh đúng giờ người dùng chọn
   * Ví dụ: "08:00" -> "08:00 AM", "09:30" -> "09:30 AM", "17:30" -> "17:30 (05:30 PM)"
   */
  static formatStandupTime(rawTime) {
    const clean = typeof rawTime === 'string' && rawTime.trim() ? rawTime.trim() : '08:00';
    const match = clean.match(/^(\d{1,2}):(\d{2})$/);
    if (!match) return clean;

    const hour = parseInt(match[1], 10);
    const minute = match[2];
    if (Number.isNaN(hour) || hour < 0 || hour > 23) return clean;

    const hh24 = String(hour).padStart(2, '0');
    const period = hour >= 12 ? 'PM' : 'AM';
    const hour12 = hour % 12 === 0 ? 12 : hour % 12;
    const hh12 = String(hour12).padStart(2, '0');

    if (hour === 0) {
      return `${hh24}:${minute} (${hh12}:${minute} AM)`;
    }
    if (hour < 12) {
      return `${hh24}:${minute} AM`;
    }
    if (hour === 12) {
      return `${hh24}:${minute} PM`;
    }
    return `${hh24}:${minute} (${hh12}:${minute} ${period})`;
  }

  /**
   * Phân loại trạng thái issue thành 1 trong 4 nhóm độc lập (không đếm trùng)
   */
  static categorizeIssueStatus(issue) {
    const status = (issue.status || '').toLowerCase();
    const category = (issue.status_category || '').toLowerCase();

    if (category === 'done' || status.includes('done') || status.includes('hoàn thành') || status.includes('closed') || status.includes('resolved')) {
      return 'done';
    }
    if (
      category === 'indeterminate' ||
      status.includes('progress') ||
      status.includes('review') ||
      status.includes('testing') ||
      status.includes('đang')
    ) {
      return 'inProgress';
    }
    if (
      category === 'new' ||
      category === 'to do' ||
      status.includes('to do') ||
      status.includes('todo') ||
      status.includes('backlog') ||
      status.includes('open') ||
      status.includes('chờ')
    ) {
      return 'todo';
    }
    return 'other';
  }

  /**
   * Định dạng danh sách task thành các dòng an toàn dưới giới hạn 1024 ký tự/field của Discord
   */
  static formatIssueLines(tasks, maxChars = 900) {
    if (!Array.isArray(tasks) || tasks.length === 0) return '';

    const lines = [];
    let currentLen = 0;
    let shownCount = 0;

    for (let i = 0; i < tasks.length; i += 1) {
      const t = tasks[i];
      const rawSummary = (t.summary || 'Không có tiêu đề').replace(/\s+/g, ' ').trim();
      const shortSummary = rawSummary.length > 100 ? `${rawSummary.slice(0, 97)}...` : rawSummary;
      const typeTag = t.issue_type ? ` *(${t.issue_type})*` : '';
      const line = `• **[${t.issue_key}]** ${shortSummary}${typeTag}`;

      const remainingAfterThis = tasks.length - (i + 1);
      const reserveFooter = remainingAfterThis > 0 ? 35 : 0;

      if (lines.length > 0 && currentLen + line.length + 1 + reserveFooter > maxChars) {
        break;
      }

      lines.push(line);
      currentLen += line.length + 1;
      shownCount += 1;
    }

    const hiddenCount = tasks.length - shownCount;
    if (hiddenCount > 0) {
      lines.push(`… và **+${hiddenCount} task khác**`);
    }

    return lines.join('\n');
  }

  /**
   * Ước lượng tổng số ký tự của 1 Discord Embed để chia batch an toàn (Discord giới hạn 6000 ký tự / 10 embeds mỗi request)
   */
  static getEmbedCharCount(embed) {
    let total = 0;
    if (embed.title) total += embed.title.length;
    if (embed.description) total += embed.description.length;
    if (embed.footer?.text) total += embed.footer.text.length;
    if (embed.author?.name) total += embed.author.name.length;
    if (Array.isArray(embed.fields)) {
      for (const f of embed.fields) {
        if (f.name) total += f.name.length;
        if (f.value) total += f.value.length;
      }
    }
    return total;
  }

  /**
   * Chia danh sách embeds thành các batch hợp lệ cho Discord Webhook (<= 10 embeds và <= 5500 ký tự mỗi batch)
   */
  static buildDiscordBatches(embeds) {
    const batches = [];
    let currentBatch = [];
    let currentChars = 0;

    for (const embed of embeds) {
      const embedChars = this.getEmbedCharCount(embed);
      if (
        currentBatch.length > 0 &&
        (currentBatch.length >= 10 || currentChars + embedChars > 5500)
      ) {
        batches.push(currentBatch);
        currentBatch = [];
        currentChars = 0;
      }
      currentBatch.push(embed);
      currentChars += embedChars;
    }

    if (currentBatch.length > 0) {
      batches.push(currentBatch);
    }

    return batches;
  }

  /**
   * Escape ký tự đặc biệt cho Email HTML
   */
  static escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /**
   * Kích hoạt quy trình Báo cáo Standup & Giám sát Tiến độ (Flow 13)
   * Tổng hợp TẤT CẢ dự án của user, phân tách task chặt chẽ theo từng dự án và hiển thị đúng giờ báo cáo đã cấu hình.
   */
  static async triggerStandup(userId, options = {}) {
    const startTime = Date.now();
    const {
      isManual = true,
      customChannel = null,
      customTime = null,
      customTimezone = null,
    } = options;

    // 1. Kiểm tra cấu hình của người dùng
    const config = await ConfigModel.findByUserId(userId);
    if (!config) {
      const err = new Error('Chưa tìm thấy cấu hình tích hợp. Vui lòng thiết lập tại trang Cài đặt.');
      err.statusCode = 400;
      throw err;
    }

    const channel = customChannel || config.standup_channel || config.notification_channel || 'discord';
    const timezone = (customTimezone || config.standup_timezone || 'Asia/Ho_Chi_Minh').trim();
    const scheduledTime = (customTime || config.standup_time || '08:00').trim();
    const formattedStandupTime = this.formatStandupTime(scheduledTime);

    let targetDestination = null;

    if (channel === 'discord') {
      targetDestination = config.discord_webhook_url;
      if (!targetDestination) {
        const err = new Error('Bạn chưa cấu hình Discord Webhook URL. Vui lòng cập nhật tại mục Thông báo Tự động.');
        err.statusCode = 400;
        throw err;
      }
    } else if (channel === 'slack') {
      targetDestination = config.slack_webhook_url;
      if (!targetDestination) {
        const err = new Error('Bạn chưa cấu hình Slack Webhook URL. Vui lòng cập nhật tại mục Thông báo Tự động.');
        err.statusCode = 400;
        throw err;
      }
    } else if (channel === 'email') {
      targetDestination = config.notification_email || config.jira_email;
      if (!targetDestination) {
        const err = new Error('Bạn chưa cấu hình Email nhận thông báo.');
        err.statusCode = 400;
        throw err;
      }
    }

    // 2. Thu thập TẤT CẢ dự án và TẤT CẢ issues của user từ cơ sở dữ liệu
    const user = await UserModel.findById(userId);
    const projects = (await ProjectModel.findByUserId(userId)) || [];

    let allIssues = [];
    try {
      const { rows } = await db.query(
        `SELECT issue_key, summary, status, status_category, issue_type, parent_key,
                project_id, project_key, updated_at, created_at
         FROM jira_issues
         WHERE user_id = $1
         ORDER BY updated_at DESC, issue_key ASC;`,
        [userId]
      );
      allIssues = rows;
    } catch (e) {
      console.warn('[AutomationService] Lỗi đọc jira_issues:', e.message);
      allIssues = [];
    }

    // 3. Gom nhóm task CHẶT CHẼ theo từng dự án (task của dự án nào nằm dưới tên dự án đó, tuyệt đối không trộn lẫn)
    const projectMap = new Map();
    const orderedBuckets = [];

    for (const proj of projects) {
      const bucket = {
        id: proj.id,
        name: proj.name || 'Dự án không tên',
        projectKey: proj.project_key || '',
        issues: [],
      };
      projectMap.set(String(proj.id), bucket);
      orderedBuckets.push(bucket);
    }

    // Các issue chưa gắn project_id (nếu có) sẽ được gom riêng theo project_key để không bị trộn vào dự án khác
    const unlinkedMap = new Map();
    for (const issue of allIssues) {
      const pid = issue.project_id ? String(issue.project_id) : null;
      if (pid && projectMap.has(pid)) {
        projectMap.get(pid).issues.push(issue);
      } else {
        const fallbackKey = (issue.project_key || 'OTHER').toUpperCase();
        if (!unlinkedMap.has(fallbackKey)) {
          const unlinkedBucket = {
            id: `unlinked:${fallbackKey}`,
            name: `Dự án Jira ${fallbackKey} (Chưa gắn Workspace)`,
            projectKey: fallbackKey,
            issues: [],
          };
          unlinkedMap.set(fallbackKey, unlinkedBucket);
          orderedBuckets.push(unlinkedBucket);
        }
        unlinkedMap.get(fallbackKey).issues.push(issue);
      }
    }

    // Dữ liệu mẫu chỉ dùng khi user CHƯA CÓ dự án nào VÀ CHƯA CÓ issue nào trong DB
    if (orderedBuckets.length === 0) {
      orderedBuckets.push({
        id: 'sample-project',
        name: 'Dự án Phát triển Phần mềm (Agile Demo)',
        projectKey: 'SMR',
        issues: [
          {
            issue_key: 'SMR-101',
            summary: 'Tích hợp Google Maps API & GPS định vị thời gian thực',
            status: 'Done',
            status_category: 'done',
            issue_type: 'Task',
          },
          {
            issue_key: 'SMR-102',
            summary: 'Thuật toán tính toán quãng đường và ước lượng cước phí',
            status: 'In Progress',
            status_category: 'indeterminate',
            issue_type: 'Task',
          },
          {
            issue_key: 'SMR-103',
            summary: 'Tích hợp cổng thanh toán Ví điện tử MoMo / ZaloPay',
            status: 'In Progress',
            status_category: 'indeterminate',
            issue_type: 'Task',
          },
          {
            issue_key: 'SMR-104',
            summary: 'Xử lý hoàn tiền tự động khi khách hàng hoặc tài xế hủy chuyến',
            status: 'To Do',
            status_category: 'new',
            issue_type: 'Task',
          },
          {
            issue_key: 'SMR-105',
            summary: 'Giao diện đánh giá 1-5 sao và nhập nhận xét cho tài xế',
            status: 'To Do',
            status_category: 'new',
            issue_type: 'Task',
          },
        ],
      });
    }

    // 4. Phân tích số liệu Sprint cho TỪNG dự án và tổng hợp toàn hệ thống
    let totalIssuesScanned = 0;
    let totalInProgress = 0;
    let totalDone = 0;
    let totalTodo = 0;
    let totalAtRisk = 0;

    const projectReports = orderedBuckets.map((bucket) => {
      const inProgressTasks = [];
      const doneTasks = [];
      const todoTasks = [];
      const otherTasks = [];

      for (const issue of bucket.issues) {
        const group = this.categorizeIssueStatus(issue);
        if (group === 'inProgress') inProgressTasks.push(issue);
        else if (group === 'done') doneTasks.push(issue);
        else if (group === 'todo') todoTasks.push(issue);
        else otherTasks.push(issue);
      }

      const atRiskTasks = inProgressTasks.slice(0, 2);
      const total = bucket.issues.length;

      totalIssuesScanned += total;
      totalInProgress += inProgressTasks.length;
      totalDone += doneTasks.length;
      totalTodo += todoTasks.length;
      totalAtRisk += atRiskTasks.length;

      return {
        id: bucket.id,
        name: bucket.name,
        projectKey: bucket.projectKey,
        total,
        inProgressTasks,
        doneTasks,
        todoTasks,
        otherTasks,
        atRiskTasks,
      };
    });

    const issuesScanned = totalIssuesScanned;
    const issuesAtRisk = totalAtRisk;

    // 5. Sinh thời gian & nội dung tổng hợp Standup theo đúng giờ và múi giờ người dùng cấu hình
    const now = new Date();
    const standupDate = now.toLocaleDateString('vi-VN', {
      timeZone: timezone,
      weekday: 'long',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const sentTimeString = now.toLocaleTimeString('vi-VN', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });

    const projectsWithRisks = projectReports.filter((p) => p.atRiskTasks.length > 0);
    const aiSummaryNarrative =
      issuesAtRisk > 0
        ? `Tổng cộng ${projectReports.length} dự án với ${totalInProgress} task đang triển khai, ${totalTodo} task chờ làm và ${totalDone} task đã hoàn tất. Cần ưu tiên bám sát tiến độ tại: ${projectsWithRisks
            .map((p) => `${p.name} [${p.atRiskTasks.map((t) => t.issue_key).join(', ')}]`)
            .join('; ')}.`
        : `Tổng cộng ${projectReports.length} dự án đang vận hành ổn định (${totalDone} Done, ${totalTodo} To Do, ${totalInProgress} In Progress). Không phát hiện task tắc nghẽn.`;

    // 6. Chuẩn bị & gửi bản tin Discord / Slack / Email (tách riêng từng dự án, đúng giờ cấu hình)
    let dispatchSuccess = false;
    let dispatchResult = null;

    if (channel === 'discord' && targetDestination) {
      const embeds = [];

      // Embed tổng quan
      embeds.push({
        title: `🌅 BÁO CÁO DAILY STANDUP — TẤT CẢ DỰ ÁN (${projectReports.length} DỰ ÁN)`,
        description: `**Thời gian:** ${formattedStandupTime} (${standupDate})\n**Múi giờ:** ${timezone}\n**Người điều phối:** ${user?.name || 'Agile Scrum Master'}`,
        color: issuesAtRisk > 0 ? 0xf59e0b : 0x10b981,
        fields: [
          {
            name: '📊 Thống kê Tổng hợp Toàn Hệ thống',
            value: `• **Số dự án báo cáo:** ${projectReports.length} dự án\n• **Đang thực hiện (In Progress):** ${totalInProgress} tasks\n• **Chờ thực hiện (To Do):** ${totalTodo} tasks\n• **Đã hoàn thành (Done):** ${totalDone} tasks\n• **Tổng số công việc quét được:** ${issuesScanned} tasks`,
            inline: false,
          },
          {
            name: '💡 Khuyến nghị Tự động từ AI Agent',
            value: aiSummaryNarrative.slice(0, 1020),
            inline: false,
          },
        ],
      });

      // Mỗi dự án 1 Embed riêng biệt để task của dự án nào nằm rõ ràng ngay dưới tên dự án đó
      for (const proj of projectReports) {
        const titlePrefix = `📁 DỰ ÁN: ${proj.name.toUpperCase()}${proj.projectKey ? ` [${proj.projectKey}]` : ''}`;
        const safeTitle = titlePrefix.length > 256 ? `${titlePrefix.slice(0, 253)}...` : titlePrefix;
        const projFields = [];

        if (proj.inProgressTasks.length > 0) {
          projFields.push({
            name: `🔄 Đang thực hiện — In Progress (${proj.inProgressTasks.length})`,
            value: this.formatIssueLines(proj.inProgressTasks, 900),
            inline: false,
          });
        }
        if (proj.todoTasks.length > 0) {
          projFields.push({
            name: `📋 Chờ thực hiện — To Do (${proj.todoTasks.length})`,
            value: this.formatIssueLines(proj.todoTasks, 900),
            inline: false,
          });
        }
        if (proj.doneTasks.length > 0) {
          projFields.push({
            name: `✅ Đã hoàn thành — Done (${proj.doneTasks.length})`,
            value: this.formatIssueLines(proj.doneTasks, 900),
            inline: false,
          });
        }
        if (proj.otherTasks.length > 0) {
          projFields.push({
            name: `📌 Trạng thái khác (${proj.otherTasks.length})`,
            value: this.formatIssueLines(proj.otherTasks, 900),
            inline: false,
          });
        }

        const projDescription =
          proj.total > 0
            ? `**Tổng:** ${proj.total} tasks  |  🔄 In Progress: **${proj.inProgressTasks.length}**  |  📋 To Do: **${proj.todoTasks.length}**  |  ✅ Done: **${proj.doneTasks.length}**`
            : '_Dự án hiện chưa có task/issue nào được đồng bộ._';

        embeds.push({
          title: safeTitle,
          description: projDescription,
          color: proj.atRiskTasks.length > 0 ? 0xf59e0b : proj.total === 0 ? 0x64748b : 0x3b82f6,
          fields: projFields,
        });
      }

      // Gắn footer & timestamp cho Embed cuối cùng
      if (embeds.length > 0) {
        embeds[embeds.length - 1].footer = {
          text: `AI Jira Agent • Automation Flow 13 • Lịch ${formattedStandupTime} • Gửi lúc ${sentTimeString}`,
        };
        embeds[embeds.length - 1].timestamp = now.toISOString();
      }

      const batches = this.buildDiscordBatches(embeds);

      try {
        for (const batch of batches) {
          const discordPayload = {
            username: 'AI Jira Standup Bot',
            avatar_url: 'https://cdn-icons-png.flaticon.com/512/5968/5968875.png',
            embeds: batch,
          };
          await axios.post(targetDestination, discordPayload, { timeout: 10000 });
        }
        dispatchSuccess = true;
        dispatchResult = { channel: 'discord', status: 'sent', batches: batches.length };
      } catch (err) {
        console.warn('[AutomationService] Lỗi gửi Discord:', err.message);
        dispatchSuccess = false;
        dispatchResult = { channel: 'discord', error: err.message };
      }
    } else if (channel === 'slack' && targetDestination) {
      const blocks = [
        {
          type: 'header',
          text: {
            type: 'plain_text',
            text: `🌅 BÁO CÁO DAILY STANDUP — TẤT CẢ DỰ ÁN (${projectReports.length})`,
          },
        },
        {
          type: 'section',
          text: {
            type: 'mrkdwn',
            text: `*Thời gian:* ${formattedStandupTime} (${standupDate}) | *Múi giờ:* ${timezone}\n*Tổng hợp:* ${totalInProgress} In Progress, ${totalTodo} To Do, ${totalDone} Done (${issuesScanned} tasks).`,
          },
        },
        {
          type: 'section',
          text: {
            type: 'mrkdwn',
            text: `*Khuyến nghị AI:*\n${aiSummaryNarrative}`,
          },
        },
      ];

      for (const proj of projectReports) {
        blocks.push({ type: 'divider' });
        const sections = [];
        if (proj.inProgressTasks.length > 0) {
          sections.push(`*🔄 In Progress (${proj.inProgressTasks.length}):*\n${this.formatIssueLines(proj.inProgressTasks, 600)}`);
        }
        if (proj.todoTasks.length > 0) {
          sections.push(`*📋 To Do (${proj.todoTasks.length}):*\n${this.formatIssueLines(proj.todoTasks, 600)}`);
        }
        if (proj.doneTasks.length > 0) {
          sections.push(`*✅ Done (${proj.doneTasks.length}):*\n${this.formatIssueLines(proj.doneTasks, 600)}`);
        }
        if (proj.otherTasks.length > 0) {
          sections.push(`*📌 Khác (${proj.otherTasks.length}):*\n${this.formatIssueLines(proj.otherTasks, 400)}`);
        }
        const detailText = sections.length > 0 ? sections.join('\n\n') : '_Chưa có task nào được đồng bộ._';
        blocks.push({
          type: 'section',
          text: {
            type: 'mrkdwn',
            text: `*📁 DỰ ÁN: ${proj.name}${proj.projectKey ? ` [${proj.projectKey}]` : ''}* (${proj.total} tasks)\n${detailText}`.slice(0, 2900),
          },
        });
      }

      const slackPayload = {
        text: `🌅 *BÁO CÁO DAILY STANDUP (${formattedStandupTime}) — ${projectReports.length} DỰ ÁN*`,
        blocks: blocks.slice(0, 50),
      };

      try {
        await axios.post(targetDestination, slackPayload, { timeout: 10000 });
        dispatchSuccess = true;
        dispatchResult = { channel: 'slack', status: 'sent' };
      } catch (err) {
        console.warn('[AutomationService] Lỗi gửi Slack:', err.message);
        dispatchSuccess = false;
        dispatchResult = { channel: 'slack', error: err.message };
      }
    } else if (channel === 'email' && targetDestination) {
      const renderTaskGroupHtml = (title, tasks) => {
        if (!tasks.length) return '';
        const items = tasks
          .map(
            (t) =>
              `<li><strong>[${this.escapeHtml(t.issue_key)}]</strong> ${this.escapeHtml(t.summary)}${
                t.issue_type ? ` <em>(${this.escapeHtml(t.issue_type)})</em>` : ''
              }</li>`
          )
          .join('');
        return `<p style="margin:8px 0 4px;"><strong>${title} (${tasks.length}):</strong></p><ul style="margin-top:0;">${items}</ul>`;
      };

      const projectsHtml = projectReports
        .map((proj) => {
          const bodyHtml =
            proj.total === 0
              ? '<p><em>Chưa có task/issue nào được đồng bộ.</em></p>'
              : [
                  renderTaskGroupHtml('🔄 Đang thực hiện (In Progress)', proj.inProgressTasks),
                  renderTaskGroupHtml('📋 Chờ thực hiện (To Do)', proj.todoTasks),
                  renderTaskGroupHtml('✅ Đã hoàn thành (Done)', proj.doneTasks),
                  renderTaskGroupHtml('📌 Trạng thái khác', proj.otherTasks),
                ].join('');

          return `
            <div style="border:1px solid #e2e8f0; border-radius:8px; padding:12px 16px; margin:12px 0;">
              <h3 style="margin:0 0 6px;">📁 Dự án: ${this.escapeHtml(proj.name)}${
                proj.projectKey ? ` [${this.escapeHtml(proj.projectKey)}]` : ''
              }</h3>
              <p style="margin:0 0 8px; color:#475569;">Tổng: ${proj.total} tasks | In Progress: ${proj.inProgressTasks.length} | To Do: ${proj.todoTasks.length} | Done: ${proj.doneTasks.length}</p>
              ${bodyHtml}
            </div>
          `;
        })
        .join('');

      try {
        const emailResult = await EmailService.sendEmail({
          to: targetDestination,
          subject: `[Daily Standup ${formattedStandupTime}] Báo cáo tiến độ ${projectReports.length} dự án - ${standupDate}`,
          html: `
            <h2>🌅 Báo cáo Daily Standup — Tất cả dự án (${projectReports.length} dự án)</h2>
            <p><strong>Thời gian:</strong> ${this.escapeHtml(formattedStandupTime)} (${this.escapeHtml(standupDate)}) | <strong>Múi giờ:</strong> ${this.escapeHtml(timezone)}</p>
            <ul>
              <li><strong>In Progress:</strong> ${totalInProgress} tasks</li>
              <li><strong>To Do:</strong> ${totalTodo} tasks</li>
              <li><strong>Done:</strong> ${totalDone} tasks</li>
              <li><strong>Tổng số task:</strong> ${issuesScanned} tasks</li>
            </ul>
            <h3>💡 Khuyến nghị AI:</h3>
            <p>${this.escapeHtml(aiSummaryNarrative)}</p>
            <hr />
            ${projectsHtml}
          `,
        });

        if (emailResult && emailResult.success) {
          dispatchSuccess = true;
          dispatchResult = { channel: 'email', status: 'sent', messageId: emailResult.messageId };
        } else {
          dispatchSuccess = false;
          dispatchResult = {
            channel: 'email',
            error: emailResult?.error || 'Chưa cấu hình tài khoản SMTP Gmail trong file backend/.env.',
          };
        }
      } catch (err) {
        console.warn('[AutomationService] Lỗi gửi Email:', err.message);
        dispatchSuccess = false;
        dispatchResult = { channel: 'email', error: err.message };
      }
    }

    const projectSummaries = projectReports.map((p) => ({
      id: p.id,
      name: p.name,
      projectKey: p.projectKey,
      total: p.total,
      inProgress: p.inProgressTasks.length,
      todo: p.todoTasks.length,
      done: p.doneTasks.length,
    }));

    // 7. Kích hoạt n8n Workflow Flow 13 (non-blocking / fallback an toàn nếu n8n tạm tắt)
    let n8nDispatched = false;
    let n8nExecutionInfo = null;
    try {
      const n8nPayload = {
        userId,
        channel,
        isManual,
        standup_time: scheduledTime,
        standup_timezone: timezone,
        formattedStandupTime,
        backendUrl: BACKEND_INTERNAL_URL,
        internalSecret: AUTOMATION_WEBHOOK_SECRET,
        projectCount: projectReports.length,
        projects: projectSummaries,
        issuesScanned,
        issuesAtRisk,
        stats: {
          total: issuesScanned,
          inProgress: totalInProgress,
          done: totalDone,
          todo: totalTodo,
        },
        summary: aiSummaryNarrative,
        dispatchSuccess,
      };

      const n8nRes = await postToN8nStandup(
        N8N_STANDUP_WEBHOOK_URL,
        n8nPayload,
        {
          'Content-Type': 'application/json',
          'X-Automation-Secret': AUTOMATION_WEBHOOK_SECRET,
        },
        8000
      );
      n8nDispatched = true;
      n8nExecutionInfo = n8nRes?.data || { status: 'OK' };
    } catch (n8nErr) {
      console.warn(
        `[AutomationService] n8n Flow 13 webhook chưa phản hồi (${n8nErr.message}), kết quả gửi trực tiếp vẫn được bảo toàn.`
      );
      n8nDispatched = false;
      n8nExecutionInfo = { error: n8nErr.message };
    }

    const executionMs = Date.now() - startTime;

    // 8. Ghi nhật ký tự động hóa (Audit Log)
    const logRecord = await AutomationLogModel.create({
      userId,
      workflowId: 'flow-13-daily-standup',
      workflowName: 'AI Jira Agent - Flow 13 Daily Standup & Sprint Watchdog',
      triggerType: isManual ? 'MANUAL_TEST' : 'SCHEDULE',
      status: dispatchSuccess ? 'SUCCESS' : 'FAILED',
      issuesScanned,
      issuesAtRisk,
      executionMs,
      summary: aiSummaryNarrative,
      channel,
      targetDestination: targetDestination ? CryptoService.mask(targetDestination, 6) : null,
      responseData: {
        dispatchResult,
        n8nDispatched,
        scheduledTime,
        formattedStandupTime,
        timezone,
        projectCount: projectReports.length,
        projects: projectSummaries,
        stats: {
          inProgress: totalInProgress,
          done: totalDone,
          todo: totalTodo,
        },
      },
    });

    let resultMessage = '';
    if (dispatchSuccess) {
      resultMessage = `Đã gửi báo cáo Daily Standup (${formattedStandupTime}) cho ${projectReports.length} dự án thành công tới kênh ${channel.toUpperCase()}!`;
    } else {
      const reason = dispatchResult?.error || 'Lỗi kết nối Webhook kênh đích.';
      resultMessage = `Đã phân tích thành công ${issuesScanned} tasks thuộc ${projectReports.length} dự án (${issuesAtRisk} rủi ro), nhưng chưa gửi được ra kênh ${channel.toUpperCase()} (${reason})`;
    }

    return {
      success: dispatchSuccess,
      message: resultMessage,
      data: {
        logId: logRecord.id,
        triggerType: logRecord.trigger_type,
        status: logRecord.status,
        channel,
        n8nDispatched,
        n8nExecutionInfo,
        scheduledTime,
        formattedStandupTime,
        timezone,
        projectCount: projectReports.length,
        projects: projectSummaries,
        issuesScanned,
        issuesAtRisk,
        executionMs,
        summary: aiSummaryNarrative,
        stats: {
          total: issuesScanned,
          inProgress: totalInProgress,
          done: totalDone,
          todo: totalTodo,
        },
      },
    };
  }

  /**
   * Lấy lịch sử thực thi các lần chạy Automation
   */
  static async getLogs(userId, limit = 20) {
    return await AutomationLogModel.getHistoryByUserId(userId, limit);
  }

  /**
   * Endpoint ngữ cảnh nội bộ (Read-only) cho n8n Flow 13 MAIN 04 tự truy vấn
   * Tuyệt đối KHÔNG gọi lại n8n hay gửi Discord để tránh lặp vô hạn.
   */
  static async getStandupContext(userId, options = {}) {
    const { customTime = null, customTimezone = null, customChannel = null } = options;
    const config = await ConfigModel.findByUserId(userId);
    const user = await UserModel.findById(userId);
    const projects = (await ProjectModel.findByUserId(userId)) || [];

    const { rows: issues } = await db.query(
      `SELECT issue_key, summary, status, status_category, issue_type, project_id, project_key
       FROM jira_issues WHERE user_id = $1 ORDER BY updated_at DESC;`,
      [userId]
    );

    let inProgress = 0;
    let done = 0;
    let todo = 0;
    for (const issue of issues) {
      const group = this.categorizeIssueStatus(issue);
      if (group === 'inProgress') inProgress += 1;
      else if (group === 'done') done += 1;
      else if (group === 'todo') todo += 1;
    }

    const scheduledTime = (customTime || config?.standup_time || '08:00').trim();
    const timezone = (customTimezone || config?.standup_timezone || 'Asia/Ho_Chi_Minh').trim();
    const channel = (customChannel || config?.standup_channel || 'discord').toLowerCase();
    const formattedStandupTime = this.formatStandupTime(scheduledTime);
    const issuesAtRisk = Math.min(inProgress, 2);

    return {
      userId,
      userName: user?.name || 'Agile Scrum Master',
      standupEnabled: Boolean(config?.standup_enabled),
      standupTime: scheduledTime,
      scheduledTime,
      formattedStandupTime,
      standupTimezone: timezone,
      timezone,
      standupChannel: channel,
      channel,
      discordWebhookConfigured: Boolean(config?.discord_webhook_url),
      slackWebhookConfigured: Boolean(config?.slack_webhook_url),
      projectCount: projects.length,
      issuesCount: issues.length,
      issuesScanned: issues.length,
      issuesAtRisk,
      stats: {
        total: issues.length,
        inProgress,
        todo,
        done,
      },
      projects: projects.map((p) => ({
        id: p.id,
        name: p.name,
        projectKey: p.project_key,
      })),
      issues: issues.slice(0, 50),
    };
  }
}

AutomationService.AUTOMATION_WEBHOOK_SECRET = AUTOMATION_WEBHOOK_SECRET;

module.exports = AutomationService;
