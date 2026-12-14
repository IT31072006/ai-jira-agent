import { useState, useEffect, useRef, useCallback } from 'react';
import {
  Sparkles,
  X,
  Send,
  Trash2,
  RefreshCw,
  Bot,
  User,
  Database,
  Users,
  FileText,
  AlertCircle,
  Maximize2,
  Minimize2,
} from 'lucide-react';
import { copilotApi } from '../../api/copilotApi';

const DEFAULT_SUGGESTIONS = [
  'Dự án hiện còn bao nhiêu task chưa xong và tỷ lệ hoàn thành là bao nhiêu?',
  'Ai đang rảnh nhất và phù hợp để nhận thêm task Backend?',
  'Có Epic nào đang chậm hoặc task nào bị kẹt lâu không?',
  'Viết giúp tôi báo cáo tiến độ nhanh 5 gạch đầu dòng để gửi nhóm.',
];

// Render inline Markdown an toàn (không dùng dangerouslySetInnerHTML)
function renderInlineTokens(text, keyPrefix) {
  const tokens = [];
  const regex = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g;
  let lastIndex = 0;
  let match;
  let idx = 0;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      tokens.push(
        <strong key={`${keyPrefix}-b-${idx}`}>{token.slice(2, -2)}</strong>
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      tokens.push(
        <code key={`${keyPrefix}-c-${idx}`} className="copilot-inline-code">
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      tokens.push(
        <em key={`${keyPrefix}-i-${idx}`}>{token.slice(1, -1)}</em>
      );
    }
    lastIndex = regex.lastIndex;
    idx += 1;
  }

  if (lastIndex < text.length) {
    tokens.push(text.slice(lastIndex));
  }

  return tokens;
}

// Render block Markdown gọn đẹp cho tin nhắn Copilot
function CopilotMessageContent({ content }) {
  const lines = String(content || '').split('\n');
  const elements = [];
  let listItems = [];
  let listType = null;

  const flushList = (lineIdx) => {
    if (listItems.length === 0) return;
    if (listType === 'ol') {
      elements.push(
        <ol key={`ol-${lineIdx}`} className="copilot-md-list">
          {listItems}
        </ol>
      );
    } else {
      elements.push(
        <ul key={`ul-${lineIdx}`} className="copilot-md-list">
          {listItems}
        </ul>
      );
    }
    listItems = [];
    listType = null;
  };

  lines.forEach((rawLine, i) => {
    const line = rawLine.trimEnd();
    const trimmed = line.trim();

    if (!trimmed) {
      flushList(i);
      return;
    }

    if (trimmed.startsWith('### ')) {
      flushList(i);
      elements.push(
        <h4 key={`h-${i}`} className="copilot-md-heading">
          {renderInlineTokens(trimmed.slice(4), `h-${i}`)}
        </h4>
      );
      return;
    }

    if (trimmed.startsWith('## ')) {
      flushList(i);
      elements.push(
        <h4 key={`h2-${i}`} className="copilot-md-heading">
          {renderInlineTokens(trimmed.slice(3), `h2-${i}`)}
        </h4>
      );
      return;
    }

    const bulletMatch = trimmed.match(/^[-*•]\s+(.*)$/);
    if (bulletMatch) {
      if (listType && listType !== 'ul') flushList(i);
      listType = 'ul';
      listItems.push(
        <li key={`li-${i}`}>{renderInlineTokens(bulletMatch[1], `li-${i}`)}</li>
      );
      return;
    }

    const numMatch = trimmed.match(/^\d+\.\s+(.*)$/);
    if (numMatch) {
      if (listType && listType !== 'ol') flushList(i);
      listType = 'ol';
      listItems.push(
        <li key={`oli-${i}`}>{renderInlineTokens(numMatch[1], `oli-${i}`)}</li>
      );
      return;
    }

    flushList(i);
    elements.push(
      <p key={`p-${i}`} className="copilot-md-paragraph">
        {renderInlineTokens(trimmed, `p-${i}`)}
      </p>
    );
  });

  flushList(lines.length);
  return <div className="copilot-md">{elements}</div>;
}

function formatMessageTime(isoDate) {
  if (!isoDate) return '';
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
}

function getSourceBadgeLabel(metadata = {}) {
  const src = metadata.executionSource;
  const mode = metadata.aiMode;
  if (src === 'n8n-flow-15' && mode === 'n8n-gemini') return 'n8n Flow 15 • Gemini';
  if (src === 'n8n-flow-15') return 'n8n Flow 15 • CSDL';
  if (mode === 'gemini-direct') return 'Gemini AI • CSDL';
  return 'Copilot CSDL Engine';
}

