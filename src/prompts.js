const FORBIDDEN_BUZZWORDS = [
  '赋能',
  '抓手',
  '闭环',
  '全方位',
  '多维度',
  '显著提升',
  '综合考虑',
  '值得注意的是',
  '总的来说'
];

function formatAnchorBlock(anchor) {
  if (!anchor || (!anchor.realGoal && !anchor.doneCriteria && (!anchor.hardBoundaries || anchor.hardBoundaries.length === 0))) {
    return '（还没写明，需要从下面内容里核对清楚。）';
  }
  const boundaries = Array.isArray(anchor.hardBoundaries) && anchor.hardBoundaries.length > 0
    ? anchor.hardBoundaries.map((b, i) => `  ${i + 1}. ${b}`).join('\n')
    : '  （暂未写明）';

  return [
    `- 要落地的具体需求：${anchor.realGoal || '（未写明）'}`,
    `- 成功标准（做完能亲眼看到什么）：${anchor.doneCriteria || '（未写明）'}`,
    `- 不可破的约束：\n${boundaries}`
  ].join('\n');
}

function formatRecentGateHistory(history = []) {
  if (!Array.isArray(history) || history.length === 0) {
    return '（这是第 1 轮，之前没有问过）';
  }
  const recent = history.slice(-4);
  return recent
    .map((round, idx) => {
      const roundNo = history.length - recent.length + idx + 1;
      const r = round.result || {};
      const qList = Array.isArray(r.clarifyingQuestions) && r.clarifyingQuestions.length > 0
        ? r.clarifyingQuestions
            .map((q) => {
              const opts = Array.isArray(q.options) && q.options.length > 0
                ? ` [选项：${q.options.join(' / ')}]`
                : '';
              return `${q.question}${opts}`;
            })
            .join('；')
        : '无';
      const objList = Array.isArray(r.objections) && r.objections.length > 0
        ? r.objections.map((o) => `${o.userIdea} -> 改为：${o.betterDirection}`).join('；')
        : '无';
      return [
        `[第 ${roundNo} 轮] 用户输入：${round.userInput}`,
        `判定：${r.decision || ''} | 结论：${r.decisionHeadline || ''}`,
        `当时问过的问题：${qList}`,
        `当时否定的意见：${objList}`
      ].join('\n');
    })
    .join('\n---\n');
}

function formatFileContextSection(fileContext) {
  if (!fileContext || !fileContext.contextText) {
    return '';
  }
  return [
    '',
    '【已自动读取到的本地文件内容（直接据此核对事实与逻辑，不要再纠结“只有路径要不要贴正文”）】：',
    fileContext.contextText,
    ''
  ].join('\n');
}

const PATH_AND_NO_NITPICK_RULE = [
  '系统执行纪律（内部遵守，不要抄进用户需求里）：',
  '- 不要自行运行命令改动电脑；用户提到的本地文件路径已经在下方自动读取并附上正文，直接基于这些真实文件内容判断。',
  '- 【绝对红线】严禁把“不读文件”“不访问本机路径”“请先贴正文”“只根据贴出的文字判断”之类的话写进 anchor.hardBoundaries、promptForAi 或 replyToAi！用户给出本机路径时，默认对方 AI 也可以直接读取这些文件。',
  '- 【抓大放小，严禁抠字眼】不要纠结措辞细节、字数自报、引号校对或“读了文件算不算超范围”；抓住核心逻辑，把精力全部用在推进用户真正要达成的结果上。'
].join('\n');

const PLAIN_SPEECH_RULE = [
  '【日常大白话铁律（非常重要）】',
  '- 像跟不懂技术的朋友当面聊天一样说话，句子短、具体、一看就懂，别说抽象概念。',
  '- 严禁使用任何产品/工程/咨询专业词：交付物、验收标准、硬约束、不可破约束、边界条件、优先级排序、结构化、可复用框架、取舍代价、最小可行、颗粒度、核心诉求、维度、链路、痛点、对齐、信息过载。',
  '- 需要表达类似意思时，必须换成日常说法：比如用“最后拿到手的东西”“做完打开能看到什么”“千万不能碰的事”“先做哪一件”。'
].join('\n');

/**
 * 构建左栏提示词：
 * - mode === 'quick_first_prompt'：顶部折叠极简写第一句；
 * - 其余分支兼容旧调用。
 */
