-- Migration 013: Tạo bảng project_copilot_messages lưu lịch sử hội thoại AI Project Copilot (Flow 15)
-- Thiết kế idempotent 100% tương thích với run_migrations.js

CREATE TABLE IF NOT EXISTS project_copilot_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role VARCHAR(20) NOT NULL CHECK (role IN ('user', 'assistant')),
    content TEXT NOT NULL,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_copilot_messages_project_user_created
    ON project_copilot_messages(project_id, user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_copilot_messages_project_id
    ON project_copilot_messages(project_id);
