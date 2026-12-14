const axios = require('axios');
const env = require('../config/env');
const ProjectModel = require('../models/project.model');
const JiraIssueModel = require('../models/jiraIssue.model');
const MemberProfileModel = require('../models/memberProfile.model');
const SnapshotModel = require('../models/snapshot.model');
const ConfigModel = require('../models/config.model');
const CopilotModel = require('../models/copilot.model');
const CryptoService = require('./crypto.service');

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STALE_DAYS_THRESHOLD = 3;

function normalizeStatusCategory(status = '', statusCategory = '') {
  const combined = `${statusCategory || ''} ${status || ''}`.toLowerCase();
  if (
    combined.includes('done') ||
    combined.includes('complete') ||
    combined.includes('closed') ||
    combined.includes('resolved') ||
    combined.includes('hoàn thành')
  ) {
    return 'Done';
  }
  if (
    combined.includes('progress') ||
    combined.includes('review') ||
    combined.includes('testing') ||
    combined.includes('đang làm') ||
    combined.includes('đang thực hiện')
  ) {
    return 'In Progress';
  }
  return 'To Do';
}

function normalizeIssueType(issueType = '') {
  const lower = String(issueType || '').toLowerCase();
  if (lower.includes('epic')) return 'Epic';
  if (lower.includes('story')) return 'Story';
  if (lower.includes('bug')) return 'Bug';
  return 'Task';
}

function daysSince(dateVal) {
  if (!dateVal) return 0;
  const ts = new Date(dateVal).getTime();
  if (Number.isNaN(ts)) return 0;
  return Math.max(0, Math.floor((Date.now() - ts) / (1000 * 60 * 60 * 24)));
}

class CopilotService {
  /**
   * Xác minh người dùng có quyền sở hữu dự án (Multi-tenant isolation)
   */
  static async verifyProjectAccess(userId, projectId) {
    if (!userId || !UUID_REGEX.test(String(userId).trim())) {
      const err = new Error('userId không hợp lệ.');
      err.statusCode = 400;
      throw err;
    }
    if (!projectId || !UUID_REGEX.test(String(projectId).trim())) {
      const err = new Error('projectId không hợp lệ.');
      err.statusCode = 400;
      throw err;
    }

    const project = await ProjectModel.findByIdAndUserId(
      String(projectId).trim(),
      String(userId).trim()
    );
    if (!project) {
      const err = new Error('Dự án không tồn tại hoặc bạn không có quyền truy cập.');
      err.statusCode = 404;
      throw err;
    }

    return project;
  }

  /**
   * Giải mã Gemini API Key của user (hoặc fallback sang GEMINI_API_KEY của hệ thống)
   */
  static async resolveGeminiApiKey(userId) {
    try {
      const config = await ConfigModel.findByUserId(userId);
      if (config && config.gemini_api_key_encrypted) {
        const decrypted = CryptoService.decrypt(config.gemini_api_key_encrypted);
        if (decrypted && decrypted.trim()) {
          return decrypted.trim();
        }
      }
    } catch (err) {
      console.warn('[CopilotService] Không thể đọc cấu hình Gemini của user:', err.message);
    }

    if (env.GEMINI_API_KEY && env.GEMINI_API_KEY.trim()) {
      return env.GEMINI_API_KEY.trim();
    }
    return null;
  }

