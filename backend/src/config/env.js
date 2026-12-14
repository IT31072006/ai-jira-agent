const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });

const env = {
  // Server configuration
  PORT: parseInt(process.env.PORT || '5000', 10),
  CORS_ORIGIN: process.env.CORS_ORIGIN || 'http://localhost:5173',

  // Database configuration (PostgreSQL - Backend only)
  DB_HOST: process.env.DB_HOST || 'localhost',
  DB_PORT: parseInt(process.env.DB_PORT || '5432', 10),
  DB_USER: process.env.DB_USER || 'postgres',
  DB_PASSWORD: String(process.env.DB_PASSWORD || ''),
  DB_NAME: process.env.DB_NAME || 'ai_jira_agent',

  // Authentication & Security
  JWT_SECRET: process.env.JWT_SECRET || 'ai_jira_agent_default_secret_key',
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || '1d',
  ENCRYPTION_KEY: process.env.ENCRYPTION_KEY || '',

  // n8n Webhook Integration
  N8N_BASE_URL: process.env.N8N_BASE_URL || 'http://localhost:5678',
  N8N_AUTH_WEBHOOK_URL: process.env.N8N_AUTH_WEBHOOK_URL || '',
  N8N_WEBHOOK_SECRET: process.env.N8N_WEBHOOK_SECRET || '',

  // Email Configuration
  EMAIL_FROM: process.env.EMAIL_FROM || '"AI Jira Agent" <no-reply@ai-jira-agent.local>',

  // Other n8n Webhooks
  N8N_WEBHOOK_URL: process.env.N8N_WEBHOOK_URL || 'http://localhost:5678/webhook-test/ai-requirement',
  N8N_JIRA_WEBHOOK_URL: process.env.N8N_JIRA_WEBHOOK_URL || 'http://localhost:5678/webhook-test/push-to-jira',
  N8N_NOTIFICATION_WEBHOOK_URL: process.env.N8N_NOTIFICATION_WEBHOOK_URL || 'http://localhost:5678/webhook-test/epic-created-notification',
  NOTIFICATION_WEBHOOK_SECRET: process.env.NOTIFICATION_WEBHOOK_SECRET || '',

  // Luồng 2: Workspace Management Webhook
  N8N_WORKSPACE_WEBHOOK_URL: process.env.N8N_WORKSPACE_WEBHOOK_URL || 'http://localhost:5678/webhook/workspace-management',

  // Luồng 3: Jira & AI Configuration Webhook
  N8N_CONFIG_WEBHOOK_URL: process.env.N8N_CONFIG_WEBHOOK_URL || 'http://localhost:5678/webhook/jira-ai-config',

  // Luồng 5: Requirement Hierarchy Tree Webhook
  N8N_HIERARCHY_TREE_WEBHOOK_URL:
    process.env.N8N_HIERARCHY_TREE_WEBHOOK_URL ||
    'http://localhost:5678/webhook-test/hierarchy-tree',

  // Luồng 6: Story & Task Mutation Webhook
  N8N_STORY_TASK_WEBHOOK_URL:
    process.env.N8N_STORY_TASK_WEBHOOK_URL ||
    'http://localhost:5678/webhook-test/story-task-mutation',

  // Luồng 10: Dashboard Analytics Webhook & Internal Service Security
  N8N_DASHBOARD_WEBHOOK_URL:
    process.env.N8N_DASHBOARD_WEBHOOK_URL ||
    'http://localhost:5678/webhook/dashboard-analytics',
  INTERNAL_SERVICE_KEY:
    process.env.INTERNAL_SERVICE_KEY ||
    process.env.N8N_WEBHOOK_SECRET ||
    'ai_jira_agent_internal_secret_2026',
  FLOW10_WEBHOOK_KEY:
    process.env.FLOW10_WEBHOOK_KEY ||
    'ai_jira_agent_flow10_webhook_secret_key_2026',
  BACKEND_INTERNAL_URL:
    process.env.BACKEND_INTERNAL_URL ||
    'http://localhost:5000',

  // Luồng 12: Export Documentation Webhook
  N8N_EXPORT_WEBHOOK_URL:
    process.env.N8N_EXPORT_WEBHOOK_URL ||
    'http://localhost:5678/webhook/export-documentation',

  // Luồng 15: AI Project Copilot Webhook & Gemini Config
  N8N_COPILOT_WEBHOOK_URL:
    process.env.N8N_COPILOT_WEBHOOK_URL ||
    'http://localhost:5678/webhook/project-copilot',
  GEMINI_API_KEY: process.env.GEMINI_API_KEY || '',
  GEMINI_COPILOT_MODEL: process.env.GEMINI_COPILOT_MODEL || 'gemini-3.5-flash-lite',
};

module.exports = env;
