import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { toUserFriendlyErrorMessage } from '../../../src/shared/ai/userFacingCopy';
import type { AgentUndoResult } from '../../../src/types/aiAgent';
import { atomicWriteFileSafe } from '../../external/atomicFile';
import {
  cleanupNotesMetaOnDelete,
  isCaseOnlyRename,
  NOTES_META_DIR,
  readNotesMetaFromRoot,
  writeMergedNotesMetaToRoot,
  type NoteMetaEntry,
} from '../../shared/notesFsCore';
import type { FtsIndexRepository } from '../../storage/ftsIndexRepository';
import {
  assertNoSymlinkSegments,
  assertRealRelativePathSafe,
  isWithinRealRoot,
} from './notes/notesSecurity';
import {
  classifyNotesFsError,
  collectMarkdownFilesRecursive,
  computeSha256,
  deriveNoteTitle,
  ensureSafeNotesParentDir,
  isWithinResolvedRoot,
  MAX_NOTE_FILE_BYTES,
  normalizeTargetSegmentValidation,
  NoteFileTooLargeError,
  NOTES_TRASH_MANIFEST_FILE,
  NOTES_UNDO_SNAPSHOT_DIR,
  pathExists,
  readMetaEntryForPosixPath,
  readTrashManifests,
  renameCaseOnlyWithTemp,
  renameNoOverwriteSafe,
  renameWithRetry,
  resolveSafeNotesTarget,
  resolveValidatedNotesRoot,
  safeNotifyNotesMutated,
  safeRemoveNoteIndex,
  safeUpsertNoteIndex,
  statPathOrNullIfMissing,
  toPosixMetaDocs,
  toPosixRelativePath,
  validateNotesTreeLimits,
  withNotesRootLock,
  type NotesTrashManifest,
} from './notesTools';

export interface NotesUndoTokenPayload {
  kind: string;
  domain: string;
  [key: string]: unknown;
}

export interface ExecuteNotesUndoDeps {
  getNotesRoot?: () => Promise<string | null> | string | null;
  ftsRepo?: FtsIndexRepository | null;
  onNotesMutated?: () => Promise<void> | void;
  force?: boolean;
  nowIso: string;
}

const SAFE_INTERNAL_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const conflictResult = (message: string): AgentUndoResult => ({
  ok: false,
  conflict: true,
  conflictMessage: message,
  message,
});

const sanitizeMetaEntry = (raw: unknown): { tags: string[]; starred: boolean } => {
  if (!isPlainRecord(raw)) {
    return { tags: [], starred: false };
  }
  const tags = Array.isArray(raw.tags)
    ? raw.tags
        .filter((item): item is string => typeof item === 'string')
        .map((tag) => tag.trim())
        .filter((tag) => tag.length > 0)
        .slice(0, 20)
    : [];
  const starred = raw.starred === true;
  return { tags, starred };
};

const sameNoteMeta = (
  left: { tags: string[]; starred: boolean },
  right: { tags: string[]; starred: boolean },
): boolean =>
  left.starred === right.starred
  && left.tags.length === right.tags.length
  && left.tags.every((tag, idx) => tag === right.tags[idx]);

interface ExpectedFileHash {
  relativePath: string;
  contentHash: string;
}

const parseExpectedPostWriteFiles = (raw: unknown): ExpectedFileHash[] | null => {
  if (!Array.isArray(raw)) {
    return null;
  }
  const list: ExpectedFileHash[] = [];
  for (const item of raw) {
    if (
      isPlainRecord(item)
      && typeof item.relativePath === 'string'
      && item.relativePath.trim().length > 0
      && typeof item.contentHash === 'string'
      && item.contentHash.trim().length > 0
    ) {
      list.push({
        relativePath: toPosixRelativePath(item.relativePath.trim()),
        contentHash: item.contentHash.trim(),
      });
    }
  }
  return list;
};

const fileHashesMatch = (
  expected: readonly ExpectedFileHash[],
  actual: ReadonlyArray<{ relativePath: string; contentHash: string }>,
): boolean => {
  if (expected.length !== actual.length) {
    return false;
  }
  const actualByPath = new Map(actual.map((item) => [item.relativePath, item.contentHash]));
  for (const exp of expected) {
    if (actualByPath.get(exp.relativePath) !== exp.contentHash) {
      return false;
    }
  }
  return true;
};

const readSidecarSnapshotContent = async (
  rootPath: string,
  snapshotId: string,
): Promise<{ ok: true; content: string; snapshotFile: string } | { ok: false; message: string }> => {
  if (!SAFE_INTERNAL_ID_REGEX.test(snapshotId)) {
    return { ok: false, message: '撤销快照标识不合法，已拒绝访问。' };
  }
  const resolvedRoot = path.resolve(rootPath);
  const snapshotDir = path.resolve(resolvedRoot, NOTES_META_DIR, NOTES_UNDO_SNAPSHOT_DIR);
  const snapshotFile = path.resolve(snapshotDir, `${snapshotId}.md`);
  if (!isWithinResolvedRoot(snapshotFile, snapshotDir)) {
    return { ok: false, message: '撤销快照路径越界，已拒绝访问。' };
  }
  if (!(await pathExists(snapshotFile))) {
    return { ok: false, message: '找不到对应的历史内容快照，暂时无法恢复这篇笔记。' };
  }
  const stat = await fs.lstat(snapshotFile);
  if (stat.isSymbolicLink() || !stat.isFile()) {
    return { ok: false, message: '撤销快照文件异常，已拒绝读取。' };
  }
  if (stat.size > MAX_NOTE_FILE_BYTES) {
    return { ok: false, message: '历史内容快照体积超过安全上限，已拒绝读取。' };
  }
  const realRoot = await fs.realpath(resolvedRoot);
  const realSnapshotDir = await fs.realpath(snapshotDir);
  const realSnapshot = await fs.realpath(snapshotFile);
  if (!isWithinResolvedRoot(realSnapshot, realRoot) || !isWithinResolvedRoot(realSnapshot, realSnapshotDir)) {
    return { ok: false, message: '撤销快照经过符号链接越界，已拒绝读取。' };
  }
  const content = await fs.readFile(snapshotFile, 'utf8');
  return { ok: true, content, snapshotFile };
};

