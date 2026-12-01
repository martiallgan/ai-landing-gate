import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStore } from '../src/store.js';
import {
  buildGatePrompt,
  buildPreviewPrompt,
  buildAuditPrompt,
  buildReplyCommandPrompt,
  buildTaskChatPrompt,
  buildVerifyPrompt,
  buildVerifyReplyPrompt
} from '../src/prompts.js';
import { buildCodexExecArgs } from '../src/llm/codexRunner.js';
import { createApp } from '../src/server.js';
import {
  extractLocalPaths,
  loadLocalFileContext,
  isSensitivePath
} from '../src/fileContext.js';

const PROJECT_ROOT = path.resolve(import.meta.dirname, '..');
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

function assertStrictSchemaNode(node, loc) {
  if (!node || typeof node !== 'object') return;
  if (node.type === 'object') {
    assert.equal(
      node.additionalProperties,
      false,
      `${loc} 必须设置 additionalProperties: false`
    );
    const propKeys = Object.keys(node.properties || {}).sort();
    const reqKeys = [...(node.required || [])].sort();
    assert.deepEqual(reqKeys, propKeys, `${loc} 的 required 必须覆盖所有 properties`);
    for (const [k, child] of Object.entries(node.properties || {})) {
      assertStrictSchemaNode(child, `${loc}.${k}`);
    }
  }
  if (node.type === 'array' && node.items) {
    assertStrictSchemaNode(node.items, `${loc}[]`);
  }
}

test('六份 JSON Schema 符合严格结构化输出规范', () => {
  for (const name of [
    'gate.schema.json',
    'preview.schema.json',
    'audit.schema.json',
    'reply.schema.json',
    'chat.schema.json',
    'verify.schema.json'
  ]) {
    const schemaPath = path.join(PROJECT_ROOT, 'schemas', name);
    const schema = JSON.parse(fs.readFileSync(schemaPath, 'utf8'));
    assertStrictSchemaNode(schema, name);
  }
});

test('提示词与界面文件不包含禁用空词', () => {
  const filesToCheck = [
    path.join(PROJECT_ROOT, 'public', 'index.html'),
    path.join(PROJECT_ROOT, 'public', 'app.js'),
    path.join(PROJECT_ROOT, 'README.md')
  ];
  for (const file of filesToCheck) {
    const text = fs.readFileSync(file, 'utf8');
    for (const word of FORBIDDEN_BUZZWORDS) {
      assert.equal(
        text.includes(word),
        false,
        `${path.basename(file)} 不应包含禁用空词「${word}」`
      );
    }
  }
});

test('buildCodexExecArgs 正确隔离全局配置并保留代理参数与截图参数', () => {
  const args = buildCodexExecArgs({
    emptyCwd: '/tmp/empty',
    schemaPath: '/tmp/schema.json',
    outPath: '/tmp/out.json',
    imagePaths: ['/tmp/shot1.png'],
    settings: {
      model: 'gpt-6.2-astra',
      reasoningEffort: 'low',
      serviceTier: 'priority'
    }
  });
  assert.ok(args.includes('--ignore-user-config'));
  assert.ok(args.includes('--ignore-rules'));
  assert.ok(args.includes('features.respect_system_proxy=true'));
  assert.ok(args.includes('model="gpt-6.2-astra"'));
  assert.ok(args.includes('model_reasoning_effort="low"'));
  assert.ok(args.includes('service_tier="priority"'));
  const imgIdx = args.indexOf('-i');
  assert.ok(imgIdx !== -1 && args[imgIdx + 1] === '/tmp/shot1.png');
});