export function buildGatePrompt({
  task,
  userInput,
  originalDescription = '',
  fileContext = null,
  allowDraftDespiteIssues = false,
  mode = 'clarify',
  stage = 'guess_options',
  settings = {}
}) {
  const customRulesText = settings.customRules
    ? `\n用户长期守则（必须遵守）：\n${settings.customRules}\n`
    : '';
  const fileSection = formatFileContextSection(fileContext);

  // 分支零：还没问过对面 AI，极简模式直接按 1 句话想法写第一句开场话
  if (mode === 'quick_first_prompt') {
    return [
      '用户只写了一句大概想干嘛，想直接先写一条开场话发给对方 AI，拿到回复后再在工作台里对比产品样子。',
      PATH_AND_NO_NITPICK_RULE,
      PLAIN_SPEECH_RULE,
      '',
      '你现在只做一件事：',
      '1. 按用户这句话和自动读到的本地文件（如有），写出【唯一一条】简明大白话的第一人称开场话，放在 promptForAi。',
      '2. 话里替用户提醒对方 AI：先说清最后交到用户手上的东西长什么样，并把可能改变先后顺序的重要风险当场摆出来，别自己偷偷拍板。',
      '3. 如果用户指定了本地文件/目录路径，写清让对方直接读文件；绝对不要写“请先让我贴正文”或“不许读文件”。',
      '4. decision 设为 "ready"，clarifyingQuestions 和 objections 留空数组 []，anchor 原样保留或只填 realGoal，antiDriftChecks 写 2–3 条对方回复回来时要盯的事。',
      '5. 全篇用大白话，严禁出现以下空词：' + FORBIDDEN_BUZZWORDS.join('、') + '。',
      customRulesText,
      '已有需求信息（如有）：',
      formatAnchorBlock(task?.anchor),
      fileSection,
      '用户现在写的这一句话：',
      '<<<USER_INPUT',
      String(userInput || '').trim(),
      'USER_INPUT>>>'
    ].join('\n');
  }

  // 分支一：需求已确认 + 起草唯一一条发给对方 AI 的话
  if (task?.anchorConfirmed && mode === 'draft_prompt') {
    return [
      '用户已经亲手确认好了下面三件事：要落地的具体需求、成功标准、不可破的约束。',
      PATH_AND_NO_NITPICK_RULE,
      '',
      '你现在只做一件事：',
      '1. 严格按下面已确认的「具体需求、成功标准、不可破的约束」以及用户的补充说明，写出【唯一一条】可以直接复制发给对方 AI 的第一人称中文话，放在 promptForAi。',
      '2. 如果用户指定了本地文件/目录路径，写清让对方直接读文件并围绕核心结果推进；绝对不要写“请先让我贴正文”或“不许读文件”。',
      '3. 不顺着情绪附和，不加多余方案，不展开举例，不在措辞细节上抠字眼。',
      '4. decision 设为 "ready"，clarifyingQuestions 和 objections 留空数组 []，anchor 原样保留已确认的三项，antiDriftChecks 写 2–3 条对面回复回来时最要紧的核对点。',
      '5. 全篇用大白话，严禁出现以下空词：' + FORBIDDEN_BUZZWORDS.join('、') + '。',
      customRulesText,
      '用户已确认的需求（以此为准）：',
      formatAnchorBlock(task?.anchor),
      fileSection,
      '用户的额外补充（如有）：',
      String(userInput || '').trim() || '（无额外补充，请严格按上面三项写）'
    ].join('\n');
  }

  const fiveIronRules = [
    '【未确认需求前的核对铁律】',
    '1. 你现在只核对三件事：① 要落地的具体需求（realGoal）、② 成功标准/做完亲眼看到什么（doneCriteria）、③ 不可破的约束（hardBoundaries）。',
    '2. 在用户确认需求之前，绝对禁止分析对面 AI 的任何建议！即使用户在输入里贴了外部 AI 的回复或方案，你也只能从中提取“用户到底想达成什么结果”的选项来核对需求，绝不点评那个 AI 说得对不对。',
    '3. 绝对禁止举例子解释，用最直白的大白话把问题和选项说清就行。',
    '4. 绝对禁止给解决方案选项，也绝对禁止代写发给对方 AI 的回复：promptForAi 必须为空字符串 ""！',
    '5. 绝对不顺着用户情绪或原话附和；也绝不把“不读文件/请贴正文”塞进用户约束。'
  ].join('\n');

  // 分支二：第 1 步 —— 读描述与自动读到的文件内容，出猜测选项
  if (stage !== 'propose_need') {
    return [
      '你是一个只认“到底要达成什么真实结果”的中文核对员。',
      PATH_AND_NO_NITPICK_RULE,
      '',
      '当前阶段：【第 1 步 —— 读用户描述与文件内容，出可点击猜测选项】。',
      '',
      fiveIronRules,
      '',
      '本步强制要求（必须全部满足）：',
      '1. 如果下方已经附上自动读取的本地文件内容，结合里面的真实内容来猜用户真正想解决什么问题；绝不要问“要不要把文件正文贴出来”。',
      '2. 在 clarifyingQuestions 里生成 2–3 组可以直接点击选中的猜测选项：',
      '   - 第 1 组：猜你最想落地的核心结果（multiSelect: false，给出 2–4 个具体完整的大白话选项）。',
      '   - 第 2 组：猜你做到哪一步算成功（multiSelect: false，给出 2–4 个具体选项）。',
      '   - 第 3 组：猜你不可破的约束（multiSelect: true，给出 2–4 个具体业务约束选项，不许写“不读文件”）。',
      '3. 每道题的 options 数组不能为空，至少给 2 个有明显差别的选项。inputPlaceholder 写“点选上面即可，有补充再写这里”。',
      '4. 本步 decision 必须设为 "need_clarify"，promptForAi 必须为空字符串 ""。',
      `5. 全篇用大白话，严禁出现以下空词：${FORBIDDEN_BUZZWORDS.join('、')}。`,
      customRulesText,
      '此前已记下的信息（仅供参考）：',
      formatAnchorBlock(task?.anchor),
      fileSection,
      '历史轮次：',
      formatRecentGateHistory(task?.intakeHistory),
      '',
      '用户本次描述：',
      '<<<USER_INPUT',
      String(userInput || '').trim(),
      'USER_INPUT>>>'
    ].join('\n');
  }

  // 分支三：第 2 步 —— 根据用户刚点选的选项，正式提出「我的需求」三项供确认
  const baseDesc = String(originalDescription || task?.draftInput || '').trim();
  const baseDescSection = baseDesc
    ? `\n用户的原始描述（必须一并尊重）：\n<<<ORIGINAL_DESC\n${baseDesc}\nORIGINAL_DESC>>>\n`
    : '';

  return [
    '你是一个只认“到底要达成什么真实结果”的中文核对员。',
    PATH_AND_NO_NITPICK_RULE,
    '',
    '当前阶段：【第 2 步 —— 根据用户刚刚点选的选项，正式提出他的需求】。',
    '',
    fiveIronRules,
    '',
    '本步要求：',
    '1. 结合原始描述、已读到的文件内容和用户刚点选的选项，把「要落地的具体需求（anchor.realGoal）」「成功标准（anchor.doneCriteria）」「不可破的约束（anchor.hardBoundaries）」整理成干净、直白的话。',
    '2. 再检查一遍：anchor.hardBoundaries 里绝对不能包含“不读文件”“不访问路径”“先贴正文”之类的话；用户给了路径就是直接读文件干活。',
    '3. 只要三项已能看清：decision 设为 "ready"，decisionHeadline 写“按你选的整理好了需求，请确认对不对”，plainSummary 用一两句大白话复述你提出的需求；clarifyingQuestions 留空 []，promptForAi 依然必须为空字符串 ""。',
    '4. 只有当用户的选择互相冲突、或还缺决定大方向的致命信息时，才设为 "need_clarify" 并仅针对那 1 个缺口再给 1 组选项。',
    `5. 全篇用大白话，严禁出现以下空词：${FORBIDDEN_BUZZWORDS.join('、')}。`,
    customRulesText,
    '此前记录：',
    formatAnchorBlock(task?.anchor),
    baseDescSection,
    fileSection,
    '历史轮次：',
    formatRecentGateHistory(task?.intakeHistory),
    '',
    '用户刚刚点选的选项与补充：',
    '<<<USER_INPUT',
    String(userInput || '').trim(),
    'USER_INPUT>>>'
  ].join('\n');
}

