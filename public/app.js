const state = {
  tasks: [],
  activeTaskId: null,
  settings: null,
  aiSource: 'ChatGPT',
  searchQuery: '',
  gateBusy: false,
  previewBusy: false,
  auditBusy: false,
  replyBusy: false,
  chatBusy: false,
  verifyBusy: false,
  verifyReplyBusy: false,
  verifyImages: [],
  selectedVerifyId: null,
  selectedVerifyImprovementIds: [],
  selectedVerifyAlternativeIds: [],
  selectedPreviewVersionId: null,
  selectedPreviewId: null,
  selectedDecisionId: null,
  selectedDecisionAuditId: null
};

const STATUS_MAP = {
  draft: { text: '未定需求', pill: '', dot: 'dot-draft' },
  clarifying: { text: '核对需求中', pill: 'pill-warn', dot: 'dot-warn' },
  blocked_by_gate: { text: '意见被否掉', pill: 'pill-danger', dot: 'dot-blocked' },
  ready_to_send: { text: '需求已对齐', pill: 'pill-ok', dot: 'dot-ready' },
  audited_landing: { text: '拆解：真在落地', pill: 'pill-ok', dot: 'dot-ready' },
  audited_mixed: { text: '拆解：一半落地一半虚', pill: 'pill-warn', dot: 'dot-warn' },
  audited_theater: { text: '拆解：只做表面成果', pill: 'pill-danger', dot: 'dot-blocked' },
  audited_appeasement: { text: '拆解：顺情绪交差', pill: 'pill-danger', dot: 'dot-blocked' }
};

function el(id) {
  return document.getElementById(id);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function showToast(msg) {
  const toast = el('toast');
  toast.textContent = msg;
  toast.classList.remove('hidden');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => {
    toast.classList.add('hidden');
  }, 2400);
}

async function copyText(text, successMsg = '已复制到剪贴板') {
  try {
    await navigator.clipboard.writeText(text);
    showToast(successMsg);
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    document.body.appendChild(area);
    area.select();
    document.execCommand('copy');
    document.body.removeChild(area);
    showToast(successMsg);
  }
}

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `请求失败 (${res.status})`);
  }
  return data;
}

function getActiveTask() {
  return state.tasks.find((t) => t.id === state.activeTaskId) || null;
}

function startTimer(timerEl) {
  const started = Date.now();
  timerEl.textContent = '已用 0 秒...';
  timerEl.classList.remove('hidden');
  const id = setInterval(() => {
    const sec = Math.floor((Date.now() - started) / 1000);
    timerEl.textContent = `已用 ${sec} 秒...`;
  }, 500);
  return () => {
    clearInterval(id);
    timerEl.classList.add('hidden');
  };
}

function renderTaskList() {
  const listEl = el('task-list');
  const q = state.searchQuery.trim().toLowerCase();
  const filtered = state.tasks.filter((t) => {
    if (!q) return true;
    return (
      (t.title || '').toLowerCase().includes(q) ||
      (t.anchor?.realGoal || '').toLowerCase().includes(q)
    );
  });

  if (filtered.length === 0) {
    listEl.innerHTML = `<div style="padding:12px;color:#9aa39d;font-size:12.5px;">${
      state.tasks.length === 0 ? '暂无任务，点上方「新建一件事」开始' : '没有匹配的任务'
    }</div>`;
    return;
  }

  listEl.innerHTML = filtered
    .map((task) => {
      const info = STATUS_MAP[task.status] || STATUS_MAP.draft;
      const activeCls = task.id === state.activeTaskId ? 'active' : '';
      const auditCount = Array.isArray(task.audits) ? task.audits.length : 0;
      const confirmMark = task.anchorConfirmed ? '已确认需求' : '待确认需求';
      return `
        <div class="task-item ${activeCls}" data-task-id="${escapeHtml(task.id)}">
          <div class="task-item-main">
            <div class="task-item-title">${escapeHtml(task.title || '未命名任务')}</div>
            <div class="task-item-meta">
              <span class="dot ${info.dot}"></span>
              <span>${escapeHtml(confirmMark)}</span>
              ${auditCount > 0 ? `<span>· 拆解 ${auditCount}</span>` : ''}
            </div>
          </div>
          <button type="button" class="task-item-del" data-del-id="${escapeHtml(task.id)}" title="删除任务">✕</button>
        </div>
      `;
    })
    .join('');

  listEl.querySelectorAll('.task-item').forEach((node) => {
    node.addEventListener('click', (e) => {
      const delBtn = e.target.closest('[data-del-id]');
      if (delBtn) {
        e.stopPropagation();
        handleDeleteTask(delBtn.dataset.delId);
        return;
      }
      selectTask(node.dataset.taskId);
    });
  });
}

function renderFilesReadPill(filesRead) {
  if (!Array.isArray(filesRead) || filesRead.length === 0) return '';
  const tip = filesRead.map((f) => `${f.path}${f.truncated ? '（已节选）' : ''}`).join('\n');
  return `<span class="files-read-pill" title="${escapeHtml(tip)}">已自动读 ${filesRead.length} 个本地文件</span>`;
}

function renderAnchor(task) {
  el('task-title-display').textContent = task.title || '未命名任务';
  const pill = el('task-status-pill');
  const anchorView = el('anchor-view');
  const confirmBar = el('anchor-confirm-bar');
  const confirmHint = el('anchor-confirm-hint');
  const editBtn = el('btn-edit-anchor');
  const revertBtn = el('btn-revert-anchor');

  if (revertBtn) {
    if (task.previousAnchorSnapshot && typeof task.previousAnchorSnapshot === 'object') {
      revertBtn.classList.remove('hidden');
    } else {
      revertBtn.classList.add('hidden');
    }
  }

  const anchor = task.anchor || {};
  const hasAnchorSummary = Boolean(
    anchor.realGoal ||
    anchor.doneCriteria ||
    (Array.isArray(anchor.hardBoundaries) && anchor.hardBoundaries.length > 0)
  );

  if (task.anchorConfirmed) {
    pill.textContent = '已定下来';
    pill.className = 'status-pill pill-ok';
    confirmBar.classList.remove('hidden');
    confirmBar.classList.add('is-confirmed');
    confirmHint.textContent = `已记下你的需求${task.anchorConfirmedAt ? `（${formatTime(task.anchorConfirmedAt)}）` : ''}：做产品样子对比和首推时会按这三条把关。`;
  } else {
    pill.textContent = hasAnchorSummary ? '初步想法' : '刚新建';
    pill.className = 'status-pill pill-warn';
    confirmBar.classList.add('hidden');
    confirmBar.classList.remove('is-confirmed');
  }

  if (hasAnchorSummary) {
    anchorView.classList.remove('hidden');
    editBtn.textContent = '修改三项';
  } else {
    anchorView.classList.add('hidden');
    editBtn.textContent = '手动写三项';
  }

  const goalEl = el('anchor-goal');
  const doneEl = el('anchor-done');
  const boundEl = el('anchor-boundaries');

  if (anchor.realGoal) {
    goalEl.textContent = anchor.realGoal;
    goalEl.classList.remove('muted');
  } else {
    goalEl.textContent = '还没定下来';
    goalEl.classList.add('muted');
  }

  if (anchor.doneCriteria) {
    doneEl.textContent = anchor.doneCriteria;
    doneEl.classList.remove('muted');
  } else {
    doneEl.textContent = '还没写明';
    doneEl.classList.add('muted');
  }

  if (Array.isArray(anchor.hardBoundaries) && anchor.hardBoundaries.length > 0) {
    boundEl.textContent = anchor.hardBoundaries.map((b, i) => `${i + 1}. ${b}`).join('\n');
    boundEl.classList.remove('muted');
  } else {
    boundEl.textContent = '暂无';
    boundEl.classList.add('muted');
  }
}

function renderGateLockState() {
  // v2.1 去掉左栏，主区打开即用
}

/**
 * 获取任务最初写下的描述（切任务或刷新页面时回显，不丢失前面内容）。
 */
function getTaskDraftText(task) {
  if (!task) return '';
  if (typeof task.draftInput === 'string' && task.draftInput.trim()) {
    return task.draftInput;
  }
  const history = Array.isArray(task.intakeHistory) ? task.intakeHistory : [];
  const firstDescRound = history.find(
    (round) => round.stage !== 'propose_need' && round.stage !== 'draft_prompt' && round.userInput
  );
  return firstDescRound?.userInput || history[0]?.userInput || '';
}

/**
 * 从问题卡里收集用户点击的选项（支持单选与多选）及手填补充内容，并保留选中状态结构。
 */
function collectClarifyPayload(questions, area) {
  const answers = [];
  const selectionState = {};

  questions.forEach((q, qIdx) => {
    const selectedBtns = Array.from(area.querySelectorAll(`.q-option-btn.selected[data-q-idx="${qIdx}"]`));
    const customInput = area.querySelector(`.q-custom-input[data-q-idx="${qIdx}"]`);
    const chosenTexts = selectedBtns.map((b) => b.dataset.optionText || '').filter(Boolean);
    const extraText = customInput ? customInput.value.trim() : '';

    if (chosenTexts.length > 0 || extraText) {
      selectionState[String(qIdx)] = {
        chosen: chosenTexts,
        extra: extraText
      };
      const parts = [];
      if (chosenTexts.length > 0) {
        parts.push(`我选：${chosenTexts.map((t) => `「${t}」`).join('、')}`);
      }
      if (extraText) parts.push(`补充：${extraText}`);
      answers.push(`问题 ${qIdx + 1}（${q.question}）：${parts.join('；')}`);
    }
  });

  return { answers, selectionState };
}

function renderLatestGateResult(task) {
  const area = el('gate-result-area');
  const history = Array.isArray(task.intakeHistory) ? task.intakeHistory : [];
  let latestDraftRound = null;
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const r = history[i]?.result || {};
    if (r.promptForAi && r.promptForAi.trim()) {
      latestDraftRound = history[i];
      break;
    }
  }

  const draftRes = latestDraftRound?.result;
  if (!draftRes?.promptForAi || !draftRes.promptForAi.trim()) {
    area.classList.add('hidden');
    area.innerHTML = '';
    return;
  }

  const checksHtml = Array.isArray(draftRes.antiDriftChecks) && draftRes.antiDriftChecks.length > 0
    ? `<div style="margin-top:8px;">
        <div class="kv-line"><strong>发出去之后，重点盯这几点：</strong></div>
        <ul class="plain-list">${draftRes.antiDriftChecks.map((c) => `<li>${escapeHtml(c)}</li>`).join('')}</ul>
      </div>`
    : '';

  area.innerHTML = `
    <div class="block-card">
      <h3>
        <span>第一句开场话（可直接发给对方 AI）</span>
        <button type="button" class="btn btn-primary btn-sm" id="btn-copy-prompt">一键复制</button>
      </h3>
      <div class="prompt-box" id="generated-prompt-text">${escapeHtml(draftRes.promptForAi)}</div>
      ${checksHtml}
    </div>
  `;
  area.classList.remove('hidden');

  const copyBtn = el('btn-copy-prompt');
  if (copyBtn) {
    copyBtn.addEventListener('click', () => copyText(draftRes.promptForAi, '已复制第一句发给对方 AI 的话'));
  }
}