test('store 需求确认状态、妥协更新及旧数据兼容持久化正常', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-store-'));
  try {
    const store1 = createStore({
      dataDir: tmpDir,
      codexDefaults: { model: 'gpt-test', serviceTier: 'priority' }
    });
    const created = store1.createTask({ title: '测试接口优化' });
    assert.equal(created.anchorConfirmed, false);

    const confirmed = store1.confirmAnchor(created.id, {
      anchor: {
        realGoal: '降低首页延迟',
        doneCriteria: '打开首页 1 秒内出列表',
        hardBoundaries: ['不删原有缓存']
      },
      confirmed: true
    });
    assert.equal(confirmed.anchorConfirmed, true);
    assert.ok(confirmed.anchorConfirmedAt);

    const { audit } = store1.appendAuditRound(created.id, {
      aiSource: 'ChatGPT',
      promptSent: '查慢原因',
      aiReply: '把缓存全删掉重写架构',
      durationMs: 900,
      result: {
        verdict: 'deliverable_theater',
        verdictLabel: '只做表面成果',
        oneLineConclusion: '绕开定位直接让重写，先停下并只测耗时',
        recommendedOptionId: 'opt_1',
        decisionOptions: [
          {
            id: 'opt_1',
            title: '先只做耗时定位',
            isRecommended: true,
            whatYouDoNext: '先拿到每步耗时毫秒数，再决定改哪处',
            tradeoff: '最稳不崩线上，只是晚一点才动代码',
            commandFocus: '要求只给只读测量命令'
          }
        ],
        keyIssues: [
          {
            issue: '没查慢在哪一步就写完整重构方案文档',
            whyItMatters: '不知道瓶颈在哪，重写可能白干还弄崩线上',
            fixDirection: '先只测各步耗时'
          }
        ],
        suggestionBreakdowns: [
          {
            suggestion: '重写缓存架构',
            plainMeaning: '让你把现在跑着的缓存全推掉重搭一套',
            verdict: '否掉',
            reason: '还没定位瓶颈前动主架构风险太高'
          }
        ],
        userBlindSpotNote: ''
      }
    });

    const replySaved = store1.appendAuditReply(created.id, audit.id, {
      selectedOptions: [{ id: 'opt_1', title: '先只做耗时定位' }],
      customRequirement: '明天中午交',
      updatedAnchor: {
        realGoal: '先定位首页慢在哪一步，允许先加一条日志',
        doneCriteria: '拿到每步毫秒数',
        hardBoundaries: ['不删原有缓存', '只加日志不改查询逻辑']
      },
      durationMs: 400,
      result: {
        commandStrategy: '按妥协后允许加日志的新需求指挥它',
        replyToAi: '别写重构方案。按我新定下的要求：只加一句耗时日志，拿到各步骤毫秒数再说。',
        whyThisWorks: ['否掉了重构文档', '用最新允许加日志的需求发指令'],
        whatToCheckNext: ['看给的代码是不是只加了日志']
      }
    });

    const store2 = createStore({ dataDir: tmpDir });
    const reloaded = store2.getTask(created.id);
    assert.equal(reloaded.anchor.realGoal, '先定位首页慢在哪一步，允许先加一条日志');
    assert.equal(reloaded.audits[0].replies[0].confirmedAnchor.hardBoundaries.length, 2);
    assert.equal(replySaved.audit.replies.length, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('prompts 在未确认前分两步（先出猜测选项，再提出需求），确认后按最新需求写一条', () => {
  const guessPrompt = buildGatePrompt({
    task: {
      anchorConfirmed: false,
      anchor: { realGoal: '', doneCriteria: '', hardBoundaries: [] },
      intakeHistory: []
    },
    stage: 'guess_options',
    userInput: '对面 AI 让我重写整个数据库，我觉得太乱了想整理问题清单',
    settings: { strictness: 'strict' }
  });
  assert.match(guessPrompt, /第 1 步/);
  assert.match(guessPrompt, /禁止分析对面 AI 的任何建议/);
  assert.match(guessPrompt, /禁止举例子解释/);
  assert.match(guessPrompt, /promptForAi 必须为空字符串/);

  const proposePrompt = buildGatePrompt({
    task: {
      anchorConfirmed: false,
      anchor: { realGoal: '', doneCriteria: '', hardBoundaries: [] },
      intakeHistory: []
    },
    stage: 'propose_need',
    userInput: '问题 1：我选：「只找出先改哪一条」'
  });
  assert.match(proposePrompt, /第 2 步/);
  assert.match(proposePrompt, /正式提出他的需求/);
  assert.match(proposePrompt, /promptForAi 依然必须为空字符串/);

  const draftPrompt = buildGatePrompt({
    task: {
      anchorConfirmed: true,
      anchor: {
        realGoal: '找出先改哪条问题',
        doneCriteria: '只选 1 条并给出原话出处',
        hardBoundaries: ['不删现有记录']
      },
      intakeHistory: []
    },
    mode: 'draft_prompt',
    userInput: ''
  });
  assert.match(draftPrompt, /唯一一条/);
  assert.match(draftPrompt, /找出先改哪条问题/);

  const quickFirstPrompt = buildGatePrompt({
    task: {
      anchorConfirmed: false,
      anchor: { realGoal: '', doneCriteria: '', hardBoundaries: [] },
      intakeHistory: []
    },
    mode: 'quick_first_prompt',
    userInput: '我想把周报工具的分析结果改短一点'
  });
  assert.match(quickFirstPrompt, /唯一一条/);
  assert.match(quickFirstPrompt, /我想把周报工具的分析结果改短一点/);

  const previewPrompt = buildPreviewPrompt({
    task: { anchor: { realGoal: '', doneCriteria: '', hardBoundaries: [] } },
    roughGoal: '我想把周报分析结果改得一眼就能看懂先改哪条',
    promptSent: '帮我改周报工具',
    aiReply: '把风险折叠进详情',
    aiSource: 'ChatGPT'
  });
  assert.match(previewPrompt, /第 1 步：只对比产品样子/);
  assert.match(previewPrompt, /productVersions/);
  assert.match(previewPrompt, /alternative/);

  const auditPrompt = buildAuditPrompt({
    task: {
      anchorConfirmed: false,
      anchor: {
        realGoal: '找出先改哪条问题',
        doneCriteria: '只选 1 条并给出原话出处',
        hardBoundaries: ['不删现有记录']
      }
    },
    roughGoal: '把风险留在首改项旁边',
    chosenSide: 'alternative',
    chosenVersion: {
      id: 'ver_alt_1',
      sourceType: 'alternative',
      badgeLabel: '备选：折叠抽屉版',
      headline: '首改项旁带抽屉按钮',
      whatItLooksLike: '首改项常显，其余风险可一键展开',
      keyDifference: '既不遮挡首改项又随时可看'
    },
    productPreview: {
      productVersions: [
        {
          id: 'ver_ai',
          sourceType: 'ai',
          badgeLabel: 'AI 主推做法',
          headline: '折叠风险版',
          whatItLooksLike: '风险藏在详情里',
          keyDifference: '不点开看不见风险'
        },
        {
          id: 'ver_user',
          sourceType: 'user',
          badgeLabel: '按你的需要',
          headline: '风险常显版',
          whatItLooksLike: '首改项旁直接露风险',
          keyDifference: '风险常显不藏着'
        },
        {
          id: 'ver_alt_1',
          sourceType: 'alternative',
          badgeLabel: '备选：折叠抽屉版',
          headline: '首改项旁带抽屉按钮',
          whatItLooksLike: '首改项常显，其余风险可一键展开',
          keyDifference: '既不遮挡首改项又随时可看'
        }
      ]
    },
    promptSent: '帮我选先改哪条',
    aiReply: '我给你做一套全新的五步流程框架文档！',
    aiSource: 'ChatGPT'
  });
  assert.match(auditPrompt, /productVersions/);
  assert.match(auditPrompt, /1–4 个产品样子/);
  assert.match(auditPrompt, /只输出 1 个版本/);
  assert.match(auditPrompt, /sourceType 为 "reframe"/);
  assert.match(auditPrompt, /严禁硬凑 reframe 卡片/);
  assert.match(auditPrompt, /unconfirmedPremiseNote/);
  assert.match(auditPrompt, /recommendedVersionId/);
  assert.match(auditPrompt, /现阶段这件事到底是怎么回事/);
  assert.match(auditPrompt, /不要在 oneLineConclusion 里直接写下一步动作命令/);
  assert.match(auditPrompt, /recommendedOptionId/);
  assert.match(auditPrompt, /keyIssues/);
  assert.match(auditPrompt, /suggestionBreakdowns/);
  assert.match(auditPrompt, /必须只有 1 项/);
  assert.match(auditPrompt, /用户参考过的版本：备选：折叠抽屉版 — 首改项旁带抽屉按钮/);
  assert.match(auditPrompt, /严禁抠字眼/);
  assert.match(auditPrompt, /严禁把“不读文件”/);

  // 兼容旧版 2 卡预览数据（aiVersion / userVersion）
  const legacyAuditPrompt = buildAuditPrompt({
    task: { anchorConfirmed: false, anchor: { realGoal: '旧版兼容', doneCriteria: '', hardBoundaries: [] } },
    chosenSide: 'user',
    productPreview: {
      aiVersion: { headline: '旧 AI 版', whatItLooksLike: '旧版 AI 描述', keyDifference: '差异1' },
      userVersion: { headline: '旧用户版', whatItLooksLike: '旧版用户描述', keyDifference: '差异2' }
    },
    aiReply: '旧版回复'
  });
  assert.match(legacyAuditPrompt, /照对面 AI 做出来的样子（旧 AI 版）/);
  assert.match(legacyAuditPrompt, /按你的需要做出来的样子（旧用户版）/);

  const replyPrompt = buildReplyCommandPrompt({
    task: { anchor: { realGoal: '旧需求', doneCriteria: '', hardBoundaries: [] } },
    confirmedAnchor: {
      realGoal: '妥协后的新需求：先选出前 2 条高风险问题',
      doneCriteria: '看到 2 条问题及依据',
      hardBoundaries: ['不重整整个清单']
    },
    audit: {
      aiSource: 'ChatGPT',
      promptSent: '帮我选先改哪条',
      aiReply: '给你五步流程框架',
      result: {
        recommendedVersionId: 'ver_user',
        keyIssues: [
          {
            issue: '五步流程框架',
            whyItMatters: '还没按原记录挑具体问题，解决不了眼前选哪条',
            fixDirection: '按原记录挑前 2 条'
          }
        ]
      }
    },
    selectedOptions: [{ id: 'opt_1', title: '按妥协后新需求直接挑 2 条' }],
    chosenVersion: {
      id: 'ver_alt_1',
      sourceType: 'alternative',
      badgeLabel: '折叠详情版',
      headline: '先看一条，其余点开看',
      whatItLooksLike: '开头只摆第一条，其他进详情抽屉',
      keyDifference: '首屏最干净'
    },
    customRequirement: '只要大白话'
  });
  assert.match(replyPrompt, /妥协后的新需求：先选出前 2 条高风险问题/);
  assert.match(replyPrompt, /五步流程框架/);
  assert.match(replyPrompt, /用户最终点选的产品样子（必须以此为准）/);
  assert.match(replyPrompt, /折叠详情版 — 先看一条，其余点开看/);
  assert.match(replyPrompt, /用户没有选默认首推，而是改选了上面这版产品样子/);

  const legacyReplyPrompt = buildReplyCommandPrompt({
    task: { anchor: { realGoal: '旧需求', doneCriteria: '', hardBoundaries: [] } },
    confirmedAnchor: {
      realGoal: '兼容旧格式需求',
      doneCriteria: '看到旧格式被正确带入',
      hardBoundaries: ['不删旧记录']
    },
    audit: {
      aiSource: 'ChatGPT',
      promptSent: '帮我选先改哪条',
      aiReply: '给你旧版框架',
      result: {
        rejectedSurfaceDeliverables: [
          {
            whatAiProposed: '旧版五步框架',
            skippedDirection: '还没按原记录挑具体问题',
            rejectionReason: '表面成果'
          }
        ]
      }
    },
    selectedOptions: [
      {
        id: 'opt_legacy',
        title: '旧版选项',
        whatUserGets: '直接拿到列表',
        howToCommandAi: '要求按旧记录挑 1 条'
      }
    ],
    customRequirement: ''
  });
  assert.match(legacyReplyPrompt, /旧版五步框架/);
  assert.match(legacyReplyPrompt, /直接拿到列表/);
  assert.match(legacyReplyPrompt, /要求按旧记录挑 1 条/);

  const chatPrompt = buildTaskChatPrompt({
    task: {
      title: '梳理故事线',
      anchorConfirmed: true,
      anchor: {
        realGoal: '讲短故事线',
        doneCriteria: '保留因果',
        hardBoundaries: ['不删纠偏']
      },
      audits: [
        {
          aiSource: 'ChatGPT',
          aiReply: '给你总结',
          result: {
            oneLineConclusion: '按你的版做',
            recommendedVersionId: 'ver_user',
            productVersions: [
              { id: 'ver_ai', sourceType: 'ai', badgeLabel: 'AI 主推', headline: '对面版', whatItLooksLike: '只给总结不留依据', keyDifference: '短但缺依据' },
              { id: 'ver_user', sourceType: 'user', badgeLabel: '按你需要', headline: '你的版', whatItLooksLike: '每条纠偏都留依据', keyDifference: '可追溯' }
            ],
            decisionOptions: [{ id: 'opt_1', title: '保留依据' }]
          }
        }
      ],
      chatMessages: [{ userMessage: '先看哪段', assistantReply: '先看 T75' }]
    },
    message: '接下来怎么改'
  });
  assert.match(chatPrompt, /讲短故事线/);
  assert.match(chatPrompt, /各版本产品样子对比/);
  assert.match(chatPrompt, /每条纠偏都留依据/);
  assert.match(chatPrompt, /用户选了：按你需要 — 你的版/);
  assert.match(chatPrompt, /先看 T75/);
  assert.match(chatPrompt, /接下来怎么改/);

  const legacyChatPrompt = buildTaskChatPrompt({
    task: {
      title: '旧版兼容聊天',
      anchorConfirmed: false,
      anchor: { realGoal: '旧版产品样子也能带入对话', doneCriteria: '', hardBoundaries: [] },
      latestPreview: {
        result: {
          aiVersion: { headline: '旧AI版', whatItLooksLike: '旧AI描述', keyDifference: 'A' },
          userVersion: { headline: '旧用户版', whatItLooksLike: '旧用户描述', keyDifference: 'B' }
        }
      }
    },
    message: '看旧版'
  });
  assert.match(legacyChatPrompt, /旧用户描述/);

  const verifyPrompt = buildVerifyPrompt({
    task: {
      title: '团队周报首页',
      draftInput: '打开就看到首改项和重要风险',
      anchor: { realGoal: '第一眼看清先改哪条', doneCriteria: '风险不折叠', hardBoundaries: [] }
    },
    artifactText: '目前打开先看 3 条背景说明，再往下拉才看到首改项。',
    imageCount: 1
  });
  assert.match(verifyPrompt, /附上了 1 张产品实际截图/);
  assert.match(verifyPrompt, /actualProductLook/);
  assert.match(verifyPrompt, /hasBetterAlternative/);

  const verifyReplyPrompt = buildVerifyReplyPrompt({
    task: {
      anchor: { realGoal: '第一眼看清先改哪条', doneCriteria: '风险不折叠', hardBoundaries: [] },
      audits: [{ aiSource: 'ChatGPT' }]
    },
    verification: {
      result: { actualProductLook: '打开先是 3 条背景说明，首改项被挤到底下。' }
    },
    selectedImprovements: [{ id: 'imp_1', title: '把首改项提到最上', why: '首屏看不到', howToFix: '删掉开头背景说明' }],
    selectedAlternatives: [],
    customNote: '保留底部风险提示'
  });
  assert.match(verifyReplyPrompt, /把首改项提到最上/);
  assert.match(verifyReplyPrompt, /保留底部风险提示/);
});

test('fileContext 正确识别中文路径、读取目录并严格跳过敏感病历文件', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-filectx-'));
  try {
    const dir = path.join(tmpRoot, '中文目录测试');
    fs.mkdirSync(dir, { recursive: true });
    const mdFile = path.join(dir, '说明.md');
    const dsFile = path.join(dir, '.DS_Store');
    const emrFile = path.join(dir, 'patients_test.jsonl');
    fs.writeFileSync(mdFile, '# 核心问题\n需要让 AI 读这个文件直接推进', 'utf8');
    fs.writeFileSync(dsFile, 'binary', 'utf8');
    fs.writeFileSync(emrFile, '{"secret":1}\n', 'utf8');

    const extracted = extractLocalPaths([`请读（${dir}），还要看「${mdFile}」。`]);
    assert.equal(extracted.length, 2);
    assert.equal(isSensitivePath('/Users/ma/aa/备份/a.txt'), true);
    assert.equal(isSensitivePath(emrFile), true);
    assert.equal(isSensitivePath(mdFile), false);

    const ctx = loadLocalFileContext([`请看 ${dir}`]);
    assert.equal(ctx.filesRead.length, 1);
    assert.equal(ctx.filesRead[0].path, mdFile);
    assert.ok(ctx.skippedSensitive.includes(emrFile));
    assert.match(ctx.contextText, /需要让 AI 读这个文件直接推进/);
    assert.equal(ctx.contextText.includes('secret'), false);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('HTTP API v2.1：一步一次出齐多版产品样子（含默认首推） -> 可直接改选其他版写回复 -> 沟通细节', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-api-'));
  let server;
  try {
    const mockRunner = async ({ kind, prompt }) => {
      if (kind === 'gate') {
        if (prompt.includes('只写了一句大概想干嘛')) {
          return {
            durationMs: 140,
            data: {
              taskTitle: '挑出先改哪条问题',
              decision: 'ready',
              decisionHeadline: '写好第一句',
              plainSummary: '写好开场话',
              anchor: {
                realGoal: '挑出先改哪条问题',
                doneCriteria: '',
                hardBoundaries: []
              },
              objections: [],
              clarifyingQuestions: [],
              promptForAi: '帮我先挑出最急的一条，并说明可能改变顺序的风险。',
              antiDriftChecks: ['看是不是只挑了 1 条']
            }
          };
        }
        return {
          durationMs: 180,
          data: {
            taskTitle: '整理问题清单',
            decision: 'ready',
            decisionHeadline: 'ok',
            plainSummary: 'ok',
            anchor: { realGoal: 'x', doneCriteria: '', hardBoundaries: [] },
            objections: [],
            clarifyingQuestions: [],
            promptForAi: '未确认前应被清空',
            antiDriftChecks: []
          }
        };
      }
      if (kind === 'preview') {
        return {
          durationMs: 210,
          data: {
            taskTitle: '周报先改哪一条',
            productVersions: [
              {
                id: 'ver_ai',
                sourceType: 'ai',
                badgeLabel: 'AI 主推做法',
                headline: '把风险收进折叠区',
                whatItLooksLike: '打开只看一条先改建议，所有风险和原因都折叠在下面按钮里。',
                keyDifference: '赶时间不展开就看不见换项风险'
              },
              {
                id: 'ver_user',
                sourceType: 'user',
                badgeLabel: '按你的需要',
                headline: '重要风险留在首改项旁边',
                whatItLooksLike: '打开第一眼看到先改哪一条，旁边直接写明会换项的重要风险。',
                keyDifference: '重要风险直接露在外面，不用再点开找'
              },
              {
                id: 'ver_alt_1',
                sourceType: 'alternative',
                badgeLabel: '备选：高危常显+细节折叠',
                headline: '高风险外露、其余折进抽屉',
                whatItLooksLike: '开头摆出唯一首改项和 1 条会改变顺序的高危风险，其他背景与例子折叠进抽屉。',
                keyDifference: '既保证首屏极简，又不会看漏换项警告'
              }
            ]
          }
        };
      }
      if (kind === 'audit') {
        return {
          durationMs: 310,
          data: {
            taskTitle: '周报先改哪一条',
            recommendedVersionId: 'ver_user',
            unconfirmedPremiseNote: '要不要做成周报工具还没拍板。',
            productVersions: [
              {
                id: 'ver_ai',
                sourceType: 'ai',
                badgeLabel: 'AI 主推做法',
                headline: '把风险收进折叠区',
                whatItLooksLike: '打开只看一条先改建议，所有风险和原因都折叠在下面按钮里。',
                keyDifference: '赶时间不展开就看不见换项风险',
                proposedTitle: '',
                proposedGoal: ''
              },
              {
                id: 'ver_user',
                sourceType: 'user',
                badgeLabel: '按你的需要',
                headline: '重要风险留在首改项旁边',
                whatItLooksLike: '打开第一眼看到先改哪一条，旁边直接写明会换项的重要风险。',
                keyDifference: '重要风险直接露在外面，不用再点开找',
                proposedTitle: '',
                proposedGoal: ''
              },
              {
                id: 'ver_alt_1',
                sourceType: 'alternative',
                badgeLabel: '备选：高危常显+细节折叠',
                headline: '高风险外露、其余折进抽屉',
                whatItLooksLike: '开头摆出唯一首改项和 1 条会改变顺序的高危风险，其他背景与例子折叠进抽屉。',
                keyDifference: '既保证首屏极简，又不会看漏换项警告',
                proposedTitle: '',
                proposedGoal: ''
              }
            ],
            verdict: 'mixed',
            verdictLabel: '可保留主结构，按你要的样子改',
            oneLineConclusion: '按你选的「重要风险留在首改项旁边」直接让对面改出一版即可。',
            recommendedOptionId: 'opt_1',
            decisionOptions: [
              {
                id: 'opt_1',
                title: '让对面按你的产品样子重写一版示例',
                isRecommended: true,
                whatYouDoNext: '保留唯一首改项，要求把会改顺序的重要风险直接列在旁边。',
                tradeoff: '首屏会多出两三行风险提示，但不会看漏。',
                commandFocus: '不要折叠重要风险，只给一条首改项'
              }
            ],
            keyIssues: [
              {
                issue: '对面把风险一起折叠进详情',
                whyItMatters: '赶时间容易漏掉改换顺序的条件',
                fixDirection: '重要风险直接露在首改项旁边'
              }
            ],
            suggestionBreakdowns: [
              {
                suggestion: '开头只放一条首改项',
                plainMeaning: '打开就知道先改哪段',
                verdict: '保留',
                reason: '符合一打开就下手的要求'
              }
            ],
            userBlindSpotNote: ''
          }
        };
      }
      if (kind === 'verify') {
        return {
          durationMs: 190,
          data: {
            verdictLabel: '方向对了，首屏被背景挤下去',
            actualProductLook: '截图与正文里开头堆了三段背景介绍，真正先改哪条要往下滑才看得见。',
            pros: ['重点字号大，看得出想突出先改项'],
            cons: ['开头背景太占地方'],
            improvements: [
              {
                id: 'imp_1',
                title: '把背景介绍挪到下面',
                why: '第一眼就被背景挡住，抓不到先改哪条',
                howToFix: '打开第一行直接放先改项，背景收进折叠区'
              }
            ],
            hasBetterAlternative: true,
            alternativeSummary: '可以直接用两段式卡片代替长列表。',
            alternatives: [
              {
                id: 'alt_1',
                title: '两段式首屏卡片',
                whatItLooksLike: '顶部固定只摆首改项和重要风险两块卡片',
                whyBetter: '不用上下滚动就能看全重点',
                tradeoff: '其余说明都要点开详情才看得到'
              }
            ]
          }
        };
      }
      if (kind === 'verify_reply') {
        return {
          durationMs: 140,
          data: {
            commandStrategy: '按验出的问题直接改首屏排版并切换两段式卡片',
            replyToAi: '目前实测首屏被背景介绍占满了。请改用两段式首屏卡片，打开只放先改项和重要风险，背景收到折叠区里。',
            whyThisWorks: ['直击截图看到的拥挤问题', '直接给出替代版目标形态'],
            whatToCheckNext: ['打开第一屏是不是只看见首改项与风险']
          }
        };
      }
      if (kind === 'chat') {
        return {
          durationMs: 120,
          data: {
            reply: '重要风险直接放在首改项下面紧挨着的那一行，两三句就写完了。'
          }
        };
      }
      return {
        durationMs: 180,
        data: {
          commandStrategy: '让对面按你选定的产品样子重写一版',
          replyToAi: '请按我要的样子重出一版：只留一条先改建议，重要风险直接写在旁边，别折叠。',
          whyThisWorks: ['把风险留在首屏', '去掉多余选项'],
          whatToCheckNext: ['看风险是不是直接露在首改项旁边']
        }
      };
    };

    const app = createApp({
      dataDir: tmpDir,
      runner: mockRunner,
      healthCheck: async () => ({
        ok: true,
        codexBin: 'codex',
        version: 'codex-cli test',
        loginStatus: 'Logged in',
        loggedIn: true
      })
    });

    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', resolve);
    });
    const addr = server.address();
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    const { task } = await fetch(`${baseUrl}/api/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    }).then((r) => r.json());
    assert.equal(task.anchorConfirmed, false);

    // 1. 极简第一句（折叠入口）
    const quickRes = await fetch(`${baseUrl}/api/tasks/${task.id}/gate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'quick_first_prompt',
        userInput: '我想把周报结果改得第一眼就知道先改哪条'
      })
    });
    assert.equal(quickRes.status, 200);
    const quickData = await quickRes.json();
    assert.match(quickData.round.result.promptForAi, /挑出最急的一条/);

    // 2. 一步一次出齐多版产品样子与唯一首推（无需先调 /preview）
    const { task: task2 } = await fetch(`${baseUrl}/api/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    }).then((r) => r.json());

    const auditRes = await fetch(`${baseUrl}/api/tasks/${task2.id}/audit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        aiSource: 'ChatGPT',
        aiReply: '把风险折叠进详情，开头放首改项',
        roughGoal: '第一眼就知道先改哪一条，重要风险别藏起来'
      })
    });
    assert.equal(auditRes.status, 200);
    const auditData = await auditRes.json();
    assert.equal(auditData.task.title, '周报先改哪一条');
    assert.equal(auditData.audit.result.productVersions.length, 3);
    assert.equal(auditData.audit.result.recommendedVersionId, 'ver_user');
    assert.equal(auditData.audit.result.decisionOptions.length, 1);
    assert.equal(auditData.audit.result.recommendedOptionId, 'opt_1');

    // 3. 用户改选第 3 张备选卡片直接生成发给对方 AI 的话
    const switchedVersion = auditData.audit.result.productVersions[2];
    const replyRes = await fetch(
      `${baseUrl}/api/tasks/${task2.id}/audits/${auditData.audit.id}/reply`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          selectedOptions: [auditData.audit.result.decisionOptions[0]],
          chosenVersion: switchedVersion
        })
      }
    );
    assert.equal(replyRes.status, 200);
    const replyData = await replyRes.json();
    assert.equal(replyData.reply.chosenVersion.id, 'ver_alt_1');
    assert.match(replyData.reply.result.replyToAi, /重要风险直接写在旁边/);

    // 5. 下方直接沟通细节
    const emptyChatRes = await fetch(`${baseUrl}/api/tasks/${task2.id}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: '   ' })
    });
    assert.equal(emptyChatRes.status, 400);

    const chatRes = await fetch(`${baseUrl}/api/tasks/${task2.id}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: '重要风险具体放哪最合适？' })
    });
    assert.equal(chatRes.status, 200);
    const chatData = await chatRes.json();
    assert.equal(chatData.task.chatMessages.length, 1);
    assert.match(chatData.turn.assistantReply, /紧挨着/);

    // 5. 验证只有 1 个方案（productVersions 长度为 1）也能正常保存和返回
    const singleApp = createApp({
      dataDir: tmpDir,
      runner: async ({ kind }) => {
        if (kind === 'audit') {
          return {
            durationMs: 110,
            data: {
              taskTitle: '完全一致的单方案测试',
              recommendedVersionId: 'ver_user',
              unconfirmedPremiseNote: '',
              productVersions: [
                {
                  id: 'ver_user',
                  sourceType: 'user',
                  badgeLabel: '一致做法',
                  headline: '按你要求只摆先改项与风险',
                  whatItLooksLike: '打开第一眼只看先改哪条和紧跟的重要风险，没有多余内容。',
                  keyDifference: '对面 AI 已经按你的需要做，无需强拆两版',
                  proposedTitle: '',
                  proposedGoal: ''
                }
              ],
              verdict: 'landing',
              verdictLabel: '已对齐，按这一版做即可',
              oneLineConclusion: '对面 AI 已经照你要的样子给了，直接按这 1 版往下做就行。',
              recommendedOptionId: 'opt_1',
              decisionOptions: [
                {
                  id: 'opt_1',
                  title: '直接按这一版出示例',
                  isRecommended: true,
                  whatYouDoNext: '让它用当前周报示例写出这一版全文。',
                  tradeoff: '无额外折腾。',
                  commandFocus: '按已有结构输出示例'
                }
              ],
              keyIssues: [],
              suggestionBreakdowns: [],
              userBlindSpotNote: ''
            }
          };
        }
        return { durationMs: 80, data: { reply: 'ok' } };
      },
      healthCheck: async () => ({ ok: true, loggedIn: true })
    });
    let singleServer;
    try {
      await new Promise((resolve) => {
        singleServer = singleApp.listen(0, '127.0.0.1', resolve);
      });
      const singleUrl = `http://127.0.0.1:${singleServer.address().port}`;
      const { task: taskSingle } = await fetch(`${singleUrl}/api/tasks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      }).then((r) => r.json());
      const singleAuditRes = await fetch(`${singleUrl}/api/tasks/${taskSingle.id}/audit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ aiReply: '已完全按你要求只给先改项和紧跟风险' })
      });
      assert.equal(singleAuditRes.status, 200);
      const singleAuditData = await singleAuditRes.json();
      assert.equal(singleAuditData.audit.result.productVersions.length, 1);
      assert.equal(singleAuditData.audit.result.recommendedVersionId, 'ver_user');
    } finally {
      if (singleServer) singleServer.close();
    }

    const clearChatRes = await fetch(`${baseUrl}/api/tasks/${task2.id}/chat`, {
      method: 'DELETE'
    });
    assert.equal(clearChatRes.status, 200);
    const clearedData = await clearChatRes.json();
    assert.equal(clearedData.task.chatMessages.length, 0);

    // 6. 底部「成品验证」：支持文字 + base64 截图上传，以及勾选改进项/替代方案生成返工话术
    const oneByOnePng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const verifyRes = await fetch(`${baseUrl}/api/tasks/${task2.id}/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        artifactText: '目前成品顶部有三段背景文字，首改项在下面。',
        images: [{ name: 'sample.png', dataUrl: oneByOnePng }]
      })
    });
    assert.equal(verifyRes.status, 200);
    const verifyData = await verifyRes.json();
    assert.equal(verifyData.verification.imageNames[0], 'sample.png');
    assert.equal(verifyData.verification.result.improvements.length, 1);
    assert.equal(verifyData.verification.result.alternatives.length, 1);

    const verifyReplyRes = await fetch(
      `${baseUrl}/api/tasks/${task2.id}/verifications/${verifyData.verification.id}/reply`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          selectedImprovements: [verifyData.verification.result.improvements[0]],
          selectedAlternatives: [verifyData.verification.result.alternatives[0]],
          customNote: '保留风险红字提醒'
        })
      }
    );
    assert.equal(verifyReplyRes.status, 200);
    const verifyReplyData = await verifyReplyRes.json();
    assert.match(verifyReplyData.reply.result.replyToAi, /两段式首屏卡片/);
    const tmpRunsDir = path.join(tmpDir, '.tmp-runs');
    const leftoverImgs = fs.existsSync(tmpRunsDir)
      ? fs.readdirSync(tmpRunsDir).filter((f) => f.startsWith('verify-img-'))
      : [];
    assert.equal(leftoverImgs.length, 0, '验证结束后临时截图文件应被自动清理');
  } finally {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('跳出假设卡片(reframe)、底部纠偏注入与快照撤回机制', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-reframe-'));
  const prevEnv = process.env.DATA_DIR;
  process.env.DATA_DIR = tmpDir;
  let server;
  try {
    const promptWithChat = buildAuditPrompt({
      task: {
        anchorConfirmed: false,
        anchor: { realGoal: '改团队周报分析', doneCriteria: '', hardBoundaries: [] },
        chatMessages: [
          {
            userMessage: '我其实不是要改周报，我要做的是整理 JSON 聊天记录的故事线工具',
            assistantReply: '明白，改为故事线工具'
          }
        ]
      },
      aiReply: '我给你设计两套周报模板',
      aiSource: 'ChatGPT'
    });
    assert.match(promptWithChat, /用户后续在底部聊天里的补充与纠偏/);
    assert.match(promptWithChat, /整理 JSON 聊天记录的故事线工具/);
    assert.match(promptWithChat, /当前顶部需求尚未经用户确认/);

    const app = createApp({
      runner: async ({ kind }) => {
        if (kind === 'audit') {
          return {
            durationMs: 100,
            data: {
              taskTitle: '跳出周报看通用分析',
              recommendedVersionId: 'ver_reframe',
              unconfirmedPremiseNote: '要不要改“周报”还没拍板，这版先帮你跳出周报来看。',
              productVersions: [
                {
                  id: 'ver_ai',
                  sourceType: 'ai',
                  badgeLabel: 'AI 主推做法',
                  headline: '两版周报模板',
                  whatItLooksLike: '对方给的是周报排版模板，默认假定你确实在改团队周报。',
                  keyDifference: '锁死在周报里',
                  proposedTitle: '',
                  proposedGoal: ''
                },
                {
                  id: 'ver_reframe',
                  sourceType: 'reframe',
                  badgeLabel: '跳出当前假设',
                  headline: '通用分析开头先摆行动与风险',
                  whatItLooksLike: '依据你说的“看完不知先做什么”，打开任意分析第一行先写先做哪件事，紧跟着写会停下来核实的风险。',
                  keyDifference: '原周报假设覆盖不了其他分析；换这版先拿一篇实际材料试 3 行就能验证',
                  proposedTitle: '通用分析首屏先看行动',
                  proposedGoal: '让任意分析结果打开第一眼就知道先做什么，并标出会改变顺序的重要风险。'
                }
              ],
              verdict: 'mixed',
              verdictLabel: '别被周报框死，先看通用小样',
              oneLineConclusion: '对方方案只围绕周报转，而你还没定要不要做周报；先试这版通用开头小样。',
              recommendedOptionId: 'opt_1',
              decisionOptions: [
                {
                  id: 'opt_1',
                  title: '先拿一篇实际分析试跳出周报的小样',
                  isRecommended: true,
                  whatYouDoNext: '让它用你最近看过的一篇分析摆出新开头。',
                  tradeoff: '只先验 3 行开头，不改周报模板。',
                  commandFocus: '不要套周报模板，直接按真实分析改开头'
                }
              ],
              keyIssues: [],
              suggestionBreakdowns: [],
              userBlindSpotNote: ''
            }
          };
        }
        return {
          durationMs: 80,
          data: {
            commandStrategy: '按跳出周报的新方向要求重出小样',
            replyToAi: '别再按周报模板做了。拿我最近看过的一篇普通分析，第一行写先做什么，第二行写会改变顺序的风险。',
            whyThisWorks: ['跳出周报假设'],
            whatToCheckNext: ['看是否不再强套周报']
          }
        };
      },
      healthCheck: async () => ({ ok: true, loggedIn: true })
    });

    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', resolve);
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    const { task } = await fetch(`${baseUrl}/api/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '周报先改哪一条' })
    }).then((r) => r.json());

    const auditData = await fetch(`${baseUrl}/api/tasks/${task.id}/audit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ aiReply: '给你两套周报模板' })
    }).then((r) => r.json());
    assert.equal(auditData.audit.result.productVersions[1].sourceType, 'reframe');
    assert.equal(auditData.task.title, '周报先改哪一条', '仅看卡片不能自动改动顶部任务');

    const reframeCard = auditData.audit.result.productVersions[1];
    const replyRes = await fetch(`${baseUrl}/api/tasks/${task.id}/audits/${auditData.audit.id}/reply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        selectedOptions: [auditData.audit.result.decisionOptions[0]],
        chosenVersion: reframeCard
      })
    });
    assert.equal(replyRes.status, 200);
    const replyJson = await replyRes.json();
    assert.equal(replyJson.reply.chosenVersion.sourceType, 'reframe');

    const confirmRes = await fetch(`${baseUrl}/api/tasks/${task.id}/confirm-anchor`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: reframeCard.proposedTitle,
        anchor: { realGoal: reframeCard.proposedGoal, doneCriteria: '', hardBoundaries: [] },
        confirmed: true,
        saveSnapshot: true
      })
    });
    assert.equal(confirmRes.status, 200);
    const confirmedJson = await confirmRes.json();
    assert.equal(confirmedJson.task.title, '通用分析首屏先看行动');
    assert.equal(confirmedJson.task.previousAnchorSnapshot.title, '周报先改哪一条');

    const revertRes = await fetch(`${baseUrl}/api/tasks/${task.id}/revert-anchor`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    });
    assert.equal(revertRes.status, 200);
    const revertedJson = await revertRes.json();
    assert.equal(revertedJson.task.title, '周报先改哪一条');
    assert.equal(revertedJson.task.previousAnchorSnapshot, null);
  } finally {
    if (prevEnv === undefined) {
      delete process.env.DATA_DIR;
    } else {
      process.env.DATA_DIR = prevEnv;
    }
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
