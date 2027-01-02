import { createHash } from 'node:crypto';
import type { Stats } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  assertNoSymlinkSegments,
  assertRealRelativePathSafe,
  isWithinRealRoot,
} from './notes/notesSecurity';
import {
  assertValidMoveTarget,
  cleanupNotesMetaOnDelete,
  isCaseOnlyRename,
  isMarkdownFileName,
  migrateNotesMetaOnPathChange,
  NOTES_META_DIR,
  readNotesMetaFromRoot,
  resolveAndValidateTargetPath,
  resolvePathInRoot as defaultResolvePathInRoot,
  searchNotes,
  validateNoteSegmentName,
  writeMergedNotesMetaToRoot,
  type NoteMetaEntry,
  type NotesLibraryMeta,
} from '../../shared/notesFsCore';
import { formatVersionConflictMessage, toUserFriendlyErrorMessage } from '../../../src/shared/ai/userFacingCopy';
import type { DBData } from '../../../src/types';
import type { AgentExpectedVersion } from '../../../src/types/aiAgent';
import type { FtsIndexRepository } from '../../storage/ftsIndexRepository';
import { atomicWriteFileSafe } from '../../external/atomicFile';
import { containsSensitiveCredential } from '../memory/memoryGuards';
import { verifyExpectedVersions } from './hitlGate';
import type {
  AgentRegisteredTool,
  AgentToolContext,
  AgentToolExecutionOutcome,
  AgentToolValidationResult,
} from './toolContract';
import { createScopedWriteMiddleware } from './toolMiddleware';
import { serializeTypedUndoToken } from './undoTypes';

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
export const NOTES_UNDO_SNAPSHOT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const NOTES_UNDO_SNAPSHOT_MAX_COUNT = 50;
export const NOTES_UNDO_SNAPSHOT_MAX_TOTAL_BYTES = 50 * 1024 * 1024;
const UNDO_SNAPSHOT_FILE_RE = /^snap_[a-f0-9]+\.md$/;
/** 单篇笔记读写、OCC 哈希与撤销快照的安全字节上限（5 MiB，与 notesFsCore 检索上限保持一致）。 */
export const MAX_NOTE_FILE_BYTES = 5 * 1024 * 1024;
/** 目录移动、删除与恢复时的总字节安全上限（50 MiB）。 */
export const MAX_NOTE_TREE_TOTAL_BYTES = 50 * 1024 * 1024;
/** 回收站 manifest 单文件读取安全上限（1 MiB）。 */
const MAX_TRASH_MANIFEST_BYTES = 1 * 1024 * 1024;

const notesRootLocks = new Map<string, Promise<unknown>>();

export const withNotesRootLock = async <T>(
  rootPath: string,
  task: () => Promise<T>,
): Promise<T> => {
  const resolvedRoot = path.resolve(rootPath);
  const key = process.platform === 'win32' ? resolvedRoot.toLowerCase() : resolvedRoot;
  const prev = notesRootLocks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => gate);
  notesRootLocks.set(key, chained);
  await prev;
  try {
    return await task();
  } finally {
    release();
    if (notesRootLocks.get(key) === chained) {
      notesRootLocks.delete(key);
    }
  }
};

export const renameNoOverwriteSafe = async (
  sourcePath: string,
  targetPath: string,
): Promise<void> => {
  const existing = await fs.lstat(targetPath).catch((error: NodeJS.ErrnoException) => {
    if (error?.code === 'ENOENT') {
      return null;
    }
    throw error;
  });
  if (existing !== null) {
    throw Object.assign(new Error('目标路径已存在，已拒绝覆盖'), { code: 'EEXIST' });
  }
  await renameWithRetry(sourcePath, targetPath);
};

const TRANSIENT_RENAME_ERROR_CODES = new Set(['EBUSY', 'EPERM', 'EACCES', 'EAGAIN']);
const RENAME_RETRY_DELAYS_MS = [30, 60, 120];

export const renameWithRetry = async (
  sourcePath: string,
  targetPath: string,
): Promise<void> => {
  let lastError: unknown;
  for (let attempt = 0; attempt <= RENAME_RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      await fs.rename(sourcePath, targetPath);
      return;
    } catch (error) {
      lastError = error;
      const code = (error as { code?: unknown } | null)?.code;
      if (
        typeof code !== 'string'
        || !TRANSIENT_RENAME_ERROR_CODES.has(code)
        || attempt === RENAME_RETRY_DELAYS_MS.length
      ) {
        throw error;
      }
      const delayMs = RENAME_RETRY_DELAYS_MS[attempt]!;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
};

export const renameCaseOnlyWithTemp = async (
  sourcePath: string,
  targetPath: string,
): Promise<void> => {
  const tempTarget = path.join(path.dirname(targetPath), `.~lm-${randomUUID().slice(0, 8)}`);
  await renameWithRetry(sourcePath, tempTarget);
  try {
    await renameWithRetry(tempTarget, targetPath);
  } catch (renameErr) {
    await renameWithRetry(tempTarget, sourcePath).catch(() => undefined);
    throw renameErr;
  }
};

export const resolveValidatedNotesRoot = async (
  getNotesRoot?: () => Promise<string | null> | string | null,
): Promise<
  | { ok: true; rootPath: string }
  | { ok: false; outcome: Extract<AgentToolExecutionOutcome, { kind: 'blocked' }> }
> => {
  if (!getNotesRoot) {
    return {
      ok: false,
      outcome: pathDenied('笔记根目录当前不可用，请先检查设置中的笔记目录配置。'),
    };
  }
  let rawRoot: string | null;
  try {
    rawRoot = await getNotesRoot();
  } catch {
    return {
      ok: false,
      outcome: pathDenied('笔记根目录当前不可用，请先检查设置中的笔记目录配置。'),
    };
  }
  if (typeof rawRoot !== 'string' || rawRoot.trim().length === 0 || rawRoot.includes('\0')) {
    return {
      ok: false,
      outcome: pathDenied('笔记根目录当前不可用，请先检查设置中的笔记目录配置。'),
    };
  }
  return { ok: true, rootPath: path.resolve(rawRoot.trim()) };
};

export const classifyNotesFsError = (
  error: unknown,
  subjectLabel: string,
): Extract<AgentToolExecutionOutcome, { kind: 'blocked' }> => {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === 'ENOENT' || code === 'ENOTDIR') {
    return {
      kind: 'blocked',
      code: 'not_found',
      message: `未找到${subjectLabel}`,
      recoverable: true,
    };
  }
  if (code === 'EACCES' || code === 'EPERM') {
    return {
      kind: 'blocked',
      code: 'permission_denied',
      message: `没有权限访问${subjectLabel}，请检查目录权限`,
      recoverable: false,
    };
  }
  if (code === 'EBUSY' || code === 'EAGAIN') {
    return {
      kind: 'blocked',
      code: 'error',
      message: `${subjectLabel}当前正被其他程序占用，请关闭占用程序后重试`,
      recoverable: true,
    };
  }
  return {
    kind: 'blocked',
    code: 'error',
    message: toUserFriendlyErrorMessage(error, `访问${subjectLabel}时发生异常，请稍后重试`),
    recoverable: true,
  };
};

export const statPathOrNullIfMissing = async (
  targetPath: string,
  subjectLabel: string,
): Promise<
  | { status: 'exists'; stat: Stats }
  | { status: 'missing' }
  | { status: 'error'; outcome: Extract<AgentToolExecutionOutcome, { kind: 'blocked' }> }
> => {
  try {
    const stat = await fs.lstat(targetPath);
    return { status: 'exists', stat };
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return { status: 'missing' };
    }
    return { status: 'error', outcome: classifyNotesFsError(error, subjectLabel) };
  }
};

export const validateNotesTreeLimits = async (
  targetAbs: string,
  boundaryRootAbs: string,
  options?: {
    skipDotNames?: boolean;
    maxSingleFileBytes?: number;
    maxTotalBytes?: number;
  },
): Promise<
  | { ok: true; totalBytes: number }
  | { ok: false; outcome: Extract<AgentToolExecutionOutcome, { kind: 'blocked' }> }
> => {
  const skipDotNames = options?.skipDotNames ?? false;
  const maxSingleFileBytes = options?.maxSingleFileBytes ?? MAX_NOTE_FILE_BYTES;
  const maxTotalBytes = options?.maxTotalBytes ?? MAX_NOTE_TREE_TOTAL_BYTES;
  let realBoundary: string;
  try {
    realBoundary = await fs.realpath(boundaryRootAbs);
  } catch (error) {
    return { ok: false, outcome: classifyNotesFsError(error, '笔记目录') };
  }

  let totalBytes = 0;
  const walk = async (currentAbs: string): Promise<Extract<AgentToolExecutionOutcome, { kind: 'blocked' }> | null> => {
    let stat;
    try {
      stat = await fs.lstat(currentAbs);
    } catch (error) {
      return classifyNotesFsError(error, '目标笔记或目录');
    }
    if (stat.isSymbolicLink()) {
      return pathDenied('检测到符号链接路径，出于安全边界已拒绝操作');
    }
    let realCurrent: string;
    try {
      realCurrent = await fs.realpath(currentAbs);
    } catch (error) {
      return classifyNotesFsError(error, '目标笔记或目录');
    }
    if (!isWithinResolvedRoot(realCurrent, realBoundary)) {
      return pathDenied('目标路径解析后越界，已拒绝操作');
    }
    if (stat.isFile()) {
      if (stat.size > maxSingleFileBytes) {
        return noteTooLargeOutcome();
      }
      totalBytes += stat.size;
      if (totalBytes > maxTotalBytes) {
        return {
          kind: 'blocked',
          code: 'validation_error',
          message: '目标目录总体积过大（超过 50 MB 上限），出于安全限制已拒绝操作。',
          recoverable: false,
        };
      }
      return null;
    }
    if (!stat.isDirectory()) {
      return pathDenied('目标包含不支持的特殊文件，已拒绝操作');
    }
    let entries;
    try {
      entries = await fs.readdir(currentAbs, { withFileTypes: true });
    } catch (error) {
      return classifyNotesFsError(error, '目标目录');
    }
    for (const entry of entries) {
      if (skipDotNames && entry.name.startsWith('.')) {
        continue;
      }
      if (typeof entry.isSymbolicLink === 'function' && entry.isSymbolicLink()) {
        return pathDenied('目录内包含符号链接，出于安全边界已拒绝操作');
      }
      const childOutcome = await walk(path.join(currentAbs, entry.name));
      if (childOutcome) {
        return childOutcome;
      }
    }
    return null;
  };

  const errOutcome = await walk(targetAbs);
  if (errOutcome) {
    return { ok: false, outcome: errOutcome };
  }
  return { ok: true, totalBytes };
};