function renderGateHistory() {
  // v2.1 去掉了左栏多轮问卷历史
}

function normalizePreviewVersions(pr) {
  if (!pr || typeof pr !== 'object') return [];
  if (Array.isArray(pr.productVersions) && pr.productVersions.length > 0) {
    return pr.productVersions
      .filter((v) => v && typeof v === 'object')
      .map((v, idx) => ({
        id: String(v.id || `ver_${idx + 1}`),
        sourceType: ['ai', 'user', 'alternative', 'reframe'].includes(v.sourceType)
          ? v.sourceType
          : 'alternative',
        badgeLabel: String(
          v.badgeLabel ||
            (v.sourceType === 'ai'
              ? 'AI 主推做法'
              : v.sourceType === 'user'
                ? '按你的需要'
                : v.sourceType === 'reframe'
                  ? '跳出当前假设'
                  : `其他方案 ${idx + 1}`)
        ),
        headline: String(v.headline || ''),
        whatItLooksLike: String(v.whatItLooksLike || ''),
        keyDifference: String(v.keyDifference || ''),
        proposedTitle: String(v.proposedTitle || ''),
        proposedGoal: String(v.proposedGoal || '')
      }));
  }
  const legacy = [];
  if (pr.aiVersion && typeof pr.aiVersion === 'object') {
    legacy.push({
      id: 'ver_ai',
      sourceType: 'ai',
      badgeLabel: '照对面 AI 建议做出来的样子',
      headline: String(pr.aiVersion.headline || ''),
      whatItLooksLike: String(pr.aiVersion.whatItLooksLike || ''),
      keyDifference: String(pr.aiVersion.keyDifference || ''),
      proposedTitle: '',
      proposedGoal: ''
    });
  }
  if (pr.userVersion && typeof pr.userVersion === 'object') {
    legacy.push({
      id: 'ver_user',
      sourceType: 'user',
      badgeLabel: '按你的需要做出来的样子',
      headline: String(pr.userVersion.headline || ''),
      whatItLooksLike: String(pr.userVersion.whatItLooksLike || ''),
      keyDifference: String(pr.userVersion.keyDifference || ''),
      proposedTitle: '',
      proposedGoal: ''
    });
  }
  return legacy;
}

function renderVersionCardsHtml(versions, selectedId, recommendedId = null, task = null) {
  const curTitle = task?.title || '未命名任务';
  const curGoal = task?.anchor?.realGoal || task?.draftInput || '还没定下来';

  return versions
    .map((v) => {
      const isSel = selectedId === v.id;
      const isRec = Boolean(recommendedId && recommendedId === v.id);
      const sideClass = v.sourceType === 'user'
        ? 'is-user-side'
        : v.sourceType === 'reframe'
          ? 'is-reframe-side'
          : v.sourceType === 'alternative'
            ? 'is-alt-side'
            : '';
      const kindClass = v.sourceType === 'user'
        ? 'kind-user'
        : v.sourceType === 'reframe'
          ? 'kind-reframe'
          : v.sourceType === 'alternative'
            ? 'kind-alt'
            : 'kind-ai';
      const diffTitle = v.sourceType === 'user'
        ? '守住了什么：'
        : v.sourceType === 'reframe'
          ? '跳出原因与代价：'
          : '关键区别：';
      const recChip = isRec ? '<span class="version-rec-chip">工具首推</span>' : '';
      const nextTitle = v.proposedTitle || v.headline || curTitle;
      const nextGoal = v.proposedGoal || v.whatItLooksLike || '';
      const adoptBlock = v.sourceType === 'reframe' && nextGoal
        ? `
          <div class="reframe-adopt-row">
            <button type="button" class="btn btn-ghost btn-sm btn-adopt-reframe" data-adopt-reframe-id="${escapeHtml(v.id)}">采用这版，更新顶部需求</button>
          </div>
          <div class="reframe-confirm-box hidden" data-confirm-reframe-id="${escapeHtml(v.id)}">
            <div class="reframe-confirm-title">确认要把顶部任务替换成这版吗？（支持随时一键撤回）</div>
            <div class="reframe-diff-line"><strong>原顶部：</strong>${escapeHtml(curTitle)} — ${escapeHtml(curGoal)}</div>
            <div class="reframe-diff-line is-new"><strong>替换为：</strong>${escapeHtml(nextTitle)} — ${escapeHtml(nextGoal)}</div>
            <div class="reframe-confirm-actions">
              <button type="button" class="btn btn-primary btn-sm btn-confirm-reframe" data-confirm-apply-id="${escapeHtml(v.id)}">确认替换顶部需求</button>
              <button type="button" class="btn btn-ghost btn-sm btn-cancel-reframe" data-confirm-cancel-id="${escapeHtml(v.id)}">取消</button>
            </div>
          </div>
        `
        : '';

      return `
        <div class="product-card-shell">
          <button type="button" class="product-picture-card ${sideClass} ${isSel ? 'selected' : ''}" data-version-id="${escapeHtml(v.id)}" aria-pressed="${isSel ? 'true' : 'false'}">
            <div class="product-card-top">
              <span class="product-card-badges">
                <span class="product-card-kind ${kindClass}">${escapeHtml(v.badgeLabel)}</span>
                ${recChip}
              </span>
              <span class="product-card-pick">${isSel ? '✓ 已选' : '点选这版'}</span>
            </div>
            <div class="product-card-headline">${escapeHtml(v.headline)}</div>
            <div class="product-card-body">${escapeHtml(v.whatItLooksLike)}</div>
            <div class="product-card-diff"><strong>${diffTitle}</strong>${escapeHtml(v.keyDifference)}</div>
          </button>
          ${adoptBlock}
        </div>
      `;
    })
    .join('');
}

function renderPreviewArea(task) {
  const area = el('preview-result-area');
  const audits = Array.isArray(task.audits) ? task.audits : [];
  // 已有完整分析结果时由统一的 #audit-result-area 展示产品样子与首推，不重复占屏
  if (audits.length > 0) {
    area.classList.add('hidden');
    area.innerHTML = '';
    return;
  }

  const preview = task.latestPreview;
  if (!preview || !preview.result) {
    area.classList.add('hidden');
    area.innerHTML = '';
    return;
  }

  const versions = normalizePreviewVersions(preview.result);
  if (versions.length === 0) {
    area.classList.add('hidden');
    area.innerHTML = '';
    return;
  }

  if (state.selectedPreviewId !== preview.id) {
    state.selectedPreviewId = preview.id;
    state.selectedPreviewVersionId = versions.find((v) => v.sourceType === 'user')?.id || versions[0]?.id || null;
  }

  const cardsHtml = renderVersionCardsHtml(versions, state.selectedPreviewVersionId, null);
  const gridClass = versions.length === 1 ? 'preview-compare-grid is-single' : 'preview-compare-grid';
  const legacyHeading = versions.length === 1
    ? '已有这 1 种产品样子（点上方按钮可直接出首推）'
    : `已有这 ${versions.length} 种做出来的产品样子（点上方按钮可一次出齐首推）`;
  area.innerHTML = `
    <div class="block-card preview-stage-card">
      <h3>
        <span>${legacyHeading}${renderFilesReadPill(preview.filesRead)}</span>
        <span class="timer-text" style="display:inline-block;">${preview.durationMs ? `耗时 ${(preview.durationMs / 1000).toFixed(1)}s` : ''}</span>
      </h3>
      <div class="${gridClass}">
        ${cardsHtml}
      </div>
      <div class="input-toolbar" style="margin-top:10px;">
        <button type="button" class="btn btn-accent" id="btn-legacy-run-audit">按我选的样子，补出唯一首推方向</button>
      </div>
    </div>
  `;
  area.classList.remove('hidden');

  area.querySelectorAll('.product-picture-card').forEach((card) => {
    card.addEventListener('click', () => {
      const versionId = card.dataset.versionId;
      if (!versionId) return;
      state.selectedPreviewVersionId = versionId;
      area.querySelectorAll('.product-picture-card').forEach((c) => {
        const isCurrent = c.dataset.versionId === versionId;
        c.classList.toggle('selected', isCurrent);
        c.setAttribute('aria-pressed', isCurrent ? 'true' : 'false');
        const tag = c.querySelector('.product-card-pick');
        if (tag) tag.textContent = isCurrent ? '✓ 已选' : '点选这版';
      });
    });
  });

  const legacyAuditBtn = el('btn-legacy-run-audit');
  if (legacyAuditBtn) {
    legacyAuditBtn.addEventListener('click', handleRunAudit);
  }
}

function renderOrientationBlock(ori) {
  const hasFastFinish = typeof ori.isFastFinishOriented === 'boolean';
  const gridClass = hasFastFinish ? 'orientation-grid-3' : 'orientation-grid';

  return `
    <div class="block-card">
      <h3>目标定性：落实需求 vs AI 自己快速结束 / 顺情绪交差</h3>
      <div class="${gridClass}">
        <div class="orientation-box">
          <div class="orientation-label">是否以用户需求落地为目标</div>
          <div class="orientation-value ${ori.isGoalDriven ? 'orientation-good' : 'orientation-bad'}">
            ${ori.isGoalDriven ? '是（面对真实约束）' : '否（脱离实际目标）'}
          </div>
        </div>
        ${
          hasFastFinish
            ? `
          <div class="orientation-box">
            <div class="orientation-label">是否在急于自己快速结束</div>
            <div class="orientation-value ${ori.isFastFinishOriented ? 'orientation-bad' : 'orientation-good'}">
              ${ori.isFastFinishOriented ? '是（急着收尾交差）' : '否（愿意深挖落地）'}
            </div>
          </div>
        `
            : ''
        }
        <div class="orientation-box">
          <div class="orientation-label">是否在顺应情绪交差</div>
          <div class="orientation-value ${ori.isEmotionAppeasing ? 'orientation-bad' : 'orientation-good'}">
            ${ori.isEmotionAppeasing ? '是（迎合/空话明显）' : '否（没有刻意迎合）'}
          </div>
        </div>
      </div>
      <div style="font-size:13px;">${escapeHtml(ori.explanation || '')}</div>
    </div>
  `;
}

