import { useState, useEffect } from 'react';
import { X, FolderPlus, Edit3, AlertCircle } from 'lucide-react';

export const ProjectModal = ({ isOpen, onClose, onSubmit, initialData = null, isSubmitting = false }) => {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [projectKey, setProjectKey] = useState('');
  const [error, setError] = useState('');
  const [prevProps, setPrevProps] = useState({ isOpen: false, initialData: null });
  const isEdit = Boolean(initialData);

  if (prevProps.isOpen !== isOpen || prevProps.initialData !== initialData) {
    setPrevProps({ isOpen, initialData });
    if (initialData) {
      setName(initialData.name || '');
      setDescription(initialData.description || '');
      setProjectKey(initialData.project_key || '');
    } else {
      setName('');
      setDescription('');
      setProjectKey('');
    }
    setError('');
  }

  useEffect(() => {
    if (!isOpen || isSubmitting) return;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isSubmitting, onClose]);

  if (!isOpen) return null;

  const getCounterClass = (length, limit) => {
    if (length > limit) return 'char-counter char-counter--limit';
    if (length >= Math.floor(limit * 0.85)) return 'char-counter char-counter--warn';
    return 'char-counter';
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('Tên dự án không được để trống.');
      return;
    }

    if (trimmedName.length > 150) {
      setError('Tên dự án không được vượt quá 150 ký tự.');
      return;
    }

    try {
      await onSubmit({
        name: trimmedName,
        description: description.trim() || '',
        projectKey: projectKey.trim().toUpperCase() || undefined,
      });
      onClose();
    } catch (err) {
      const msg = err?.response?.data?.message || err?.message || 'Có lỗi xảy ra khi lưu dự án.';
      setError(msg);
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="modal-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="project-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div className="modal-title-group">
            <div className="modal-icon-badge">
              {isEdit ? <Edit3 size={18} /> : <FolderPlus size={18} />}
            </div>
            <div>
              <h3 id="project-modal-title">{isEdit ? 'Chỉnh sửa dự án' : 'Tạo dự án mới'}</h3>
              <p className="modal-subtitle">
                {isEdit
                  ? 'Cập nhật thông tin không gian làm việc của dự án'
                  : 'Khởi tạo không gian quản lý yêu cầu & đồng bộ Jira'}
              </p>
            </div>
          </div>
          <button
            type="button"
            className="modal-close-btn"
            onClick={onClose}
            aria-label="Đóng"
            disabled={isSubmitting}
          >
            <X size={18} />
          </button>
        </div>

        {error && (
          <div className="alert alert-error modal-alert">
            <AlertCircle size={16} className="alert-icon" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="modal-form">
          <div className="form-group">
            <label htmlFor="project-name">
              Tên dự án <span className="text-danger">*</span>
            </label>
            <input
              id="project-name"
              type="text"
              className="form-control"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="ví dụ: Restaurant Booking App, E-commerce Website..."
              disabled={isSubmitting}
              autoFocus
              required
            />
            <div className="modal-field-meta">
              <span className="form-hint">Tối đa 150 ký tự</span>
              <span className={getCounterClass(name.length, 150)}>{name.length}/150</span>
            </div>
          </div>

          <div className="form-group">
            <label htmlFor="project-key">
              Mã dự án Jira (Project Key)
            </label>
            <input
              id="project-key"
              type="text"
              className="form-control"
              value={projectKey}
              onChange={(e) => setProjectKey(e.target.value.toUpperCase())}
              placeholder="ví dụ: SCRUM, KAN, PROJ..."
              disabled={isSubmitting}
              maxLength={10}
            />
            <div className="modal-field-meta">
              <span className="form-hint">Mã dự án tương ứng trên Jira Cloud (tùy chọn)</span>
              <span className={getCounterClass(projectKey.length, 10)}>{projectKey.length}/10</span>
            </div>
          </div>

          <div className="form-group">
            <label htmlFor="project-desc">Mô tả dự án</label>
            <textarea
              id="project-desc"
              className="form-control textarea"
              rows={4}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Mô tả mục tiêu, đối tượng sử dụng hoặc bối cảnh của phần mềm..."
              disabled={isSubmitting}
            />
            <div className="modal-field-meta">
              <span className="form-hint">Tùy chọn, tối đa 2000 ký tự</span>
              <span className={getCounterClass(description.length, 2000)}>
                {description.length}/2000
              </span>
            </div>
          </div>

          <div className="modal-footer">
            <button
              type="button"
              className="btn btn-outline"
              onClick={onClose}
              disabled={isSubmitting}
            >
              Hủy
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={isSubmitting}
              id="project-submit-btn"
            >
              {isSubmitting ? (
                <span className="btn-loading-content">
                  <span className="btn-spinner"></span>
                  <span>Đang lưu...</span>
                </span>
              ) : (
                <span>{isEdit ? 'Cập nhật dự án' : 'Tạo dự án'}</span>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default ProjectModal;
