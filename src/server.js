import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStore, ANCHOR_CHANGE_SOURCES } from './store.js';
import { listLocalCodexModels } from './llm/codexRunner.js';
import { buildActionScanText, scanActionsForReply } from './actionScan.js';
import {
  buildGatePrompt,
  buildPreviewPrompt,
  buildAuditPrompt,
  buildReplyCommandPrompt,
  buildTaskChatPrompt,
  buildVerifyPrompt,
  buildVerifyReplyPrompt
} from './prompts.js';
import { loadLocalFileContext } from './fileContext.js';
import {
  checkCodexHealth,
  resolveCodexDefaults,
  runCodexStructured
} from './llm/codexRunner.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(PROJECT_ROOT, 'public');
const SCHEMAS_DIR = path.join(PROJECT_ROOT, 'schemas');

const MAX_BODY_BYTES = 15 * 1024 * 1024;
const MAX_VERIFY_IMAGES = 3;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml'
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body, 'utf8'),
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;

    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new HttpError(413, '请求内容过大，请控制在 15MB 以内'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(new HttpError(400, '请求体必须是 JSON 对象'));
          return;
        }
        resolve(parsed);
      } catch {
        reject(new HttpError(400, '请求体不是合法的 JSON'));
      }
    });

    req.on('error', (err) => {
      reject(new HttpError(400, `读取请求失败：${err.message}`));
    });
  });
}

function serveStaticFile(res, urlPath) {
  const relative = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  if (!relative || relative.includes('..') || relative.includes('\0')) {
    sendJson(res, 403, { error: '禁止访问该路径' });
    return;
  }

  const filePath = path.resolve(PUBLIC_DIR, relative);
  if (!filePath.startsWith(PUBLIC_DIR)) {
    sendJson(res, 403, { error: '禁止访问该路径' });
    return;
  }

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    sendJson(res, 404, { error: '页面或资源不存在' });
    return;
  }

  const ext = path.extname(filePath);
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const content = fs.readFileSync(filePath);
  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': content.length,
    'Cache-Control': 'no-store'
  });
  res.end(content);
}

/**
 * 创建 HTTP 应用实例，支持注入 store、runner 与 healthCheck 方便测试。
 */