export const ProjectCopilotWidget = ({ project, activeDraft = null }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const [messages, setMessages] = useState([]);
  const [contextStats, setContextStats] = useState(null);
  const [suggestions, setSuggestions] = useState(DEFAULT_SUGGESTIONS);
  const [inputValue, setInputValue] = useState('');
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [sending, setSending] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [error, setError] = useState('');
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);

  const messagesEndRef = useRef(null);
  const inputRef = useRef(null);
  const tempIdCounterRef = useRef(0);

  const projectId = project?.id;
  const draftCount = Array.isArray(activeDraft) ? activeDraft.length : 0;

  const scrollToBottom = useCallback(() => {
    if (messagesEndRef.current) {
      messagesEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, []);

  const fetchHistory = useCallback(async () => {
    if (!projectId) return;
    try {
      setLoadingHistory(true);
      setError('');
      const res = await copilotApi.getHistory(projectId, 50);
      if (res?.success && res?.data) {
        setMessages(Array.isArray(res.data.messages) ? res.data.messages : []);
        setContextStats(res.data.contextStats || null);
        if (Array.isArray(res.data.suggestedPrompts) && res.data.suggestedPrompts.length > 0) {
          setSuggestions(res.data.suggestedPrompts);
        }
      }
      setHasLoadedOnce(true);
    } catch (err) {
      setError(
        err?.response?.data?.message || 'Không thể tải lịch sử trò chuyện AI Copilot.'
      );
    } finally {
      setLoadingHistory(false);
    }
  }, [projectId]);

  const handleOpen = () => {
    setIsOpen(true);
    if (projectId && !hasLoadedOnce) {
      fetchHistory();
    }
  };

  useEffect(() => {
    if (isOpen) {
      scrollToBottom();
      setTimeout(() => inputRef.current?.focus(), 100);
    }
  }, [isOpen, messages, sending, scrollToBottom]);

  const handleSend = async (customText = null) => {
    const text = String(customText !== null ? customText : inputValue).trim();
    if (!text || sending || !projectId) return;

    setError('');
    setInputValue('');
    setSending(true);

    tempIdCounterRef.current += 1;
    const tempUserId = `temp-user-${tempIdCounterRef.current}`;
    const optimisticUserMsg = {
      id: tempUserId,
      role: 'user',
      content: text,
      created_at: new Date().toISOString(),
      metadata: { hasDraft: draftCount > 0 },
    };

    setMessages((prev) => [...prev, optimisticUserMsg]);

    try {
      const res = await copilotApi.sendMessage(projectId, {
        message: text,
        activeDraft: draftCount > 0 ? activeDraft : null,
      });

      const payload = res?.data;
      if (payload) {
        if (payload.contextStats) {
          setContextStats(payload.contextStats);
        }

        const savedUserMsg = payload.userMessage || optimisticUserMsg;
        tempIdCounterRef.current += 1;
        const assistantMsg = payload.assistantMessage || {
          id: `temp-ai-${tempIdCounterRef.current}`,
          role: 'assistant',
          content: payload.reply || 'Tôi đã xử lý yêu cầu của bạn.',
          created_at: new Date().toISOString(),
          metadata: {
            executionSource: payload.executionSource,
            aiMode: payload.aiMode,
            modelUsed: payload.modelUsed,
            referencedIssues: payload.referencedIssues || [],
            warning: payload.warning || null,
          },
        };

        setMessages((prev) => [
          ...prev.filter((m) => m.id !== optimisticUserMsg.id),
          savedUserMsg,
          assistantMsg,
        ]);
      }
    } catch (err) {
      setError(
        err?.response?.data?.message ||
          err?.message ||
          'AI Copilot gặp sự cố khi trả lời. Vui lòng thử lại.'
      );
      setMessages((prev) => prev.filter((m) => m.id !== optimisticUserMsg.id));
      setInputValue(text);
    } finally {
      setSending(false);
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleClearHistory = async () => {
    if (!projectId || clearing || messages.length === 0) return;
    const confirmed = window.confirm(
      `Bạn có chắc muốn xóa toàn bộ lịch sử trò chuyện AI Copilot của dự án "${project?.name}"?`
    );
    if (!confirmed) return;

    try {
      setClearing(true);
      setError('');
      await copilotApi.clearHistory(projectId);
      setMessages([]);
    } catch (err) {
      setError(err?.response?.data?.message || 'Không thể xóa lịch sử trò chuyện.');
    } finally {
      setClearing(false);
    }
  };

  if (!projectId) return null;

  return (
    <div className="copilot-root" data-testid="project-copilot-widget">
      {/* Nút nổi góc phải dưới */}
      {!isOpen && (
        <button
          type="button"
          className="copilot-fab"
          id="open-project-copilot-btn"
          onClick={handleOpen}
          aria-label="Mở trợ lý AI Project Copilot"
          title="Hỏi AI Project Copilot về dữ liệu thật của dự án này"
        >
          <Sparkles size={18} />
          <span>AI Copilot</span>
        </button>
      )}

      {/* Khung chat nổi */}
      {isOpen && (
        <aside
          className={`copilot-panel ${isExpanded ? 'copilot-panel-expanded' : ''}`}
          aria-label="Trợ lý AI Project Copilot"
        >
          {/* Header */}
          <div className="copilot-header">
            <div className="copilot-header-title">
              <div className="copilot-avatar-badge">
                <Sparkles size={16} />
              </div>
              <div>
                <div className="copilot-title-row">
                  <h3>AI Project Copilot</h3>
                  {project?.project_key && (
                    <span className="copilot-project-pill">{project.project_key}</span>
                  )}
                </div>
                <p className="copilot-subtitle" title={project?.name}>
                  {project?.name}
                </p>
              </div>
            </div>

            <div className="copilot-header-actions">
              <button
                type="button"
                className="copilot-icon-btn"
                onClick={fetchHistory}
                disabled={loadingHistory}
                title="Làm mới ngữ cảnh dự án"
                aria-label="Làm mới ngữ cảnh"
              >
                <RefreshCw size={15} className={loadingHistory ? 'copilot-spin' : ''} />
              </button>
              <button
                type="button"
                className="copilot-icon-btn"
                onClick={() => setIsExpanded((prev) => !prev)}
                title={isExpanded ? 'Thu gọn khung chat' : 'Mở rộng khung chat'}
                aria-label={isExpanded ? 'Thu gọn khung chat' : 'Mở rộng khung chat'}
              >
                {isExpanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
              </button>
              <button
                type="button"
                className="copilot-icon-btn copilot-icon-btn-danger"
                onClick={handleClearHistory}
                disabled={clearing || messages.length === 0}
                title="Xóa lịch sử trò chuyện"
                aria-label="Xóa lịch sử trò chuyện"
              >
                <Trash2 size={15} />
              </button>
              <button
                type="button"
                className="copilot-icon-btn"
                onClick={() => setIsOpen(false)}
                title="Đóng Copilot"
                aria-label="Đóng Copilot"
              >
                <X size={16} />
              </button>
            </div>
          </div>

          {/* Thanh hiển thị ngữ cảnh dữ liệu thật */}
          <div className="copilot-context-bar">
            <span className="copilot-context-chip" title="Số Jira issues đã đồng bộ của dự án">
              <Database size={12} />
              <span>{contextStats ? `${contextStats.totalIssues} issues` : '...'}</span>
            </span>
            <span className="copilot-context-chip" title="Hồ sơ thành viên theo dõi">
              <Users size={12} />
              <span>{contextStats ? `${contextStats.totalMembers} thành viên` : '...'}</span>
            </span>
            {draftCount > 0 && (
              <span className="copilot-context-chip copilot-context-chip-accent">
                <FileText size={12} />
                <span>Bản nháp ({draftCount} Epic)</span>
              </span>
            )}
            <span
              className={`copilot-context-chip ${
                contextStats?.hasGeminiKey ? 'copilot-context-chip-ok' : ''
              }`}
              title={
                contextStats?.hasGeminiKey
                  ? 'Đã kết nối Google Gemini AI'
                  : 'Chưa nhập Gemini Key — đang dùng chế độ tổng hợp trực tiếp từ CSDL'
              }
            >
              <span>{contextStats?.hasGeminiKey ? 'Gemini AI' : 'CSDL Engine'}</span>
            </span>
          </div>

          {/* Nội dung hội thoại */}
          <div className="copilot-messages">
            {error && (
              <div className="copilot-error-banner">
                <AlertCircle size={15} />
                <span>{error}</span>
              </div>
            )}

            {loadingHistory && messages.length === 0 ? (
              <div className="copilot-empty-state">
                <div className="spinner"></div>
                <p>Đang nạp dữ liệu ngữ cảnh dự án...</p>
              </div>
            ) : messages.length === 0 ? (
              <div className="copilot-welcome">
                <div className="copilot-welcome-icon">
                  <Bot size={26} />
                </div>
                <h4>Xin chào! Tôi là AI Project Copilot</h4>
                <p>
                  Tôi đọc trực tiếp dữ liệu thật từ <strong>PostgreSQL</strong> của dự án{' '}
                  <strong>{project?.name}</strong> (Issues, Thành viên, Snapshots &amp; Bản nháp AI).
                  Hãy hỏi thử một câu bên dưới:
                </p>

                <div className="copilot-suggestions">
                  {suggestions.map((promptText, idx) => (
                    <button
                      key={`sugg-${idx}`}
                      type="button"
                      className="copilot-suggestion-btn"
                      onClick={() => handleSend(promptText)}
                      disabled={sending}
                    >
                      <Sparkles size={13} className="copilot-sugg-icon" />
                      <span>{promptText}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <>
                {messages.map((msg) => {
                  const isUser = msg.role === 'user';
                  const meta = msg.metadata || {};
                  const refKeys = Array.isArray(meta.referencedIssues)
                    ? meta.referencedIssues
                    : [];

                  return (
                    <div
                      key={msg.id}
                      className={`copilot-msg-row ${
                        isUser ? 'copilot-msg-row-user' : 'copilot-msg-row-ai'
                      }`}
                    >
                      <div className="copilot-msg-avatar">
                        {isUser ? <User size={14} /> : <Bot size={14} />}
                      </div>
                      <div className="copilot-msg-bubble">
                        {isUser ? (
                          <div className="copilot-user-text">{msg.content}</div>
                        ) : (
                          <CopilotMessageContent content={msg.content} />
                        )}

                        {!isUser && refKeys.length > 0 && (
                          <div className="copilot-ref-keys">
                            {refKeys.map((key) => (
                              <span key={key} className="copilot-ref-badge">
                                {key}
                              </span>
                            ))}
                          </div>
                        )}

                        {!isUser && meta.warning && (
                          <div className="copilot-msg-warning">{meta.warning}</div>
                        )}

                        <div className="copilot-msg-meta">
                          {!isUser && (
                            <span className="copilot-source-tag">
                              {getSourceBadgeLabel(meta)}
                            </span>
                          )}
                          <span>{formatMessageTime(msg.created_at)}</span>
                        </div>
                      </div>
                    </div>
                  );
                })}

                {sending && (
                  <div className="copilot-msg-row copilot-msg-row-ai">
                    <div className="copilot-msg-avatar">
                      <Bot size={14} />
                    </div>
                    <div className="copilot-msg-bubble copilot-typing-bubble">
                      <span className="copilot-dot"></span>
                      <span className="copilot-dot"></span>
                      <span className="copilot-dot"></span>
                      <span className="copilot-typing-label">Đang phân tích dữ liệu dự án...</span>
                    </div>
                  </div>
                )}
              </>
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Gợi ý nhanh dạng chip cuộn ngang khi đã có lịch sử */}
          {messages.length > 0 && (
            <div className="copilot-quick-strip">
              {suggestions.slice(0, 3).map((promptText, idx) => (
                <button
                  key={`quick-${idx}`}
                  type="button"
                  className="copilot-quick-chip"
                  onClick={() => handleSend(promptText)}
                  disabled={sending}
                  title={promptText}
                >
                  {promptText}
                </button>
              ))}
            </div>
          )}

          {/* Ô nhập câu hỏi */}
          <form
            className="copilot-input-bar"
            onSubmit={(e) => {
              e.preventDefault();
              handleSend();
            }}
          >
            <textarea
              ref={inputRef}
              className="copilot-textarea"
              id="project-copilot-input"
              rows={1}
              maxLength={2000}
              placeholder="Hỏi về tiến độ, task kẹt, nhân sự rảnh..."
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              onKeyDown={handleKeyDown}
              disabled={sending}
            />
            <button
              type="submit"
              className="copilot-send-btn"
              id="project-copilot-send-btn"
              disabled={sending || !inputValue.trim()}
              aria-label="Gửi câu hỏi"
              title="Gửi câu hỏi (Enter)"
            >
              <Send size={16} />
            </button>
          </form>
        </aside>
      )}
    </div>
  );
};

export default ProjectCopilotWidget;