  /**
   * Thu thập danh sách Issue của dự án + tính KPI tiến độ, phân rã Epic & Task bị kẹt lâu
   */
  static async getProjectIssuesAndMetrics({ userId, projectId, project }) {
    const resolvedProject = project || (await this.verifyProjectAccess(userId, projectId));
    const projectKey =
      resolvedProject.project_key || ProjectModel.generateDefaultKey(resolvedProject.name);

    const rawIssues = await JiraIssueModel.findByProject({
      projectId: resolvedProject.id,
      projectKey,
      userId,
    });

    const statusCounts = { toDo: 0, inProgress: 0, done: 0 };
    const typeCounts = { epic: 0, story: 0, task: 0, bug: 0 };
    const staleIssues = [];
    const epicMap = new Map();

    const compactIssues = rawIssues.map((issue) => {
      const normStatus = normalizeStatusCategory(issue.status, issue.status_category);
      const normType = normalizeIssueType(issue.issue_type);
      const ageDays = daysSince(issue.updated_at || issue.last_synced_at || issue.created_at);

      if (normStatus === 'Done') statusCounts.done += 1;
      else if (normStatus === 'In Progress') statusCounts.inProgress += 1;
      else statusCounts.toDo += 1;

      if (normType === 'Epic') typeCounts.epic += 1;
      else if (normType === 'Story') typeCounts.story += 1;
      else if (normType === 'Bug') typeCounts.bug += 1;
      else typeCounts.task += 1;

      const item = {
        key: issue.issue_key,
        summary: issue.summary,
        type: normType,
        status: issue.status || normStatus,
        statusCategory: normStatus,
        assignee: issue.assignee || 'Chưa phân công',
        parentKey: issue.parent_key || null,
        daysSinceUpdate: ageDays,
        updatedAt: issue.updated_at || issue.last_synced_at || issue.created_at,
      };

      if (normStatus === 'In Progress' && ageDays >= STALE_DAYS_THRESHOLD) {
        staleIssues.push(item);
      }

      if (normType === 'Epic') {
        epicMap.set(issue.issue_key, {
          key: issue.issue_key,
          summary: issue.summary,
          status: normStatus,
          totalChildren: 0,
          doneChildren: 0,
          inProgressChildren: 0,
          toDoChildren: 0,
        });
      }

      return item;
    });

    // Ánh xạ quan hệ Epic -> Story -> Task để tính tiến độ từng Epic
    const storyToEpic = new Map();
    for (const item of compactIssues) {
      if (item.type === 'Story' && item.parentKey && epicMap.has(item.parentKey)) {
        storyToEpic.set(item.key, item.parentKey);
      }
    }

    for (const item of compactIssues) {
      if (item.type === 'Epic') continue;
      let targetEpicKey = null;
      if (item.parentKey && epicMap.has(item.parentKey)) {
        targetEpicKey = item.parentKey;
      } else if (item.parentKey && storyToEpic.has(item.parentKey)) {
        targetEpicKey = storyToEpic.get(item.parentKey);
      }

      if (targetEpicKey) {
        const ep = epicMap.get(targetEpicKey);
        ep.totalChildren += 1;
        if (item.statusCategory === 'Done') ep.doneChildren += 1;
        else if (item.statusCategory === 'In Progress') ep.inProgressChildren += 1;
        else ep.toDoChildren += 1;
      }
    }

    const epicProgress = Array.from(epicMap.values()).map((ep) => ({
      ...ep,
      completionRate:
        ep.totalChildren > 0
          ? parseFloat(((ep.doneChildren / ep.totalChildren) * 100).toFixed(1))
          : ep.status === 'Done'
            ? 100
            : 0,
    }));

    const totalIssues = compactIssues.length;
    const completionRate =
      totalIssues > 0 ? parseFloat(((statusCounts.done / totalIssues) * 100).toFixed(1)) : 0;

    return {
      project: {
        id: resolvedProject.id,
        name: resolvedProject.name,
        description: resolvedProject.description || '',
        projectKey,
      },
      metrics: {
        totalIssues,
        toDo: statusCounts.toDo,
        inProgress: statusCounts.inProgress,
        done: statusCounts.done,
        remaining: statusCounts.toDo + statusCounts.inProgress,
        completionRate,
        breakdown: typeCounts,
        staleCount: staleIssues.length,
        unassignedCount: compactIssues.filter((i) => i.assignee === 'Chưa phân công').length,
      },
      epicProgress,
      staleIssues: staleIssues.slice(0, 20),
      issues: compactIssues.slice(0, 120),
      totalTruncated: Math.max(0, compactIssues.length - 120),
    };
  }