function renderReplyOutputBlock(audit) {
  const replies = Array.isArray(audit.replies) ? audit.replies : [];
  if (replies.length === 0) {
    return '';
  }

  const latestReply = replies[replies.length - 1];
  const rr = latestReply.result || {};
  const whyList = Array.isArray(rr.whyThisWorks) && rr.whyThisWorks.length > 0
    ? `<div class="kv-line" style="margin-top:8px;"><strong>这段话堵住了哪些漏洞：</strong></div>
       <ul class="plain-list">${rr.whyThisWorks.map((w) => `<li>${escapeHtml(w)}</li>`).join('')}</ul>`
    : '';
  const nextChecks = Array.isArray(rr.whatToCheckNext) && rr.whatToCheckNext.length > 0
    ? `<div class="kv-line" style="margin-top:8px;"><strong>发过去后，下一轮重点盯哪几件事：</strong></div>
       <ul class="plain-list">${rr.whatToCheckNext.map((c) => `<li>${escapeHtml(c)}</li>`).join('')}</ul>`
    : '';

  const olderHtml = replies.length > 1
    ? `<details class="history-details" style="margin-top:10px;">
        <summary>查看之前生成的 ${replies.length - 1} 版回复</summary>
        <div class="history-list">
          ${replies
            .slice(0, -1)
            .reverse()
            .map(
              (rep, idx) => `
              <div class="history-entry">
                <div class="history-entry-head">
                  <span>第 ${replies.length - 1 - idx} 版</span>
                  <span>${formatTime(rep.createdAt)}</span>
                </div>
                <div style="white-space:pre-wrap;">${escapeHtml(rep.result?.replyToAi || '')}</div>
              </div>
            `
            )
            .join('')}
        </div>
      </details>`
    : '';

  const chosenVerPill = latestReply.chosenVersion?.headline
    ? `<span class="chosen-side-pill">按「${escapeHtml(latestReply.chosenVersion.badgeLabel || '已选方案')}：${escapeHtml(latestReply.chosenVersion.headline)}」生成</span>`
    : '';

  return `
    <div class="reply-output-card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;">
        <strong style="font-size:14px;">按已确认需求写好的回复（唯一一条，直接发给 ${escapeHtml(audit.aiSource)}）${chosenVerPill}</strong>
        <button type="button" class="btn btn-accent btn-sm" id="btn-copy-command-reply">一键复制发给对方 AI</button>
      </div>
      <div class="kv-line" style="color:var(--text-sub);margin-bottom:8px;">
        <strong>指挥思路：</strong>${escapeHtml(rr.commandStrategy || '')}${latestReply.durationMs ? `（耗时 ${(latestReply.durationMs / 1000).toFixed(1)}s）` : ''}
      </div>
      <div class="prompt-box" id="command-reply-text">${escapeHtml(rr.replyToAi || '')}</div>
      ${whyList}
      ${nextChecks}
      ${olderHtml}
    </div>
  `;
}

function resolveAuditOptions(result) {
  const raw = Array.isArray(result?.decisionOptions) ? result.decisionOptions.filter(Boolean) : [];
  if (raw.length === 0) {
    return { options: [], recommendedId: null, hasExplicitRec: false };
  }

  const explicitRecId = typeof result?.recommendedOptionId === 'string' && result.recommendedOptionId.trim()
    ? result.recommendedOptionId.trim()
    : null;
  let recIdx = explicitRecId ? raw.findIndex((o) => o.id === explicitRecId) : -1;
  if (recIdx === -1) {
    recIdx = raw.findIndex((o) => o.isRecommended === true);
  }
  const hasExplicitRec = recIdx !== -1;
  if (recIdx === -1) recIdx = 0;

  const recOpt = raw[recIdx];
  const rest = raw.filter((_, idx) => idx !== recIdx);
  const options = [recOpt, ...rest];
  return {
    options,
    recommendedId: recOpt?.id || null,
    hasExplicitRec
  };
}

function getDefaultOptionId(result, options) {
  if (!Array.isArray(options) || options.length === 0) return null;
  const recId = typeof result?.recommendedOptionId === 'string' ? result.recommendedOptionId.trim() : '';
  if (recId && options.some((o) => o.id === recId)) return recId;
  const recOpt = options.find((o) => o.isRecommended === true);
  if (recOpt?.id) return recOpt.id;
  return options[0]?.id || null;
}

function renderBreakdownVerdictBadge(verdict) {
  if (verdict === '保留') return '<span class="verdict-pill verdict-pill-keep">保留</span>';
  if (verdict === '修改') return '<span class="verdict-pill verdict-pill-edit">修改</span>';
  if (verdict === '否掉') return '<span class="verdict-pill verdict-pill-drop">否掉</span>';
  return '';
}

function renderAuditDetailFold(r) {
  const isNewFormat = Array.isArray(r.keyIssues);
  if (isNewFormat) {
    const keyIssues = Array.isArray(r.keyIssues) ? r.keyIssues : [];
    const breakdowns = Array.isArray(r.suggestionBreakdowns) ? r.suggestionBreakdowns : [];
    const blindSpot = typeof r.userBlindSpotNote === 'string' ? r.userBlindSpotNote.trim() : '';
    if (keyIssues.length === 0 && breakdowns.length === 0 && !blindSpot) {
      return '';
    }

    const detailBlocks = [];
    if (keyIssues.length > 0) {
      const issuesHtml = keyIssues
        .map(
          (k) => `
          <div class="objection-item">
            <div class="kv-line"><strong>核心问题：</strong>${escapeHtml(k.issue)}</div>
            <div class="kv-line"><strong>影响：</strong>${escapeHtml(k.whyItMatters)}</div>
            <div class="kv-line"><strong>怎么改：</strong>${escapeHtml(k.fixDirection)}</div>
          </div>
        `
        )
        .join('');
      detailBlocks.push(`<div class="block-card"><h3>最要紧的核心问题（${keyIssues.length} 条）</h3>${issuesHtml}</div>`);
    }

    if (breakdowns.length > 0) {
      const bdHtml = breakdowns
        .map(
          (b) => `
          <div class="breakdown-item">
            <div class="kv-line">${renderBreakdownVerdictBadge(b.verdict)}<strong>它的建议：</strong>${escapeHtml(b.suggestion)}</div>
            <div class="kv-line"><strong>大白话意思：</strong>${escapeHtml(b.plainMeaning)}</div>
            <div class="kv-line" style="color:var(--text-sub);"><strong>原因：</strong>${escapeHtml(b.reason)}</div>
          </div>
        `
        )
        .join('');
      detailBlocks.push(`<div class="block-card"><h3>逐条大白话拆解（${breakdowns.length} 条）</h3>${bdHtml}</div>`);
    }

    if (blindSpot) {
      detailBlocks.push(`<div class="block-card"><h3>对面 AI 反向指出的问题（别忽略）</h3><div style="font-size:13px;">${escapeHtml(blindSpot)}</div></div>`);
    }

    const summaryParts = [];
    summaryParts.push(`核心问题 ${keyIssues.length} 条`);
    summaryParts.push(`逐条拆解 ${breakdowns.length} 条`);
    if (blindSpot) summaryParts.push('含盲区提醒');

    return `
      <details class="audit-details-fold" id="audit-details-fold">
        <summary>展开查看依据与拆解详情（${summaryParts.join(' · ')}）</summary>
        ${detailBlocks.join('')}
      </details>
    `;
  }

  // 兼容旧格式历史记录：把所有旧依据收进可展开详情
  const legacyBlocks = [];
  const breakdowns = Array.isArray(r.suggestionBreakdowns) ? r.suggestionBreakdowns : [];
  if (breakdowns.length > 0) {
    const bdHtml = breakdowns
      .map(
        (b) => `
        <div class="breakdown-item">
          <div class="kv-line"><strong>它的建议：</strong>${escapeHtml(b.suggestion)}</div>
          <div class="kv-line"><strong>大白话意思：</strong>${escapeHtml(b.plainMeaning)}</div>
          <div class="breakdown-pros-cons">
            <div class="mini-pro"><strong>好处：</strong>${escapeHtml(b.pros || '')}</div>
            <div class="mini-con"><strong>坏处：</strong>${escapeHtml(b.cons || '')}</div>
          </div>
        </div>
      `
      )
      .join('');
    legacyBlocks.push(`<div class="block-card"><h3>逐条大白话：这些建议是什么意思、有什么好处和坏处</h3>${bdHtml}</div>`);
  }

  const rejected = Array.isArray(r.rejectedSurfaceDeliverables) ? r.rejectedSurfaceDeliverables : [];
  if (rejected.length > 0) {
    const rejHtml = rejected
      .map(
        (item) => `
        <div class="objection-item">
          <div class="kv-line"><strong>直接否掉：</strong>${escapeHtml(item.whatAiProposed)}</div>
          <div class="kv-line"><strong>它绕开了什么：</strong>${escapeHtml(item.skippedDirection)}</div>
          <div class="kv-line"><strong>为什么直接否掉：</strong>${escapeHtml(item.rejectionReason)}</div>
        </div>
      `
      )
      .join('');
    legacyBlocks.push(`<div class="block-card"><h3>直接否定的部分（只顾做看得见的成果，绕开先弄清方向）</h3>${rejHtml}</div>`);
  }

  if (r.targetOrientation) {
    legacyBlocks.push(renderOrientationBlock(r.targetOrientation));
  }

  const pros = Array.isArray(r.prosInCurrentSituation) ? r.prosInCurrentSituation.filter(Boolean) : [];
  const cons = Array.isArray(r.consInCurrentSituation) ? r.consInCurrentSituation.filter(Boolean) : [];
  if (pros.length > 0 || cons.length > 0) {
    legacyBlocks.push(`
      <div class="block-card">
        <h3>按这份回复走，整体优势与劣势</h3>
        <div class="pros-cons-grid">
          <div class="pros-box">
            <h4>优势（能借力的地方）</h4>
            ${
              pros.length > 0
                ? `<ul class="plain-list">${pros.map((p) => `<li>${escapeHtml(p)}</li>`).join('')}</ul>`
                : '<div style="font-size:12.5px;color:var(--text-sub);">暂无明显优势</div>'
            }
          </div>
          <div class="cons-box">
            <h4>劣势（会踩的坑/代价）</h4>
            ${
              cons.length > 0
                ? `<ul class="plain-list">${cons.map((c) => `<li>${escapeHtml(c)}</li>`).join('')}</ul>`
                : '<div style="font-size:12.5px;color:var(--text-sub);">暂无明显劣势</div>'
            }
          </div>
        </div>
      </div>
    `);
  }

  if (Array.isArray(r.whatYouActuallyGet) && r.whatYouActuallyGet.length > 0) {
    const gets = r.whatYouActuallyGet.map((g) => `<li>${escapeHtml(g)}</li>`).join('');
    legacyBlocks.push(`<div class="block-card"><h3>照做实际会得到什么</h3><ul class="plain-list">${gets}</ul></div>`);
  }

  if (Array.isArray(r.performativeOrAppeasingParts) && r.performativeOrAppeasingParts.length > 0) {
    const bads = r.performativeOrAppeasingParts
      .map(
        (b) => `
        <div class="bad-item">
          <div><span class="quote-badge">${escapeHtml(b.kind)}</span><strong>原话/做法：</strong>${escapeHtml(b.quoteOrBehavior)}</div>
          <div style="margin-top:4px;color:var(--text-sub)"><strong>后果：</strong>${escapeHtml(b.consequence)}</div>
        </div>
      `
      )
      .join('');
    legacyBlocks.push(`<div class="block-card"><h3>哪里在急着收尾 / 交差 / 顺情绪</h3><div class="audit-split">${bads}</div></div>`);
  }

  if (Array.isArray(r.realLandingParts) && r.realLandingParts.length > 0) {
    const goods = r.realLandingParts
      .map(
        (g) => `
        <div class="good-item">
          <div><strong>有效部分：</strong>${escapeHtml(g.point)}</div>
          <div style="margin-top:3px;color:var(--text-sub)"><strong>为什么能落地：</strong>${escapeHtml(g.whyUseful)}</div>
        </div>
      `
      )
      .join('');
    legacyBlocks.push(`<div class="block-card"><h3>能拿来用的部分</h3><div class="audit-split">${goods}</div></div>`);
  }

  if (Array.isArray(r.missingForLanding) && r.missingForLanding.length > 0) {
    const miss = r.missingForLanding.map((m) => `<li>${escapeHtml(m)}</li>`).join('');
    legacyBlocks.push(`<div class="block-card"><h3>要真落地还缺什么</h3><ul class="plain-list">${miss}</ul></div>`);
  }

  if (r.userBlindSpotNote && r.userBlindSpotNote.trim()) {
    legacyBlocks.push(`<div class="block-card"><h3>对面 AI 反向指出的问题（别忽略）</h3><div style="font-size:13px;">${escapeHtml(r.userBlindSpotNote)}</div></div>`);
  }

  if (legacyBlocks.length === 0) return '';

  return `
    <details class="audit-details-fold" id="audit-details-fold">
      <summary>展开查看历史拆解依据（${legacyBlocks.length} 块）</summary>
      ${legacyBlocks.join('')}
    </details>
  `;
}

