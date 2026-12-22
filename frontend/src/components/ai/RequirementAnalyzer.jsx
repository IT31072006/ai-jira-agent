import { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { analyzeRequirement, mutateStoryTaskApi } from '../../api/aiApi';
import { jiraApi } from '../../api/jiraApi';
import {
  Sparkles,
  AlertCircle,
  Layers,
  Bookmark,
  CheckSquare,
  CheckCircle2,
  FileText,
  Plus,
  Trash2,
  Lock,
  Unlock,
  CloudUpload,
  ExternalLink,
  Users,
  UserCheck,
  RefreshCw,
  User,
  Download,
  ChevronDown,
  ChevronRight,
  Zap,
  Clock,
} from 'lucide-react';
import ExportModal from '../project/ExportModal';

// ─── Helper: Format BDD Given / When / Then badges ──────────────────────────
const renderFormattedBdd = (text) => {
  if (typeof text !== 'string') return text;
  const parts = text.split(/(Given|When|Then)/gi);
  if (parts.length <= 1) return <span>{text}</span>;
  return (
    <span>
      {parts.map((part, idx) => {
        const lower = part.toLowerCase();
        if (lower === 'given') {
          return <span key={idx} className="bdd-tag bdd-tag-given">Given</span>;
        }
        if (lower === 'when') {
          return <span key={idx} className="bdd-tag bdd-tag-when">When</span>;
        }
        if (lower === 'then') {
          return <span key={idx} className="bdd-tag bdd-tag-then">Then</span>;
        }
        return <span key={idx}>{part}</span>;
      })}
    </span>
  );
};

// ─── Helper: chuẩn hóa dữ liệu từ API thành cấu trúc phẳng để edit ───────────
const normalizeEpics = (result) => {
  if (!result) return [];
  let raw;
  if (Array.isArray(result)) raw = result;
  else if (Array.isArray(result.epics)) raw = result.epics;
  else if (Array.isArray(result.treeData)) raw = result.treeData;
  else if (result.data && Array.isArray(result.data.epics)) raw = result.data.epics;
  else if (result.data && Array.isArray(result.data.treeData)) raw = result.data.treeData;
  else if (result.result && Array.isArray(result.result.epics)) raw = result.result.epics;
  else return [];

  return raw.map((epic, ei) => ({
    id: `epic-${ei}`,
    title: epic.title || epic.name || epic.epic_name || epic.summary || `Epic #${ei + 1}`,
    description: epic.description || epic.details || epic.desc || '',
    stories: (epic.stories || epic.user_stories || epic.userStories || []).map((story, si) => {
      const rawAc = story.acceptanceCriteria || story.acceptance_criteria || story.criteria || [];
      const acceptanceCriteria = (Array.isArray(rawAc) ? rawAc : [rawAc])
        .filter(Boolean)
        .map((ac) => (typeof ac === 'string' ? ac.trim() : String(ac.text || ac.title || JSON.stringify(ac)).trim()))
        .filter((text) => text.length > 0);

      const tasks = (story.tasks || story.subtasks || []).map((task, ti) => {
        const isStr = typeof task === 'string';
        const tSp = isStr ? 2 : Number(task.storyPoints || task.story_points || 2);
        const tHours = isStr ? 4 : Number(task.estimatedHours || task.estimated_hours || (tSp * 4));
        const tReason = isStr ? '' : String(task.complexityReason || task.complexity_reason || '').trim();

        return {
          id: `epic-${ei}-story-${si}-task-${ti}`,
          title:
            isStr
              ? task
              : task.title || task.name || task.summary || `Task #${ti + 1}`,
          description: typeof task === 'object' ? task.description || task.desc || '' : '',
          storyPoints: tSp,
          story_points: tSp,
          estimatedHours: tHours,
          estimated_hours: tHours,
          complexityReason: tReason,
          complexity_reason: tReason,
          assigneeId: typeof task === 'object' ? task.assigneeId || null : null,
          assigneeName: typeof task === 'object' ? task.assigneeName || '' : '',
          assigneeAvatar: typeof task === 'object' ? task.assigneeAvatar || '' : '',
        };
      });

      const defaultStoryPoints = tasks.length > 0 ? tasks.reduce((sum, t) => sum + (t.storyPoints || 0), 0) : 3;
      const defaultStoryHours = tasks.length > 0 ? tasks.reduce((sum, t) => sum + (t.estimatedHours || 0), 0) : (defaultStoryPoints * 4);
      const sSp = Number(story.storyPoints || story.story_points || defaultStoryPoints);
      const sHours = Number(story.estimatedHours || story.estimated_hours || defaultStoryHours);
      const sReason = String(story.complexityReason || story.complexity_reason || '').trim();

      return {
        id: `epic-${ei}-story-${si}`,
        title:
          story.title ||
          story.name ||
          story.user_story ||
          story.summary ||
          `User Story #${si + 1}`,
        description: story.description || story.desc || '',
        storyPoints: sSp,
        story_points: sSp,
        estimatedHours: sHours,
        estimated_hours: sHours,
        complexityReason: sReason,
        complexity_reason: sReason,
        acceptanceCriteria,
        acceptance_criteria: acceptanceCriteria,
        assigneeId: story.assigneeId || null,
        assigneeName: story.assigneeName || '',
        assigneeAvatar: story.assigneeAvatar || '',
        tasks,
      };
    }),
  }));
};

// ─── Helper sinh mã dự án mặc định từ tên dự án ──────────────────────────────
const getDefaultProjectKey = (proj) => {
  if (!proj?.name) return 'KAN';
  const clean = proj.name
    .replace(/[^a-zA-Z0-9\s]/g, '')
    .trim()
    .split(/\s+/)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
  return clean.length >= 2 ? clean.slice(0, 6) : 'KAN';
};

// ─── Helper: Đọc bản nháp từ localStorage theo projectId ─────────────────────
const getStoredDraft = (projectId) => {
  if (!projectId || typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(`ai_jira_project_draft_${projectId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    // Kiểm tra tính toàn vẹn: nếu bản nháp cũ bị lỗi dồn hết task vào story-default, tự dọn dẹp để khôi phục sạch
    if (parsed?.editableEpics && Array.isArray(parsed.editableEpics)) {
      const isCorrupted = parsed.editableEpics.some(
        (e) => e.stories && e.stories.some((s) => s.id === 'story-default' && s.tasks && s.tasks.length > 5)
      );
      if (isCorrupted) {
        localStorage.removeItem(`ai_jira_project_draft_${projectId}`);
        return null;
      }
    }
    return parsed;
  } catch (e) {
    console.warn('Lỗi đọc draft từ localStorage:', e);
    return null;
  }
};

// ─── Helper: Tái tạo cây phân cấp Epic -> Story -> Task từ danh sách issues PostgreSQL ──
const reconstructTreeFromJiraIssues = (rawIssues) => {
  if (!rawIssues || rawIssues.length === 0) return [];

  // Sắp xếp issues theo thứ tự logic (key tăng dần hoặc created_at tăng dần) để cây hiển thị chuẩn thứ tự
  const sorted = [...rawIssues].sort((a, b) => {
    const keyNumA = parseInt((a.issue_key || '').split('-')[1] || '0', 10);
    const keyNumB = parseInt((b.issue_key || '').split('-')[1] || '0', 10);
    if (keyNumA !== keyNumB) return keyNumA - keyNumB;
    return new Date(a.created_at || 0) - new Date(b.created_at || 0);
  });

  const epicsMap = new Map();
  const storiesMap = new Map();
  const tasks = [];
  const orphanStories = [];

  // 1. Phân loại Epics (Level 1)
  sorted.forEach((iss) => {
    const type = (iss.issue_type || '').trim().toLowerCase();
    if (type === 'epic') {
      epicsMap.set(iss.issue_key, {
        id: `epic-${iss.issue_key}`,
        key: iss.issue_key,
        title: iss.summary,
        description: iss.description || '',
        jiraUrl: iss.jira_url || '',
        stories: [],
      });
    }
  });

  // 2. Phân loại Stories (Level 2: type === 'story' HOẶC có parent_key trỏ tới Epic)
  sorted.forEach((iss) => {
    const type = (iss.issue_type || '').trim().toLowerCase();
    const isEpic = type === 'epic';
    const hasEpicParent = Boolean(iss.parent_key && epicsMap.has(iss.parent_key));
    const isExplicitStory = type === 'story';

    if (!isEpic && (isExplicitStory || hasEpicParent)) {
      let storyPoints = 3;
      let estimatedHours = 8;
      let complexityReason = '';
      if (iss.description) {
        const spMatch = iss.description.match(/(\d+)\s*Story Points/i);
        if (spMatch) storyPoints = parseInt(spMatch[1], 10);
        const hrMatch = iss.description.match(/(\d+)\s*h/i);
        if (hrMatch) estimatedHours = parseInt(hrMatch[1], 10);
        const reasonMatch = iss.description.match(/Lý do:\s*([^\n]+)/i);
        if (reasonMatch) complexityReason = reasonMatch[1].trim();
      }

      const storyObj = {
        id: `story-${iss.issue_key}`,
        key: iss.issue_key,
        title: iss.summary,
        description: iss.description || '',
        storyPoints,
        story_points: storyPoints,
        estimatedHours,
        estimated_hours: estimatedHours,
        complexityReason,
        complexity_reason: complexityReason,
        assigneeName: iss.assignee || '',
        jiraUrl: iss.jira_url || '',
        parentKey: iss.parent_key || null,
        tasks: [],
      };
      storiesMap.set(iss.issue_key, storyObj);

      if (hasEpicParent) {
        epicsMap.get(iss.parent_key).stories.push(storyObj);
      } else {
        orphanStories.push(storyObj);
      }
    }
  });

  // 3. Phân loại Tasks / Subtasks (Level 3: không phải Epic và chưa thuộc Level 2)
  sorted.forEach((iss) => {
    const type = (iss.issue_type || '').trim().toLowerCase();
    const isEpic = type === 'epic';
    const isStory = storiesMap.has(iss.issue_key);

    if (!isEpic && !isStory) {
      let taskSp = 2;
      let taskHours = 4;
      let taskReason = '';
      if (iss.description) {
        const spMatch = iss.description.match(/(\d+)\s*Story Points/i);
        if (spMatch) taskSp = parseInt(spMatch[1], 10);
        const hrMatch = iss.description.match(/(\d+)\s*h/i);
        if (hrMatch) taskHours = parseInt(hrMatch[1], 10);
        const reasonMatch = iss.description.match(/Lý do:\s*([^\n]+)/i);
        if (reasonMatch) taskReason = reasonMatch[1].trim();
      }

      const taskObj = {
        id: `task-${iss.issue_key}`,
        key: iss.issue_key,
        title: iss.summary,
        description: iss.description || '',
        storyPoints: taskSp,
        story_points: taskSp,
        estimatedHours: taskHours,
        estimated_hours: taskHours,
        complexityReason: taskReason,
        complexity_reason: taskReason,
        assigneeName: iss.assignee || '',
        jiraUrl: iss.jira_url || '',
        parentKey: iss.parent_key || null,
      };
      tasks.push(taskObj);

      if (iss.parent_key && storiesMap.has(iss.parent_key)) {
        storiesMap.get(iss.parent_key).tasks.push(taskObj);
      }
    }
  });

  let epicsList = Array.from(epicsMap.values());

  // Nếu không có Epic nào nhưng có Stories hoặc Tasks
  if (epicsList.length === 0 && (orphanStories.length > 0 || tasks.length > 0)) {
    epicsList.push({
      id: 'epic-default',
      key: null,
      title: 'Danh mục Yêu cầu',
      description: 'Các mục công việc được đồng bộ từ Jira Cloud',
      stories: [],
    });
  }

  if (orphanStories.length > 0 && epicsList.length > 0) {
    orphanStories.forEach((s) => epicsList[0].stories.push(s));
  }

  // Nếu có tasks chưa gán vào story nào, kiểm tra xem parentKey của task có trỏ về Epic nào không
  const orphanTasks = tasks.filter((t) => !t.parentKey || !storiesMap.has(t.parentKey));
  if (orphanTasks.length > 0 && epicsList.length > 0) {
    orphanTasks.forEach((t) => {
      const matchedEpic = t.parentKey && epicsMap.has(t.parentKey)
        ? epicsMap.get(t.parentKey)
        : epicsList[0];
      if (matchedEpic.stories.length === 0) {
        matchedEpic.stories.push({
          id: `story-default-${matchedEpic.key || 'gen'}`,
          key: null,
          title: 'Công việc kỹ thuật',
          description: '',
          assigneeName: '',
          tasks: [],
        });
      }
      matchedEpic.stories[0].tasks.push(t);
    });
  }

  return epicsList;
};

// ─── Component chính ──────────────────────────────────────────────────────────
export const RequirementAnalyzer = ({ project, onDraftChange }) => {
  const initialDraft = getStoredDraft(project?.id);

  const [requirement, setRequirement] = useState(() => initialDraft?.requirement || '');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // editableEpics: mảng làm việc có thể sửa đổi
  const [editableEpics, setEditableEpics] = useState(() => initialDraft?.editableEpics || null);
  const [isMutating, setIsMutating] = useState(false);

  // Đồng bộ dữ liệu nháp lên component cha khi có thay đổi (Luồng 12)
  useEffect(() => {
    if (typeof onDraftChange === 'function') {
      onDraftChange(editableEpics);
    }
  }, [editableEpics, onDraftChange]);

  // Modal xuất bản nháp (Luồng 12)
  const [showExportDraftModal, setShowExportDraftModal] = useState(false);

  // confirmed: true = đã xác nhận, khoá chỉnh sửa
  const [confirmed, setConfirmed] = useState(() => Boolean(initialDraft?.confirmed));

  // ── Flow 7: Tích hợp Jira (Push to Jira) ──────────────────────────────────
  const [jiraProjectKey, setJiraProjectKey] = useState(() => {
    return (
      initialDraft?.jiraProjectKey ||
      project?.project_key ||
      getDefaultProjectKey(project)
    );
  });
  const [availableJiraProjects, setAvailableJiraProjects] = useState([]);
  const [pushLoading, setPushLoading] = useState(false);
  const [pushError, setPushError] = useState('');
  const [jiraResult, setJiraResult] = useState(() => initialDraft?.jiraResult || null);

  const [showCreatedIssuesList, setShowCreatedIssuesList] = useState(false);

  // ── Flow 5: Quản lý trạng thái mở rộng/thu gọn cây phân cấp (Luồng 5 Step 6 & 11) ──
  const [expandedEpics, setExpandedEpics] = useState({});
  const [expandedStories, setExpandedStories] = useState({});

  const isEpicExpanded = (epicId, idx) => {
    if (expandedEpics[epicId] !== undefined) return expandedEpics[epicId];
    return idx === 0; // Mặc định mở Epic đầu tiên để tối ưu hiệu năng DOM
  };

  const isStoryExpanded = (storyId) => {
    if (expandedStories[storyId] !== undefined) return expandedStories[storyId];
    return false; // Mặc định thu gọn Story để trang gọn gàng, tránh lag khi có nhiều tasks
  };

  const toggleEpicExpand = (epicId, idx) => {
    setExpandedEpics((prev) => ({
      ...prev,
      [epicId]: !isEpicExpanded(epicId, idx),
    }));
  };

  const toggleStoryExpand = (storyId) => {
    setExpandedStories((prev) => ({
      ...prev,
      [storyId]: !isStoryExpanded(storyId),
    }));
  };

  const handleExpandAll = () => {
    const epicsState = {};
    const storiesState = {};
    editableEpics?.forEach((e) => {
      epicsState[e.id] = true;
      e.stories?.forEach((s) => {
        storiesState[s.id] = true;
      });
    });
    setExpandedEpics(epicsState);
    setExpandedStories(storiesState);
  };

  const handleCollapseAll = () => {
    const epicsState = {};
    const storiesState = {};
    editableEpics?.forEach((e) => {
      epicsState[e.id] = false;
      e.stories?.forEach((s) => {
        storiesState[s.id] = false;
      });
    });
    setExpandedEpics(epicsState);
    setExpandedStories(storiesState);
  };

  // Tự động lưu bản nháp vào localStorage mỗi khi có thay đổi
  useEffect(() => {
    if (!project?.id) return;
    try {
      if (requirement || editableEpics || jiraResult || confirmed) {
        localStorage.setItem(
          `ai_jira_project_draft_${project.id}`,
          JSON.stringify({
            requirement,
            editableEpics,
            confirmed,
            jiraProjectKey,
            jiraResult,
            savedAt: new Date().toISOString(),
          })
        );
      }
    } catch (e) {
      console.warn('Lỗi khi lưu draft vào localStorage:', e);
    }
  }, [project?.id, requirement, editableEpics, confirmed, jiraProjectKey, jiraResult]);

  const loadedProjectIdRef = useRef(null);

  // Khôi phục dữ liệu từ PostgreSQL nếu chưa có draft trên máy hiện tại
  useEffect(() => {
    if (loadedProjectIdRef.current === project?.id || editableEpics !== null || !project?.id) return;
    let isMounted = true;
    const projectKeyToUse = project.project_key || jiraProjectKey;
    jiraApi
      .getSyncedIssues({ projectId: project.id, projectKey: projectKeyToUse })
      .then((data) => {
        if (!isMounted) return;
        loadedProjectIdRef.current = project.id;
        const issues = Array.isArray(data) ? data : data?.issues || [];
        if (issues.length > 0) {
          const reconstructed = reconstructTreeFromJiraIssues(issues);
          if (reconstructed.length > 0) {
            setEditableEpics(reconstructed);
            setConfirmed(true);
            setRequirement(
              (prev) =>
                prev ||
                `Dữ liệu cấu trúc công việc của dự án đã được đồng bộ và khôi phục từ cơ sở dữ liệu PostgreSQL.`
            );

            const epicsCount = reconstructed.length;
            const storiesCount = reconstructed.reduce(
              (acc, e) => acc + (e.stories?.length || 0),
              0
            );
            const tasksCount = reconstructed.reduce(
              (acc, e) =>
                acc +
                (e.stories?.reduce((sAcc, s) => sAcc + (s.tasks?.length || 0), 0) || 0),
              0
            );

            setJiraResult({
              message:
                'Cấu trúc công việc đã được khôi phục thành công từ cơ sở dữ liệu PostgreSQL!',
              summary: {
                epicsCount,
                storiesCount,
                tasksCount,
                totalIssues: issues.length,
              },
              createdIssues: issues.map((i) => ({
                type: i.issue_type || 'Task',
                key: i.issue_key,
                title: i.summary,
                assignee: i.assignee || null,
                jiraUrl: i.jira_url || null,
              })),
            });
          }
        }
      })
      .catch((err) => {
        if (!isMounted) return;
        loadedProjectIdRef.current = project.id;
        console.warn('Không thể tự động khôi phục từ PostgreSQL:', err.message);
      });

    return () => {
      isMounted = false;
    };
  }, [project?.id, project?.project_key, jiraProjectKey, editableEpics]);

  // Tự động tải danh sách dự án thực tế trên Jira Cloud của user
  useEffect(() => {
    let isMounted = true;
    jiraApi
      .getProjects()
      .then((res) => {
        if (!isMounted) return;
        const projs = res?.projects || [];
        setAvailableJiraProjects(projs);
        if (projs.length > 0) {
          setJiraProjectKey((prev) => {
            // Nếu chưa có hoặc đang mang mã đoán trước đó, tự động đổi sang mã thật trên Jira
            if (!prev || prev === getDefaultProjectKey(project) || prev === 'WBHIM') {
              return projs[0].key;
            }
            return prev;
          });
        }
      })
      .catch((err) => {
        console.warn('Không thể tải danh sách dự án Jira:', err.message);
      });
    return () => {
      isMounted = false;
    };
  }, [project]);

  // ── Flow 8: Lấy danh sách thành viên Jira & Tự động phân công thông minh (AI Smart Assignment) ──
  const [members, setMembers] = useState([]);
  const [loadingMembers, setLoadingMembers] = useState(false);
  const [memberError, setMemberError] = useState('');
  const [autoAssigning, setAutoAssigning] = useState(false);
  const [autoAssignRationale, setAutoAssignRationale] = useState('');

  /**
   * Tự động phân công thông minh dựa trên thế mạnh và chống xung đột merge code
   */
  const triggerAutoAssign = async (membersList) => {
    const membersToUse = membersList || members;
    if (!membersToUse || membersToUse.length === 0) return;
    if (!editableEpics || editableEpics.length === 0) return;

    const keyToUse = (jiraProjectKey || '').trim().toUpperCase();

    try {
      setAutoAssigning(true);
      const res = await jiraApi.autoAssign({
        projectKey: keyToUse,
        epics: editableEpics,
        members: membersToUse,
      });

      if (res?.epics && Array.isArray(res.epics)) {
        setEditableEpics(res.epics);
        setAutoAssignRationale(
          res.rationaleSummary ||
          '✓ Đã tự động phân công thông minh cho toàn bộ Task/Story theo thế mạnh thành viên và gom nhóm chống xung đột khi merge code!'
        );
      }
    } catch (assignErr) {
      console.warn('Lỗi khi tự động phân công:', assignErr);
    } finally {
      setAutoAssigning(false);
    }
  };

  const handleFetchMembers = async (customKey) => {
    const keyToUse = (customKey || jiraProjectKey || '').trim().toUpperCase();
    if (!keyToUse) {
      setMemberError('Vui lòng nhập Jira Project Key (ví dụ: KAN, PROJ) để lấy danh sách thành viên.');
      return;
    }
    try {
      setLoadingMembers(true);
      setMemberError('');
      const data = await jiraApi.getMembers(keyToUse);
      const fetchedMembers = data.members || [];
      setMembers(fetchedMembers);

      if (!fetchedMembers || fetchedMembers.length === 0) {
        setMemberError('Không tìm thấy thành viên nào được cấp quyền trong dự án Jira này.');
      } else if (editableEpics && editableEpics.length > 0) {
        // TỰ ĐỘNG GÁN VIỆC CHO TỪNG STORY VÀ TASK THEO THẾ MẠNH & CHỐNG XUNG ĐỘT MERGE CODE
        await triggerAutoAssign(fetchedMembers);
      }
    } catch (err) {
      const msg =
        err?.response?.data?.message ||
        err?.message ||
        'Không thể lấy danh sách thành viên từ Jira. Vui lòng kiểm tra lại cấu hình API trong Settings!';
      setMemberError(msg);
    } finally {
      setLoadingMembers(false);
    }
  };

  const countAssignedToMember = (accountId) => {
    if (!editableEpics) return 0;
    let count = 0;
    editableEpics.forEach((epic) => {
      epic.stories?.forEach((story) => {
        if (story.assigneeId === accountId) count++;
        story.tasks?.forEach((task) => {
          if (task.assigneeId === accountId) count++;
        });
      });
    });
    return count;
  };

  const updateTaskAssignee = (epicIdx, storyIdx, taskIdx, member) => {
    setEditableEpics((prev) =>
      prev.map((epic, ei) => {
        if (ei !== epicIdx) return epic;
        return {
          ...epic,
          stories: epic.stories.map((story, si) => {
            if (si !== storyIdx) return story;
            return {
              ...story,
              tasks: story.tasks.map((task, ti) => {
                if (ti !== taskIdx) return task;
                return {
                  ...task,
                  assigneeId: member ? member.accountId : null,
                  assigneeName: member ? member.displayName : '',
                  assigneeAvatar: member ? member.avatarUrl : '',
                };
              }),
            };
          }),
        };
      })
    );
  };

  const updateStoryAssignee = (epicIdx, storyIdx, member) => {
    setEditableEpics((prev) =>
      prev.map((epic, ei) => {
        if (ei !== epicIdx) return epic;
        return {
          ...epic,
          stories: epic.stories.map((story, si) => {
            if (si !== storyIdx) return story;
            return {
              ...story,
              assigneeId: member ? member.accountId : null,
              assigneeName: member ? member.displayName : '',
              assigneeAvatar: member ? member.avatarUrl : '',
            };
          }),
        };
      })
    );
  };

  const handlePushToJira = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (!jiraProjectKey.trim()) {
      setPushError('Vui lòng nhập Jira Project Key (ví dụ: KAN, PROJ).');
      return;
    }
    if (!editableEpics || editableEpics.length === 0) {
      setPushError('Chưa có danh sách Epic để đẩy lên Jira.');
      return;
    }

    // Cơ chế chống tạo trùng Jira Issues (Luồng 7 / Section V)
    const hasAlreadyPushed =
      (jiraResult?.createdIssues && jiraResult.createdIssues.length > 0) ||
      editableEpics.some((ep) => ep.key || (ep.stories && ep.stories.some((st) => st.key)));

    if (hasAlreadyPushed) {
      const confirmRepush = window.confirm(
        '⚠️ Cảnh báo chống tạo trùng:\n' +
        'Dự án này đã có issues được đẩy lên Jira trước đó.\n' +
        'Nếu bạn tiếp tục đẩy, hệ thống sẽ tạo thêm một bộ issues mới trên Jira Cloud.\n\n' +
        'Bạn có chắc chắn muốn đẩy lại không?'
      );
      if (!confirmRepush) return;
    }

    try {
      setPushLoading(true);
      setPushError('');

      const res = await jiraApi.pushToJira({
        projectKey: jiraProjectKey.trim().toUpperCase(),
        epics: editableEpics,
        projectId: project?.id,
      });

      setJiraResult(res.data || res);
    } catch (err) {
      const msg =
        err?.response?.data?.message ||
        err?.message ||
        'Có lỗi xảy ra khi gọi Express và n8n để đẩy dữ liệu lên Jira.';
      setPushError(msg);
    } finally {
      setPushLoading(false);
    }
  };

  // Làm mới bản nháp để phân tích yêu cầu mới
  const handleResetAnalysis = () => {
    const isSure = window.confirm(
      'Bạn có chắc chắn muốn làm mới bản nháp để nhập yêu cầu mới?\nThao tác này sẽ xóa bản nháp trên giao diện hiện tại.'
    );
    if (!isSure) return;

    setRequirement('');
    setEditableEpics(null);
    setConfirmed(false);
    setJiraResult(null);
    setError('');
    setPushError('');
    loadedProjectIdRef.current = project?.id;
    if (project?.id) {
      try {
        localStorage.removeItem(`ai_jira_project_draft_${project.id}`);
      } catch (e) {
        console.warn('Lỗi khi xóa draft:', e);
      }
    }
  };

  // ── Flow 5: gọi AI ──────────────────────────────────────────────────────────
  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!requirement.trim()) {
      setError('Vui lòng nhập nội dung yêu cầu phần mềm.');
      return;
    }
    try {
      setLoading(true);
      setError('');
      setEditableEpics(null);
      setConfirmed(false);
      setJiraResult(null);
      if (project?.id) {
        try {
          localStorage.removeItem(`ai_jira_project_draft_${project.id}`);
        } catch (e) {
          console.warn('Lỗi khi xóa draft cũ:', e.message);
        }
      }

      const data = await analyzeRequirement(requirement.trim(), project?.id);
      setEditableEpics(normalizeEpics(data));
    } catch (err) {
      const msg =
        err?.response?.data?.message ||
        err?.message ||
        'Đã có lỗi xảy ra khi kết nối tới dịch vụ AI.';
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  // ── Flow 6: helpers cập nhật state editableEpics (immutable) ────────────────

  const updateEpicField = (epicIdx, field, value) => {
    setEditableEpics((prev) =>
      prev.map((epic, ei) => (ei === epicIdx ? { ...epic, [field]: value } : epic))
    );
  };

  const updateStoryField = (epicIdx, storyIdx, field, value) => {
    setEditableEpics((prev) =>
      prev.map((epic, ei) => {
        if (ei !== epicIdx) return epic;
        return {
          ...epic,
          stories: epic.stories.map((story, si) =>
            si === storyIdx ? { ...story, [field]: value } : story
          ),
        };
      })
    );
  };

  const updateTaskField = (epicIdx, storyIdx, taskIdx, field, value) => {
    setEditableEpics((prev) =>
      prev.map((epic, ei) => {
        if (ei !== epicIdx) return epic;
        return {
          ...epic,
          stories: epic.stories.map((story, si) => {
            if (si !== storyIdx) return story;
            return {
              ...story,
              tasks: story.tasks.map((task, ti) =>
                ti === taskIdx ? { ...task, [field]: value } : task
              ),
            };
          }),
        };
      })
    );
  };

  const addStory = async (epicIdx) => {
    if (isMutating || confirmed) return;
    const currentEpics = editableEpics;
    const targetEpic = currentEpics?.[epicIdx];
    if (!targetEpic) return;

    // Cập nhật optimistic tại client để giao diện phản hồi 0ms
    const newStoryId = `epic-${epicIdx}-story-${Date.now()}`;
    const newStory = {
      id: newStoryId,
      parentId: targetEpic.id,
      level: 2,
      type: 'Story',
      title: 'User Story mới',
      description: '',
      assigneeId: null,
      assigneeName: '',
      assigneeAvatar: '',
      tasks: [],
    };
    setEditableEpics((prev) =>
      prev.map((epic, ei) => (ei === epicIdx ? { ...epic, stories: [...(epic.stories || []), newStory] } : epic))
    );

    // Kích hoạt đồng bộ sang n8n Flow 6
    try {
      setIsMutating(true);
      const res = await mutateStoryTaskApi({
        action: 'ADD',
        targetType: 'STORY',
        epicId: targetEpic.id,
        epics: currentEpics,
      });
      if (res && (res.epics || res.treeData)) {
        setEditableEpics(normalizeEpics(res.epics || res.treeData));
      }
    } catch (err) {
      console.warn('[RequirementAnalyzer] Flow 6 ADD story chạy qua local state an toàn:', err.message);
    } finally {
      setIsMutating(false);
    }
  };

  const deleteStory = async (epicIdx, storyIdx) => {
    if (isMutating || confirmed) return;
    const currentEpics = editableEpics;
    const targetEpic = currentEpics?.[epicIdx];
    const targetStory = targetEpic?.stories?.[storyIdx];
    if (!targetEpic || !targetStory) return;

    // Cập nhật optimistic
    setEditableEpics((prev) =>
      prev.map((epic, ei) => {
        if (ei !== epicIdx) return epic;
        return {
          ...epic,
          stories: epic.stories.filter((_, si) => si !== storyIdx),
        };
      })
    );

    try {
      setIsMutating(true);
      const res = await mutateStoryTaskApi({
        action: 'DELETE',
        targetType: 'STORY',
        epicId: targetEpic.id,
        storyId: targetStory.id,
        epics: currentEpics,
      });
      if (res && (res.epics || res.treeData)) {
        setEditableEpics(normalizeEpics(res.epics || res.treeData));
      }
    } catch (err) {
      console.warn('[RequirementAnalyzer] Flow 6 DELETE story chạy qua local state an toàn:', err.message);
    } finally {
      setIsMutating(false);
    }
  };

  const addAcceptanceCriterion = (epicIdx, storyIdx) => {
    if (confirmed) return;
    setEditableEpics((prev) =>
      prev.map((epic, ei) => {
        if (ei !== epicIdx) return epic;
        return {
          ...epic,
          stories: epic.stories.map((story, si) => {
            if (si !== storyIdx) return story;
            const currentAc = story.acceptanceCriteria || story.acceptance_criteria || [];
            const newAc = [
              ...currentAc,
              'Given [điều kiện tiền đề], When [thao tác thực hiện], Then [kết quả kiểm thử mong đợi]'
            ];
            return {
              ...story,
              acceptanceCriteria: newAc,
              acceptance_criteria: newAc,
            };
          }),
        };
      })
    );
  };

  const updateAcceptanceCriterion = (epicIdx, storyIdx, acIdx, value) => {
    if (confirmed) return;
    setEditableEpics((prev) =>
      prev.map((epic, ei) => {
        if (ei !== epicIdx) return epic;
        return {
          ...epic,
          stories: epic.stories.map((story, si) => {
            if (si !== storyIdx) return story;
            const currentAc = [...(story.acceptanceCriteria || story.acceptance_criteria || [])];
            currentAc[acIdx] = value;
            return {
              ...story,
              acceptanceCriteria: currentAc,
              acceptance_criteria: currentAc,
            };
          }),
        };
      })
    );
  };

  const deleteAcceptanceCriterion = (epicIdx, storyIdx, acIdx) => {
    if (confirmed) return;
    setEditableEpics((prev) =>
      prev.map((epic, ei) => {
        if (ei !== epicIdx) return epic;
        return {
          ...epic,
          stories: epic.stories.map((story, si) => {
            if (si !== storyIdx) return story;
            const currentAc = (story.acceptanceCriteria || story.acceptance_criteria || []).filter((_, idx) => idx !== acIdx);
            return {
              ...story,
              acceptanceCriteria: currentAc,
              acceptance_criteria: currentAc,
            };
          }),
        };
      })
    );
  };

  const addTask = async (epicIdx, storyIdx) => {
    if (isMutating || confirmed) return;
    const currentEpics = editableEpics;
    const targetEpic = currentEpics?.[epicIdx];
    const targetStory = targetEpic?.stories?.[storyIdx];
    if (!targetEpic || !targetStory) return;

    // Cập nhật optimistic
    const newTaskId = `task-${Date.now()}`;
    const newTask = {
      id: newTaskId,
      parentId: targetStory.id,
      level: 3,
      type: 'Task',
      title: 'Task mới',
      description: '',
      assigneeId: null,
      assigneeName: '',
      assigneeAvatar: '',
    };
    setEditableEpics((prev) =>
      prev.map((epic, ei) => {
        if (ei !== epicIdx) return epic;
        return {
          ...epic,
          stories: epic.stories.map((story, si) => {
            if (si !== storyIdx) return story;
            return { ...story, tasks: [...(story.tasks || []), newTask] };
          }),
        };
      })
    );

    try {
      setIsMutating(true);
      const res = await mutateStoryTaskApi({
        action: 'ADD',
        targetType: 'TASK',
        epicId: targetEpic.id,
        storyId: targetStory.id,
        epics: currentEpics,
      });
      if (res && (res.epics || res.treeData)) {
        setEditableEpics(normalizeEpics(res.epics || res.treeData));
      }
    } catch (err) {
      console.warn('[RequirementAnalyzer] Flow 6 ADD task chạy qua local state an toàn:', err.message);
    } finally {
      setIsMutating(false);
    }
  };

  const deleteTask = async (epicIdx, storyIdx, taskIdx) => {
    if (isMutating || confirmed) return;
    const currentEpics = editableEpics;
    const targetEpic = currentEpics?.[epicIdx];
    const targetStory = targetEpic?.stories?.[storyIdx];
    const targetTask = targetStory?.tasks?.[taskIdx];
    if (!targetEpic || !targetStory || !targetTask) return;

    // Cập nhật optimistic
    setEditableEpics((prev) =>
      prev.map((epic, ei) => {
        if (ei !== epicIdx) return epic;
        return {
          ...epic,
          stories: epic.stories.map((story, si) => {
            if (si !== storyIdx) return story;
            return { ...story, tasks: story.tasks.filter((_, ti) => ti !== taskIdx) };
          }),
        };
      })
    );

    try {
      setIsMutating(true);
      const res = await mutateStoryTaskApi({
        action: 'DELETE',
        targetType: 'TASK',
        epicId: targetEpic.id,
        storyId: targetStory.id,
        taskId: targetTask.id,
        epics: currentEpics,
      });
      if (res && (res.epics || res.treeData)) {
        setEditableEpics(normalizeEpics(res.epics || res.treeData));
      }
    } catch (err) {
      console.warn('[RequirementAnalyzer] Flow 6 DELETE task chạy qua local state an toàn:', err.message);
    } finally {
      setIsMutating(false);
    }
  };

  const handleSyncStoryField = async (epicIdx, storyIdx, field, value) => {
    if (confirmed) return;
    const targetStory = editableEpics?.[epicIdx]?.stories?.[storyIdx];
    if (!targetStory || !targetStory.id) return;
    try {
      await mutateStoryTaskApi({
        action: 'UPDATE',
        targetType: 'STORY',
        storyId: targetStory.id,
        epics: editableEpics,
        data: { [field]: value },
      });
    } catch (err) {
      console.warn('[RequirementAnalyzer] Flow 6 UPDATE story chạy qua local state an toàn:', err.message);
    }
  };

  const handleSyncTaskField = async (epicIdx, storyIdx, taskIdx, field, value) => {
    if (confirmed) return;
    const targetTask = editableEpics?.[epicIdx]?.stories?.[storyIdx]?.tasks?.[taskIdx];
    if (!targetTask || !targetTask.id) return;
    try {
      await mutateStoryTaskApi({
        action: 'UPDATE',
        targetType: 'TASK',
        taskId: targetTask.id,
        epics: editableEpics,
        data: { [field]: value },
      });
    } catch (err) {
      console.warn('[RequirementAnalyzer] Flow 6 UPDATE task chạy qua local state an toàn:', err.message);
    }
  };

  // ── Tính toán số liệu thống kê Agile KPI (Story Points & Effort) ─────────────
  const totalEpicsCount = editableEpics?.length || 0;
  let totalStoriesCount = 0;
  let totalTasksCount = 0;
  let totalStoryPointsCount = 0;
  let totalEstimatedHoursCount = 0;

  if (editableEpics && Array.isArray(editableEpics)) {
    editableEpics.forEach((e) => {
      const stories = e.stories || [];
      totalStoriesCount += stories.length;
      stories.forEach((s) => {
        totalStoryPointsCount += Number(s.storyPoints || s.story_points || 0);
        totalEstimatedHoursCount += Number(s.estimatedHours || s.estimated_hours || 0);
        const tasks = s.tasks || [];
        totalTasksCount += tasks.length;
      });
    });
  }

  // ── Render ──────────────────────────────────────────────────────────────────
  return (
    <div className="card requirement-analyzer-card">
      {/* Header */}
      <div className="card-header">
        <div className="card-title-group">
          <Layers className="card-icon text-primary" size={20} />
          <h3>Phân tích Yêu cầu Phần mềm bằng AI</h3>
        </div>
      </div>

      <div className="card-body">
        <p className="text-muted">
          Nhập mô tả yêu cầu tính năng bằng ngôn ngữ tự nhiên bên dưới. Hệ thống AI sẽ phân tích
          và tự động bóc tách thành cấu trúc{' '}
          <strong>Epic → User Story → Task</strong>.
        </p>

        {error && (
          <div className="alert alert-error">
            <AlertCircle size={18} className="alert-icon" />
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
              <span>{error}</span>
              {(error.includes('n8n') || error.includes('5678')) && (
                <small style={{ color: '#fca5a5', lineHeight: 1.4 }}>
                  💡 <strong>Gợi ý khắc phục:</strong> Đảm bảo máy chủ tự động hóa n8n đang hoạt động tại{' '}
                  <code>http://localhost:5678</code> và workflow <code>ai-requirement</code> đã được bật (Active).
                </small>
              )}
            </div>
          </div>
        )}

        {/* ── Form nhập requirement ─────────────────────────────────────────── */}
        <form onSubmit={handleSubmit} className="analyzer-form">
          <div className="form-group">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
              <label htmlFor="requirement-input" style={{ margin: 0 }}>Nội dung Yêu cầu (Requirement)</label>
              {!confirmed && (
                <button
                  type="button"
                  className="btn btn-sm btn-outline"
                  style={{ fontSize: '0.8rem', padding: '0.2rem 0.6rem', cursor: 'pointer' }}
                  onClick={() =>
                    setRequirement(
                      'Xây dựng hệ thống cho phép khách hàng đặt xe qua ứng dụng di động, tự động định vị GPS và tìm tài xế gần nhất trong bán kính 3km, tính toán cước phí chuyến đi theo quãng đường và thời gian thực, hỗ trợ thanh toán qua Ví điện tử MoMo/ZaloPay hoặc Tiền mặt, đồng thời cho phép khách hàng chấm điểm tài xế từ 1 đến 5 sao và viết bình luận sau khi hoàn thành chuyến đi.'
                    )
                  }
                  title="Nạp nhanh bộ yêu cầu mẫu SmartRide App theo kịch bản nghiệm thu"
                >
                  ⚡ Nạp yêu cầu mẫu SmartRide
                </button>
              )}
            </div>
            <textarea
              id="requirement-input"
              className="form-control analyzer-textarea"
              rows={5}
              value={requirement}
              onChange={(e) => setRequirement(e.target.value)}
              placeholder="Ví dụ: Hệ thống cho phép người dùng đăng ký, đăng nhập bằng Email hoặc Google, khôi phục mật khẩu qua Email OTP..."
              disabled={loading || confirmed}
            />
          </div>

          <div className="analyzer-actions" style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={loading || !requirement.trim() || confirmed}
              id="btn-analyze-ai"
            >
              {loading ? (
                <span className="btn-loading-content">
                  <span className="btn-spinner"></span>
                  <span>AI đang phân tích...</span>
                </span>
              ) : (
                <span className="btn-content">
                  <Layers size={16} />
                  <span>Phân tích bằng AI</span>
                </span>
              )}
            </button>
            {(editableEpics !== null || confirmed || jiraResult !== null) && (
              <button
                type="button"
                className="btn btn-outline"
                onClick={handleResetAnalysis}
                title="Xóa kết quả hiện tại để phân tích yêu cầu mới"
                id="btn-reset-analysis"
                style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem' }}
              >
                <RefreshCw size={15} />
                <span>Phân tích yêu cầu mới</span>
              </button>
            )}
          </div>
        </form>

        {/* Loading */}
        {loading && (
          <div className="loading-container">
            <div className="spinner"></div>
            <p>Đang gửi yêu cầu tới AI Agent để xử lý và phân tách...</p>
          </div>
        )}

        {/* ── Kết quả + chỉnh sửa (Flow 5 + 6) ───────────────────────────────── */}
        {editableEpics !== null && (
          <div className="analysis-results-section">
            {/* Tiêu đề kết quả + trạng thái xác nhận */}
            <div className="results-header">
              <div className="results-title-group">
                <FileText size={18} className="text-primary" />
                <h4>Kết quả Phân tích Requirement</h4>
              </div>
              <div className="results-header-right">
                <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', marginRight: '0.5rem' }}>
                  <button
                    type="button"
                    className="btn btn-sm btn-outline"
                    style={{ fontSize: '0.75rem', padding: '0.2rem 0.5rem' }}
                    onClick={handleExpandAll}
                    title="Mở rộng tất cả các nhánh Epic và Story"
                  >
                    Mở rộng tất cả
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-outline"
                    style={{ fontSize: '0.75rem', padding: '0.2rem 0.5rem' }}
                    onClick={handleCollapseAll}
                    title="Thu gọn tất cả các nhánh"
                  >
                    Thu gọn tất cả
                  </button>
                </div>
                <span className="badge badge-success">
                  {editableEpics.length} Epic{editableEpics.length !== 1 ? 's' : ''} được bóc tách
                </span>
                {confirmed && (
                  <span className="badge badge-confirmed">
                    <CheckCircle2 size={13} />
                    Đã xác nhận
                  </span>
                )}
              </div>
            </div>

            {/* Banner trạng thái xác nhận */}
            {confirmed && (
              <div className="confirmed-banner">
                <CheckCircle2 size={20} className="confirmed-banner-icon" />
                <div>
                  <strong>Kết quả đã được xác nhận.</strong>
                  <p>Bạn có thể nhấn "Chỉnh sửa lại" để mở khoá và tiếp tục điều chỉnh.</p>
                </div>
              </div>
            )}

            {/* Agile KPI Summary Row */}
            <div className="agile-kpi-summary-row">
              <div className="agile-kpi-pill">
                <Layers size={14} className="kpi-icon-epic" />
                <span><strong>{totalEpicsCount}</strong> Epics</span>
              </div>
              <div className="agile-kpi-pill">
                <Bookmark size={14} className="kpi-icon-story" />
                <span><strong>{totalStoriesCount}</strong> Stories</span>
              </div>
              <div className="agile-kpi-pill">
                <CheckSquare size={14} className="kpi-icon-task" />
                <span><strong>{totalTasksCount}</strong> Tasks</span>
              </div>
              <div className="agile-kpi-pill agile-kpi-pill--highlight" title="Tổng độ phức tạp Story Points theo dãy Fibonacci">
                <Zap size={14} className="kpi-icon-sp" />
                <span>Tổng ước lượng: <strong>{totalStoryPointsCount}</strong> SP</span>
              </div>
              <div className="agile-kpi-pill" title="Tổng thời gian làm việc ước tính">
                <Clock size={14} className="kpi-icon-time" />
                <span>Thời gian: <strong>{totalEstimatedHoursCount}</strong> giờ (~{parseFloat((totalEstimatedHoursCount / 8).toFixed(1))} man-day)</span>
              </div>
            </div>

            {/* Nếu API trả về epics chuẩn */}
            {editableEpics.length > 0 ? (
              <div className="epics-container">
                {editableEpics.map((epic, epicIdx) => (
                  <div key={epic.id} className={`epic-card${confirmed ? ' epic-card--locked' : ''}`}>
                    {/* ── Epic header ─────────────────────────────────────── */}
                    <div className="epic-header">
                      <div className="epic-title-container">
                        <div className="epic-icon-wrapper">
                          <Layers size={20} className="epic-icon" />
                        </div>
                        <div className="epic-fields">
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                            <span className="badge badge-primary-subtle">EPIC</span>
                            {epic.key && (
                              <span className="jira-key-badge">{epic.key}</span>
                            )}
                          </div>
                          {confirmed ? (
                            <>
                              <h4 className="epic-name">{epic.title}</h4>
                              {epic.description && (
                                <p className="epic-desc">{epic.description}</p>
                              )}
                            </>
                          ) : (
                            <>
                              <input
                                type="text"
                                className="form-control edit-field-title edit-field-epic-title"
                                value={epic.title}
                                onChange={(e) =>
                                  updateEpicField(epicIdx, 'title', e.target.value)
                                }
                                placeholder="Tên Epic (VD: Quản lý Bảo mật & Phiên làm việc)"
                              />
                              <textarea
                                className="form-control edit-field-desc edit-field-epic-desc"
                                value={epic.description}
                                onChange={(e) =>
                                  updateEpicField(epicIdx, 'description', e.target.value)
                                }
                                placeholder="Mô tả mục tiêu của Epic (tuỳ chọn)"
                                rows={2}
                              />
                            </>
                          )}
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                        <span className="badge badge-outline">
                          {epic.stories.length} User{' '}
                          {epic.stories.length === 1 ? 'Story' : 'Stories'}
                        </span>
                        <button
                          type="button"
                          className="btn-toggle-expand"
                          onClick={() => toggleEpicExpand(epic.id, epicIdx)}
                          title={isEpicExpanded(epic.id, epicIdx) ? 'Thu gọn Epic' : 'Mở rộng Epic'}
                        >
                          {isEpicExpanded(epic.id, epicIdx) ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                        </button>
                      </div>
                    </div>

                    {/* ── Stories ─────────────────────────────────────────── */}
                    {isEpicExpanded(epic.id, epicIdx) && (
                      <div className="stories-list">
                        {epic.stories.map((story, storyIdx) => (
                          <div
                            key={story.id}
                            className={`story-card${confirmed ? ' story-card--locked' : ''}`}
                          >
                            {/* Story header */}
                            <div className="story-header">
                              <div className="story-icon-wrapper">
                                <Bookmark size={16} className="story-icon" />
                              </div>
                              <div className="story-fields">
                                <div className="story-badge-row">
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                                    <button
                                      type="button"
                                      className="btn-toggle-expand btn-toggle-expand-sm"
                                      onClick={() => toggleStoryExpand(story.id, storyIdx)}
                                      title={isStoryExpanded(story.id, storyIdx) ? 'Thu gọn Tasks' : 'Mở rộng Tasks'}
                                    >
                                      {isStoryExpanded(story.id, storyIdx) ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                                    </button>
                                    <span className="badge badge-accent-subtle">STORY</span>
                                    {story.key && (
                                      <span className="jira-key-badge">{story.key}</span>
                                    )}
                                    <span className="badge badge-outline" style={{ fontSize: '0.72rem', padding: '1px 6px' }}>
                                      {story.tasks.length} {story.tasks.length === 1 ? 'Task' : 'Tasks'}
                                    </span>
                                    <span className="badge badge-sp" title={story.complexityReason ? `Độ phức tạp: ${story.complexityReason}` : 'Story Points & Thời gian ước tính'}>
                                      <Zap size={11} />
                                      <span>{story.storyPoints || 3} SP ({story.estimatedHours || 8}h)</span>
                                    </span>
                                    {confirmed && story.complexityReason && (
                                      <span className="complexity-reason-tag" title={story.complexityReason}>
                                        💡 {story.complexityReason}
                                      </span>
                                    )}
                                  {members.length > 0 && (
                                    <div
                                      className="story-assignee-select-wrap"
                                      title={story.assignmentReason || "Gán thành viên Jira cho Story này (Hệ thống đã tự động gán theo thế mạnh)"}
                                    >
                                      <User size={12} className="text-muted" />
                                      <select
                                        className="story-assignee-select"
                                        value={story.assigneeId || ''}
                                        onChange={(e) => {
                                          const selected = members.find((m) => m.accountId === e.target.value);
                                          updateStoryAssignee(epicIdx, storyIdx, selected || null);
                                        }}
                                      >
                                        <option value="">👤 Giao Story (Tùy chọn)</option>
                                        {members.map((m) => (
                                          <option key={m.accountId} value={m.accountId}>
                                            {m.displayName} {m.primaryStrength ? `(${m.primaryStrength})` : ''}
                                          </option>
                                        ))}
                                      </select>
                                    </div>
                                  )}
                                  {story.assigneeName && members.length === 0 && (
                                    <span className="task-assignee-badge">
                                      <UserCheck size={11} />
                                      <span>{story.assigneeName}</span>
                                    </span>
                                  )}
                                </div>
                                {!confirmed && (
                                  <button
                                    type="button"
                                    className="btn-icon btn-icon-danger"
                                    title="Xóa Story này"
                                    onClick={() => deleteStory(epicIdx, storyIdx)}
                                  >
                                    <Trash2 size={14} />
                                  </button>
                                )}
                              </div>
                              {confirmed ? (
                                <>
                                  <h5 className="story-name">{story.title}</h5>
                                  {story.description && (
                                    <p className="story-desc">{story.description}</p>
                                  )}
                                </>
                              ) : (
                                <>
                                  <input
                                    type="text"
                                    className="form-control edit-field-title edit-field-story-title"
                                    value={story.title}
                                    onChange={(e) =>
                                      updateStoryField(epicIdx, storyIdx, 'title', e.target.value)
                                    }
                                    onBlur={(e) =>
                                      handleSyncStoryField(epicIdx, storyIdx, 'title', e.target.value)
                                    }
                                    placeholder="Tên User Story"
                                  />
                                  <textarea
                                    className="form-control edit-field-desc edit-field-story-desc"
                                    value={story.description}
                                    onChange={(e) =>
                                      updateStoryField(
                                        epicIdx,
                                        storyIdx,
                                        'description',
                                        e.target.value
                                      )
                                    }
                                    onBlur={(e) =>
                                      handleSyncStoryField(
                                        epicIdx,
                                        storyIdx,
                                        'description',
                                        e.target.value
                                      )
                                    }
                                    placeholder="Mô tả User Story (tuỳ chọn)"
                                    rows={2}
                                  />
                                  <div className="story-estimation-edit-bar">
                                    <div className="estimation-sp-select-wrap" title="Chọn Story Points Agile theo Fibonacci">
                                      <Zap size={12} className="text-amber-500" />
                                      <select
                                        className="estimation-sp-select"
                                        value={story.storyPoints || 3}
                                        onChange={(e) => {
                                          const pts = parseInt(e.target.value, 10);
                                          const hoursMap = { 1: 2, 2: 4, 3: 8, 5: 16, 8: 32, 13: 48 };
                                          updateStoryField(epicIdx, storyIdx, 'storyPoints', pts);
                                          updateStoryField(epicIdx, storyIdx, 'estimatedHours', hoursMap[pts] || pts * 4);
                                        }}
                                      >
                                        <option value={1}>1 SP (2h - Rất dễ)</option>
                                        <option value={2}>2 SP (4h - Dễ)</option>
                                        <option value={3}>3 SP (8h - Vừa)</option>
                                        <option value={5}>5 SP (16h - Phức tạp)</option>
                                        <option value={8}>8 SP (32h - Rất phức tạp)</option>
                                        <option value={13}>13 SP (48h - Epic nhỏ)</option>
                                      </select>
                                    </div>
                                    <div className="estimation-hours-input-wrap" title="Số giờ làm việc ước lượng">
                                      <span style={{ fontSize: '0.75rem', color: '#64748b' }}>⏱️</span>
                                      <input
                                        type="number"
                                        min="1"
                                        max="200"
                                        className="estimation-hours-input"
                                        value={story.estimatedHours || 8}
                                        onChange={(e) => updateStoryField(epicIdx, storyIdx, 'estimatedHours', parseInt(e.target.value, 10) || 1)}
                                        placeholder="Giờ"
                                      />
                                      <span style={{ fontSize: '0.72rem', color: '#64748b' }}>giờ</span>
                                    </div>
                                    <input
                                      type="text"
                                      className="estimation-reason-input"
                                      value={story.complexityReason || ''}
                                      onChange={(e) => updateStoryField(epicIdx, storyIdx, 'complexityReason', e.target.value)}
                                      placeholder="Lý do độ phức tạp (VD: Cần tích hợp API và bảo mật)"
                                    />
                                  </div>
                                </>
                              )}
                            </div>
                          </div>

                          {/* ── Tasks & Acceptance Criteria (Chỉ render khi Story được mở rộng - Luồng 5 Step 12) ── */}
                          {isStoryExpanded(story.id, storyIdx) && (
                            <>
                              {/* ── Tiêu chí nghiệm thu (Acceptance Criteria - BDD) ── */}
                              <div className="acceptance-criteria-container">
                                <div className="acceptance-criteria-header">
                                  <div className="ac-header-left">
                                    <CheckCircle2 size={13} className="text-primary" />
                                    <span className="ac-title">Tiêu chí chấp nhận (Acceptance Criteria - BDD)</span>
                                    <span className="badge badge-outline" style={{ fontSize: '0.68rem', padding: '1px 5px' }}>
                                      {(story.acceptanceCriteria || story.acceptance_criteria || []).length} AC
                                    </span>
                                  </div>
                                  {!confirmed && (
                                    <button
                                      type="button"
                                      className="btn-add-ac"
                                      onClick={() => addAcceptanceCriterion(epicIdx, storyIdx)}
                                      title="Thêm tiêu chí nghiệm thu Given/When/Then"
                                    >
                                      <Plus size={12} />
                                      <span>Thêm AC</span>
                                    </button>
                                  )}
                                </div>

                                <div className="acceptance-criteria-list">
                                  {(story.acceptanceCriteria || story.acceptance_criteria || []).length === 0 ? (
                                    <div className="ac-empty-hint">
                                      <span>Chưa có tiêu chí nghiệm thu nào.</span>
                                      {!confirmed && (
                                        <button
                                          type="button"
                                          className="btn-link-action"
                                          onClick={() => addAcceptanceCriterion(epicIdx, storyIdx)}
                                        >
                                          + Thêm tiêu chí BDD đầu tiên
                                        </button>
                                      )}
                                    </div>
                                  ) : (
                                    (story.acceptanceCriteria || story.acceptance_criteria || []).map((ac, acIdx) => (
                                      <div key={acIdx} className="ac-item">
                                        <span className="ac-index">AC {acIdx + 1}</span>
                                        {confirmed ? (
                                          <div className="ac-text-confirmed">
                                            {renderFormattedBdd(ac)}
                                          </div>
                                        ) : (
                                          <div className="ac-edit-wrap">
                                            <input
                                              type="text"
                                              className="form-control ac-input"
                                              value={ac}
                                              onChange={(e) =>
                                                updateAcceptanceCriterion(epicIdx, storyIdx, acIdx, e.target.value)
                                              }
                                              placeholder="Given [tiền đề], When [thao tác], Then [kết quả]"
                                            />
                                            <button
                                              type="button"
                                              className="btn-icon btn-icon-danger btn-ac-delete"
                                              onClick={() => deleteAcceptanceCriterion(epicIdx, storyIdx, acIdx)}
                                              title="Xóa tiêu chí này"
                                            >
                                              <Trash2 size={12} />
                                            </button>
                                          </div>
                                        )}
                                      </div>
                                    ))
                                  )}
                                </div>
                              </div>

                              <div className="tasks-container">
                              <span className="tasks-label">
                                Tasks ({story.tasks.length}):
                              </span>
                              <div className="tasks-list">
                                {story.tasks.map((task, taskIdx) => (
                                  <div key={task.id} className="task-item task-item--editable">
                                    <div className="task-left">
                                      <CheckSquare size={15} className="task-icon" />
                                      {confirmed ? (
                                        <div className="task-title-confirmed">
                                          {task.key && (
                                            <span className="jira-key-badge" style={{ marginRight: '0.4rem', fontSize: '0.72rem', padding: '1px 5px' }}>
                                              {task.key}
                                            </span>
                                          )}
                                          <span>{task.title}</span>
                                          <span className="badge badge-sp-task" title={task.complexityReason ? `Độ phức tạp: ${task.complexityReason}` : 'Ước lượng Task'}>
                                            ⚡ {task.storyPoints || 2} SP ({task.estimatedHours || 4}h)
                                          </span>
                                          {task.description && (
                                            <span className="task-subdesc-muted"> — {task.description}</span>
                                          )}
                                          {task.complexityReason && (
                                            <span className="task-complexity-reason-inline" title={task.complexityReason}> — 💡 {task.complexityReason}</span>
                                          )}
                                        </div>
                                      ) : (
                                        <div className="task-edit-fields">
                                          <input
                                            type="text"
                                            className="form-control edit-field-title edit-field-task-title"
                                            value={task.title}
                                            onChange={(e) =>
                                              updateTaskField(
                                                epicIdx,
                                                storyIdx,
                                                taskIdx,
                                                'title',
                                                e.target.value
                                              )
                                            }
                                            onBlur={(e) =>
                                              handleSyncTaskField(
                                                epicIdx,
                                                storyIdx,
                                                taskIdx,
                                                'title',
                                                e.target.value
                                              )
                                            }
                                            placeholder="Tên Task"
                                          />
                                          <input
                                            type="text"
                                            className="form-control edit-field-subdesc"
                                            value={task.description}
                                            onChange={(e) =>
                                              updateTaskField(
                                                epicIdx,
                                                storyIdx,
                                                taskIdx,
                                                'description',
                                                e.target.value
                                              )
                                            }
                                            onBlur={(e) =>
                                              handleSyncTaskField(
                                                epicIdx,
                                                storyIdx,
                                                taskIdx,
                                                'description',
                                                e.target.value
                                              )
                                            }
                                            placeholder="Mô tả ngắn (tuỳ chọn)"
                                          />
                                          <div className="task-estimation-edit-bar">
                                            <select
                                              className="task-sp-select"
                                              value={task.storyPoints || 2}
                                              onChange={(e) => {
                                                const pts = parseInt(e.target.value, 10);
                                                const hoursMap = { 1: 2, 2: 4, 3: 8, 5: 16 };
                                                updateTaskField(epicIdx, storyIdx, taskIdx, 'storyPoints', pts);
                                                updateTaskField(epicIdx, storyIdx, taskIdx, 'estimatedHours', hoursMap[pts] || pts * 2);
                                              }}
                                              title="Story Points của Task"
                                            >
                                              <option value={1}>1 SP (2h)</option>
                                              <option value={2}>2 SP (4h)</option>
                                              <option value={3}>3 SP (8h)</option>
                                              <option value={5}>5 SP (16h)</option>
                                            </select>
                                            <input
                                              type="number"
                                              min="1"
                                              max="80"
                                              className="task-hours-input"
                                              value={task.estimatedHours || 4}
                                              onChange={(e) => updateTaskField(epicIdx, storyIdx, taskIdx, 'estimatedHours', parseInt(e.target.value, 10) || 1)}
                                              title="Số giờ thực hiện Task"
                                            />
                                            <span style={{ fontSize: '0.7rem', color: '#64748b' }}>h</span>
                                            <input
                                              type="text"
                                              className="task-reason-input"
                                              value={task.complexityReason || ''}
                                              onChange={(e) => updateTaskField(epicIdx, storyIdx, taskIdx, 'complexityReason', e.target.value)}
                                              placeholder="Lý do độ phức tạp Task"
                                            />
                                          </div>
                                        </div>
                                      )}
                                    </div>

                                    <div className="task-right-actions">
                                      {/* Luồng 8: Assignee Selector cho Task (Tự động gán thông minh) */}
                                      {members.length > 0 ? (
                                        <div
                                          className="task-assignee-select-wrap"
                                          title={task.assignmentReason || "Thành viên phụ trách Task (Tự động gán theo thế mạnh & gom nhóm chống conflict code)"}
                                        >
                                          <User size={12} className="text-muted" />
                                          <select
                                            className="task-assignee-select"
                                            value={task.assigneeId || ''}
                                            onChange={(e) => {
                                              const selected = members.find((m) => m.accountId === e.target.value);
                                              updateTaskAssignee(epicIdx, storyIdx, taskIdx, selected || null);
                                            }}
                                          >
                                            <option value="">👤 Chưa giao</option>
                                            {members.map((m) => (
                                              <option key={m.accountId} value={m.accountId}>
                                                {m.displayName} {m.primaryStrength ? `(${m.primaryStrength})` : ''}
                                              </option>
                                            ))}
                                          </select>
                                        </div>
                                      ) : task.assigneeName ? (
                                        <span className="task-assignee-badge">
                                          <UserCheck size={11} />
                                          <span>{task.assigneeName}</span>
                                        </span>
                                      ) : null}

                                      {!confirmed && (
                                        <button
                                          type="button"
                                          className="btn-icon btn-icon-danger"
                                          title="Xóa Task này"
                                          onClick={() => deleteTask(epicIdx, storyIdx, taskIdx)}
                                        >
                                          <Trash2 size={13} />
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                ))}
                              </div>

                              {/* Thêm Task */}
                              {!confirmed && (
                                <button
                                  type="button"
                                  className="btn-add-item"
                                  onClick={() => addTask(epicIdx, storyIdx)}
                                >
                                  <Plus size={14} />
                                  <span>Thêm Task</span>
                                </button>
                              )}
                            </div>
                          </>
                        )}
                        </div>
                      ))}

                      {/* Thêm Story */}
                      {!confirmed && (
                        <button
                          type="button"
                          className="btn-add-item btn-add-story"
                          onClick={() => addStory(epicIdx)}
                        >
                          <Plus size={14} />
                          <span>Thêm Story</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ))}
              </div>
            ) : (
              /* Fallback */
              <div className="raw-response-fallback">
                <p className="text-muted">Đã nhận phản hồi từ AI Agent:</p>
                <pre className="json-code-block">
                  {JSON.stringify(editableEpics, null, 2)}
                </pre>
              </div>
            )}

            {/* ── Nút hành động chính (Flow 6) ─────────────────────────────── */}
            <div className="validation-actions">
              {!confirmed ? (
                <button
                  type="button"
                  className="btn btn-primary btn-confirm"
                  onClick={() => setConfirmed(true)}
                >
                  <Lock size={16} />
                  <span>Xác nhận kết quả</span>
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-outline btn-reopen"
                  onClick={() => {
                    setConfirmed(false);
                    setJiraResult(null);
                  }}
                >
                  <Unlock size={16} />
                  <span>Chỉnh sửa lại</span>
                </button>
              )}
            </div>

            {/* ── Flow 7: Tích hợp Jira (Push to Jira qua n8n) ──────────────── */}
            {confirmed && (
              <div className="jira-integration-section">
                <div className="jira-integration-header">
                  <div className="jira-title-group">
                    <CloudUpload className="text-primary" size={24} />
                    <div>
                      <h4>Đẩy dữ liệu lên Jira Cloud</h4>
                      <span className="text-muted" style={{ fontSize: '0.85rem' }}>
                        Tự động khởi tạo cây phân cấp <strong>Epic ➔ Story ➔ Sub-task</strong> trên Jira Cloud
                      </span>
                    </div>
                  </div>
                </div>

                {pushError && (
                  <div className="alert alert-error">
                    <AlertCircle size={18} className="alert-icon" />
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', width: '100%' }}>
                      <span>{pushError}</span>
                      {pushError.includes('Cài đặt') && (
                        <Link
                          to="/settings"
                          className="btn btn-outline"
                          style={{
                            width: 'fit-content',
                            padding: '0.35rem 0.85rem',
                            fontSize: '0.8rem',
                            borderColor: 'var(--border-medium)',
                            color: 'var(--primary)',
                          }}
                        >
                          ⚙️ Đi tới trang Cài đặt (Settings)
                        </Link>
                      )}
                    </div>
                  </div>
                )}

                {/* ── Danh sách thành viên Jira (Team Members / Assignees) ── */}
                <div className="jira-members-section">
                  <div className="jira-members-header">
                    <div className="jira-members-title-group">
                      <Users className="text-primary" size={20} />
                      <div>
                        <h5 className="jira-members-title-heading">
                          Thành viên dự án Jira (Phân công người thực hiện)
                        </h5>
                        <span className="text-muted" style={{ fontSize: '0.8rem' }}>
                          Lấy danh sách thành viên dự án từ Jira Cloud và phân công trực tiếp cho từng Task
                        </span>
                      </div>
                    </div>
                    <div className="jira-members-actions-group" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                        <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)', fontWeight: 500 }}>Mã Jira:</span>
                        {availableJiraProjects.length > 0 ? (
                          <select
                            className="form-control jira-key-input"
                            style={{
                              padding: '0.35rem 0.65rem',
                              fontSize: '0.82rem',
                              fontWeight: 600,
                              height: '34px',
                            }}
                            value={jiraProjectKey}
                            onChange={(e) => setJiraProjectKey(e.target.value.toUpperCase())}
                            id="jira-members-key-input"
                          >
                            {availableJiraProjects.map((p) => (
                              <option key={p.key} value={p.key}>
                                {p.key} ({p.name})
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            type="text"
                            className="form-control jira-key-input"
                            style={{
                              width: '110px',
                              padding: '0.35rem 0.65rem',
                              fontSize: '0.82rem',
                              fontWeight: 600,
                              letterSpacing: '0.5px',
                              textTransform: 'uppercase',
                              height: '34px',
                            }}
                            placeholder="VD: SCRUM"
                            value={jiraProjectKey}
                            onChange={(e) => setJiraProjectKey(e.target.value.toUpperCase())}
                            title="Nhập Jira Project Key (ví dụ: SCRUM, KAN, PROJ) để lấy thành viên"
                            id="jira-members-key-input"
                          />
                        )}
                      </div>
                      <button
                        type="button"
                        className="btn btn-outline btn-fetch-members"
                        onClick={() => handleFetchMembers()}
                        disabled={loadingMembers || !jiraProjectKey.trim()}
                        id="btn-fetch-jira-members"
                      >
                        {loadingMembers ? (
                          <>
                            <span className="btn-spinner" style={{ width: 14, height: 14 }}></span>
                            <span>Đang tải thành viên...</span>
                          </>
                        ) : (
                          <>
                            <RefreshCw size={14} />
                            <span>{members.length > 0 ? 'Tải lại thành viên' : 'Lấy danh sách thành viên'}</span>
                          </>
                        )}
                      </button>

                      {members.length > 0 && (
                        <button
                          type="button"
                          className="btn btn-outline btn-auto-assign"
                          onClick={() => triggerAutoAssign()}
                          disabled={autoAssigning || loadingMembers}
                          id="btn-auto-assign-members"
                          title="Tự động phân công lại toàn bộ công việc theo thế mạnh và gom nhóm tính năng chống xung đột khi merge code"
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.4rem',
                            padding: '0.35rem 0.75rem',
                            fontSize: '0.82rem',
                            fontWeight: 600,
                            color: '#6366f1',
                            borderColor: '#818cf8',
                            backgroundColor: 'rgba(99, 102, 241, 0.08)',
                          }}
                        >
                          {autoAssigning ? (
                            <>
                              <span className="btn-spinner" style={{ width: 13, height: 13 }}></span>
                              <span>Đang phân công AI...</span>
                            </>
                          ) : (
                            <>
                              <Zap size={14} />
                              <span>⚡ Tự động phân công AI</span>
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  </div>

                  {autoAssignRationale && (
                    <div
                      className="alert alert-success"
                      style={{
                        margin: '0.65rem 0',
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: '0.65rem',
                        backgroundColor: 'rgba(16, 185, 129, 0.08)',
                        borderColor: '#10b981',
                        borderRadius: '8px',
                        padding: '0.65rem 0.9rem',
                      }}
                    >
                      <Sparkles size={18} className="text-success" style={{ flexShrink: 0, marginTop: '2px', color: '#10b981' }} />
                      <div style={{ fontSize: '0.84rem', lineHeight: 1.45, color: 'var(--text-primary)' }}>
                        <strong>Phân công thông minh thành công:</strong> {autoAssignRationale}
                        <div style={{ marginTop: '0.25rem', fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                          💡 <em>Các chức năng liên quan đã được gom cho cùng 1 Developer để tránh conflict code khi merge. Bạn có thể bấm dropdown để đổi thủ công nếu cần.</em>
                        </div>
                      </div>
                    </div>
                  )}

                  {memberError && (
                    <div className="alert alert-error" style={{ margin: '0.5rem 0' }}>
                      <AlertCircle size={16} className="alert-icon" />
                      <span style={{ fontSize: '0.85rem' }}>{memberError}</span>
                    </div>
                  )}

                  {members.length > 0 ? (
                    <div className="jira-members-grid">
                      {members.map((m) => {
                        const assignedCount = countAssignedToMember(m.accountId);
                        return (
                          <div key={m.accountId} className="jira-member-card">
                            {m.avatarUrl ? (
                              <img src={m.avatarUrl} alt={m.displayName} className="jira-member-avatar" />
                            ) : (
                              <div className="jira-member-avatar-placeholder">
                                {m.displayName.charAt(0).toUpperCase()}
                              </div>
                            )}
                            <div className="jira-member-details">
                              <span className="jira-member-name">{m.displayName}</span>
                              {m.primaryStrength && (
                                <span
                                  className="badge badge-accent-subtle"
                                  style={{
                                    fontSize: '0.7rem',
                                    padding: '1px 6px',
                                    width: 'fit-content',
                                    marginTop: '2px',
                                    fontWeight: 600,
                                    backgroundColor: 'rgba(99, 102, 241, 0.12)',
                                    color: '#6366f1',
                                    borderRadius: '4px',
                                  }}
                                  title={m.aiSmartRecommendation || `Thế mạnh: ${m.primaryStrength}`}
                                >
                                  🎯 {m.primaryStrength}
                                </span>
                              )}
                              {m.emailAddress && (
                                <span className="jira-member-email">{m.emailAddress}</span>
                              )}
                            </div>
                            <span
                              className={`jira-member-count-badge ${assignedCount > 0 ? 'has-tasks' : ''}`}
                              title={`${assignedCount} nhiệm vụ được gán cho ${m.displayName}`}
                            >
                              {assignedCount} task{assignedCount !== 1 ? 's' : ''}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    !loadingMembers && (
                      <div className="jira-members-empty-hint">
                        <Users size={16} className="text-muted" />
                        <span>
                          Nhập mã dự án <strong>{jiraProjectKey || 'Project Key'}</strong> rồi bấm <strong>"Lấy danh sách thành viên"</strong> để xem các thành viên Jira và chọn người thực hiện cho từng Task/Story ở trên!
                        </span>
                      </div>
                    )
                  )}
                </div>

                <form onSubmit={handlePushToJira} className="jira-push-form">
                  <div className="jira-input-row">
                    <div className="jira-key-group">
                      <label htmlFor="jira-project-key">Jira Project Key (Mã dự án Jira)</label>
                      {availableJiraProjects.length > 0 ? (
                        <select
                          id="jira-project-key"
                          className="form-control jira-key-input"
                          value={jiraProjectKey}
                          onChange={(e) => setJiraProjectKey(e.target.value.toUpperCase())}
                          disabled={pushLoading}
                          required
                        >
                          {availableJiraProjects.map((p) => (
                            <option key={p.key} value={p.key}>
                              {p.key} - {p.name}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          id="jira-project-key"
                          type="text"
                          className="form-control jira-key-input"
                          placeholder="VD: SCRUM, KAN..."
                          value={jiraProjectKey}
                          onChange={(e) => setJiraProjectKey(e.target.value.toUpperCase())}
                          disabled={pushLoading}
                          required
                        />
                      )}
                    </div>

                    <button
                      type="button"
                      className="btn btn-outline"
                      onClick={() => setShowExportDraftModal(true)}
                      id="btn-export-draft"
                      title="Xuất bản nháp yêu cầu thành PDF hoặc Markdown"
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.45rem',
                        padding: '0.65rem 1.15rem',
                        fontSize: '0.9rem',
                        fontWeight: 600,
                        borderColor: 'var(--border-medium)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      <Download size={18} />
                      <span>Xuất bản nháp</span>
                    </button>

                    <button
                      type="submit"
                      className="btn-push-jira"
                      disabled={pushLoading || !jiraProjectKey.trim()}
                      id="btn-push-to-jira"
                    >
                      {pushLoading ? (
                        <>
                          <span className="btn-spinner"></span>
                          <span>n8n đang tạo issues trên Jira...</span>
                        </>
                      ) : (
                        <>
                          <CloudUpload size={18} />
                          <span>Đẩy dữ liệu lên Jira</span>
                        </>
                      )}
                    </button>
                  </div>
                </form>

                {/* Kết quả sau khi n8n tạo xong trên Jira */}
                {jiraResult && (
                  <div className="jira-result-card">
                    <div className="alert alert-success" style={{ marginBottom: '1.25rem' }}>
                      <CheckCircle2 size={18} className="alert-icon" />
                      <span>{jiraResult.message || 'Đã tạo thành công cấu trúc công việc trên Jira qua n8n!'}</span>
                    </div>

                    {jiraResult.summary && (
                      <div className="jira-stats-bar">
                        <div className="jira-stat-item">
                          <span className="jira-stat-num">{jiraResult.summary.epicsCount || 0}</span>
                          <span className="jira-stat-label">Epics</span>
                        </div>
                        <div className="jira-stat-item">
                          <span className="jira-stat-num">{jiraResult.summary.storiesCount || 0}</span>
                          <span className="jira-stat-label">Stories</span>
                        </div>
                        <div className="jira-stat-item">
                          <span className="jira-stat-num">{jiraResult.summary.tasksCount || 0}</span>
                          <span className="jira-stat-label">Sub-tasks</span>
                        </div>
                        <div className="jira-stat-item">
                          <span className="jira-stat-num" style={{ color: 'var(--success)' }}>
                            {jiraResult.summary.totalIssues || 0}
                          </span>
                          <span className="jira-stat-label">Tổng Issues</span>
                        </div>
                      </div>
                    )}

                    {jiraResult.createdIssues && jiraResult.createdIssues.length > 0 && (
                      <div style={{ marginTop: '1rem', borderTop: '1px solid var(--border-subtle)', paddingTop: '0.85rem' }}>
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            marginBottom: '0.65rem',
                            flexWrap: 'wrap',
                            gap: '0.5rem',
                          }}
                        >
                          <p style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-primary)', margin: 0 }}>
                            DANH SÁCH ISSUES ĐÃ TẠO TRÊN JIRA ({jiraResult.createdIssues.length}):
                          </p>
                          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                            <button
                              type="button"
                              className="btn btn-sm btn-outline"
                              style={{ fontSize: '0.78rem', padding: '0.2rem 0.6rem' }}
                              onClick={() => setShowCreatedIssuesList((prev) => !prev)}
                            >
                              {showCreatedIssuesList ? 'Thu gọn danh sách ▲' : 'Xem danh sách chi tiết ▼'}
                            </button>
                            <a
                              href="#synced-issues-board"
                              className="btn btn-sm btn-outline"
                              style={{ fontSize: '0.78rem', padding: '0.2rem 0.6rem', color: 'var(--text-secondary)' }}
                            >
                              Xem bảng đồng bộ ↓
                            </a>
                          </div>
                        </div>

                        {showCreatedIssuesList && (
                          <div className="jira-issues-list">
                            {jiraResult.createdIssues.map((issue, idx) => (
                              <div key={issue.key || idx} className="jira-issue-row">
                                <div className="jira-issue-info">
                                  <span
                                    className={`jira-badge ${
                                      issue.type === 'Epic'
                                        ? 'badge-jira-epic'
                                        : issue.type === 'Story'
                                        ? 'badge-jira-story'
                                        : 'badge-jira-subtask'
                                    }`}
                                  >
                                    {issue.type}
                                  </span>
                                  <span className="jira-key-badge">{issue.key}</span>
                                  <span className="jira-issue-title" title={issue.title}>
                                    {issue.title}
                                  </span>
                                  {issue.assignee && (
                                    <span className="jira-issue-assignee-tag" title={`Được giao cho ${issue.assignee}`}>
                                      <UserCheck size={11} />
                                      <span>{issue.assignee}</span>
                                    </span>
                                  )}
                                </div>
                                {issue.url && (
                                  <a
                                    href={issue.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="jira-link-btn"
                                  >
                                    <span>Xem trên Jira</span>
                                    <ExternalLink size={12} />
                                  </a>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Modal Xuất bản nháp AI (Luồng 12) */}
      <ExportModal
        isOpen={showExportDraftModal}
        onClose={() => setShowExportDraftModal(false)}
        project={project}
        draftData={editableEpics}
      />
    </div>
  );
};

export default RequirementAnalyzer;
