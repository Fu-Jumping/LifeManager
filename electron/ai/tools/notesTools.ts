import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  isMarkdownFileName,
  resolvePathInRoot as defaultResolvePathInRoot,
  searchNotes,
} from '../../notes';
import type { FtsIndexRepository } from '../../storage/ftsIndexRepository';
import { containsSensitiveCredential } from '../memory/memoryGuards';
import type {
  AgentRegisteredTool,
  AgentToolContext,
  AgentToolExecutionOutcome,
  AgentToolValidationResult,
} from './toolContract';

export interface NotesToolsDeps {
  getNotesRoot: () => Promise<string> | string;
  ftsRepo?: FtsIndexRepository | null;
  now?: () => string;
  resolvePathInRoot?: (inputPath: string, rootPath: string) => string;
}

export interface NotesTreeNode {
  relativePath: string;
  name: string;
  type: 'file' | 'directory';
  mtimeMs?: number;
  children?: NotesTreeNode[];
}

interface MarkdownHeadingMatch {
  startLineIndex: number;
  endLineIndex: number;
  level: number;
  title: string;
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const computeSha256 = (content: string): string =>
  createHash('sha256').update(content, 'utf8').digest('hex');

const toPosixRelativePath = (relPath: string): string =>
  relPath.split(path.sep).join('/').replace(/\\/g, '/');

const clampInt = (
  value: unknown,
  defaultValue: number,
  min: number,
  max: number,
): number | null => {
  if (value === undefined) {
    return defaultValue;
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null;
  }
  return Math.max(min, Math.min(max, Math.trunc(value)));
};

const pathDenied = (message: string): Extract<AgentToolExecutionOutcome, { kind: 'blocked' }> => ({
  kind: 'blocked',
  code: 'path_denied',
  message,
  recoverable: false,
});

const buildIdempotencyKey = (
  runId: string,
  toolName: string,
  toolCallId: string,
  relativePath: string,
): string =>
  createHash('sha256')
    .update(`${runId}:${toolName}:${toolCallId || relativePath}:${relativePath}`, 'utf8')
    .digest('hex')
    .slice(0, 32);

const isToolCallApproved = (
  ctx: AgentToolContext,
  idempotencyKey: string,
): boolean => {
  const toolCallId = ctx.currentToolCallId ?? '';
  if (toolCallId.length > 0 && ctx.approvedToolCallIds?.has(toolCallId)) {
    return true;
  }
  if (ctx.approvedIdempotencyKeys?.has(idempotencyKey)) {
    return true;
  }
  return false;
};

const pathExists = async (targetPath: string): Promise<boolean> => {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
};

const isWithinResolvedRoot = (candidate: string, root: string): boolean => {
  const rel = path.relative(root, candidate);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

const resolveDeepestExistingAncestor = async (targetPath: string): Promise<string | null> => {
  let cursor = path.resolve(targetPath);
  while (true) {
    if (await pathExists(cursor)) {
      return cursor;
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) {
      return null;
    }
    cursor = parent;
  }
};

interface SafeNotesPathSuccess {
  ok: true;
  rootPath: string;
  resolvedPath: string;
  relativePath: string;
}

type SafeNotesPathResult =
  | SafeNotesPathSuccess
  | { ok: false; outcome: Extract<AgentToolExecutionOutcome, { kind: 'blocked' }> };

const resolveSafeNotesTarget = async (
  deps: NotesToolsDeps,
  rawInputPath: string,
  options: { requireMarkdown: boolean; allowRoot?: boolean },
): Promise<SafeNotesPathResult> => {
  if (rawInputPath.includes('\0')) {
    return { ok: false, outcome: pathDenied('路径包含非法空字符，已拒绝访问') };
  }

  const rawSegments = rawInputPath.split(/[/\\]/).filter((seg) => seg.length > 0);
  if (rawSegments.some((seg) => seg === '..')) {
    return { ok: false, outcome: pathDenied('禁止使用上级目录跳转（..）访问笔记目录之外的路径') };
  }
  if (rawSegments.some((seg) => seg.length > 1 && seg.startsWith('.'))) {
    return { ok: false, outcome: pathDenied('禁止访问以点号开头的隐藏目录或隐藏文件') };
  }

  const rawRoot = await deps.getNotesRoot();
  const resolvedRoot = path.resolve(rawRoot);
  const resolver = deps.resolvePathInRoot ?? defaultResolvePathInRoot;

  let candidatePath: string;
  try {
    const trimmed = rawInputPath.trim();
    candidatePath = trimmed === '' || trimmed === '.'
      ? resolvedRoot
      : resolver(trimmed, resolvedRoot);
  } catch {
    return { ok: false, outcome: pathDenied('路径越界：目标不在笔记根目录内') };
  }

  const relativeNative = path.relative(resolvedRoot, candidatePath);
  if (relativeNative.startsWith('..') || path.isAbsolute(relativeNative)) {
    return { ok: false, outcome: pathDenied('路径越界：目标不在笔记根目录内') };
  }

  const relSegments = relativeNative === ''
    ? []
    : relativeNative.split(path.sep).filter((seg) => seg.length > 0);

  if (relSegments.some((seg) => seg === '..' || seg.startsWith('.'))) {
    return { ok: false, outcome: pathDenied('禁止访问以点号开头的隐藏目录或隐藏文件') };
  }

  if (relativeNative === '' && !options.allowRoot) {
    return { ok: false, outcome: pathDenied('目标路径必须指向具体 Markdown 文件，不能是根目录') };
  }

  if (options.requireMarkdown && !isMarkdownFileName(candidatePath)) {
    return { ok: false, outcome: pathDenied('仅允许操作 .md 后缀的 Markdown 笔记文件') };
  }

  // 符号链接逃逸检查：若根目录与目标祖先存在，确认 realpath 仍在 realRoot 内
  if (await pathExists(resolvedRoot)) {
    const realRoot = await fs.realpath(resolvedRoot);
    const deepestAncestor = await resolveDeepestExistingAncestor(candidatePath);
    if (deepestAncestor) {
      const realAncestor = await fs.realpath(deepestAncestor);
      if (!isWithinResolvedRoot(realAncestor, realRoot)) {
        return { ok: false, outcome: pathDenied('检测到符号链接越界，已拒绝访问') };
      }
    }
  }

  return {
    ok: true,
    rootPath: resolvedRoot,
    resolvedPath: candidatePath,
    relativePath: toPosixRelativePath(relativeNative),
  };
};

const isSafeSubpathWithinRoot = async (
  candidatePath: string,
  realRoot: string,
): Promise<boolean> => {
  try {
    const realCandidate = await fs.realpath(candidatePath);
    return isWithinResolvedRoot(realCandidate, realRoot);
  } catch {
    return false;
  }
};

const readNotesTreeRecursive = async (
  dirPath: string,
  rootPath: string,
  realRoot: string,
  depth: number,
  maxDepth: number,
): Promise<NotesTreeNode[]> => {
  if (depth > maxDepth) {
    return [];
  }

  const entries = await fs.readdir(dirPath, { withFileTypes: true });
  entries.sort((left, right) => {
    if (left.isDirectory() && !right.isDirectory()) return -1;
    if (!left.isDirectory() && right.isDirectory()) return 1;
    return left.name.localeCompare(right.name);
  });

  const nodes: NotesTreeNode[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.')) {
      continue;
    }

    const fullPath = path.join(dirPath, entry.name);
    if (!(await isSafeSubpathWithinRoot(fullPath, realRoot))) {
      continue;
    }

    let stat;
    try {
      stat = await fs.stat(fullPath);
    } catch {
      continue;
    }

    const relPath = toPosixRelativePath(path.relative(rootPath, fullPath));
    if (stat.isDirectory()) {
      const children = depth < maxDepth
        ? await readNotesTreeRecursive(fullPath, rootPath, realRoot, depth + 1, maxDepth)
        : [];
      nodes.push({
        relativePath: relPath,
        name: entry.name,
        type: 'directory',
        mtimeMs: stat.mtimeMs,
        children,
      });
    } else if (stat.isFile() && isMarkdownFileName(entry.name)) {
      nodes.push({
        relativePath: relPath,
        name: entry.name,
        type: 'file',
        mtimeMs: stat.mtimeMs,
      });
    }
  }

  return nodes;
};

const findMarkdownHeadingSection = (
  lines: readonly string[],
  rawTargetHeading: string,
): MarkdownHeadingMatch | null => {
  const normalizedTarget = rawTargetHeading.trim().replace(/^#+\s*/, '').toLowerCase();
  if (!normalizedTarget) {
    return null;
  }

  interface ParsedHeading {
    lineIndex: number;
    level: number;
    title: string;
  }

  const headings: ParsedHeading[] = [];
  let activeFence: string | null = null;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const fenceMatch = line.match(/^\s*(```|~~~)/);
    if (fenceMatch) {
      const fenceToken = fenceMatch[1]!;
      if (activeFence === null) {
        activeFence = fenceToken;
      } else if (activeFence === fenceToken) {
        activeFence = null;
      }
      continue;
    }
    if (activeFence !== null) {
      continue;
    }

    const headingMatch = line.match(/^(#{1,6})\s+(.+?)\s*#*$/);
    if (headingMatch) {
      headings.push({
        lineIndex: i,
        level: headingMatch[1]!.length,
        title: headingMatch[2]!.trim(),
      });
    }
  }

  const exactIndex = headings.findIndex(
    (item) => item.title.toLowerCase() === normalizedTarget,
  );
  const matchedPos = exactIndex >= 0
    ? exactIndex
    : headings.findIndex((item) => item.title.toLowerCase().includes(normalizedTarget));

  if (matchedPos < 0) {
    return null;
  }

  const target = headings[matchedPos]!;
  let endLineIndex = lines.length - 1;
  for (let k = matchedPos + 1; k < headings.length; k += 1) {
    if (headings[k]!.level <= target.level) {
      endLineIndex = headings[k]!.lineIndex - 1;
      break;
    }
  }

  return {
    startLineIndex: target.lineIndex,
    endLineIndex,
    level: target.level,
    title: target.title,
  };
};

const appendContentToSection = (
  existingContent: string,
  addition: string,
  heading?: string,
): { ok: true; nextContent: string } | { ok: false; message: string } => {
  if (!heading) {
    if (existingContent.length === 0) {
      return { ok: true, nextContent: addition };
    }
    const separator = existingContent.endsWith('\n') ? '' : '\n';
    return { ok: true, nextContent: `${existingContent}${separator}${addition}` };
  }

  const eol = existingContent.includes('\r\n') ? '\r\n' : '\n';
  const lines = existingContent === '' ? [] : existingContent.split(/\r?\n/);
  const match = findMarkdownHeadingSection(lines, heading);
  if (!match) {
    return { ok: false, message: `未找到目标标题「${heading}」` };
  }

  let insertAfterIndex = match.endLineIndex;
  while (insertAfterIndex > match.startLineIndex && lines[insertAfterIndex]!.trim() === '') {
    insertAfterIndex -= 1;
  }

  const additionLines = addition.split(/\r?\n/);
  const before = lines.slice(0, insertAfterIndex + 1);
  const after = lines.slice(insertAfterIndex + 1);
  const nextLines = [...before, ...additionLines, ...after];
  return { ok: true, nextContent: nextLines.join(eol) };
};

const deriveNoteTitle = (relativePath: string): string => {
  const base = path.posix.basename(relativePath);
  const ext = path.posix.extname(base);
  return ext ? base.slice(0, -ext.length) : base;
};

const countSubstringOccurrences = (haystack: string, needle: string): number => {
  if (!needle) {
    return 0;
  }
  let count = 0;
  let searchFrom = 0;
  while (true) {
    const idx = haystack.indexOf(needle, searchFrom);
    if (idx < 0) {
      break;
    }
    count += 1;
    searchFrom = idx + needle.length;
  }
  return count;
};

const applyUniqueSearchReplace = (
  existingContent: string,
  oldText: string,
  newText: string,
): { ok: true; nextContent: string } | { ok: false; code: 'not_found' | 'invalid_args'; message: string } => {
  const count = countSubstringOccurrences(existingContent, oldText);
  if (count === 0) {
    return {
      ok: false,
      code: 'not_found',
      message: '未在笔记中找到要替换的文本片段（oldText）',
    };
  }
  if (count > 1) {
    return {
      ok: false,
      code: 'invalid_args',
      message: `找到 ${count} 处相同的文本片段，替换位置不唯一，请提供更长的上下文`,
    };
  }
  const index = existingContent.indexOf(oldText);
  const nextContent =
    existingContent.slice(0, index)
    + newText
    + existingContent.slice(index + oldText.length);
  return { ok: true, nextContent };
};

const isSafeRelativeNotePath = (notePath: string): boolean => {
  const segments = notePath.split(/[/\\]/).filter(Boolean);
  if (segments.length === 0) return false;
  if (segments.some((seg) => seg === '..' || seg.startsWith('.'))) return false;
  return isMarkdownFileName(notePath);
};

/**
 * 构建 Markdown 笔记工作区的读写工具集。
 *
 * - 只读工具（`read`）：`notes.list_tree`、`notes.search`、`notes.read`；
 * - 写入工具（`tier_b`）：`notes.create_note`、`notes.append_to_note`、`notes.update_note`，
 *   均强制先返回 `needs_approval` 草稿并携带 `expectedContentHash` 乐观并发校验，
 *   经用户批准后才真实落盘并增量更新 `fts_notes` 索引。
 */
export const createNotesTools = (deps: NotesToolsDeps): AgentRegisteredTool[] => {
  const listTreeTool: AgentRegisteredTool = {
    definition: {
      name: 'notes.list_tree',
      description: '列出笔记根目录或子目录下的目录结构与 .md 笔记文件（自动忽略隐藏文件/目录）。',
      parameters: {
        type: 'object',
        properties: {
          subDir: {
            type: 'string',
            description: '可选子目录相对路径',
          },
          maxDepth: {
            type: 'number',
            description: '最大递归深度（默认 6，范围 1..20）',
          },
        },
      },
    },
    riskTier: 'read',
    readOnly: true,
    validateArgs: (args): AgentToolValidationResult => {
      if (args.subDir !== undefined && typeof args.subDir !== 'string') {
        return { ok: false, error: 'subDir 必须是字符串' };
      }
      const maxDepth = clampInt(args.maxDepth, 6, 1, 20);
      if (maxDepth === null) {
        return { ok: false, error: 'maxDepth 必须是有效数字' };
      }
      return {
        ok: true,
        normalized: {
          ...(typeof args.subDir === 'string' && args.subDir.trim()
            ? { subDir: args.subDir.trim() }
            : {}),
          maxDepth,
        },
      };
    },
    execute: async (args) => {
      const subDir = (args.subDir as string | undefined) ?? '';
      const maxDepth = args.maxDepth as number;

      const resolved = await resolveSafeNotesTarget(deps, subDir, {
        requireMarkdown: false,
        allowRoot: true,
      });
      if (!resolved.ok) {
        return resolved.outcome;
      }

      if (!(await pathExists(resolved.rootPath))) {
        if (subDir) {
          return {
            kind: 'blocked',
            code: 'not_found',
            message: `目录不存在：${resolved.relativePath || subDir}`,
            recoverable: true,
          };
        }
        return {
          kind: 'ok',
          data: {
            rootExists: false,
            subDir: '',
            entries: [],
          },
          summary: '笔记根目录尚未初始化，当前共有 0 条笔记。',
        };
      }

      let targetStat;
      try {
        targetStat = await fs.stat(resolved.resolvedPath);
      } catch {
        return {
          kind: 'blocked',
          code: 'not_found',
          message: `目录不存在：${resolved.relativePath || subDir}`,
          recoverable: true,
        };
      }

      if (!targetStat.isDirectory()) {
        return pathDenied('subDir 必须指向目录而非文件');
      }

      const realRoot = await fs.realpath(resolved.rootPath);
      const entries = await readNotesTreeRecursive(
        resolved.resolvedPath,
        resolved.rootPath,
        realRoot,
        1,
        maxDepth,
      );

      return {
        kind: 'ok',
        data: {
          rootExists: true,
          subDir: resolved.relativePath,
          entries,
        },
        summary: `已列出笔记目录${resolved.relativePath ? `「${resolved.relativePath}」` : ''}，顶层共 ${entries.length} 项。`,
      };
    },
  };

  const searchNotesTool: AgentRegisteredTool = {
    definition: {
      name: 'notes.search',
      description: '搜索 Markdown 笔记标题与正文（优先使用 FTS5 索引，未索引时自动回退磁盘搜索）。',
      parameters: {
        type: 'object',
        required: ['query'],
        properties: {
          query: {
            type: 'string',
            description: '非空搜索关键词',
          },
          limit: {
            type: 'number',
            description: '返回条数上限（默认 20，范围 1..50）',
          },
        },
      },
    },
    riskTier: 'read',
    readOnly: true,
    validateArgs: (args): AgentToolValidationResult => {
      if (typeof args.query !== 'string' || args.query.trim().length === 0) {
        return { ok: false, error: 'query 必须是非空字符串' };
      }
      const limit = clampInt(args.limit, 20, 1, 50);
      if (limit === null) {
        return { ok: false, error: 'limit 必须是有效数字' };
      }
      return {
        ok: true,
        normalized: {
          query: args.query.trim(),
          limit,
        },
      };
    },
    execute: async (args) => {
      const query = args.query as string;
      const limit = args.limit as number;

      if (deps.ftsRepo) {
        const ftsHits = deps.ftsRepo
          .searchNotes({ query, limit })
          .filter((item) => isSafeRelativeNotePath(item.notePath))
          .map((item) => ({
            relativePath: toPosixRelativePath(item.notePath),
            title: item.title,
            excerpt: item.excerpt,
            tags: item.tags,
            score: item.score,
            matchSource: item.matchSource,
          }));
        if (ftsHits.length > 0) {
          return {
            kind: 'ok',
            data: {
              query,
              source: 'fts',
              results: ftsHits,
              total: ftsHits.length,
            },
            summary: `通过笔记全文索引匹配到 ${ftsHits.length} 篇相关笔记。`,
          };
        }
      }

      const root = path.resolve(await deps.getNotesRoot());
      if (!(await pathExists(root))) {
        return {
          kind: 'ok',
          data: {
            query,
            source: 'fs',
            results: [],
            total: 0,
          },
          summary: `笔记目录尚未创建，未检索到匹配「${query}」的笔记。`,
        };
      }

      const rawHits = await searchNotes(root, query, { limit });
      const results = rawHits
        .map((hit) => ({
          relativePath: toPosixRelativePath(hit.relativePath),
          title: hit.title,
          matchType: hit.matchType,
          excerpt: hit.excerpt,
        }))
        .filter((hit) => isSafeRelativeNotePath(hit.relativePath));

      return {
        kind: 'ok',
        data: {
          query,
          source: 'fs',
          results,
          total: results.length,
        },
        summary: `检索「${query}」共命中 ${results.length} 篇笔记。`,
      };
    },
  };

  const readNoteTool: AgentRegisteredTool = {
    definition: {
      name: 'notes.read',
      description: '读取指定 .md 笔记的完整内容、指定行号范围或指定 Markdown 标题下的完整章节（不做截断），并返回内容 SHA-256 哈希。',
      parameters: {
        type: 'object',
        required: ['relativePath'],
        properties: {
          relativePath: {
            type: 'string',
            description: '笔记相对路径（必须为 .md 文件）',
          },
          startLine: {
            type: 'number',
            description: '可选 1-based 起始行号',
          },
          endLine: {
            type: 'number',
            description: '可选 1-based 结束行号',
          },
          heading: {
            type: 'string',
            description: '可选 Markdown 标题关键词，提取该标题下的完整章节',
          },
        },
      },
    },
    riskTier: 'read',
    readOnly: true,
    validateArgs: (args): AgentToolValidationResult => {
      if (typeof args.relativePath !== 'string' || args.relativePath.trim().length === 0) {
        return { ok: false, error: 'relativePath 必须是非空字符串' };
      }
      const startLine = args.startLine !== undefined
        ? clampInt(args.startLine, 1, 1, 1_000_000)
        : undefined;
      if (startLine === null) {
        return { ok: false, error: 'startLine 必须是大于 0 的整数' };
      }
      const endLine = args.endLine !== undefined
        ? clampInt(args.endLine, 1, 1, 1_000_000)
        : undefined;
      if (endLine === null) {
        return { ok: false, error: 'endLine 必须是大于 0 的整数' };
      }
      if (startLine !== undefined && endLine !== undefined && startLine > endLine) {
        return { ok: false, error: 'startLine 不能大于 endLine' };
      }
      if (args.heading !== undefined && typeof args.heading !== 'string') {
        return { ok: false, error: 'heading 必须是字符串' };
      }

      return {
        ok: true,
        normalized: {
          relativePath: args.relativePath.trim(),
          ...(startLine !== undefined ? { startLine } : {}),
          ...(endLine !== undefined ? { endLine } : {}),
          ...(typeof args.heading === 'string' && args.heading.trim()
            ? { heading: args.heading.trim() }
            : {}),
        },
      };
    },
    execute: async (args) => {
      const resolved = await resolveSafeNotesTarget(deps, args.relativePath as string, {
        requireMarkdown: true,
      });
      if (!resolved.ok) {
        return resolved.outcome;
      }

      let stat;
      try {
        stat = await fs.stat(resolved.resolvedPath);
      } catch {
        return {
          kind: 'blocked',
          code: 'not_found',
          message: `未找到笔记文件：${resolved.relativePath}`,
          recoverable: true,
        };
      }
      if (!stat.isFile()) {
        return pathDenied(`目标路径不是普通文件：${resolved.relativePath}`);
      }

      const rawContent = await fs.readFile(resolved.resolvedPath, 'utf8');
      const contentHash = computeSha256(rawContent);
      const lines = rawContent === '' ? [] : rawContent.split(/\r?\n/);
      const totalLines = lines.length;

      const heading = args.heading as string | undefined;
      const startLineArg = args.startLine as number | undefined;
      const endLineArg = args.endLine as number | undefined;

      if (heading) {
        const section = findMarkdownHeadingSection(lines, heading);
        if (!section) {
          return {
            kind: 'blocked',
            code: 'not_found',
            message: `在「${resolved.relativePath}」中未找到匹配标题「${heading}」的段落`,
            recoverable: true,
          };
        }
        const selectedContent = lines
          .slice(section.startLineIndex, section.endLineIndex + 1)
          .join('\n');
        return {
          kind: 'ok',
          data: {
            relativePath: resolved.relativePath,
            content: selectedContent,
            startLine: section.startLineIndex + 1,
            endLine: section.endLineIndex + 1,
            totalLines,
            contentHash,
          },
          summary: `已读取「${resolved.relativePath}」标题「${section.title}」（第 ${section.startLineIndex + 1}-${section.endLineIndex + 1} 行，共 ${totalLines} 行）。`,
        };
      }

      if (startLineArg !== undefined || endLineArg !== undefined) {
        if (totalLines === 0) {
          return {
            kind: 'ok',
            data: {
              relativePath: resolved.relativePath,
              content: '',
              startLine: 1,
              endLine: 0,
              totalLines: 0,
              contentHash,
            },
            summary: `笔记「${resolved.relativePath}」为空白文件（0 行）。`,
          };
        }

        const resolvedStart = Math.max(1, startLineArg ?? 1);
        const resolvedEnd = Math.min(totalLines, endLineArg ?? totalLines);
        if (resolvedStart > totalLines) {
          return {
            kind: 'ok',
            data: {
              relativePath: resolved.relativePath,
              content: '',
              startLine: resolvedStart,
              endLine: totalLines,
              totalLines,
              contentHash,
            },
            summary: `起始行号 ${resolvedStart} 超出总行数 ${totalLines}，返回空片段。`,
          };
        }

        const selectedContent = lines.slice(resolvedStart - 1, resolvedEnd).join('\n');
        return {
          kind: 'ok',
          data: {
            relativePath: resolved.relativePath,
            content: selectedContent,
            startLine: resolvedStart,
            endLine: resolvedEnd,
            totalLines,
            contentHash,
          },
          summary: `已读取「${resolved.relativePath}」第 ${resolvedStart}-${resolvedEnd} 行（共 ${totalLines} 行）。`,
        };
      }

      return {
        kind: 'ok',
        data: {
          relativePath: resolved.relativePath,
          content: rawContent,
          startLine: 1,
          endLine: totalLines,
          totalLines,
          contentHash,
        },
        summary: `已完整读取「${resolved.relativePath}」（共 ${totalLines} 行，${rawContent.length} 字符）。`,
      };
    },
  };

  const createNoteTool: AgentRegisteredTool = {
    definition: {
      name: 'notes.create_note',
      description: '新建一篇 .md Markdown 笔记（若目标已存在则拒绝，执行前必须经过用户审批）。',
      parameters: {
        type: 'object',
        required: ['relativePath', 'content'],
        properties: {
          relativePath: {
            type: 'string',
            description: '新笔记相对路径（必须以 .md 结尾）',
          },
          content: {
            type: 'string',
            description: '笔记初始 Markdown 内容',
          },
        },
      },
    },
    riskTier: 'tier_b',
    readOnly: false,
    validateArgs: (args): AgentToolValidationResult => {
      if (typeof args.relativePath !== 'string' || args.relativePath.trim().length === 0) {
        return { ok: false, error: 'relativePath 必须是非空字符串' };
      }
      if (typeof args.content !== 'string') {
        return { ok: false, error: 'content 必须是字符串' };
      }
      return {
        ok: true,
        normalized: {
          relativePath: args.relativePath.trim(),
          content: args.content,
        },
      };
    },
    execute: async (args, ctx) => {
      const resolved = await resolveSafeNotesTarget(deps, args.relativePath as string, {
        requireMarkdown: true,
      });
      if (!resolved.ok) {
        return resolved.outcome;
      }

      const content = args.content as string;
      if (containsSensitiveCredential(content).matched) {
        return {
          kind: 'blocked',
          code: 'permission_denied',
          message: '检测到疑似明文密码、密钥或银行卡等高敏凭证，出于安全红线禁止写入本地笔记。',
          recoverable: false,
        };
      }
      if (await pathExists(resolved.resolvedPath)) {
        return {
          kind: 'blocked',
          code: 'version_conflict',
          message: `笔记「${resolved.relativePath}」已存在，请改用更新或追加工具`,
          recoverable: true,
        };
      }

      const toolCallId = ctx.currentToolCallId ?? '';
      const idempotencyKey = buildIdempotencyKey(
        ctx.runId,
        'notes.create_note',
        toolCallId,
        resolved.relativePath,
      );

      if (!isToolCallApproved(ctx, idempotencyKey)) {
        return {
          kind: 'needs_approval',
          draft: {
            toolCallId,
            toolName: 'notes.create_note',
            riskTier: 'tier_b',
            label: `创建笔记 ${resolved.relativePath}`,
            summary: `在笔记库新建「${resolved.relativePath}」（${content.length} 字）`,
            args: {
              relativePath: resolved.relativePath,
              content,
            },
            expectedVersions: [],
            idempotencyKey,
          },
        };
      }

      await fs.mkdir(resolved.rootPath, { recursive: true });
      await fs.mkdir(path.dirname(resolved.resolvedPath), { recursive: true });

      const realRoot = await fs.realpath(resolved.rootPath);
      const realParent = await fs.realpath(path.dirname(resolved.resolvedPath));
      if (!isWithinResolvedRoot(realParent, realRoot)) {
        return pathDenied('目标父目录经过符号链接越界，已拒绝创建');
      }

      try {
        await fs.writeFile(resolved.resolvedPath, content, { encoding: 'utf8', flag: 'wx' });
      } catch (error) {
        const code = (error as { code?: string })?.code;
        if (code === 'EEXIST') {
          return {
            kind: 'blocked',
            code: 'version_conflict',
            message: `笔记「${resolved.relativePath}」已存在，创建取消`,
            recoverable: true,
          };
        }
        throw error;
      }

      deps.ftsRepo?.upsertNoteIndex({
        notePath: resolved.relativePath,
        title: deriveNoteTitle(resolved.relativePath),
        content,
      });

      const contentHash = computeSha256(content);
      return {
        kind: 'ok',
        data: {
          relativePath: resolved.relativePath,
          contentHash,
          bytesWritten: Buffer.byteLength(content, 'utf8'),
        },
        summary: `已创建笔记「${resolved.relativePath}」（${content.length} 字）。`,
        mutatedCollections: ['notes'],
      };
    },
  };

  const appendToNoteTool: AgentRegisteredTool = {
    definition: {
      name: 'notes.append_to_note',
      description: '向已有 .md 笔记末尾或指定标题章节尾部追加内容（执行前必须经过用户审批，并校验内容哈希防并发覆盖）。',
      parameters: {
        type: 'object',
        required: ['relativePath', 'content'],
        properties: {
          relativePath: {
            type: 'string',
            description: '已有笔记相对路径（.md）',
          },
          content: {
            type: 'string',
            description: '要追加的非空 Markdown 内容',
          },
          heading: {
            type: 'string',
            description: '可选目标标题，追加到该章节尾部',
          },
          expectedContentHash: {
            type: 'string',
            description: '可选预期文件 SHA-256 哈希，用于并发防覆盖校验',
          },
        },
      },
    },
    riskTier: 'tier_b',
    readOnly: false,
    validateArgs: (args): AgentToolValidationResult => {
      if (typeof args.relativePath !== 'string' || args.relativePath.trim().length === 0) {
        return { ok: false, error: 'relativePath 必须是非空字符串' };
      }
      if (typeof args.content !== 'string' || args.content.trim().length === 0) {
        return { ok: false, error: 'content 必须是非空字符串' };
      }
      if (args.heading !== undefined && typeof args.heading !== 'string') {
        return { ok: false, error: 'heading 必须是字符串' };
      }
      if (args.expectedContentHash !== undefined && typeof args.expectedContentHash !== 'string') {
        return { ok: false, error: 'expectedContentHash 必须是字符串' };
      }

      return {
        ok: true,
        normalized: {
          relativePath: args.relativePath.trim(),
          content: args.content,
          ...(typeof args.heading === 'string' && args.heading.trim()
            ? { heading: args.heading.trim() }
            : {}),
          ...(typeof args.expectedContentHash === 'string' && args.expectedContentHash.trim()
            ? { expectedContentHash: args.expectedContentHash.trim() }
            : {}),
        },
      };
    },
    execute: async (args, ctx) => {
      const resolved = await resolveSafeNotesTarget(deps, args.relativePath as string, {
        requireMarkdown: true,
      });
      if (!resolved.ok) {
        return resolved.outcome;
      }

      let stat;
      try {
        stat = await fs.stat(resolved.resolvedPath);
      } catch {
        return {
          kind: 'blocked',
          code: 'not_found',
          message: `未找到要追加的笔记：${resolved.relativePath}`,
          recoverable: true,
        };
      }
      if (!stat.isFile()) {
        return pathDenied(`目标路径不是普通文件：${resolved.relativePath}`);
      }

      const existingContent = await fs.readFile(resolved.resolvedPath, 'utf8');
      const currentHash = computeSha256(existingContent);
      const expectedHash = args.expectedContentHash as string | undefined;
      if (expectedHash && expectedHash !== currentHash) {
        return {
          kind: 'blocked',
          code: 'version_conflict',
          message: `笔记「${resolved.relativePath}」刚刚在别处被修改过，为避免覆盖最新内容，请先重新查看后再修改`,
          recoverable: true,
        };
      }

      const content = args.content as string;
      if (containsSensitiveCredential(content).matched) {
        return {
          kind: 'blocked',
          code: 'permission_denied',
          message: '检测到疑似明文密码、密钥或银行卡等高敏凭证，出于安全红线禁止追加到本地笔记。',
          recoverable: false,
        };
      }
      const heading = args.heading as string | undefined;
      const nextResult = appendContentToSection(existingContent, content, heading);
      if (!nextResult.ok) {
        return {
          kind: 'blocked',
          code: 'not_found',
          message: nextResult.message,
          recoverable: true,
        };
      }

      const toolCallId = ctx.currentToolCallId ?? '';
      const idempotencyKey = buildIdempotencyKey(
        ctx.runId,
        'notes.append_to_note',
        toolCallId,
        resolved.relativePath,
      );

      if (!isToolCallApproved(ctx, idempotencyKey)) {
        return {
          kind: 'needs_approval',
          draft: {
            toolCallId,
            toolName: 'notes.append_to_note',
            riskTier: 'tier_b',
            label: `追加笔记 ${resolved.relativePath}`,
            summary: heading
              ? `向「${resolved.relativePath}」的「${heading}」章节追加 ${content.length} 字`
              : `向「${resolved.relativePath}」末尾追加 ${content.length} 字`,
            args: {
              relativePath: resolved.relativePath,
              content,
              ...(heading ? { heading } : {}),
            },
            expectedVersions: [
              {
                collection: 'notes',
                entityId: resolved.relativePath,
                notePath: resolved.relativePath,
                expectedContentHash: currentHash,
              },
            ],
            idempotencyKey,
          },
        };
      }

      await fs.writeFile(resolved.resolvedPath, nextResult.nextContent, 'utf8');
      deps.ftsRepo?.upsertNoteIndex({
        notePath: resolved.relativePath,
        title: deriveNoteTitle(resolved.relativePath),
        content: nextResult.nextContent,
      });

      const nextHash = computeSha256(nextResult.nextContent);
      return {
        kind: 'ok',
        data: {
          relativePath: resolved.relativePath,
          previousContentHash: currentHash,
          contentHash: nextHash,
        },
        summary: `已向笔记「${resolved.relativePath}」追加内容。`,
        mutatedCollections: ['notes'],
      };
    },
  };

  const updateNoteTool: AgentRegisteredTool = {
    definition: {
      name: 'notes.update_note',
      description: '更新已有 .md 笔记（支持整篇替换或唯一锚点片段替换，执行前必须经过用户审批，并校验内容哈希）。',
      parameters: {
        type: 'object',
        required: ['relativePath'],
        properties: {
          relativePath: {
            type: 'string',
            description: '已有笔记相对路径（.md）',
          },
          content: {
            type: 'string',
            description: '整篇替换的新 Markdown 内容（与 searchReplace 二选一）',
          },
          searchReplace: {
            type: 'object',
            description: '精确片段替换（与 content 二选一）',
            required: ['oldText', 'newText'],
            properties: {
              oldText: { type: 'string' },
              newText: { type: 'string' },
            },
          },
          expectedContentHash: {
            type: 'string',
            description: '可选预期文件 SHA-256 哈希，用于并发防覆盖校验',
          },
        },
      },
    },
    riskTier: 'tier_b',
    readOnly: false,
    validateArgs: (args): AgentToolValidationResult => {
      if (typeof args.relativePath !== 'string' || args.relativePath.trim().length === 0) {
        return { ok: false, error: 'relativePath 必须是非空字符串' };
      }
      const hasContent = args.content !== undefined;
      const hasSearchReplace = args.searchReplace !== undefined;
      if (!hasContent && !hasSearchReplace) {
        return { ok: false, error: '必须提供 content 或 searchReplace 其中之一' };
      }
      if (hasContent && hasSearchReplace) {
        return { ok: false, error: 'content 与 searchReplace 不能同时提供，请二选一' };
      }
      if (hasContent && typeof args.content !== 'string') {
        return { ok: false, error: 'content 必须是字符串' };
      }
      if (hasSearchReplace) {
        if (!isPlainObject(args.searchReplace)) {
          return { ok: false, error: 'searchReplace 必须是对象' };
        }
        if (typeof args.searchReplace.oldText !== 'string' || args.searchReplace.oldText.length === 0) {
          return { ok: false, error: 'searchReplace.oldText 必须是非空字符串' };
        }
        if (typeof args.searchReplace.newText !== 'string') {
          return { ok: false, error: 'searchReplace.newText 必须是字符串' };
        }
      }
      if (args.expectedContentHash !== undefined && typeof args.expectedContentHash !== 'string') {
        return { ok: false, error: 'expectedContentHash 必须是字符串' };
      }

      return {
        ok: true,
        normalized: {
          relativePath: args.relativePath.trim(),
          ...(hasContent ? { content: args.content } : {}),
          ...(hasSearchReplace
            ? {
                searchReplace: {
                  oldText: (args.searchReplace as { oldText: string }).oldText,
                  newText: (args.searchReplace as { newText: string }).newText,
                },
              }
            : {}),
          ...(typeof args.expectedContentHash === 'string' && args.expectedContentHash.trim()
            ? { expectedContentHash: args.expectedContentHash.trim() }
            : {}),
        },
      };
    },
    execute: async (args, ctx) => {
      const resolved = await resolveSafeNotesTarget(deps, args.relativePath as string, {
        requireMarkdown: true,
      });
      if (!resolved.ok) {
        return resolved.outcome;
      }

      let stat;
      try {
        stat = await fs.stat(resolved.resolvedPath);
      } catch {
        return {
          kind: 'blocked',
          code: 'not_found',
          message: `未找到要更新的笔记：${resolved.relativePath}`,
          recoverable: true,
        };
      }
      if (!stat.isFile()) {
        return pathDenied(`目标路径不是普通文件：${resolved.relativePath}`);
      }

      const existingContent = await fs.readFile(resolved.resolvedPath, 'utf8');
      const currentHash = computeSha256(existingContent);
      const expectedHash = args.expectedContentHash as string | undefined;
      if (expectedHash && expectedHash !== currentHash) {
        return {
          kind: 'blocked',
          code: 'version_conflict',
          message: `笔记「${resolved.relativePath}」刚刚在别处被修改过，为避免覆盖最新内容，请先重新查看后再修改`,
          recoverable: true,
        };
      }

      const searchReplace = args.searchReplace as { oldText: string; newText: string } | undefined;
      let nextContent: string;
      if (searchReplace) {
        const replaced = applyUniqueSearchReplace(
          existingContent,
          searchReplace.oldText,
          searchReplace.newText,
        );
        if (!replaced.ok) {
          return {
            kind: 'blocked',
            code: replaced.code,
            message: replaced.message,
            recoverable: true,
          };
        }
        nextContent = replaced.nextContent;
      } else {
        nextContent = args.content as string;
      }
      if (containsSensitiveCredential(searchReplace ? searchReplace.newText : nextContent).matched) {
        return {
          kind: 'blocked',
          code: 'permission_denied',
          message: '检测到疑似明文密码、密钥或银行卡等高敏凭证，出于安全红线禁止写入本地笔记。',
          recoverable: false,
        };
      }

      const toolCallId = ctx.currentToolCallId ?? '';
      const idempotencyKey = buildIdempotencyKey(
        ctx.runId,
        'notes.update_note',
        toolCallId,
        resolved.relativePath,
      );

      if (!isToolCallApproved(ctx, idempotencyKey)) {
        return {
          kind: 'needs_approval',
          draft: {
            toolCallId,
            toolName: 'notes.update_note',
            riskTier: 'tier_b',
            label: `更新笔记 ${resolved.relativePath}`,
            summary: searchReplace
              ? `局部替换笔记「${resolved.relativePath}」中的指定片段`
              : `整篇更新笔记「${resolved.relativePath}」（${nextContent.length} 字）`,
            args: {
              relativePath: resolved.relativePath,
              ...(searchReplace ? { searchReplace } : { content: nextContent }),
            },
            expectedVersions: [
              {
                collection: 'notes',
                entityId: resolved.relativePath,
                notePath: resolved.relativePath,
                expectedContentHash: currentHash,
              },
            ],
            idempotencyKey,
          },
        };
      }

      await fs.writeFile(resolved.resolvedPath, nextContent, 'utf8');
      deps.ftsRepo?.upsertNoteIndex({
        notePath: resolved.relativePath,
        title: deriveNoteTitle(resolved.relativePath),
        content: nextContent,
      });

      const nextHash = computeSha256(nextContent);
      return {
        kind: 'ok',
        data: {
          relativePath: resolved.relativePath,
          previousContentHash: currentHash,
          contentHash: nextHash,
        },
        summary: `已更新笔记「${resolved.relativePath}」。`,
        mutatedCollections: ['notes'],
      };
    },
  };

  return [
    listTreeTool,
    searchNotesTool,
    readNoteTool,
    createNoteTool,
    appendToNoteTool,
    updateNoteTool,
  ];
};
