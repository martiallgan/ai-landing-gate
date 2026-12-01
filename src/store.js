import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

/**
 * 默认用户配置（模型与推理档位可由 codexRunner 补齐默认值）。
 */
export function createDefaultSettings(codexDefaults = {}) {
  return {
    model: codexDefaults.model || '',
    reasoningEffort: 'low',
    serviceTier: codexDefaults.serviceTier || '',
    strictness: 'strict',
    customRules: '',
    timeoutSec: 120
  };
}

/**
 * 原子写入 JSON 文件，避免中途中断写坏数据。
 */
function writeJsonAtomic(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, filePath);
}

/**
 * 安全读取 JSON 文件，不存在时返回 fallback。
 */
function readJsonSafe(filePath, fallback) {
  if (!fs.existsSync(filePath)) {
    return fallback;
  }
  const raw = fs.readFileSync(filePath, 'utf8').trim();
  if (!raw) {
    return fallback;
  }
  return JSON.parse(raw);
}

function nowIso() {
  return new Date().toISOString();
}

function emptyAnchor() {
  return {
    realGoal: '',
    doneCriteria: '',
    hardBoundaries: []
  };
}

/**
 * 归一化锚点结构，确保字段类型完整。
 */
export function normalizeAnchor(input, fallback = emptyAnchor()) {
  const base = fallback || emptyAnchor();
  if (!input || typeof input !== 'object') {
    return {
      realGoal: base.realGoal || '',
      doneCriteria: base.doneCriteria || '',
      hardBoundaries: Array.isArray(base.hardBoundaries) ? [...base.hardBoundaries] : []
    };
  }
  const boundaries = Array.isArray(input.hardBoundaries)
    ? input.hardBoundaries.map((item) => String(item).trim()).filter(Boolean)
    : Array.isArray(base.hardBoundaries)
      ? [...base.hardBoundaries]
      : [];

  return {
    realGoal: typeof input.realGoal === 'string' ? input.realGoal.trim() : (base.realGoal || ''),
    doneCriteria: typeof input.doneCriteria === 'string' ? input.doneCriteria.trim() : (base.doneCriteria || ''),
    hardBoundaries: boundaries
  };
}

/**
 * 根据把关决策与验货结论推断任务状态。
 */
const ANCHOR_HISTORY_LIMIT = 30;

/**
 * 2.2：需求变化记录的一条。每次顶部需求被确认、替换或撤回都记一笔，方便以后退回任意一版。
 */
function makeAnchorHistoryEntry(task, source, at) {
  return {
    id: crypto.randomUUID(),
    at: at || nowIso(),
    title: task.title || '',
    anchor: normalizeAnchor(task.anchor),
    confirmed: Boolean(task.anchorConfirmed),
    source: source || ''
  };
}

function appendAnchorHistory(current, next, source, at) {
  const history = Array.isArray(current.anchorHistory) ? [...current.anchorHistory] : [];
  if (history.length === 0 && current.anchor?.realGoal) {
    history.push(makeAnchorHistoryEntry(current, current.anchorConfirmed ? '最初确认的' : '最初记下的（当时还没确认）', current.anchorConfirmedAt || current.createdAt));
  }
  history.push(makeAnchorHistoryEntry(next, source, at));
  return history.slice(-ANCHOR_HISTORY_LIMIT);
}

export const ANCHOR_CHANGE_SOURCES = ['你手动改的', '你确认就是这个', '你采纳了工具的建议', '你确认原来的没变', '退回到旧版', '你在拍板卡里确认'];

function deriveStatusFromGate(decision) {
  if (decision === 'ready') return 'ready_to_send';
  if (decision === 'objection_block') return 'blocked_by_gate';
  if (decision === 'need_clarify') return 'clarifying';
  return 'draft';
}

function deriveStatusFromAudit(verdict) {
  if (verdict === 'landing') return 'audited_landing';
  if (verdict === 'mixed') return 'audited_mixed';
  if (verdict === 'deliverable_theater') return 'audited_theater';
  if (verdict === 'emotion_appeasement') return 'audited_appeasement';
  return 'draft';
}

/**
 * 创建基于本地 JSON 文件的存储实例。
 */
