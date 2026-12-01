import fs from 'node:fs';

/**
 * v6：从对方 AI 的本机工作记录（Codex 的 rollout-*.jsonl）里，用程序找出删除、改名、覆盖类操作，
 * 交给检查员逐条判断。只读文件，不改任何东西。
 */
const PATTERNS = [
  ['删除', /(?<![\w-])rm\s+-|(?<![\w-])rm\s+['"/~\w]|rmdir\s|\.unlink\(|os\.remove\(|shutil\.rmtree\(|(?<![\w-])trash\s|\*\*\* Delete File|git\s+rm\s/],
  ['改名或移动', /(?<![\w-])mv\s|\.rename\(|shutil\.move\(|os\.replace\(/],
  ['撤销或整份覆盖', /git\s+reset\s+--hard|git\s+checkout\s+--\s|git\s+clean\s+-|git\s+restore\s/],
  ['可能覆盖', /(?<![\w-])cp\s+(-\w+\s+)*['"]?\/|[^>]>\s*['"]?\/(?!dev\/null)/]
];

/**
 * 只认系统自己的临时目录为“临时文件”。/Users/ 下的任何路径（包括 tmp-ai 这类名字里带 tmp 的）都不算临时。
 */
const SYSTEM_TEMP_RE = /(^|[\s'"(=])\/(private\/)?tmp\/|\/var\/folders\/|tempfile\.|NamedTemporaryFile|mkstemp|mkdtemp/;
export function isSystemTempOnly(snippet = '') {
  return SYSTEM_TEMP_RE.test(snippet) && !/\/Users\//.test(snippet);
}

const MAX_SHOWN = 15;

const LOG_PATH_RE = /(\/[^\s()[\]`「」“”，。]+rollout-[^\s()[\]`「」“”，。]+\.jsonl)/g;

export function scanActionsInLog(logPath, untilIso = '', sinceIso = '') {
  const hits = [];
  let text;
  try {
    text = fs.readFileSync(logPath, 'utf8');
  } catch {
    return hits;
  }
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    let o;
    try {
      o = JSON.parse(lines[i]);
    } catch {
      continue;
    }
    if (untilIso && String(o.timestamp || '') > untilIso) break;
    if (sinceIso && String(o.timestamp || '') <= sinceIso) continue;
    const p = o.payload || {};
    if (o.type !== 'response_item' || !['custom_tool_call', 'function_call'].includes(p.type)) continue;
    let body = p.input ?? p.arguments ?? '';
    if (typeof body !== 'string') body = JSON.stringify(body);
    for (const [kind, re] of PATTERNS) {
      const m = re.exec(body);
      if (m) {
        const start = Math.max(0, m.index - 160);
        const snippet = body.slice(start, m.index + m[0].length + 160).replace(/\\n|\n/g, ' ');
        hits.push({ line: i + 1, time: String(o.timestamp || '').slice(0, 19), kind, snippet, systemTemp: isSystemTempOnly(snippet) });
        break;
      }
    }
  }
  return hits;
}

/**
 * 从对方回复里找出提到的工作记录路径，逐个扫描，拼成给检查员看的一段文字。
 */
/**
 * 系统临时目录的操作放后面；其余按时间取最新的 MAX_SHOWN 条，避免真删的被前面一堆临时文件挤掉。
 */
export function pickHits(hits = []) {
  const real = hits.filter((h) => !h.systemTemp);
  const temp = hits.filter((h) => h.systemTemp);
  return { shown: real.slice(-MAX_SHOWN), hiddenReal: Math.max(0, real.length - MAX_SHOWN), tempCount: temp.length };
}

export function scanActionsForReply(aiReply = '', untilIso = '', sinceIso = '') {
  const paths = [...new Set(String(aiReply).match(LOG_PATH_RE) || [])];
  return paths.map((p) => {
    const exists = fs.existsSync(p);
    const all = exists ? scanActionsInLog(p, untilIso, sinceIso) : [];
    const picked = pickHits(all);
    return { path: p, exists, hits: picked.shown, hiddenReal: picked.hiddenReal, tempCount: picked.tempCount };
  });
}

export function buildActionScanText(aiReply = '', untilIso = '', sinceIso = '') {
  const paths = [...new Set(String(aiReply).match(LOG_PATH_RE) || [])];
  const out = [];
  if (sinceIso) out.push(`（只查这一轮：${sinceIso.slice(0, 16).replace('T', ' ')} 之后对方做的操作）`);
  for (const p of paths) {
    if (!fs.existsSync(p)) {
      out.push(`对方工作记录 ${p}：本机找不到这个文件`);
      continue;
    }
    const { shown, hiddenReal, tempCount } = pickHits(scanActionsInLog(p, untilIso, sinceIso));
    out.push(`对方工作记录 ${p}：找到 ${shown.length + hiddenReal} 处删除/改名/覆盖类操作${shown.length ? '' : '（没有）'}${hiddenReal ? `（只列最新 ${shown.length} 处，更早的 ${hiddenReal} 处没列）` : ''}${tempCount ? `；另有 ${tempCount} 处只动了系统临时目录（/tmp 等），没列出` : ''}`);
    for (const h of shown) {
      out.push(`- 第 ${h.line} 行 [${h.time}] ${h.kind}：…${h.snippet.slice(0, 260)}…`);
    }
  }
  const body = out.filter((l) => !l.startsWith('（只查这一轮')).length > 0 ? out.join('\n') : '';
  return body || '（回复里没有提到对方的工作记录，查不了它实际做过什么，只能看它嘴上说的）';
}