function renderLatestAuditResult(task) {
  const area = el('audit-result-area');
  const audits = Array.isArray(task.audits) ? task.audits : [];
  if (audits.length === 0) {
    area.classList.add('hidden');
    area.innerHTML = '';
    return;
  }

  const latest = audits[audits.length - 1];
  const r = latest.result || {};
  let bannerClass = 'verdict-warn';
  if (r.verdict === 'landing') bannerClass = 'verdict-ok';
  else if (r.verdict === 'deliverable_theater' || r.verdict === 'emotion_appeasement') {
    bannerClass = 'verdict-danger';
  }

  const parts = [];
  const versions = normalizePreviewVersions(
    Array.isArray(r.productVersions) && r.productVersions.length > 0
      ? r
      : (latest.productPreview || (task.latestPreview?.aiReply === latest.aiReply ? task.latestPreview?.result : null))
  );
  const recommendedVer =
    versions.find((v) => v.id === r.recommendedVersionId) ||
    versions.find((v) => v.sourceType === 'user') ||
    versions[0] ||
    null;

  if (state.selectedPreviewId !== latest.id) {
    state.selectedPreviewId = latest.id;
    const replies = Array.isArray(latest.replies) ? latest.replies : [];
    const latestReply = replies.length > 0 ? replies[replies.length - 1] : null;
    const matchedReplyVer = latestReply?.chosenVersion?.id
      ? versions.find((v) => v.id === latestReply.chosenVersion.id)
      : null;
    const matchedAuditVer = latest.chosenVersion?.id
      ? versions.find((v) => v.id === latest.chosenVersion.id)
      : null;
    const matchedSideVer = latest.chosenSide
      ? versions.find((v) => v.sourceType === latest.chosenSide)
      : null;
    state.selectedPreviewVersionId =
      matchedReplyVer?.id ||
      matchedAuditVer?.id ||
      recommendedVer?.id ||
      matchedSideVer?.id ||
      null;
  }

  const activeSelectedVer = versions.find((v) => v.id === state.selectedPreviewVersionId) || recommendedVer || null;
  const sideLabelText = activeSelectedVer?.headline
    ? `${activeSelectedVer.badgeLabel || '首推版本'}：${activeSelectedVer.headline}`
    : latest.chosenVersion?.headline
      ? `${latest.chosenVersion.badgeLabel || '已选方案'}：${latest.chosenVersion.headline}`
      : latest.chosenSide === 'ai'
        ? '照对面 AI 做出来的样子'
        : latest.chosenSide === 'user'
          ? '按你的需要做出来的样子'
          : latest.chosenSide === 'alternative'
            ? '其他备选方案做出来的样子'
            : '';
  const sideBadge = sideLabelText
    ? `<span class="chosen-side-pill" id="audit-chosen-pill">当前定调：「${escapeHtml(sideLabelText)}」</span>`
    : '';

  // 1. 现阶段情况说明置顶
  parts.push(`
    <div class="verdict-banner ${bannerClass}">
      <span class="verdict-tag">${escapeHtml(r.verdictLabel || r.verdict)} · 来自 ${escapeHtml(latest.aiSource)}${latest.durationMs ? ` · 耗时 ${(latest.durationMs / 1000).toFixed(1)}s` : ''}</span>${renderFilesReadPill(latest.filesRead)}${sideBadge}
      <div class="verdict-kicker">现阶段这件事到底是怎么回事</div>
      <div class="verdict-headline">${escapeHtml(r.oneLineConclusion || '')}</div>
    </div>
  `);

  if (typeof r.unconfirmedPremiseNote === 'string' && r.unconfirmedPremiseNote.trim()) {
    parts.push(`
      <div class="premise-note-banner">
        <strong>待定前提提醒：</strong>${escapeHtml(r.unconfirmedPremiseNote.trim())}
      </div>
    `);
  }

  // 2. 产品样子对比卡片（与首推同一步一次出齐，多版时可直接点换）
  if (versions.length > 0) {
    const cardsHtml = renderVersionCardsHtml(versions, state.selectedPreviewVersionId, recommendedVer?.id || null, task);
    const gridClass = versions.length === 1 ? 'preview-compare-grid is-single' : 'preview-compare-grid';
    const cardsTitle = versions.length === 1
      ? '照目前回复做出来的产品样子（当前只有这 1 种方案）'
      : `这 ${versions.length} 种做出来的产品样子（已默认选中工具首推，想换别的直接点卡片）`;
    parts.push(`
      <div class="block-card preview-stage-card">
        <h3>
          <span>${cardsTitle}</span>
        </h3>
        <div class="${gridClass}">
          ${cardsHtml}
        </div>
      </div>
    `);
  }

  // 3. 唯一首推方向与发给对方 AI 的话
  const { options: decisionOptions } = resolveAuditOptions(r);
  const topOption = decisionOptions[0] || null;
  state.selectedDecisionAuditId = latest.id;
  state.selectedDecisionId = topOption?.id || null;

  let singleRecHtml = '';
  if (topOption) {
    const nextStep = topOption.whatYouDoNext || topOption.whatUserGets || '';
    const tradeoffText = topOption.tradeoff
      ? topOption.tradeoff
      : [topOption.pros ? `好处：${topOption.pros}` : '', topOption.cons ? `注意：${topOption.cons}` : ''].filter(Boolean).join('；');

    singleRecHtml = `
      <div class="single-rec-card">
        <div class="decision-option-head">
          <div class="decision-title-wrap">
            <span class="recommended-badge">唯一首推</span>
            <span class="decision-option-title">${escapeHtml(topOption.title)}</span>
          </div>
        </div>
        ${nextStep ? `<div class="decision-meta-line"><span>怎么干：</span>${escapeHtml(nextStep)}</div>` : ''}
        ${tradeoffText ? `<div class="decision-meta-line"><span>注意：</span>${escapeHtml(tradeoffText)}</div>` : ''}
      </div>
    `;
  }

  const switchedFromRecommended = Boolean(
    activeSelectedVer &&
    recommendedVer &&
    activeSelectedVer.id !== recommendedVer.id
  );
  const switchHintHtml = switchedFromRecommended
    ? `<div id="version-switch-hint" class="version-switch-hint">已改选「${escapeHtml(activeSelectedVer.badgeLabel)}：${escapeHtml(activeSelectedVer.headline)}」——点下方按钮将直接按你新选的这版写发给对方 AI 的话，不用重跑分析</div>`
    : '<div id="version-switch-hint" class="version-switch-hint hidden"></div>';
  const genBtnLabel = switchedFromRecommended
    ? '按我新选的这版，写一条发给对方 AI 的话'
    : '按首推方向，写一条发给对方 AI 的话';

  const curAnchor = task.anchor || {};
  const curBoundariesText = Array.isArray(curAnchor.hardBoundaries) ? curAnchor.hardBoundaries.join('\n') : '';

  parts.push(`
    <div class="block-card decision-action-card">
      <h3>唯一首推方向与发给对方 AI 的话</h3>
      ${singleRecHtml}
      ${switchHintHtml}
      <details class="reconfirm-box">
        <summary>额外微调（选填，平时不用点开）</summary>
        <div class="form-row">
          <label for="reconfirm-goal">想做成什么</label>
          <textarea id="reconfirm-goal" rows="2">${escapeHtml(curAnchor.realGoal || '')}</textarea>
        </div>
        <div class="form-row">
          <label for="reconfirm-done">做完拿到手长什么样</label>
          <textarea id="reconfirm-done" rows="2">${escapeHtml(curAnchor.doneCriteria || '')}</textarea>
        </div>
        <div class="form-row">
          <label for="reconfirm-boundaries">千万不能碰的事（每行一条）</label>
          <textarea id="reconfirm-boundaries" rows="2">${escapeHtml(curBoundariesText)}</textarea>
        </div>
        <div class="form-row">
          <label for="audit-custom-req">额外补一句要求（选填）</label>
          <textarea id="audit-custom-req" rows="2" placeholder="例如：让它直接给改完示例，别再铺背景"></textarea>
        </div>
      </details>
      <div class="input-toolbar" style="margin-top:10px;">
        <button type="button" class="btn btn-accent" id="btn-generate-reply">${genBtnLabel}</button>
        <span id="reply-timer" class="timer-text hidden">已用 0 秒...</span>
      </div>
      <div id="reply-error" class="error-banner hidden" style="margin-top:8px;"></div>
    </div>
  `);

  // 4. 生成的指令卡片（若有）紧接在生成按钮下方
  const replyOutputHtml = renderReplyOutputBlock(latest);
  if (replyOutputHtml) {
    parts.push(replyOutputHtml);
  } else if (r.followUpPrompt && r.followUpPrompt.trim()) {
    parts.push(`
      <div class="block-card">
        <h3>
          <span>旧版直接生成的回复</span>
          <button type="button" class="btn btn-accent btn-sm" id="btn-copy-followup">一键复制</button>
        </h3>
        <div class="prompt-box">${escapeHtml(r.followUpPrompt)}</div>
      </div>
    `);
  }

  // 5. 依据与拆解详情默认收起
  const detailFoldHtml = renderAuditDetailFold(r);
  if (detailFoldHtml) {
    parts.push(detailFoldHtml);
  }

  area.innerHTML = parts.join('');
  area.classList.remove('hidden');

  area.querySelectorAll('.product-picture-card').forEach((card) => {
    card.addEventListener('click', () => {
      const versionId = card.dataset.versionId;
      if (!versionId) return;
      state.selectedPreviewVersionId = versionId;
      const picked = versions.find((v) => v.id === versionId) || null;
      area.querySelectorAll('.product-picture-card').forEach((c) => {
        const isCurrent = c.dataset.versionId === versionId;
        c.classList.toggle('selected', isCurrent);
        c.setAttribute('aria-pressed', isCurrent ? 'true' : 'false');
        const tag = c.querySelector('.product-card-pick');
        if (tag) tag.textContent = isCurrent ? '✓ 已选' : '点选这版';
      });
      const hintEl = el('version-switch-hint');
      const genBtn = el('btn-generate-reply');
      const pillEl = el('audit-chosen-pill');
      const isSwitched = Boolean(picked && recommendedVer && picked.id !== recommendedVer.id);
      if (hintEl) {
        if (isSwitched) {
          hintEl.textContent = `已改选「${picked.badgeLabel}：${picked.headline}」——点下方按钮将直接按你新选的这版写发给对方 AI 的话，不用重跑分析`;
          hintEl.classList.remove('hidden');
        } else {
          hintEl.textContent = '';
          hintEl.classList.add('hidden');
        }
      }
      if (genBtn) {
        genBtn.textContent = isSwitched
          ? '按我新选的这版，写一条发给对方 AI 的话'
          : '按首推方向，写一条发给对方 AI 的话';
      }
      if (pillEl && picked) {
        pillEl.textContent = `当前定调：「${picked.badgeLabel}：${picked.headline}」`;
      }
    });
  });

  // 「跳出当前假设」独立更新顶部需求：先看对照再确认，绝不在点卡片看小样时悄悄改顶部
  area.querySelectorAll('.btn-adopt-reframe').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.adoptReframeId;
      const box = area.querySelector(`.reframe-confirm-box[data-confirm-reframe-id="${CSS.escape(id)}"]`);
      if (box) box.classList.toggle('hidden');
    });
  });

  area.querySelectorAll('.btn-cancel-reframe').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.confirmCancelId;
      const box = area.querySelector(`.reframe-confirm-box[data-confirm-reframe-id="${CSS.escape(id)}"]`);
      if (box) box.classList.add('hidden');
    });
  });

  area.querySelectorAll('.btn-confirm-reframe').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.confirmApplyId;
      const picked = versions.find((v) => v.id === id);
      if (!picked) return;
      const nextTitle = picked.proposedTitle || picked.headline || task.title;
      const nextGoal = picked.proposedGoal || picked.whatItLooksLike || task.anchor?.realGoal || '';
      if (!nextGoal) return;
      try {
        btn.disabled = true;
        const { task: updated } = await api(`/api/tasks/${encodeURIComponent(task.id)}/confirm-anchor`, {
          method: 'POST',
          body: JSON.stringify({
            title: nextTitle,
            anchor: {
              ...(task.anchor || {}),
              realGoal: nextGoal
            },
            confirmed: true,
            saveSnapshot: true
          })
        });
        const idx = state.tasks.findIndex((t) => t.id === updated.id);
        if (idx !== -1) state.tasks[idx] = updated;
        renderTaskList();
        renderWorkspace();
        showToast('已用这版更新顶部需求（可随时撤回）');
      } catch (err) {
        showToast(err.message);
      } finally {
        btn.disabled = false;
      }
    });
  });

  const genReplyBtn = el('btn-generate-reply');
  if (genReplyBtn) {
    genReplyBtn.addEventListener('click', () => handleGenerateCommandReply(latest));
  }

  const copyCommandBtn = el('btn-copy-command-reply');
  if (copyCommandBtn) {
    const replies = Array.isArray(latest.replies) ? latest.replies : [];
    const latestReplyText = replies[replies.length - 1]?.result?.replyToAi || '';
    copyCommandBtn.addEventListener('click', () => copyText(latestReplyText, '已复制发给对方 AI 的话'));
  }

  const followBtn = el('btn-copy-followup');
  if (followBtn && r.followUpPrompt) {
    followBtn.addEventListener('click', () => copyText(r.followUpPrompt, '已复制'));
  }
}