const collectMarkdownPathsOnly = async (
  targetAbs: string,
  rootAbs: string,
): Promise<string[]> => {
  const stat = await fs.lstat(targetAbs).catch(() => null);
  if (!stat || stat.isSymbolicLink()) {
    return [];
  }
  if (stat.isFile()) {
    return targetAbs.toLowerCase().endsWith('.md')
      ? [toPosixRelativePath(path.relative(rootAbs, targetAbs))]
      : [];
  }
  if (!stat.isDirectory()) {
    return [];
  }
  const paths: string[] = [];
  const entries = await fs.readdir(targetAbs, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    paths.push(...(await collectMarkdownPathsOnly(path.join(targetAbs, entry.name), rootAbs)));
  }
  return paths;
};

const removeExistingTargetForForce = async (
  targetAbs: string,
  rootAbs: string,
  _realRoot: string,
  ftsRepo?: FtsIndexRepository | null,
): Promise<void> => {
  const existingPaths = await collectMarkdownPathsOnly(targetAbs, rootAbs);
  for (const relPath of existingPaths) {
    safeRemoveNoteIndex(ftsRepo, relPath);
  }
  await cleanupNotesMetaOnDelete(rootAbs, targetAbs);
  await fs.rm(targetAbs, { recursive: true, force: true });
};

const moveTargetToBackupForForce = async (targetAbs: string): Promise<string> => {
  const backupPath = path.join(
    path.dirname(targetAbs),
    `.~lm-undo-bak-${randomUUID().slice(0, 8)}`,
  );
  await renameWithRetry(targetAbs, backupPath);
  return backupPath;
};

/**
 * 执行 `domain === 'notes'` 的结构化聊天一键撤销令牌。
 * 复用 `notesTools.ts` / `notesFsCore.ts` 的全部安全路径校验，严格拦截越界、隐藏路径和符号链接逃逸。
 */