/**
 * 将第 1 步预览结果归一化为产品版本列表，兼容旧版 { aiVersion, userVersion } 与新版 { productVersions }。
 */
export function normalizePreviewVersions(previewResult) {
  if (!previewResult || typeof previewResult !== 'object') return [];
  if (Array.isArray(previewResult.productVersions) && previewResult.productVersions.length > 0) {
    return previewResult.productVersions
      .filter((item) => item && typeof item === 'object')
      .map((item, idx) => ({
        id: String(item.id || `ver_${idx + 1}`).trim() || `ver_${idx + 1}`,
        sourceType: ['ai', 'user', 'alternative', 'reframe'].includes(item.sourceType)
          ? item.sourceType
          : 'alternative',
        badgeLabel: String(
          item.badgeLabel ||
            (item.sourceType === 'ai'
              ? 'AI 主推做法'
              : item.sourceType === 'user'
                ? '按你的需要'
                : item.sourceType === 'reframe'
                  ? '跳出当前假设'
                  : `其他方案 ${idx + 1}`)
        ).trim(),
        headline: String(item.headline || '').trim(),
        whatItLooksLike: String(item.whatItLooksLike || '').trim(),
        keyDifference: String(item.keyDifference || '').trim(),
        proposedTitle: String(item.proposedTitle || '').trim(),
        proposedGoal: String(item.proposedGoal || '').trim()
      }));
  }
  const legacy = [];
  if (previewResult.aiVersion && typeof previewResult.aiVersion === 'object') {
    legacy.push({
      id: 'ver_ai',
      sourceType: 'ai',
      badgeLabel: '照对面 AI 做出来的样子',
      headline: String(previewResult.aiVersion.headline || '').trim(),
      whatItLooksLike: String(previewResult.aiVersion.whatItLooksLike || '').trim(),
      keyDifference: String(previewResult.aiVersion.keyDifference || '').trim()
    });
  }
  if (previewResult.userVersion && typeof previewResult.userVersion === 'object') {
    legacy.push({
      id: 'ver_user',
      sourceType: 'user',
      badgeLabel: '按你的需要做出来的样子',
      headline: String(previewResult.userVersion.headline || '').trim(),
      whatItLooksLike: String(previewResult.userVersion.whatItLooksLike || '').trim(),
      keyDifference: String(previewResult.userVersion.keyDifference || '').trim()
    });
  }
  return legacy;
}

/**
 * 构建第 1 步对比提示词：客观画出所有有实质区别的产品样子（2–4 个），不下结论。
 */
export function buildPreviewPrompt({
  task,
  promptSent,
  aiReply,
  aiSource = '其他 AI',
  roughGoal = '',
  fileContext = null,
  settings = {}
}) {
  const customRulesText = settings.customRules
    ? `\n用户长期守则（必须遵守）：\n${settings.customRules}\n`
    : '';
  const fileSection = formatFileContextSection(fileContext);
  const effectiveRoughGoal = String(roughGoal || task?.draftInput || '').trim();

  return [
    '你是一个用日常大白话把“做出来的成品长什么样”画给用户看的助手。',
    PATH_AND_NO_NITPICK_RULE,
    PLAIN_SPEECH_RULE,
    '',
    '当前是【第 1 步：只对比产品样子，绝不提前下结论或教用户改不改】。',
    '请严格按对面 AI 回复里真正提到的做法和与你需求是否有冲突，把做出来的最终产品样子写清楚，输出到 productVersions 数组（1–4 个）：',
    '1. taskTitle：用 6–14 个日常汉字概括这件事叫什么。',
    '2. productVersions（1–4 个版本对象，按实际有多少种方案就出多少个，绝不硬凑）：',
    '   - 如果对面 AI 给的做法已经完全符合你的需要、没有实质分歧、回复里也没提其他备选方案：只输出 1 个版本（sourceType 用 "user" 或 "ai"，badgeLabel 例如："一致做法" 或 "按你的需要"），不要为了凑对比硬拆成 2 个。',
    '   - 如果对面 AI 的主推做法和你的需要有实质分歧、且回复里没提别的备选：输出 2 个版本——1 个 "ai"（「AI 主推做法」）+ 1 个 "user"（「按你的需要」）。',
    '   - 只有当对面 AI 的回复里自己明确写了其他备选方向、折中做法或可选功能形态时，才额外补充 1–2 个 sourceType 为 "alternative" 的版本（总数不超过 4 个）；严禁你自己在回复之外另编新页面或备选形态。',
    '   - 每个版本必填 6 个字段：',
    '     * id：唯一短编号，如 "ver_ai"、"ver_user"、"ver_alt_1"、"ver_alt_2"。',
    '     * sourceType："ai" | "user" | "alternative"。',
    '     * badgeLabel：4–10 个汉字标签，一眼看清这是哪一种方案。',
    '     * headline：1 句极短标题（不超过 18 字）。',
    '     * whatItLooksLike：2–3 句日常大白话，说清照这个做法做出来，用户打开第一眼看到什么、多出了什么、缺了什么或怎么操作。',
    '     * keyDifference：1 句直说这版和别的版本最明显的 1 处区别、守住了什么或让出了什么。',
    '3. 全篇严禁出现空词：' + FORBIDDEN_BUZZWORDS.join('、') + '。',
    customRulesText,
    '用户写的大概想法：',
    effectiveRoughGoal || '（用户没单写想法，从他问过的话和回复反推他真正想要什么）',
    '',
    '已有需求记录（如有）：',
    formatAnchorBlock(task?.anchor),
    fileSection,
    `外部 AI 来源：${aiSource || '其他 AI'}`,
    '',
    '发给对方 AI 的话：',
    '<<<PROMPT_SENT',
    String(promptSent || task?.currentPrompt || '（未填写）').trim(),
    'PROMPT_SENT>>>',
    '',
    '外部 AI 的完整回复：',
    '<<<AI_REPLY',
    String(aiReply || '').trim(),
    'AI_REPLY>>>'
  ].join('\n');
}