function renderAuditHistory(task) {
  const details = el('audit-history-details');
  const list = el('audit-history-list');
  const count = el('audit-history-count');
  const audits = Array.isArray(task.audits) ? task.audits : [];

  if (audits.length <= 1) {
    details.classList.add('hidden');
    return;
  }

  count.textContent = String(audits.length);
  list.innerHTML = [...audits]
    .reverse()
    .map((a, idx) => {
      const no = audits.length - idx;
      return `
        <div class="history-entry">
          <div class="history-entry-head">
            <span>第 ${no} 次 · ${escapeHtml(a.aiSource)} · ${escapeHtml(a.result?.verdictLabel || '')}</span>
            <span>${formatTime(a.createdAt)}</span>
          </div>
          <div>${escapeHtml(a.result?.oneLineConclusion || '')}</div>
        </div>
      `;
    })
    .join('');
  details.classList.remove('hidden');
}

function renderWorkspace() {
  const task = getActiveTask();
  if (!task) {
    el('empty-state').classList.remove('hidden');
    el('task-workspace').classList.add('hidden');
    return;
  }

  el('empty-state').classList.add('hidden');
  el('task-workspace').classList.remove('hidden');

  el('anchor-edit-form').classList.add('hidden');

  renderAnchor(task);
  renderGateLockState(task);
  renderLatestGateResult(task);
  renderGateHistory(task);
  renderPreviewArea(task);
  renderLatestAuditResult(task);
  renderAuditHistory(task);
  renderTaskChat(task);
  renderVerifyArea(task);

  if (task.currentPrompt && !el('audit-prompt-sent').value.trim()) {
    el('audit-prompt-sent').value = task.currentPrompt;
  }
  const latestReplyBackup = task.latestPreview?.aiReply || task.audits?.[task.audits.length - 1]?.aiReply || '';
  if (latestReplyBackup && !el('audit-reply-input').value.trim()) {
    el('audit-reply-input').value = latestReplyBackup;
  }
}

function renderTaskChat(task) {
  const listEl = el('chat-messages');
  const clearBtn = el('btn-clear-chat');
  const messages = Array.isArray(task.chatMessages) ? task.chatMessages : [];

  if (messages.length === 0) {
    clearBtn.classList.add('hidden');
    listEl.innerHTML = `<div class="chat-empty">还没有对话记录。你可以直接问我：按现在的材料下一步怎么干最稳、哪里判断对不对、或者直接让我帮你梳理思路。</div>`;
    return;
  }

  clearBtn.classList.remove('hidden');
  listEl.innerHTML = messages
    .map(
      (turn, idx) => `
      <div class="chat-turn">
        <div class="chat-bubble-user">${escapeHtml(turn.userMessage)}</div>
        <div class="chat-bubble-ai">
          <div class="chat-bubble-meta">
            <span>本工具 AI${turn.durationMs ? ` · 耗时 ${(turn.durationMs / 1000).toFixed(1)}s` : ''} · ${formatTime(turn.createdAt)}${renderFilesReadPill(turn.filesRead)}</span>
            <button type="button" class="btn btn-ghost btn-sm btn-copy-chat" data-chat-idx="${idx}">复制</button>
          </div>
          <div class="chat-bubble-body">${escapeHtml(turn.assistantReply)}</div>
        </div>
      </div>
    `
    )
    .join('');

  listEl.querySelectorAll('.btn-copy-chat').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.chatIdx);
      const text = messages[idx]?.assistantReply || '';
      if (text) copyText(text, '已复制对话回复');
    });
  });

  listEl.scrollTop = listEl.scrollHeight;
}

function selectTask(taskId) {
  state.activeTaskId = taskId;
  state.selectedPreviewVersionId = null;
  state.selectedPreviewId = null;
  state.selectedDecisionId = null;
  state.selectedDecisionAuditId = null;
  state.verifyImages = [];
  state.selectedVerifyId = null;
  state.selectedVerifyImprovementIds = [];
  state.selectedVerifyAlternativeIds = [];
  const task = getActiveTask();
  el('gate-error').classList.add('hidden');
  el('audit-error').classList.add('hidden');
  el('chat-error').classList.add('hidden');
  if (el('verify-error')) el('verify-error').classList.add('hidden');
  el('goal-input').value = getTaskDraftText(task);
  el('audit-reply-input').value = task?.latestPreview?.aiReply || task?.audits?.[task.audits.length - 1]?.aiReply || '';
  el('chat-input').value = '';
  if (el('verify-artifact-input')) el('verify-artifact-input').value = '';
  renderVerifyImagePreviews();
  el('audit-prompt-sent').value = task?.currentPrompt || '';
  renderTaskList();
  renderWorkspace();
}

async function handleCreateTask() {
  try {
    const { task } = await api('/api/tasks', {
      method: 'POST',
      body: JSON.stringify({ title: '未命名任务' })
    });
    state.tasks.unshift(task);
    selectTask(task.id);
    el('goal-input').focus();
  } catch (err) {
    showToast(err.message);
  }
}

async function handleDeleteTask(taskId) {
  const target = state.tasks.find((t) => t.id === taskId);
  if (!target) return;
  if (!window.confirm(`确定删除任务「${target.title}」吗？删除后无法恢复。`)) {
    return;
  }
  try {
    await api(`/api/tasks/${encodeURIComponent(taskId)}`, { method: 'DELETE' });
    state.tasks = state.tasks.filter((t) => t.id !== taskId);
    if (state.activeTaskId === taskId) {
      state.activeTaskId = state.tasks[0]?.id || null;
      el('goal-input').value = getTaskDraftText(getActiveTask());
    }
    renderTaskList();
    renderWorkspace();
    showToast('已删除任务');
  } catch (err) {
    showToast(err.message);
  }
}

async function handleQuickFirstPrompt() {
  const task = getActiveTask();
  if (!task || state.gateBusy) return;

  const userInput = el('goal-input').value.trim();
  const errBox = el('gate-error');
  errBox.classList.add('hidden');

  if (!userInput) {
    errBox.textContent = '请先在上面写 1 句你本来想干嘛。';
    errBox.classList.remove('hidden');
    return;
  }

  state.gateBusy = true;
  el('btn-quick-first-prompt').disabled = true;
  const stopTimer = startTimer(el('gate-timer'));

  try {
    const { task: updated } = await api(`/api/tasks/${encodeURIComponent(task.id)}/gate`, {
      method: 'POST',
      body: JSON.stringify({
        userInput,
        mode: 'quick_first_prompt',
        originalDescription: userInput
      })
    });

    const idx = state.tasks.findIndex((t) => t.id === updated.id);
    if (idx !== -1) state.tasks[idx] = updated;

    if (updated.currentPrompt) {
      el('audit-prompt-sent').value = updated.currentPrompt;
    }
    renderTaskList();
    renderWorkspace();
    showToast('已写好第一句，可以复制发给对方 AI');
  } catch (err) {
    errBox.textContent = err.message;
    errBox.classList.remove('hidden');
  } finally {
    stopTimer();
    state.gateBusy = false;
    el('btn-quick-first-prompt').disabled = false;
  }
}