  /**
   * Thu thập hồ sơ thành viên & tính tải công việc (workload) thực tế trên dự án
   */
  static async getTeamWorkloadAndSkills({ userId, projectId, project, issues = null }) {
    const resolvedProject = project || (await this.verifyProjectAccess(userId, projectId));
    const projectKey =
      resolvedProject.project_key || ProjectModel.generateDefaultKey(resolvedProject.name);

    const profiles = await MemberProfileModel.findByUserId(userId, projectKey);
    let issueList = issues;
    if (!Array.isArray(issueList)) {
      const issuesData = await this.getProjectIssuesAndMetrics({
        userId,
        projectId: resolvedProject.id,
        project: resolvedProject,
      });
      issueList = issuesData.issues;
    }

    const workloadByName = new Map();
    for (const issue of issueList) {
      const name = (issue.assignee || '').trim();
      if (!name || name === 'Chưa phân công') continue;
      const key = name.toLowerCase();
      if (!workloadByName.has(key)) {
        workloadByName.set(key, {
          displayName: name,
          toDo: 0,
          inProgress: 0,
          done: 0,
          total: 0,
          activeTasks: [],
        });
      }
      const stat = workloadByName.get(key);
      stat.total += 1;
      if (issue.statusCategory === 'Done') stat.done += 1;
      else if (issue.statusCategory === 'In Progress') {
        stat.inProgress += 1;
        stat.activeTasks.push(`${issue.key}: ${issue.summary}`);
      } else {
        stat.toDo += 1;
        stat.activeTasks.push(`${issue.key}: ${issue.summary}`);
      }
    }

    const matchedKeys = new Set();
    const members = profiles.map((p) => {
      const nameLower = (p.display_name || '').trim().toLowerCase();
      let stat = workloadByName.get(nameLower);
      if (!stat) {
        for (const [k, v] of workloadByName.entries()) {
          if (k.includes(nameLower) || nameLower.includes(k)) {
            stat = v;
            matchedKeys.add(k);
            break;
          }
        }
      } else {
        matchedKeys.add(nameLower);
      }

      const toDo = stat?.toDo || 0;
      const inProgress = stat?.inProgress || 0;
      const done = stat?.done || 0;
      const activeLoad = toDo + inProgress;

      return {
        accountId: p.account_id,
        displayName: p.display_name,
        email: p.email || null,
        primaryStrength: p.primary_strength || 'Fullstack Developer',
        skillTags: Array.isArray(p.skill_tags) ? p.skill_tags : [],
        strengthScores: p.strength_scores || {},
        historicalAssignedTasks: p.total_assigned_tasks || 0,
        projectWorkload: {
          toDo,
          inProgress,
          done,
          activeLoad,
          total: toDo + inProgress + done,
          activeTaskSamples: (stat?.activeTasks || []).slice(0, 5),
        },
      };
    });

    // Bổ sung các assignee xuất hiện trong jira_issues nhưng chưa có hồ sơ trong jira_member_profiles
    for (const [k, stat] of workloadByName.entries()) {
      if (matchedKeys.has(k)) continue;
      members.push({
        accountId: null,
        displayName: stat.displayName,
        email: null,
        primaryStrength: 'Thành viên dự án',
        skillTags: [],
        strengthScores: {},
        historicalAssignedTasks: stat.total,
        projectWorkload: {
          toDo: stat.toDo,
          inProgress: stat.inProgress,
          done: stat.done,
          activeLoad: stat.toDo + stat.inProgress,
          total: stat.total,
          activeTaskSamples: stat.activeTasks.slice(0, 5),
        },
      });
    }

    // Sắp xếp theo activeLoad tăng dần để dễ nhận diện người rảnh nhất / bận nhất
    members.sort((a, b) => a.projectWorkload.activeLoad - b.projectWorkload.activeLoad);

    return {
      totalMembers: members.length,
      members,
    };
  }

