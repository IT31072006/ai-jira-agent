-- Migration 014: Bảng lưu trữ lịch sử xuất tài liệu tự động (Living Documentation Archives) và nhật ký phiên chạy (Export Scheduled Jobs)
-- Phục vụ Flow 12: Chế độ tự động xuất bản tài liệu PDF/Markdown theo lịch (18:00 Asia/Ho_Chi_Minh) & Phát hiện thay đổi (Change Detection)

CREATE TABLE IF NOT EXISTS project_export_archives (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    version_number INT NOT NULL DEFAULT 1,
    report_date DATE NOT NULL, -- Ngày xuất bản chuẩn YYYY-MM-DD theo múi giờ Asia/Ho_Chi_Minh
    format VARCHAR(20) NOT NULL DEFAULT 'pdf', -- 'pdf' | 'markdown'
    file_name VARCHAR(255),
    file_path TEXT,
    file_size INT NOT NULL DEFAULT 0,
    dataset_hash VARCHAR(64), -- Mã băm SHA-256 của dữ liệu Jira Issues phục vụ Change Detection
    issues_count INT NOT NULL DEFAULT 0,
    done_count INT NOT NULL DEFAULT 0,
    change_summary JSONB DEFAULT '{}'::jsonb, -- Tóm tắt biến động so với phiên bản trước
    trigger_source VARCHAR(60) NOT NULL DEFAULT 'N8N_FLOW_12_DAILY_SCHEDULE', -- 'N8N_FLOW_12_DAILY_SCHEDULE' | 'BACKEND_INPROCESS_CRON_1800' | 'MANUAL_AUTO'
    execution_status VARCHAR(40) NOT NULL DEFAULT 'SUCCESS', -- 'SUCCESS' | 'SKIPPED_NO_CHANGES' | 'FAILED'
    email_delivery_status VARCHAR(40) NOT NULL DEFAULT 'SKIPPED', -- 'SENT' | 'SKIPPED' | 'FAILED'
    recipient_email VARCHAR(255),
    job_id VARCHAR(150),
    error_message TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_export_archives_project_created ON project_export_archives(project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_export_archives_project_date ON project_export_archives(project_id, report_date DESC);
CREATE INDEX IF NOT EXISTS idx_export_archives_user_id ON project_export_archives(user_id);
CREATE INDEX IF NOT EXISTS idx_export_archives_status ON project_export_archives(execution_status);

CREATE TABLE IF NOT EXISTS export_scheduled_jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    report_date DATE NOT NULL,
    run_id VARCHAR(150) NOT NULL UNIQUE,
    trigger_source VARCHAR(100) NOT NULL DEFAULT 'N8N_FLOW_12_DAILY_SCHEDULE',
    status VARCHAR(50) NOT NULL DEFAULT 'running', -- 'running' | 'completed' | 'partial_failed' | 'failed'
    started_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    finished_at TIMESTAMP WITH TIME ZONE,
    projects_total INT NOT NULL DEFAULT 0,
    projects_exported INT NOT NULL DEFAULT 0,
    projects_skipped INT NOT NULL DEFAULT 0,
    projects_failed INT NOT NULL DEFAULT 0,
    error_summary TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_export_scheduled_jobs_date ON export_scheduled_jobs(report_date DESC);
CREATE INDEX IF NOT EXISTS idx_export_scheduled_jobs_status ON export_scheduled_jobs(status);