export const executeNotesUndoToken = async (
  token: NotesUndoTokenPayload,
  deps: ExecuteNotesUndoDeps,
): Promise<AgentUndoResult> => {
  const rootCheck = await resolveValidatedNotesRoot(deps.getNotesRoot);
  if (!rootCheck.ok) {
    return { ok: false, message: '笔记根目录当前不可用，暂时无法撤销笔记操作。' };
  }
  const rootPath = rootCheck.rootPath;
  const pathDeps = { getNotesRoot: () => rootPath };
  const force = deps.force === true;

  if (token.kind === 'notes-create-rollback') {
    const rawRelPath = typeof token.relativePath === 'string' ? token.relativePath.trim() : '';
    if (!rawRelPath) {
      return { ok: false, message: '笔记撤销信息缺少文件路径，暂时无法撤销。' };
    }
    const resolved = await resolveSafeNotesTarget(pathDeps, rawRelPath, {
      requireMarkdown: true,
    });
    if (!resolved.ok) {
      return { ok: false, message: resolved.outcome.message };
    }

    const statState = await statPathOrNullIfMissing(
      resolved.resolvedPath,
      `笔记「${resolved.relativePath}」`,
    );
    if (statState.status === 'missing') {
      return { ok: false, message: `笔记「${resolved.relativePath}」已不存在，无需重复撤销。` };
    }
    if (statState.status === 'error') {
      return { ok: false, message: statState.outcome.message };
    }
    const stat = statState.stat;
    if (stat.isSymbolicLink() || !stat.isFile()) {
      return { ok: false, message: `目标路径不是普通笔记文件：${resolved.relativePath}` };
    }

    const expectedHash =
      typeof token.expectedPostWriteHash === 'string' ? token.expectedPostWriteHash : null;
    if (!force && expectedHash) {
      if (stat.size > MAX_NOTE_FILE_BYTES) {
        return { ok: false, message: '目标笔记文件体积过大，出于安全上限已拒绝读取校验。' };
      }
      const currentContent = await fs.readFile(resolved.resolvedPath, 'utf8');
      const currentHash = computeSha256(currentContent);
      if (currentHash !== expectedHash) {
        return conflictResult(
          '这篇笔记在助手创建后你又手动编辑过，继续撤销会删除你的最新修改。',
        );
      }
    }

    await fs.unlink(resolved.resolvedPath);
    try {
      await cleanupNotesMetaOnDelete(resolved.rootPath, resolved.resolvedPath);
    } catch {
      // best-effort metadata cleanup after file removal
    }
    safeRemoveNoteIndex(deps.ftsRepo, resolved.relativePath);
    await safeNotifyNotesMutated(deps.onNotesMutated);
    return {
      ok: true,
      changedKeys: ['notes'],
      message: `已撤销新建笔记「${resolved.relativePath}」`,
    };
  }

  if (token.kind === 'notes-restore-content') {
    const rawRelPath = typeof token.relativePath === 'string' ? token.relativePath.trim() : '';
    if (!rawRelPath) {
      return { ok: false, message: '笔记撤销信息缺少文件路径，暂时无法撤销。' };
    }
    const resolved = await resolveSafeNotesTarget(pathDeps, rawRelPath, {
      requireMarkdown: true,
    });
    if (!resolved.ok) {
      return { ok: false, message: resolved.outcome.message };
    }
    const segCheck = normalizeTargetSegmentValidation(rawRelPath, resolved.rootPath);
    if (!segCheck.ok) {
      return { ok: false, message: segCheck.outcome.message };
    }

    let fileExists = false;
    let existingSize = 0;
    const targetState = await statPathOrNullIfMissing(
      resolved.resolvedPath,
      `笔记「${resolved.relativePath}」`,
    );
    if (targetState.status === 'error') {
      return { ok: false, message: targetState.outcome.message };
    }
    if (targetState.status === 'exists') {
      if (targetState.stat.isSymbolicLink() || !targetState.stat.isFile()) {
        return { ok: false, message: `目标路径不是普通笔记文件：${resolved.relativePath}` };
      }
      fileExists = true;
      existingSize = targetState.stat.size;
    }

    const expectedHash =
      typeof token.expectedPostWriteHash === 'string' ? token.expectedPostWriteHash : null;

    if (!fileExists) {
      if (!force) {
        return conflictResult(
          '这篇笔记在助手修改后已被移动或删除，继续撤销会按修改前的内容重新创建它。',
        );
      }
    } else if (!force && expectedHash) {
      if (existingSize > MAX_NOTE_FILE_BYTES) {
        return { ok: false, message: '目标笔记文件体积过大，出于安全上限已拒绝读取校验。' };
      }
      const currentContent = await fs.readFile(resolved.resolvedPath, 'utf8');
      if (computeSha256(currentContent) !== expectedHash) {
        return conflictResult(
          '这篇笔记在助手修改后你又手动编辑过，继续撤销会覆盖你的最新修改。',
        );
      }
    }

    let previousContent: string;
    let sidecarToCleanup: string | null = null;
    if (typeof token.previousContent === 'string') {
      if (Buffer.byteLength(token.previousContent, 'utf8') > MAX_NOTE_FILE_BYTES) {
        return { ok: false, message: '撤销快照内容体积超过安全上限，已拒绝恢复。' };
      }
      previousContent = token.previousContent;
    } else if (typeof token.previousContentSnapshotId === 'string') {
      const sidecar = await readSidecarSnapshotContent(
        resolved.rootPath,
        token.previousContentSnapshotId,
      );
      if (!sidecar.ok) {
        return { ok: false, message: sidecar.message };
      }
      previousContent = sidecar.content;
      sidecarToCleanup = sidecar.snapshotFile;
    } else {
      return { ok: false, message: '缺少修改前的笔记内容快照，暂时无法恢复。' };
    }

    const parentSafe = await ensureSafeNotesParentDir(resolved.rootPath, resolved.resolvedPath);
    if (!parentSafe.ok) {
      return { ok: false, message: parentSafe.reason };
    }
    const targetSymlinkCheck = await assertNoSymlinkSegments(
      resolved.rootPath,
      resolved.resolvedPath,
    );
    if (!targetSymlinkCheck.ok) {
      return { ok: false, message: targetSymlinkCheck.reason };
    }

    await atomicWriteFileSafe(resolved.resolvedPath, previousContent);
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
      content: previousContent,
      tags: existingTags,
    });
    if (sidecarToCleanup) {
      await fs.unlink(sidecarToCleanup).catch(() => undefined);
    }
    await safeNotifyNotesMutated(deps.onNotesMutated);
    return {
      ok: true,
      changedKeys: ['notes'],
      message: `已恢复笔记「${resolved.relativePath}」修改前的内容`,
    };
  }

  if (token.kind === 'notes-restore-meta') {
    const rawRelPath = typeof token.relativePath === 'string' ? token.relativePath.trim() : '';
    if (!rawRelPath) {
      return { ok: false, message: '笔记标签撤销信息缺少文件路径，暂时无法撤销。' };
    }
    const resolved = await resolveSafeNotesTarget(pathDeps, rawRelPath, {
      requireMarkdown: true,
    });
    if (!resolved.ok) {
      return { ok: false, message: resolved.outcome.message };
    }

    const currentMeta = await readNotesMetaFromRoot(resolved.rootPath);
    const currentEntry = readMetaEntryForPosixPath(currentMeta, resolved.relativePath);
    if (!force && isPlainRecord(token.expectedPostWriteMeta)) {
      const expectedEntry = sanitizeMetaEntry(token.expectedPostWriteMeta);
      if (!sameNoteMeta(currentEntry, expectedEntry)) {
        return conflictResult(
          '这篇笔记的标签或星标在助手修改后你又手动调整过，继续撤销会覆盖你的最新设置。',
        );
      }
    }

    const previousEntry = sanitizeMetaEntry(token.previousMeta);
    const metaPatch: Record<string, NoteMetaEntry | null> = {};
    if (previousEntry.tags.length === 0 && !previousEntry.starred) {
      metaPatch[resolved.relativePath] = null;
    } else {
      metaPatch[resolved.relativePath] = {
        tags: [...previousEntry.tags],
        ...(previousEntry.starred ? { starred: true } : {}),
      };
    }
    await writeMergedNotesMetaToRoot(resolved.rootPath, { version: 1, docs: metaPatch });

    try {
      const stat = await fs.lstat(resolved.resolvedPath);
      if (!stat.isSymbolicLink() && stat.isFile() && stat.size <= MAX_NOTE_FILE_BYTES) {
        const content = await fs.readFile(resolved.resolvedPath, 'utf8');
        safeUpsertNoteIndex(deps.ftsRepo, {
          notePath: resolved.relativePath,
          title: deriveNoteTitle(resolved.relativePath),
          content,
          tags: previousEntry.tags,
        });
      }
    } catch {
      // file may have been removed independently; metadata restore still succeeded
    }

    await safeNotifyNotesMutated(deps.onNotesMutated);
    return {
      ok: true,
      changedKeys: ['notes'],
      message: `已恢复笔记「${resolved.relativePath}」原有标签与星标`,
    };
  }

  if (token.kind === 'notes-delete-empty-dir') {
    const rawRelPath = typeof token.relativePath === 'string' ? token.relativePath.trim() : '';
    if (!rawRelPath) {
      return { ok: false, message: '目录撤销信息缺少路径，暂时无法撤销。' };
    }
    const resolved = await resolveSafeNotesTarget(pathDeps, rawRelPath, {
      requireMarkdown: false,
    });
    if (!resolved.ok) {
      return { ok: false, message: resolved.outcome.message };
    }

    const statState = await statPathOrNullIfMissing(
      resolved.resolvedPath,
      `目录「${resolved.relativePath}」`,
    );
    if (statState.status === 'missing') {
      return { ok: false, message: `目录「${resolved.relativePath}」已不存在，无需重复撤销。` };
    }
    if (statState.status === 'error') {
      return { ok: false, message: statState.outcome.message };
    }
    const stat = statState.stat;
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      return { ok: false, message: `目标路径不是普通文件夹：${resolved.relativePath}` };
    }

    const entries = await fs.readdir(resolved.resolvedPath);
    if (entries.length > 0) {
      if (!force) {
        return conflictResult(
          '这个文件夹在助手创建后已有新文件或子目录，继续撤销会删除其中内容。',
        );
      }
      const realRoot = await fs.realpath(resolved.rootPath);
      await removeExistingTargetForForce(
        resolved.resolvedPath,
        resolved.rootPath,
        realRoot,
        deps.ftsRepo,
      );
    } else {
      await fs.rmdir(resolved.resolvedPath);
    }

    await safeNotifyNotesMutated(deps.onNotesMutated);
    return {
      ok: true,
      changedKeys: ['notes'],
      message: `已撤销创建目录「${resolved.relativePath}」`,
    };
  }

  if (token.kind === 'notes-revert-path') {
    const rawSource = typeof token.sourcePath === 'string' ? token.sourcePath.trim() : '';
    const rawTarget = typeof token.targetPath === 'string' ? token.targetPath.trim() : '';
    const movedType = token.movedType === 'directory' ? 'directory' : 'file';
    if (!rawSource || !rawTarget) {
      return { ok: false, message: '移动或重命名撤销信息不完整，暂时无法恢复。' };
    }

    const sourceResolved = await resolveSafeNotesTarget(pathDeps, rawSource, {
      requireMarkdown: movedType === 'file',
    });
    if (!sourceResolved.ok) {
      return { ok: false, message: sourceResolved.outcome.message };
    }
    const targetResolved = await resolveSafeNotesTarget(pathDeps, rawTarget, {
      requireMarkdown: movedType === 'file',
    });
    if (!targetResolved.ok) {
      return { ok: false, message: targetResolved.outcome.message };
    }
    const sourceSegCheck = normalizeTargetSegmentValidation(rawSource, sourceResolved.rootPath);
    if (!sourceSegCheck.ok) {
      return { ok: false, message: sourceSegCheck.outcome.message };
    }

    const targetState = await statPathOrNullIfMissing(
      targetResolved.resolvedPath,
      `「${targetResolved.relativePath}」`,
    );
    if (targetState.status === 'missing') {
      return { ok: false, message: `未找到「${targetResolved.relativePath}」，暂时无法撤回移动或重命名。` };
    }
    if (targetState.status === 'error') {
      return { ok: false, message: targetState.outcome.message };
    }
    const targetStat = targetState.stat;
    if (targetStat.isSymbolicLink()) {
      return { ok: false, message: '检测到符号链接路径，已拒绝撤回移动。' };
    }
    if (movedType === 'directory' ? !targetStat.isDirectory() : !targetStat.isFile()) {
      return { ok: false, message: '目标路径类型与移动记录不一致，已拒绝撤回移动。' };
    }

    const targetLimitCheck = await validateNotesTreeLimits(
      targetResolved.resolvedPath,
      targetResolved.rootPath,
      { skipDotNames: true },
    );
    if (!targetLimitCheck.ok) {
      return { ok: false, message: targetLimitCheck.outcome.message };
    }

    const realRoot = await fs.realpath(sourceResolved.rootPath);
    let currentFiles;
    try {
      currentFiles = await collectMarkdownFilesRecursive(
        targetResolved.resolvedPath,
        targetResolved.rootPath,
        realRoot,
      );
    } catch (error) {
      if (error instanceof NoteFileTooLargeError) {
        return { ok: false, message: error.message };
      }
      throw error;
    }

    const caseOnlySamePath = isCaseOnlyRename(
      targetResolved.resolvedPath,
      sourceResolved.resolvedPath,
    );
    const sourceState = caseOnlySamePath
      ? ({ status: 'missing' } as const)
      : await statPathOrNullIfMissing(
          sourceResolved.resolvedPath,
          `原位置「${sourceResolved.relativePath}」`,
        );
    if (sourceState.status === 'error') {
      return { ok: false, message: sourceState.outcome.message };
    }
    const sourceOccupied = sourceState.status === 'exists';
    if (sourceOccupied && !force) {
      return conflictResult(
        `原位置「${sourceResolved.relativePath}」已有新文件或目录占用，继续撤销会覆盖原位置内容。`,
      );
    }

    const expectedFiles = parseExpectedPostWriteFiles(token.expectedPostWriteFiles);
    if (!force && expectedFiles !== null && !fileHashesMatch(expectedFiles, currentFiles)) {
      return conflictResult(
        '这篇笔记在重命名或移动后你又手动编辑过，继续撤销可能会影响你的最新修改。',
      );
    }

    // 所有前置安全校验必须在触碰现有目标前完成（A-TL-01）。
    if (sourceOccupied && sourceState.status === 'exists' && sourceState.stat.isSymbolicLink()) {
      return { ok: false, message: '原位置包含符号链接路径，已拒绝覆盖还原。' };
    }
    const parentSafe = await ensureSafeNotesParentDir(
      sourceResolved.rootPath,
      sourceResolved.resolvedPath,
    );
    if (!parentSafe.ok) {
      return { ok: false, message: parentSafe.reason };
    }

    let existingSourceFiles: Awaited<ReturnType<typeof collectMarkdownFilesRecursive>> = [];
    let backupPath: string | null = null;
    const swapResult = await withNotesRootLock(sourceResolved.rootPath, async (): Promise<
      | { ok: true }
      | { ok: false; message: string }
    > => {
      const targetSymlinkCheck = await assertNoSymlinkSegments(
        targetResolved.rootPath,
        targetResolved.resolvedPath,
      );
      if (!targetSymlinkCheck.ok) {
        return { ok: false, message: targetSymlinkCheck.reason };
      }
      const sourceSymlinkCheck = await assertNoSymlinkSegments(
        sourceResolved.rootPath,
        sourceResolved.resolvedPath,
      );
      if (!sourceSymlinkCheck.ok) {
        return { ok: false, message: sourceSymlinkCheck.reason };
      }
      const realRootInLock = await fs.realpath(sourceResolved.rootPath);
      let realTargetInLock: string;
      try {
        realTargetInLock = await fs.realpath(targetResolved.resolvedPath);
      } catch (error) {
        return {
          ok: false,
          message: classifyNotesFsError(error, `「${targetResolved.relativePath}」`).message,
        };
      }
      const targetRealCheck = assertRealRelativePathSafe(realRootInLock, realTargetInLock);
      if (!targetRealCheck.ok) {
        return { ok: false, message: targetRealCheck.reason };
      }
      let realSourceParent: string;
      try {
        realSourceParent = await fs.realpath(path.dirname(sourceResolved.resolvedPath));
      } catch (error) {
        return {
          ok: false,
          message: classifyNotesFsError(error, `原位置「${sourceResolved.relativePath}」`).message,
        };
      }
      const parentRealCheck = assertRealRelativePathSafe(realRootInLock, realSourceParent);
      if (!parentRealCheck.ok) {
        return { ok: false, message: parentRealCheck.reason };
      }

      if (!caseOnlySamePath) {
        const liveSourceState = await statPathOrNullIfMissing(
          sourceResolved.resolvedPath,
          `原位置「${sourceResolved.relativePath}」`,
        );
        if (liveSourceState.status === 'error') {
          return { ok: false, message: liveSourceState.outcome.message };
        }
        if (liveSourceState.status === 'exists' && liveSourceState.stat.isSymbolicLink()) {
          return { ok: false, message: '原位置包含符号链接路径，已拒绝覆盖还原。' };
        }
        if (sourceOccupied && force && liveSourceState.status === 'exists') {
          let realSourceInLock: string;
          try {
            realSourceInLock = await fs.realpath(sourceResolved.resolvedPath);
          } catch (error) {
            return {
              ok: false,
              message: classifyNotesFsError(error, `原位置「${sourceResolved.relativePath}」`).message,
            };
          }
          const sourceRealCheck = assertRealRelativePathSafe(realRootInLock, realSourceInLock);
          if (!sourceRealCheck.ok) {
            return { ok: false, message: sourceRealCheck.reason };
          }
          try {
            existingSourceFiles = await collectMarkdownFilesRecursive(
              sourceResolved.resolvedPath,
              sourceResolved.rootPath,
              realRootInLock,
            );
          } catch {
            // best-effort list for FTS cleanup after swap succeeds
          }
          try {
            backupPath = await moveTargetToBackupForForce(sourceResolved.resolvedPath);
          } catch (backupError) {
            return {
              ok: false,
              message: classifyNotesFsError(backupError, `原位置「${sourceResolved.relativePath}」`).message,
            };
          }
        }
      }

      try {
        if (caseOnlySamePath) {
          await renameCaseOnlyWithTemp(
            targetResolved.resolvedPath,
            sourceResolved.resolvedPath,
          );
        } else {
          await renameNoOverwriteSafe(targetResolved.resolvedPath, sourceResolved.resolvedPath);
        }
      } catch (renameError) {
        let restoreNote = '';
        if (backupPath) {
          try {
            await renameWithRetry(backupPath, sourceResolved.resolvedPath);
          } catch {
            restoreNote = '（警告：原位置临时备份自动恢复失败，请检查笔记目录中 .~lm-undo-bak-* 文件）';
          }
        }
        return {
          ok: false,
          message: `${toUserFriendlyErrorMessage(renameError, '撤回移动或重命名失败，原文件未改动')}${restoreNote}`,
        };
      }
      return { ok: true };
    });
    if (!swapResult.ok) {
      return swapResult;
    }

    let nextDocs: Record<string, NoteMetaEntry> = {};
    try {
      const currentMeta = await readNotesMetaFromRoot(sourceResolved.rootPath);
      const currentPosixDocs = toPosixMetaDocs(currentMeta);
      const metaPatch: Record<string, NoteMetaEntry | null> = {};
      for (const key of Object.keys(currentPosixDocs)) {
        if (
          key === targetResolved.relativePath
          || key.startsWith(`${targetResolved.relativePath}/`)
        ) {
          metaPatch[key] = null;
        }
      }
      for (const file of existingSourceFiles) {
        metaPatch[file.relativePath] = null;
      }
      if (isPlainRecord(token.previousMetaDocs)) {
        for (const [rawKey, rawEntry] of Object.entries(token.previousMetaDocs)) {
          const posixKey = toPosixRelativePath(rawKey);
          if (
            posixKey === sourceResolved.relativePath
            || posixKey.startsWith(`${sourceResolved.relativePath}/`)
          ) {
            const entry = sanitizeMetaEntry(rawEntry);
            if (entry.tags.length > 0 || entry.starred) {
              metaPatch[posixKey] = {
                tags: entry.tags,
                ...(entry.starred ? { starred: true } : {}),
              };
            }
          }
        }
      }
      const mergedMeta = await writeMergedNotesMetaToRoot(sourceResolved.rootPath, {
        version: 1,
        docs: metaPatch,
      });
      nextDocs = toPosixMetaDocs(mergedMeta);
    } catch (metaError) {
      if (caseOnlySamePath) {
        await renameCaseOnlyWithTemp(
          sourceResolved.resolvedPath,
          targetResolved.resolvedPath,
        ).catch(() => undefined);
      } else {
        await renameWithRetry(sourceResolved.resolvedPath, targetResolved.resolvedPath).catch(() => undefined);
      }
      if (backupPath) {
        await renameWithRetry(backupPath, sourceResolved.resolvedPath).catch(() => undefined);
      }
      return {
        ok: false,
        message: toUserFriendlyErrorMessage(metaError, '还原笔记元数据失败，已回退本次撤销'),
      };
    }

    if (backupPath) {
      await fs.rm(backupPath, { recursive: true, force: true }).catch(() => undefined);
    }

    for (const file of existingSourceFiles) {
      safeRemoveNoteIndex(deps.ftsRepo, file.relativePath);
    }
    for (const file of currentFiles) {
      safeRemoveNoteIndex(deps.ftsRepo, file.relativePath);
    }
    try {
      const revertedFiles = await collectMarkdownFilesRecursive(
        sourceResolved.resolvedPath,
        sourceResolved.rootPath,
        realRoot,
      );
      for (const file of revertedFiles) {
        const metaEntry = nextDocs[file.relativePath];
        safeUpsertNoteIndex(deps.ftsRepo, {
          notePath: file.relativePath,
          title: deriveNoteTitle(file.relativePath),
          content: file.content,
          tags: metaEntry?.tags ?? [],
        });
      }
    } catch {
      // best-effort FTS refresh after swap committed
    }

    await safeNotifyNotesMutated(deps.onNotesMutated);
    return {
      ok: true,
      changedKeys: ['notes'],
      message: `已将「${targetResolved.relativePath}」还原回「${sourceResolved.relativePath}」`,
    };
  }

  if (token.kind === 'notes-restore-trash') {
    const trashId = typeof token.trashId === 'string' ? token.trashId.trim() : '';
    if (!trashId || !SAFE_INTERNAL_ID_REGEX.test(trashId)) {
      return { ok: false, message: '回收记录标识无效，暂时无法还原。' };
    }

    const manifests = await readTrashManifests(rootPath);
    const matched = manifests.find((item) => item.manifest.trashId === trashId);
    if (!matched) {
      return { ok: false, message: '在笔记回收站中找不到对应的已删除笔记，可能已被恢复或清理。' };
    }

    const restoreRelInput =
      typeof token.relativePath === 'string' && token.relativePath.trim().length > 0
        ? token.relativePath.trim()
        : matched.manifest.relativePath;
    const targetResolved = await resolveSafeNotesTarget(pathDeps, restoreRelInput, {
      requireMarkdown: matched.manifest.targetType === 'file',
    });
    if (!targetResolved.ok) {
      return { ok: false, message: targetResolved.outcome.message };
    }
    const segCheck = normalizeTargetSegmentValidation(restoreRelInput, targetResolved.rootPath);
    if (!segCheck.ok) {
      return { ok: false, message: segCheck.outcome.message };
    }

    // 所有 payload 校验、递归体积校验与目标安全校验必须在动现有目标之前完成（A-TL-01）。
    const payloadSymlinkCheck = await assertNoSymlinkSegments(
      matched.bucketDir,
      matched.payloadPath,
    );
    if (!payloadSymlinkCheck.ok) {
      return { ok: false, message: payloadSymlinkCheck.reason };
    }
    const payloadState = await statPathOrNullIfMissing(
      matched.payloadPath,
      '回收记录中的目标文件',
    );
    if (payloadState.status === 'missing') {
      return { ok: false, message: '回收记录中的目标文件已不存在，暂时无法还原。' };
    }
    if (payloadState.status === 'error') {
      return { ok: false, message: payloadState.outcome.message };
    }
    if (payloadState.stat.isSymbolicLink()) {
      return { ok: false, message: '回收记录中的目标文件异常或包含符号链接，已拒绝还原。' };
    }
    if (
      matched.manifest.targetType === 'directory'
        ? !payloadState.stat.isDirectory()
        : !payloadState.stat.isFile()
    ) {
      return { ok: false, message: '回收记录中的目标类型与清单不一致，已拒绝还原。' };
    }
    const payloadLimitCheck = await validateNotesTreeLimits(
      matched.payloadPath,
      matched.bucketDir,
      { skipDotNames: false },
    );
    if (!payloadLimitCheck.ok) {
      return { ok: false, message: payloadLimitCheck.outcome.message };
    }
    const realBucketDir = await fs.realpath(matched.bucketDir);
    const realPayload = await fs.realpath(matched.payloadPath);
    if (!isWithinResolvedRoot(realPayload, realBucketDir)) {
      return { ok: false, message: '回收记录中的目标路径越界，已拒绝还原。' };
    }

    const targetState = await statPathOrNullIfMissing(
      targetResolved.resolvedPath,
      `原路径「${targetResolved.relativePath}」`,
    );
    if (targetState.status === 'error') {
      return { ok: false, message: targetState.outcome.message };
    }
    const targetExists = targetState.status === 'exists';
    if (targetExists && !force) {
      return conflictResult(
        `原路径「${targetResolved.relativePath}」现在已有新文件占用，继续撤销会覆盖当前内容。`,
      );
    }
    if (targetExists && targetState.status === 'exists' && targetState.stat.isSymbolicLink()) {
      return { ok: false, message: '原路径包含符号链接，已拒绝覆盖还原。' };
    }

    const parentSafe = await ensureSafeNotesParentDir(
      targetResolved.rootPath,
      targetResolved.resolvedPath,
    );
    if (!parentSafe.ok) {
      return { ok: false, message: parentSafe.reason };
    }

    let realRoot = '';
    let existingTargetFiles: Awaited<ReturnType<typeof collectMarkdownFilesRecursive>> = [];
    let backupPath: string | null = null;
    const swapResult = await withNotesRootLock(targetResolved.rootPath, async (): Promise<
      | { ok: true }
      | { ok: false; message: string }
    > => {
      const payloadSymlinkCheck = await assertNoSymlinkSegments(
        matched.bucketDir,
        matched.payloadPath,
      );
      if (!payloadSymlinkCheck.ok) {
        return { ok: false, message: payloadSymlinkCheck.reason };
      }
      const targetSymlinkCheck = await assertNoSymlinkSegments(
        targetResolved.rootPath,
        targetResolved.resolvedPath,
      );
      if (!targetSymlinkCheck.ok) {
        return { ok: false, message: targetSymlinkCheck.reason };
      }
      const realRootInLock = await fs.realpath(targetResolved.rootPath);
      realRoot = realRootInLock;
      const realBucketDirInLock = await fs.realpath(matched.bucketDir);
      let realPayloadInLock: string;
      try {
        realPayloadInLock = await fs.realpath(matched.payloadPath);
      } catch (error) {
        return {
          ok: false,
          message: classifyNotesFsError(error, '回收记录中的目标文件').message,
        };
      }
      if (!isWithinResolvedRoot(realPayloadInLock, realBucketDirInLock)) {
        return { ok: false, message: '回收记录中的目标路径越界，已拒绝还原。' };
      }
      let realTargetParent: string;
      try {
        realTargetParent = await fs.realpath(path.dirname(targetResolved.resolvedPath));
      } catch (error) {
        return {
          ok: false,
          message: classifyNotesFsError(error, `原路径「${targetResolved.relativePath}」`).message,
        };
      }
      const parentRealCheck = assertRealRelativePathSafe(realRootInLock, realTargetParent);
      if (!parentRealCheck.ok) {
        return { ok: false, message: parentRealCheck.reason };
      }

      const liveTargetState = await statPathOrNullIfMissing(
        targetResolved.resolvedPath,
        `原路径「${targetResolved.relativePath}」`,
      );
      if (liveTargetState.status === 'error') {
        return { ok: false, message: liveTargetState.outcome.message };
      }
      if (liveTargetState.status === 'exists' && liveTargetState.stat.isSymbolicLink()) {
        return { ok: false, message: '原路径包含符号链接，已拒绝覆盖还原。' };
      }
      if (targetExists && force && liveTargetState.status === 'exists') {
        let realTargetInLock: string;
        try {
          realTargetInLock = await fs.realpath(targetResolved.resolvedPath);
        } catch (error) {
          return {
            ok: false,
            message: classifyNotesFsError(error, `原路径「${targetResolved.relativePath}」`).message,
          };
        }
        const targetRealCheck = assertRealRelativePathSafe(realRootInLock, realTargetInLock);
        if (!targetRealCheck.ok) {
          return { ok: false, message: targetRealCheck.reason };
        }
        try {
          existingTargetFiles = await collectMarkdownFilesRecursive(
            targetResolved.resolvedPath,
            targetResolved.rootPath,
            realRootInLock,
          );
        } catch {
          // best-effort list for FTS cleanup after swap succeeds
        }
        try {
          backupPath = await moveTargetToBackupForForce(targetResolved.resolvedPath);
        } catch (backupError) {
          return {
            ok: false,
            message: classifyNotesFsError(backupError, `原路径「${targetResolved.relativePath}」`).message,
          };
        }
      }

      try {
        await renameNoOverwriteSafe(matched.payloadPath, targetResolved.resolvedPath);
      } catch (renameError) {
        let restoreNote = '';
        if (backupPath) {
          try {
            await renameWithRetry(backupPath, targetResolved.resolvedPath);
          } catch {
            restoreNote = '（警告：原路径临时备份自动恢复失败，请检查笔记目录中 .~lm-undo-bak-* 文件）';
          }
        }
        return {
          ok: false,
          message: `${toUserFriendlyErrorMessage(renameError, '还原笔记失败，原文件未改动')}${restoreNote}`,
        };
      }
      return { ok: true };
    });
    if (!swapResult.ok) {
      return swapResult;
    }

    const metaPatch: Record<string, NoteMetaEntry | null> = {};
    for (const file of existingTargetFiles) {
      metaPatch[file.relativePath] = null;
    }
    const origPrefix = matched.manifest.relativePath;
    for (const [oldKey, metaEntry] of Object.entries(matched.manifest.previousMetaDocs ?? {})) {
      const posixOld = toPosixRelativePath(oldKey);
      if (posixOld !== origPrefix && !posixOld.startsWith(`${origPrefix}/`)) {
        continue;
      }
      const mappedKey = posixOld === origPrefix
        ? targetResolved.relativePath
        : `${targetResolved.relativePath}${posixOld.slice(origPrefix.length)}`;
      metaPatch[mappedKey] = {
        tags: [...(metaEntry.tags ?? [])],
        ...(metaEntry.starred ? { starred: true } : {}),
      };
    }
    let nextDocs: Record<string, NoteMetaEntry> = {};
    try {
      const mergedMeta = await writeMergedNotesMetaToRoot(targetResolved.rootPath, {
        version: 1,
        docs: metaPatch,
      });
      nextDocs = toPosixMetaDocs(mergedMeta);
    } catch (metaError) {
      await renameWithRetry(targetResolved.resolvedPath, matched.payloadPath).catch(() => undefined);
      if (backupPath) {
        await renameWithRetry(backupPath, targetResolved.resolvedPath).catch(() => undefined);
      }
      return {
        ok: false,
        message: toUserFriendlyErrorMessage(metaError, '还原笔记元数据失败，已退回回收站并保留原文件'),
      };
    }

    if (backupPath) {
      await fs.rm(backupPath, { recursive: true, force: true }).catch(() => undefined);
    }

    for (const file of existingTargetFiles) {
      safeRemoveNoteIndex(deps.ftsRepo, file.relativePath);
    }
    try {
      const restoredFiles = await collectMarkdownFilesRecursive(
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
    } catch {
      // best-effort FTS update after swap committed
    }

    await fs.rm(matched.bucketDir, { recursive: true, force: true }).catch(() => undefined);
    await safeNotifyNotesMutated(deps.onNotesMutated);
    return {
      ok: true,
      changedKeys: ['notes'],
      message: `已从回收目录还原「${targetResolved.relativePath}」`,
    };
  }

  if (token.kind === 'notes-redelete-restored') {
    const rawRelPath = typeof token.relativePath === 'string' ? token.relativePath.trim() : '';
    const targetType = token.targetType === 'directory' ? 'directory' : 'file';
    if (!rawRelPath) {
      return { ok: false, message: '恢复撤销信息缺少文件路径，暂时无法撤销。' };
    }
    const resolved = await resolveSafeNotesTarget(pathDeps, rawRelPath, {
      requireMarkdown: targetType === 'file',
    });
    if (!resolved.ok) {
      return { ok: false, message: resolved.outcome.message };
    }

    const targetState = await statPathOrNullIfMissing(
      resolved.resolvedPath,
      `笔记「${resolved.relativePath}」`,
    );
    if (targetState.status === 'missing') {
      return { ok: false, message: `笔记「${resolved.relativePath}」已不存在，无法撤销恢复。` };
    }
    if (targetState.status === 'error') {
      return { ok: false, message: targetState.outcome.message };
    }
    const targetStat = targetState.stat;
    if (targetStat.isSymbolicLink()) {
      return { ok: false, message: '检测到符号链接路径，已拒绝操作。' };
    }

    const sizeCheck = await validateNotesTreeLimits(
      resolved.resolvedPath,
      resolved.rootPath,
      { skipDotNames: true },
    );
    if (!sizeCheck.ok) {
      return { ok: false, message: sizeCheck.outcome.message };
    }

    const realRoot = await fs.realpath(resolved.rootPath);
    const realTarget = await fs.realpath(resolved.resolvedPath);
    const realCheck = assertRealRelativePathSafe(realRoot, realTarget);
    if (!realCheck.ok) {
      return { ok: false, message: realCheck.reason };
    }
    let currentFiles;
    try {
      currentFiles = await collectMarkdownFilesRecursive(
        resolved.resolvedPath,
        resolved.rootPath,
        realRoot,
      );
    } catch (error) {
      if (error instanceof NoteFileTooLargeError) {
        return { ok: false, message: error.message };
      }
      throw error;
    }

    const expectedFiles = parseExpectedPostWriteFiles(token.expectedPostWriteFiles);
    if (!force && expectedFiles !== null && !fileHashesMatch(expectedFiles, currentFiles)) {
      return conflictResult(
        '这篇笔记在恢复后你又手动编辑过，继续撤销会将其重新移回回收目录。',
      );
    }

    const currentMeta = await readNotesMetaFromRoot(resolved.rootPath);
    const previousMetaDocs: Record<string, NoteMetaEntry> = {};
    for (const [key, entry] of Object.entries(toPosixMetaDocs(currentMeta))) {
      if (key === resolved.relativePath || key.startsWith(`${resolved.relativePath}/`)) {
        previousMetaDocs[key] = entry;
      }
    }

    const deletedAt = deps.nowIso;
    const trashId = `${deletedAt.replace(/[^a-zA-Z0-9_-]/g, '-')}-${randomUUID().slice(0, 8)}`;
    const bucketDir = path.join(resolved.rootPath, NOTES_META_DIR, 'trash', trashId);
    const trashPath = path.join(bucketDir, ...resolved.relativePath.split('/'));
    const bucketSymlinkCheck = await assertNoSymlinkSegments(resolved.rootPath, bucketDir);
    if (!bucketSymlinkCheck.ok) {
      return { ok: false, message: bucketSymlinkCheck.reason };
    }
    const trashSymlinkCheck = await assertNoSymlinkSegments(resolved.rootPath, trashPath);
    if (!trashSymlinkCheck.ok) {
      return { ok: false, message: trashSymlinkCheck.reason };
    }
    const trashParentDir = path.dirname(trashPath);
    await fs.mkdir(trashParentDir, { recursive: true });
    const realTrashParent = await fs.realpath(trashParentDir);
    if (!isWithinRealRoot(realTrashParent, realRoot)) {
      return { ok: false, message: '回收目录解析后越出笔记根目录，已拒绝移回回收目录。' };
    }
    await withNotesRootLock(resolved.rootPath, () =>
      renameNoOverwriteSafe(resolved.resolvedPath, trashPath));

    const manifest: NotesTrashManifest = {
      version: 1,
      trashId,
      relativePath: resolved.relativePath,
      targetType: targetStat.isDirectory() ? 'directory' : 'file',
      deletedAt,
      deletedNotePaths: currentFiles.map((file) => file.relativePath),
      previousMetaDocs,
    };
    try {
      await atomicWriteFileSafe(
        path.join(bucketDir, NOTES_TRASH_MANIFEST_FILE),
        `${JSON.stringify(manifest, null, 2)}\n`,
      );
    } catch (manifestError) {
      await renameWithRetry(trashPath, resolved.resolvedPath).catch(() => undefined);
      await fs.rm(bucketDir, { recursive: true, force: true }).catch(() => undefined);
      return {
        ok: false,
        message: toUserFriendlyErrorMessage(manifestError, '写入回收记录失败，已还原原笔记'),
      };
    }

    try {
      await cleanupNotesMetaOnDelete(resolved.rootPath, resolved.resolvedPath);
    } catch {
      // best-effort metadata cleanup after trash move + manifest succeeded
    }

    for (const file of currentFiles) {
      safeRemoveNoteIndex(deps.ftsRepo, file.relativePath);
    }
    await safeNotifyNotesMutated(deps.onNotesMutated);
    return {
      ok: true,
      changedKeys: ['notes'],
      message: `已撤销恢复，将「${resolved.relativePath}」重新移回回收目录`,
    };
  }

  return { ok: false, message: '这项笔记操作暂不支持自动撤销。' };
};
