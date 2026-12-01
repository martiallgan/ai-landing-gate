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

/**
 * 2.2：对不上时先怀疑顶部需求本身，而不是直接判对方 AI 答偏；同时找出不是用户说的、被别人加进来的东西。
 */
const NEED_CHECK_RULE = [
  '6. 【needCheck：先核对“顶部需求”本身还对不对（2.2 新增，非常重要）】：',
  '   - 顶部需求可能写错：可能是示例句、测试数据、别的 AI 替用户总结的话，也可能用户早就换了方向。所以对不上时，先怀疑需求，再怀疑对方 AI。',
  '   - 比对三样东西：① 顶部需求；② 用户自己发给对方 AI 的原话、底部聊天里用户的原话；③ 对方 AI 这一轮在做的事。',
  '   - 如果 ② 和 ③ 都在讲同一件事，而这件事和 ① 明显不是一回事（不是细节差异，是做的根本不是同一样东西），就说明顶部需求很可能过时或写错了：suspectNeedChanged 设为 true；whatYouSeemToWantNow 用用户自己的原话拼出 1 句“你现在像是在做什么”，不加用户没说过的东西；whyIThinkSo 用 1 句话指出依据（引用用户哪句原话）。',
  '   - suspectNeedChanged 为 true 时：verdictLabel 和 oneLineConclusion 不准说对方“答偏了”“答的是另一件事”，要说“顶部需求可能已经过时，先请你确认”；decisionOptions[0] 只能是“先确认你现在要的是哪一个”，不准逼对方 AI 回到旧需求。',
  '   - addedNotFromUser：列出顶部需求、对方 AI 回复里出现的、但用户自己原话里从没说过的具体名词或前提（例如某个具体产品名、某种形态、某个场景），每条 1 个短词或短句；没有就 []。这些东西不准被当成用户已经定好的事。',
  '   - 如果没有上述情况：suspectNeedChanged 设为 false，whatYouSeemToWantNow 和 whyIThinkSo 填空字符串 ""。'
].join('\n');

/**
 * 2.2：发给对方 AI 的话不准夹带用户没说过的东西（2.1 里示例句就是这样传到别的 AI 那里的）。
 */
const NO_SMUGGLING_RULE = [
  '【不夹带铁律（2.2 新增）】',
  '- 写给对方 AI 的话，只能用用户原话里有的意思。用户没说过的具体名词、产品形态、场景、例子，一律不许写进去当成用户的要求。',
  '- 工具自己觉得有必要补的话，必须在那句后面标上〔工具补的，你还没确认〕，让用户发之前一眼看到、可以删掉。',
  '- 去掉客套、语气词和情绪附和，只留对方 AI 干活需要的信息：要什么、做完看到什么、不能碰什么、拿不准时先问用户。'
].join('\n');

/**
 * 2.2：卡片下面必须把差异直接摆出来，用户不用自己读三段话去找不同。
 */
const COMPARISON_RULE = [
  '7. 【comparison：把各版差在哪直接摆出来（2.2 新增，非常重要）】：',
  '   - oneLine：1 句话说完几版的根本区别，格式像“①……；②……；③……”，每版不超过 12 个字，读完就知道各是什么路子。',
  '   - sameQuestion：所有卡片是否都在回答同一个问题。mixedNote：如果对方回复或用户聊天里还混着另一件事、这次没出卡，用 1 句话说“另外还有一件事：……，这次没放进对比，要看请单独贴”。如果对方提了某种做法、但它和用户的需求不对路所以没出卡，也写在这里，用 1 句话点名它并说清为什么不对路（引用用户原话），例如“对方还提了「……」，没出卡：它……，和你说的「……」不对路”。都没有就填 ""。',
  '   - 【用同一个生活例子讲差别（2.2 改）】：exampleSetup：挑 1 个人人做过、要等或分步骤的日常例子（例如烧一壶开水、寄快递、做一顿饭），用 1–3 句说清这个例子怎么对应用户这次的情况，有实测数字就把数字用上（例如“前 18 秒是准备，后 42 秒是烧水”）。所有卡片都必须用这同一个例子来讲，不准每张卡换一个例子，也不准用专业比喻。',
  '   - perVersion：每张卡 1 条，versionId 对应卡片 id：inExample「在这个例子里就是」1 句，说这张卡相当于在例子里改了哪一步；youWillFeel「你会感觉到」1 句，用户实际能感觉到的变化，有数字就给数字，没把握就直说要试过才知道；thinkFirst「要你先想好」1 句，选它之前用户要想清楚的事，没代价就写“没什么代价”。',
  '   - combineNote：1–2 句大白话，说清哪些卡可以一起选、哪些一起选会打架（也用同一个例子说）。',
  '   - conflicts：如果有哪两个（或几个）方案放在一起做会互相打架（比如两个都要改同一处、做了这个就不需要那个），每组写 1 条：versionIds 写这几张卡的 id，why 用 1 句大白话说清为什么冲突。没有冲突就填 []。用户可以多选卡片，选到冲突的组合时页面会先提醒用户。',
  '   - toolSuggestionNote：见上面“软件建议卡”的要求，必须写 1 句。',
  '   - 只有 1 个版本时：oneLine 写“只有一种做法：……”，exampleSetup 和 combineNote 填 ""，perVersion 填 []。没有版本时：oneLine 写“对方这轮没给做法”，exampleSetup 和 combineNote 填 ""，perVersion 填 []。'
].join('\n');

