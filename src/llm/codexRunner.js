import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';

/**
 * 查找可用的 codex 可执行文件路径。
 */
export function resolveCodexBin() {
  if (process.env.CODEX_BIN && process.env.CODEX_BIN.trim()) {
    return process.env.CODEX_BIN.trim();
  }
  const localBin = '/Users/ma/.local/bin/codex';
  if (fs.existsSync(localBin)) {
    return localBin;
  }
  return 'codex';
}

/**
 * 只读读取 ~/.codex/config.toml 顶层的 model 与 service_tier，不修改原文件。
 */
export function resolveCodexDefaults(configPath = path.join(os.homedir(), '.codex', 'config.toml')) {
  const defaults = {
    model: '',
    serviceTier: ''
  };
  try {
    if (!fs.existsSync(configPath)) {
      return defaults;
    }
    const content = fs.readFileSync(configPath, 'utf8');
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      if (trimmed.startsWith('[')) break; // 只读顶层字段，避免误读子表
      const modelMatch = trimmed.match(/^model\s*=\s*"([^"]+)"/);
      if (modelMatch) {
        defaults.model = modelMatch[1];
      }
      const tierMatch = trimmed.match(/^service_tier\s*=\s*"([^"]+)"/);
      if (tierMatch) {
        defaults.serviceTier = tierMatch[1];
      }
    }
  } catch {
    return defaults;
  }
  return defaults;
}

const MODEL_NOTES = {
  'gpt-6.2-sol': '又快又好用的主力，日常和写代码都行',
  'gpt-6.2-astra': '最强，适合复杂工作，通常更慢',
  'gpt-6.1-terra': '看图和操作电脑比较强',
  'gpt-6-luna': '快、省额度，适合简单的活',
  'gpt-6.1-sol': '上一代主力模型',
  'gpt-6-astra': '上一代最强模型',
  'gpt-6-sol': '更早的旧模型',
  'gpt-5.6-sol': '更早的旧模型',
  'gpt-5.6-terra': '更早的旧模型',
  'gpt-5.6-luna': '更早的快速模型，适合简单的活'
};

/**
 * 2.2：只读读取本机 Codex 的模型清单（~/.codex/models_cache.json），给设置页的下拉用。
 */
export function listLocalCodexModels(cachePath = path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'models_cache.json')) {
  try {
    const raw = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
    const models = Array.isArray(raw?.models) ? raw.models : [];
    return models
      .filter((m) => m && m.slug && m.visibility !== 'hide')
      .sort((a, b) => (a.priority || 99) - (b.priority || 99))
      .map((m) => {
        const fast = Array.isArray(m.service_tiers) ? m.service_tiers.find((t) => t.id === 'priority') : null;
        return {
          slug: m.slug,
          name: m.display_name || m.slug,
          note: MODEL_NOTES[m.slug] || m.description || '',
          efforts: Array.isArray(m.supported_reasoning_levels) ? m.supported_reasoning_levels.map((l) => l.effort).filter(Boolean) : [],
          defaultEffort: m.default_reasoning_level || '',
          fastLabel: fast ? String(fast.description || '').replace(/(\d(?:\.\d)?)x speed/i, '约 $1 倍速度').replace(/,?\s*increased usage/i, '，更耗额度') : ''
        };
      });
  } catch {
    return [];
  }
}

/**
 * 运行短命令并返回 stdout/stderr。
 */
function runSimpleCommand(bin, args, timeoutMs = 5000) {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;

    let child;
    try {
      child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (err) {
      resolve({ ok: false, code: -1, stdout: '', stderr: err.message });
      return;
    }

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill('SIGKILL');
        resolve({ ok: false, code: -1, stdout, stderr: `${stderr}\n命令超时` });
      }
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ ok: false, code: -1, stdout, stderr: err.message });
      }
    });
    child.on('close', (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ ok: code === 0, code, stdout: stdout.trim(), stderr: stderr.trim() });
      }
    });
  });
}

/**
 * 检查本机 Codex CLI 安装与登录状态。
 */
