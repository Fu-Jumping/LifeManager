import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  assertValidMoveTarget,
  cleanupNotesMetaOnDelete,
  isMarkdownFileName,
  migrateNotesMetaOnPathChange,
  NOTES_META_DIR,
  readNotesMetaFromRoot,
  resolveAndValidateTargetPath,
  resolvePathInRoot as defaultResolvePathInRoot,
  searchNotes,
  writeNotesMetaToRoot,
  type NoteMetaEntry,
  type NotesLibraryMeta,
} from '../../shared/notesFsCore';
import type { FtsIndexRepository } from '../../storage/ftsIndexRepository';
import { atomicWriteFileSafe } from '../../external/atomicFile';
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
  isNotesFtsInitialized?: () => boolean;
  now?: () => string;
  resolvePathInRoot?: (inputPath: string, rootPath: string) => string;
  trashItem?: (absPath: string) => Promise<void>;
  onNotesMutated?: () => void;
}

export interface NotesTreeNode {
  relativePath: string;
  name: string;
  type: 'file' | 'directory';
  mtimeMs?: number;
  tags?: string[];
  starred?: boolean;
  children?: NotesTreeNode[];
}

export interface NotesTrashManifest {
  version: 1;
  trashId: string;
  relativePath: string;
  targetType: 'file' | 'directory';
  deletedAt: string;
  deletedNotePaths: string[];
  previousMetaDocs: Record<string, NoteMetaEntry>;
}

export const NOTES_TRASH_MANIFEST_FILE = 'trash-manifest.json';
export const NOTES_UNDO_INLINE_MAX_BYTES = 128 * 1024;
export const NOTES_UNDO_SNAPSHOT_DIR = 'undo-snapshots';

export const writeNotesUndoContentSnapshot = async (
  rootPath: string,
  previousContent: string,
): Promise<{ previousContent: string } | { previousContentSnapshotId: string }> => {
  if (Buffer.byteLength(previousContent, 'utf8') <= NOTES_UNDO_INLINE_MAX_BYTES) {
    return { previousContent };
  }
  const snapshotId = `snap_${randomUUID().replace(/-/g, '')}`;
  const snapshotDir = path.join(rootPath, NOTES_META_DIR, NOTES_UNDO_SNAPSHOT_DIR);
  const snapshotFile = path.join(snapshotDir, `${snapshotId}.md`);
  await atomicWriteFileSafe(snapshotFile, previousContent);
  return { previousContentSnapshotId: snapshotId };
};