/**
 * 构建一步到位提示词：同时画出 2–4 个有实质区别的产品样子（productVersions），并直接选定唯一默认首推版本（recommendedVersionId）与唯一首推方向（decisionOptions[0]）。
 */
export function buildAuditPrompt({
  task,
  promptSent,
  aiReply,
  aiSource = '其他 AI',
  roughGoal = '',
  chosenSide = '',
  chosenVersion = null,
  productPreview = null,
  fileContext = null,
  settings = {}
}) {
  const customRulesText = settings.customRules
    ? `\n用户长期守则（必须遵守）：\n${settings.customRules}\n`
    : '';
  const fileSection = formatFileContextSection(fileContext);
  const effectiveRoughGoal = String(roughGoal || task?.draftInput || '').trim();

  let legacyPreviewSection = '';
  const legacyVersions = normalizePreviewVersions(productPreview);
  if (legacyVersions.length > 0 || (chosenVersion && typeof chosenVersion === 'object' && chosenVersion.headline)) {
    const matchedChosen = (chosenVersion && typeof chosenVersion === 'object' && chosenVersion.headline)
      ? chosenVersion
      : legacyVersions.find((v) => v.sourceType === chosenSide || v.id === chosenSide) || null;
    const chosenSummary = matchedChosen
      ? `【用户参考过的版本：${matchedChosen.badgeLabel || matchedChosen.sourceType} — ${matchedChosen.headline}】`
      : '';
    legacyPreviewSection = [
      '',
      '历史预览参考（如有）：',
      chosenSummary,
      ...legacyVersions.map((v) =>
        `- ${v.badgeLabel}（${v.headline}）：${v.whatItLooksLike}${v.keyDifference ? `（关键区别：${v.keyDifference}）` : ''}`
      )
    ]
      .filter(Boolean)
      .join('\n');
  }

  const recentChats = Array.isArray(task?.chatMessages) ? task.chatMessages.slice(-6) : [];
  const chatCorrectionSection = recentChats.length > 0
    ? [
        '',
        '【用户后续在底部聊天里的补充与纠偏（优先级高于最初未确认的旧说法）】：',
        ...recentChats.map((turn, idx) => {
          const replyPreview = String(turn.assistantReply || '').trim().slice(0, 140);
          return `${idx + 1}. 用户说：${turn.userMessage}${replyPreview ? `\n   当时本工具回复摘要：${replyPreview}` : ''}`;
        })
      ].join('\n')
    : '';
  const anchorConfirmNote = task?.anchorConfirmed
    ? '（已由用户明确拍板确认）'
    : '（注意：当前顶部需求尚未经用户确认，只是待定假设；如果用户后面在底部聊天里改了方向，以最新纠偏为准）';

  return [
    '你是一个冷静、讲日常大白话、帮用户直接拍板的协作参谋。',
    PATH_AND_NO_NITPICK_RULE,
    PLAIN_SPEECH_RULE,
    '',
    '当前是【一次出齐】：贴入对面 AI 回复后，一次同时给出「各版产品样子对比」和「你替用户直接拍板的唯一首推」，不让用户再费神先猜要不要改。',
    '',
    '必须严格遵守的六条硬规则：',
    '1. 【taskTitle】：用 6–14 个日常汉字概括这件事叫什么。',
    '2. 【productVersions（1–4 个产品样子，先点明对方方案形式与前提，只在必要时才出 1 张跳出假设的新方案）】：',
    '   - 在 ver_ai（AI 主推做法）的 whatItLooksLike 第一句，先用 1 句大白话点清“对方给的是什么方案形式，以及它默认假定你要做什么”。',
    '   - 如果对面 AI 给的做法已经完全贴合你的最新需要、没有未拍板的前提死结、回复里也没提其他备选：只输出 1 个版本（badgeLabel 例如："一致做法" 或 "按你的需要"），不要硬拆出假分歧。',
    '   - 如果对面 AI 的主推做法和你的最新需要有实质分歧、且回复里没提别的备选：输出 ver_ai（「AI 主推做法」）+ ver_user（「按你的需要」）。如果用户在底部聊天补充或纠正了方向，ver_user 必须按最新纠偏写，绝不能死抱开头旧话。',
    '   - 如果对面 AI 的回复里明确给出了其他备选方向或折中办法，才按它原话里的备选补充 1–2 个 sourceType 为 "alternative" 的版本。',
    '   - 【条件放开：最多 1 张 sourceType 为 "reframe"（id 写 "ver_reframe"，badgeLabel 写 "跳出当前假设"）卡片】',
    '     * 满足以下两条之一时，**必须**在 productVersions 里额外增加这 1 张卡片（总数不超过 4 张，必要时可精简掉 1 条次要 alternative 给它留位）：',
    '       ① 当前顶部需求尚未确认（anchorConfirmed 为 false），且用户最初说法与对面 AI 回复都在围绕同一个具体载体、模板或名词打转（例如都默认按“周报”或“回执单”来做），哪怕 ver_user 能修修补补，也必须额外给 1 张跳出该载体/假设的新做法卡片（帮用户看清“如果根本不局限在周报/原形态上，还有什么更贴合痛点的做法”）；',
    '       ② 对面方案明显漏掉了用户明确说过的痛点，或漏掉了会改变下一步行动的关键风险，且只靠修补原方案仍治标不治本。',
    '     * 防乱发散护栏：如果顶部需求**已由用户确认**且对面方案已经讲清、贴合最新需要（例如明确局部微调），严禁硬凑 reframe 卡片！禁止为了“以后扩展”引入更复杂的系统或增加用户的日常操作步骤。',
    '     * 出 reframe 卡片时：whatItLooksLike 用 2–3 句大白话写清“依据你哪句话 + 跳出原前提后的新做法小样，打开能直接看到什么”；keyDifference 写清“原假设漏了什么 + 换这版的小代价”；proposedTitle 填建议替换的新标题（6–14 字）；proposedGoal 填建议替换的新核心需求（1 句大白话）。',
    '   - 非 reframe 卡片的 proposedTitle 和 proposedGoal 一律填空字符串 ""。',
    '   - 每个版本必填 8 个字段：id、sourceType（"ai"|"user"|"alternative"|"reframe"）、badgeLabel（4–10 字标签）、headline（不超过 18 字短标题）、whatItLooksLike、keyDifference、proposedTitle、proposedGoal。',
    '3. 【unconfirmedPremiseNote（待定前提提醒） & recommendedVersionId & 现阶段情况说明】：',
    '   - 如果顶部需求还没确认，或者目前说法里还藏着没拍板的前提（例如“要不要做成周报还没定”），unconfirmedPremiseNote 必须用 1 句大白话明确指出哪件事还没拍板；oneLineConclusion 和 decisionOptions[0] 绝不能把未确认的前提写成“你已经选好的事”。如果需求均已确认且没有未定前提，unconfirmedPremiseNote 填空字符串 ""。',
    '   - recommendedVersionId 必须填 productVersions 里最符合用户真需求、最值得默认照着做的那 1 个版本的 id（可以选 "ver_reframe"、"ver_user"、"ver_alt_1" 或 "ver_ai"）。',
    '   - verdictLabel：用 6–14 个日常汉字概括当前处于什么情况（例如 "方向对了，还差真实案例"、"都锁在旧前提里，建议跳出试小样"），严禁用四个字或八个字的半文言缩写。',
    '   - oneLineConclusion：定位是「现阶段这件事到底是怎么回事」。不要在 oneLineConclusion 里直接写下一步动作命令（动作命令留给下面的 decisionOptions[0] 写），而是用 2–3 句大白话把目前情况讲清楚，让没看前面记录的人一眼读懂：① 对面 AI 这一轮实际上交出了什么形式的东西；② 对照你原本真正想要的东西和后期纠偏，现在哪里已经对齐、哪里卡在未定前提里；③ 现在正要说明清楚或解决什么问题。',
    '4. 【只给唯一 1 个首推方向（decisionOptions 仅 1 项）】：',
    '   - decisionOptions 数组**必须只有 1 项**（id 写 "opt_1"，isRecommended 设为 true，recommendedOptionId 设为 "opt_1"），且与 recommendedVersionId 对齐。',
    '   - 严禁再塞第二个备选让人犯选择困难！',
    '   - 写清 4 个极短大白话字段：title（1 句行动名）、whatYouDoNext（下一步具体让对面 AI 交什么，1 句话）、tradeoff（1 句交代唯一需要注意的小代价或边界）、commandFocus（发给对方 AI 时钉死的重点）。',
    '5. 【折叠依据（keyIssues + suggestionBreakdowns + userBlindSpotNote） & 禁用空词】：',
    '   - 这些内容会默认折叠起来备查：keyIssues 写 0–3 条真正卡住落地的核心问题（没有就 []），suggestionBreakdowns 写最多 3 条主线建议，userBlindSpotNote 写 0–1 句盲区提醒（没有就 ""）；严禁跨块车轱辘复述同一句话。',
    '   - 严禁出现以下空词：' + FORBIDDEN_BUZZWORDS.join('、') + '。',
    customRulesText,
    '用户写的大概想法：',
    effectiveRoughGoal || '（未单独写，从他问过的话、后续聊天和回复里反推他真正想要什么）',
    '',
    `用户当前顶部需求基准 ${anchorConfirmNote}：`,
    formatAnchorBlock(task?.anchor),
    chatCorrectionSection,
    legacyPreviewSection,
    fileSection,
    `外部 AI 来源：${aiSource || '其他 AI'}`,
    '',
    '发给对方 AI 的话：',
    '<<<PROMPT_SENT',
    String(promptSent || task?.currentPrompt || '（用户未填写本次发出的原话）').trim(),
    'PROMPT_SENT>>>',
    '',
    '外部 AI 的完整回复：',
    '<<<AI_REPLY',
    String(aiReply || '').trim(),
    'AI_REPLY>>>'
  ]
    .filter((line) => line !== undefined)
    .join('\n');
}