  /**
   * Thu thập 7 bản snapshot tiến độ gần nhất & lịch sử hội thoại Copilot gần nhất
   */
  static async getSnapshotsAndHistory({ userId, projectId, snapshotLimit = 7, historyLimit = 8 }) {
    const [snapshots, chatHistory] = await Promise.all([
      SnapshotModel.findByProjectId(projectId, { limit: snapshotLimit }),
      CopilotModel.findByProjectAndUser(projectId, userId, { limit: historyLimit }),
    ]);

    const compactSnapshots = snapshots.map((s) => ({
      date:
        s.snapshot_date instanceof Date
          ? s.snapshot_date.toISOString().slice(0, 10)
          : String(s.snapshot_date || '').slice(0, 10),
      totalIssues: s.total_issues,
      toDo: s.to_do_issues,
      inProgress: s.in_progress_issues,
      done: s.done_issues,
      completionRate: Number(s.completion_rate || 0),
      fluctuations: s.fluctuations || {},
    }));

    const compactHistory = chatHistory.map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      createdAt: m.created_at,
    }));

    return {
      snapshots: compactSnapshots,
      history: compactHistory,
    };
  }

  /**
   * Chuẩn hóa bản nháp AI (activeDraft) trên trang ProjectDetailPage
   */
  static normalizeDraftSummary(activeDraft) {
    if (!Array.isArray(activeDraft) || activeDraft.length === 0) {
      return {
        hasDraft: false,
        totalEpics: 0,
        totalStories: 0,
        totalTasks: 0,
        storiesWithoutTasks: [],
        unassignedCount: 0,
        epics: [],
      };
    }

    let totalStories = 0;
    let totalTasks = 0;
    let unassignedCount = 0;
    const storiesWithoutTasks = [];

    const epics = activeDraft.slice(0, 15).map((ep, ei) => {
      const stories = Array.isArray(ep.stories) ? ep.stories : [];
      totalStories += stories.length;
      const mappedStories = stories.slice(0, 20).map((st, si) => {
        const tasks = Array.isArray(st.tasks) ? st.tasks : [];
        totalTasks += tasks.length;
        if (tasks.length === 0) {
          storiesWithoutTasks.push(st.title || `Story #${si + 1}`);
        }
        if (!st.assigneeName && !st.assigneeId) {
          unassignedCount += 1;
        }
        return {
          title: st.title || `Story #${si + 1}`,
          assignee: st.assigneeName || 'Chưa gán',
          taskCount: tasks.length,
          tasks: tasks.slice(0, 15).map((t) => ({
            title: typeof t === 'string' ? t : t.title || 'Task',
            assignee: typeof t === 'object' ? t.assigneeName || 'Chưa gán' : 'Chưa gán',
          })),
        };
      });

      return {
        title: ep.title || `Epic #${ei + 1}`,
        description: ep.description || '',
        storyCount: stories.length,
        stories: mappedStories,
      };
    });

    return {
      hasDraft: true,
      totalEpics: activeDraft.length,
      totalStories,
      totalTasks,
      storiesWithoutTasks,
      unassignedCount,
      epics,
    };
  }

  /**
   * Trích xuất các mã Jira issue có thật được nhắc đến trong câu trả lời
   */
  static extractReferencedIssueKeys(replyText = '', issues = []) {
    if (!replyText || !Array.isArray(issues) || issues.length === 0) return [];
    const validKeySet = new Set(issues.map((i) => String(i.key || '').toUpperCase()));
    const matches = String(replyText).match(/\b[A-Z][A-Z0-9]{1,10}-\d+\b/g) || [];
    const found = [];
    for (const m of matches) {
      const upper = m.toUpperCase();
      if (validKeySet.has(upper) && !found.includes(upper)) {
        found.push(upper);
      }
    }
    return found.slice(0, 12);
  }

  /**
   * Xây dựng System Instruction & Grounded Prompt cho Google Gemini
   */
  static buildGroundedPrompt({
    project,
    message,
    issuesData,
    teamData,
    snapshots = [],
    history = [],
    draftSummary,
  }) {
    const systemInstruction = [
      'Bạn là **AI Project Copilot** tích hợp trong nền tảng **AI Requirement-to-Jira Agent**.',
      'Nhiệm vụ của bạn là hỗ trợ Project Manager / BA / Developer trả lời câu hỏi về dự án đang mở dựa 100% trên DỮ LIỆU THẬT từ PostgreSQL và Bản nháp AI được cung cấp.',
      '',
      'NGUYÊN TẮC BẮT BUỘC:',
      '1. Trả lời bằng tiếng Việt tự nhiên, ngắn gọn, đi thẳng vào trọng tâm, định dạng Markdown rõ ràng (gạch đầu dòng, in đậm số liệu và mã issue).',
      '2. TUYỆT ĐỐI KHÔNG tự bịa số liệu, mã issue, hay tên thành viên không tồn tại trong dữ liệu.',
      '3. Khi nhắc đến công việc cụ thể, luôn trích dẫn chính xác mã issue (ví dụ: `KAN-12`).',
      '4. Nếu dự án chưa có Jira issue hoặc snapshot, hãy nói rõ dữ liệu hiện đang trống và gợi ý thao tác cụ thể (ví dụ: phân tích yêu cầu AI, đẩy lên Jira, hoặc chạy đồng bộ).',
      '5. Khi được hỏi gợi ý phân công, kết hợp cả **số task đang mở (activeLoad)** và **thế mạnh kỹ năng (primaryStrength / skillTags)** để đề xuất hợp lý.',
    ].join('\n');

    const contextPayload = {
      project: issuesData.project || project,
      metrics: issuesData.metrics,
      epicProgress: issuesData.epicProgress,
      staleInProgressIssues: issuesData.staleIssues,
      issues: issuesData.issues,
      teamMembers: teamData.members,
      recentDailySnapshots: snapshots,
      currentAiDraft: draftSummary,
    };

    const historyBlock =
      history.length > 0
        ? history
            .slice(-6)
            .map((h) => `${h.role === 'user' ? 'Người dùng' : 'Copilot'}: ${h.content}`)
            .join('\n')
        : '(Chưa có lịch sử hội thoại trước đó)';

    const userPrompt = [
      '=== DỮ LIỆU THẬT CỦA DỰ ÁN (JSON) ===',
      JSON.stringify(contextPayload),
      '',
      '=== LỊCH SỬ HỘI THOẠI GẦN ĐÂY ===',
      historyBlock,
      '',
      '=== CÂU HỎI HIỆN TẠI CỦA NGƯỜI DÙNG ===',
      String(message || '').trim(),
    ].join('\n');

    return { systemInstruction, userPrompt };
  }

  /**
   * Gọi Google Gemini API (REST v1beta) có fallback model nếu 404
   */
  static async callGemini({ apiKey, model = env.GEMINI_COPILOT_MODEL, systemInstruction, userPrompt }) {
    if (!apiKey) {
      throw new Error('Chưa cấu hình Gemini API Key.');
    }

    const candidateModels = [
      model,
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
      'gemini-3.5-flash',
      'gemini-flash-latest',
    ]
      .filter(Boolean)
      .filter((v, idx, arr) => arr.indexOf(v) === idx);

    let lastError = null;
    for (const targetModel of candidateModels) {
      const cleanModel = targetModel.replace(/^models\//, '');
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;

      try {
        const response = await axios.post(
          url,
          {
            systemInstruction: {
              parts: [{ text: systemInstruction }],
            },
            contents: [
              {
                role: 'user',
                parts: [{ text: userPrompt }],
              },
            ],
            generationConfig: {
              temperature: 0.3,
              maxOutputTokens: 1200,
            },
          },
          {
            headers: { 'Content-Type': 'application/json' },
            timeout: 25000,
          }
        );

        const parts = response.data?.candidates?.[0]?.content?.parts || [];
        const text = parts
          .map((p) => p.text || '')
          .join('')
          .trim();

        if (text) {
          return { text, modelUsed: cleanModel };
        }
        throw new Error('Gemini trả về phản hồi rỗng.');
      } catch (err) {
        lastError = err;
        const status = err.response?.status;
        if (status === 404) {
          continue; // Thử model kế tiếp
        }
        throw err;
      }
    }

    throw lastError || new Error('Không thể kết nối tới Google Gemini API.');
  }

  /**
   * Local Smart Fallback Engine:
   * Khi chưa có Gemini API Key hoặc Gemini/n8n gặp sự cố, vẫn trả lời chính xác dựa trên dữ liệu thật PostgreSQL.
   */
  static generateLocalFallbackReply({
    project,
    message,
    issuesData,
    teamData,
    snapshots = [],
    draftSummary,
  }) {
    const q = String(message || '').toLowerCase();
    const m = issuesData.metrics;
    const projName = issuesData.project?.name || project?.name || 'Dự án';
    const projKey = issuesData.project?.projectKey || project?.project_key || '';
    const members = teamData?.members || [];

    // 1. Hỏi về Bản nháp AI (activeDraft)
    if (q.includes('nháp') || q.includes('draft') || q.includes('thiếu task')) {
      if (!draftSummary?.hasDraft) {
        return `Hiện tại dự án **${projName}** chưa có **Bản nháp AI** nào đang mở trên màn hình.\n\n- Bạn có thể nhập mô tả yêu cầu ở mục **Phân tích Yêu cầu AI** ngay trên trang này để tạo cây Epic → Story → Task rồi hỏi lại tôi kiểm tra giúp nhé!`;
      }
      const missingList =
        draftSummary.storiesWithoutTasks.length > 0
          ? `\n- ⚠️ **Story chưa có Task con (${draftSummary.storiesWithoutTasks.length}):** ${draftSummary.storiesWithoutTasks.map((s) => `"${s}"`).join(', ')}`
          : '\n- ✅ Tất cả các User Story trong bản nháp đều đã có Task kỹ thuật.';
      return `### Phân tích Bản nháp AI của **${projName}**\n- Quy mô hiện tại: **${draftSummary.totalEpics} Epic**, **${draftSummary.totalStories} Story**, **${draftSummary.totalTasks} Task**.${missingList}\n- Số Story chưa gán người phụ trách: **${draftSummary.unassignedCount}**.\n\n*(Trả lời bởi Local Copilot Engine dựa trên bản nháp đang mở)*`;
    }

    // 2. Hỏi về nhân sự / phân công / ai rảnh / quá tải
    if (
      q.includes('ai ') ||
      q.startsWith('ai') ||
      q.includes('rảnh') ||
      q.includes('quá tải') ||
      q.includes('thành viên') ||
      q.includes('phân công') ||
      q.includes('gán') ||
      q.includes('nhân sự') ||
      q.includes('workload')
    ) {
      if (members.length === 0) {
        return `Dự án **${projName}** hiện chưa có hồ sơ thành viên nào trong hệ thống.\n\n- Bạn hãy vào mục **Phân tích Yêu cầu AI → Lấy thành viên Jira** hoặc gán assignee trên Jira rồi đồng bộ lại để tôi theo dõi khối lượng công việc của nhóm.`;
      }

      // Kiểm tra từ khóa chuyên môn trong câu hỏi
      let targetSkill = null;
      if (q.includes('backend') || q.includes('api') || q.includes('csdl') || q.includes('database')) {
        targetSkill = 'backend';
      } else if (q.includes('frontend') || q.includes('ui') || q.includes('giao diện') || q.includes('react')) {
        targetSkill = 'frontend';
      } else if (q.includes('thanh toán') || q.includes('payment') || q.includes('momo') || q.includes('devops') || q.includes('n8n')) {
        targetSkill = 'payment';
      } else if (q.includes('test') || q.includes('qa') || q.includes('kiểm thử') || q.includes('ai')) {
        targetSkill = 'testing';
      } else if (q.includes('auth') || q.includes('bảo mật') || q.includes('đăng nhập')) {
        targetSkill = 'auth';
      }

      const ranked = [...members].sort((a, b) => {
        if (targetSkill) {
          const scoreDiff = (b.strengthScores?.[targetSkill] || 0) - (a.strengthScores?.[targetSkill] || 0);
          if (scoreDiff !== 0) return scoreDiff;
        }
        return a.projectWorkload.activeLoad - b.projectWorkload.activeLoad;
      });

      const lines = ranked.map(
        (mem, idx) =>
          `${idx + 1}. **${mem.displayName}** (*${mem.primaryStrength}*): đang mở **${mem.projectWorkload.activeLoad}** task (${mem.projectWorkload.inProgress} In Progress, ${mem.projectWorkload.toDo} To Do), đã xong **${mem.projectWorkload.done}**.`
      );

      const best = ranked[0];
      const busiest = [...members].sort(
        (a, b) => b.projectWorkload.activeLoad - a.projectWorkload.activeLoad
      )[0];

      return [
        `### Tình hình nhân sự & đề xuất phân công — **${projName}**`,
        ...lines,
        '',
        `- 💡 **Đề xuất phù hợp nhất${targetSkill ? ` cho mảng ${targetSkill.toUpperCase()}` : ''}:** **${best.displayName}** (${best.primaryStrength}, hiện có **${best.projectWorkload.activeLoad}** task đang mở).`,
        busiest && busiest.displayName !== best.displayName
          ? `- 🔥 **Đang nhiều việc nhất:** **${busiest.displayName}** (**${busiest.projectWorkload.activeLoad}** task đang mở).`
          : '',
      ]
        .filter(Boolean)
        .join('\n');
    }

    // 3. Hỏi về xu hướng / so sánh snapshot / hôm qua / tuần này
    if (q.includes('snapshot') || q.includes('hôm qua') || q.includes('xu hướng') || q.includes('biến động') || q.includes('so với')) {
      if (!snapshots || snapshots.length === 0) {
        return `Dự án **${projName}** hiện chưa có bản ghi **Daily Snapshot (08:00 AM)** nào trong PostgreSQL.\n\n- Bạn có thể vào trang **Dashboard → Chạy thống kê ngay** để tạo bản snapshot đầu tiên, sau đó tôi sẽ so sánh biến động tiến độ theo từng ngày giúp bạn.`;
      }
      const latest = snapshots[0];
      const prev = snapshots.length > 1 ? snapshots[1] : null;
      const deltaLine = prev
        ? `- So với ngày **${prev.date}**: Tổng issue **${latest.totalIssues - prev.totalIssues >= 0 ? '+' : ''}${latest.totalIssues - prev.totalIssues}**, Hoàn thành **${latest.done - prev.done >= 0 ? '+' : ''}${latest.done - prev.done}**, Tỷ lệ hoàn thành **${(latest.completionRate - prev.completionRate >= 0 ? '+' : '') + (latest.completionRate - prev.completionRate).toFixed(1)}%**.`
        : '- Đây là bản snapshot gần nhất (chưa có ngày trước đó để so sánh delta).';

      return [
        `### Biến động tiến độ (Daily Snapshot) — **${projName}**`,
        `- Bản ghi mới nhất ngày **${latest.date}**: **${latest.totalIssues}** issues (**${latest.done}** Done, **${latest.inProgress}** In Progress, **${latest.toDo}** To Do) — đạt **${latest.completionRate}%**.`,
        deltaLine,
      ].join('\n');
    }

    // 4. Hỏi về task kẹt / rủi ro / chậm / epic
    if (q.includes('kẹt') || q.includes('rủi ro') || q.includes('chậm') || q.includes('epic') || q.includes('blocked')) {
      if (m.totalIssues === 0) {
        return `Dự án **${projName}** (\`${projKey}\`) hiện chưa có Jira issue nào được đồng bộ, nên chưa ghi nhận điểm nghẽn hay rủi ro.`;
      }
      const epicLines =
        issuesData.epicProgress.length > 0
          ? issuesData.epicProgress.map(
              (ep) =>
                `- \`${ep.key}\` **${ep.summary}**: hoàn thành **${ep.completionRate}%** (${ep.doneChildren}/${ep.totalChildren} hạng mục con).`
            )
          : ['- Chưa có phân cấp Epic nào được liên kết qua `parent_key`.'];

      const staleLines =
        issuesData.staleIssues.length > 0
          ? issuesData.staleIssues
              .slice(0, 5)
              .map(
                (it) =>
                  `- ⚠️ \`${it.key}\` **${it.summary}** (${it.assignee}) — ở trạng thái *${it.status}* đã **${it.daysSinceUpdate} ngày**.`
              )
          : [`- ✅ Không có task nào bị kẹt ở trạng thái *In Progress* quá ${STALE_DAYS_THRESHOLD} ngày.`];

      return [
        `### Tiến độ Epic & Cảnh báo rủi ro — **${projName}**`,
        '**Tiến độ theo Epic:**',
        ...epicLines,
        '',
        '**Điểm nghẽn / Task lâu chưa cập nhật:**',
        ...staleLines,
      ].join('\n');
    }

    // 5. Tổng quan / tiến độ / báo cáo / số task còn lại (Mặc định)
    if (m.totalIssues === 0) {
      const draftHint = draftSummary?.hasDraft
        ? `\n- 📝 Hiện bạn đang có **Bản nháp AI** gồm **${draftSummary.totalEpics} Epic / ${draftSummary.totalStories} Story / ${draftSummary.totalTasks} Task** chưa đẩy lên Jira.`
        : '';
      return [
        `### Tổng quan dự án **${projName}** (\`${projKey}\`)`,
        '- Hiện chưa có Jira issue nào được đồng bộ vào cơ sở dữ liệu.',
        draftHint,
        '- 💡 Bạn có thể dùng mục **Phân tích Yêu cầu AI → Đẩy lên Jira** hoặc bấm **Đồng bộ từ Jira Cloud** ở bảng Webhook Sync bên dưới để nạp dữ liệu thật.',
      ]
        .filter(Boolean)
        .join('\n');
    }

    const openSamples = issuesData.issues
      .filter((i) => i.statusCategory !== 'Done')
      .slice(0, 5)
      .map((i) => `- \`${i.key}\` [${i.status}] **${i.summary}** *(Phụ trách: ${i.assignee})*`);

    return [
      `### Báo cáo nhanh dự án **${projName}** (\`${projKey}\`)`,
      `- **Tổng số Issue:** **${m.totalIssues}** (${m.breakdown.epic} Epic, ${m.breakdown.story} Story, ${m.breakdown.task} Task${m.breakdown.bug ? `, ${m.breakdown.bug} Bug` : ''})`,
      `- **Trạng thái:** **${m.done}** Done • **${m.inProgress}** In Progress • **${m.toDo}** To Do`,
      `- **Còn chưa xong:** **${m.remaining}** issues (**Tỷ lệ hoàn thành: ${m.completionRate}%**)`,
      m.unassignedCount > 0 ? `- ⚠️ Có **${m.unassignedCount}** issue chưa gán người phụ trách.` : '',
      m.staleCount > 0 ? `- ⏰ Có **${m.staleCount}** task đang kẹt ở *In Progress* ≥ ${STALE_DAYS_THRESHOLD} ngày.` : '',
      openSamples.length > 0 ? '\n**Một số công việc chưa hoàn thành:**' : '',
      ...openSamples,
    ]
      .filter(Boolean)
      .join('\n');
  }

  /**
   * Lấy tóm tắt ngữ cảnh & gợi ý câu hỏi nhanh cho UI khi mở Project Copilot
   */
  static async getContextOverview(userId, projectId) {
    const project = await this.verifyProjectAccess(userId, projectId);
    const projectKey = project.project_key || ProjectModel.generateDefaultKey(project.name);

    const [issuesData, teamData, snapshots, geminiKey] = await Promise.all([
      this.getProjectIssuesAndMetrics({ userId, projectId: project.id, project }),
      this.getTeamWorkloadAndSkills({ userId, projectId: project.id, project }),
      SnapshotModel.findByProjectId(project.id, { limit: 7 }),
      this.resolveGeminiApiKey(userId),
    ]);

    const suggestedPrompts = [
      'Dự án hiện còn bao nhiêu task chưa xong và tỷ lệ hoàn thành là bao nhiêu?',
      'Ai đang rảnh nhất và phù hợp để nhận thêm task Backend?',
      'Có Epic nào đang chậm hoặc task nào bị kẹt lâu không?',
      'Viết giúp tôi báo cáo tiến độ nhanh 5 gạch đầu dòng để gửi nhóm.',
    ];

    return {
      project: {
        id: project.id,
        name: project.name,
        projectKey,
      },
      contextStats: {
        totalIssues: issuesData.metrics.totalIssues,
        remainingIssues: issuesData.metrics.remaining,
        completionRate: issuesData.metrics.completionRate,
        totalMembers: teamData.totalMembers,
        totalSnapshots: snapshots.length,
        hasGeminiKey: Boolean(geminiKey),
      },
      suggestedPrompts,
    };
  }

  /**
   * Thực thi trực tiếp tại Backend (Dùng làm Direct Fallback khi n8n Flow 15 offline)
   */
  static async chatDirect({ userId, projectId, message, activeDraft = null }) {
    const startedAt = Date.now();
    const project = await this.verifyProjectAccess(userId, projectId);

    const [issuesData, snapHist, geminiApiKey] = await Promise.all([
      this.getProjectIssuesAndMetrics({ userId, projectId: project.id, project }),
      this.getSnapshotsAndHistory({ userId, projectId: project.id }),
      this.resolveGeminiApiKey(userId),
    ]);

    const teamData = await this.getTeamWorkloadAndSkills({
      userId,
      projectId: project.id,
      project,
      issues: issuesData.issues,
    });

    const draftSummary = this.normalizeDraftSummary(activeDraft);

    let replyText = '';
    let aiMode = 'local-fallback';
    let modelUsed = 'rule-based-grounded-engine';
    let aiWarning = null;

    if (geminiApiKey) {
      try {
        const { systemInstruction, userPrompt } = this.buildGroundedPrompt({
          project,
          message,
          issuesData,
          teamData,
          snapshots: snapHist.snapshots,
          history: snapHist.history,
          draftSummary,
        });

        const geminiRes = await this.callGemini({
          apiKey: geminiApiKey,
          systemInstruction,
          userPrompt,
        });
        replyText = geminiRes.text;
        aiMode = 'gemini-direct';
        modelUsed = geminiRes.modelUsed;
      } catch (err) {
        console.warn('[CopilotService] Gọi Gemini thất bại, chuyển sang Local Grounded Fallback:', err.message);
        aiWarning = `Gemini tạm thời không phản hồi (${err.message}), đã chuyển sang chế độ tổng hợp trực tiếp từ CSDL.`;
      }
    }

    if (!replyText) {
      replyText = this.generateLocalFallbackReply({
        project,
        message,
        issuesData,
        teamData,
        snapshots: snapHist.snapshots,
        draftSummary,
      });
    }

    const referencedIssues = this.extractReferencedIssueKeys(replyText, issuesData.issues);
    const executionMs = Date.now() - startedAt;

    const contextStats = {
      totalIssues: issuesData.metrics.totalIssues,
      remainingIssues: issuesData.metrics.remaining,
      completionRate: issuesData.metrics.completionRate,
      totalMembers: teamData.totalMembers,
      totalSnapshots: snapHist.snapshots.length,
      hasDraft: draftSummary.hasDraft,
      hasGeminiKey: Boolean(geminiApiKey),
    };

    const userMsg = await CopilotModel.createMessage({
      projectId: project.id,
      userId,
      role: 'user',
      content: message,
      metadata: { hasDraft: draftSummary.hasDraft },
    });

    const assistantMsg = await CopilotModel.createMessage({
      projectId: project.id,
      userId,
      role: 'assistant',
      content: replyText,
      metadata: {
        executionSource: 'backend-fallback',
        aiMode,
        modelUsed,
        referencedIssues,
        contextStats,
        executionMs,
        warning: aiWarning,
      },
    });

    return {
      userMessage: userMsg,
      assistantMessage: assistantMsg,
      reply: replyText,
      referencedIssues,
      contextStats,
      executionSource: 'backend-fallback',
      aiMode,
      modelUsed,
      executionMs,
      warning: aiWarning,
    };
  }
}

module.exports = CopilotService;
