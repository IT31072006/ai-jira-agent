import { useState, useEffect } from 'react';
import { exportApi, downloadBlob } from '../../api/exportApi';
import {
  Download,
  FileText,
  FileCode,
  CheckCircle2,
  AlertCircle,
  X,
  Database,
  Layers,
  Loader2,
} from 'lucide-react';

export const ExportModal = ({
  isOpen,
  onClose,
  project,
  draftData = null,
}) => {
  const [format, setFormat] = useState('pdf');
  const [source, setSource] = useState(draftData && draftData.length > 0 ? 'draft' : 'jira');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  useEffect(() => {
    if (!isOpen || loading) return;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, loading, onClose]);

  if (!isOpen || !project) return null;

  const hasDraft = Boolean(draftData && draftData.length > 0);

  const handleExport = async () => {
    try {
      setLoading(true);
      setError('');
      setSuccessMsg('');

      const result = await exportApi.exportProject({
        projectId: project.id,
        format,
        source,
        draftData: source === 'draft' ? draftData : null,
      });

      // Tải file về máy
      downloadBlob(result.blob, result.fileName);

      setSuccessMsg(`Đã tải xuống thành công: ${result.fileName}`);
      setTimeout(() => {
        setSuccessMsg('');
        onClose();
      }, 2000);
    } catch (err) {
      console.error('Export error:', err);
      // Nếu response là blob nhưng chứa JSON error
      if (err?.response?.data instanceof Blob) {
        try {
          const text = await err.response.data.text();
          const json = JSON.parse(text);
          setError(json.message || 'Không thể xuất tài liệu.');
          return;
        } catch {
          // ignore
        }
      }
      setError(
        err?.response?.data?.message ||
          err?.message ||
          'Không thể xuất tài liệu. Vui lòng thử lại.'
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={loading ? undefined : onClose}>
      <div
        className="modal-dialog export-modal-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div className="modal-title-group">
            <div className="modal-icon-badge">
              <Download size={20} />
            </div>
            <div>
              <h3 id="export-modal-title">Xuất tài liệu dự án</h3>
              <p className="modal-subtitle">
                Xuất toàn bộ cây cấu trúc Epic → Story → Task theo chuẩn PDF hoặc Markdown
              </p>
            </div>
          </div>
          <button
            type="button"
            className="modal-close-btn"
            onClick={onClose}
            disabled={loading}
            aria-label="Đóng"
          >
            <X size={18} />
          </button>
        </div>

        <div className="export-modal-body">
          {error && (
            <div className="alert alert-error">
              <AlertCircle size={18} className="alert-icon" />
              <span>{error}</span>
            </div>
          )}

          {successMsg && (
            <div className="alert alert-success">
              <CheckCircle2 size={18} className="alert-icon" />
              <span>{successMsg}</span>
            </div>
          )}

          {/* Chọn định dạng tài liệu */}
          <div className="form-group export-modal-section">
            <label>1. Chọn định dạng xuất (Format)</label>
            <div className="export-option-grid">
              <button
                type="button"
                onClick={() => setFormat('pdf')}
                className={`export-option-card ${format === 'pdf' ? 'export-option-card--selected' : ''}`}
              >
                <div className="export-option-icon export-option-icon--pdf">
                  <FileText size={26} />
                </div>
                <div>
                  <div className="export-option-title">Tài liệu PDF (.pdf)</div>
                  <div className="export-option-desc">Hỗ trợ Unicode, phân trang, in ấn</div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setFormat('markdown')}
                className={`export-option-card ${format === 'markdown' ? 'export-option-card--selected' : ''}`}
              >
                <div className="export-option-icon export-option-icon--md">
                  <FileCode size={26} />
                </div>
                <div>
                  <div className="export-option-title">Markdown (.md)</div>
                  <div className="export-option-desc">Cấu trúc Heading, VS Code/GitHub</div>
                </div>
              </button>
            </div>
          </div>

          {/* Chọn nguồn dữ liệu */}
          <div className="form-group export-modal-section">
            <label>2. Chọn nguồn dữ liệu (Data Source)</label>
            <div className="export-option-grid">
              <button
                type="button"
                onClick={() => setSource('jira')}
                className={`export-option-card ${source === 'jira' ? 'export-option-card--selected' : ''}`}
              >
                <div className="export-option-icon export-option-icon--jira">
                  <Database size={24} />
                </div>
                <div>
                  <div className="export-option-title">Jira Issues</div>
                  <div className="export-option-desc">Đã đồng bộ từ Jira Cloud</div>
                </div>
              </button>

              <button
                type="button"
                disabled={!hasDraft}
                onClick={() => {
                  if (hasDraft) setSource('draft');
                }}
                className={`export-option-card ${
                  source === 'draft' ? 'export-option-card--selected' : ''
                } ${!hasDraft ? 'export-option-card--disabled' : ''}`}
              >
                <div className="export-option-icon export-option-icon--draft">
                  <Layers size={24} />
                </div>
                <div>
                  <div className="export-option-title">Bản nháp AI hiện tại</div>
                  <div className="export-option-desc">
                    {hasDraft ? `Đang có ${draftData.length} Epic nháp` : 'Chưa có bản nháp trên trang'}
                  </div>
                </div>
              </button>
            </div>
          </div>

          {/* Hộp tóm tắt thông tin */}
          <div className="export-summary-box">
            <div className="export-summary-row">
              <span className="export-summary-label">Dự án:</span>
              <span className="export-summary-value">{project.name}</span>
            </div>
            <div className="export-summary-row">
              <span className="export-summary-label">Mã dự án (Key):</span>
              <span className="export-summary-value">{project.project_key || 'KAN'}</span>
            </div>
            <div className="export-summary-row">
              <span className="export-summary-label">File dự kiến:</span>
              <code className="export-filename-code">
                AI-Jira-Agent-{(project.project_key || 'KAN').toUpperCase()}-
                {new Date().toISOString().slice(0, 10)}.{format === 'markdown' ? 'md' : 'pdf'}
              </code>
            </div>
          </div>
        </div>

        <div className="modal-footer export-modal-footer">
          <button
            type="button"
            className="btn btn-outline"
            onClick={onClose}
            disabled={loading}
          >
            Hủy
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleExport}
            disabled={loading}
            id="confirm-export-btn"
          >
            {loading ? (
              <>
                <Loader2 size={16} className="spinner-icon" />
                <span>Đang tạo tài liệu...</span>
              </>
            ) : (
              <>
                <Download size={16} />
                <span>Tải xuống ngay</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};

export default ExportModal;