export const readTrashManifests = async (
  rootPath: string,
): Promise<Array<{ manifest: NotesTrashManifest; bucketDir: string; payloadPath: string }>> => {
  const trashRoot = path.join(rootPath, NOTES_META_DIR, 'trash');
  if (!(await pathExists(trashRoot))) {
    return [];
  }
  let buckets;
  try {
    buckets = await fs.readdir(trashRoot, { withFileTypes: true });
  } catch {
    return [];
  }
  const items: Array<{ manifest: NotesTrashManifest; bucketDir: string; payloadPath: string }> = [];
  for (const entry of buckets) {
    if (!entry.isDirectory()) continue;
    const bucketDir = path.join(trashRoot, entry.name);
    const manifestPath = path.join(bucketDir, NOTES_TRASH_MANIFEST_FILE);
    try {
      const raw = await fs.readFile(manifestPath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<NotesTrashManifest>;
      if (
        typeof parsed.trashId !== 'string'
        || typeof parsed.relativePath !== 'string'
        || !parsed.relativePath.trim()
        || (parsed.targetType !== 'file' && parsed.targetType !== 'directory')
      ) {
        continue;
      }
      const normalizedRel = toPosixRelativePath(parsed.relativePath);
      const payloadPath = path.join(bucketDir, ...normalizedRel.split('/'));
      if (!(await pathExists(payloadPath))) {
        continue;
      }
      items.push({
        manifest: {
          version: 1,
          trashId: parsed.trashId,
          relativePath: normalizedRel,
          targetType: parsed.targetType,
          deletedAt: typeof parsed.deletedAt === 'string' ? parsed.deletedAt : '',
          deletedNotePaths: Array.isArray(parsed.deletedNotePaths)
            ? parsed.deletedNotePaths.filter((p): p is string => typeof p === 'string')
            : [],
          previousMetaDocs: isPlainObject(parsed.previousMetaDocs)
            ? (parsed.previousMetaDocs as Record<string, NoteMetaEntry>)
            : {},
        },
        bucketDir,
        payloadPath,
      });
    } catch {
      // ignore corrupted trash manifest
    }
  }
  return items.sort((a, b) => b.manifest.deletedAt.localeCompare(a.manifest.deletedAt));
};

interface MarkdownHeadingMatch {
  startLineIndex: number;
  endLineIndex: number;
  level: number;
  title: string;
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const computeSha256 = (content: string): string =>
  createHash('sha256').update(content, 'utf8').digest('hex');

export const toPosixRelativePath = (relPath: string): string =>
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
  if (ctx.bypassHitlWithSnapshot === true) {
    return true;
  }
  const toolCallId = ctx.currentToolCallId ?? '';
  if (toolCallId.length > 0 && ctx.approvedToolCallIds?.has(toolCallId)) {
    return true;
  }
  if (ctx.approvedIdempotencyKeys?.has(idempotencyKey)) {
    return true;
  }
  return false;
};

export const pathExists = async (targetPath: string): Promise<boolean> => {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
};

export const isWithinResolvedRoot = (candidate: string, root: string): boolean => {
  const rel = path.relative(root, candidate);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

export const resolveDeepestExistingAncestor = async (targetPath: string): Promise<string | null> => {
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

export interface SafeNotesPathSuccess {
  ok: true;
  rootPath: string;
  resolvedPath: string;
  relativePath: string;
}

export type SafeNotesPathResult =
  | SafeNotesPathSuccess
  | { ok: false; outcome: Extract<AgentToolExecutionOutcome, { kind: 'blocked' }> };

export const resolveSafeNotesTarget = async (
  deps: Pick<NotesToolsDeps, 'getNotesRoot' | 'resolvePathInRoot'>,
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

export const isSafeSubpathWithinRoot = async (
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

const SKIPPABLE_NOTES_FS_CODES = new Set(['ENOENT', 'EACCES', 'EPERM', 'EBUSY', 'ELOOP', 'ENOTDIR']);

const isSkippableNotesFsError = (error: unknown): boolean => {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && SKIPPABLE_NOTES_FS_CODES.has(code);
};

const readNotesTreeRecursive = async (
  dirPath: string,
  rootPath: string,
  realRoot: string,
  depth: number,
  maxDepth: number,
  metaDocs?: Record<string, NoteMetaEntry>,
): Promise<NotesTreeNode[]> => {
  if (depth > maxDepth) {
    return [];
  }

  let entries;
  try {
    entries = await fs.readdir(dirPath, { withFileTypes: true });
  } catch (error) {
    if (isSkippableNotesFsError(error)) {
      return [];
    }
    throw error;
  }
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
    if (typeof entry.isSymbolicLink === 'function' && entry.isSymbolicLink()) {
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
        ? await readNotesTreeRecursive(fullPath, rootPath, realRoot, depth + 1, maxDepth, metaDocs)
        : [];
      nodes.push({
        relativePath: relPath,
        name: entry.name,
        type: 'directory',
        mtimeMs: stat.mtimeMs,
        children,
      });
    } else if (stat.isFile() && isMarkdownFileName(entry.name)) {
      const metaEntry = metaDocs?.[relPath];
      nodes.push({
        relativePath: relPath,
        name: entry.name,
        type: 'file',
        mtimeMs: stat.mtimeMs,
        ...(metaEntry?.tags && metaEntry.tags.length > 0 ? { tags: [...metaEntry.tags] } : {}),
        ...(metaEntry?.starred === true ? { starred: true } : {}),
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

export const deriveNoteTitle = (relativePath: string): string => {
  const base = path.posix.basename(relativePath);
  const ext = path.posix.extname(base);
  return ext ? base.slice(0, -ext.length) : base;
};

export interface CollectedMarkdownFile {
  relativePath: string;
  content: string;
  contentHash: string;
}

export const collectMarkdownFilesRecursive = async (
  targetAbs: string,
  rootAbs: string,
  realRoot: string,
): Promise<CollectedMarkdownFile[]> => {
  const stat = await fs.stat(targetAbs);
  if (stat.isFile()) {
    const rel = toPosixRelativePath(path.relative(rootAbs, targetAbs));
    if (!isMarkdownFileName(targetAbs)) {
      return [];
    }
    const content = await fs.readFile(targetAbs, 'utf8');
    return [{ relativePath: rel, content, contentHash: computeSha256(content) }];
  }
  if (!stat.isDirectory()) {
    return [];
  }

  const collected: CollectedMarkdownFile[] = [];
  let entries;
  try {
    entries = await fs.readdir(targetAbs, { withFileTypes: true });
  } catch (error) {
    if (isSkippableNotesFsError(error)) {
      return [];
    }
    throw error;
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.')) {
      continue;
    }
    if (typeof entry.isSymbolicLink === 'function' && entry.isSymbolicLink()) {
      continue;
    }
    const childAbs = path.join(targetAbs, entry.name);
    if (!(await isSafeSubpathWithinRoot(childAbs, realRoot))) {
      continue;
    }
    if (entry.isDirectory()) {
      collected.push(...(await collectMarkdownFilesRecursive(childAbs, rootAbs, realRoot)));
    } else if (entry.isFile() && isMarkdownFileName(entry.name)) {
      const rel = toPosixRelativePath(path.relative(rootAbs, childAbs));
      try {
        const content = await fs.readFile(childAbs, 'utf8');
        collected.push({ relativePath: rel, content, contentHash: computeSha256(content) });
      } catch (error) {
        if (!isSkippableNotesFsError(error)) {
          throw error;
        }
      }
    }
  }
  return collected;
};

export const toPosixMetaDocs = (meta: NotesLibraryMeta): Record<string, NoteMetaEntry> => {
  const docs: Record<string, NoteMetaEntry> = {};
  for (const [key, entry] of Object.entries(meta.docs)) {
    docs[toPosixRelativePath(key)] = {
      tags: [...entry.tags],
      ...(entry.starred ? { starred: true } : {}),
    };
  }
  return docs;
};

export const readMetaEntryForPosixPath = (
  meta: NotesLibraryMeta,
  posixRelPath: string,
): { tags: string[]; starred: boolean } => {
  for (const [key, entry] of Object.entries(meta.docs)) {
    if (toPosixRelativePath(key) === posixRelPath) {
      return { tags: [...entry.tags], starred: entry.starred === true };
    }
  }
  return { tags: [], starred: false };
};

export const normalizeTargetSegmentValidation = (
  rawInputPath: string,
  rootPath: string,
): { ok: true } | { ok: false; outcome: Extract<AgentToolExecutionOutcome, { kind: 'blocked' }> } => {
  try {
    resolveAndValidateTargetPath(rawInputPath, rootPath);
    return { ok: true };
  } catch (error) {
    const msg = error instanceof Error ? error.message : '目标路径格式不合法';
    return { ok: false, outcome: pathDenied(msg) };
  }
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
          includeTrash: {
            type: 'boolean',
            description: '是否同时列出受控回收目录中可恢复的已删除笔记（默认 false）',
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
      if (args.includeTrash !== undefined && typeof args.includeTrash !== 'boolean') {
        return { ok: false, error: 'includeTrash 必须是布尔值' };
      }
      return {
        ok: true,
        normalized: {
          ...(typeof args.subDir === 'string' && args.subDir.trim()
            ? { subDir: args.subDir.trim() }
            : {}),
          maxDepth,
          ...(args.includeTrash === true ? { includeTrash: true } : {}),
        },
      };
    },
    execute: async (args) => {
      const subDir = (args.subDir as string | undefined) ?? '';
      const maxDepth = args.maxDepth as number;
      const includeTrash = args.includeTrash === true;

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
      const currentMeta = await readNotesMetaFromRoot(resolved.rootPath);
      const posixMetaDocs: Record<string, NoteMetaEntry> = {};
      for (const [key, entry] of Object.entries(currentMeta.docs)) {
        posixMetaDocs[toPosixRelativePath(key)] = entry;
      }
      const entries = await readNotesTreeRecursive(
        resolved.resolvedPath,
        resolved.rootPath,
        realRoot,
        1,
        maxDepth,
        posixMetaDocs,
      );
      const trashItems = includeTrash
        ? (await readTrashManifests(resolved.rootPath)).map(({ manifest }) => ({
            trashId: manifest.trashId,
            relativePath: manifest.relativePath,
            targetType: manifest.targetType,
            deletedAt: manifest.deletedAt,
            deletedNotePaths: manifest.deletedNotePaths,
          }))
        : undefined;

      return {
        kind: 'ok',
        data: {
          rootExists: true,
          subDir: resolved.relativePath,
          entries,
          ...(includeTrash ? { trashItems: trashItems ?? [] } : {}),
        },
        summary: `已列出笔记目录${resolved.relativePath ? `「${resolved.relativePath}」` : ''}，顶层共 ${entries.length} 项${includeTrash ? `（回收目录 ${trashItems?.length ?? 0} 项）` : ''}。`,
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

      if (deps.ftsRepo && (deps.isNotesFtsInitialized ? deps.isNotesFtsInitialized() : true)) {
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
      const fsMeta = await readNotesMetaFromRoot(root);
      const fsMetaByPosix: Record<string, NoteMetaEntry> = {};
      for (const [key, entry] of Object.entries(fsMeta.docs)) {
        fsMetaByPosix[toPosixRelativePath(key)] = entry;
      }
      const results = rawHits
        .map((hit) => {
          const relativePath = toPosixRelativePath(hit.relativePath);
          const metaEntry = fsMetaByPosix[relativePath];
          return {
            relativePath,
            title: hit.title,
            matchType: hit.matchType,
            excerpt: hit.excerpt,
            tags: metaEntry?.tags ? [...metaEntry.tags] : [],
            ...(metaEntry?.starred === true ? { starred: true } : {}),
          };
        })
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
      const segmentCheck = normalizeTargetSegmentValidation(
        args.relativePath as string,
        resolved.rootPath,
      );
      if (!segmentCheck.ok) {
        return segmentCheck.outcome;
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
            expectedVersions: [
              {
                collection: 'notes',
                entityId: resolved.relativePath,
                notePath: resolved.relativePath,
                expectedContentHash: null,
              },
            ],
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
      deps.onNotesMutated?.();

      const contentHash = computeSha256(content);
      const undoToken = JSON.stringify({
        kind: 'notes-create-rollback',
        domain: 'notes',
        relativePath: resolved.relativePath,
        expectedPostWriteHash: contentHash,
      });
      return {
        kind: 'ok',
        data: {
          relativePath: resolved.relativePath,
          contentHash,
          bytesWritten: Buffer.byteLength(content, 'utf8'),
        },
        summary: `已创建笔记「${resolved.relativePath}」（${content.length} 字）。`,
        undoToken,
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

      await atomicWriteFileSafe(resolved.resolvedPath, nextResult.nextContent);
      const currentMeta = await readNotesMetaFromRoot(resolved.rootPath);
      const existingTags = readMetaEntryForPosixPath(currentMeta, resolved.relativePath).tags;
      deps.ftsRepo?.upsertNoteIndex({
        notePath: resolved.relativePath,
        title: deriveNoteTitle(resolved.relativePath),
        content: nextResult.nextContent,
        tags: existingTags,
      });
      deps.onNotesMutated?.();

      const nextHash = computeSha256(nextResult.nextContent);
      const snapshotRef = await writeNotesUndoContentSnapshot(resolved.rootPath, existingContent);
      const undoToken = JSON.stringify({
        kind: 'notes-restore-content',
        domain: 'notes',
        relativePath: resolved.relativePath,
        expectedPostWriteHash: nextHash,
        ...snapshotRef,
      });
      return {
        kind: 'ok',
        data: {
          relativePath: resolved.relativePath,
          previousContentHash: currentHash,
          contentHash: nextHash,
        },
        summary: `已向笔记「${resolved.relativePath}」追加内容。`,
        undoToken,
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

      await atomicWriteFileSafe(resolved.resolvedPath, nextContent);
      const currentMeta = await readNotesMetaFromRoot(resolved.rootPath);
      const existingTags = readMetaEntryForPosixPath(currentMeta, resolved.relativePath).tags;
      deps.ftsRepo?.upsertNoteIndex({
        notePath: resolved.relativePath,
        title: deriveNoteTitle(resolved.relativePath),
        content: nextContent,
        tags: existingTags,
      });
      deps.onNotesMutated?.();

      const nextHash = computeSha256(nextContent);
      const snapshotRef = await writeNotesUndoContentSnapshot(resolved.rootPath, existingContent);
      const undoToken = JSON.stringify({
        kind: 'notes-restore-content',
        domain: 'notes',
        relativePath: resolved.relativePath,
        expectedPostWriteHash: nextHash,
        ...snapshotRef,
      });
      return {
        kind: 'ok',
        data: {
          relativePath: resolved.relativePath,
          previousContentHash: currentHash,
          contentHash: nextHash,
        },
        summary: `已更新笔记「${resolved.relativePath}」。`,
        undoToken,
        mutatedCollections: ['notes'],
      };
    },
  };

  const metaGetTool: AgentRegisteredTool = {
    definition: {
      name: 'notes.meta_get',
      description: '读取笔记库元数据（标签 tags 与星标 starred）；传入 relativePath 查单篇，不传则返回全部笔记元数据。',
      parameters: {
        type: 'object',
        properties: {
          relativePath: {
            type: 'string',
            description: '可选目标笔记相对路径（.md）',
          },
        },
      },
    },
    riskTier: 'read',
    readOnly: true,
    validateArgs: (args): AgentToolValidationResult => {
      if (args.relativePath !== undefined && typeof args.relativePath !== 'string') {
        return { ok: false, error: 'relativePath 必须是字符串' };
      }
      const trimmed = typeof args.relativePath === 'string' ? args.relativePath.trim() : '';
      return {
        ok: true,
        normalized: trimmed.length > 0 ? { relativePath: trimmed } : {},
      };
    },
    execute: async (args) => {
      if (typeof args.relativePath === 'string') {
        const resolved = await resolveSafeNotesTarget(deps, args.relativePath, {
          requireMarkdown: true,
        });
        if (!resolved.ok) {
          return resolved.outcome;
        }
        try {
          const stat = await fs.stat(resolved.resolvedPath);
          if (!stat.isFile()) {
            return pathDenied(`目标路径不是普通文件：${resolved.relativePath}`);
          }
        } catch {
          return {
            kind: 'blocked',
            code: 'not_found',
            message: `未找到笔记文件：${resolved.relativePath}`,
            recoverable: true,
          };
        }
        const meta = await readNotesMetaFromRoot(resolved.rootPath);
        const entry = readMetaEntryForPosixPath(meta, resolved.relativePath);
        return {
          kind: 'ok',
          data: {
            relativePath: resolved.relativePath,
            tags: entry.tags,
            starred: entry.starred,
          },
          summary: `已读取笔记「${resolved.relativePath}」元数据（${entry.tags.length} 个标签）。`,
        };
      }

      const rootPath = path.resolve(await deps.getNotesRoot());
      const meta = await readNotesMetaFromRoot(rootPath);
      const docs = toPosixMetaDocs(meta);
      return {
        kind: 'ok',
        data: { docs },
        summary: `已读取笔记库元数据，共 ${Object.keys(docs).length} 篇含标签或星标笔记。`,
      };
    },
  };

  const metaSetTool: AgentRegisteredTool = {
    definition: {
      name: 'notes.meta_set',
      description: '设置指定 .md 笔记的标签（tags）与星标（starred）元数据，并同步更新全文索引标签。',
      parameters: {
        type: 'object',
        required: ['relativePath'],
        properties: {
          relativePath: { type: 'string', description: '笔记相对路径（.md）' },
          tags: {
            type: 'array',
            items: { type: 'string' },
            description: '可选完整标签列表（最多 20 个）',
          },
          starred: { type: 'boolean', description: '可选是否星标收藏' },
        },
      },
    },
    riskTier: 'tier_b',
    readOnly: false,
    validateArgs: (args): AgentToolValidationResult => {
      if (typeof args.relativePath !== 'string' || args.relativePath.trim().length === 0) {
        return { ok: false, error: 'relativePath 必须是非空字符串' };
      }
      if (args.tags === undefined && args.starred === undefined) {
        return { ok: false, error: 'tags 与 starred 至少提供一项' };
      }
      let normalizedTags: string[] | undefined;
      if (args.tags !== undefined) {
        if (!Array.isArray(args.tags) || !args.tags.every((item) => typeof item === 'string')) {
          return { ok: false, error: 'tags 必须是字符串数组' };
        }
        const seen = new Set<string>();
        normalizedTags = [];
        for (const raw of args.tags) {
          const trimmed = raw.trim();
          if (trimmed && !seen.has(trimmed)) {
            seen.add(trimmed);
            normalizedTags.push(trimmed);
          }
          if (normalizedTags.length >= 20) break;
        }
      }
      if (args.starred !== undefined && typeof args.starred !== 'boolean') {
        return { ok: false, error: 'starred 必须是布尔值' };
      }
      return {
        ok: true,
        normalized: {
          relativePath: args.relativePath.trim(),
          ...(normalizedTags !== undefined ? { tags: normalizedTags } : {}),
          ...(typeof args.starred === 'boolean' ? { starred: args.starred } : {}),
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

      let existingContent: string;
      try {
        const stat = await fs.stat(resolved.resolvedPath);
        if (!stat.isFile()) {
          return pathDenied(`目标路径不是普通文件：${resolved.relativePath}`);
        }
        existingContent = await fs.readFile(resolved.resolvedPath, 'utf8');
      } catch {
        return {
          kind: 'blocked',
          code: 'not_found',
          message: `未找到笔记文件：${resolved.relativePath}`,
          recoverable: true,
        };
      }

      const currentMeta = await readNotesMetaFromRoot(resolved.rootPath);
      const previousMeta = readMetaEntryForPosixPath(currentMeta, resolved.relativePath);
      const nextTags = Array.isArray(args.tags) ? (args.tags as string[]) : previousMeta.tags;
      const nextStarred = typeof args.starred === 'boolean' ? args.starred : previousMeta.starred;

      if (nextTags.some((tag) => containsSensitiveCredential(tag).matched)) {
        return {
          kind: 'blocked',
          code: 'permission_denied',
          message: '标签中检测到疑似敏感凭证内容，出于安全红线禁止写入。',
          recoverable: false,
        };
      }

      const toolCallId = ctx.currentToolCallId ?? '';
      const idempotencyKey = buildIdempotencyKey(
        ctx.runId,
        'notes.meta_set',
        toolCallId,
        resolved.relativePath,
      );

      if (!isToolCallApproved(ctx, idempotencyKey)) {
        return {
          kind: 'needs_approval',
          draft: {
            toolCallId,
            toolName: 'notes.meta_set',
            riskTier: 'tier_b',
            label: `更新笔记标签/星标 ${resolved.relativePath}`,
            summary: `更新「${resolved.relativePath}」的标签（${nextTags.length} 个）与星标状态（${nextStarred ? '星标' : '取消星标'}）`,
            args: {
              relativePath: resolved.relativePath,
              tags: nextTags,
              starred: nextStarred,
            },
            expectedVersions: [
              {
                collection: 'notes',
                entityId: resolved.relativePath,
                notePath: resolved.relativePath,
                expectedContentHash: computeSha256(existingContent),
              },
            ],
            idempotencyKey,
          },
        };
      }

      const nextDocs = toPosixMetaDocs(currentMeta);
      if (nextTags.length === 0 && !nextStarred) {
        delete nextDocs[resolved.relativePath];
      } else {
        nextDocs[resolved.relativePath] = {
          tags: nextTags,
          ...(nextStarred ? { starred: true } : {}),
        };
      }
      await writeNotesMetaToRoot(resolved.rootPath, { version: 1, docs: nextDocs });

      deps.ftsRepo?.upsertNoteIndex({
        notePath: resolved.relativePath,
        title: deriveNoteTitle(resolved.relativePath),
        content: existingContent,
        tags: nextTags,
      });
      deps.onNotesMutated?.();

      const undoToken = JSON.stringify({
        kind: 'notes-restore-meta',
        domain: 'notes',
        relativePath: resolved.relativePath,
        previousMeta: {
          tags: [...previousMeta.tags],
          starred: previousMeta.starred,
        },
        expectedPostWriteMeta: {
          tags: [...nextTags],
          starred: nextStarred,
        },
      });
      return {
        kind: 'ok',
        data: {
          relativePath: resolved.relativePath,
          tags: nextTags,
          starred: nextStarred,
          previousMeta,
        },
        summary: `已更新笔记「${resolved.relativePath}」的标签与星标元数据。`,
        undoToken,
        mutatedCollections: ['notes'],
      };
    },
  };

  const createDirTool: AgentRegisteredTool = {
    definition: {
      name: 'notes.create_dir',
      description: '在笔记库中安全创建新文件夹（支持多级目录）。',
      parameters: {
        type: 'object',
        required: ['relativePath'],
        properties: {
          relativePath: { type: 'string', description: '新建目录的相对路径' },
        },
      },
    },
    riskTier: 'tier_b',
    readOnly: false,
    validateArgs: (args): AgentToolValidationResult => {
      if (typeof args.relativePath !== 'string' || args.relativePath.trim().length === 0) {
        return { ok: false, error: 'relativePath 必须是非空字符串' };
      }
      return {
        ok: true,
        normalized: { relativePath: args.relativePath.trim() },
      };
    },
    execute: async (args, ctx) => {
      const resolved = await resolveSafeNotesTarget(deps, args.relativePath as string, {
        requireMarkdown: false,
      });
      if (!resolved.ok) {
        return resolved.outcome;
      }
      const segmentCheck = normalizeTargetSegmentValidation(
        args.relativePath as string,
        resolved.rootPath,
      );
      if (!segmentCheck.ok) {
        return segmentCheck.outcome;
      }
      if (await pathExists(resolved.resolvedPath)) {
        return {
          kind: 'blocked',
          code: 'version_conflict',
          message: `目录或文件「${resolved.relativePath}」已存在`,
          recoverable: true,
        };
      }

      const toolCallId = ctx.currentToolCallId ?? '';
      const idempotencyKey = buildIdempotencyKey(
        ctx.runId,
        'notes.create_dir',
        toolCallId,
        resolved.relativePath,
      );
      if (!isToolCallApproved(ctx, idempotencyKey)) {
        return {
          kind: 'needs_approval',
          draft: {
            toolCallId,
            toolName: 'notes.create_dir',
            riskTier: 'tier_b',
            label: `创建目录 ${resolved.relativePath}`,
            summary: `在笔记库新建文件夹「${resolved.relativePath}」`,
            args: { relativePath: resolved.relativePath },
            expectedVersions: [],
            idempotencyKey,
          },
        };
      }

      await fs.mkdir(resolved.rootPath, { recursive: true });
      const deepestAncestor = await resolveDeepestExistingAncestor(resolved.resolvedPath);
      const realRoot = await fs.realpath(resolved.rootPath);
      if (deepestAncestor && !(await isSafeSubpathWithinRoot(deepestAncestor, realRoot))) {
        return pathDenied('目标父目录经过符号链接越界，已拒绝创建');
      }
      await fs.mkdir(resolved.resolvedPath, { recursive: true });
      deps.onNotesMutated?.();

      const undoToken = JSON.stringify({
        kind: 'notes-delete-empty-dir',
        domain: 'notes',
        relativePath: resolved.relativePath,
      });
      return {
        kind: 'ok',
        data: {
          relativePath: resolved.relativePath,
          type: 'directory',
        },
        summary: `已创建笔记目录「${resolved.relativePath}」。`,
        undoToken,
        mutatedCollections: ['notes'],
      };
    },
  };

  const executePathTransition = async (
    toolName: 'notes.rename' | 'notes.move',
    sourceInput: string,
    targetInput: string,
    ctx: AgentToolContext,
  ): Promise<AgentToolExecutionOutcome> => {
    const sourceResolved = await resolveSafeNotesTarget(deps, sourceInput, {
      requireMarkdown: false,
    });
    if (!sourceResolved.ok) {
      return sourceResolved.outcome;
    }
    const targetResolved = await resolveSafeNotesTarget(deps, targetInput, {
      requireMarkdown: false,
    });
    if (!targetResolved.ok) {
      return targetResolved.outcome;
    }

    const targetSegmentCheck = normalizeTargetSegmentValidation(
      targetInput,
      targetResolved.rootPath,
    );
    if (!targetSegmentCheck.ok) {
      return targetSegmentCheck.outcome;
    }

    let sourceStat;
    try {
      sourceStat = await fs.stat(sourceResolved.resolvedPath);
    } catch {
      return {
        kind: 'blocked',
        code: 'not_found',
        message: `未找到源笔记或目录：${sourceResolved.relativePath}`,
        recoverable: true,
      };
    }

    if (sourceStat.isFile()) {
      if (!isMarkdownFileName(sourceResolved.resolvedPath) || !isMarkdownFileName(targetResolved.resolvedPath)) {
        return pathDenied('重命名或移动笔记文件时，源路径与目标路径都必须是 .md 文件');
      }
    }

    try {
      await assertValidMoveTarget(sourceResolved.resolvedPath, targetResolved.resolvedPath);
    } catch (error) {
      const code = (error as { code?: string })?.code;
      const msg = error instanceof Error ? error.message : '移动或重命名目标不合法';
      if (code === 'TARGET_ALREADY_EXISTS') {
        return { kind: 'blocked', code: 'version_conflict', message: msg, recoverable: true };
      }
      if (code === 'TARGET_PARENT_MISSING') {
        return { kind: 'blocked', code: 'not_found', message: msg, recoverable: true };
      }
      return { kind: 'blocked', code: 'invalid_args', message: msg, recoverable: true };
    }

    const realRoot = await fs.realpath(sourceResolved.rootPath);
    const affectedFiles = await collectMarkdownFilesRecursive(
      sourceResolved.resolvedPath,
      sourceResolved.rootPath,
      realRoot,
    );
    const currentMeta = await readNotesMetaFromRoot(sourceResolved.rootPath);
    const previousMetaDocs = toPosixMetaDocs(currentMeta);

    const toolCallId = ctx.currentToolCallId ?? '';
    const idempotencyKey = buildIdempotencyKey(
      ctx.runId,
      toolName,
      toolCallId,
      `${sourceResolved.relativePath}->${targetResolved.relativePath}`,
    );

    if (!isToolCallApproved(ctx, idempotencyKey)) {
      return {
        kind: 'needs_approval',
        draft: {
          toolCallId,
          toolName,
          riskTier: 'tier_b',
          label: `${toolName === 'notes.rename' ? '重命名' : '移动'} ${sourceResolved.relativePath}`,
          summary: `将「${sourceResolved.relativePath}」${toolName === 'notes.rename' ? '重命名' : '移动'}为「${targetResolved.relativePath}」`,
          args: {
            sourcePath: sourceResolved.relativePath,
            targetPath: targetResolved.relativePath,
          },
          expectedVersions:
            sourceStat.isFile() && affectedFiles[0]
              ? [
                  {
                    collection: 'notes',
                    entityId: sourceResolved.relativePath,
                    notePath: sourceResolved.relativePath,
                    expectedContentHash: affectedFiles[0].contentHash,
                  },
                ]
              : [],
          idempotencyKey,
        },
      };
    }

    await fs.rename(sourceResolved.resolvedPath, targetResolved.resolvedPath);
    await migrateNotesMetaOnPathChange(
      sourceResolved.rootPath,
      sourceResolved.resolvedPath,
      targetResolved.resolvedPath,
    );

    // 统一把迁移后的 note-meta 键名规范化为 POSIX 斜杠，确保跨平台查询与 FTS5 同步一致
    const migratedMeta = await readNotesMetaFromRoot(sourceResolved.rootPath);
    const normalizedMigratedDocs = toPosixMetaDocs(migratedMeta);
    await writeNotesMetaToRoot(sourceResolved.rootPath, {
      version: 1,
      docs: normalizedMigratedDocs,
    });

    const movedMappings: Array<{ from: string; to: string }> = [];
    const expectedPostWriteFiles: Array<{ relativePath: string; contentHash: string }> = [];
    for (const file of affectedFiles) {
      const oldRel = file.relativePath;
      const suffix = oldRel === sourceResolved.relativePath
        ? ''
        : oldRel.slice(sourceResolved.relativePath.length);
      const newRel = `${targetResolved.relativePath}${suffix}`;
      movedMappings.push({ from: oldRel, to: newRel });
      expectedPostWriteFiles.push({ relativePath: newRel, contentHash: file.contentHash });
      deps.ftsRepo?.removeNoteIndex(oldRel);
      const metaEntry = normalizedMigratedDocs[newRel];
      deps.ftsRepo?.upsertNoteIndex({
        notePath: newRel,
        title: deriveNoteTitle(newRel),
        content: file.content,
        tags: metaEntry?.tags ?? [],
      });
    }
    deps.onNotesMutated?.();

    const previousAffectedMetaDocs: Record<string, NoteMetaEntry> = {};
    for (const [key, entry] of Object.entries(previousMetaDocs)) {
      if (
        key === sourceResolved.relativePath
        || key.startsWith(`${sourceResolved.relativePath}/`)
      ) {
        previousAffectedMetaDocs[key] = {
          tags: [...entry.tags],
          ...(entry.starred ? { starred: true } : {}),
        };
      }
    }
    const movedType: 'directory' | 'file' = sourceStat.isDirectory() ? 'directory' : 'file';
    const undoToken = JSON.stringify({
      kind: 'notes-revert-path',
      domain: 'notes',
      sourcePath: sourceResolved.relativePath,
      targetPath: targetResolved.relativePath,
      movedType,
      previousMetaDocs: previousAffectedMetaDocs,
      expectedPostWriteFiles,
    });

    return {
      kind: 'ok',
      data: {
        sourcePath: sourceResolved.relativePath,
        targetPath: targetResolved.relativePath,
        movedType,
        movedMappings,
        previousMetaDocs,
      },
      summary: `已将「${sourceResolved.relativePath}」${toolName === 'notes.rename' ? '重命名' : '移动'}至「${targetResolved.relativePath}」。`,
      undoToken,
      mutatedCollections: ['notes'],
    };
  };

  const validateSourceAndTargetArgs = (args: Record<string, unknown>): AgentToolValidationResult => {
    const rawSource = typeof args.sourcePath === 'string'
      ? args.sourcePath
      : typeof args.oldPath === 'string'
        ? args.oldPath
        : '';
    const rawTarget = typeof args.targetPath === 'string'
      ? args.targetPath
      : typeof args.newPath === 'string'
        ? args.newPath
        : '';
    if (rawSource.trim().length === 0 || rawTarget.trim().length === 0) {
      return { ok: false, error: 'sourcePath 与 targetPath 必须是非空字符串' };
    }
    return {
      ok: true,
      normalized: {
        sourcePath: rawSource.trim(),
        targetPath: rawTarget.trim(),
      },
    };
  };

  const renameTool: AgentRegisteredTool = {
    definition: {
      name: 'notes.rename',
      description: '重命名笔记文件（.md）或文件夹，并同步更新元数据与全文索引。',
      parameters: {
        type: 'object',
        required: ['sourcePath', 'targetPath'],
        properties: {
          sourcePath: { type: 'string', description: '原相对路径' },
          targetPath: { type: 'string', description: '新相对路径' },
        },
      },
    },
    riskTier: 'tier_b',
    readOnly: false,
    validateArgs: validateSourceAndTargetArgs,
    execute: async (args, ctx) =>
      executePathTransition(
        'notes.rename',
        args.sourcePath as string,
        args.targetPath as string,
        ctx,
      ),
  };

  const moveTool: AgentRegisteredTool = {
    definition: {
      name: 'notes.move',
      description: '移动笔记文件（.md）或文件夹到目标位置，并同步更新元数据与全文索引。',
      parameters: {
        type: 'object',
        required: ['sourcePath', 'targetPath'],
        properties: {
          sourcePath: { type: 'string', description: '原相对路径' },
          targetPath: { type: 'string', description: '目标相对路径' },
        },
      },
    },
    riskTier: 'tier_b',
    readOnly: false,
    validateArgs: validateSourceAndTargetArgs,
    execute: async (args, ctx) =>
      executePathTransition(
        'notes.move',
        args.sourcePath as string,
        args.targetPath as string,
        ctx,
      ),
  };

  const softDeleteTool: AgentRegisteredTool = {
    definition: {
      name: 'notes.soft_delete',
      description: '软删除笔记文件或文件夹（移入回收站或受控回收目录），同步清理元数据与全文索引，并返回可用于还原的信息。',
      parameters: {
        type: 'object',
        required: ['relativePath'],
        properties: {
          relativePath: { type: 'string', description: '要软删除的笔记或目录相对路径' },
        },
      },
    },
    riskTier: 'tier_b',
    readOnly: false,
    validateArgs: (args): AgentToolValidationResult => {
      if (typeof args.relativePath !== 'string' || args.relativePath.trim().length === 0) {
        return { ok: false, error: 'relativePath 必须是非空字符串' };
      }
      return {
        ok: true,
        normalized: { relativePath: args.relativePath.trim() },
      };
    },
    execute: async (args, ctx) => {
      const resolved = await resolveSafeNotesTarget(deps, args.relativePath as string, {
        requireMarkdown: false,
      });
      if (!resolved.ok) {
        return resolved.outcome;
      }

      let targetStat;
      try {
        targetStat = await fs.stat(resolved.resolvedPath);
      } catch {
        return {
          kind: 'blocked',
          code: 'not_found',
          message: `未找到要删除的笔记或目录：${resolved.relativePath}`,
          recoverable: true,
        };
      }
      if (targetStat.isFile() && !isMarkdownFileName(resolved.resolvedPath)) {
        return pathDenied('仅允许软删除 .md 笔记文件或目录');
      }

      const realRoot = await fs.realpath(resolved.rootPath);
      const affectedFiles = await collectMarkdownFilesRecursive(
        resolved.resolvedPath,
        resolved.rootPath,
        realRoot,
      );
      const currentMeta = await readNotesMetaFromRoot(resolved.rootPath);
      const previousMetaDocs: Record<string, NoteMetaEntry> = {};
      for (const [key, entry] of Object.entries(toPosixMetaDocs(currentMeta))) {
        if (
          key === resolved.relativePath
          || key.startsWith(`${resolved.relativePath}/`)
        ) {
          previousMetaDocs[key] = entry;
        }
      }

      const toolCallId = ctx.currentToolCallId ?? '';
      const idempotencyKey = buildIdempotencyKey(
        ctx.runId,
        'notes.soft_delete',
        toolCallId,
        resolved.relativePath,
      );

      if (!isToolCallApproved(ctx, idempotencyKey)) {
        return {
          kind: 'needs_approval',
          draft: {
            toolCallId,
            toolName: 'notes.soft_delete',
            riskTier: 'tier_b',
            label: `软删除笔记${targetStat.isDirectory() ? '目录' : ''} ${resolved.relativePath}`,
            summary: `将「${resolved.relativePath}」移入回收目录并清理关联标签与索引`,
            args: { relativePath: resolved.relativePath },
            expectedVersions:
              targetStat.isFile() && affectedFiles[0]
                ? [
                    {
                      collection: 'notes',
                      entityId: resolved.relativePath,
                      notePath: resolved.relativePath,
                      expectedContentHash: affectedFiles[0].contentHash,
                    },
                  ]
                : [],
            idempotencyKey,
          },
        };
      }

      let trashMethod: 'system_trash' | 'controlled_trash' = 'controlled_trash';
      let trashPath = '';
      let trashId = '';
      const deletedNotePaths = affectedFiles.map((file) => file.relativePath);
      const deletedAt = deps.now ? deps.now() : ctx.nowIso;
      if (deps.trashItem) {
        await deps.trashItem(resolved.resolvedPath);
        trashMethod = 'system_trash';
      } else {
        trashId = `${deletedAt.replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`;
        const bucketDir = path.join(resolved.rootPath, NOTES_META_DIR, 'trash', trashId);
        trashPath = path.join(bucketDir, ...resolved.relativePath.split('/'));
        await fs.mkdir(path.dirname(trashPath), { recursive: true });
        await fs.rename(resolved.resolvedPath, trashPath);
        const manifest: NotesTrashManifest = {
          version: 1,
          trashId,
          relativePath: resolved.relativePath,
          targetType: targetStat.isDirectory() ? 'directory' : 'file',
          deletedAt,
          deletedNotePaths,
          previousMetaDocs,
        };
        await atomicWriteFileSafe(
          path.join(bucketDir, NOTES_TRASH_MANIFEST_FILE),
          `${JSON.stringify(manifest, null, 2)}\n`,
        );
      }

      await cleanupNotesMetaOnDelete(resolved.rootPath, resolved.resolvedPath);
      const remainingMeta = await readNotesMetaFromRoot(resolved.rootPath);
      await writeNotesMetaToRoot(resolved.rootPath, {
        version: 1,
        docs: toPosixMetaDocs(remainingMeta),
      });

      for (const notePath of deletedNotePaths) {
        deps.ftsRepo?.removeNoteIndex(notePath);
      }
      deps.onNotesMutated?.();

      const undoToken = trashMethod === 'controlled_trash' && trashId
        ? JSON.stringify({
            kind: 'notes-restore-trash',
            domain: 'notes',
            trashId,
            relativePath: resolved.relativePath,
            targetType: targetStat.isDirectory() ? 'directory' : 'file',
          })
        : undefined;

      return {
        kind: 'ok',
        data: {
          relativePath: resolved.relativePath,
          targetType: targetStat.isDirectory() ? 'directory' : 'file',
          trashMethod,
          ...(trashId ? { trashId } : {}),
          trashPath,
          deletedNotePaths,
          previousMetaDocs,
        },
        summary: `已将「${resolved.relativePath}」移入${trashMethod === 'system_trash' ? '系统回收站' : '受控回收目录'}，可按元数据恢复。`,
        ...(undoToken ? { undoToken } : {}),
        mutatedCollections: ['notes'],
      };
    },
  };

  const restoreNoteTool: AgentRegisteredTool = {
    definition: {
      name: 'notes.restore',
      description: '从受控回收目录恢复已软删除的笔记文件或目录（按 trashId 或原 relativePath 定位，自动恢复原标签/星标并重建全文索引）。',
      parameters: {
        type: 'object',
        properties: {
          trashId: { type: 'string', description: '受控回收记录 ID（可由 notes.list_tree({ includeTrash: true }) 获取）' },
          relativePath: { type: 'string', description: '被软删除笔记或目录的原相对路径（若存在多份同名删除记录则取最新一份）' },
          targetPath: { type: 'string', description: '可选恢复到的新相对路径（默认恢复到原路径）' },
        },
      },
    },
    riskTier: 'tier_b',
    readOnly: false,
    validateArgs: (args): AgentToolValidationResult => {
      const hasTrashId = typeof args.trashId === 'string' && args.trashId.trim().length > 0;
      const hasRelPath = typeof args.relativePath === 'string' && args.relativePath.trim().length > 0;
      if (!hasTrashId && !hasRelPath) {
        return { ok: false, error: 'notes.restore 必须提供 trashId 或 relativePath' };
      }
      if (args.trashId !== undefined && typeof args.trashId !== 'string') {
        return { ok: false, error: 'trashId 必须是字符串' };
      }
      if (args.relativePath !== undefined && typeof args.relativePath !== 'string') {
        return { ok: false, error: 'relativePath 必须是字符串' };
      }
      if (args.targetPath !== undefined && typeof args.targetPath !== 'string') {
        return { ok: false, error: 'targetPath 必须是字符串' };
      }
      return {
        ok: true,
        normalized: {
          ...(hasTrashId ? { trashId: (args.trashId as string).trim() } : {}),
          ...(hasRelPath ? { relativePath: toPosixRelativePath((args.relativePath as string).trim()) } : {}),
          ...(typeof args.targetPath === 'string' && args.targetPath.trim()
            ? { targetPath: toPosixRelativePath(args.targetPath.trim()) }
            : {}),
        },
      };
    },
    execute: async (args, ctx) => {
      const rootPath = path.resolve(await deps.getNotesRoot());
      const manifests = await readTrashManifests(rootPath);
      const trashId = args.trashId as string | undefined;
      const requestedRel = args.relativePath as string | undefined;
      const matched = trashId
        ? manifests.find((item) => item.manifest.trashId === trashId)
        : manifests.find((item) => item.manifest.relativePath === requestedRel);

      if (!matched) {
        return {
          kind: 'blocked',
          code: 'not_found',
          message: `未在笔记受控回收目录中找到可恢复项：${trashId ?? requestedRel ?? ''}（请先调用 notes.list_tree({ includeTrash: true }) 查看可恢复列表）`,
          recoverable: true,
        };
      }

      const restoreRelInput = (args.targetPath as string | undefined) ?? matched.manifest.relativePath;
      const targetResolved = await resolveSafeNotesTarget(deps, restoreRelInput, {
        requireMarkdown: matched.manifest.targetType === 'file',
      });
      if (!targetResolved.ok) {
        return targetResolved.outcome;
      }
      const segmentCheck = normalizeTargetSegmentValidation(restoreRelInput, targetResolved.rootPath);
      if (!segmentCheck.ok) {
        return segmentCheck.outcome;
      }
      if (await pathExists(targetResolved.resolvedPath)) {
        return {
          kind: 'blocked',
          code: 'version_conflict',
          message: `恢复目标路径「${targetResolved.relativePath}」已存在，请先移动或指定新的 targetPath。`,
          recoverable: true,
        };
      }

      const toolCallId = ctx.currentToolCallId ?? '';
      const idempotencyKey = buildIdempotencyKey(
        ctx.runId,
        'notes.restore',
        toolCallId,
        `${matched.manifest.trashId}->${targetResolved.relativePath}`,
      );
      if (!isToolCallApproved(ctx, idempotencyKey)) {
        return {
          kind: 'needs_approval',
          draft: {
            toolCallId,
            toolName: 'notes.restore',
            riskTier: 'tier_b',
            label: `恢复笔记 ${targetResolved.relativePath}`,
            summary: `从回收目录恢复「${matched.manifest.relativePath}」至「${targetResolved.relativePath}」并还原标签与索引`,
            args: {
              trashId: matched.manifest.trashId,
              relativePath: matched.manifest.relativePath,
              targetPath: targetResolved.relativePath,
            },
            expectedVersions: [],
            idempotencyKey,
          },
        };
      }

      await fs.mkdir(path.dirname(targetResolved.resolvedPath), { recursive: true });
      await fs.rename(matched.payloadPath, targetResolved.resolvedPath);

      const currentMeta = await readNotesMetaFromRoot(targetResolved.rootPath);
      const nextDocs = toPosixMetaDocs(currentMeta);
      const origPrefix = matched.manifest.relativePath;
      for (const [oldKey, metaEntry] of Object.entries(matched.manifest.previousMetaDocs ?? {})) {
        const posixOld = toPosixRelativePath(oldKey);
        const mappedKey = posixOld === origPrefix
          ? targetResolved.relativePath
          : posixOld.startsWith(`${origPrefix}/`)
            ? `${targetResolved.relativePath}${posixOld.slice(origPrefix.length)}`
            : posixOld;
        nextDocs[mappedKey] = {
          tags: [...(metaEntry.tags ?? [])],
          ...(metaEntry.starred ? { starred: true } : {}),
        };
      }
      await writeNotesMetaToRoot(targetResolved.rootPath, {
        version: 1,
        docs: nextDocs,
      });

      const realRoot = await fs.realpath(targetResolved.rootPath);
      const restoredFiles = await collectMarkdownFilesRecursive(
        targetResolved.resolvedPath,
        targetResolved.rootPath,
        realRoot,
      );
      for (const file of restoredFiles) {
        const metaEntry = nextDocs[file.relativePath];
        deps.ftsRepo?.upsertNoteIndex({
          notePath: file.relativePath,
          title: deriveNoteTitle(file.relativePath),
          content: file.content,
          tags: metaEntry?.tags ?? [],
        });
      }

      try {
        await fs.rm(matched.bucketDir, { recursive: true, force: true });
      } catch {
        // best-effort cleanup of empty trash bucket
      }
      deps.onNotesMutated?.();

      const undoToken = JSON.stringify({
        kind: 'notes-redelete-restored',
        domain: 'notes',
        relativePath: targetResolved.relativePath,
        originalTrashRelativePath: matched.manifest.relativePath,
        targetType: matched.manifest.targetType,
        expectedPostWriteFiles: restoredFiles.map((file) => ({
          relativePath: file.relativePath,
          contentHash: file.contentHash,
        })),
      });

      return {
        kind: 'ok',
        data: {
          trashId: matched.manifest.trashId,
          relativePath: targetResolved.relativePath,
          targetType: matched.manifest.targetType,
          restoredNotePaths: restoredFiles.map((f) => f.relativePath),
        },
        summary: `已从回收目录恢复「${targetResolved.relativePath}」并同步还原标签与全文索引。`,
        undoToken,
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
    metaGetTool,
    metaSetTool,
    createDirTool,
    renameTool,
    moveTool,
    softDeleteTool,
    restoreNoteTool,
  ];
};