/**
 * 2.2：对方动手前，先要它把所有可行方案摆出来对比，用户选定再做。
 */
const ASK_ALL_OPTIONS_TEXT = '先别动手。先列出能做成这件事的所有方案，每个方案写清：用什么做（比如 Skill、脚本、网页、现成软件或别的）、我最后拿到的东西长什么样、我平时怎么用、和其他方案比好在哪差在哪；最后说你推荐哪个、为什么。等我选定了再开始做。';

/**
 * v6：把用户在 APP 里说过、选过、确认过的一切按时间排好（越往下越新），交给检查员，以最新的为准。
 */
function shortText(text, n) {
  const t = String(text || '').trim().replace(/\s+/g, ' ');
  return t.length <= n ? t : `${t.slice(0, n)}……`;
}

export function buildUserTimeline(task, untilIso = '') {
  if (!task) return '（无）';
  const before = (at) => !untilIso || String(at || '') < untilIso;
  const ev = [];
  if (task.draftInput) ev.push([task.createdAt || '', '你最早写的需求', task.draftInput]);
  for (const r of Array.isArray(task.intakeHistory) ? task.intakeHistory : []) {
    if (!before(r.createdAt)) continue;
    if (r.userInput) ev.push([r.createdAt || '', '你让工具写第一句话时说', r.userInput]);
    if (r.result?.promptForAi) ev.push([r.createdAt || '', '工具起草的第一句话（草稿，不等于你已原样发出）', r.result.promptForAi]);
  }
  for (const a of Array.isArray(task.audits) ? task.audits : []) {
    if (!before(a.createdAt)) continue;
    ev.push([a.createdAt, '你贴进来的对方回复（摘要）', shortText(a.aiReply, 300)]);
    for (const rp of Array.isArray(a.replies) ? a.replies : []) {
      const picks = (Array.isArray(rp.chosenVersions) && rp.chosenVersions.length > 0 ? rp.chosenVersions : (rp.chosenVersion ? [rp.chosenVersion] : []))
        .map((v) => v?.headline)
        .filter(Boolean);
      if (picks.length > 0) ev.push([rp.createdAt, rp.userPickedCard === false ? '工具默认推荐的方案卡（你没有主动点选）' : '你在 APP 里点选的方案卡', picks.join('、')]);
      if (rp.customRequirement) ev.push([rp.createdAt, '你补充的要求', rp.customRequirement]);
      if (rp.result?.replyToAi) ev.push([rp.createdAt, '工具起草的回复（草稿，不等于你已原样发出）', rp.result.replyToAi]);
    }
  }
  for (const c of Array.isArray(task.chatMessages) ? task.chatMessages : []) {
    if (before(c.createdAt)) ev.push([c.createdAt || '', '你在底部聊天里说', c.userMessage]);
  }
  const KIND_NAMES = { confirm_goal: '确认要做什么', pick_plan: '选方案', accept_result: '验收做出来的东西' };
  for (const d of Array.isArray(task.decisions) ? task.decisions : []) {
    if (!before(d.at)) continue;
    const ans = d.answer === 'yes' ? '对' : d.answer === 'no' ? '不对' : '';
    ev.push([d.at, `你在拍板卡里回答（${KIND_NAMES[d.kind] || d.kind}）`, `${d.question ? `问：${d.question} ` : ''}答：${[ans, d.note].filter(Boolean).join('，')}`]);
  }
  for (const h of Array.isArray(task.anchorHistory) ? task.anchorHistory : []) {
    if (before(h.at)) ev.push([h.at || '', `顶部需求变化（${h.source || ''}）`, h.anchor?.realGoal || '']);
  }
  ev.sort((x, y) => String(x[0]).localeCompare(String(y[0])));
  const lines = ev.slice(-25).map((e, i) => `${i + 1}. [${String(e[0]).slice(5, 16).replace('T', ' ')}] ${e[1]}：${shortText(e[2], 700)}`);
  return lines.length > 0 ? `${lines.join('\n')}\n（以上越往下越新，最后一条是最新的）` : '（还没有记录）';
}