/**
 * 构建右栏第二步提示词：按最新确认的需求与用户选择，写唯一一条直接推进结果的指挥话术。
 */
export function buildReplyCommandPrompt({
  task,
  audit,
  confirmedAnchor,
  selectedOptions = [],
  chosenVersion = null,
  customRequirement = '',
  fileContext = null,
  settings = {}
}) {
  const effectiveAnchor = confirmedAnchor || task?.anchor;
  const anchorSection = formatAnchorBlock(effectiveAnchor);
  const auditResult = audit?.result || {};
  const aiSource = audit?.aiSource || '对方 AI';
  const fileSection = formatFileContextSection(fileContext);

  const selectedText = Array.isArray(selectedOptions) && selectedOptions.length > 0
    ? selectedOptions
        .map((opt, idx) => {
          if (typeof opt === 'string') return `${idx + 1}. ${opt}`;
          const nextStep = opt.whatYouDoNext || opt.whatUserGets || '';
          const tradeoff = opt.tradeoff || '';
          const focus = opt.commandFocus || opt.howToCommandAi || '';
          return [
            `${idx + 1}. 方向：${opt.title || ''}`,
            nextStep ? `   下一步做法：${nextStep}` : '',
            tradeoff ? `   取舍：${tradeoff}` : '',
            focus ? `   指挥重点：${focus}` : ''
          ]
            .filter(Boolean)
            .join('\n');
        })
        .join('\n')
    : '（用户未点选预设选项，直接按最新确认的需求和补充要求来写）';

  const keyIssues = Array.isArray(auditResult.keyIssues) ? auditResult.keyIssues : [];
  const legacyRejected = Array.isArray(auditResult.rejectedSurfaceDeliverables)
    ? auditResult.rejectedSurfaceDeliverables
    : [];

  let rejectedSummary = '（无）';
  if (keyIssues.length > 0) {
    rejectedSummary = keyIssues
      .map((k, i) => `${i + 1}. 核心问题「${k.issue}」——影响：${k.whyItMatters}；改法：${k.fixDirection}`)
      .join('\n');
  } else if (legacyRejected.length > 0) {
    rejectedSummary = legacyRejected
      .map((r, i) => `${i + 1}. 否掉「${r.whatAiProposed}」——因为它绕开了「${r.skippedDirection}」`)
      .join('\n');
  }

  const customRulesText = settings.customRules
    ? `\n用户长期守则（必须遵守）：\n${settings.customRules}\n`
    : '';

  const hasChosenVersion = Boolean(chosenVersion && typeof chosenVersion === 'object' && chosenVersion.headline);
  const switchedFromRec = Boolean(
    hasChosenVersion &&
    auditResult.recommendedVersionId &&
    chosenVersion.id &&
    chosenVersion.id !== auditResult.recommendedVersionId
  );
  const chosenVersionSection = hasChosenVersion
    ? [
        '',
        '用户最终点选的产品样子（必须以此为准）：',
        `- 版本：${chosenVersion.badgeLabel || chosenVersion.sourceType || '已选版本'} — ${chosenVersion.headline}`,
        chosenVersion.sourceType === 'reframe'
          ? '- 特别注意：用户决定跳出原来的前提假设，改用这套新做法来落地真实需要，请直接按新方向指挥对方 AI，不再沿用旧前提。'
          : '',
        chosenVersion.whatItLooksLike ? `- 做出来的样子：${chosenVersion.whatItLooksLike}` : '',
        chosenVersion.keyDifference ? `- 关键区别/代价：${chosenVersion.keyDifference}` : '',
        switchedFromRec
          ? '注意：用户没有选默认首推，而是改选了上面这版产品样子；请完全按用户最终选定的这版样子写 replyToAi，不要强行拉回默认首推。'
          : ''
      ]
        .filter(Boolean)
        .join('\n')
    : '';

  return [
    '你现在只做一件事：按用户最新确认的需求，写出【唯一一条】可以直接复制发给对方 AI 的话，推进真正要达成的结果。',
    PATH_AND_NO_NITPICK_RULE,
    '',
    '核心要求：',
    `1. replyToAi 必须只写【一条】第一人称、可直接发给【${aiSource}】的干脆中文话（不给多个版本、不客套、不顺着情绪附和）。`,
    '2. 紧抓核心逻辑、直奔要达成的结果：明确否定上面被否掉的跑偏/表面做法，说清这一轮对方具体要交付什么、依据什么真实文件、做到什么算过关。',
    '3. 严禁在话里纠结“只给路径没贴正文”“不准读文件”“某个措辞字眼”等枝节；有本地文件就让对方直接读文件继续推进。',
    '4. commandStrategy 用一句大白话说明这条回复想把对方推进到哪一步；whyThisWorks 写 2–3 条；whatToCheckNext 写下一轮重点盯哪 2–3 件事。',
    '5. 全篇用大白话，严禁出现以下空词：' + FORBIDDEN_BUZZWORDS.join('、') + '。',
    customRulesText,
    '用户最新确认的需求（最终以此为准）：',
    anchorSection,
    fileSection,
    '此前发给对方 AI 的原话：',
    '<<<PROMPT_SENT',
    String(audit?.promptSent || task?.currentPrompt || '（未填写）').trim(),
    'PROMPT_SENT>>>',
    '',
    '对方 AI 上一轮的回复：',
    '<<<AI_REPLY',
    String(audit?.aiReply || '').trim(),
    'AI_REPLY>>>',
    '',
    '上一步已经直接否掉的问题：',
    rejectedSummary,
    chosenVersionSection,
    '',
    '用户看完利弊后选定的处理方向：',
    selectedText,
    '',
    '用户额外补充的要求（如有）：',
    String(customRequirement || '').trim() || '（无）'
  ].join('\n');
}