export const safeUpsertNoteIndex = (
  ftsRepo: FtsIndexRepository | null | undefined,
  payload: { notePath: string; title: string; content: string; tags?: string[] },
): boolean => {
  if (!ftsRepo) {
    return true;
  }
  try {
    ftsRepo.upsertNoteIndex(payload);
    return true;
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    console.warn('[notesTools] FTS upsertNoteIndex failed (best-effort):', typeof code === 'string' ? code : 'error');
    return false;
  }
};

export const safeRemoveNoteIndex = (
  ftsRepo: FtsIndexRepository | null | undefined,
  notePath: string,
): boolean => {
  if (!ftsRepo) {
    return true;
  }
  try {
    ftsRepo.removeNoteIndex(notePath);
    return true;
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    console.warn('[notesTools] FTS removeNoteIndex failed (best-effort):', typeof code === 'string' ? code : 'error');
    return false;
  }
};

export const safeNotifyNotesMutated = async (
  onNotesMutated?: () => Promise<void> | void,
): Promise<void> => {
  if (!onNotesMutated) {
    return;
  }
  try {
    await onNotesMutated();
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    console.warn('[notesTools] onNotesMutated callback failed (best-effort):', typeof code === 'string' ? code : 'error');
  }
};

const pruneNotesUndoSnapshots = async (
  snapshotDir: string,
  protectedFileName?: string,
  nowMs = Date.now(),
): Promise<void> => {
  let entries;
  try {
    entries = await fs.readdir(snapshotDir, { withFileTypes: true });
  } catch {
    return;
  }
  const candidates: Array<{ name: string; fullPath: string; mtimeMs: number; size: number }> = [];
  for (const entry of entries) {
    if (!entry.isFile() || entry.isSymbolicLink() || !UNDO_SNAPSHOT_FILE_RE.test(entry.name)) {
      continue;
    }
    const fullPath = path.join(snapshotDir, entry.name);
    try {
      const stat = await fs.lstat(fullPath);
      if (stat.isSymbolicLink() || !stat.isFile()) {
        continue;
      }
      candidates.push({
        name: entry.name,
        fullPath,
        mtimeMs: stat.mtimeMs,
        size: stat.size,
      });
    } catch {
      // ignore disappearing snapshot file
    }
  }
  candidates.sort((a, b) => a.mtimeMs - b.mtimeMs);
  let remainingCount = candidates.length;
  let remainingBytes = candidates.reduce((sum, item) => sum + item.size, 0);
  for (const item of candidates) {
    if (item.name === protectedFileName) {
      continue;
    }
    const expired = nowMs - item.mtimeMs > NOTES_UNDO_SNAPSHOT_MAX_AGE_MS;
    const overLimits =
      remainingCount > NOTES_UNDO_SNAPSHOT_MAX_COUNT
      || remainingBytes > NOTES_UNDO_SNAPSHOT_MAX_TOTAL_BYTES;
    if (!expired && !overLimits) {
      continue;
    }
    try {
      await fs.unlink(item.fullPath);
      remainingCount -= 1;
      remainingBytes -= item.size;
    } catch {
      // best-effort snapshot cleanup
    }
  }
};

export class NoteFileTooLargeError extends Error {
  readonly relativePath: string;
  readonly sizeBytes: number;

  constructor(relativePath: string, sizeBytes: number) {
    super('目标笔记文件体积过大（超过 5 MB 上限），出于内存安全暂不支持直接读取或修改。');
    this.name = 'NoteFileTooLargeError';
    this.relativePath = relativePath;
    this.sizeBytes = sizeBytes;
  }
}

export const noteTooLargeOutcome = (): Extract<AgentToolExecutionOutcome, { kind: 'blocked' }> => ({
  kind: 'blocked',
  code: 'validation_error',
  message: '目标笔记文件体积过大（超过 5 MB 上限），出于内存安全暂不支持直接读取或修改。',
  recoverable: false,
});

/**
 * 在创建父目录前与创建后双重校验路径边界：
 * 拒绝任何符号链接祖先与落入 `.lifemanager/` 等点号隐藏目录的同根逃逸，避免 `mkdir` 提前在沙箱外或内部目录落盘。
 */
export const ensureSafeNotesParentDir = async (
  rootPath: string,
  targetPath: string,
): Promise<
  | { ok: true; realRoot: string; realParent: string }
  | { ok: false; reason: string }
> => {
  await fs.mkdir(rootPath, { recursive: true });
  const realRoot = await fs.realpath(rootPath);
  const targetParent = path.dirname(targetPath);

  const preSymlinkCheck = await assertNoSymlinkSegments(rootPath, targetParent);
  if (!preSymlinkCheck.ok) {
    return { ok: false, reason: preSymlinkCheck.reason };
  }
  const deepestAncestor = await resolveDeepestExistingAncestor(targetParent);
  if (!deepestAncestor) {
    return { ok: false, reason: '目标父目录路径无效，已拒绝操作' };
  }
  const realAncestor = await fs.realpath(deepestAncestor);
  const preRealCheck = assertRealRelativePathSafe(realRoot, realAncestor);
  if (!preRealCheck.ok) {
    return { ok: false, reason: preRealCheck.reason };
  }

  await fs.mkdir(targetParent, { recursive: true });

  const postSymlinkCheck = await assertNoSymlinkSegments(rootPath, targetParent);
  if (!postSymlinkCheck.ok) {
    return { ok: false, reason: postSymlinkCheck.reason };
  }
  const realParent = await fs.realpath(targetParent);
  const postRealCheck = assertRealRelativePathSafe(realRoot, realParent);
  if (!postRealCheck.ok) {
    return { ok: false, reason: postRealCheck.reason };
  }

  return { ok: true, realRoot, realParent };
};

export const writeNotesUndoContentSnapshot = async (
  rootPath: string,
  previousContent: string,
): Promise<{ previousContent: string } | { previousContentSnapshotId: string }> => {
  if (Buffer.byteLength(previousContent, 'utf8') <= NOTES_UNDO_INLINE_MAX_BYTES) {
    return { previousContent };
  }
  const resolvedRoot = path.resolve(rootPath);
  const snapshotDir = path.join(resolvedRoot, NOTES_META_DIR, NOTES_UNDO_SNAPSHOT_DIR);
  const preCheck = await assertNoSymlinkSegments(resolvedRoot, snapshotDir);
  if (!preCheck.ok) {
    throw new Error(preCheck.reason);
  }
  await fs.mkdir(snapshotDir, { recursive: true });
  const postCheck = await assertNoSymlinkSegments(resolvedRoot, snapshotDir);
  if (!postCheck.ok) {
    throw new Error(postCheck.reason);
  }
  const realRoot = await fs.realpath(resolvedRoot);
  const realSnapshotDir = await fs.realpath(snapshotDir);
  if (!isWithinResolvedRoot(realSnapshotDir, realRoot)) {
    throw new Error('撤销快照目录越界，已拒绝写入');
  }
  const snapshotId = `snap_${randomUUID().replace(/-/g, '')}`;
  const snapshotFileName = `${snapshotId}.md`;
  const snapshotFile = path.join(snapshotDir, snapshotFileName);
  await atomicWriteFileSafe(snapshotFile, previousContent);
  await pruneNotesUndoSnapshots(snapshotDir, snapshotFileName);
  return { previousContentSnapshotId: snapshotId };
};