async function handleRunPreview() {
  const task = getActiveTask();
  if (!task || state.previewBusy || state.auditBusy) return;

  const aiReply = el('audit-reply-input').value.trim();
  const promptSent = el('audit-prompt-sent').value.trim();
  const roughGoal = el('goal-input').value.trim();
  const errBox = el('audit-error');
  errBox.classList.add('hidden');

  if (!aiReply) {
    errBox.textContent = '请先把对面 AI 的回复粘贴进来再对比产品样子。';
    errBox.classList.remove('hidden');
    return;
  }

  state.previewBusy = true;
  el('btn-run-preview').disabled = true;
  const stopTimer = startTimer(el('preview-timer'));

  try {
    const { task: updated } = await api(`/api/tasks/${encodeURIComponent(task.id)}/preview`, {
      method: 'POST',
      body: JSON.stringify({
        aiSource: state.aiSource,
        promptSent,
        aiReply,
        roughGoal
      })
    });

    const idx = state.tasks.findIndex((t) => t.id === updated.id);
    if (idx !== -1) state.tasks[idx] = updated;
    state.selectedPreviewId = updated.latestPreview?.id || null;
    state.selectedPreviewVersionId = null;

    renderTaskList();
    renderWorkspace();
    const previewEl = el('preview-result-area');
    if (previewEl) previewEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch (err) {
    errBox.textContent = err.message;
    errBox.classList.remove('hidden');
  } finally {
    stopTimer();
    state.previewBusy = false;
    el('btn-run-preview').disabled = false;
  }
}

async function handleRunAudit() {
  const task = getActiveTask();
  if (!task || state.auditBusy || state.previewBusy) return;

  const errBox = el('audit-error');
  errBox.classList.add('hidden');

  const aiReply = el('audit-reply-input').value.trim() || task.latestPreview?.aiReply || '';
  const promptSent = el('audit-prompt-sent').value.trim() || task.latestPreview?.promptSent || '';
  const roughGoal = el('goal-input').value.trim() || task.latestPreview?.roughGoal || '';

  if (!aiReply) {
    errBox.textContent = '请先把对面 AI 的回复粘贴进来再分析。';
    errBox.classList.remove('hidden');
    return;
  }

  const hasPendingLegacyPreview = Array.isArray(task.audits) && task.audits.length === 0 && Boolean(task.latestPreview?.result);
  const legacyVersions = hasPendingLegacyPreview ? normalizePreviewVersions(task.latestPreview.result) : [];
  const legacyChosen = hasPendingLegacyPreview
    ? (legacyVersions.find((v) => v.id === state.selectedPreviewVersionId) || null)
    : null;

  state.auditBusy = true;
  const auditBtn = el('btn-run-audit');
  if (auditBtn) auditBtn.disabled = true;
  const legacyBtn = el('btn-legacy-run-audit');
  if (legacyBtn) legacyBtn.disabled = true;
  const stopTimer = startTimer(el('audit-timer'));

  try {
    const { task: updated } = await api(`/api/tasks/${encodeURIComponent(task.id)}/audit`, {
      method: 'POST',
      body: JSON.stringify({
        aiSource: state.aiSource,
        promptSent,
        aiReply,
        roughGoal,
        chosenSide: legacyChosen?.sourceType || '',
        chosenVersion: legacyChosen,
        productPreview: hasPendingLegacyPreview ? task.latestPreview.result : null
      })
    });

    const idx = state.tasks.findIndex((t) => t.id === updated.id);
    if (idx !== -1) state.tasks[idx] = updated;
    state.selectedPreviewId = null;
    state.selectedPreviewVersionId = null;
    state.selectedDecisionId = null;
    state.selectedDecisionAuditId = null;

    renderTaskList();
    renderWorkspace();
    const auditAreaEl = el('audit-result-area');
    if (auditAreaEl) auditAreaEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch (err) {
    errBox.textContent = err.message;
    errBox.classList.remove('hidden');
  } finally {
    stopTimer();
    state.auditBusy = false;
    const latestAuditBtn = el('btn-run-audit');
    if (latestAuditBtn) latestAuditBtn.disabled = false;
    const latestLegacyBtn = el('btn-legacy-run-audit');
    if (latestLegacyBtn) latestLegacyBtn.disabled = false;
  }
}

async function handleGenerateCommandReply(audit) {
  const task = getActiveTask();
  if (!task || !audit || state.replyBusy) return;

  const customReqInput = el('audit-custom-req');
  const customRequirement = customReqInput ? customReqInput.value.trim() : '';
  const { options: resolvedOptions } = resolveAuditOptions(audit.result || {});
  const chosenOpt =
    resolvedOptions.find((opt) => opt.id === state.selectedDecisionId) ||
    resolvedOptions[0] ||
    null;
  const selectedOptions = chosenOpt ? [chosenOpt] : [];

  const reconfirmGoal = el('reconfirm-goal')?.value.trim() || '';
  const reconfirmDone = el('reconfirm-done')?.value.trim() || '';
  const reconfirmBoundsRaw = el('reconfirm-boundaries')?.value || '';
  const reconfirmBoundaries = reconfirmBoundsRaw
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);

  const errBox = el('reply-error');
  if (errBox) errBox.classList.add('hidden');

  const anchorChanged =
    reconfirmGoal !== (task.anchor?.realGoal || '').trim() ||
    reconfirmDone !== (task.anchor?.doneCriteria || '').trim() ||
    reconfirmBoundsRaw.trim() !== (task.anchor?.hardBoundaries || []).join('\n').trim();

  const updatedAnchor = anchorChanged && reconfirmGoal
    ? {
        realGoal: reconfirmGoal,
        doneCriteria: reconfirmDone,
        hardBoundaries: reconfirmBoundaries
      }
    : null;

  const versions = normalizePreviewVersions(
    Array.isArray(audit.result?.productVersions) && audit.result.productVersions.length > 0
      ? audit.result
      : (audit.productPreview || (task.latestPreview?.aiReply === audit.aiReply ? task.latestPreview?.result : null))
  );
  const chosenVersion = versions.find((v) => v.id === state.selectedPreviewVersionId) || null;

  state.replyBusy = true;
  const btn = el('btn-generate-reply');
  if (btn) btn.disabled = true;
  const timerEl = el('reply-timer');
  const stopTimer = timerEl ? startTimer(timerEl) : () => {};

  try {
    const { task: updated } = await api(
      `/api/tasks/${encodeURIComponent(task.id)}/audits/${encodeURIComponent(audit.id)}/reply`,
      {
        method: 'POST',
        body: JSON.stringify({
          selectedOptions,
          chosenVersion,
          customRequirement,
          updatedAnchor
        })
      }
    );

    const idx = state.tasks.findIndex((t) => t.id === updated.id);
    if (idx !== -1) state.tasks[idx] = updated;

    renderTaskList();
    renderWorkspace();
    showToast('已按首推方向写好发给对方 AI 的话');
  } catch (err) {
    if (errBox) {
      errBox.textContent = err.message;
      errBox.classList.remove('hidden');
    } else {
      showToast(err.message);
    }
  } finally {
    stopTimer();
    state.replyBusy = false;
    const latestBtn = el('btn-generate-reply');
    if (latestBtn) latestBtn.disabled = false;
  }
}

function openAnchorEdit() {
  const task = getActiveTask();
  if (!task) return;
  el('edit-task-title').value = task.title || '';
  el('edit-real-goal').value = task.anchor?.realGoal || '';
  el('edit-done-criteria').value = task.anchor?.doneCriteria || '';
  el('edit-hard-boundaries').value = (task.anchor?.hardBoundaries || []).join('\n');
  el('anchor-view').classList.add('hidden');
  el('anchor-edit-form').classList.remove('hidden');
}

function readAnchorEditPayload() {
  const hardBoundaries = el('edit-hard-boundaries')
    .value.split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  return {
    title: el('edit-task-title').value.trim(),
    anchor: {
      realGoal: el('edit-real-goal').value.trim(),
      doneCriteria: el('edit-done-criteria').value.trim(),
      hardBoundaries
    }
  };
}

async function saveAnchorEditAndConfirm(e) {
  e.preventDefault();
  const task = getActiveTask();
  if (!task) return;

  const payload = readAnchorEditPayload();
  if (!payload.anchor.realGoal) {
    showToast('请先写清「要落地的具体需求」');
    return;
  }

  try {
    const { task: updated } = await api(`/api/tasks/${encodeURIComponent(task.id)}/confirm-anchor`, {
      method: 'POST',
      body: JSON.stringify({
        title: payload.title || task.title,
        anchor: payload.anchor,
        confirmed: true
      })
    });
    const idx = state.tasks.findIndex((t) => t.id === updated.id);
    if (idx !== -1) state.tasks[idx] = updated;
    renderTaskList();
    renderWorkspace();
    showToast('已保存并确认需求');
  } catch (err) {
    showToast(err.message);
  }
}

async function handleRevertAnchor() {
  const task = getActiveTask();
  if (!task) return;
  try {
    const { task: updated } = await api(`/api/tasks/${encodeURIComponent(task.id)}/revert-anchor`, {
      method: 'POST',
      body: '{}'
    });
    const idx = state.tasks.findIndex((t) => t.id === updated.id);
    if (idx !== -1) state.tasks[idx] = updated;
    renderTaskList();
    renderWorkspace();
    showToast('已撤回至上次需求');
  } catch (err) {
    showToast(err.message);
  }
}

async function saveAnchorEditOnly() {
  const task = getActiveTask();
  if (!task) return;
  const payload = readAnchorEditPayload();
  try {
    const { task: updated } = await api(`/api/tasks/${encodeURIComponent(task.id)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        title: payload.title || task.title,
        anchor: payload.anchor
      })
    });
    const idx = state.tasks.findIndex((t) => t.id === updated.id);
    if (idx !== -1) state.tasks[idx] = updated;
    renderTaskList();
    renderWorkspace();
    showToast('已保存，暂未确认');
  } catch (err) {
    showToast(err.message);
  }
}

async function openSettingsModal() {
  try {
    const { settings } = await api('/api/settings');
    state.settings = settings;
    el('setting-model').value = settings.model || '';
    el('setting-effort').value = settings.reasoningEffort || 'low';
    el('setting-strictness').value = settings.strictness || 'strict';
    el('setting-tier').value = settings.serviceTier || '';
    el('setting-timeout').value = settings.timeoutSec || 120;
    el('setting-rules').value = settings.customRules || '';
    el('settings-save-msg').classList.add('hidden');
    el('settings-dialog').showModal();
  } catch (err) {
    showToast(err.message);
  }
}

async function saveSettings(e) {
  e.preventDefault();
  try {
    const payload = {
      model: el('setting-model').value.trim(),
      reasoningEffort: el('setting-effort').value,
      strictness: el('setting-strictness').value,
      serviceTier: el('setting-tier').value.trim(),
      timeoutSec: Number(el('setting-timeout').value) || 120,
      customRules: el('setting-rules').value.trim()
    };
    const { settings } = await api('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(payload)
    });
    state.settings = settings;
    const msg = el('settings-save-msg');
    msg.textContent = '设置已保存';
    msg.classList.remove('hidden');
    setTimeout(() => el('settings-dialog').close(), 500);
  } catch (err) {
    showToast(err.message);
  }
}

async function refreshHealth() {
  const badge = el('codex-health-badge');
  try {
    const h = await api('/api/health');
    if (h.ok) {
      badge.textContent = `Codex 已就绪`;
      badge.title = `${h.version}\n${h.loginStatus}`;
      badge.className = 'health-badge health-ok';
    } else {
      badge.textContent = `Codex 未登录或不可用`;
      badge.title = `${h.version}\n${h.loginStatus}`;
      badge.className = 'health-badge health-err';
    }
  } catch (err) {
    badge.textContent = 'Codex 检查失败';
    badge.title = err.message;
    badge.className = 'health-badge health-err';
  }
}

function bindEvents() {
  el('btn-new-task').addEventListener('click', handleCreateTask);
  el('btn-empty-new').addEventListener('click', handleCreateTask);
  el('task-search').addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    renderTaskList();
  });

  el('btn-edit-anchor').addEventListener('click', openAnchorEdit);
  el('btn-revert-anchor')?.addEventListener('click', handleRevertAnchor);
  el('btn-cancel-anchor').addEventListener('click', () => {
    el('anchor-edit-form').classList.add('hidden');
    const task = getActiveTask();
    if (task) renderAnchor(task);
  });
  el('anchor-edit-form').addEventListener('submit', saveAnchorEditAndConfirm);
  el('btn-save-anchor-only').addEventListener('click', saveAnchorEditOnly);

  el('btn-quick-first-prompt').addEventListener('click', handleQuickFirstPrompt);
  el('btn-run-audit').addEventListener('click', handleRunAudit);
  el('btn-send-chat').addEventListener('click', handleSendChat);
  el('btn-clear-chat').addEventListener('click', handleClearChat);
  el('chat-input').addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      handleSendChat();
    }
  });

  el('btn-pick-verify-images').addEventListener('click', () => el('verify-image-input').click());
  el('verify-image-input').addEventListener('change', (e) => {
    addVerifyImageFiles(e.target.files);
    e.target.value = '';
  });
  el('verify-artifact-input').addEventListener('paste', (e) => {
    const items = Array.from(e.clipboardData?.items || []);
    const imgFiles = items
      .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
      .map((item) => item.getAsFile())
      .filter(Boolean);
    if (imgFiles.length > 0) {
      addVerifyImageFiles(imgFiles);
    }
  });
  el('btn-run-verify').addEventListener('click', handleRunVerify);

  el('ai-source-chips').querySelectorAll('.chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      el('ai-source-chips').querySelectorAll('.chip').forEach((c) => c.classList.remove('active'));
      chip.classList.add('active');
      state.aiSource = chip.dataset.source;
    });
  });

  el('btn-open-settings').addEventListener('click', openSettingsModal);
  el('btn-close-settings').addEventListener('click', () => el('settings-dialog').close());
  el('settings-form').addEventListener('submit', saveSettings);
}

async function handleSendChat() {
  const task = getActiveTask();
  if (!task || state.chatBusy) return;

  const inputEl = el('chat-input');
  const message = inputEl.value.trim();
  const errBox = el('chat-error');
  errBox.classList.add('hidden');

  if (!message) {
    errBox.textContent = '请先写一句你想聊的内容。';
    errBox.classList.remove('hidden');
    return;
  }

  state.chatBusy = true;
  el('btn-send-chat').disabled = true;
  const stopTimer = startTimer(el('chat-timer'));

  try {
    const { task: updated } = await api(`/api/tasks/${encodeURIComponent(task.id)}/chat`, {
      method: 'POST',
      body: JSON.stringify({ message })
    });

    const idx = state.tasks.findIndex((t) => t.id === updated.id);
    if (idx !== -1) state.tasks[idx] = updated;
    inputEl.value = '';
    renderTaskList();
    renderWorkspace();
  } catch (err) {
    errBox.textContent = err.message;
    errBox.classList.remove('hidden');
  } finally {
    stopTimer();
    state.chatBusy = false;
    el('btn-send-chat').disabled = false;
  }
}

async function handleClearChat() {
  const task = getActiveTask();
  if (!task || state.chatBusy) return;
  if (!window.confirm('确定清空这段对话记录吗？清空后无法恢复。')) {
    return;
  }
  try {
    const { task: updated } = await api(`/api/tasks/${encodeURIComponent(task.id)}/chat`, {
      method: 'DELETE'
    });
    const idx = state.tasks.findIndex((t) => t.id === updated.id);
    if (idx !== -1) state.tasks[idx] = updated;
    renderTaskList();
    renderWorkspace();
    showToast('已清空这段对话');
  } catch (err) {
    showToast(err.message);
  }
}

function renderVerifyImagePreviews() {
  const container = el('verify-image-previews');
  if (!container) return;
  if (!Array.isArray(state.verifyImages) || state.verifyImages.length === 0) {
    container.classList.add('hidden');
    container.innerHTML = '';
    return;
  }
  container.innerHTML = state.verifyImages
    .map(
      (img, idx) => `
      <div class="verify-thumb-item">
        <img src="${img.dataUrl}" alt="${escapeHtml(img.name)}" />
        <span class="verify-thumb-name" title="${escapeHtml(img.name)}">${escapeHtml(img.name)}</span>
        <button type="button" class="verify-thumb-remove" data-img-idx="${idx}" aria-label="移除截图">×</button>
      </div>
    `
    )
    .join('');
  container.classList.remove('hidden');

  container.querySelectorAll('.verify-thumb-remove').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.imgIdx);
      state.verifyImages.splice(idx, 1);
      renderVerifyImagePreviews();
    });
  });
}

function addVerifyImageFiles(fileList) {
  const files = Array.from(fileList || []).filter((f) => f && f.type && f.type.startsWith('image/'));
  if (files.length === 0) return;

  for (const file of files) {
    if (state.verifyImages.length >= 3) {
      showToast('最多一次上传 3 张产品截图');
      break;
    }
    if (file.size > 4.5 * 1024 * 1024) {
      showToast(`「${file.name || '截图'}」超过 4.5MB，请换一张小点的图`);
      continue;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') return;
      if (state.verifyImages.length >= 3) return;
      state.verifyImages.push({
        name: file.name || `粘贴截图_${state.verifyImages.length + 1}.png`,
        dataUrl: reader.result
      });
      renderVerifyImagePreviews();
    };
    reader.readAsDataURL(file);
  }
}

function renderVerifyReplyOutputBlock(verification, aiSource = '对方 AI') {
  const replies = Array.isArray(verification?.replies) ? verification.replies : [];
  if (replies.length === 0) return '';

  const latestReply = replies[replies.length - 1];
  const rr = latestReply.result || {};
  const whyList = Array.isArray(rr.whyThisWorks) && rr.whyThisWorks.length > 0
    ? `<div class="kv-line" style="margin-top:8px;"><strong>这段话堵住了哪些漏洞：</strong></div>
       <ul class="plain-list">${rr.whyThisWorks.map((w) => `<li>${escapeHtml(w)}</li>`).join('')}</ul>`
    : '';
  const nextChecks = Array.isArray(rr.whatToCheckNext) && rr.whatToCheckNext.length > 0
    ? `<div class="kv-line" style="margin-top:8px;"><strong>发过去后，下一轮重点盯哪几件事：</strong></div>
       <ul class="plain-list">${rr.whatToCheckNext.map((c) => `<li>${escapeHtml(c)}</li>`).join('')}</ul>`
    : '';

  const olderHtml = replies.length > 1
    ? `<details class="history-details" style="margin-top:10px;">
        <summary>查看之前生成的 ${replies.length - 1} 版返工话术</summary>
        <div class="history-list">
          ${replies
            .slice(0, -1)
            .reverse()
            .map(
              (rep, idx) => `
              <div class="history-entry">
                <div class="history-entry-head">
                  <span>第 ${replies.length - 1 - idx} 版</span>
                  <span>${formatTime(rep.createdAt)}</span>
                </div>
                <div style="white-space:pre-wrap;">${escapeHtml(rep.result?.replyToAi || '')}</div>
              </div>
            `
            )
            .join('')}
        </div>
      </details>`
    : '';

  return `
    <div class="reply-output-card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;">
        <strong style="font-size:14px;">按勾选问题写好的返工话术（直接发给 ${escapeHtml(aiSource)}）</strong>
        <button type="button" class="btn btn-accent btn-sm" id="btn-copy-verify-reply">一键复制发给对方 AI</button>
      </div>
      <div class="kv-line" style="color:var(--text-sub);margin-bottom:8px;">
        <strong>改进思路：</strong>${escapeHtml(rr.commandStrategy || '')}${latestReply.durationMs ? `（耗时 ${(latestReply.durationMs / 1000).toFixed(1)}s）` : ''}
      </div>
      <div class="prompt-box" id="verify-command-reply-text">${escapeHtml(rr.replyToAi || '')}</div>
      ${whyList}
      ${nextChecks}
      ${olderHtml}
    </div>
  `;
}

function renderVerifyArea(task) {
  const area = el('verify-result-area');
  const histDetails = el('verify-history-details');
  const histList = el('verify-history-list');
  const histCount = el('verify-history-count');
  if (!area) return;

  const verifications = Array.isArray(task.verifications) ? task.verifications : [];
  if (verifications.length === 0) {
    area.classList.add('hidden');
    area.innerHTML = '';
    if (histDetails) histDetails.classList.add('hidden');
    return;
  }

  const latest = verifications[verifications.length - 1];
  const r = latest.result || {};
  const audits = Array.isArray(task.audits) ? task.audits : [];
  const latestAudit = audits.length > 0 ? audits[audits.length - 1] : null;
  const aiSource = latestAudit?.aiSource || '对方 AI';

  if (state.selectedVerifyId !== latest.id) {
    state.selectedVerifyId = latest.id;
    const replies = Array.isArray(latest.replies) ? latest.replies : [];
    const lastRep = replies.length > 0 ? replies[replies.length - 1] : null;
    if (lastRep) {
      state.selectedVerifyImprovementIds = (lastRep.selectedImprovements || []).map((x) => x.id).filter(Boolean);
      state.selectedVerifyAlternativeIds = (lastRep.selectedAlternatives || []).map((x) => x.id).filter(Boolean);
    } else {
      state.selectedVerifyImprovementIds = [];
      state.selectedVerifyAlternativeIds = [];
    }
  }

  const imgCount = Array.isArray(latest.imageNames) ? latest.imageNames.length : 0;
  const imgPill = imgCount > 0
    ? `<span class="files-read-pill" title="${escapeHtml(latest.imageNames.join(', '))}">已看 ${imgCount} 张截图</span>`
    : '';

  const pros = Array.isArray(r.pros) ? r.pros : [];
  const cons = Array.isArray(r.cons) ? r.cons : [];
  const improvements = Array.isArray(r.improvements) ? r.improvements : [];
  const alternatives = Array.isArray(r.alternatives) ? r.alternatives : [];

  const impsHtml = improvements.length > 0
    ? `<div class="verify-pick-list">
        ${improvements
          .map((imp) => {
            const isSel = state.selectedVerifyImprovementIds.includes(imp.id);
            return `
              <button type="button" class="verify-pick-card ${isSel ? 'selected' : ''}" data-imp-id="${escapeHtml(imp.id)}" aria-pressed="${isSel ? 'true' : 'false'}">
                <div class="verify-pick-head">
                  <span class="verify-pick-title">${escapeHtml(imp.title || '')}</span>
                  <span class="product-card-pick">${isSel ? '✓ 已勾选' : '点选加入返工'}</span>
                </div>
                <div class="verify-pick-meta"><strong>为什么得改：</strong>${escapeHtml(imp.why || '')}</div>
                <div class="verify-pick-meta"><strong>怎么改：</strong>${escapeHtml(imp.howToFix || '')}</div>
              </button>
            `;
          })
          .join('')}
      </div>`
    : '<div class="verify-empty-note">目前没发现非改不可的大问题。</div>';

  const altsHtml = alternatives.length > 0
    ? `<div class="verify-pick-list" style="margin-top:8px;">
        ${alternatives
          .map((alt) => {
            const isSel = state.selectedVerifyAlternativeIds.includes(alt.id);
            return `
              <button type="button" class="verify-pick-card is-alt ${isSel ? 'selected' : ''}" data-alt-id="${escapeHtml(alt.id)}" aria-pressed="${isSel ? 'true' : 'false'}">
                <div class="verify-pick-head">
                  <span class="verify-pick-title">替代方案：${escapeHtml(alt.title || '')}</span>
                  <span class="product-card-pick">${isSel ? '✓ 改用这版' : '点选改用此方案'}</span>
                </div>
                <div class="verify-pick-meta"><strong>做出来的样子：</strong>${escapeHtml(alt.whatItLooksLike || '')}</div>
                <div class="verify-pick-meta"><strong>比现在强在哪：</strong>${escapeHtml(alt.whyBetter || '')}</div>
                <div class="verify-pick-meta"><strong>需要付出的代价：</strong>${escapeHtml(alt.tradeoff || '')}</div>
              </button>
            `;
          })
          .join('')}
      </div>`
    : '';

  const replyOutputHtml = renderVerifyReplyOutputBlock(latest, aiSource);

  area.innerHTML = `
    <div class="block-card verify-actual-card">
      <div style="margin-bottom:6px;">
        <span class="verdict-tag">${escapeHtml(r.verdictLabel || '已验证')}${latest.durationMs ? ` · 耗时 ${(latest.durationMs / 1000).toFixed(1)}s` : ''}</span>${renderFilesReadPill(latest.filesRead)}${imgPill}
      </div>
      <h3>产品实际长什么样</h3>
      <div class="verify-actual-body">${escapeHtml(r.actualProductLook || '')}</div>
    </div>

    <div class="block-card">
      <h3>实际优势与劣势</h3>
      <div class="pros-cons-grid">
        <div class="pros-box">
          <h4>优势（做得好的地方）</h4>
          ${
            pros.length > 0
              ? `<ul class="plain-list">${pros.map((p) => `<li>${escapeHtml(p)}</li>`).join('')}</ul>`
              : '<div class="verify-empty-note">暂无明显优势</div>'
          }
        </div>
        <div class="cons-box">
          <h4>劣势（短板或隐患）</h4>
          ${
            cons.length > 0
              ? `<ul class="plain-list">${cons.map((c) => `<li>${escapeHtml(c)}</li>`).join('')}</ul>`
              : '<div class="verify-empty-note">暂无明显短板</div>'
          }
        </div>
      </div>
    </div>

    <div class="block-card">
      <h3>需改进处（点选要让对方改的项）</h3>
      ${impsHtml}
    </div>

    <div class="block-card">
      <h3>有没有更好的替代方案</h3>
      <div class="verify-alt-summary">${escapeHtml(r.alternativeSummary || (r.hasBetterAlternative ? '有更稳妥的替代做法，可点选切换。' : '当前做法已经足够贴合需求，不用另找替代方案。'))}</div>
      ${altsHtml}
    </div>

    <div class="block-card decision-action-card">
      <h3>按以上勾选，一键写返工/改进话术</h3>
      <div class="form-row">
        <label for="verify-custom-note">额外补充要求（选填，不勾选上面卡片也能单写这句）</label>
        <textarea id="verify-custom-note" rows="2" placeholder="例如：保留现在的页面配色，只把列表间距调宽"></textarea>
      </div>
      <div class="input-toolbar" style="margin-top:10px;">
        <button type="button" class="btn btn-accent" id="btn-generate-verify-reply">按勾选内容，写一条发给对方 AI 的改进话术</button>
        <span id="verify-reply-timer" class="timer-text hidden">已用 0 秒...</span>
      </div>
      <div id="verify-reply-error" class="error-banner hidden" style="margin-top:8px;"></div>
    </div>

    ${replyOutputHtml}
  `;
  area.classList.remove('hidden');

  area.querySelectorAll('.verify-pick-card[data-imp-id]').forEach((card) => {
    card.addEventListener('click', () => {
      const impId = card.dataset.impId;
      if (!impId) return;
      const idx = state.selectedVerifyImprovementIds.indexOf(impId);
      if (idx === -1) state.selectedVerifyImprovementIds.push(impId);
      else state.selectedVerifyImprovementIds.splice(idx, 1);
      const isSel = idx === -1;
      card.classList.toggle('selected', isSel);
      card.setAttribute('aria-pressed', isSel ? 'true' : 'false');
      const tag = card.querySelector('.product-card-pick');
      if (tag) tag.textContent = isSel ? '✓ 已勾选' : '点选加入返工';
    });
  });

  area.querySelectorAll('.verify-pick-card[data-alt-id]').forEach((card) => {
    card.addEventListener('click', () => {
      const altId = card.dataset.altId;
      if (!altId) return;
      const idx = state.selectedVerifyAlternativeIds.indexOf(altId);
      if (idx === -1) state.selectedVerifyAlternativeIds.push(altId);
      else state.selectedVerifyAlternativeIds.splice(idx, 1);
      const isSel = idx === -1;
      card.classList.toggle('selected', isSel);
      card.setAttribute('aria-pressed', isSel ? 'true' : 'false');
      const tag = card.querySelector('.product-card-pick');
      if (tag) tag.textContent = isSel ? '✓ 改用这版' : '点选改用此方案';
    });
  });

  const genVerifyReplyBtn = el('btn-generate-verify-reply');
  if (genVerifyReplyBtn) {
    genVerifyReplyBtn.addEventListener('click', () => handleGenerateVerifyReply(latest));
  }

  const copyVerifyBtn = el('btn-copy-verify-reply');
  if (copyVerifyBtn) {
    const replies = Array.isArray(latest.replies) ? latest.replies : [];
    const text = replies[replies.length - 1]?.result?.replyToAi || '';
    copyVerifyBtn.addEventListener('click', () => copyText(text, '已复制返工改进话术'));
  }

  if (histDetails && histList && histCount) {
    if (verifications.length <= 1) {
      histDetails.classList.add('hidden');
    } else {
      histCount.textContent = String(verifications.length);
      histList.innerHTML = [...verifications]
        .reverse()
        .map((v, idx) => {
          const no = verifications.length - idx;
          return `
            <div class="history-entry">
              <div class="history-entry-head">
                <span>第 ${no} 次验证 · ${escapeHtml(v.result?.verdictLabel || '')}</span>
                <span>${formatTime(v.createdAt)}</span>
              </div>
              <div>${escapeHtml(v.result?.actualProductLook || '')}</div>
            </div>
          `;
        })
        .join('');
      histDetails.classList.remove('hidden');
    }
  }
}

async function handleRunVerify() {
  const task = getActiveTask();
  if (!task || state.verifyBusy) return;

  const artifactText = el('verify-artifact-input').value.trim();
  const images = state.verifyImages.map((img) => ({ name: img.name, dataUrl: img.dataUrl }));
  const errBox = el('verify-error');
  errBox.classList.add('hidden');

  if (!artifactText && images.length === 0) {
    errBox.textContent = '请先贴入成品内容/文件路径，或者上传一张产品截图再验证。';
    errBox.classList.remove('hidden');
    return;
  }

  state.verifyBusy = true;
  el('btn-run-verify').disabled = true;
  const stopTimer = startTimer(el('verify-timer'));

  try {
    const { task: updated } = await api(`/api/tasks/${encodeURIComponent(task.id)}/verify`, {
      method: 'POST',
      body: JSON.stringify({ artifactText, images })
    });

    const idx = state.tasks.findIndex((t) => t.id === updated.id);
    if (idx !== -1) state.tasks[idx] = updated;
    state.selectedVerifyId = null;
    state.selectedVerifyImprovementIds = [];
    state.selectedVerifyAlternativeIds = [];

    renderTaskList();
    renderWorkspace();
    const resEl = el('verify-result-area');
    if (resEl) resEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch (err) {
    errBox.textContent = err.message;
    errBox.classList.remove('hidden');
  } finally {
    stopTimer();
    state.verifyBusy = false;
    el('btn-run-verify').disabled = false;
  }
}

async function handleGenerateVerifyReply(verification) {
  const task = getActiveTask();
  if (!task || !verification || state.verifyReplyBusy) return;

  const vr = verification.result || {};
  const selectedImprovements = (vr.improvements || []).filter((imp) =>
    state.selectedVerifyImprovementIds.includes(imp.id)
  );
  const selectedAlternatives = (vr.alternatives || []).filter((alt) =>
    state.selectedVerifyAlternativeIds.includes(alt.id)
  );
  const customNote = el('verify-custom-note')?.value.trim() || '';
  const errBox = el('verify-reply-error');
  if (errBox) errBox.classList.add('hidden');

  if (selectedImprovements.length === 0 && selectedAlternatives.length === 0 && !customNote) {
    const msg = '请至少点选 1 条需改进处或替代方案，或在补充框里写一句要求。';
    if (errBox) {
      errBox.textContent = msg;
      errBox.classList.remove('hidden');
    } else {
      showToast(msg);
    }
    return;
  }

  state.verifyReplyBusy = true;
  const btn = el('btn-generate-verify-reply');
  if (btn) btn.disabled = true;
  const timerEl = el('verify-reply-timer');
  const stopTimer = timerEl ? startTimer(timerEl) : () => {};

  try {
    const { task: updated } = await api(
      `/api/tasks/${encodeURIComponent(task.id)}/verifications/${encodeURIComponent(verification.id)}/reply`,
      {
        method: 'POST',
        body: JSON.stringify({
          selectedImprovements,
          selectedAlternatives,
          customNote
        })
      }
    );

    const idx = state.tasks.findIndex((t) => t.id === updated.id);
    if (idx !== -1) state.tasks[idx] = updated;
    renderTaskList();
    renderWorkspace();
    showToast('已写好返工改进话术');
  } catch (err) {
    if (errBox) {
      errBox.textContent = err.message;
      errBox.classList.remove('hidden');
    } else {
      showToast(err.message);
    }
  } finally {
    stopTimer();
    state.verifyReplyBusy = false;
    const latestBtn = el('btn-generate-verify-reply');
    if (latestBtn) latestBtn.disabled = false;
  }
}

async function init() {
  bindEvents();
  refreshHealth();
  try {
    const { tasks } = await api('/api/tasks');
    state.tasks = tasks;
    state.activeTaskId = tasks[0]?.id || null;
  } catch (err) {
    showToast(err.message);
  }
  const initialTask = getActiveTask();
  if (initialTask) {
    el('goal-input').value = getTaskDraftText(initialTask);
    el('audit-reply-input').value =
      initialTask.latestPreview?.aiReply ||
      initialTask.audits?.[initialTask.audits.length - 1]?.aiReply ||
      '';
  }
  renderTaskList();
  renderWorkspace();
}

init();