/**
 * 构建「三、直接跟本工具 AI 对话」的多轮对话提示词。
 */
export function buildTaskChatPrompt({ task, message, fileContext = null, settings = {} }) {
  const anchorStatus = task?.anchorConfirmed ? '已确认' : '还没确认';
  const anchorSection = formatAnchorBlock(task?.anchor);
  const fileSection = formatFileContextSection(fileContext);
  const customRulesText = settings.customRules
    ? `\n用户长期守则（必须遵守）：\n${settings.customRules}\n`
    : '';

  const audits = Array.isArray(task?.audits) ? task.audits : [];
  const latestAudit = audits.length > 0 ? audits[audits.length - 1] : null;
  const previewSource = (latestAudit?.result?.productVersions)
    ? latestAudit.result
    : (latestAudit?.productPreview || task?.latestPreview?.result);
  const previewVersions = normalizePreviewVersions(previewSource);
  const previewSection = previewVersions.length > 0
    ? [
        '各版本产品样子对比：',
        ...previewVersions.map(
          (v) => `- ${v.badgeLabel}（${v.headline || ''}）：${v.whatItLooksLike || ''}`
        )
      ].join('\n')
    : '';

  const firstRec = Array.isArray(latestAudit?.result?.decisionOptions)
    ? latestAudit.result.decisionOptions[0]
    : null;
  const replies = Array.isArray(latestAudit?.replies) ? latestAudit.replies : [];
  const latestReply = replies.length > 0 ? replies[replies.length - 1] : null;
  const chosenVer = (latestReply?.chosenVersion && typeof latestReply.chosenVersion === 'object' && latestReply.chosenVersion.headline)
    ? latestReply.chosenVersion
    : (latestAudit?.chosenVersion && typeof latestAudit.chosenVersion === 'object' && latestAudit.chosenVersion.headline)
      ? latestAudit.chosenVersion
      : previewVersions.find((v) => v.id === latestAudit?.result?.recommendedVersionId) || null;
  const chosenLabel = chosenVer?.headline
    ? `用户选了：${chosenVer.badgeLabel || chosenVer.sourceType || '该版本'} — ${chosenVer.headline}`
    : latestAudit?.chosenSide === 'ai'
      ? '用户选了：照对面 AI 做出来的样子'
      : latestAudit?.chosenSide === 'user'
        ? '用户选了：按你的需要做出来的样子'
        : latestAudit?.chosenSide === 'alternative'
          ? '用户选了：其他备选方案做出来的样子'
          : latestAudit?.chosenSide === 'reframe'
            ? '用户选了：跳出当前假设的新做法'
            : '';

  const auditSection = latestAudit
    ? [
        `最新一轮对面 AI（${latestAudit.aiSource || '外部 AI'}）的回复与首推结果：`,
        chosenLabel ? `- ${chosenLabel}` : '',
        `- 现阶段情况说明：${latestAudit.result?.oneLineConclusion || '（无）'}`,
        firstRec ? `- 唯一首推方向：${firstRec.title || ''}（做法：${firstRec.whatYouDoNext || firstRec.whatUserGets || ''}）` : '',
        `- 对面 AI 原回复：\n<<<LATEST_AI_REPLY\n${String(latestAudit.aiReply || '').slice(0, 3500)}\nLATEST_AI_REPLY>>>`
      ]
        .filter(Boolean)
        .join('\n')
    : '（目前还没有拆解过对面 AI 的回复）';

  const chatHistory = Array.isArray(task?.chatMessages) ? task.chatMessages.slice(-8) : [];
  const chatHistoryText = chatHistory.length > 0
    ? chatHistory
        .map((turn, idx) =>
          [
            `[对话第 ${idx + 1} 轮]`,
            `用户：${turn.userMessage}`,
            `你（本工具 AI）：${turn.assistantReply}`
          ].join('\n')
        )
        .join('\n---\n')
    : '（还没有历史对话，这是第一句）';

  return [
    '你就是这个本地中文工作台里的 AI 参谋，用户现在直接在页面底部跟你沟通产品细节或首推里的疑问。',
    PATH_AND_NO_NITPICK_RULE,
    PLAIN_SPEECH_RULE,
    '',
    '对话原则：',
    '1. 说日常大白话，像真人搭档一样直接回答用户问的细节，不要堆砌假大空格式或套话。',
    '2. 紧盯用户要做的东西，直接结合上面「各版本产品样子」「唯一首推」和「对面 AI 原回复」回答；如果用户问某处细节放哪、为什么这么定，给出具体明确的答案。',
    '3. 上下文里已经附上当前任务的需求、产品样子、首推、对面 AI 的回复和已自动读取的本地文件，直接拿这些真实材料判断，不纠结“贴正文”或枝节措辞。',
    '4. 严禁出现以下空词：' + FORBIDDEN_BUZZWORDS.join('、') + '。',
    customRulesText,
    `当前任务：${task?.title || '未命名任务'}（需求状态：${anchorStatus}）`,
    anchorSection,
    '',
    task?.draftInput ? `用户最初写下的话：\n${task.draftInput}\n` : '',
    previewSection,
    auditSection,
    fileSection,
    '之前的对话记录：',
    chatHistoryText,
    '',
    '用户这次直接对你说：',
    '<<<USER_CHAT',
    String(message || '').trim(),
    'USER_CHAT>>>'
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * 构建底部「成品验证」提示词：基于文字、本地文件或实际截图，说清实际做出来的产品长什么样、优劣势、需改进处，以及是否有更好的替代方案。
 */
export function buildVerifyPrompt({
  task,
  artifactText = '',
  imageCount = 0,
  fileContext = null,
  settings = {}
}) {
  const customRulesText = settings.customRules
    ? `\n用户长期守则（必须遵守）：\n${settings.customRules}\n`
    : '';
  const fileSection = formatFileContextSection(fileContext);

  const audits = Array.isArray(task?.audits) ? task.audits : [];
  const latestAudit = audits.length > 0 ? audits[audits.length - 1] : null;
  const previewSource = latestAudit?.result?.productVersions
    ? latestAudit.result
    : (latestAudit?.productPreview || task?.latestPreview?.result);
  const versions = normalizePreviewVersions(previewSource);
  const replies = Array.isArray(latestAudit?.replies) ? latestAudit.replies : [];
  const latestReply = replies.length > 0 ? replies[replies.length - 1] : null;
  const chosenVer = (latestReply?.chosenVersion && latestReply.chosenVersion.headline)
    ? latestReply.chosenVersion
    : (latestAudit?.chosenVersion && latestAudit.chosenVersion.headline)
      ? latestAudit.chosenVersion
      : versions.find((v) => v.id === latestAudit?.result?.recommendedVersionId) || null;

  const expectedSection = [
    chosenVer
      ? `此前选定的目标产品样子：${chosenVer.badgeLabel || ''} — ${chosenVer.headline}（${chosenVer.whatItLooksLike || ''}）`
      : '',
    latestReply?.result?.replyToAi
      ? `此前发给对方 AI 的要求：\n<<<SENT_TO_AI\n${String(latestReply.result.replyToAi).slice(0, 2000)}\nSENT_TO_AI>>>`
      : ''
  ]
    .filter(Boolean)
    .join('\n');

  const imageNotice = imageCount > 0
    ? `用户附上了 ${imageCount} 张产品实际截图，请结合截图画面与文字/本地文件一起核对（截图里真看得到什么就说什么，不要猜没看到的部分）。`
    : '本次没有附截图，请完全基于用户给出的成品文字和已自动读取的本地文件核对（没看到的页面细节不要瞎猜）。';

  return [
    '你是一个直接验真货、说日常大白话的成品把关搭档。现在对面 AI 已经交出成品了，你要帮用户看清它实际长什么样，值不值得用，哪里要改，以及有没有明显更好的做法。',
    PATH_AND_NO_NITPICK_RULE,
    PLAIN_SPEECH_RULE,
    '',
    '必须严格遵守的五条要求：',
    '1. 【verdictLabel】：用 6–14 个日常汉字概括当前成品到什么程度（例如 "能直接用，小细节可微调"、"样子做对了，核心风险没写实"），严禁四字文言缩写。',
    '2. 【actualProductLook】：用 2–4 句大白话客观说清“现在做出来的东西实际长什么样”——打开第一眼能看到什么、怎么一步步操作、实际拿在手里是什么效果。只能写你在截图、正文或本地文件里亲眼看到的内容，看不到的不要编造。',
    '3. 【pros & cons（优势与劣势）】：',
    '   - pros：写 1–4 条实际做得好的地方（每条 1 句大白话，说具体好在哪里）。',
    '   - cons：写 0–4 条实际短板、别扭的地方或潜在隐患（没有明显短板就 []）。',
    '4. 【improvements（需改进处，0–4 条）】：',
    '   - 每条写清 id（"imp_1"、"imp_2"...）、title（要改什么，不超过 18 字）、why（为什么得改，1 句）、howToFix（具体怎么改，1 句）。已经够好无需返工就给 []。',
    '5. 【hasBetterAlternative + alternativeSummary + alternatives（有没有更好的替代方案）】：',
    '   - 认真评估目前这套做法之外，是不是真有明显更省事、更稳或更好用的替代方案。',
    '   - 如果**没有**明显更好的替代方案（当前做法已经很贴切）：hasBetterAlternative 设为 false，alternatives 设为 []，alternativeSummary 用 1 句大白话直说现在这套就是合适做法、不用折腾换路，绝不为了凑数硬编替代方案。',
    '   - 如果**确实有**更好的替代方案（最多 2 个，id 写 "alt_1"、"alt_2"）：hasBetterAlternative 设为 true，alternativeSummary 用 1 句话点明为什么有更好的方案，并在 alternatives 里写清 title、whatItLooksLike（改完后产品实际长什么样）、whyBetter（比现在强在哪）、tradeoff（换这个方案要付出的小代价）。',
    '6. 全篇严禁出现空词：' + FORBIDDEN_BUZZWORDS.join('、') + '。',
    customRulesText,
    `当前任务：${task?.title || '未命名任务'}`,
    task?.draftInput ? `用户最初想法：${task.draftInput}` : '',
    '用户需求基准：',
    formatAnchorBlock(task?.anchor),
    expectedSection,
    '',
    imageNotice,
    fileSection,
    '',
    '用户提供的实际成品内容 / 路径说明：',
    '<<<ACTUAL_ARTIFACT',
    String(artifactText || '（用户仅上传了产品截图，未附加文字说明）').trim(),
    'ACTUAL_ARTIFACT>>>'
  ]
    .filter((line) => line !== undefined && line !== '')
    .join('\n');
}

/**
 * 构建「成品验证」后的返工/改进话术提示词：把勾选的需改进处或替代方案整理成唯一一条可直接发给对方 AI 的话。
 */
export function buildVerifyReplyPrompt({
  task,
  verification,
  selectedImprovements = [],
  selectedAlternatives = [],
  customNote = '',
  fileContext = null,
  settings = {}
}) {
  const customRulesText = settings.customRules
    ? `\n用户长期守则（必须遵守）：\n${settings.customRules}\n`
    : '';
  const fileSection = formatFileContextSection(fileContext);
  const audits = Array.isArray(task?.audits) ? task.audits : [];
  const latestAudit = audits.length > 0 ? audits[audits.length - 1] : null;
  const aiSource = latestAudit?.aiSource || '对方 AI';
  const vr = verification?.result || {};

  const impText = Array.isArray(selectedImprovements) && selectedImprovements.length > 0
    ? selectedImprovements
        .map((imp, idx) => `${idx + 1}. ${imp.title || ''} —— 原因：${imp.why || ''}；改法：${imp.howToFix || ''}`)
        .join('\n')
    : '（未单独勾选改进项）';

  const altText = Array.isArray(selectedAlternatives) && selectedAlternatives.length > 0
    ? selectedAlternatives
        .map(
          (alt, idx) =>
            `${idx + 1}. 改用替代方案「${alt.title || ''}」：做出来的样子是「${alt.whatItLooksLike || ''}」；优势：${alt.whyBetter || ''}；注意代价：${alt.tradeoff || ''}`
        )
        .join('\n')
    : '（未切换替代方案，继续在原成品基础上修改）';

  return [
    '你现在只做一件事：根据刚验证完的成品问题与用户勾选的改进要求，写出【唯一一条】可以直接复制发给对方 AI 的返工/升级话术。',
    PATH_AND_NO_NITPICK_RULE,
    PLAIN_SPEECH_RULE,
    '',
    '核心要求：',
    `1. replyToAi 必须只写【一条】第一人称、可直接发给【${aiSource}】的干脆中文话（不给多个版本、不客套、不空喊口号）。`,
    '2. 先一句话肯定目前已经做对了哪一部分（如有），再明确指出这次要改哪几处、或者要按选中的新替代方案怎么重做，并写清改完打开要亲眼看到什么才算过关。',
    '3. commandStrategy 用一句大白话说明这条话术想把成品推到哪一步；whyThisWorks 写 2–3 条；whatToCheckNext 写下一轮验收重点看哪 2–3 件事。',
    '4. 全篇严禁出现以下空词：' + FORBIDDEN_BUZZWORDS.join('、') + '。',
    customRulesText,
    '用户原本要做成什么：',
    formatAnchorBlock(task?.anchor),
    fileSection,
    '刚才验出来的成品实际样子：',
    vr.actualProductLook || '（无）',
    '',
    '用户勾选要求修改的问题：',
    impText,
    '',
    '用户勾选改用的替代方案：',
    altText,
    '',
    '用户额外补充说明：',
    String(customNote || '').trim() || '（无）'
  ].join('\n');
}