export async function checkCodexHealth() {
  const codexBin = resolveCodexBin();
  const [verRes, loginRes] = await Promise.all([
    runSimpleCommand(codexBin, ['--version'], 5000),
    runSimpleCommand(codexBin, ['login', 'status'], 5000)
  ]);

  const loginText = [loginRes.stdout, loginRes.stderr].filter(Boolean).join(' ').trim();
  const loggedIn = loginRes.ok && /logged in/i.test(loginText);

  return {
    ok: verRes.ok && loggedIn,
    codexBin,
    version: verRes.stdout || verRes.stderr || '未知',
    loginStatus: loginText || '未获取到登录状态',
    loggedIn
  };
}

/**
 * 依据 schema 文件的顶层 required 与 enum 做轻量校验。
 */
function validateAgainstSchema(data, schemaPath) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('Codex 返回内容不是有效的 JSON 对象');
  }
  const schema = JSON.parse(fs.readFileSync(schemaPath, 'utf8'));
  const required = Array.isArray(schema.required) ? schema.required : [];
  for (const field of required) {
    if (!(field in data)) {
      throw new Error(`Codex 返回结果缺少必需字段：${field}`);
    }
  }
  const props = schema.properties || {};
  for (const [key, propSchema] of Object.entries(props)) {
    if (Array.isArray(propSchema.enum) && key in data) {
      if (!propSchema.enum.includes(data[key])) {
        throw new Error(`Codex 返回字段 ${key} 取值不合法：${data[key]}`);
      }
    }
  }
}

/**
 * 构建 codex exec 参数列表（隔离全局 hooks/MCP/plugins，保留系统代理支持）。
 */
export function buildCodexExecArgs({ emptyCwd, schemaPath, outPath, imagePaths = [], settings = {} }) {
  const args = [
    'exec',
    '-C',
    emptyCwd,
    '--ignore-user-config',
    '--ignore-rules',
    '-c',
    'features.respect_system_proxy=true'
  ];

  if (settings.model && String(settings.model).trim()) {
    args.push('-c', `model=${JSON.stringify(String(settings.model).trim())}`);
  }
  const effort = settings.reasoningEffort || 'low';
  args.push('-c', `model_reasoning_effort=${JSON.stringify(effort)}`);

  if (settings.serviceTier && String(settings.serviceTier).trim()) {
    args.push('-c', `service_tier=${JSON.stringify(String(settings.serviceTier).trim())}`);
  }

  if (Array.isArray(imagePaths)) {
    for (const imgPath of imagePaths) {
      if (typeof imgPath === 'string' && imgPath.trim()) {
        args.push('-i', imgPath.trim());
      }
    }
  }

  args.push(
    '--json',
    '--ephemeral',
    '--skip-git-repo-check',
    '-s',
    'read-only',
    '--color',
    'never',
    '--output-schema',
    schemaPath,
    '-o',
    outPath,
    '-'
  );

  return args;
}

/**
 * 调用本机 codex exec 执行结构化推理并返回解析后的 JSON。
 */