export function createApp({
  dataDir = process.env.DATA_DIR || path.join(PROJECT_ROOT, 'data'),
  store,
  runner,
  healthCheck
} = {}) {
  const codexDefaults = resolveCodexDefaults();
  const activeStore = store || createStore({ dataDir, codexDefaults });
  const activeRunner = runner || (({ prompt, schemaPath, imagePaths, settings }) =>
    runCodexStructured({ prompt, schemaPath, imagePaths, settings, dataDir })
  );
  const activeHealthCheck = healthCheck || checkCodexHealth;

  const gateSchemaPath = path.join(SCHEMAS_DIR, 'gate.schema.json');
  const previewSchemaPath = path.join(SCHEMAS_DIR, 'preview.schema.json');
  const auditSchemaPath = path.join(SCHEMAS_DIR, 'audit.schema.json');
  const replySchemaPath = path.join(SCHEMAS_DIR, 'reply.schema.json');
  const chatSchemaPath = path.join(SCHEMAS_DIR, 'chat.schema.json');
  const verifySchemaPath = path.join(SCHEMAS_DIR, 'verify.schema.json');

  function materializeUploadedImages(rawImages) {
    if (!Array.isArray(rawImages) || rawImages.length === 0) {
      return { imagePaths: [], imageNames: [], cleanup: () => {} };
    }
    if (rawImages.length > MAX_VERIFY_IMAGES) {
      throw new HttpError(400, `最多一次上传 ${MAX_VERIFY_IMAGES} 张产品截图`);
    }
    const tmpDir = path.join(dataDir, '.tmp-runs');
    fs.mkdirSync(tmpDir, { recursive: true });
    const imagePaths = [];
    const imageNames = [];

    const cleanup = () => {
      for (const p of imagePaths) {
        try {
          if (fs.existsSync(p)) fs.unlinkSync(p);
        } catch {
          // 忽略临时截图清理异常
        }
      }
    };

    try {
      rawImages.forEach((item, idx) => {
        if (!item || typeof item !== 'object' || typeof item.dataUrl !== 'string') {
          throw new HttpError(400, '截图格式无效，请重新选择图片');
        }
        const match = item.dataUrl.match(/^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=]+)$/);
        if (!match) {
          throw new HttpError(400, '仅支持 PNG / JPG / WebP / GIF 格式的图片');
        }
        const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
        const buf = Buffer.from(match[2], 'base64');
        if (buf.length === 0 || buf.length > MAX_IMAGE_BYTES) {
          throw new HttpError(400, '单张截图请控制在 5MB 以内');
        }
        const filePath = path.join(tmpDir, `verify-img-${crypto.randomUUID()}.${ext}`);
        fs.writeFileSync(filePath, buf);
        imagePaths.push(filePath);
        const safeName = typeof item.name === 'string' && item.name.trim()
          ? item.name.trim().slice(0, 80)
          : `截图_${idx + 1}.${ext}`;
        imageNames.push(safeName);
      });
      return { imagePaths, imageNames, cleanup };
    } catch (err) {
      cleanup();
      throw err;
    }
  }

  async function handleApi(req, res, pathname) {
    const method = req.method || 'GET';

    if (method === 'GET' && pathname === '/api/health') {
      const status = await activeHealthCheck();
      sendJson(res, 200, status);
      return;
    }

    if (method === 'GET' && pathname === '/api/models') {
      sendJson(res, 200, { models: listLocalCodexModels() });
      return;
    }

    if (method === 'GET' && pathname === '/api/settings') {
      sendJson(res, 200, { settings: activeStore.getSettings() });
      return;
    }

    if (method === 'PUT' && pathname === '/api/settings') {
      const body = await readJsonBody(req);
      const settings = activeStore.updateSettings(body);
      sendJson(res, 200, { settings });
      return;
    }

    if (method === 'GET' && pathname === '/api/tasks') {
      sendJson(res, 200, { tasks: activeStore.listTasks() });
      return;
    }

    if (method === 'POST' && pathname === '/api/tasks') {
      const body = await readJsonBody(req);
      const task = activeStore.createTask({
        title: body.title,
        initialInput: body.initialInput
      });
      sendJson(res, 201, { task });
      return;
    }

    const confirmMatch = pathname.match(/^\/api\/tasks\/([^/]+)\/confirm-anchor$/);
    if (method === 'POST' && confirmMatch) {
      const taskId = decodeURIComponent(confirmMatch[1]);
      const task = activeStore.getTask(taskId);
      if (!task) {
        throw new HttpError(404, '找不到这条任务，请刷新或新建');
      }
      const body = await readJsonBody(req);
      const confirmed = body.confirmed !== false;
      const incomingAnchor = body.anchor && typeof body.anchor === 'object' ? body.anchor : task.anchor;
      const goalText = typeof incomingAnchor?.realGoal === 'string' ? incomingAnchor.realGoal.trim() : '';

      if (confirmed && !goalText) {
        throw new HttpError(400, '请先写清你要落地的具体需求，再点确认');
      }

      const updated = activeStore.confirmAnchor(taskId, {
        anchor: incomingAnchor,
        title: body.title,
        confirmed,
        saveSnapshot: Boolean(body.saveSnapshot),
        source: ANCHOR_CHANGE_SOURCES.includes(body.source) ? body.source : ''
      });
      sendJson(res, 200, { task: updated });
      return;
    }

    const revertMatch = pathname.match(/^\/api\/tasks\/([^/]+)\/revert-anchor$/);
    if (method === 'POST' && revertMatch) {
      const taskId = decodeURIComponent(revertMatch[1]);
      const resData = activeStore.revertAnchor(taskId);
      if (resData.notFound) {
        throw new HttpError(404, '找不到这条任务，请刷新或新建');
      }
      if (resData.noSnapshot) {
        throw new HttpError(400, '当前没有可撤回的旧需求快照');
      }
      sendJson(res, 200, { task: resData.task });
      return;
    }

    const gateMatch = pathname.match(/^\/api\/tasks\/([^/]+)\/gate$/);
    if (method === 'POST' && gateMatch) {
      const taskId = decodeURIComponent(gateMatch[1]);
      const task = activeStore.getTask(taskId);
      if (!task) {
        throw new HttpError(404, '找不到这条任务，请刷新或新建');
      }
      const body = await readJsonBody(req);
      const requestedMode =
        body.mode === 'draft_prompt'
          ? 'draft_prompt'
          : body.mode === 'quick_first_prompt'
            ? 'quick_first_prompt'
            : 'clarify';
      const effectiveMode =
        requestedMode === 'quick_first_prompt'
          ? 'quick_first_prompt'
          : task.anchorConfirmed && requestedMode === 'draft_prompt'
            ? 'draft_prompt'
            : 'clarify';
      const requestedStage = body.stage === 'propose_need' ? 'propose_need' : 'guess_options';
      const effectiveStage = effectiveMode === 'clarify' ? requestedStage : effectiveMode;

      const userInput = typeof body.userInput === 'string' ? body.userInput.trim() : '';
      const originalDescription = typeof body.originalDescription === 'string'
        ? body.originalDescription.trim()
        : '';
      const selectionState = body.selectionState && typeof body.selectionState === 'object' && !Array.isArray(body.selectionState)
        ? body.selectionState
        : null;

      if (!userInput && effectiveMode !== 'draft_prompt') {
        throw new HttpError(400, '请先写下你本来想干嘛');
      }

      const settings = activeStore.getSettings();
      const fileContext = loadLocalFileContext([
        userInput,
        originalDescription,
        task.draftInput,
        task.anchor?.realGoal,
        task.anchor?.doneCriteria,
        ...(task.anchor?.hardBoundaries || [])
      ]);

      const prompt = buildGatePrompt({
        task,
        userInput: userInput || '按已确认的需求起草一条发给对方 AI 的话',
        originalDescription,
        fileContext,
        allowDraftDespiteIssues: Boolean(body.allowDraftDespiteIssues),
        mode: effectiveMode,
        stage: effectiveStage,
        settings
      });

      const { data: result, durationMs } = await activeRunner({
        kind: 'gate',
        prompt,
        schemaPath: gateSchemaPath,
        settings
      });

      // 硬闸门兜底：普通 clarify 未确认前清空代写；quick_first_prompt 允许直接写出第一句
      if (!task.anchorConfirmed && effectiveMode !== 'quick_first_prompt') {
        result.promptForAi = '';
      }

      const saved = activeStore.appendGateRound(taskId, {
        userInput: userInput || '按已确认的需求写发给对方 AI 的话',
        originalDescription: originalDescription || (effectiveMode === 'quick_first_prompt' ? userInput : ''),
        selectionState,
        filesRead: fileContext.filesRead,
        result,
        durationMs,
        stage: effectiveStage,
        preserveConfirmedAnchor: effectiveMode === 'draft_prompt'
      });

      sendJson(res, 200, saved);
      return;
    }

    const previewMatch = pathname.match(/^\/api\/tasks\/([^/]+)\/preview$/);
    if (method === 'POST' && previewMatch) {
      const taskId = decodeURIComponent(previewMatch[1]);
      const task = activeStore.getTask(taskId);
      if (!task) {
        throw new HttpError(404, '找不到这条任务，请刷新或新建');
      }

      const body = await readJsonBody(req);
      const aiReply = typeof body.aiReply === 'string' ? body.aiReply.trim() : '';
      if (!aiReply) {
        throw new HttpError(400, '请先把外部 AI 的回复粘贴进来再对比产品样子');
      }
      const promptSent = typeof body.promptSent === 'string' ? body.promptSent.trim() : '';
      const roughGoal = typeof body.roughGoal === 'string' ? body.roughGoal.trim() : '';
      const aiSource = typeof body.aiSource === 'string' && body.aiSource.trim()
        ? body.aiSource.trim()
        : '其他 AI';

      const settings = activeStore.getSettings();
      const fileContext = loadLocalFileContext([
        promptSent,
        aiReply,
        roughGoal,
        task.draftInput,
        task.currentPrompt,
        task.anchor?.realGoal,
        task.anchor?.doneCriteria,
        ...(task.anchor?.hardBoundaries || [])
      ]);

      const prompt = buildPreviewPrompt({
        task,
        promptSent,
        aiReply,
        aiSource,
        roughGoal,
        fileContext,
        settings
      });

      const { data: result, durationMs } = await activeRunner({
        kind: 'preview',
        prompt,
        schemaPath: previewSchemaPath,
        settings
      });

      const saved = activeStore.savePreview(taskId, {
        aiSource,
        promptSent,
        aiReply,
        roughGoal,
        filesRead: fileContext.filesRead,
        result,
        durationMs
      });

      sendJson(res, 200, saved);
      return;
    }

    const auditMatch = pathname.match(/^\/api\/tasks\/([^/]+)\/audit$/);
    if (method === 'POST' && auditMatch) {
      const requestReceivedAt = Date.now();
      const taskId = decodeURIComponent(auditMatch[1]);
      const task = activeStore.getTask(taskId);
      if (!task) {
        throw new HttpError(404, '找不到这条任务，请刷新或新建');
      }

      const body = await readJsonBody(req);
      const fallbackPreview = task.latestPreview || null;
      const aiReply = typeof body.aiReply === 'string' && body.aiReply.trim()
        ? body.aiReply.trim()
        : (fallbackPreview?.aiReply || '').trim();
      if (!aiReply) {
        throw new HttpError(400, '请先把外部 AI 的回复粘贴进来再分析');
      }
      const promptSent = typeof body.promptSent === 'string' && body.promptSent.trim()
        ? body.promptSent.trim()
        : (fallbackPreview?.promptSent || '').trim();
      const roughGoal = typeof body.roughGoal === 'string' && body.roughGoal.trim()
        ? body.roughGoal.trim()
        : (fallbackPreview?.roughGoal || '').trim();
      const aiSource = typeof body.aiSource === 'string' && body.aiSource.trim()
        ? body.aiSource.trim()
        : (fallbackPreview?.aiSource || '其他 AI');
      const chosenVersion = body.chosenVersion && typeof body.chosenVersion === 'object'
        ? body.chosenVersion
        : null;
      const allowedSideTypes = ['ai', 'user', 'alternative', 'reframe'];
      const chosenSide = allowedSideTypes.includes(body.chosenSide)
        ? body.chosenSide
        : (chosenVersion && allowedSideTypes.includes(chosenVersion.sourceType)
            ? chosenVersion.sourceType
            : '');
      const productPreview = body.productPreview && typeof body.productPreview === 'object'
        ? body.productPreview
        : (fallbackPreview?.result || null);

      const settings = activeStore.getSettings();
      const recentChatInputs = Array.isArray(task.chatMessages)
        ? task.chatMessages.slice(-4).map((m) => m.userMessage)
        : [];
      const fileContext = loadLocalFileContext([
        promptSent,
        aiReply,
        roughGoal,
        task.draftInput,
        task.currentPrompt,
        task.anchor?.realGoal,
        task.anchor?.doneCriteria,
        ...(task.anchor?.hardBoundaries || []),
        ...recentChatInputs
      ]);

      // v6：分析前先用程序扫描对方工作记录里的删除/改名/覆盖操作
      // 只查这一轮：从用户上一次贴回复之后，到这次贴回复为止
      const untilIso = new Date(requestReceivedAt).toISOString();
      const prevAudits = Array.isArray(task.audits) ? task.audits : [];
      // 重贴同一条回复重新分析时，不拿上一次分析时间卡掉自己：起点取“上一次贴的回复跟这次不一样”的那一轮
      const prevDifferent = [...prevAudits].reverse().find((a) => String(a.aiReply || '').trim() !== String(aiReply || '').trim());
      const sameAsBefore = prevAudits.find((a) => String(a.aiReply || '').trim() === String(aiReply || '').trim());
      const sinceIso = sameAsBefore
        ? String(sameAsBefore.actionScan?.sinceIso ?? (prevAudits[prevAudits.indexOf(sameAsBefore) - 1]?.createdAt || ''))
        : prevDifferent ? String(prevDifferent.createdAt || '') : '';
      const actionScanText = buildActionScanText(aiReply, untilIso, sinceIso);
      const actionScan = scanActionsForReply(aiReply, untilIso, sinceIso);
      const prompt = buildAuditPrompt({
        task,
        promptSent,
        aiReply,
        aiSource,
        roughGoal,
        chosenSide,
        chosenVersion,
        productPreview,
        fileContext,
        actionScanText,
        untilIso,
        levelOverride: ['轻', '重'].includes(task.levelOverride) ? task.levelOverride : '',
        settings
      });

      const { data: result, durationMs, timing: runTiming } = await activeRunner({
        kind: 'audit',
        prompt,
        schemaPath: auditSchemaPath,
        settings
      });

      const saved = activeStore.appendAuditRound(taskId, {
        aiSource,
        promptSent,
        aiReply,
        roughGoal,
        chosenSide,
        chosenVersion,
        productPreview,
        filesRead: fileContext.filesRead,
        result,
        durationMs,
        actionScan: { sinceIso, untilIso, logs: actionScan },
        timing: runTiming ? { ...runTiming, requestReceivedAt, savedAt: Date.now() } : { requestReceivedAt, savedAt: Date.now() }
      });

      sendJson(res, 200, saved);
      return;
    }

    // v6：拍板卡里的回答
    const decisionMatch = pathname.match(/^\/api\/tasks\/([^/]+)\/audits\/([^/]+)\/decision$/);
    if (method === 'POST' && decisionMatch) {
      const taskId = decodeURIComponent(decisionMatch[1]);
      const auditId = decodeURIComponent(decisionMatch[2]);
      const task = activeStore.getTask(taskId);
      if (!task) throw new HttpError(404, '找不到这条任务，请刷新或新建');
      const audit = (task.audits || []).find((a) => a.id === auditId);
      if (!audit) throw new HttpError(404, '找不到对应的分析记录');
      const body = await readJsonBody(req);
      const kind = ['confirm_goal', 'pick_plan', 'accept_result'].includes(body.kind) ? body.kind : '';
      const answer = ['yes', 'no'].includes(body.answer) ? body.answer : '';
      const note = typeof body.note === 'string' ? body.note.trim() : '';
      if (!kind || (!answer && !note)) throw new HttpError(400, '请先点一个选项或写一句');
      const question = String(audit.result?.checklist?.askUser?.question || '');
      activeStore.appendDecision(taskId, { auditId, kind, question, answer, note });
      // 答“对，就是这个”时，同时锁定顶部需求
      if (kind === 'confirm_goal' && answer === 'yes') {
        const goalText = String(audit.result?.checklist?.askUser?.goalText || '').trim();
        const latestTask = activeStore.getTask(taskId);
        activeStore.confirmAnchor(taskId, {
          anchor: { ...(latestTask.anchor || {}), realGoal: goalText || latestTask.anchor?.realGoal || '' },
          confirmed: true,
          saveSnapshot: true,
          source: '你在拍板卡里确认'
        });
      }
      if (kind === 'confirm_goal' && answer === 'no' && note) {
        const latestTask = activeStore.getTask(taskId);
        activeStore.confirmAnchor(taskId, {
          anchor: { ...(latestTask.anchor || {}), realGoal: note },
          confirmed: true,
          saveSnapshot: true,
          source: '你在拍板卡里确认'
        });
      }
      sendJson(res, 200, { task: activeStore.getTask(taskId) });
      return;
    }

    const replyMatch = pathname.match(/^\/api\/tasks\/([^/]+)\/audits\/([^/]+)\/reply$/);
    if (method === 'POST' && replyMatch) {
      const taskId = decodeURIComponent(replyMatch[1]);
      const auditId = decodeURIComponent(replyMatch[2]);
      const task = activeStore.getTask(taskId);
      if (!task) {
        throw new HttpError(404, '找不到这条任务，请刷新或新建');
      }
      const audit = (task.audits || []).find((a) => a.id === auditId);
      if (!audit) {
        throw new HttpError(404, '找不到对应的分析记录，请先拆解并给出首推方向');
      }

      const body = await readJsonBody(req);
      const selectedOptions = Array.isArray(body.selectedOptions) ? body.selectedOptions : [];
      const chosenVersion = body.chosenVersion && typeof body.chosenVersion === 'object'
        ? body.chosenVersion
        : null;
      const customRequirement = typeof body.customRequirement === 'string'
        ? body.customRequirement.trim()
        : '';
      const chosenVersions = Array.isArray(body.chosenVersions)
        ? body.chosenVersions.filter((v) => v && typeof v === 'object').slice(0, 10)
        : [];
      const rawUpdatedAnchor = body.updatedAnchor && typeof body.updatedAnchor === 'object'
        ? body.updatedAnchor
        : null;

      if (rawUpdatedAnchor && (!rawUpdatedAnchor.realGoal || !String(rawUpdatedAnchor.realGoal).trim())) {
        throw new HttpError(400, '更新后的「想做成什么」不能为空');
      }

      // v6 修：有落地检查时，一张卡都不点也能写回复（先追问题、按已选定的方案）
      const hasChecklist = Boolean(audit.result?.checklist && typeof audit.result.checklist === 'object');
      if (!hasChecklist && selectedOptions.length === 0 && !chosenVersion && !customRequirement && !rawUpdatedAnchor) {
        throw new HttpError(400, '请先确认首推方向或写一句补充要求');
      }

      const settings = activeStore.getSettings();
      const activeAnchor = rawUpdatedAnchor || task.anchor;
      const fileContext = loadLocalFileContext([
        audit.promptSent,
        audit.aiReply,
        customRequirement,
        task.draftInput,
        activeAnchor?.realGoal,
        activeAnchor?.doneCriteria,
        ...(activeAnchor?.hardBoundaries || [])
      ]);

      const prompt = buildReplyCommandPrompt({
        task,
        audit,
        confirmedAnchor: activeAnchor,
        selectedOptions,
        chosenVersion,
        chosenVersions,
        userPickedCard: body.userPickedCard !== false,
        customRequirement,
        fileContext,
        settings
      });

      const { data: result, durationMs } = await activeRunner({
        kind: 'reply',
        prompt,
        schemaPath: replySchemaPath,
        settings
      });

      const saved = activeStore.appendAuditReply(taskId, auditId, {
        selectedOptions,
        chosenVersion,
        chosenVersions,
        userPickedCard: body.userPickedCard !== false,
        customRequirement,
        updatedAnchor: rawUpdatedAnchor,
        filesRead: fileContext.filesRead,
        result,
        durationMs
      });

      sendJson(res, 200, saved);
      return;
    }

    const chatMatch = pathname.match(/^\/api\/tasks\/([^/]+)\/chat$/);
    if (chatMatch) {
      const taskId = decodeURIComponent(chatMatch[1]);
      const task = activeStore.getTask(taskId);
      if (!task) {
        throw new HttpError(404, '找不到这条任务，请刷新或新建');
      }

      if (method === 'DELETE') {
        const updated = activeStore.clearChatHistory(taskId);
        sendJson(res, 200, { task: updated });
        return;
      }

      if (method === 'POST') {
        const body = await readJsonBody(req);
        const message = typeof body.message === 'string' ? body.message.trim() : '';
        if (!message) {
          throw new HttpError(400, '请先写一句你想聊的内容');
        }

        const settings = activeStore.getSettings();
        const audits = Array.isArray(task.audits) ? task.audits : [];
        const latestAudit = audits.length > 0 ? audits[audits.length - 1] : null;
        const fileContext = loadLocalFileContext([
          message,
          task.draftInput,
          task.currentPrompt,
          task.anchor?.realGoal,
          task.anchor?.doneCriteria,
          ...(task.anchor?.hardBoundaries || []),
          task.latestPreview?.promptSent,
          task.latestPreview?.aiReply,
          latestAudit?.promptSent,
          latestAudit?.aiReply
        ]);

        const prompt = buildTaskChatPrompt({
          task,
          message,
          fileContext,
          settings
        });

        const { data: result, durationMs } = await activeRunner({
          kind: 'chat',
          prompt,
          schemaPath: chatSchemaPath,
          settings
        });

        const saved = activeStore.appendChatTurn(taskId, {
          userMessage: message,
          assistantReply: result.reply,
          filesRead: fileContext.filesRead,
          durationMs
        });

        sendJson(res, 200, saved);
        return;
      }
    }

    const verifyMatch = pathname.match(/^\/api\/tasks\/([^/]+)\/verify$/);
    if (method === 'POST' && verifyMatch) {
      const taskId = decodeURIComponent(verifyMatch[1]);
      const task = activeStore.getTask(taskId);
      if (!task) {
        throw new HttpError(404, '找不到这条任务，请刷新或新建');
      }

      const body = await readJsonBody(req);
      const artifactText = typeof body.artifactText === 'string' ? body.artifactText.trim() : '';
      const rawImages = Array.isArray(body.images) ? body.images : [];
      if (!artifactText && rawImages.length === 0) {
        throw new HttpError(400, '请先贴入成品内容/文件路径，或者上传一张产品截图再验证');
      }

      const settings = activeStore.getSettings();
      const fileContext = loadLocalFileContext([
        artifactText,
        task.draftInput,
        task.anchor?.realGoal,
        task.anchor?.doneCriteria,
        ...(task.anchor?.hardBoundaries || [])
      ]);

      const { imagePaths, imageNames, cleanup } = materializeUploadedImages(rawImages);
      try {
        const prompt = buildVerifyPrompt({
          task,
          artifactText,
          imageCount: imagePaths.length,
          fileContext,
          settings
        });

        const { data: result, durationMs } = await activeRunner({
          kind: 'verify',
          prompt,
          schemaPath: verifySchemaPath,
          imagePaths,
          settings
        });

        const saved = activeStore.appendVerification(taskId, {
          artifactText,
          imageNames,
          filesRead: fileContext.filesRead,
          result,
          durationMs
        });

        sendJson(res, 200, saved);
        return;
      } finally {
        cleanup();
      }
    }

    const verifyReplyMatch = pathname.match(/^\/api\/tasks\/([^/]+)\/verifications\/([^/]+)\/reply$/);
    if (method === 'POST' && verifyReplyMatch) {
      const taskId = decodeURIComponent(verifyReplyMatch[1]);
      const verifyId = decodeURIComponent(verifyReplyMatch[2]);
      const task = activeStore.getTask(taskId);
      if (!task) {
        throw new HttpError(404, '找不到这条任务，请刷新或新建');
      }
      const verification = (task.verifications || []).find((v) => v.id === verifyId);
      if (!verification) {
        throw new HttpError(404, '找不到对应的成品验证记录，请先执行验证');
      }

      const body = await readJsonBody(req);
      const selectedImprovements = Array.isArray(body.selectedImprovements) ? body.selectedImprovements : [];
      const selectedAlternatives = Array.isArray(body.selectedAlternatives) ? body.selectedAlternatives : [];
      const customNote = typeof body.customNote === 'string' ? body.customNote.trim() : '';

      if (selectedImprovements.length === 0 && selectedAlternatives.length === 0 && !customNote) {
        throw new HttpError(400, '请至少勾选 1 条需改进处、改用替代方案，或写一句补充要求');
      }

      const settings = activeStore.getSettings();
      const fileContext = loadLocalFileContext([
        verification.artifactText,
        customNote,
        task.draftInput,
        task.anchor?.realGoal,
        task.anchor?.doneCriteria,
        ...(task.anchor?.hardBoundaries || [])
      ]);

      const prompt = buildVerifyReplyPrompt({
        task,
        verification,
        selectedImprovements,
        selectedAlternatives,
        customNote,
        fileContext,
        settings
      });

      const { data: result, durationMs } = await activeRunner({
        kind: 'verify_reply',
        prompt,
        schemaPath: replySchemaPath,
        settings
      });

      const saved = activeStore.appendVerificationReply(taskId, verifyId, {
        selectedImprovements,
        selectedAlternatives,
        customNote,
        filesRead: fileContext.filesRead,
        result,
        durationMs
      });

      sendJson(res, 200, saved);
      return;
    }

    const taskMatch = pathname.match(/^\/api\/tasks\/([^/]+)$/);
    if (taskMatch) {
      const taskId = decodeURIComponent(taskMatch[1]);

      if (method === 'GET') {
        const task = activeStore.getTask(taskId);
        if (!task) {
          throw new HttpError(404, '找不到这条任务');
        }
        sendJson(res, 200, { task });
        return;
      }

      if (method === 'PATCH') {
        const body = await readJsonBody(req);
        const updated = activeStore.updateTask(taskId, body);
        if (!updated) {
          throw new HttpError(404, '找不到这条任务');
        }
        sendJson(res, 200, { task: updated });
        return;
      }

      if (method === 'DELETE') {
        const ok = activeStore.deleteTask(taskId);
        if (!ok) {
          throw new HttpError(404, '找不到这条任务');
        }
        sendJson(res, 200, { deleted: true });
        return;
      }
    }

    throw new HttpError(404, '接口不存在');
  }

  return http.createServer(async (req, res) => {
    try {
      const parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = parsedUrl.pathname;

      if (pathname.startsWith('/api/')) {
        await handleApi(req, res, pathname);
        return;
      }

      if (req.method !== 'GET' && req.method !== 'HEAD') {
        sendJson(res, 405, { error: '不支持的请求方法' });
        return;
      }

      serveStaticFile(res, pathname);
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      const message = err?.message || '服务内部出错';
      sendJson(res, status, { error: message });
    }
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;

if (isMain) {
  const port = Number(process.env.PORT) || 3856;
  const host = process.env.HOST || '127.0.0.1';
  const server = createApp();

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`端口 ${port} 已被占用，可改用 PORT=3857 npm start 启动。`);
    } else {
      console.error('服务启动失败：', err.message);
    }
    process.exit(1);
  });

  server.listen(port, host, () => {
    console.log(`落地把关 v6 已启动：http://${host}:${port}`);
  });
}
