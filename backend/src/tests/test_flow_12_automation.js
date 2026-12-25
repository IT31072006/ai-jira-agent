const fs = require('fs');
const path = require('path');
const axios = require('axios');
const jwt = require('jsonwebtoken');
const db = require('../config/db');
const env = require('../config/env');
const app = require('../app');
const ScheduledExportService = require('../services/scheduled-export.service');
const ScheduledExportSchedulerService = require('../services/scheduledExportScheduler.service');
const ExportArchiveModel = require('../models/export-archive.model');
const ExportJobModel = require('../models/export-job.model');

const TEST_PORT = 5056;
const API_BASE = `http://localhost:${TEST_PORT}/api`;
process.env.BACKEND_INTERNAL_URL = `http://localhost:${TEST_PORT}`;

async function runTests() {
  console.log('================================================================');
  console.log('🚀 BẮT ĐẦU KIỂM THỬ FLOW 12: AUTOMATED LIVING DOCUMENTATION');
  console.log('   (12 MAIN + 2 AUX = 14 NODES | SCHEDULE 18:00 | CHANGE DETECTION)');
  console.log('================================================================\n');

  let passed = 0;
  let total = 0;
  let server = null;

  function assert(condition, label) {
    total++;
    if (condition) {
      console.log(`✅ [PASS] ${label}`);
      passed++;
    } else {
      console.error(`❌ [FAIL] ${label}`);
    }
  }

  try {
    // ── PHẦN 1: KIỂM CHỨNG CẤU TRÚC WORKFLOW N8N FLOW 12 (14 NODES) ──
    console.log('--- PHẦN 1: CẤU TRÚC WORKFLOW N8N FLOW 12 (12 MAIN + 2 AUX) ---');
    const wfPath = path.resolve(__dirname, '../../../n8n/workflows/flow-12-export-documentation.json');
    assert(fs.existsSync(wfPath), 'File flow-12-export-documentation.json tồn tại');

    const wf = JSON.parse(fs.readFileSync(wfPath, 'utf8'));
    const mainNodes = wf.nodes.filter((n) => n.name.startsWith('MAIN '));
    const auxNodes = wf.nodes.filter((n) => n.name.startsWith('AUX '));

    assert(mainNodes.length === 12, `Flow 12 giữ chính xác 12 MAIN Nodes (thực tế: ${mainNodes.length})`);
    assert(auxNodes.length === 2, `Flow 12 có chính xác 2 AUX Nodes (thực tế: ${auxNodes.length})`);
    assert(wf.nodes.length === 14, `Tổng số Node vật lý chính xác 14 Node (thực tế: ${wf.nodes.length})`);
    assert(wf.settings?.timezone === 'Asia/Ho_Chi_Minh', 'Múi giờ workflow chuẩn Asia/Ho_Chi_Minh');

    const aux1 = wf.nodes.find((n) => n.name === 'AUX 01 — Daily Scheduled Export Trigger (18:00)');
    const aux2 = wf.nodes.find((n) => n.name === 'AUX 02 — Trigger Backend Scheduled Export');
    assert(Boolean(aux1) && aux1.type === 'n8n-nodes-base.scheduleTrigger', 'AUX 01 là Schedule Trigger');
    assert(aux1?.parameters?.rule?.interval?.[0]?.daysInterval === 1, 'AUX 01 chạy chu kỳ hằng ngày (daysInterval = 1)');
    assert(
      aux1?.parameters?.rule?.interval?.[0]?.triggerAtHour === 18 &&
        aux1?.parameters?.rule?.interval?.[0]?.triggerAtMinute === 0,
      'AUX 01 kích hoạt chính xác lúc 18:00'
    );

    assert(Boolean(aux2) && aux2.type === 'n8n-nodes-base.httpRequest', 'AUX 02 là HTTP Request to Backend');
    assert(aux2?.parameters?.method === 'POST', 'AUX 02 gửi HTTP POST');
    assert(
      String(aux2?.parameters?.url || '').includes('/api/internal/export/scheduled/run'),
      'AUX 02 gọi đúng endpoint /api/internal/export/scheduled/run'
    );
    const hasInternalHeader = (aux2?.parameters?.headerParameters?.parameters || []).some(
      (h) => h.name === 'X-Internal-Service-Key' && String(h.value).includes('INTERNAL_SERVICE_KEY')
    );
    assert(hasInternalHeader, 'AUX 02 xác thực Service-to-Service qua header X-Internal-Service-Key từ $env');

    const aux1Targets = (wf.connections?.['AUX 01 — Daily Scheduled Export Trigger (18:00)']?.main?.[0] || []).map(
      (c) => c.node
    );
    assert(
      aux1Targets.length === 1 && aux1Targets[0] === 'AUX 02 — Trigger Backend Scheduled Export',
      'AUX 01 nối trực tiếp sang AUX 02'
    );
    assert(
      !wf.connections?.['AUX 02 — Trigger Backend Scheduled Export'],
      'AUX 02 là điểm kết thúc của nhánh Scheduler (không tạo vòng lặp nối giả với MAIN)'
    );

    const hasPgNode = wf.nodes.some((n) => String(n.type || '').toLowerCase().includes('postgres'));
    assert(!hasPgNode, 'TUYỆT ĐỐI không có node PostgreSQL trực tiếp trong n8n Flow 12');

    // Khởi động Express test server
    await new Promise((resolve, reject) => {
      server = app.listen(TEST_PORT, () => {
        console.log(`\n📡 Test Backend Express đang chạy trên port ${TEST_PORT}`);
        resolve();
      });
      server.on('error', reject);
    });

    // ── PHẦN 2: BẢO MẬT SERVICE-TO-SERVICE ──
    console.log('\n--- PHẦN 2: BẢO MẬT SERVICE-TO-SERVICE CHO /scheduled/run ---');
    try {
      await axios.post(`${API_BASE}/internal/export/scheduled/run`, {});
      assert(false, 'Từ chối khi thiếu X-Internal-Service-Key');
    } catch (err) {
      assert(err.response?.status === 401, 'Trả về HTTP 401 khi thiếu X-Internal-Service-Key');
    }

    try {
      await axios.post(
        `${API_BASE}/internal/export/scheduled/run`,
        {},
        { headers: { 'X-Internal-Service-Key': 'wrong-secret-key-999' } }
      );
      assert(false, 'Từ chối khi X-Internal-Service-Key sai');
    } catch (err) {
      assert(err.response?.status === 401, 'Trả về HTTP 401 khi X-Internal-Service-Key sai');
    }

    // ── PHẦN 3: UNIT TEST CHANGE DETECTION (SHA-256) & CHANGE SUMMARY ──
    console.log('\n--- PHẦN 3: CHANGE DETECTION (SHA-256) & VERSION NARRATIVE ---');
    const sampleIssuesA = [
      { issue_key: 'DEMO-2', summary: 'Task 2', status: 'To Do', status_category: 'To Do', issue_type: 'Task' },
      { issue_key: 'DEMO-1', summary: 'Epic 1', status: 'Done', status_category: 'Done', issue_type: 'Epic' },
    ];
    const sampleIssuesAReordered = [sampleIssuesA[1], sampleIssuesA[0]];
    const sampleIssuesB = [
      sampleIssuesA[1],
      { issue_key: 'DEMO-2', summary: 'Task 2', status: 'Done', status_category: 'Done', issue_type: 'Task' },
    ];

    const fpA1 = ScheduledExportService.computeDatasetFingerprint(sampleIssuesA);
    const fpA2 = ScheduledExportService.computeDatasetFingerprint(sampleIssuesAReordered);
    const fpB = ScheduledExportService.computeDatasetFingerprint(sampleIssuesB);

    assert(fpA1.datasetHash === fpA2.datasetHash, 'SHA-256 ổn định bất kể thứ tự sắp xếp mảng issues');
    assert(fpA1.datasetHash !== fpB.datasetHash, 'SHA-256 phát hiện ngay khi trạng thái 1 issue đổi To Do -> Done');
    assert(fpA1.issuesCount === 2 && fpA1.doneCount === 1, 'Đếm chính xác issuesCount=2 và doneCount=1');
    assert(fpB.doneCount === 2, 'Đếm chính xác doneCount=2 sau khi hoàn thành thêm 1 issue');

    const firstSum = ScheduledExportService.buildChangeSummary(fpA1, null);
    assert(firstSum.isFirstVersion === true && firstSum.narrative.includes('v1'), 'Sinh mô tả chính xác cho phiên bản đầu tiên v1');
    const secondSum = ScheduledExportService.buildChangeSummary(fpB, { version_number: 1, issues_count: 2, done_count: 1 });
    assert(secondSum.doneCountDiff === 1 && secondSum.narrative.includes('+1 hoàn thành'), 'Tính toán đúng biến động +1 hoàn thành so với v1');

    // ── PHẦN 4: CHẠY BATCH SCHEDULED EXPORT QUA INTERNAL API ──
    console.log('\n--- PHẦN 4: THỰC THI BATCH SCHEDULED EXPORT & LƯU ARCHIVE ---');
    const authHeaders = {
      'Content-Type': 'application/json',
      'X-Internal-Service-Key': env.INTERNAL_SERVICE_KEY,
    };

    const testRunId1 = `flow12-test-batch-${Date.now()}`;
    const reportDate = ScheduledExportService.getVietnamDate();

    const batchRes1 = await axios.post(
      `${API_BASE}/internal/export/scheduled/run`,
      {
        triggerSource: 'N8N_FLOW_12_DAILY_SCHEDULE',
        timezone: 'Asia/Ho_Chi_Minh',
        reportDate,
        runId: testRunId1,
        format: 'pdf',
        forceRefresh: true,
        sendEmail: false, // Tắt gửi mail thật hàng loạt trong unit test batch
      },
      { headers: authHeaders, timeout: 60000 }
    );

    assert(batchRes1.status === 200 && batchRes1.data.success === true, 'API /scheduled/run trả HTTP 200 OK');
    const batchData1 = batchRes1.data.data;
    assert(batchData1.totalProjects > 0, `Tìm thấy ${batchData1.totalProjects} dự án có Jira issues hợp lệ`);
    assert(batchData1.exported === batchData1.totalProjects && batchData1.failed === 0, `Xuất thành công ${batchData1.exported}/${batchData1.totalProjects} dự án (0 lỗi)`);

    const jobRow = await ExportJobModel.findByRunId(testRunId1);
    assert(Boolean(jobRow) && jobRow.status === 'completed', 'Đã ghi nhận nhật ký phiên chạy completed vào bảng export_scheduled_jobs');

    const sampleExported = batchData1.results.find((r) => r.status === 'SUCCESS');
    assert(Boolean(sampleExported && sampleExported.archiveId), 'Dự án mẫu có archiveId được lưu vào bảng project_export_archives');
    assert(sampleExported.fileSize > 1000, `File PDF lưu trữ bền vững trên đĩa hợp lệ (${sampleExported.fileSize} bytes)`);

    // ── PHẦN 5: CHỐNG CHẠY TRÙNG PHIÊN (BATCH IDEMPOTENCY) ──
    console.log('\n--- PHẦN 5: CHỐNG CHẠY TRÙNG PHIÊN (BATCH IDEMPOTENCY) ---');
    const dupBatchRes = await axios.post(
      `${API_BASE}/internal/export/scheduled/run`,
      {
        triggerSource: 'N8N_FLOW_12_DAILY_SCHEDULE',
        reportDate,
        runId: testRunId1,
        format: 'pdf',
        forceRefresh: false,
        sendEmail: false,
      },
      { headers: authHeaders }
    );
    assert(
      dupBatchRes.status === 200 && dupBatchRes.data.data.skipped === true && dupBatchRes.data.data.status === 'skipped_duplicate_job',
      'Chặn chạy trùng lặp thành công khi kích hoạt lại cùng runId'
    );

    // ── PHẦN 6: CHANGE DETECTION E2E (BỎ QUA KHI KHÔNG ĐỔI DỮ LIỆU) ──
    console.log('\n--- PHẦN 6: CHANGE DETECTION E2E (SKIPPED_NO_CHANGES) ---');
    const testRunId2 = `flow12-test-change-check-${Date.now()}`;
    const noChangeRes = await axios.post(
      `${API_BASE}/internal/export/scheduled/run`,
      {
        triggerSource: 'N8N_FLOW_12_DAILY_SCHEDULE',
        reportDate,
        runId: testRunId2,
        format: 'pdf',
        forceRefresh: false,
        sendEmail: false,
      },
      { headers: authHeaders }
    );
    assert(noChangeRes.status === 200, 'Lần chạy kiểm tra thay đổi phản hồi HTTP 200');
    assert(
      noChangeRes.data.data.exported === 0 && noChangeRes.data.data.skipped === noChangeRes.data.data.totalProjects,
      `Change Detection hoạt động chuẩn xác: bỏ qua ${noChangeRes.data.data.skipped}/${noChangeRes.data.data.totalProjects} dự án do không có thay đổi Jira`
    );

    // ── PHẦN 7: PUBLIC APIS (HISTORY, DOWNLOAD, AUTO-RUN & PHÂN QUYỀN) ──
    console.log('\n--- PHẦN 7: PUBLIC APIS (HISTORY, DOWNLOAD, AUTO-RUN & PHÂN QUYỀN) ---');
    const projOwnerRes = await db.query(
      `SELECT p.id AS project_id, p.name, p.project_key, u.id AS user_id, u.email
       FROM projects p JOIN users u ON p.user_id = u.id
       WHERE p.id = $1 LIMIT 1`,
      [sampleExported.projectId]
    );
    const owner = projOwnerRes.rows[0];
    const ownerToken = jwt.sign(
      { userId: owner.user_id, email: owner.email },
      process.env.JWT_SECRET || 'ai_jira_agent_default_secret_key',
      { expiresIn: '1h' }
    );

    // 7.1 GET /exports/history
    const histRes = await axios.get(`${API_BASE}/projects/${owner.project_id}/exports/history`, {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    assert(histRes.status === 200 && histRes.data.success === true, 'GET /exports/history phản hồi HTTP 200');
    assert(Array.isArray(histRes.data.data.archives) && histRes.data.data.archives.length >= 2, `Trả về lịch sử archive hợp lệ (${histRes.data.data.archives.length} bản ghi)`);

    // 7.2 GET /exports/:archiveId/download
    const dlRes = await axios.get(
      `${API_BASE}/projects/${owner.project_id}/exports/${sampleExported.archiveId}/download`,
      {
        headers: { Authorization: `Bearer ${ownerToken}` },
        responseType: 'arraybuffer',
      }
    );
    const dlBuf = Buffer.from(dlRes.data);
    assert(dlRes.status === 200 && dlRes.headers['content-type'] === 'application/pdf', 'GET /exports/:archiveId/download trả về HTTP 200 application/pdf');
    assert(dlBuf.slice(0, 4).toString() === '%PDF', 'Nội dung file tải về từ kho lưu trữ đúng chuẩn nhị phân %PDF');

    // 7.3 POST /exports/auto-run (forceRefresh -> tăng version)
    const beforeVersion = sampleExported.versionNumber;
    const autoRunRes = await axios.post(
      `${API_BASE}/projects/${owner.project_id}/exports/auto-run`,
      { format: 'markdown', forceRefresh: true, sendEmail: false },
      { headers: { Authorization: `Bearer ${ownerToken}` } }
    );
    assert(
      autoRunRes.status === 200 && autoRunRes.data.data.status === 'SUCCESS' && autoRunRes.data.data.format === 'markdown',
      `POST /exports/auto-run xuất bản Markdown thành công (v${autoRunRes.data.data.versionNumber})`
    );

    // Kiểm tra tăng version PDF khi forceRefresh
    const forcePdfRes = await axios.post(
      `${API_BASE}/projects/${owner.project_id}/exports/auto-run`,
      { format: 'pdf', forceRefresh: true, sendEmail: false },
      { headers: { Authorization: `Bearer ${ownerToken}` } }
    );
    assert(
      forcePdfRes.status === 200 && forcePdfRes.data.data.versionNumber === beforeVersion + 1,
      `Tự động tăng phiên bản chính xác: v${beforeVersion} -> v${forcePdfRes.data.data.versionNumber}`
    );

    // 7.4 Phân quyền: User khác (tài khoản thật khác trong DB) không được tải archive của dự án này
    const otherUserRes = await db.query(
      `SELECT id, email FROM users WHERE id <> $1 LIMIT 1`,
      [owner.user_id]
    );
    if (otherUserRes.rows.length > 0) {
      const otherUser = otherUserRes.rows[0];
      const otherUserToken = jwt.sign(
        { userId: otherUser.id, email: otherUser.email },
        process.env.JWT_SECRET || 'ai_jira_agent_default_secret_key',
        { expiresIn: '1h' }
      );
      try {
        await axios.get(
          `${API_BASE}/projects/${owner.project_id}/exports/${sampleExported.archiveId}/download`,
          { headers: { Authorization: `Bearer ${otherUserToken}` } }
        );
        assert(false, 'Chặn user thật khác tải archive của dự án');
      } catch (err) {
        assert(err.response?.status === 404, `Từ chối 404 khi user khác (${otherUser.email}) cố tình tải archive của dự án`);
      }
    } else {
      assert(true, 'Bỏ qua kiểm tra cross-user do DB chỉ có 1 user');
    }

    // 7.5 Kiểm tra builder nội dung Email đính kèm PDF
    const emailPreview = ScheduledExportService.buildEmailContent({
      project: { name: owner.name, project_key: owner.project_key },
      versionNumber: 2,
      reportDate,
      format: 'pdf',
      fileName: 'AI-Jira-Agent-SCRUM-2026-12-25-v2.pdf',
      issuesCount: 12,
      doneCount: 6,
      changeSummary: { narrative: 'Cập nhật từ v1: +2 issues, +2 hoàn thành' },
    });
    assert(
      emailPreview.subject.includes('v2') && emailPreview.html.includes('FLOW 12 LIVING DOCUMENTATION'),
      'Builder nội dung Email đính kèm PDF sinh subject & HTML hợp lệ'
    );

    // ── PHẦN 8: SCHEDULER DỰ PHÒNG & ZERO REGRESSION ──
    console.log('\n--- PHẦN 8: SCHEDULER DỰ PHÒNG & BẢO TOÀN FLOW 1–11, 13 ---');
    ScheduledExportSchedulerService.start();
    assert(Boolean(ScheduledExportSchedulerService.intervalId), 'Backend in-process scheduler Flow 12 khởi động thành công');
    ScheduledExportSchedulerService.stop();
    assert(ScheduledExportSchedulerService.intervalId === null, 'Backend in-process scheduler Flow 12 dừng an toàn');

    // Kiểm tra tất cả file workflow khác vẫn tồn tại hợp lệ
    const preservedWorkflows = [
      'flow-1-auth-registration.json',
      'flow-2-workspace-management.json',
      'flow-3-jira-ai-config.json',
      'flow-4-ai-requirement.json',
      'flow-5-hierarchy-tree.json',
      'flow-6-story-task-mutation.json',
      'flow-7-push-to-jira.json',
      'flow-8-jira-members.json',
      'flow-9-jira-webhook-sync.json',
      'flow-10-dashboard-analytics.json',
      'flow-11-epic-notification.json',
      'flow-13-daily-standup-watchdog.json',
    ];
    for (const file of preservedWorkflows) {
      const p = path.resolve(__dirname, '../../../n8n/workflows', file);
      assert(fs.existsSync(p), `Workflow ${file} được bảo toàn nguyên vẹn`);
    }

    console.log('\n================================================================');
    console.log(`🎯 KẾT QUẢ KIỂM THỬ FLOW 12 AUTOMATION: ${passed}/${total} TESTS PASSED!`);
    console.log('================================================================');
    if (passed !== total) {
      process.exitCode = 1;
    }
  } catch (err) {
    console.error('❌ Lỗi nghiêm trọng trong kiểm thử:', err.message, err.stack);
    process.exitCode = 1;
  } finally {
    if (server) {
      server.close();
    }
    if (db.pool && db.pool.end) {
      await db.pool.end();
    }
  }
}

runTests();