const isSafeTrashRelativePath = (rawRel: string): string | null => {
  const trimmed = rawRel.trim();
  if (!trimmed || trimmed.includes('\0') || path.isAbsolute(trimmed) || /^[a-zA-Z]:/.test(trimmed) || /^[/\\]/.test(trimmed)) {
    return null;
  }
  const normalized = toPosixRelativePath(trimmed);
  if (normalized.endsWith('/')) {
    return null;
  }
  const segments = normalized.split('/');
  if (segments.length === 0) {
    return null;
  }
  for (const segment of segments) {
    try {
      validateNoteSegmentName(segment);
    } catch {
      return null;
    }
  }
  return segments.join('/');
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
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    const bucketDir = path.join(trashRoot, entry.name);
    const manifestPath = path.join(bucketDir, NOTES_TRASH_MANIFEST_FILE);
    try {
      const manifestStat = await fs.lstat(manifestPath).catch(() => null);
      if (
        !manifestStat
        || manifestStat.isSymbolicLink()
        || !manifestStat.isFile()
        || manifestStat.size > MAX_TRASH_MANIFEST_BYTES
      ) {
        continue;
      }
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
      const normalizedRel = isSafeTrashRelativePath(parsed.relativePath);
      if (!normalizedRel) {
        continue;
      }
      const payloadPath = path.resolve(bucketDir, ...normalizedRel.split('/'));
        const relFromBucket = path.relative(path.resolve(bucketDir), payloadPath);
        if (
          !relFromBucket
          || relFromBucket === '..'
          || relFromBucket.startsWith(`..${path.sep}`)
          || path.isAbsolute(relFromBucket)
        ) {
          continue;
        }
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

export const pathExists = async (targetPath: string): Promise<boolean> => {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
};

export const isWithinResolvedRoot = (candidate: string, root: string): boolean => {
  const caseInsensitive = process.platform === 'win32' || process.platform === 'darwin';
  const normalizedRoot = caseInsensitive ? root.toLowerCase() : root;
  const normalizedCandidate = caseInsensitive ? candidate.toLowerCase() : candidate;
  const rel = path.relative(normalizedRoot, normalizedCandidate);
  return (
    rel === ''
    || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel))
  );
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

  const rootCheck = await resolveValidatedNotesRoot(deps.getNotesRoot);
  if (!rootCheck.ok) {
    return { ok: false, outcome: rootCheck.outcome };
  }
  const resolvedRoot = rootCheck.rootPath;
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
  if (
    relativeNative === '..'
    || relativeNative.startsWith(`..${path.sep}`)
    || path.isAbsolute(relativeNative)
  ) {
    return { ok: false, outcome: pathDenied('路径越界：目标不在笔记根目录内') };
  }

  const relSegments = relativeNative === ''
    ? []
    : relativeNative.split(path.sep).filter((seg) => seg.length > 0);

  if (relSegments.some((seg) => seg === '..' || seg.startsWith('.'))) {
    return { ok: false, outcome: pathDenied('禁止访问以点号开头的隐藏目录或隐藏文件') };
  }

  for (const seg of relSegments) {
    try {
      validateNoteSegmentName(seg);
    } catch (error) {
      const msg = error instanceof Error ? error.message : '目标路径包含非法字符或保留设备名';
      return { ok: false, outcome: pathDenied(msg) };
    }
  }

  if (relativeNative === '' && !options.allowRoot) {
    return { ok: false, outcome: pathDenied('目标路径必须指向具体 Markdown 文件，不能是根目录') };
  }

  if (options.requireMarkdown && !isMarkdownFileName(candidatePath)) {
    return { ok: false, outcome: pathDenied('仅允许操作 .md 后缀的 Markdown 笔记文件') };
  }

  // 符号链接与同根隐藏目录（如 .lifemanager/）逃逸检查：逐段 lstat + realpath 相对段二次校验
  const symlinkCheck = await assertNoSymlinkSegments(resolvedRoot, candidatePath);
  if (!symlinkCheck.ok) {
    return { ok: false, outcome: pathDenied(symlinkCheck.reason) };
  }
  if (await pathExists(resolvedRoot)) {
    const realRoot = await fs.realpath(resolvedRoot);
    const deepestAncestor = await resolveDeepestExistingAncestor(candidatePath);
    if (deepestAncestor) {
      const realAncestor = await fs.realpath(deepestAncestor);
      const realCheck = assertRealRelativePathSafe(realRoot, realAncestor);
      if (!realCheck.ok) {
        return { ok: false, outcome: pathDenied(realCheck.reason) };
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
    return assertRealRelativePathSafe(realRoot, realCandidate).ok;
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
  const stat = await fs.lstat(targetAbs);
  if (stat.isSymbolicLink()) {
    return [];
  }
  if (stat.isFile()) {
    const rel = toPosixRelativePath(path.relative(rootAbs, targetAbs));
    if (!isMarkdownFileName(targetAbs)) {
      return [];
    }
    if (stat.size > MAX_NOTE_FILE_BYTES) {
      throw new NoteFileTooLargeError(rel, stat.size);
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
        const childStat = await fs.lstat(childAbs);
        if (childStat.isSymbolicLink() || !childStat.isFile()) {
          continue;
        }
        if (childStat.size > MAX_NOTE_FILE_BYTES) {
          throw new NoteFileTooLargeError(rel, childStat.size);
        }
        const content = await fs.readFile(childAbs, 'utf8');
        collected.push({ relativePath: rel, content, contentHash: computeSha256(content) });
      } catch (error) {
        if (error instanceof NoteFileTooLargeError) {
          throw error;
        }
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
  const middleware = createScopedWriteMiddleware();

  const readNoteContentHash = async (notePath: string): Promise<string | null> => {
    const resolved = await resolveSafeNotesTarget(deps, notePath, { requireMarkdown: false });
    if (!resolved.ok) {
      return null;
    }
    try {
      const stat = await fs.lstat(resolved.resolvedPath);
      if (stat.isSymbolicLink() || !stat.isFile() || stat.size > MAX_NOTE_FILE_BYTES) {
        return null;
      }
      const realRoot = await fs.realpath(resolved.rootPath);
      const realTarget = await fs.realpath(resolved.resolvedPath);
      if (!assertRealRelativePathSafe(realRoot, realTarget).ok) {
        return null;
      }
      const content = await fs.readFile(resolved.resolvedPath, 'utf8');
      return computeSha256(content);
    } catch {
      return null;
    }
  };

  const verifyNotesResumeOcc = async (
    storedExpectedVersions?: AgentExpectedVersion[],
    storedCustomOccToken?: string,
    getCurrentCustomOccToken?: () => Promise<string>,
  ): Promise<Extract<AgentToolExecutionOutcome, { kind: 'blocked' }> | null> => {
    if (storedExpectedVersions && storedExpectedVersions.length > 0) {
      for (const expectedVersion of storedExpectedVersions) {
        const isNoteTarget =
          expectedVersion.collection === 'notes' || typeof expectedVersion.notePath === 'string';
        if (!isNoteTarget) {
          continue;
        }
        const notePath = expectedVersion.notePath ?? expectedVersion.entityId;
        const resolved = await resolveSafeNotesTarget(deps, notePath, { requireMarkdown: false });
        if (!resolved.ok) {
          return resolved.outcome;
        }
        try {
          const stat = await fs.lstat(resolved.resolvedPath);
          if (stat.isSymbolicLink()) {
            return pathDenied('检测到符号链接路径，出于安全边界已拒绝访问');
          }
          if (stat.isFile() && stat.size > MAX_NOTE_FILE_BYTES) {
            return noteTooLargeOutcome();
          }
        } catch (error) {
          const code = (error as { code?: string } | null)?.code;
          if (code !== 'ENOENT' && code !== 'ENOTDIR') {
            return pathDenied('无法安全校验目标路径权限，已拒绝访问');
          }
        }
      }

      const check = await verifyExpectedVersions({
        snapshot: {} as DBData,
        expectedVersions: storedExpectedVersions,
        readNoteContentHash,
      });
      if (!check.ok) {
        return {
          kind: 'blocked',
          code: 'version_conflict',
          message: formatVersionConflictMessage(check.conflicts),
          recoverable: false,
        };
      }
    }
    if (storedCustomOccToken !== undefined && getCurrentCustomOccToken) {
      let currentToken: string;
      try {
        currentToken = await getCurrentCustomOccToken();
      } catch (error) {
        if (error instanceof NoteFileTooLargeError) {
          return noteTooLargeOutcome();
        }
        throw error;
      }
      if (currentToken !== storedCustomOccToken) {
        return {
          kind: 'blocked',
          code: 'version_conflict',
          message: '目标笔记或目录在你确认期间发生了变化，为避免覆盖最新修改，请重新查看后再试。',
          recoverable: false,
        };
      }
    }
    return null;
  };

  const listTreeTool: AgentRegisteredTool = {
    definition: {
      name: 'notes.list_tree',
      description: '列出笔记目录树与 .md 文件（忽略隐藏项）。',
      parameters: {
        type: 'object',
        properties: {
          subDir: { type: 'string' },
          maxDepth: { type: 'number' },
          includeTrash: { type: 'boolean' },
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
      } catch (error) {
        return classifyNotesFsError(error, `目录「${resolved.relativePath || subDir}」`);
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
      description: '搜索 Markdown 笔记标题与正文。',
      parameters: {
        type: 'object',
        required: ['query'],
        properties: {
          query: { type: 'string' },
          limit: { type: 'number' },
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

      const rootCheck = await resolveValidatedNotesRoot(deps.getNotesRoot);
      if (!rootCheck.ok) {
        return rootCheck.outcome;
      }
      const root = rootCheck.rootPath;

      if (deps.ftsRepo && (deps.isNotesFtsInitialized ? deps.isNotesFtsInitialized() : true)) {
        let ftsCandidates: Array<{
          relativePath: string;
          title: string;
          excerpt: string;
          tags: string[];
          score: number;
          matchSource: string;
        }> = [];
        let ftsFailed = false;
        try {
          ftsCandidates = deps.ftsRepo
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
        } catch (error) {
          ftsFailed = true;
          const code = (error as { code?: unknown } | null)?.code;
          console.warn('[notesTools] FTS searchNotes failed, falling back to FS:', typeof code === 'string' ? code : 'error');
        }
        if (!ftsFailed) {
          const realRoot = await fs.realpath(root).catch(() => null);
          const ftsHits: typeof ftsCandidates = [];
          if (realRoot) {
            for (const hit of ftsCandidates) {
              const absPath = path.resolve(root, ...hit.relativePath.split('/'));
              if (!isWithinResolvedRoot(absPath, root)) {
                continue;
              }
              try {
                const segCheck = await assertNoSymlinkSegments(root, absPath);
                if (!segCheck.ok) {
                  continue;
                }
                const stat = await fs.lstat(absPath);
                if (stat.isSymbolicLink() || !stat.isFile()) {
                  continue;
                }
                const realTarget = await fs.realpath(absPath);
                const realCheck = assertRealRelativePathSafe(realRoot, realTarget);
                if (!realCheck.ok) {
                  continue;
                }
                ftsHits.push(hit);
              } catch {
                // Skip stale, symlink-escaped, or inaccessible FTS entry
              }
            }
          }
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
      }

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
      let fsMeta: NotesLibraryMeta = { version: 1, docs: {} };
      try {
        fsMeta = await readNotesMetaFromRoot(root);
      } catch (error) {
        const code = (error as { code?: unknown } | null)?.code;
        console.warn('[notesTools] readNotesMetaFromRoot failed during search (best-effort):', typeof code === 'string' ? code : 'error');
      }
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
      description: '读取 .md 笔记完整内容、行号范围或标题章节及内容哈希。',
      parameters: {
        type: 'object',
        required: ['relativePath'],
        properties: {
          relativePath: { type: 'string' },
          startLine: { type: 'number' },
          endLine: { type: 'number' },
          heading: { type: 'string' },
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
        stat = await fs.lstat(resolved.resolvedPath);
      } catch (error) {
        return classifyNotesFsError(error, `笔记文件「${resolved.relativePath}」`);
      }
      if (stat.isSymbolicLink() || !stat.isFile()) {
        return pathDenied(`目标路径不是普通文件：${resolved.relativePath}`);
      }
      if (stat.size > MAX_NOTE_FILE_BYTES) {
        return noteTooLargeOutcome();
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
      description: '新建 .md 笔记（需确认，已存在则拒绝）。',
      parameters: {
        type: 'object',
        required: ['relativePath', 'content'],
        properties: {
          relativePath: { type: 'string' },
          content: { type: 'string' },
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
    execute: async (args, ctx) =>
      middleware.run({
        toolName: 'notes.create_note',
        defaultRiskTier: 'tier_b',
        rawArgs: args,
        normalizedArgs: args,
        ctx,
        verifyResumeOcc: ({ storedExpectedVersions }) =>
          verifyNotesResumeOcc(storedExpectedVersions),
        prepare: async () => {
          const resolved = await resolveSafeNotesTarget(deps, args.relativePath as string, {
            requireMarkdown: true,
          });
          if (!resolved.ok) {
            return { ok: false, outcome: resolved.outcome };
          }
          const segmentCheck = normalizeTargetSegmentValidation(
            args.relativePath as string,
            resolved.rootPath,
          );
          if (!segmentCheck.ok) {
            return { ok: false, outcome: segmentCheck.outcome };
          }

          const content = args.content as string;
          if (Buffer.byteLength(content, 'utf8') > MAX_NOTE_FILE_BYTES) {
            return { ok: false, outcome: noteTooLargeOutcome() };
          }
          if (containsSensitiveCredential(content).matched) {
            return {
              ok: false,
              outcome: {
                kind: 'blocked',
                code: 'permission_denied',
                message: '检测到疑似明文密码、密钥或银行卡等高敏凭证，出于安全红线禁止写入本地笔记。',
                recoverable: false,
              },
            };
          }
          if (await pathExists(resolved.resolvedPath)) {
            return {
              ok: false,
              outcome: {
                kind: 'blocked',
                code: 'version_conflict',
                message: `笔记「${resolved.relativePath}」已存在，请改用更新或追加工具`,
                recoverable: true,
              },
            };
          }

          return {
            ok: true,
            plan: {
              label: `创建笔记 ${resolved.relativePath}`,
              summary: `在笔记库新建「${resolved.relativePath}」（${content.length} 字）`,
              draftArgs: {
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
              execute: async () => {
                const parentSafe = await ensureSafeNotesParentDir(
                  resolved.rootPath,
                  resolved.resolvedPath,
                );
                if (!parentSafe.ok) {
                  return pathDenied(parentSafe.reason);
                }
                const targetSymlinkCheck = await assertNoSymlinkSegments(
                  resolved.rootPath,
                  resolved.resolvedPath,
                );
                if (!targetSymlinkCheck.ok) {
                  return pathDenied(targetSymlinkCheck.reason);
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

                safeUpsertNoteIndex(deps.ftsRepo, {
                  notePath: resolved.relativePath,
                  title: deriveNoteTitle(resolved.relativePath),
                  content,
                });
                await safeNotifyNotesMutated(deps.onNotesMutated);

                const contentHash = computeSha256(content);
                const undoToken = serializeTypedUndoToken({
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
            },
          };
        },
      }),
  };

  const appendToNoteTool: AgentRegisteredTool = {
    definition: {
      name: 'notes.append_to_note',
      description: '向已有 .md 笔记末尾或指定标题章节追加内容（需确认）。',
      parameters: {
        type: 'object',
        required: ['relativePath', 'content'],
        properties: {
          relativePath: { type: 'string' },
          content: { type: 'string' },
          heading: { type: 'string' },
          expectedContentHash: { type: 'string' },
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
    execute: async (args, ctx) =>
      middleware.run({
        toolName: 'notes.append_to_note',
        defaultRiskTier: 'tier_b',
        rawArgs: args,
        normalizedArgs: args,
        ctx,
        verifyResumeOcc: ({ storedExpectedVersions }) =>
          verifyNotesResumeOcc(storedExpectedVersions),
        prepare: async () => {
          const resolved = await resolveSafeNotesTarget(deps, args.relativePath as string, {
            requireMarkdown: true,
          });
          if (!resolved.ok) {
            return { ok: false, outcome: resolved.outcome };
          }

          let stat;
          try {
            stat = await fs.lstat(resolved.resolvedPath);
          } catch (error) {
            return {
              ok: false,
              outcome: classifyNotesFsError(error, `笔记「${resolved.relativePath}」`),
            };
          }
          if (stat.isSymbolicLink() || !stat.isFile()) {
            return { ok: false, outcome: pathDenied(`目标路径不是普通文件：${resolved.relativePath}`) };
          }
          if (stat.size > MAX_NOTE_FILE_BYTES) {
            return { ok: false, outcome: noteTooLargeOutcome() };
          }

          const existingContent = await fs.readFile(resolved.resolvedPath, 'utf8');
          const currentHash = computeSha256(existingContent);
          const expectedHash = args.expectedContentHash as string | undefined;
          if (expectedHash && expectedHash !== currentHash) {
            return {
              ok: false,
              outcome: {
                kind: 'blocked',
                code: 'version_conflict',
                message: `笔记「${resolved.relativePath}」刚刚在别处被修改过，为避免覆盖最新内容，请先重新查看后再修改`,
                recoverable: true,
              },
            };
          }

          const content = args.content as string;
          if (Buffer.byteLength(content, 'utf8') > MAX_NOTE_FILE_BYTES) {
            return { ok: false, outcome: noteTooLargeOutcome() };
          }
          if (containsSensitiveCredential(content).matched) {
            return {
              ok: false,
              outcome: {
                kind: 'blocked',
                code: 'permission_denied',
                message: '检测到疑似明文密码、密钥或银行卡等高敏凭证，出于安全红线禁止追加到本地笔记。',
                recoverable: false,
              },
            };
          }
          const heading = args.heading as string | undefined;
          const nextResult = appendContentToSection(existingContent, content, heading);
          if (!nextResult.ok) {
            return {
              ok: false,
              outcome: {
                kind: 'blocked',
                code: 'not_found',
                message: nextResult.message,
                recoverable: true,
              },
            };
          }
          if (Buffer.byteLength(nextResult.nextContent, 'utf8') > MAX_NOTE_FILE_BYTES) {
            return { ok: false, outcome: noteTooLargeOutcome() };
          }

          return {
            ok: true,
            plan: {
              label: `追加笔记 ${resolved.relativePath}`,
              summary: heading
                ? `向「${resolved.relativePath}」的「${heading}」章节追加 ${content.length} 字`
                : `向「${resolved.relativePath}」末尾追加 ${content.length} 字`,
              draftArgs: {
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
              execute: async () => {
                const liveCheck = await withNotesRootLock(resolved.rootPath, async () => {
                  const targetSymlinkCheck = await assertNoSymlinkSegments(
                    resolved.rootPath,
                    resolved.resolvedPath,
                  );
                  if (!targetSymlinkCheck.ok) {
                    return { ok: false as const, outcome: pathDenied(targetSymlinkCheck.reason) };
                  }
                  const realRoot = await fs.realpath(resolved.rootPath);
                  const realTarget = await fs.realpath(resolved.resolvedPath);
                  const realCheck = assertRealRelativePathSafe(realRoot, realTarget);
                  if (!realCheck.ok) {
                    return { ok: false as const, outcome: pathDenied(realCheck.reason) };
                  }
                  const latestStat = await fs.lstat(resolved.resolvedPath).catch((error) => error as NodeJS.ErrnoException);
                  if (latestStat instanceof Error) {
                    return { ok: false as const, outcome: classifyNotesFsError(latestStat, `笔记「${resolved.relativePath}」`) };
                  }
                  if (latestStat.isSymbolicLink() || !latestStat.isFile()) {
                    return { ok: false as const, outcome: pathDenied(`目标路径不是普通文件：${resolved.relativePath}`) };
                  }
                  if (latestStat.size > MAX_NOTE_FILE_BYTES) {
                    return { ok: false as const, outcome: noteTooLargeOutcome() };
                  }
                  const latestContent = await fs.readFile(resolved.resolvedPath, 'utf8');
                  if (computeSha256(latestContent) !== currentHash) {
                    return {
                      ok: false as const,
                      outcome: {
                        kind: 'blocked' as const,
                        code: 'version_conflict' as const,
                        message: `笔记「${resolved.relativePath}」刚刚在别处被修改过，为避免覆盖最新内容，请先重新查看后再追加`,
                        recoverable: true,
                      },
                    };
                  }
                  const snapshotRef = await writeNotesUndoContentSnapshot(resolved.rootPath, existingContent);
                  try {
                    await atomicWriteFileSafe(resolved.resolvedPath, nextResult.nextContent);
                  } catch (writeError) {
                    if ('previousContentSnapshotId' in snapshotRef) {
                      const snapFile = path.join(
                        resolved.rootPath,
                        NOTES_META_DIR,
                        NOTES_UNDO_SNAPSHOT_DIR,
                        `${snapshotRef.previousContentSnapshotId}.md`,
                      );
                      await fs.unlink(snapFile).catch(() => undefined);
                    }
                    throw writeError;
                  }
                  return { ok: true as const, snapshotRef };
                });
                if (!liveCheck.ok) {
                  return liveCheck.outcome;
                }
                const snapshotRef = liveCheck.snapshotRef;
                let existingTags: string[] = [];
                try {
                  const currentMeta = await readNotesMetaFromRoot(resolved.rootPath);
                  existingTags = readMetaEntryForPosixPath(currentMeta, resolved.relativePath).tags;
                } catch {
                  // best-effort metadata read for FTS indexing
                }
                safeUpsertNoteIndex(deps.ftsRepo, {
                  notePath: resolved.relativePath,
                  title: deriveNoteTitle(resolved.relativePath),
                  content: nextResult.nextContent,
                  tags: existingTags,
                });
                await safeNotifyNotesMutated(deps.onNotesMutated);

                const nextHash = computeSha256(nextResult.nextContent);
                const undoToken = serializeTypedUndoToken({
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
            },
          };
        },
      }),
  };

  const updateNoteTool: AgentRegisteredTool = {
    definition: {
      name: 'notes.update_note',
      description: '更新已有 .md 笔记（整篇替换 content 或精确片段替换 searchReplace，需确认）。',
      parameters: {
        type: 'object',
        required: ['relativePath'],
        properties: {
          relativePath: { type: 'string' },
          content: { type: 'string' },
          searchReplace: {
            type: 'object',
            required: ['oldText', 'newText'],
            properties: {
              oldText: { type: 'string' },
              newText: { type: 'string' },
            },
          },
          expectedContentHash: { type: 'string' },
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
    execute: async (args, ctx) =>
      middleware.run({
        toolName: 'notes.update_note',
        defaultRiskTier: 'tier_b',
        rawArgs: args,
        normalizedArgs: args,
        ctx,
        verifyResumeOcc: ({ storedExpectedVersions }) =>
          verifyNotesResumeOcc(storedExpectedVersions),
        prepare: async () => {
          const resolved = await resolveSafeNotesTarget(deps, args.relativePath as string, {
            requireMarkdown: true,
          });
          if (!resolved.ok) {
            return { ok: false, outcome: resolved.outcome };
          }

          let stat;
          try {
            stat = await fs.lstat(resolved.resolvedPath);
          } catch (error) {
            return {
              ok: false,
              outcome: classifyNotesFsError(error, `笔记「${resolved.relativePath}」`),
            };
          }
          if (stat.isSymbolicLink() || !stat.isFile()) {
            return { ok: false, outcome: pathDenied(`目标路径不是普通文件：${resolved.relativePath}`) };
          }
          if (stat.size > MAX_NOTE_FILE_BYTES) {
            return { ok: false, outcome: noteTooLargeOutcome() };
          }

          const existingContent = await fs.readFile(resolved.resolvedPath, 'utf8');
          const currentHash = computeSha256(existingContent);
          const expectedHash = args.expectedContentHash as string | undefined;
          if (expectedHash && expectedHash !== currentHash) {
            return {
              ok: false,
              outcome: {
                kind: 'blocked',
                code: 'version_conflict',
                message: `笔记「${resolved.relativePath}」刚刚在别处被修改过，为避免覆盖最新内容，请先重新查看后再修改`,
                recoverable: true,
              },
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
                ok: false,
                outcome: {
                  kind: 'blocked',
                  code: replaced.code,
                  message: replaced.message,
                  recoverable: true,
                },
              };
            }
            nextContent = replaced.nextContent;
          } else {
            nextContent = args.content as string;
          }
          if (Buffer.byteLength(nextContent, 'utf8') > MAX_NOTE_FILE_BYTES) {
            return { ok: false, outcome: noteTooLargeOutcome() };
          }
          if (containsSensitiveCredential(searchReplace ? searchReplace.newText : nextContent).matched) {
            return {
              ok: false,
              outcome: {
                kind: 'blocked',
                code: 'permission_denied',
                message: '检测到疑似明文密码、密钥或银行卡等高敏凭证，出于安全红线禁止写入本地笔记。',
                recoverable: false,
              },
            };
          }

          return {
            ok: true,
            plan: {
              label: `更新笔记 ${resolved.relativePath}`,
              summary: searchReplace
                ? `局部替换笔记「${resolved.relativePath}」中的指定片段`
                : `整篇更新笔记「${resolved.relativePath}」（${nextContent.length} 字）`,
              draftArgs: {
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
              execute: async () => {
                const liveCheck = await withNotesRootLock(resolved.rootPath, async () => {
                  const targetSymlinkCheck = await assertNoSymlinkSegments(
                    resolved.rootPath,
                    resolved.resolvedPath,
                  );
                  if (!targetSymlinkCheck.ok) {
                    return { ok: false as const, outcome: pathDenied(targetSymlinkCheck.reason) };
                  }
                  const realRoot = await fs.realpath(resolved.rootPath);
                  const realTarget = await fs.realpath(resolved.resolvedPath);
                  const realCheck = assertRealRelativePathSafe(realRoot, realTarget);
                  if (!realCheck.ok) {
                    return { ok: false as const, outcome: pathDenied(realCheck.reason) };
                  }
                  const latestStat = await fs.lstat(resolved.resolvedPath).catch((error) => error as NodeJS.ErrnoException);
                  if (latestStat instanceof Error) {
                    return { ok: false as const, outcome: classifyNotesFsError(latestStat, `笔记「${resolved.relativePath}」`) };
                  }
                  if (latestStat.isSymbolicLink() || !latestStat.isFile()) {
                    return { ok: false as const, outcome: pathDenied(`目标路径不是普通文件：${resolved.relativePath}`) };
                  }
                  if (latestStat.size > MAX_NOTE_FILE_BYTES) {
                    return { ok: false as const, outcome: noteTooLargeOutcome() };
                  }
                  const latestContent = await fs.readFile(resolved.resolvedPath, 'utf8');
                  if (computeSha256(latestContent) !== currentHash) {
                    return {
                      ok: false as const,
                      outcome: {
                        kind: 'blocked' as const,
                        code: 'version_conflict' as const,
                        message: `笔记「${resolved.relativePath}」刚刚在别处被修改过，为避免覆盖最新内容，请先重新查看后再修改`,
                        recoverable: true,
                      },
                    };
                  }
                  const snapshotRef = await writeNotesUndoContentSnapshot(resolved.rootPath, existingContent);
                  try {
                    await atomicWriteFileSafe(resolved.resolvedPath, nextContent);
                  } catch (writeError) {
                    if ('previousContentSnapshotId' in snapshotRef) {
                      const snapFile = path.join(
                        resolved.rootPath,
                        NOTES_META_DIR,
                        NOTES_UNDO_SNAPSHOT_DIR,
                        `${snapshotRef.previousContentSnapshotId}.md`,
                      );
                      await fs.unlink(snapFile).catch(() => undefined);
                    }
                    throw writeError;
                  }
                  return { ok: true as const, snapshotRef };
                });
                if (!liveCheck.ok) {
                  return liveCheck.outcome;
                }
                const snapshotRef = liveCheck.snapshotRef;
                let existingTags: string[] = [];
                try {
                  const currentMeta = await readNotesMetaFromRoot(resolved.rootPath);
                  existingTags = readMetaEntryForPosixPath(currentMeta, resolved.relativePath).tags;
                } catch {
                  // best-effort metadata read for FTS indexing
                }
                safeUpsertNoteIndex(deps.ftsRepo, {
                  notePath: resolved.relativePath,
                  title: deriveNoteTitle(resolved.relativePath),
                  content: nextContent,
                  tags: existingTags,
                });
                await safeNotifyNotesMutated(deps.onNotesMutated);

                const nextHash = computeSha256(nextContent);
                const undoToken = serializeTypedUndoToken({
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
            },
          };
        },
      }),
  };

  const metaGetTool: AgentRegisteredTool = {
    definition: {
      name: 'notes.meta_get',
      description: '读取笔记标签与星标元数据。',
      parameters: {
        type: 'object',
        properties: {
          relativePath: { type: 'string' },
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
        } catch (error) {
          return classifyNotesFsError(error, `笔记文件「${resolved.relativePath}」`);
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

      const rootCheck = await resolveValidatedNotesRoot(deps.getNotesRoot);
      if (!rootCheck.ok) {
        return rootCheck.outcome;
      }
      const rootPath = rootCheck.rootPath;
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
      description: '设置 .md 笔记的标签与星标（需确认）。',
      parameters: {
        type: 'object',
        required: ['relativePath'],
        properties: {
          relativePath: { type: 'string' },
          tags: { type: 'array', items: { type: 'string' } },
          starred: { type: 'boolean' },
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
    execute: async (args, ctx) =>
      middleware.run({
        toolName: 'notes.meta_set',
        defaultRiskTier: 'tier_b',
        rawArgs: args,
        normalizedArgs: args,
        ctx,
        verifyResumeOcc: ({ storedExpectedVersions, storedCustomOccToken }) =>
          verifyNotesResumeOcc(storedExpectedVersions, storedCustomOccToken, async () => {
            const res = await resolveSafeNotesTarget(deps, args.relativePath as string, {
              requireMarkdown: true,
            });
            if (!res.ok) return 'invalid';
            const liveMeta = await readNotesMetaFromRoot(res.rootPath);
            return computeSha256(JSON.stringify(readMetaEntryForPosixPath(liveMeta, res.relativePath)));
          }),
        prepare: async () => {
          const resolved = await resolveSafeNotesTarget(deps, args.relativePath as string, {
            requireMarkdown: true,
          });
          if (!resolved.ok) {
            return { ok: false, outcome: resolved.outcome };
          }

          let existingContent: string;
          try {
            const stat = await fs.lstat(resolved.resolvedPath);
            if (stat.isSymbolicLink() || !stat.isFile()) {
              return { ok: false, outcome: pathDenied(`目标路径不是普通文件：${resolved.relativePath}`) };
            }
            if (stat.size > MAX_NOTE_FILE_BYTES) {
              return { ok: false, outcome: noteTooLargeOutcome() };
            }
            existingContent = await fs.readFile(resolved.resolvedPath, 'utf8');
          } catch (error) {
            return {
              ok: false,
              outcome: classifyNotesFsError(error, `笔记文件「${resolved.relativePath}」`),
            };
          }

          const currentMeta = await readNotesMetaFromRoot(resolved.rootPath);
          const previousMeta = readMetaEntryForPosixPath(currentMeta, resolved.relativePath);
          const nextTags = Array.isArray(args.tags) ? (args.tags as string[]) : previousMeta.tags;
          const nextStarred = typeof args.starred === 'boolean' ? args.starred : previousMeta.starred;

          if (nextTags.some((tag) => containsSensitiveCredential(tag).matched)) {
            return {
              ok: false,
              outcome: {
                kind: 'blocked',
                code: 'permission_denied',
                message: '标签中检测到疑似敏感凭证内容，出于安全红线禁止写入。',
                recoverable: false,
              },
            };
          }

          return {
            ok: true,
            plan: {
              label: `更新笔记标签/星标 ${resolved.relativePath}`,
              summary: `更新「${resolved.relativePath}」的标签（${nextTags.length} 个）与星标状态（${nextStarred ? '星标' : '取消星标'}）`,
              draftArgs: {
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
              customOccToken: computeSha256(JSON.stringify(previousMeta)),
              execute: async () => {
                const liveMetaBeforeWrite = await readNotesMetaFromRoot(resolved.rootPath);
                const liveEntry = readMetaEntryForPosixPath(liveMetaBeforeWrite, resolved.relativePath);
                const expectedToken = computeSha256(JSON.stringify(previousMeta));
                if (computeSha256(JSON.stringify(liveEntry)) !== expectedToken) {
                  return {
                    kind: 'blocked',
                    code: 'version_conflict',
                    message: '目标笔记的标签或星标在你确认期间发生了变化，为避免覆盖最新修改，请重新查看后再试。',
                    recoverable: false,
                  };
                }
                const nextEntry: NoteMetaEntry | null = nextTags.length === 0 && !nextStarred
                  ? null
                  : {
                      tags: nextTags,
                      ...(nextStarred ? { starred: true } : {}),
                    };
                await writeMergedNotesMetaToRoot(resolved.rootPath, {
                  version: 1,
                  docs: { [resolved.relativePath]: nextEntry },
                });

                safeUpsertNoteIndex(deps.ftsRepo, {
                  notePath: resolved.relativePath,
                  title: deriveNoteTitle(resolved.relativePath),
                  content: existingContent,
                  tags: nextTags,
                });
                await safeNotifyNotesMutated(deps.onNotesMutated);

                const undoToken = serializeTypedUndoToken({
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
            },
          };
        },
      }),
  };

  const createDirTool: AgentRegisteredTool = {
    definition: {
      name: 'notes.create_dir',
      description: '新建笔记目录（需确认）。',
      parameters: {
        type: 'object',
        required: ['relativePath'],
        properties: {
          relativePath: { type: 'string' },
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
    execute: async (args, ctx) =>
      middleware.run({
        toolName: 'notes.create_dir',
        defaultRiskTier: 'tier_b',
        rawArgs: args,
        normalizedArgs: args,
        ctx,
        verifyResumeOcc: ({ storedExpectedVersions, storedCustomOccToken }) =>
          verifyNotesResumeOcc(storedExpectedVersions, storedCustomOccToken, async () => {
            const res = await resolveSafeNotesTarget(deps, args.relativePath as string, {
              requireMarkdown: false,
            });
            if (!res.ok) return 'invalid';
            return (await pathExists(res.resolvedPath)) ? 'exists' : 'absent';
          }),
        prepare: async () => {
          const resolved = await resolveSafeNotesTarget(deps, args.relativePath as string, {
            requireMarkdown: false,
          });
          if (!resolved.ok) {
            return { ok: false, outcome: resolved.outcome };
          }
          const segmentCheck = normalizeTargetSegmentValidation(
            args.relativePath as string,
            resolved.rootPath,
          );
          if (!segmentCheck.ok) {
            return { ok: false, outcome: segmentCheck.outcome };
          }
          if (await pathExists(resolved.resolvedPath)) {
            return {
              ok: false,
              outcome: {
                kind: 'blocked',
                code: 'version_conflict',
                message: `目录或文件「${resolved.relativePath}」已存在`,
                recoverable: true,
              },
            };
          }

          return {
            ok: true,
            plan: {
              label: `创建目录 ${resolved.relativePath}`,
              summary: `在笔记库新建文件夹「${resolved.relativePath}」`,
              draftArgs: { relativePath: resolved.relativePath },
              expectedVersions: [
                {
                  collection: 'notes',
                  entityId: resolved.relativePath,
                  notePath: resolved.relativePath,
                  expectedContentHash: null,
                },
              ],
              customOccToken: 'absent',
              execute: async () => {
                const parentSafe = await ensureSafeNotesParentDir(
                  resolved.rootPath,
                  resolved.resolvedPath,
                );
                if (!parentSafe.ok) {
                  return pathDenied(parentSafe.reason);
                }
                const targetSymlinkCheck = await assertNoSymlinkSegments(
                  resolved.rootPath,
                  resolved.resolvedPath,
                );
                if (!targetSymlinkCheck.ok) {
                  return pathDenied(targetSymlinkCheck.reason);
                }
                await fs.mkdir(resolved.resolvedPath, { recursive: true });
                const realCreated = await fs.realpath(resolved.resolvedPath);
                const realCreatedCheck = assertRealRelativePathSafe(parentSafe.realRoot, realCreated);
                if (!realCreatedCheck.ok) {
                  return pathDenied(realCreatedCheck.reason);
                }
                await safeNotifyNotesMutated(deps.onNotesMutated);

                const undoToken = serializeTypedUndoToken({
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
            },
          };
        },
      }),
  };

  const computePathTreeFingerprint = async (
    targetAbs: string,
    rootAbs: string,
  ): Promise<string> => {
    try {
      const st = await fs.lstat(targetAbs);
      if (st.isSymbolicLink()) {
        return 'invalid';
      }
      const realRoot = await fs.realpath(rootAbs);
      const realTarget = await fs.realpath(targetAbs);
      if (!assertRealRelativePathSafe(realRoot, realTarget).ok) {
        return 'invalid';
      }
      const files = await collectMarkdownFilesRecursive(targetAbs, rootAbs, realRoot);
      const entries = files
        .map((f) => [f.relativePath, f.contentHash])
        .sort((a, b) => a[0].localeCompare(b[0]));
      return computeSha256(JSON.stringify({ type: st.isDirectory() ? 'dir' : 'file', entries }));
    } catch (error) {
      if (error instanceof NoteFileTooLargeError) {
        throw error;
      }
      const code = (error as { code?: unknown } | null)?.code;
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        return 'missing';
      }
      return 'invalid';
    }
  };

  const executePathTransition = async (
    toolName: 'notes.rename' | 'notes.move',
    sourceInput: string,
    targetInput: string,
    ctx: AgentToolContext,
  ): Promise<AgentToolExecutionOutcome> =>
    middleware.run({
      toolName,
      defaultRiskTier: 'tier_b',
      rawArgs: { sourcePath: sourceInput, targetPath: targetInput },
      normalizedArgs: { sourcePath: sourceInput, targetPath: targetInput },
      ctx,
      verifyResumeOcc: ({ storedExpectedVersions, storedCustomOccToken }) =>
        verifyNotesResumeOcc(storedExpectedVersions, storedCustomOccToken, async () => {
          const srcRes = await resolveSafeNotesTarget(deps, sourceInput, { requireMarkdown: false });
          const dstRes = await resolveSafeNotesTarget(deps, targetInput, { requireMarkdown: false });
          if (!srcRes.ok || !dstRes.ok) return 'invalid';
          let srcFp: string;
          try {
            srcFp = await computePathTreeFingerprint(srcRes.resolvedPath, srcRes.rootPath);
          } catch (error) {
            if (error instanceof NoteFileTooLargeError) {
              return 'invalid';
            }
            throw error;
          }
          if (srcFp === 'invalid') return 'invalid';
          const dstExists = isCaseOnlyRename(srcRes.resolvedPath, dstRes.resolvedPath)
            ? false
            : await pathExists(dstRes.resolvedPath);
          return computeSha256(JSON.stringify({ srcFp, dstExists }));
        }),
      prepare: async () => {
        const sourceResolved = await resolveSafeNotesTarget(deps, sourceInput, {
          requireMarkdown: false,
        });
        if (!sourceResolved.ok) {
          return { ok: false, outcome: sourceResolved.outcome };
        }
        const targetResolved = await resolveSafeNotesTarget(deps, targetInput, {
          requireMarkdown: false,
        });
        if (!targetResolved.ok) {
          return { ok: false, outcome: targetResolved.outcome };
        }

        const targetSegmentCheck = normalizeTargetSegmentValidation(
          targetInput,
          targetResolved.rootPath,
        );
        if (!targetSegmentCheck.ok) {
          return { ok: false, outcome: targetSegmentCheck.outcome };
        }

        let sourceStat;
        try {
          sourceStat = await fs.stat(sourceResolved.resolvedPath);
        } catch (error) {
          return {
            ok: false,
            outcome: classifyNotesFsError(error, `源笔记或目录「${sourceResolved.relativePath}」`),
          };
        }

        if (sourceStat.isFile()) {
          if (!isMarkdownFileName(sourceResolved.resolvedPath) || !isMarkdownFileName(targetResolved.resolvedPath)) {
            return {
              ok: false,
              outcome: pathDenied('重命名或移动笔记文件时，源路径与目标路径都必须是 .md 文件'),
            };
          }
        }

        const caseOnlyRename = isCaseOnlyRename(
          sourceResolved.resolvedPath,
          targetResolved.resolvedPath,
        );
        let autoCreateTargetParent = false;

        try {
          await assertValidMoveTarget(sourceResolved.resolvedPath, targetResolved.resolvedPath);
        } catch (error) {
          const code = (error as { code?: string })?.code;
          const msg = error instanceof Error ? error.message : '移动或重命名目标不合法';
          if (code === 'TARGET_ALREADY_EXISTS' && caseOnlyRename) {
            // Windows / macOS 大小写不敏感文件系统上的仅大小写改名合法放行，落盘时走两步临时名迁移。
          } else if (code === 'TARGET_PARENT_MISSING' && toolName === 'notes.move') {
            autoCreateTargetParent = true;
          } else if (code === 'TARGET_ALREADY_EXISTS') {
            return { ok: false, outcome: { kind: 'blocked', code: 'version_conflict', message: msg, recoverable: true } };
          } else if (code === 'TARGET_PARENT_MISSING') {
            return { ok: false, outcome: { kind: 'blocked', code: 'not_found', message: msg, recoverable: true } };
          } else {
            return { ok: false, outcome: { kind: 'blocked', code: 'invalid_args', message: msg, recoverable: true } };
          }
        }

        const sizeCheck = await validateNotesTreeLimits(
          sourceResolved.resolvedPath,
          sourceResolved.rootPath,
          { skipDotNames: true },
        );
        if (!sizeCheck.ok) {
          return { ok: false, outcome: sizeCheck.outcome };
        }
        const realRoot = await fs.realpath(sourceResolved.rootPath);
        let affectedFiles: CollectedMarkdownFile[];
        try {
          affectedFiles = await collectMarkdownFilesRecursive(
            sourceResolved.resolvedPath,
            sourceResolved.rootPath,
            realRoot,
          );
        } catch (error) {
          if (error instanceof NoteFileTooLargeError) {
            return { ok: false, outcome: noteTooLargeOutcome() };
          }
          throw error;
        }
        const currentMeta = await readNotesMetaFromRoot(sourceResolved.rootPath);
        const previousMetaDocs = toPosixMetaDocs(currentMeta);

        const expectedVersions: AgentExpectedVersion[] = [
          ...affectedFiles.map((file) => ({
            collection: 'notes' as const,
            entityId: file.relativePath,
            notePath: file.relativePath,
            expectedContentHash: file.contentHash,
          })),
          ...(!caseOnlyRename
            ? [{
                collection: 'notes' as const,
                entityId: targetResolved.relativePath,
                notePath: targetResolved.relativePath,
                expectedContentHash: null,
              }]
            : []),
        ];
        let srcFp: string;
        try {
          srcFp = await computePathTreeFingerprint(sourceResolved.resolvedPath, sourceResolved.rootPath);
        } catch (error) {
          if (error instanceof NoteFileTooLargeError) {
            return { ok: false, outcome: noteTooLargeOutcome() };
          }
          throw error;
        }
        const dstExists = caseOnlyRename ? false : await pathExists(targetResolved.resolvedPath);
        const customOccToken = computeSha256(JSON.stringify({ srcFp, dstExists }));

        return {
          ok: true,
          plan: {
            label: `${toolName === 'notes.rename' ? '重命名' : '移动'} ${sourceResolved.relativePath}`,
            summary: `将「${sourceResolved.relativePath}」${toolName === 'notes.rename' ? '重命名' : '移动'}为「${targetResolved.relativePath}」`,
            draftArgs: {
              sourcePath: sourceResolved.relativePath,
              targetPath: targetResolved.relativePath,
            },
            expectedVersions,
            customOccToken,
            execute: async () => {
              if (autoCreateTargetParent) {
                const parentSafe = await ensureSafeNotesParentDir(
                  sourceResolved.rootPath,
                  targetResolved.resolvedPath,
                );
                if (!parentSafe.ok) {
                  return pathDenied(parentSafe.reason);
                }
              }
              const targetSymlinkCheck = await assertNoSymlinkSegments(
                sourceResolved.rootPath,
                targetResolved.resolvedPath,
              );
              if (!targetSymlinkCheck.ok) {
                return pathDenied(targetSymlinkCheck.reason);
              }
              const preMoveLimitCheck = await validateNotesTreeLimits(
                sourceResolved.resolvedPath,
                sourceResolved.rootPath,
                { skipDotNames: true },
              );
              if (!preMoveLimitCheck.ok) {
                return preMoveLimitCheck.outcome;
              }
              if (caseOnlyRename) {
                await withNotesRootLock(sourceResolved.rootPath, () =>
                  renameCaseOnlyWithTemp(
                    sourceResolved.resolvedPath,
                    targetResolved.resolvedPath,
                  ));
              } else {
                try {
                  await withNotesRootLock(sourceResolved.rootPath, () =>
                    renameNoOverwriteSafe(sourceResolved.resolvedPath, targetResolved.resolvedPath));
                } catch (moveErr) {
                  if ((moveErr as NodeJS.ErrnoException)?.code === 'EEXIST') {
                    return {
                      kind: 'blocked',
                      code: 'version_conflict',
                      message: `目标路径「${targetResolved.relativePath}」已存在，已拒绝覆盖`,
                      recoverable: true,
                    };
                  }
                  throw moveErr;
                }
              }
              try {
                await migrateNotesMetaOnPathChange(
                  sourceResolved.rootPath,
                  sourceResolved.resolvedPath,
                  targetResolved.resolvedPath,
                );
              } catch (metaError) {
                if (caseOnlyRename) {
                  await renameCaseOnlyWithTemp(
                    targetResolved.resolvedPath,
                    sourceResolved.resolvedPath,
                  ).catch(() => undefined);
                } else {
                  await renameWithRetry(
                    targetResolved.resolvedPath,
                    sourceResolved.resolvedPath,
                  ).catch(() => undefined);
                }
                return {
                  kind: 'blocked',
                  code: 'error',
                  message: toUserFriendlyErrorMessage(metaError, '更新笔记元数据失败，已还原原路径'),
                  recoverable: true,
                };
              }

              let normalizedMigratedDocs: Record<string, NoteMetaEntry> = {};
              try {
                const migratedMeta = await readNotesMetaFromRoot(sourceResolved.rootPath);
                normalizedMigratedDocs = toPosixMetaDocs(migratedMeta);
              } catch {
                // best-effort metadata read for FTS indexing
              }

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
                safeRemoveNoteIndex(deps.ftsRepo, oldRel);
                const metaEntry = normalizedMigratedDocs[newRel];
                safeUpsertNoteIndex(deps.ftsRepo, {
                  notePath: newRel,
                  title: deriveNoteTitle(newRel),
                  content: file.content,
                  tags: metaEntry?.tags ?? [],
                });
              }
              await safeNotifyNotesMutated(deps.onNotesMutated);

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
              const undoToken = serializeTypedUndoToken({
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
            },
          },
        };
      },
    });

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
      description: '重命名笔记或目录（需确认）。',
      parameters: {
        type: 'object',
        required: ['sourcePath', 'targetPath'],
        properties: {
          sourcePath: { type: 'string' },
          targetPath: { type: 'string' },
        },
      },
    },
    riskTier: 'tier_b',
    readOnly: false,
    acceptedArgAliases: ['oldPath', 'newPath'],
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
      description: '移动笔记或目录（需确认）。',
      parameters: {
        type: 'object',
        required: ['sourcePath', 'targetPath'],
        properties: {
          sourcePath: { type: 'string' },
          targetPath: { type: 'string' },
        },
      },
    },
    riskTier: 'tier_b',
    readOnly: false,
    acceptedArgAliases: ['oldPath', 'newPath'],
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
      description: '软删除笔记或目录（移入回收站，需确认）。',
      parameters: {
        type: 'object',
        required: ['relativePath'],
        properties: {
          relativePath: { type: 'string' },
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
    execute: async (args, ctx) =>
      middleware.run({
        toolName: 'notes.soft_delete',
        defaultRiskTier: 'tier_b',
        rawArgs: args,
        normalizedArgs: args,
        ctx,
        verifyResumeOcc: ({ storedExpectedVersions, storedCustomOccToken }) =>
          verifyNotesResumeOcc(storedExpectedVersions, storedCustomOccToken, async () => {
            const res = await resolveSafeNotesTarget(deps, args.relativePath as string, {
              requireMarkdown: false,
            });
            if (!res.ok) return 'invalid';
            try {
              return await computePathTreeFingerprint(res.resolvedPath, res.rootPath);
            } catch (error) {
              if (error instanceof NoteFileTooLargeError) {
                return 'invalid';
              }
              throw error;
            }
          }),
        prepare: async () => {
          const resolved = await resolveSafeNotesTarget(deps, args.relativePath as string, {
            requireMarkdown: false,
          });
          if (!resolved.ok) {
            return { ok: false, outcome: resolved.outcome };
          }

          let targetStat;
          try {
            targetStat = await fs.stat(resolved.resolvedPath);
          } catch (error) {
            return {
              ok: false,
              outcome: classifyNotesFsError(error, `笔记或目录「${resolved.relativePath}」`),
            };
          }
          if (targetStat.isFile() && !isMarkdownFileName(resolved.resolvedPath)) {
            return { ok: false, outcome: pathDenied('仅允许软删除 .md 笔记文件或目录') };
          }

          const sizeCheck = await validateNotesTreeLimits(
            resolved.resolvedPath,
            resolved.rootPath,
            { skipDotNames: true },
          );
          if (!sizeCheck.ok) {
            return { ok: false, outcome: sizeCheck.outcome };
          }
          const realRoot = await fs.realpath(resolved.rootPath);
          let affectedFiles: CollectedMarkdownFile[];
          try {
            affectedFiles = await collectMarkdownFilesRecursive(
              resolved.resolvedPath,
              resolved.rootPath,
              realRoot,
            );
          } catch (error) {
            if (error instanceof NoteFileTooLargeError) {
              return { ok: false, outcome: noteTooLargeOutcome() };
            }
            throw error;
          }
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

          const expectedVersions: AgentExpectedVersion[] = affectedFiles.length > 0
            ? affectedFiles.map((file) => ({
                collection: 'notes',
                entityId: file.relativePath,
                notePath: file.relativePath,
                expectedContentHash: file.contentHash,
              }))
            : [
                {
                  collection: 'notes',
                  entityId: resolved.relativePath,
                  notePath: resolved.relativePath,
                  expectedContentHash: null,
                },
              ];
          let customOccToken: string;
          try {
            customOccToken = await computePathTreeFingerprint(resolved.resolvedPath, resolved.rootPath);
          } catch (error) {
            if (error instanceof NoteFileTooLargeError) {
              return { ok: false, outcome: noteTooLargeOutcome() };
            }
            throw error;
          }

          return {
            ok: true,
            plan: {
              label: `软删除笔记${targetStat.isDirectory() ? '目录' : ''} ${resolved.relativePath}`,
              summary: `将「${resolved.relativePath}」移入回收目录并清理关联标签与索引`,
              draftArgs: { relativePath: resolved.relativePath },
              expectedVersions,
              customOccToken,
              execute: async () => {
                const targetSymlinkCheck = await assertNoSymlinkSegments(
                  resolved.rootPath,
                  resolved.resolvedPath,
                );
                if (!targetSymlinkCheck.ok) {
                  return pathDenied(targetSymlinkCheck.reason);
                }
                let trashMethod: 'system_trash' | 'controlled_trash' = 'controlled_trash';
                let trashAbsPath = '';
                let trashRelativePath = '';
                let trashId = '';
                const deletedNotePaths = affectedFiles.map((file) => file.relativePath);
                const deletedAt = deps.now ? deps.now() : ctx.nowIso;
                if (deps.trashItem) {
                  const preTrashLimitCheck = await validateNotesTreeLimits(
                    resolved.resolvedPath,
                    resolved.rootPath,
                    { skipDotNames: true },
                  );
                  if (!preTrashLimitCheck.ok) {
                    return preTrashLimitCheck.outcome;
                  }
                  await deps.trashItem(resolved.resolvedPath);
                  trashMethod = 'system_trash';
                } else {
                  trashId = `${deletedAt.replace(/[^a-zA-Z0-9_-]/g, '-')}-${randomUUID().slice(0, 8)}`;
                  const bucketDir = path.join(resolved.rootPath, NOTES_META_DIR, 'trash', trashId);
                  trashAbsPath = path.join(bucketDir, ...resolved.relativePath.split('/'));
                  trashRelativePath = `${NOTES_META_DIR}/trash/${trashId}/${resolved.relativePath}`;
                  const bucketSymlinkCheck = await assertNoSymlinkSegments(
                    resolved.rootPath,
                    bucketDir,
                  );
                  if (!bucketSymlinkCheck.ok) {
                    return pathDenied(bucketSymlinkCheck.reason);
                  }
                  const trashSymlinkCheck = await assertNoSymlinkSegments(
                    resolved.rootPath,
                    trashAbsPath,
                  );
                  if (!trashSymlinkCheck.ok) {
                    return pathDenied(trashSymlinkCheck.reason);
                  }
                  const trashParentDir = path.dirname(trashAbsPath);
                  await fs.mkdir(trashParentDir, { recursive: true });
                  const realRoot = await fs.realpath(resolved.rootPath);
                  const realTrashParent = await fs.realpath(trashParentDir);
                  if (!isWithinRealRoot(realTrashParent, realRoot)) {
                    return pathDenied('回收目录解析后越出笔记根目录，已拒绝移动');
                  }
                  const preDeleteLimitCheck = await validateNotesTreeLimits(
                    resolved.resolvedPath,
                    resolved.rootPath,
                    { skipDotNames: true },
                  );
                  if (!preDeleteLimitCheck.ok) {
                    return preDeleteLimitCheck.outcome;
                  }
                  await withNotesRootLock(resolved.rootPath, () =>
                    renameNoOverwriteSafe(resolved.resolvedPath, trashAbsPath));
                  const manifest: NotesTrashManifest = {
                    version: 1,
                    trashId,
                    relativePath: resolved.relativePath,
                    targetType: targetStat.isDirectory() ? 'directory' : 'file',
                    deletedAt,
                    deletedNotePaths,
                    previousMetaDocs,
                  };
                  try {
                    await atomicWriteFileSafe(
                      path.join(bucketDir, NOTES_TRASH_MANIFEST_FILE),
                      `${JSON.stringify(manifest, null, 2)}\n`,
                    );
                  } catch (manifestError) {
                    await renameWithRetry(trashAbsPath, resolved.resolvedPath).catch(() => undefined);
                    await fs.rm(bucketDir, { recursive: true, force: true }).catch(() => undefined);
                    return {
                      kind: 'blocked',
                      code: 'error',
                      message: toUserFriendlyErrorMessage(manifestError, '写入回收站记录失败，已还原原笔记'),
                      recoverable: true,
                    };
                  }
                }

                try {
                  await cleanupNotesMetaOnDelete(resolved.rootPath, resolved.resolvedPath);
                } catch (error) {
                  const code = (error as { code?: unknown } | null)?.code;
                  console.warn('[notesTools] cleanupNotesMetaOnDelete failed (best-effort):', typeof code === 'string' ? code : 'error');
                }

                for (const notePath of deletedNotePaths) {
                  safeRemoveNoteIndex(deps.ftsRepo, notePath);
                }
                await safeNotifyNotesMutated(deps.onNotesMutated);

                const undoToken = trashMethod === 'controlled_trash' && trashId
                  ? serializeTypedUndoToken({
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
                    trashPath: trashRelativePath,
                    deletedNotePaths,
                    previousMetaDocs,
                  },
                  summary: `已将「${resolved.relativePath}」移入${trashMethod === 'system_trash' ? '系统回收站' : '笔记回收站'}，需要时随时可以恢复。`,
                  ...(undoToken ? { undoToken } : {}),
                  mutatedCollections: ['notes'],
                };
              },
            },
          };
        },
      }),
  };

  const restoreNoteTool: AgentRegisteredTool = {
    definition: {
      name: 'notes.restore',
      description: '从笔记回收站恢复笔记或目录（需确认）。',
      parameters: {
        type: 'object',
        properties: {
          trashId: { type: 'string' },
          relativePath: { type: 'string' },
          targetPath: { type: 'string' },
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
    execute: async (args, ctx) =>
      middleware.run({
        toolName: 'notes.restore',
        defaultRiskTier: 'tier_b',
        rawArgs: args,
        normalizedArgs: args,
        ctx,
        verifyResumeOcc: ({ storedExpectedVersions, storedCustomOccToken }) =>
          verifyNotesResumeOcc(storedExpectedVersions, storedCustomOccToken, async () => {
            const rootCheck = await resolveValidatedNotesRoot(deps.getNotesRoot);
            if (!rootCheck.ok) return 'invalid';
            const rootPath = rootCheck.rootPath;
            const manifests = await readTrashManifests(rootPath);
            const trashId = args.trashId as string | undefined;
            const requestedRel = args.relativePath as string | undefined;
            const hit = trashId
              ? manifests.find((item) => item.manifest.trashId === trashId)
              : manifests.find((item) => item.manifest.relativePath === requestedRel);
            if (!hit) return 'trash-missing';
            const restoreRelInput = (args.targetPath as string | undefined) ?? hit.manifest.relativePath;
            const targetRes = await resolveSafeNotesTarget(deps, restoreRelInput, {
              requireMarkdown: hit.manifest.targetType === 'file',
            });
            if (!targetRes.ok) return 'invalid';
            const dstExists = await pathExists(targetRes.resolvedPath);
            const payloadExists = await pathExists(hit.payloadPath);
            let payloadFp = '';
            if (payloadExists) {
              try {
                payloadFp = await computePathTreeFingerprint(hit.payloadPath, hit.bucketDir);
              } catch {
                return 'invalid';
              }
            }
            return computeSha256(JSON.stringify({
              trashId: hit.manifest.trashId,
              dstExists,
              payloadExists,
              payloadFp,
            }));
          }),
        prepare: async () => {
          const rootCheck = await resolveValidatedNotesRoot(deps.getNotesRoot);
          if (!rootCheck.ok) {
            return { ok: false, outcome: rootCheck.outcome };
          }
          const rootPath = rootCheck.rootPath;
          const manifests = await readTrashManifests(rootPath);
          const trashId = args.trashId as string | undefined;
          const requestedRel = args.relativePath as string | undefined;
          const matched = trashId
            ? manifests.find((item) => item.manifest.trashId === trashId)
            : manifests.find((item) => item.manifest.relativePath === requestedRel);

          if (!matched) {
            return {
              ok: false,
              outcome: {
                kind: 'blocked',
                code: 'not_found',
                message: `未在笔记回收站中找到可恢复项：${trashId ?? requestedRel ?? ''}（请先调用 notes.list_tree({ includeTrash: true }) 查看可恢复列表）`,
                recoverable: true,
              },
            };
          }

          const restoreRelInput = (args.targetPath as string | undefined) ?? matched.manifest.relativePath;
          const targetResolved = await resolveSafeNotesTarget(deps, restoreRelInput, {
            requireMarkdown: matched.manifest.targetType === 'file',
          });
          if (!targetResolved.ok) {
            return { ok: false, outcome: targetResolved.outcome };
          }
          const segmentCheck = normalizeTargetSegmentValidation(restoreRelInput, targetResolved.rootPath);
          if (!segmentCheck.ok) {
            return { ok: false, outcome: segmentCheck.outcome };
          }
          if (await pathExists(targetResolved.resolvedPath)) {
            return {
              ok: false,
              outcome: {
                kind: 'blocked',
                code: 'version_conflict',
                message: `恢复目标路径「${targetResolved.relativePath}」已存在，请先移动或指定新的 targetPath。`,
                recoverable: true,
              },
            };
          }

          const payloadExists = await pathExists(matched.payloadPath);
          let payloadFp = '';
          if (payloadExists) {
            try {
              payloadFp = await computePathTreeFingerprint(matched.payloadPath, matched.bucketDir);
            } catch (error) {
              if (error instanceof NoteFileTooLargeError) {
                return { ok: false, outcome: noteTooLargeOutcome() };
              }
              throw error;
            }
          }
          const customOccToken = computeSha256(JSON.stringify({
            trashId: matched.manifest.trashId,
            dstExists: false,
            payloadExists,
            payloadFp,
          }));

          return {
            ok: true,
            plan: {
              label: `恢复笔记 ${targetResolved.relativePath}`,
              summary: `从回收目录恢复「${matched.manifest.relativePath}」至「${targetResolved.relativePath}」并还原标签与索引`,
              draftArgs: {
                trashId: matched.manifest.trashId,
                relativePath: matched.manifest.relativePath,
                targetPath: targetResolved.relativePath,
              },
              expectedVersions: [
                {
                  collection: 'notes',
                  entityId: targetResolved.relativePath,
                  notePath: targetResolved.relativePath,
                  expectedContentHash: null,
                },
              ],
              customOccToken,
              execute: async () => {
                const payloadSymlinkCheck = await assertNoSymlinkSegments(
                  matched.bucketDir,
                  matched.payloadPath,
                );
                if (!payloadSymlinkCheck.ok) {
                  return pathDenied(payloadSymlinkCheck.reason);
                }
                const payloadTreeCheck = await validateNotesTreeLimits(
                  matched.payloadPath,
                  matched.bucketDir,
                  { skipDotNames: false },
                );
                if (!payloadTreeCheck.ok) {
                  return payloadTreeCheck.outcome;
                }
                const parentSafe = await ensureSafeNotesParentDir(
                  targetResolved.rootPath,
                  targetResolved.resolvedPath,
                );
                if (!parentSafe.ok) {
                  return pathDenied(parentSafe.reason);
                }
                const targetSymlinkCheck = await assertNoSymlinkSegments(
                  targetResolved.rootPath,
                  targetResolved.resolvedPath,
                );
                if (!targetSymlinkCheck.ok) {
                  return pathDenied(targetSymlinkCheck.reason);
                }
                try {
                  await withNotesRootLock(targetResolved.rootPath, () =>
                    renameNoOverwriteSafe(matched.payloadPath, targetResolved.resolvedPath));
                } catch (restoreErr) {
                  if ((restoreErr as NodeJS.ErrnoException)?.code === 'EEXIST') {
                    return {
                      kind: 'blocked',
                      code: 'version_conflict',
                      message: `恢复目标路径「${targetResolved.relativePath}」已存在，已拒绝覆盖`,
                      recoverable: true,
                    };
                  }
                  throw restoreErr;
                }

                const patchDocs: Record<string, NoteMetaEntry> = {};
                const origPrefix = matched.manifest.relativePath;
                for (const [oldKey, metaEntry] of Object.entries(matched.manifest.previousMetaDocs ?? {})) {
                  const posixOld = toPosixRelativePath(oldKey);
                  if (posixOld !== origPrefix && !posixOld.startsWith(`${origPrefix}/`)) {
                    continue;
                  }
                  const mappedKey = posixOld === origPrefix
                    ? targetResolved.relativePath
                    : `${targetResolved.relativePath}${posixOld.slice(origPrefix.length)}`;
                  patchDocs[mappedKey] = {
                    tags: [...(metaEntry.tags ?? [])],
                    ...(metaEntry.starred ? { starred: true } : {}),
                  };
                }
                let nextDocs: Record<string, NoteMetaEntry> = {};
                try {
                  const mergedMeta = await writeMergedNotesMetaToRoot(targetResolved.rootPath, {
                    version: 1,
                    docs: patchDocs,
                  });
                  nextDocs = toPosixMetaDocs(mergedMeta);
                } catch (metaError) {
                  await renameWithRetry(targetResolved.resolvedPath, matched.payloadPath).catch(() => undefined);
                  return {
                    kind: 'blocked',
                    code: 'error',
                    message: toUserFriendlyErrorMessage(metaError, '还原笔记元数据失败，已退回回收站'),
                    recoverable: true,
                  };
                }

                let restoredFiles: CollectedMarkdownFile[] = [];
                try {
                  const realRoot = await fs.realpath(targetResolved.rootPath);
                  restoredFiles = await collectMarkdownFilesRecursive(
                    targetResolved.resolvedPath,
                    targetResolved.rootPath,
                    realRoot,
                  );
                  for (const file of restoredFiles) {
                    const metaEntry = nextDocs[file.relativePath];
                    safeUpsertNoteIndex(deps.ftsRepo, {
                      notePath: file.relativePath,
                      title: deriveNoteTitle(file.relativePath),
                      content: file.content,
                      tags: metaEntry?.tags ?? [],
                    });
                  }
                } catch (error) {
                  const code = (error as { code?: unknown } | null)?.code;
                  console.warn('[notesTools] post-restore FTS scan failed (best-effort):', typeof code === 'string' ? code : 'error');
                }

                try {
                  await fs.rm(matched.bucketDir, { recursive: true, force: true });
                } catch {
                  // best-effort cleanup of empty trash bucket
                }
                await safeNotifyNotesMutated(deps.onNotesMutated);

                const undoToken = serializeTypedUndoToken({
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
            },
          };
        },
      }),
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