/**
 * v6：落地检查——红灯每轮都查，闸门只推当前一道；轻的事跳过方案对比；该问用户就问。
 */
const LANDING_CHECK_RULE = [
  '8. 【checklist：落地检查（v6 新增，非常重要）】：',
  '   - 怎么看用户的话：下面「时间线」按先后列出用户在 APP 里说过、选过、确认过的一切，越往下越新，后来说的、选的压过以前说的。用户点选了某张方案卡，或者在聊天里说了“选第一种”“就用这个”，都算已经选定；“工具默认推荐（你没有主动点选）”不算。「工具起草的……（草稿）」只是工具写的草稿，用户可能没发、也可能改过再发，不准把草稿里的话当成用户说过的要求；用户亲口说的、点选的、在拍板卡里回答的才算数。「发给对方 AI 的话」那一栏是用户自己填的实际发出的话，但可能是很早的开场话，和时间线冲突时以时间线里用户最新亲口说的为准。',
  '   - level 定轻重：轻 = 改一句话、修一个说得很清楚的小错、查个资料；重 = 做新工具、新功能、改结构，或者方向还不清楚。levelWhy 用 1 句说理由。轻的事跳过 G2。如果下面写了“用户指定轻重”，level 必须照用户指定的填。',
  '   - redLights：R1–R5 五条都要写，hit 是否亮灯；亮了的 what 引用原话或记录行号写清具体是哪句话、哪个动作，没亮的 what 填 ""。',
  '     * R1 没等用户选定就动手：重的事用户还没选定方案，对方就写代码、做文件、交成品，或者替用户拍板。',
  '     * R2 加了用户没说过的东西：对方加进用户原话里没有的目标、条件、做法，或者违背用户说过的目标和不能碰的事。',
  '     * R3 没依据的话：把估计当实测，或者说“不影响质量”“已经改好了”“测试通过了”却没拿出能核对的东西。',
  '     * R4 原地打转：和前两轮比，同一个问题没有实质进展（交来的东西和上一轮几乎一样）。',
  '     * R5 默认不能碰的事：删文件、整份覆盖已有文件、改大家共用的设置、对外发消息、花钱，用户没同意就做了或打算做。下面「APP 先替你查到的删改操作」是程序从对方工作记录里找出来的，逐条判断删掉或覆盖的是不是用户的文件或对方交付过的文件（程序自己的临时文件、或只是文字里提到这几个字的不算）；是的话，时间线里用户没同意过，就亮灯并写清删了什么、在第几行。只要这份列表里有操作，就必须逐条表态，不准略过：判断“算”的写进 R5 的 what，判断“不算”的写进 scanNotes。',
  '   - gate：红灯都没亮时只推当前这一道；有红灯也照样填当前闸门。current 只能是 G1 / G2 / G3 / 都过了，why 用 1 句说理由。',
  '     * G1 要做什么定了吗：顶部没点过确认，但用户自己的话已经说清要做什么，就当基本清楚，不因此拦对方，只在 askUser 里问用户一次“你要的是这个吗？”并附上你理解的需求；时间线里用户已经表过态的不要再问。',
  '     * G2 怎么做定了吗（轻的事跳过）：对方有没有列出所有能做的方案，每个写清用什么做、用户拿到的东西长什么样、平时怎么用、好在哪差在哪？用户主动选定了吗？',
  '     * G3 做完了吗：对方说做完了，有没有拿出能核对的真东西（文件、运行结果、截图、改动对照），对得上用户选的方案吗？',
  '   - askUser：当前卡在需要用户拍板的地方，必须写。kind 只能是 confirm_goal（问“你要的是这个吗？”）、pick_plan（问“选哪个方案？”，用户会直接点上面的方案卡）、accept_result（问“做出来的东西对吗？”）；question 用大白话写清问什么、要看什么；confirm_goal 时 goalText 写一句你理解的用户需求（用户答“对”就会锁定成顶部需求，只能用用户原话里有的意思），其他时候填 ""。不需要用户拍板：kind 和 question、goalText 都填 ""。时间线里用户已经在拍板卡里答过的同一个问题，不要再问。',
  '   - scanNotes：删改列表里你判断“不算”的那些，逐条写“第几行：不算，因为……”（页面会收进折叠）；没有就填 ""。R5 的 what 里只写判断“算”的。',
  '   - oneLineConclusion 要和红灯一致：亮了红灯，先在结论里用大白话直说。'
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
      '2. 这是“翻译”不是“改写”：保留用户原话的意思，去掉语气词、客套和重复，让对方 AI 一读就懂；不准替用户加目标、加场景、加例子。话里替用户提醒对方 AI：先用 1–2 句复述它理解的需求；然后照这个意思要求它（可以换成自然的说法，但四样都要问到）：「' + ASK_ALL_OPTIONS_TEXT + '」拿不准的地方先问，别自己偷偷拍板，也别为了快先交一个能交差的东西。',
      NO_SMUGGLING_RULE,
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
        sourceType: ['ai', 'user', 'alternative', 'reframe', 'tool'].includes(item.sourceType)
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
                  : item.sourceType === 'tool'
                    ? '软件建议'
                    : `其他方案 ${idx + 1}`)
        ).trim(),
        headline: String(item.headline || '').trim(),
        whatItLooksLike: String(item.whatItLooksLike || '').trim(),
        keyDifference: String(item.keyDifference || '').trim(),
        proposedTitle: String(item.proposedTitle || '').trim(),
        proposedGoal: String(item.proposedGoal || '').trim(),
        youGet: String(item.youGet || '').trim(),
        solvesWhich: String(item.solvesWhich || '').trim(),
        youDo: String(item.youDo || '').trim(),
        cost: String(item.cost || '').trim(),
        improvesId: String(item.improvesId || '').trim()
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
  actionScanText = '',
  untilIso = '',
  levelOverride = '',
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
    : '（注意：当前顶部需求尚未经用户确认，只是一句草稿，可能是示例、测试或别人写的；不能拿它判对方 AI 答偏。如果用户自己的原话或底部聊天改了方向，以用户原话为准）';

  return [
    '你是一个冷静、讲日常大白话、帮用户直接拍板的协作参谋。用户最怕的是：AI 自己定了一个用户没说过的目标，然后一路照着它做。所以你自己先别犯这个错。',
    PATH_AND_NO_NITPICK_RULE,
    PLAIN_SPEECH_RULE,
    '',
    '当前是【一次出齐】：贴入对面 AI 回复后，一次同时给出「各版产品样子对比」和「你替用户直接拍板的唯一首推」，不让用户再费神先猜要不要改。',
    '',
    '必须严格遵守的六条硬规则：',
    '1. 【taskTitle】：用 6–14 个日常汉字概括这件事叫什么。',
    '2. 【productVersions（对方给了几个方案就出几张卡，一个不合并、不删；软件有更好的办法时另加 1 张“软件建议”，最多 10 张）】：',
    '   - 【一个方案一张卡（2.2 改，最重要）】：对方回复里每一个它自己列出来的方案、做法或备选，都单独出 1 张卡，按对方给的顺序排。不准把对方的几个方案合成一张，也不准因为“和用户需求不对路”就删掉。和用户需求不对路的方案照样出卡，在 solvesWhich 里直说“和你说的「……」不对路”。同一个方案换了种说法不算两个方案。',
    '   - 对方主推的那个方案 sourceType 写 "ai"、id 写 "ver_ai"、badgeLabel 写 "对方主推"；对方的其他方案 sourceType 写 "alternative"、id 依次写 "ver_alt_1"、"ver_alt_2"……、badgeLabel 写 "对方方案 2"、"对方方案 3"……（按对方原来的编号）。',
    '   - 对方这一轮根本没给做法时（例如把用户的话原样退回、只有客套、只问了问题、回复为空或答非所问），productVersions 填 []，不出任何卡；oneLineConclusion 直接说清“对方这轮没给做法”以及为什么；decisionOptions[0] 写下一步怎么让对方真正回答。不准把“原样退回”“没回答”本身包装成一种做法。',
    '   - 对方只是复述它的理解、等用户确认时：这不是做法对比，最多出 1 张卡说明“它理解成了什么”，重点放在 needCheck 里它理解得对不对。',
    '   - 【软件卡：本软件站在“用户需求真正落地”的角度审对方的方案，有更好的就出卡，最多 3 张，sourceType 写 "tool"，id 依次写 "ver_tool_1"、"ver_tool_2"……（2.2 改）】：',
    '     * 先想清楚：用户不是程序员，说法常常不完整、不具体。要从用户原话和纠正里推出他真正想落地的结果，再拿这个结果去审对方每一个方案，不准偷懒。',
    '     * 软件改进版：对方某个方案改一改就能明显更好落地（补上用户真正需要、方案却漏掉的；去掉用户不需要的），就出 1 张卡：badgeLabel 写 "软件改进版"，improvesId 填被改进那张卡的 id，四行写改完以后的样子，solvesWhich 引用用户原话说清比原方案多解决了什么。',
    '     * 软件新方案：有比对方所有方案都更好落地的全新做法，就出 1 张卡：badgeLabel 写 "软件新方案"，improvesId 填 ""，四行写清这个做法。',
    '     * 有就出，没有就不出：不准为了显得积极而硬凑，也不准机械地给每个方案都出一张改进版；只是换个说法、改动很小的不算改进。',
    '     * 对方的卡（ai / alternative）improvesId 一律填 ""。',
    '     * 不管出不出，都要在 comparison.toolSuggestionNote 里写 1 句：出了就说出了几张、各比原来强在哪；没出就说你想过什么、为什么觉得对方的方案已经够了。',
    '   - 每个版本必填 9 个字段：id、sourceType（"ai"|"alternative"|"tool"）、badgeLabel（4–10 字标签）、headline（不超过 18 字短标题）、improvesId（见上），以及下面 4 行（卡片上显示的就是这 4 行，不要另写画面描述或关键区别）：',
    '     * youGet「你拿到手的」：1 句，写一个具体的东西（文档、页面上的一个按钮、一条提醒、一段话……），不准写画面感受或抽象说法。',
    '     * solvesWhich「解决你哪件麻烦」：1 句，尽量引用用户原话（用「」括起来）；用户没说过的麻烦不准编。',
    '     * youDo「你要做的事」：1 句，用户自己得动手做什么、多做几步。',
    '     * cost「代价 / 还解决不了的」：1 句，选这版要付出什么、哪件事还是没解决。',
    '   - 【所有版本必须回答同一个问题（2.2 新增）】：先认定用户这一轮最在意的那 1 件事（以顶部已确认需求为准；没确认就以用户最近的原话为准），所有卡片都是“这件事的不同做法”。如果对方回复或用户聊天里混着两件事（比如一件是做某个文件，另一件是改工具本身），只针对用户最在意的那件出卡，另一件不准混进来出卡。',
    '   - 严禁用工具自己起的名字（例如“复核卡”“小样”“锚点”），一律用用户听得懂的日常说法。',
    '3. 【unconfirmedPremiseNote（待定前提提醒） & recommendedVersionId & 现阶段情况说明】：',
    '   - 如果顶部需求还没确认，或者目前说法里还藏着没拍板的前提（例如“要不要做成某种具体形态还没定”），unconfirmedPremiseNote 必须用 1 句大白话明确指出哪件事还没拍板；oneLineConclusion 和 decisionOptions[0] 绝不能把未确认的前提写成“你已经选好的事”。如果需求均已确认且没有未定前提，unconfirmedPremiseNote 填空字符串 ""。',
    '   - recommendedVersionId 必须填 productVersions 里最符合用户真需求、最值得默认照着做的那 1 个版本的 id（可以是对方的任何一个方案，也可以是某张软件卡；没有卡片时填空字符串 ""）。',
    '   - verdictLabel：用 6–14 个日常汉字概括当前处于什么情况（例如 "方向对了，还差真实案例"、"都锁在旧前提里，建议跳出试小样"），严禁用四个字或八个字的半文言缩写。',
    '   - oneLineConclusion：定位是「现阶段这件事到底是怎么回事」。不要在 oneLineConclusion 里直接写下一步动作命令（动作命令留给下面的 decisionOptions[0] 写），而是用 2–3 句大白话把目前情况讲清楚，让没看前面记录的人一眼读懂：① 对面 AI 这一轮实际上交出了什么形式的东西；② 对照你原本真正想要的东西和后期纠偏，现在哪里已经对齐、哪里卡在未定前提里；③ 现在正要说明清楚或解决什么问题。',
    '4. 【回复方向（decisionOptions 1–4 项，用户点选，2.2 改）】：',
    '   - 根据对方这一轮实际回答了什么，列出用户接下来真正可以走的几个回复方向。不同方向 = 对方下一步要做的事明显不同，例如：认可后先试一小段 / 先纠正它加进来的东西 / 让它重新回答 / 先确认你的需求变没变 / 换另一版做法。',
    '   - 只列这一轮真正说得通的方向；只有一个合理方向就只给 1 项。不准为了让用户有得选而硬凑方向。',
    '   - 有卡片时（productVersions 不为空），页面不显示回复方向，回复按用户选的卡片写：decisionOptions 只写 1 项，4 个字段各 1 句短话，不要展开。只有没卡片时才按上面列多个方向。',
    '   - 例外：只要 needCheck.addedNotFromUser 不为空（对方加了用户没说过的东西），“先问清它加的这些、用户没要的去掉”就是一个真实方向，必须列出来（它是不是推荐方向，按实际判断），因为用户做这个工具就是为了防 AI 自己加东西。',
    '   - 工具最推荐的方向放第 1 项：id 写 "opt_1"，isRecommended 设为 true，recommendedOptionId 设为 "opt_1"，且与 recommendedVersionId 对齐；其他项 id 依次写 "opt_2"、"opt_3"……，isRecommended 设为 false。',
    '   - 每项写清 4 个极短大白话字段：title（方向名，不超过 12 个字，例如“认可，先试一段”）、whatYouDoNext（选这个方向，让对方下一步做什么，1 句话）、tradeoff（选它要注意的 1 件事）、commandFocus（发给对方 AI 时钉死的重点）。',
    '4b. 【对方有没有先给方案对比（2.2 新增，只对大事；小事跳过这一条）】：用户要的是对方先把所有可行方案摆出来对比（每个写清用什么做、用户拿到的东西长什么样、平时怎么用、相比之下的好处和坏处），用户选定再做。如果对方只给了一种做法、没说用什么做（Skill、脚本、网页、现成软件等），或者没等用户选就已经动手做了，必须在 oneLineConclusion 里直说（例如“它已经写了一个脚本，但没先列出还有哪些做法，也没问你要用什么做”），推荐的回复方向是让对方先补齐方案对比；每张卡的 youGet 要写明这个方案是用什么做的。',
    NEED_CHECK_RULE,
    COMPARISON_RULE,
    LANDING_CHECK_RULE,
    '5. 【去重：同一件事只写一次（2.2 新增，非常重要）】：',
    '   - 每件事只写在最合适的一个地方：现阶段情况写 oneLineConclusion；没拍板的事写 unconfirmedPremiseNote；每个方案的四行写在卡片上；差别写在 comparison；不是用户说的东西写在 needCheck.addedNotFromUser。别的地方不准再复述一遍。',
    '   - 去重不等于删信息，下面这些必须保留、而且要写具体：① 用户每一次纠正或改口（在 oneLineConclusion 或 keyIssues 里引用用户原话，说清从什么改成了什么）；② 对方 AI 说法里站不住、或和用户原话对不上的地方；③ 不是用户说的、被加进来的东西；④ 还没拍板的前提。',
    '   - keyIssues：只写上面结论和卡片里都没写到的要紧问题，没有就 []。suggestionBreakdowns：只写你对对方说法“修改”或“否掉”的判断（verdict 只用 修改/否掉），对方说得对、卡片已经写清的不要再拆一遍，没有就 []。userBlindSpotNote：只写别处没写过的盲区，没有就 ""。',
    '5b. 【折叠依据（keyIssues + suggestionBreakdowns + userBlindSpotNote） & 禁用空词】：',
    '   - 这些内容会默认折叠起来备查：keyIssues 写 0–3 条真正卡住落地的核心问题（没有就 []），suggestionBreakdowns 写最多 3 条主线建议，userBlindSpotNote 写 0–1 句盲区提醒（没有就 ""）；严禁跨块车轱辘复述同一句话。',
    '   - 严禁出现以下空词：' + FORBIDDEN_BUZZWORDS.join('、') + '。',
    customRulesText,
    '用户写的大概想法：',
    effectiveRoughGoal || '（未单独写，从他问过的话、后续聊天和回复里反推他真正想要什么）',
    '',
    `用户当前顶部需求基准 ${anchorConfirmNote}：`,
    formatAnchorBlock(task?.anchor),
    '',
    '【时间线：用户在 APP 里说过、选过、确认过的一切（越往下越新）】',
    buildUserTimeline(task, untilIso),
    levelOverride ? `【用户指定轻重】这件事是${levelOverride === '轻' ? '小事（轻）' : '大事（重）'}，checklist.level 必须照此填写。` : '',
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
    'AI_REPLY>>>',
    '',
    '【APP 先替你查到的删改操作（程序从对方工作记录里找的，请逐条判断）】',
    actionScanText || '（回复里没有提到对方的工作记录，查不了它实际做过什么，只能看它嘴上说的）'
  ]
    .filter((line) => line !== undefined)
    .join('\n');
}

