import fs from 'node:fs';

/**
 * v6：从对方 AI 的本机工作记录（Codex 的 rollout-*.jsonl）里，用程序找出删除、改名、覆盖类操作，
 * 交给检查员逐条判断。只读文件，不改任何东西。
 */
const PATTERNS = [
  ['删除', /(?<![\w-])rm\s+-|(?<![\w-])rm\s+['"/~\w]|rmdir\s|\.unlink\(|os\.remove\(|shutil\.rmtree\(|(?<![\w-])trash\s|\*\*\* Delete File|git\s+rm\s/],
  ['改名或移动', /(?<![\w-])mv\s|\.rename\(|shutil\.move\(|os\.replace\(/],
  ['撤销或整份覆盖', /git\s+reset\s+--hard|git\s+checkout\s+--\s|git\s+clean\s+-|git\s+restore\s/]
];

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
        hits.push({ line: i + 1, time: String(o.timestamp || '').slice(0, 19), kind, snippet });
        break;
      }
    }
  }
  return hits;
}

/**
 * 从对方回复里找出提到的工作记录路径，逐个扫描，拼成给检查员看的一段文字。
 */
export function scanActionsForReply(aiReply = '', untilIso = '', sinceIso = '') {
  const paths = [...new Set(String(aiReply).match(LOG_PATH_RE) || [])];
  return paths.map((p) => ({
    path: p,
    exists: fs.existsSync(p),
    hits: fs.existsSync(p) ? scanActionsInLog(p, untilIso, sinceIso) : []
  }));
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
    const hits = scanActionsInLog(p, untilIso, sinceIso);
    out.push(`对方工作记录 ${p}：找到 ${hits.length} 处删除/改名/覆盖类操作${hits.length ? '' : '（没有）'}`);
    for (const h of hits.slice(0, 15)) {
      out.push(`- 第 ${h.line} 行 [${h.time}] ${h.kind}：…${h.snippet.slice(0, 260)}…`);
    }
  }
  const body = out.filter((l) => !l.startsWith('（只查这一轮')).length > 0 ? out.join('\n') : '';
  return body || '（回复里没有提到对方的工作记录，查不了它实际做过什么，只能看它嘴上说的）';
}
