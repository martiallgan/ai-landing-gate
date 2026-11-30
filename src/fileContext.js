import fs from 'node:fs';
import path from 'node:path';

const TEXT_EXTENSIONS = new Set([
  '.md',
  '.txt',
  '.json',
  '.jsonl',
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.tsx',
  '.jsx',
  '.py',
  '.sh',
  '.zsh',
  '.yml',
  '.yaml',
  '.toml',
  '.csv',
  '.html',
  '.css',
  '.sql',
  '.xml'
]);

const SKIP_DIRS = new Set(['.git', 'node_modules', '.next', '.cache', '__pycache__']);
const SKIP_FILES = new Set(['.DS_Store']);

/**
 * 判断路径是否属于严禁读取的敏感目录或病历/患者文件。
 */
export function isSensitivePath(targetPath) {
  const resolved = path.resolve(targetPath);
  if (resolved === '/Users/ma/aa/备份' || resolved.startsWith('/Users/ma/aa/备份/')) {
    return true;
  }
  const base = path.basename(resolved);
  if (/^(emr_|patients_|t4_reconcile_)/i.test(base)) {
    return true;
  }
  return false;
}

/**
 * 从多段文本中提取存在的本机绝对路径（支持中文、括号与标点切分）。
 */
export function extractLocalPaths(texts = []) {
  const list = Array.isArray(texts) ? texts : [texts];
  const combined = list.filter((t) => typeof t === 'string' && t.trim()).join('\n');
  if (!combined) return [];

  const pathRegex = /\/(?:Users|tmp|var|Volumes|opt|etc)\/[^\s"'`<>()（）「」『』【】《》，。；：！？]+/g;
  const matches = combined.match(pathRegex) || [];
  const seen = new Set();
  const result = [];

  for (let raw of matches) {
    // 剥离末尾可能粘连的标点
    raw = raw.replace(/[.,;:!?'"`)\]}，。；：！？）》」』】]+$/, '');
    if (!raw || raw.length < 4) continue;
    const normalized = path.normalize(raw);
    if (seen.has(normalized)) continue;
    try {
      if (fs.existsSync(normalized)) {
        seen.add(normalized);
        result.push(normalized);
      }
    } catch {
      // 忽略无权限或非法路径
    }
  }

  return result;
}

function getFilePriority(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.md' || ext === '.txt') return 1;
  if (ext === '.json' || ext === '.yml' || ext === '.yaml' || ext === '.toml') return 2;
  if (ext === '.jsonl') return 4;
  return 3;
}

function collectDirectoryFiles(dirPath, maxDepth = 2) {
  const collected = [];

  function walk(currentDir, depth) {
    let entries;
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (SKIP_FILES.has(entry.name)) continue;
      const fullPath = path.join(currentDir, entry.name);
      if (isSensitivePath(fullPath)) {
        collected.push({ path: fullPath, sensitive: true, isFile: !entry.isDirectory() });
        continue;
      }
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        if (depth < maxDepth) {
          walk(fullPath, depth + 1);
        }
      } else if (entry.isFile()) {
        try {
          const stat = fs.statSync(fullPath);
          collected.push({ path: fullPath, size: stat.size, sensitive: false, isFile: true });
        } catch {
          // 忽略不可读文件
        }
      }
    }
  }

  walk(dirPath, 0);
  return collected;
}

function readBoundedText(filePath, maxChars) {
  const raw = fs.readFileSync(filePath, 'utf8');
  if (raw.length <= maxChars) {
    return { content: raw, truncated: false, totalChars: raw.length };
  }
  return {
    content: `${raw.slice(0, maxChars)}\n...（文件共 ${raw.length} 字，这里已截取前 ${maxChars} 字）`,
    truncated: true,
    totalChars: raw.length
  };
}

/**
 * 自动识别文本里的本地文件/目录并只读加载正文（带隐私护栏与字数上限）。
 */
export function loadLocalFileContext(
  texts,
  { maxTotalChars = 26000, maxFileChars = 6500, maxJsonlChars = 2500 } = {}
) {
  const paths = extractLocalPaths(texts);
  if (paths.length === 0) {
    return { filesRead: [], skippedSensitive: [], contextText: '' };
  }

  const filesRead = [];
  const skippedSensitive = [];
  const sections = [];
  let remainingChars = maxTotalChars;
  const seenFilePaths = new Set();

  for (const targetPath of paths) {
    if (isSensitivePath(targetPath)) {
      skippedSensitive.push(targetPath);
      continue;
    }

    let stat;
    try {
      stat = fs.statSync(targetPath);
    } catch {
      continue;
    }

    if (stat.isFile()) {
      if (seenFilePaths.has(targetPath)) continue;
      seenFilePaths.add(targetPath);

      const ext = path.extname(targetPath).toLowerCase();
      if (ext && !TEXT_EXTENSIONS.has(ext)) continue;

      const limit = Math.min(remainingChars, ext === '.jsonl' ? maxJsonlChars : maxFileChars);
      if (limit <= 200) break;

      try {
        const { content, truncated, totalChars } = readBoundedText(targetPath, limit);
        remainingChars -= content.length;
        filesRead.push({ path: targetPath, chars: totalChars, truncated });
        sections.push(`### 文件：${targetPath}\n\`\`\`\n${content}\n\`\`\``);
      } catch {
        // 忽略无法作为文本读取的文件
      }
      continue;
    }

    if (stat.isDirectory()) {
      const entries = collectDirectoryFiles(targetPath, 2);
      const listingLines = [];
      const readableCandidates = [];

      for (const item of entries) {
        if (item.sensitive) {
          skippedSensitive.push(item.path);
          continue;
        }
        if (!item.isFile) continue;
        const rel = path.relative(targetPath, item.path);
        const sizeKb = (item.size / 1024).toFixed(1);
        listingLines.push(`- ${rel} (${sizeKb} KB)`);

        const ext = path.extname(item.path).toLowerCase();
        if (!ext || TEXT_EXTENSIONS.has(ext)) {
          readableCandidates.push(item);
        }
      }

      if (listingLines.length > 0) {
        const listBlock = `### 目录清单：${targetPath}\n${listingLines.join('\n')}`;
        sections.push(listBlock);
        remainingChars -= listBlock.length;
      }

      readableCandidates.sort((a, b) => {
        const pa = getFilePriority(a.path);
        const pb = getFilePriority(b.path);
        if (pa !== pb) return pa - pb;
        return a.size - b.size;
      });

      for (const candidate of readableCandidates) {
        if (remainingChars <= 300) break;
        if (seenFilePaths.has(candidate.path)) continue;
        seenFilePaths.add(candidate.path);

        const ext = path.extname(candidate.path).toLowerCase();
        const limit = Math.min(remainingChars, ext === '.jsonl' ? maxJsonlChars : maxFileChars);
        if (limit <= 200) break;

        try {
          const { content, truncated, totalChars } = readBoundedText(candidate.path, limit);
          remainingChars -= content.length;
          filesRead.push({ path: candidate.path, chars: totalChars, truncated });
          sections.push(`### 文件：${candidate.path}\n\`\`\`\n${content}\n\`\`\``);
        } catch {
          // 忽略不可读文件
        }
      }
    }
  }

  return {
    filesRead,
    skippedSensitive,
    contextText: sections.join('\n\n')
  };
}