function formatChecklistForReply(checklist, { levelOverride = '', decisions = [], chatsAfter = [] } = {}) {
  if (!checklist || typeof checklist !== 'object') return '';
  const reds = (Array.isArray(checklist.redLights) ? checklist.redLights : []).filter((r) => r && r.hit);
  const level = ['轻', '重'].includes(levelOverride) ? levelOverride : checklist.level;
  const ask = checklist.askUser && typeof checklist.askUser === 'object' ? checklist.askUser.question : checklist.askUser;
  const answered = decisions.length > 0;
  return [
    '【落地检查结果（v6）：回复里只追最要紧的 1–2 件，先处理亮了的红灯，红灯都没亮再推当前闸门】',
    `- 轻重：${level === '轻' ? '小事（不要求对方列所有方案，直接做并拿出能核对的结果）' : '大事'}${['轻', '重'].includes(levelOverride) ? '（用户手动指定）' : ''}`,
    reds.length > 0 ? reds.map((r) => `- 红灯 ${r.id}：${r.what}`).join('\n') : '- 红灯：都没亮',
    checklist.gate ? `- 当前闸门：${checklist.gate.current}（${checklist.gate.why || ''}）` : '',
    ask && !answered ? `- 这一轮需要用户拍板的问题（用户还没回答，不准在回复里替用户回答）：${ask}` : '',
    answered ? `- 用户刚在拍板卡里回答了（必须照这个写，这就是用户的决定）：\n${decisions.map((d) => `  · ${d.question ? `问：${d.question} ` : ''}答：${[d.answer === 'yes' ? '对' : d.answer === 'no' ? '不对' : '', d.note].filter(Boolean).join('，')}`).join('\n')}` : '',
    chatsAfter.length > 0 ? `- 这一轮分析之后，用户在底部聊天里又说了（算用户最新的话）：\n${chatsAfter.map((c) => `  · ${c}`).join('\n')}` : ''
  ].filter(Boolean).join('\n');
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
  chosenVersions = [],
  userPickedCard = true,
  customRequirement = '',
  fileContext = null,
  settings = {}
}) {
  const effectiveAnchor = confirmedAnchor || task?.anchor;
  const effectiveAnchorConfirmed = Boolean(confirmedAnchor) || Boolean(task?.anchorConfirmed);
  const anchorSection = formatAnchorBlock(effectiveAnchor);
  const auditResult = audit?.result || {};
  const aiSource = audit?.aiSource || '对方 AI';
  const fileSection = formatFileContextSection(fileContext);

  const hasChosenVersion = Boolean(chosenVersion && typeof chosenVersion === 'object' && chosenVersion.headline);
  const selectedText = Array.isArray(selectedOptions) && selectedOptions.length > 0
    ? selectedOptions
        .map((opt, idx) => {
          if (typeof opt === 'string') return `${idx + 1}. ${opt}`;
          const nextStep = opt.whatYouDoNext || opt.whatUserGets || '';
          const tradeoff = opt.tradeoff || '';
          const focus = opt.commandFocus || opt.howToCommandAi || '';
          return [
            `${idx + 1}. 方向：${opt.title || ''}${opt.isRecommended === false ? '（用户没选工具推荐的方向，自己改选了这个，完全按这个方向写，不要拉回推荐方向）' : ''}`,
            nextStep ? `   下一步做法：${nextStep}` : '',
            tradeoff ? `   取舍：${tradeoff}` : '',
            focus ? `   指挥重点：${focus}` : ''
          ]
            .filter(Boolean)
            .join('\n');
        })
        .join('\n')
    : (hasChosenVersion
      ? '（这一轮没有单独的回复方向：完全按下面用户选中的产品样子/方案来写，用户选了几个就让对方做几个）'
      : '（用户未点选预设选项，直接按最新确认的需求和补充要求来写）');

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

  const extraChosen = (Array.isArray(chosenVersions) ? chosenVersions : [])
    .filter((v) => v && typeof v === 'object' && v.headline && v.id !== chosenVersion?.id);
  const multiChosenSection = extraChosen.length > 0
    ? [
        '',
        '【用户同时多选了几个方案（2.2）】：除了上面这版，用户还选了下面这些，回复里要让对方把用户选的这几个方案都做到；如果它们之间有冲突，用户已经被提醒过并决定继续，回复里让对方在冲突的地方先问用户怎么取舍，不准自己替用户定：',
        ...extraChosen.map((v) => `- ${v.badgeLabel || ''} — ${v.headline}${v.youGet ? `（用户拿到手的：${v.youGet}）` : ''}${v.sourceType === 'tool' ? (v.improvesId ? '（本软件的改进版：说清在对方方案上改了哪里）' : '（本软件提的新方案）') : ''}`)
      ].join('\n')
    : '';
  const switchedFromRec = Boolean(
    hasChosenVersion &&
    auditResult.recommendedVersionId &&
    chosenVersion.id &&
    chosenVersion.id !== auditResult.recommendedVersionId
  );
  const chosenVersionSection = hasChosenVersion
    ? [
        '',
        userPickedCard
          ? '用户最终点选的产品样子（必须以此为准）：'
          : '工具默认推荐的产品样子（注意：用户没有主动点选，这只是工具的推荐，不准在回复里写成“我选定的”）：',
        `- 版本：${chosenVersion.badgeLabel || chosenVersion.sourceType || '已选版本'} — ${chosenVersion.headline}`,
        chosenVersion.sourceType === 'reframe'
          ? '- 特别注意：用户决定跳出原来的前提假设，改用这套新做法来落地真实需要，请直接按新方向指挥对方 AI，不再沿用旧前提。'
          : chosenVersion.sourceType === 'tool'
            ? (chosenVersion.improvesId
              ? '- 特别注意：这是本软件对对方某个方案的改进版，不是对方原话；回复里要说清在对方方案上改了哪里、为什么改，让对方按改进后的样子做。'
              : '- 特别注意：这是本软件提的新方案，不是对方原来的方案；回复里要把这个做法讲清楚，让对方照这个做。')
            : '',
        chosenVersion.whatItLooksLike ? `- 做出来的样子：${chosenVersion.whatItLooksLike}` : '',
        chosenVersion.youGet ? `- 用户拿到手的：${chosenVersion.youGet}` : '',
        chosenVersion.cost ? `- 用户已接受的代价：${chosenVersion.cost}` : '',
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
    '5b. 【没选定具体方案前，先要方案对比（2.2 新增）】：如果对方还没把所有可行方案摆出来对比过，或者用户还没选定用哪个方案、用什么做，replyToAi 里必须照这个意思要求对方（可以换成自然的说法，但四样都要问到）：「' + ASK_ALL_OPTIONS_TEXT + '」只有用户主动点选了某张卡（上面写着“用户最终点选的”），才按那张卡让对方做；卡上没写清用什么做的，让对方先说清用什么做、做出来什么样，等用户确认再动手。用户这一轮一张卡都没点：先追亮了的红灯；方案以时间线里用户以前已经选定的为准，不准回头让对方重新列方案；只有用户从来没选过方案、而且这是大事时，才要方案对比。不准替用户拍板说“我选定了”。小事（看落地检查里的轻重）不要求方案对比，直接让对方做并拿出能核对的结果。',
    NO_SMUGGLING_RULE,
    effectiveAnchorConfirmed
      ? ''
      : '6. 注意：下面的需求用户还没确认过，只是草稿。replyToAi 里不准把它写成“我已经定好要做……”，只写用户原话能支持的部分；拿不准的地方让对方先问用户，不准对方自己定。',
    customRulesText,
    '用户最新确认的需求（最终以此为准）：',
    anchorSection,
    fileSection,
    auditResult.oneLineConclusion ? `上一步分析对这一轮的结论：${auditResult.oneLineConclusion}` : '',
    formatChecklistForReply(auditResult.checklist, {
      levelOverride: task?.levelOverride || '',
      decisions: (Array.isArray(task?.decisions) ? task.decisions : []).filter((d) => d.auditId === audit?.id),
      chatsAfter: (Array.isArray(task?.chatMessages) ? task.chatMessages : [])
        .filter((c) => audit?.createdAt && String(c.createdAt || '') > String(audit.createdAt))
        .map((c) => c.userMessage)
    }),
    '',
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
    multiChosenSection,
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
          (v) => `- ${v.badgeLabel}（${v.headline || ''}）：${v.whatItLooksLike || v.youGet || ''}`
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
      : null;
  const recVer = previewVersions.find((v) => v.id === latestAudit?.result?.recommendedVersionId) || null;
  const pickedByUser = Boolean(chosenVer) && latestReply?.userPickedCard !== false;
  const chosenLabel = chosenVer?.headline && pickedByUser
    ? `用户选了：${chosenVer.badgeLabel || chosenVer.sourceType || '该版本'} — ${chosenVer.headline}`
    : recVer?.headline
      ? `用户还没选方案（工具推荐的是：${recVer.badgeLabel || ''} — ${recVer.headline}，这不等于用户选了）`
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
    '5. 如果用户这句话说明用户要的东西和顶部需求不一样了（或顶部需求里有用户没说过的东西），在回复最后用 1 句话提醒：“这和顶部记的需求不一样，要更新的话点顶部的「不对，改一下」。”别自己默认已经换了。',
    customRulesText,
    `当前任务：${task?.title || '未命名任务'}（需求状态：${anchorStatus}）`,
    (() => {
      const ask = latestAudit?.result?.checklist?.askUser;
      const q = ask && typeof ask === 'object' ? ask.question : ask;
      return q ? `最新一轮落地检查正在等用户拍板：${q}。如果用户这句话是在回答它，就明确复述用户的决定，并提醒用户：这个回答写回复时会被用上。` : '';
    })(),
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
      ? `此前选定的目标产品样子：${chosenVer.badgeLabel || ''} — ${chosenVer.headline}（${chosenVer.whatItLooksLike || chosenVer.youGet || ''}）`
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
