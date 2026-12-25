import { useState, useEffect, useCallback } from 'react';
import { exportApi, downloadBlob } from '../../api/exportApi';
import {
  Clock,
  Download,
  RefreshCw,
  Play,
  Sparkles,
  FileText,
  FileCode,
  Mail,
  CheckCircle2,
  AlertCircle,
  Info,
  Loader2,
  History,
} from 'lucide-react';

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

function formatTimestamp(isoString) {
  if (!isoString) return '—';
  const date = new Date(isoString);
  return date.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatTriggerLabel(source) {
  if (source === 'N8N_FLOW_12_DAILY_SCHEDULE') return 'n8n 18:00';
  if (source === 'BACKEND_INPROCESS_CRON_1800') return 'Cron 18:00';
  return 'Chạy thủ công';
}

export const ExportArchiveSection = ({ project }) => {
  const [archives, setArchives] = useState([]);
  const [loading, setLoading] = useState(true);
  const [runningMode, setRunningMode] = useState(''); // '' | 'smart' | 'force'
  const [downloadingId, setDownloadingId] = useState(null);
  const [format, setFormat] = useState('pdf');
  const [sendEmail, setSendEmail] = useState(true);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState(null); // { type: 'success' | 'info', message: string }

  const projectId = project?.id;

  useEffect(() => {
    if (!projectId) return;
    let isMounted = true;

    exportApi
      .getExportHistory(projectId, 20)
      .then((res) => {
        if (isMounted) {
          setArchives(res?.data?.archives || []);
          setError('');
        }
      })
      .catch((err) => {
        if (isMounted) {
          setError(
            err?.response?.data?.message || 'Không thể tải lịch sử lưu trữ tài liệu tự động.'
          );
        }
      })
      .finally(() => {
        if (isMounted) {
          setLoading(false);
        }
      });

    return () => {
      isMounted = false;
    };
  }, [projectId]);

  const reloadHistory = useCallback(async () => {
    if (!projectId) return;
    setLoading(true);
    setError('');
    try {
      const res = await exportApi.getExportHistory(projectId, 20);
      setArchives(res?.data?.archives || []);
    } catch (err) {
      setError(
        err?.response?.data?.message || 'Không thể tải lịch sử lưu trữ tài liệu tự động.'
      );
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  const handleRunAutoExport = async (forceRefresh = false) => {
    if (!projectId) return;
    setRunningMode(forceRefresh ? 'force' : 'smart');
    setError('');
    setFeedback(null);

    try {
      const res = await exportApi.triggerAutoExport(projectId, {
        format,
        forceRefresh,
        sendEmail,
      });

      const resultData = res?.data;
      if (resultData?.skipped) {
        setFeedback({
          type: 'info',
          message:
            resultData.message ||
            'Không phát hiện thay đổi dữ liệu Jira so với phiên bản gần nhất (đã bỏ qua xuất trùng).',
        });
      } else {
        const emailNote =
          resultData?.emailDeliveryStatus === 'SENT'
            ? ` và đã gửi đính kèm tới ${resultData.recipientEmail}`
            : '';
        setFeedback({
          type: 'success',
          message: `${res?.message || 'Đã tạo phiên bản tài liệu mới thành công'}${emailNote}.`,
        });
      }

      await reloadHistory();
    } catch (err) {
      setError(
        err?.response?.data?.message ||
          err?.message ||
          'Lỗi khi chạy xuất tài liệu tự động.'
      );
    } finally {
      setRunningMode('');
    }
  };

  const handleDownloadArchive = async (archive) => {
    if (!projectId || !archive?.id) return;
    setDownloadingId(archive.id);
    setError('');
    try {
      const result = await exportApi.downloadArchive(
        projectId,
        archive.id,
        archive.file_name || `AI-Jira-Agent-v${archive.version_number}.${archive.format === 'markdown' ? 'md' : 'pdf'}`
      );
      downloadBlob(result.blob, result.fileName);
    } catch (err) {
      setError(
        err?.response?.data?.message || 'Không thể tải file tài liệu lưu trữ này.'
      );
    } finally {
      setDownloadingId(null);
    }
  };

  if (!project) return null;

  return (
    <section className="card export-archive-card" id="export-archive-section">
      <div className="card-header export-archive-header">
        <div className="card-title-group">
          <History className="card-icon text-primary" size={20} />
          <div>
            <h3>Kho lưu trữ Tài liệu Tự động (Flow 12 — Living Documentation)</h3>
            <p className="export-archive-subtitle">
              n8n tự động kiểm tra thay đổi Jira lúc <strong>18:00 hằng ngày (Asia/Ho_Chi_Minh)</strong>, lưu phiên bản PDF/MD mới và gửi đính kèm qua Gmail.
            </p>
          </div>
        </div>

        <div className="export-archive-schedule-pill">
          <Clock size={14} />
          <span>Lịch tự động: 18:00 GMT+7</span>
        </div>
      </div>

      <div className="card-body">
        {/* Thanh điều khiển chạy thử & cấu hình nhanh */}
        <div className="export-archive-toolbar">
          <div className="export-archive-controls">
            <div className="export-archive-format-group" role="group" aria-label="Chọn định dạng xuất tự động">
              <button
                type="button"
                className={`btn btn-sm ${format === 'pdf' ? 'btn-primary' : 'btn-outline'}`}
                onClick={() => setFormat('pdf')}
                disabled={Boolean(runningMode)}
              >
                <FileText size={14} />
                <span>PDF</span>
              </button>
              <button
                type="button"
                className={`btn btn-sm ${format === 'markdown' ? 'btn-primary' : 'btn-outline'}`}
                onClick={() => setFormat('markdown')}
                disabled={Boolean(runningMode)}
              >
                <FileCode size={14} />
                <span>Markdown</span>
              </button>
            </div>

            <label className="export-archive-email-toggle" htmlFor="auto-export-email-check">
              <input
                id="auto-export-email-check"
                type="checkbox"
                checked={sendEmail}
                onChange={(e) => setSendEmail(e.target.checked)}
                disabled={Boolean(runningMode)}
              />
              <Mail size={14} />
              <span>Gửi đính kèm Gmail</span>
            </label>
          </div>

          <div className="export-archive-actions">
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => handleRunAutoExport(false)}
              disabled={Boolean(runningMode)}
              id="btn-run-auto-export-smart"
              title="Kiểm tra thay đổi bằng SHA-256; chỉ tạo phiên bản mới nếu Jira có thay đổi"
            >
              {runningMode === 'smart' ? (
                <Loader2 size={14} className="spinner-icon" />
              ) : (
                <Play size={14} />
              )}
              <span>{runningMode === 'smart' ? 'Đang kiểm tra...' : 'Kiểm tra & Xuất tự động'}</span>
            </button>

            <button
              type="button"
              className="btn btn-sm btn-outline"
              onClick={() => handleRunAutoExport(true)}
              disabled={Boolean(runningMode)}
              id="btn-run-auto-export-force"
              title="Bỏ qua kiểm tra trùng lặp để ép sinh phiên bản mới ngay lập tức"
            >
              {runningMode === 'force' ? (
                <Loader2 size={14} className="spinner-icon" />
              ) : (
                <Sparkles size={14} />
              )}
              <span>{runningMode === 'force' ? 'Đang xuất...' : 'Ép xuất bản mới'}</span>
            </button>

            <button
              type="button"
              className="btn btn-sm btn-outline"
              onClick={reloadHistory}
              disabled={loading || Boolean(runningMode)}
              aria-label="Làm mới danh sách"
              title="Làm mới danh sách lưu trữ"
            >
              <RefreshCw size={14} className={loading ? 'spinner-icon' : ''} />
            </button>
          </div>
        </div>

        {/* Thông báo kết quả / lỗi */}
        {error && (
          <div className="alert alert-error export-archive-alert">
            <AlertCircle size={16} className="alert-icon" />
            <span>{error}</span>
          </div>
        )}

        {feedback && (
          <div
            className={`alert ${
              feedback.type === 'success' ? 'alert-success' : 'export-archive-info-alert'
            } export-archive-alert`}
          >
            {feedback.type === 'success' ? (
              <CheckCircle2 size={16} className="alert-icon" />
            ) : (
              <Info size={16} className="alert-icon" />
            )}
            <span>{feedback.message}</span>
          </div>
        )}

        {/* Danh sách lịch sử phiên bản */}
        {loading ? (
          <div className="export-archive-empty">
            <Loader2 size={24} className="spinner-icon text-primary" />
            <p>Đang tải kho lưu trữ tài liệu tự động...</p>
          </div>
        ) : archives.length === 0 ? (
          <div className="export-archive-empty">
            <Clock size={30} className="export-archive-empty-icon" />
            <h4>Chưa có phiên bản tài liệu tự động nào</h4>
            <p>
              Flow 12 sẽ tự động kiểm tra thay đổi và xuất tài liệu vào <strong>18:00 hằng ngày</strong>. Bạn cũng có thể bấm <strong>Kiểm tra & Xuất tự động</strong> ngay bây giờ để tạo phiên bản đầu tiên (v1).
            </p>
          </div>
        ) : (
          <div className="export-archive-table-wrap">
            <table className="export-archive-table">
              <thead>
                <tr>
                  <th>Phiên bản</th>
                  <th>Thời điểm</th>
                  <th>Định dạng</th>
                  <th>Thay đổi & Nội dung</th>
                  <th>Trạng thái</th>
                  <th>Email</th>
                  <th className="text-right">Tải file</th>
                </tr>
              </thead>
              <tbody>
                {archives.map((item) => {
                  const isSuccess = item.execution_status === 'SUCCESS';
                  const isSkipped = item.execution_status === 'SKIPPED_NO_CHANGES';
                  const changeNarrative =
                    item.change_summary?.narrative ||
                    item.error_message ||
                    `${item.issues_count} issues (${item.done_count} Done)`;

                  return (
                    <tr key={item.id}>
                      <td>
                        <div className="export-version-cell">
                          <span className="export-version-badge">
                            {item.version_number > 0 ? `v${item.version_number}` : '—'}
                          </span>
                          <span className="export-trigger-tag">
                            {formatTriggerLabel(item.trigger_source)}
                          </span>
                        </div>
                      </td>
                      <td className="export-date-cell">
                        <div>{item.report_date}</div>
                        <small>{formatTimestamp(item.created_at)}</small>
                      </td>
                      <td>
                        <span className={`export-format-pill export-format-pill--${item.format}`}>
                          {item.format === 'markdown' ? 'MD' : 'PDF'}
                        </span>
                        {item.file_size > 0 && (
                          <div className="export-size-text">{formatBytes(item.file_size)}</div>
                        )}
                      </td>
                      <td className="export-narrative-cell">
                        <div className="export-narrative-text">{changeNarrative}</div>
                        {item.file_name && isSuccess && (
                          <code className="export-archive-filename">{item.file_name}</code>
                        )}
                      </td>
                      <td>
                        {isSuccess ? (
                          <span className="badge badge-success">Đã xuất</span>
                        ) : isSkipped ? (
                          <span className="export-status-pill export-status-pill--skipped">
                            Không đổi
                          </span>
                        ) : (
                          <span className="export-status-pill export-status-pill--failed">
                            Lỗi
                          </span>
                        )}
                      </td>
                      <td>
                        {item.email_delivery_status === 'SENT' ? (
                          <span
                            className="export-email-pill export-email-pill--sent"
                            title={item.recipient_email || ''}
                          >
                            Đã gửi
                          </span>
                        ) : item.email_delivery_status === 'FAILED' ? (
                          <span
                            className="export-email-pill export-email-pill--failed"
                            title={item.error_message || ''}
                          >
                            Lỗi gửi
                          </span>
                        ) : (
                          <span className="export-email-pill export-email-pill--skipped">
                            Bỏ qua
                          </span>
                        )}
                      </td>
                      <td className="text-right">
                        {isSuccess ? (
                          <button
                            type="button"
                            className="btn btn-sm btn-outline"
                            onClick={() => handleDownloadArchive(item)}
                            disabled={downloadingId === item.id}
                            title={`Tải xuống ${item.file_name}`}
                          >
                            {downloadingId === item.id ? (
                              <Loader2 size={13} className="spinner-icon" />
                            ) : (
                              <Download size={13} />
                            )}
                            <span>Tải</span>
                          </button>
                        ) : (
                          <span className="export-muted-dash">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
};

export default ExportArchiveSection;
