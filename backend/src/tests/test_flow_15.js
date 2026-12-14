const fs = require('fs');
const path = require('path');
const jwt = require('jsonwebtoken');
const axios = require('axios');
const bcrypt = require('bcryptjs');
const db = require('../config/db');
const env = require('../config/env');
const ProjectModel = require('../models/project.model');
const JiraIssueModel = require('../models/jiraIssue.model');
const CopilotModel = require('../models/copilot.model');

const TEST_PORT = 5056;
const API_BASE = `http://localhost:${TEST_PORT}/api`;
process.env.BACKEND_INTERNAL_URL = `http://localhost:${TEST_PORT}`;

async function runTests() {
  console.log('================================================================');
  console.log('🚀 KIỂM THỬ TOÀN DIỆN FLOW 15: AI PROJECT COPILOT');
  console.log('   (12 MAIN + 2 AUX NODES, MULTI-TENANT, GROUNDED CONTEXT & FALLBACK)');
  console.log('================================================================\n');

  let passed = 0;
  let total = 0;
  let testServer = null;
  let createdUserAId = null;
  let createdUserBId = null;
  let createdProjectId = null;
  const createdIssueKeys = [];

  function assert(condition, label) {
    total += 1;
    if (condition) {
      console.log(`✅ [PASS] ${label}`);
      passed += 1;
    } else {
      console.error(`❌ [FAIL] ${label}`);
    }
  }

  try {
    // ── 1. Kiểm tra cấu trúc file n8n Flow 15 JSON ──
    const wfPath = path.resolve(__dirname, '../../../n8n/workflows/flow-15-project-copilot.json');
    assert(fs.existsSync(wfPath), 'File n8n/workflows/flow-15-project-copilot.json tồn tại');

    const wf = JSON.parse(fs.readFileSync(wfPath, 'utf8'));
    const mainNodes = wf.nodes.filter((n) => n.name.startsWith('MAIN '));
    const auxNodes = wf.nodes.filter((n) => n.name.startsWith('AUX '));
    const pgNodes = wf.nodes.filter((n) => String(n.type || '').toLowerCase().includes('postgres'));
    const disabledNodes = wf.nodes.filter((n) => n.disabled === true);

    assert(wf.nodes.length === 14, `Workflow có chính xác 14 nodes vật lý (Hiện tại: ${wf.nodes.length})`);
    assert(mainNodes.length === 12, `Số lượng MAIN Node = 12 (Hiện tại: ${mainNodes.length})`);
    assert(auxNodes.length === 2, `Số lượng AUX Node = 2 (Hiện tại: ${auxNodes.length})`);
    assert(pgNodes.length === 0, 'Tuyệt đối không dùng node PostgreSQL trực tiếp trên n8n');
    assert(disabledNodes.length === 0, 'Không có node nào bị disabled');

    // ── 2. Kiểm tra bảng project_copilot_messages đã được migrate ──
    const tblRes = await db.query(
      `SELECT to_regclass('public.project_copilot_messages') AS tbl`
    );
    assert(Boolean(tblRes.rows[0]?.tbl), 'Bảng project_copilot_messages tồn tại trong PostgreSQL');

    // ── 3. Khởi động test Express server ──
    const app = require('../app');
    await new Promise((resolve, reject) => {
      testServer = app.listen(TEST_PORT, () => resolve());
      testServer.on('error', reject);
    });

    // ── 4. Tạo dữ liệu test cách ly (User A, User B, Project, Jira Issues) ──
    const suffix = Date.now();
    const passHash = await bcrypt.hash('TestPass123!', 6);

    const userARes = await db.query(
      `INSERT INTO users (name, email, password_hash) VALUES ($1, $2, $3) RETURNING id`,
      ['Test Copilot User A', `copilot_a_${suffix}@test.local`, passHash]
    );
    createdUserAId = userARes.rows[0].id;

    const userBRes = await db.query(
      `INSERT INTO users (name, email, password_hash) VALUES ($1, $2, $3) RETURNING id`,
      ['Test Copilot User B', `copilot_b_${suffix}@test.local`, passHash]
    );
    createdUserBId = userBRes.rows[0].id;

    const tokenA = jwt.sign({ userId: createdUserAId }, process.env.JWT_SECRET || env.JWT_SECRET, {
      expiresIn: '1h',
    });
    const tokenB = jwt.sign({ userId: createdUserBId }, process.env.JWT_SECRET || env.JWT_SECRET, {
      expiresIn: '1h',
    });

    const project = await ProjectModel.create({
      userId: createdUserAId,
      name: `Copilot Demo Project ${suffix}`,
      description: 'Dự án kiểm thử AI Project Copilot Flow 15',
      projectKey: 'COP',
    });
    createdProjectId = project.id;

    const issuesToSeed = [
      {
        issueKey: `COP-${suffix % 10000}1`,
        projectKey: 'COP',
        summary: 'Epic Thanh toán & Hóa đơn',
        issueType: 'Epic',
        status: 'In Progress',
        statusCategory: 'In Progress',
        assignee: 'Lê Gia Bảo',
        userId: createdUserAId,
        projectId: createdProjectId,
      },
      {
        issueKey: `COP-${suffix % 10000}2`,
        projectKey: 'COP',
        summary: 'Xây dựng REST API thanh toán MoMo',
        issueType: 'Task',
        status: 'In Progress',
        statusCategory: 'In Progress',
        assignee: 'Phạm Huỳnh Quân',
        parentKey: `COP-${suffix % 10000}1`,
        userId: createdUserAId,
        projectId: createdProjectId,
      },
      {
        issueKey: `COP-${suffix % 10000}3`,
        projectKey: 'COP',
        summary: 'Thiết kế giao diện trang thanh toán',
        issueType: 'Task',
        status: 'Done',
        statusCategory: 'Done',
        assignee: 'Trần Minh Thắng',
        parentKey: `COP-${suffix % 10000}1`,
        userId: createdUserAId,
        projectId: createdProjectId,
      },
    ];

    for (const item of issuesToSeed) {
      await JiraIssueModel.upsert(item);
      createdIssueKeys.push(item.issueKey);
    }

    // ── 5. Kiểm tra bảo mật Auth & Multi-tenant Isolation ──
    let unauthStatus = 0;
    try {
      await axios.get(`${API_BASE}/projects/${createdProjectId}/copilot/history`);
    } catch (e) {
      unauthStatus = e.response?.status;
    }
    assert(unauthStatus === 401, `Từ chối request thiếu JWT token (HTTP ${unauthStatus})`);

    let internalUnauthStatus = 0;
    try {
      await axios.post(`${API_BASE}/internal/copilot/verify-access`, {
        userId: createdUserAId,
        projectId: createdProjectId,
      });
    } catch (e) {
      internalUnauthStatus = e.response?.status;
    }
    assert(
      internalUnauthStatus === 401,
      `Từ chối Internal Copilot API thiếu X-Internal-Service-Key (HTTP ${internalUnauthStatus})`
    );

    let crossTenantStatus = 0;
    try {
      await axios.post(
        `${API_BASE}/projects/${createdProjectId}/copilot/chat`,
        { message: 'Cho tôi xem dữ liệu dự án này' },
        { headers: { Authorization: `Bearer ${tokenB}` } }
      );
    } catch (e) {
      crossTenantStatus = e.response?.status;
    }
    assert(
      crossTenantStatus === 404 || crossTenantStatus === 403,
      `Chặn User B truy cập Copilot dự án của User A (HTTP ${crossTenantStatus})`
    );

    // ── 6. Kiểm tra các Internal APIs phục vụ n8n Flow 15 ──
    const internalHeaders = { 'X-Internal-Service-Key': env.INTERNAL_SERVICE_KEY };

    const verifyRes = await axios.post(
      `${API_BASE}/internal/copilot/verify-access`,
      { userId: createdUserAId, projectId: createdProjectId },
      { headers: internalHeaders }
    );
    assert(verifyRes.status === 200 && verifyRes.data.allowed === true, 'Internal API /verify-access xác minh đúng quyền');

    const issuesRes = await axios.get(`${API_BASE}/internal/copilot/issues`, {
      params: { userId: createdUserAId, projectId: createdProjectId },
      headers: internalHeaders,
    });
    assert(
      issuesRes.status === 200 && issuesRes.data.data.metrics.totalIssues === 3,
      `Internal API /issues trả chính xác 3 issues thật (Thực tế: ${issuesRes.data.data.metrics.totalIssues})`
    );

    const membersRes = await axios.get(`${API_BASE}/internal/copilot/members`, {
      params: { userId: createdUserAId, projectId: createdProjectId },
      headers: internalHeaders,
    });
    assert(
      membersRes.status === 200 && membersRes.data.data.totalMembers >= 3,
      `Internal API /members tổng hợp được tải công việc thành viên (${membersRes.data.data.totalMembers} người)`
    );

    // ── 7. Kiểm tra End-to-End Chat Copilot (Tiến độ, Nhân sự, Bản nháp AI) ──
    const chatProgressRes = await axios.post(
      `${API_BASE}/projects/${createdProjectId}/copilot/chat`,
      { message: 'Dự án còn bao nhiêu task chưa xong?' },
      { headers: { Authorization: `Bearer ${tokenA}` } }
    );
    const progressData = chatProgressRes.data.data;
    assert(
      chatProgressRes.status === 200 &&
        progressData.reply &&
        progressData.contextStats.totalIssues === 3 &&
        progressData.contextStats.remainingIssues === 2,
      `Chat hỏi tiến độ trả về số liệu thật chính xác (3 tổng, 2 chưa xong, source=${progressData.executionSource})`
    );

    const chatTeamRes = await axios.post(
      `${API_BASE}/projects/${createdProjectId}/copilot/chat`,
      { message: 'Ai đang rảnh nhất để nhận thêm task?' },
      { headers: { Authorization: `Bearer ${tokenA}` } }
    );
    assert(
      chatTeamRes.status === 200 &&
        chatTeamRes.data.data.reply.includes('Trần Minh Thắng'),
      'Chat hỏi nhân sự nhận diện đúng thành viên rảnh nhất (Trần Minh Thắng - 0 task đang mở)'
    );

    const chatDraftRes = await axios.post(
      `${API_BASE}/projects/${createdProjectId}/copilot/chat`,
      {
        message: 'Kiểm tra bản nháp hiện tại có story nào thiếu task không?',
        activeDraft: [
          {
            title: 'Epic Bảo mật',
            stories: [
              { title: 'Đăng nhập 2FA', tasks: [] },
              { title: 'Đổi mật khẩu', tasks: [{ title: 'API đổi mật khẩu' }] },
            ],
          },
        ],
      },
      { headers: { Authorization: `Bearer ${tokenA}` } }
    );
    assert(
      chatDraftRes.status === 200 &&
        chatDraftRes.data.data.reply.includes('Đăng nhập 2FA'),
      'Chat kiểm tra Bản nháp AI phát hiện chính xác Story thiếu Task ("Đăng nhập 2FA")'
    );

    // ── 8. Kiểm tra lưu & xóa lịch sử hội thoại trong PostgreSQL ──
    const histRes = await axios.get(`${API_BASE}/projects/${createdProjectId}/copilot/history`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert(
      histRes.status === 200 && histRes.data.data.messages.length === 6,
      `Lịch sử hội thoại được lưu đầy đủ vào PostgreSQL (${histRes.data.data.messages.length}/6 tin nhắn)`
    );

    const clearRes = await axios.delete(`${API_BASE}/projects/${createdProjectId}/copilot/history`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert(
      clearRes.status === 200 && clearRes.data.deletedCount === 6,
      `Xóa lịch sử hội thoại thành công (đã xóa ${clearRes.data.deletedCount} tin nhắn)`
    );

    const remainingMsgs = await CopilotModel.findByProjectAndUser(createdProjectId, createdUserAId);
    assert(remainingMsgs.length === 0, 'Xác nhận DB đã trống hoàn toàn sau khi xóa lịch sử');
  } catch (err) {
    console.error('💥 Lỗi không mong muốn khi chạy test Flow 15:', err);
  } finally {
    // Dọn sạch dữ liệu kiểm thử
    for (const k of createdIssueKeys) {
      await JiraIssueModel.deleteByKey(k).catch(() => {});
    }
    if (createdProjectId && createdUserAId) {
      await ProjectModel.delete(createdProjectId, createdUserAId).catch(() => {});
    }
    if (createdUserAId) {
      await db.query('DELETE FROM users WHERE id = $1', [createdUserAId]).catch(() => {});
    }
    if (createdUserBId) {
      await db.query('DELETE FROM users WHERE id = $1', [createdUserBId]).catch(() => {});
    }
    if (testServer) {
      await new Promise((r) => testServer.close(r));
    }
    await db.pool.end();

    console.log('\n================================================================');
    console.log(`🏁 KẾT QUẢ TEST FLOW 15: ${passed}/${total} PASS`);
    console.log('================================================================');
    process.exit(passed === total ? 0 : 1);
  }
}

runTests();