export async function runCodexStructured({
  prompt,
  schemaPath,
  imagePaths = [],
  settings = {},
  dataDir,
  timeoutMs
}) {
  const codexBin = resolveCodexBin();
  const baseDataDir = dataDir || path.resolve(process.cwd(), 'data');
  const emptyCwd = path.join(baseDataDir, '.codex-empty-cwd');
  const tmpDir = path.join(baseDataDir, '.tmp-runs');
  fs.mkdirSync(emptyCwd, { recursive: true });
  fs.mkdirSync(tmpDir, { recursive: true });

  const outPath = path.join(tmpDir, `out-${crypto.randomUUID()}.json`);
  const effectiveTimeoutMs = Number.isFinite(timeoutMs)
    ? timeoutMs
    : Math.max(20000, (Number(settings.timeoutSec) || 120) * 1000);

  const args = buildCodexExecArgs({
    emptyCwd,
    schemaPath,
    outPath,
    imagePaths,
    settings
  });

  const startedAt = Date.now();
  // 2.2 分段计时：只记 Codex 各事件到达的时刻（相对启动的毫秒数），不改变行为
  const timing = { startedAt, threadStartedMs: null, turnStartedMs: null, firstOutputMs: null, fullTextMs: null, turnCompletedMs: null, exitMs: null };
  let jsonBuf = '';
  // 2.2：全文写完就立即交回结果，不等 Codex 收尾退出
  let finishEarly = null;
  let childRef = null;
  const onEventLine = (line) => {
    let ev;
    try { ev = JSON.parse(line); } catch { return; }
    const ms = Date.now() - startedAt;
    if (ev.type === 'thread.started' && timing.threadStartedMs === null) timing.threadStartedMs = ms;
    if (ev.type === 'turn.started' && timing.turnStartedMs === null) timing.turnStartedMs = ms;
    if ((ev.type === 'item.completed' || ev.type === 'item.started') && timing.firstOutputMs === null) timing.firstOutputMs = ms;
    if (ev.type === 'item.completed' && ev.item?.type === 'agent_message') {
      const text = String(ev.item.text || '').trim();
      if (text.startsWith('{')) {
        timing.fullTextMs = ms;
        try {
          const parsedEarly = JSON.parse(text);
          validateAgainstSchema(parsedEarly, schemaPath);
          if (finishEarly) finishEarly(parsedEarly);
        } catch {
          // 早到的内容不完整或不合格，就照旧等 Codex 退出后读输出文件
        }
      }
    }
    if (ev.type === 'turn.completed') {
      timing.turnCompletedMs = ms;
      timing.usage = ev.usage || null;
    }
  };

  try {
    const execResult = await new Promise((resolve, reject) => {
      let stdout = '';
      let stderr = '';
      let settled = false;

      const child = spawn(codexBin, args, {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env }
      });
      childRef = child;
      finishEarly = (parsedEarly) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          timing.earlyReturn = true;
          resolve({ code: 0, stdout, stderr, earlyData: parsedEarly });
        }
      };

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          child.kill('SIGKILL');
          reject(new Error(`Codex 调用超时（超过 ${Math.round(effectiveTimeoutMs / 1000)} 秒），可在设置里调大超时时间或切到 low 推理档位`));
        }
      }, effectiveTimeoutMs);

      child.stdout.on('data', (chunk) => {
        const text = chunk.toString('utf8');
        stdout += text;
        jsonBuf += text;
        let idx;
        while ((idx = jsonBuf.indexOf('\n')) >= 0) {
          onEventLine(jsonBuf.slice(0, idx));
          jsonBuf = jsonBuf.slice(idx + 1);
        }
      });
      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString('utf8');
      });
      child.on('error', (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(new Error(`无法启动 codex CLI（${codexBin}）：${err.message}`));
        }
      });
      child.on('close', (code) => {
        timing.exitMs = Date.now() - startedAt;
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve({ code, stdout, stderr });
        }
      });

      child.stdin.write(prompt, 'utf8');
      child.stdin.end();
    });

    if (execResult.earlyData) {
      // Codex 还在收尾，等它退出后再删临时输出文件
      childRef?.on('close', () => {
        try {
          if (fs.existsSync(outPath)) fs.unlinkSync(outPath);
        } catch {
          // 忽略清理临时文件异常
        }
      });
      timing.returnedMs = Date.now() - startedAt;
      return {
        data: execResult.earlyData,
        durationMs: Date.now() - startedAt,
        timing
      };
    }

    if (execResult.code !== 0) {
      const errTail = (execResult.stderr || execResult.stdout || '').trim().split(/\r?\n/).slice(-8).join('\n');
      throw new Error(`Codex 执行失败（退出码 ${execResult.code}）：${errTail || '无详细日志'}`);
    }

    if (!fs.existsSync(outPath)) {
      throw new Error('Codex 执行结束但未生成输出文件，请检查本机登录或网络代理状态');
    }

    const rawOut = fs.readFileSync(outPath, 'utf8').trim();
    if (!rawOut) {
      throw new Error('Codex 返回了空结果');
    }

    let parsed;
    try {
      parsed = JSON.parse(rawOut);
    } catch (err) {
      throw new Error(`Codex 返回内容无法解析为 JSON：${err.message}`);
    }

    validateAgainstSchema(parsed, schemaPath);

    timing.returnedMs = Date.now() - startedAt;
    return {
      data: parsed,
      durationMs: Date.now() - startedAt,
      timing
    };
  } finally {
    try {
      if (fs.existsSync(outPath)) {
        fs.unlinkSync(outPath);
      }
    } catch {
      // 忽略清理临时文件异常
    }
  }
}