export function createStore({ dataDir, codexDefaults = {} }) {
  fs.mkdirSync(dataDir, { recursive: true });
  const tasksFile = path.join(dataDir, 'tasks.json');
  const settingsFile = path.join(dataDir, 'settings.json');

  function loadTasks() {
    const data = readJsonSafe(tasksFile, { tasks: [] });
    return Array.isArray(data.tasks) ? data.tasks : [];
  }

  function saveTasks(tasks) {
    writeJsonAtomic(tasksFile, { tasks });
  }

  function getSettings() {
    const defaults = createDefaultSettings(codexDefaults);
    const saved = readJsonSafe(settingsFile, null);
    if (!saved || typeof saved !== 'object') {
      return defaults;
    }
    return {
      ...defaults,
      ...saved
    };
  }

  function updateSettings(patch) {
    const current = getSettings();
    const allowedEfforts = new Set(['low', 'medium', 'high', 'xhigh', 'max', 'ultra']);
    const allowedStrictness = new Set(['strict', 'balanced']);

    const next = {
      model: typeof patch.model === 'string' ? patch.model.trim() : current.model,
      reasoningEffort: allowedEfforts.has(patch.reasoningEffort)
        ? patch.reasoningEffort
        : current.reasoningEffort,
      serviceTier: typeof patch.serviceTier === 'string'
        ? patch.serviceTier.trim()
        : current.serviceTier,
      strictness: allowedStrictness.has(patch.strictness)
        ? patch.strictness
        : current.strictness,
      customRules: typeof patch.customRules === 'string'
        ? patch.customRules.trim()
        : current.customRules,
      timeoutSec: Number.isFinite(Number(patch.timeoutSec)) && Number(patch.timeoutSec) >= 20 && Number(patch.timeoutSec) <= 600
        ? Math.round(Number(patch.timeoutSec))
        : current.timeoutSec
    };

    writeJsonAtomic(settingsFile, next);
    return next;
  }

  function listTasks() {
    const tasks = loadTasks();
    return [...tasks].sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  }

  function getTask(id) {
    const tasks = loadTasks();
    return tasks.find((item) => item.id === id) || null;
  }

  function createTask({ title = '未命名任务', initialInput = '' } = {}) {
    const tasks = loadTasks();
    const timestamp = nowIso();
    const cleanTitle = String(title || '').trim() || '未命名任务';
    const task = {
      id: crypto.randomUUID(),
      title: cleanTitle,
      status: 'draft',
      createdAt: timestamp,
      updatedAt: timestamp,
      anchor: emptyAnchor(),
      anchorConfirmed: false,
      anchorConfirmedAt: null,
      currentPrompt: '',
      antiDriftChecks: [],
      intakeHistory: [],
      audits: [],
      verifications: [],
      chatMessages: [],
      anchorHistory: [],
      draftInput: typeof initialInput === 'string' ? initialInput : ''
    };
    tasks.push(task);
    saveTasks(tasks);
    return task;
  }

  function updateTask(id, patch = {}) {
    const tasks = loadTasks();
    const index = tasks.findIndex((item) => item.id === id);
    if (index === -1) return null;

    const current = tasks[index];
    const next = {
      ...current,
      updatedAt: nowIso()
    };

    if (typeof patch.title === 'string' && patch.title.trim()) {
      next.title = patch.title.trim();
    }
    if (patch.anchor && typeof patch.anchor === 'object') {
      next.anchor = normalizeAnchor(patch.anchor, current.anchor);
    }
    if (typeof patch.anchorConfirmed === 'boolean') {
      next.anchorConfirmed = patch.anchorConfirmed;
      next.anchorConfirmedAt = patch.anchorConfirmed ? nowIso() : null;
    }
    if (typeof patch.currentPrompt === 'string') {
      next.currentPrompt = patch.currentPrompt;
    }
    if (typeof patch.draftInput === 'string') {
      next.draftInput = patch.draftInput;
    }
    if (['', '轻', '重'].includes(patch.levelOverride)) {
      next.levelOverride = patch.levelOverride;
    }

    tasks[index] = next;
    saveTasks(tasks);
    return next;
  }

  /**
   * 显式确认或取消确认任务的三项需求（具体需求、成功标准、不可破约束）。
   * saveSnapshot=true 时保留更新前快照，供用户随时一键撤回。
   */
  function confirmAnchor(id, { anchor, title, confirmed = true, saveSnapshot = false, source = '' } = {}) {
    const tasks = loadTasks();
    const index = tasks.findIndex((item) => item.id === id);
    if (index === -1) return null;

    const current = tasks[index];
    const nextAnchor = anchor && typeof anchor === 'object'
      ? normalizeAnchor(anchor, current.anchor)
      : normalizeAnchor(current.anchor);

    const timestamp = nowIso();
    const next = {
      ...current,
      title: typeof title === 'string' && title.trim() ? title.trim() : current.title,
      anchor: nextAnchor,
      anchorConfirmed: Boolean(confirmed),
      anchorConfirmedAt: confirmed ? timestamp : null,
      updatedAt: timestamp
    };

    // 2.2：需求换了，“你本来想干嘛”也跟着换，免得下一轮又把旧话送进去
    if (nextAnchor.realGoal && nextAnchor.realGoal !== String(current.anchor?.realGoal || '').trim()) {
      next.draftInput = nextAnchor.realGoal;
    }
    next.anchorHistory = appendAnchorHistory(current, next, source || (confirmed ? '你手动改的' : '只保存没确认'), timestamp);

    if (saveSnapshot) {
      next.previousAnchorSnapshot = {
        title: current.title,
        anchor: normalizeAnchor(current.anchor),
        anchorConfirmed: Boolean(current.anchorConfirmed),
        savedAt: timestamp
      };
    }

    tasks[index] = next;
    saveTasks(tasks);
    return next;
  }

  /**
   * 将任务需求撤回至上一次快照状态。
   */
  function revertAnchor(id) {
    const tasks = loadTasks();
    const index = tasks.findIndex((item) => item.id === id);
    if (index === -1) return { notFound: true, task: null };

    const current = tasks[index];
    const snapshot = current.previousAnchorSnapshot;
    if (!snapshot || typeof snapshot !== 'object') {
      return { noSnapshot: true, task: null };
    }

    const timestamp = nowIso();
    const next = {
      ...current,
      title: typeof snapshot.title === 'string' && snapshot.title.trim() ? snapshot.title.trim() : current.title,
      anchor: normalizeAnchor(snapshot.anchor),
      anchorConfirmed: Boolean(snapshot.anchorConfirmed),
      anchorConfirmedAt: snapshot.anchorConfirmed ? timestamp : null,
      previousAnchorSnapshot: null,
      updatedAt: timestamp
    };
    if (next.anchor.realGoal && next.anchor.realGoal !== String(current.anchor?.realGoal || '').trim()) {
      next.draftInput = next.anchor.realGoal;
    }
    next.anchorHistory = appendAnchorHistory(current, next, '撤回到上一次', timestamp);

    tasks[index] = next;
    saveTasks(tasks);
    return { task: next };
  }

  function deleteTask(id) {
    const tasks = loadTasks();
    const filtered = tasks.filter((item) => item.id !== id);
    if (filtered.length === tasks.length) {
      return false;
    }
    saveTasks(filtered);
    return true;
  }

  function appendGateRound(id, {
    userInput,
    originalDescription = '',
    selectionState = null,
    filesRead = [],
    result,
    durationMs,
    stage = 'guess_options',
    preserveConfirmedAnchor = false
  }) {
    const tasks = loadTasks();
    const index = tasks.findIndex((item) => item.id === id);
    if (index === -1) return null;

    const current = tasks[index];
    const timestamp = nowIso();
    const round = {
      id: crypto.randomUUID(),
      createdAt: timestamp,
      durationMs: Number.isFinite(durationMs) ? durationMs : 0,
      stage,
      userInput,
      filesRead: Array.isArray(filesRead) ? filesRead : [],
      result
    };

    const nextHistory = [...current.intakeHistory];

    // 把用户刚点选的选项和补充写回到对应那轮猜测选项卡上，重绘或刷新后不丢失高亮
    if (stage === 'propose_need' && selectionState && typeof selectionState === 'object') {
      for (let i = nextHistory.length - 1; i >= 0; i -= 1) {
        const qs = nextHistory[i]?.result?.clarifyingQuestions;
        if (Array.isArray(qs) && qs.length > 0) {
          nextHistory[i] = {
            ...nextHistory[i],
            selectionState
          };
          break;
        }
      }
    }

    nextHistory.push(round);

    const nextDraftInput = typeof originalDescription === 'string' && originalDescription.trim()
      ? originalDescription
      : stage === 'guess_options' && typeof userInput === 'string' && userInput.trim()
        ? userInput
        : current.draftInput || '';

    const nextAnchor = preserveConfirmedAnchor && current.anchorConfirmed
      ? normalizeAnchor(current.anchor)
      : normalizeAnchor(result.anchor, current.anchor);
    const shouldUpdateTitle =
      (!current.title || current.title === '未命名任务' || current.title === '临时验货任务') &&
      typeof result.taskTitle === 'string' &&
      result.taskTitle.trim();

    const next = {
      ...current,
      title: shouldUpdateTitle ? result.taskTitle.trim() : current.title,
      status: deriveStatusFromGate(result.decision),
      updatedAt: timestamp,
      draftInput: nextDraftInput,
      anchor: nextAnchor,
      currentPrompt: result.promptForAi || current.currentPrompt || '',
      antiDriftChecks: Array.isArray(result.antiDriftChecks) ? result.antiDriftChecks : current.antiDriftChecks,
      intakeHistory: nextHistory
    };

    tasks[index] = next;
    saveTasks(tasks);
    return { task: next, round };
  }

  function savePreview(id, {
    aiSource,
    promptSent,
    aiReply,
    roughGoal = '',
    filesRead = [],
    result,
    durationMs
  }) {
    const tasks = loadTasks();
    const index = tasks.findIndex((item) => item.id === id);
    if (index === -1) return null;

    const current = tasks[index];
    const timestamp = nowIso();
    const preview = {
      id: crypto.randomUUID(),
      createdAt: timestamp,
      durationMs: Number.isFinite(durationMs) ? durationMs : 0,
      aiSource: aiSource || '其他 AI',
      promptSent: promptSent || '',
      aiReply,
      roughGoal: typeof roughGoal === 'string' ? roughGoal.trim() : '',
      filesRead: Array.isArray(filesRead) ? filesRead : [],
      result
    };

    const cleanRoughGoal = preview.roughGoal;
    const nextDraftInput = cleanRoughGoal || current.draftInput || '';
    // 2.2：需求没经用户确认前，顶部需求跟着用户最新写的那句话走，不被第一次写下的话（或示例句）锁死
    const userChangedWords = cleanRoughGoal && cleanRoughGoal !== String(current.draftInput || '').trim();
    const nextAnchor = !current.anchorConfirmed && cleanRoughGoal && (userChangedWords || !current.anchor?.realGoal)
      ? normalizeAnchor({ realGoal: cleanRoughGoal }, current.anchor)
      : normalizeAnchor(current.anchor);

    const shouldUpdateTitle =
      (!current.title || current.title === '未命名任务' || current.title === '临时验货任务') &&
      typeof result?.taskTitle === 'string' &&
      result.taskTitle.trim();

    const next = {
      ...current,
      title: shouldUpdateTitle ? result.taskTitle.trim() : current.title,
      updatedAt: timestamp,
      draftInput: nextDraftInput,
      anchor: nextAnchor,
      latestPreview: preview
    };

    tasks[index] = next;
    saveTasks(tasks);
    return { task: next, preview };
  }

  function appendAuditRound(id, {
    aiSource,
    promptSent,
    aiReply,
    roughGoal = '',
    chosenSide = '',
    chosenVersion = null,
    productPreview = null,
    filesRead = [],
    result,
    durationMs,
    timing = null,
    actionScan = null
  }) {
    const tasks = loadTasks();
    const index = tasks.findIndex((item) => item.id === id);
    if (index === -1) return null;

    const current = tasks[index];
    const timestamp = nowIso();
    const audit = {
      id: crypto.randomUUID(),
      createdAt: timestamp,
      durationMs: Number.isFinite(durationMs) ? durationMs : 0,
      aiSource: aiSource || '其他 AI',
      promptSent: promptSent || '',
      aiReply,
      chosenSide: chosenSide || '',
      chosenVersion: chosenVersion || null,
      productPreview: productPreview || null,
      filesRead: Array.isArray(filesRead) ? filesRead : [],
      result,
      timing: timing || null,
      actionScan: actionScan || null,
      replies: []
    };

    const cleanRoughGoal = typeof roughGoal === 'string' ? roughGoal.trim() : '';
    const nextDraftInput = cleanRoughGoal || current.draftInput || '';
    // 2.2：需求没经用户确认前，顶部需求跟着用户最新写的那句话走，不被第一次写下的话（或示例句）锁死
    const userChangedWords = cleanRoughGoal && cleanRoughGoal !== String(current.draftInput || '').trim();
    const nextAnchor = !current.anchorConfirmed && cleanRoughGoal && (userChangedWords || !current.anchor?.realGoal)
      ? normalizeAnchor({ realGoal: cleanRoughGoal }, current.anchor)
      : normalizeAnchor(current.anchor);

    const shouldUpdateTitle =
      (!current.title || current.title === '未命名任务' || current.title === '临时验货任务') &&
      typeof result?.taskTitle === 'string' &&
      result.taskTitle.trim();

    const next = {
      ...current,
      title: shouldUpdateTitle ? result.taskTitle.trim() : current.title,
      status: deriveStatusFromAudit(result.verdict),
      updatedAt: timestamp,
      draftInput: nextDraftInput,
      anchor: nextAnchor,
      audits: [...current.audits, audit]
    };

    tasks[index] = next;
    saveTasks(tasks);
    return { task: next, audit };
  }

  /**
   * 为指定验货记录追加第二步生成的“指挥外部 AI 的回复”，支持同时保存妥协变更后的最新需求。
   */
  function appendAuditReply(taskId, auditId, {
    selectedOptions = [],
    chosenVersion = null,
    chosenVersions = [],
    userPickedCard = true,
    customRequirement = '',
    updatedAnchor = null,
    filesRead = [],
    result,
    durationMs
  }) {
    const tasks = loadTasks();
    const taskIndex = tasks.findIndex((item) => item.id === taskId);
    if (taskIndex === -1) return null;

    const currentTask = tasks[taskIndex];
    const audits = Array.isArray(currentTask.audits) ? [...currentTask.audits] : [];
    const auditIndex = audits.findIndex((a) => a.id === auditId);
    if (auditIndex === -1) return null;

    const timestamp = nowIso();
    const nextAnchor = updatedAnchor && typeof updatedAnchor === 'object'
      ? normalizeAnchor(updatedAnchor, currentTask.anchor)
      : normalizeAnchor(currentTask.anchor);

    const currentAudit = audits[auditIndex];
    const reply = {
      id: crypto.randomUUID(),
      createdAt: timestamp,
      durationMs: Number.isFinite(durationMs) ? durationMs : 0,
      selectedOptions: Array.isArray(selectedOptions) ? selectedOptions : [],
      chosenVersion: chosenVersion && typeof chosenVersion === 'object' ? chosenVersion : null,
      chosenVersions: Array.isArray(chosenVersions) ? chosenVersions : [],
      userPickedCard: userPickedCard !== false,
      customRequirement: typeof customRequirement === 'string' ? customRequirement : '',
      confirmedAnchor: nextAnchor,
      filesRead: Array.isArray(filesRead) ? filesRead : [],
      result
    };

    const existingReplies = Array.isArray(currentAudit.replies) ? currentAudit.replies : [];
    const updatedAudit = {
      ...currentAudit,
      replies: [...existingReplies, reply]
    };
    audits[auditIndex] = updatedAudit;

    const nextTask = {
      ...currentTask,
      anchor: nextAnchor,
      anchorConfirmed: updatedAnchor ? true : Boolean(currentTask.anchorConfirmed),
      anchorConfirmedAt: updatedAnchor ? timestamp : (currentTask.anchorConfirmedAt || null),
      updatedAt: timestamp,
      audits
    };

    tasks[taskIndex] = nextTask;
    saveTasks(tasks);
    return { task: nextTask, audit: updatedAudit, reply };
  }

  /**
   * 为指定任务追加一轮「直接跟本工具 AI 对话」记录。
   */
  /**
   * v6：记下用户在拍板卡里的回答（确认要做什么 / 选方案 / 验收），写进任务，下一轮检查和这一轮写回复都会用上。
   */
  function appendDecision(id, { auditId, kind, question, answer, note = '' }) {
    const tasks = loadTasks();
    const index = tasks.findIndex((item) => item.id === id);
    if (index === -1) return null;
    const current = tasks[index];
    const decision = {
      id: crypto.randomUUID(),
      at: nowIso(),
      auditId: auditId || '',
      kind: kind || '',
      question: question || '',
      answer: answer || '',
      note: typeof note === 'string' ? note.trim() : ''
    };
    const next = {
      ...current,
      decisions: [...(Array.isArray(current.decisions) ? current.decisions : []), decision],
      updatedAt: decision.at
    };
    tasks[index] = next;
    saveTasks(tasks);
    return { task: next, decision };
  }

  function appendChatTurn(id, { userMessage, assistantReply, filesRead = [], durationMs }) {
    const tasks = loadTasks();
    const index = tasks.findIndex((item) => item.id === id);
    if (index === -1) return null;

    const current = tasks[index];
    const timestamp = nowIso();
    const turn = {
      id: crypto.randomUUID(),
      createdAt: timestamp,
      durationMs: Number.isFinite(durationMs) ? durationMs : 0,
      userMessage,
      assistantReply,
      filesRead: Array.isArray(filesRead) ? filesRead : []
    };

    const existing = Array.isArray(current.chatMessages) ? current.chatMessages : [];
    const next = {
      ...current,
      updatedAt: timestamp,
      chatMessages: [...existing, turn]
    };

    tasks[index] = next;
    saveTasks(tasks);
    return { task: next, turn };
  }

  /**
   * 清空指定任务的对话记录。
   */
  function clearChatHistory(id) {
    const tasks = loadTasks();
    const index = tasks.findIndex((item) => item.id === id);
    if (index === -1) return null;

    const next = {
      ...tasks[index],
      updatedAt: nowIso(),
      chatMessages: []
    };
    tasks[index] = next;
    saveTasks(tasks);
    return next;
  }

  /**
   * 为指定任务保存一轮「成品验证」记录（只存图片文件名与结构化结果，不存 base64）。
   */
  function appendVerification(id, {
    artifactText = '',
    imageNames = [],
    filesRead = [],
    result,
    durationMs
  }) {
    const tasks = loadTasks();
    const index = tasks.findIndex((item) => item.id === id);
    if (index === -1) return null;

    const current = tasks[index];
    const timestamp = nowIso();
    const verification = {
      id: crypto.randomUUID(),
      createdAt: timestamp,
      durationMs: Number.isFinite(durationMs) ? durationMs : 0,
      artifactText: typeof artifactText === 'string' ? artifactText : '',
      imageNames: Array.isArray(imageNames) ? imageNames : [],
      filesRead: Array.isArray(filesRead) ? filesRead : [],
      result,
      replies: []
    };

    const existing = Array.isArray(current.verifications) ? current.verifications : [];
    const next = {
      ...current,
      updatedAt: timestamp,
      verifications: [...existing, verification]
    };

    tasks[index] = next;
    saveTasks(tasks);
    return { task: next, verification };
  }

  /**
   * 为指定成品验证记录追加生成的“返工/改进话术”。
   */
  function appendVerificationReply(taskId, verifyId, {
    selectedImprovements = [],
    selectedAlternatives = [],
    customNote = '',
    filesRead = [],
    result,
    durationMs
  }) {
    const tasks = loadTasks();
    const taskIndex = tasks.findIndex((item) => item.id === taskId);
    if (taskIndex === -1) return null;

    const currentTask = tasks[taskIndex];
    const verifications = Array.isArray(currentTask.verifications) ? [...currentTask.verifications] : [];
    const verifyIndex = verifications.findIndex((v) => v.id === verifyId);
    if (verifyIndex === -1) return null;

    const timestamp = nowIso();
    const reply = {
      id: crypto.randomUUID(),
      createdAt: timestamp,
      durationMs: Number.isFinite(durationMs) ? durationMs : 0,
      selectedImprovements: Array.isArray(selectedImprovements) ? selectedImprovements : [],
      selectedAlternatives: Array.isArray(selectedAlternatives) ? selectedAlternatives : [],
      customNote: typeof customNote === 'string' ? customNote : '',
      filesRead: Array.isArray(filesRead) ? filesRead : [],
      result
    };

    const currentVerify = verifications[verifyIndex];
    const existingReplies = Array.isArray(currentVerify.replies) ? currentVerify.replies : [];
    const updatedVerify = {
      ...currentVerify,
      replies: [...existingReplies, reply]
    };
    verifications[verifyIndex] = updatedVerify;

    const nextTask = {
      ...currentTask,
      updatedAt: timestamp,
      verifications
    };

    tasks[taskIndex] = nextTask;
    saveTasks(tasks);
    return { task: nextTask, verification: updatedVerify, reply };
  }

  return {
    getSettings,
    updateSettings,
    listTasks,
    getTask,
    createTask,
    updateTask,
    confirmAnchor,
    revertAnchor,
    deleteTask,
    appendGateRound,
    savePreview,
    appendAuditRound,
    appendAuditReply,
    appendChatTurn,
    appendDecision,
    clearChatHistory,
    appendVerification,
    appendVerificationReply
  };
}
