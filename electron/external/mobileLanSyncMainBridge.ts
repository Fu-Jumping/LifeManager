import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { buildDailyStatsFromFocusLogs } from '../../src/commands/focusDerived';
import type { DBData } from '../../src/types';
import type {
  MemoryAuthority,
  MemoryEvidenceRef,
  MemoryProvenanceView,
  MemoryStatus,
  MemoryType,
  PrivacyLevel,
  ProfileActor,
  ProfileAuthority,
  ProfileRevisionProposalView,
  ProposalStatus,
  UserProfileFieldView,
} from '../../src/types/aiMemory';
import {
  assertNoSymlinkSegments,
  assertRealRelativePathSafe,
} from '../ai/tools/notes/notesSecurity';
import {
  getRelativeWithinRoot,
  isMarkdownFileName,
  readNotesMetaFromRoot,
  resolvePathInRoot,
  writeMergedNotesMetaToRoot,
  type NoteMetaEntry,
} from '../shared/notesFsCore';
import { segmentForFtsIndex } from '../storage/zhSegmenter';
import { atomicWriteFileSafe } from './atomicFile';
import {
  DANGEROUS_OBJECT_KEYS,
  MobileLanSyncHttpError,
  normalizeLanNotePosixPath,
  type LanSyncAiV2Payload,
  type LanSyncMemoryAuditLogRecord,
  type LanSyncMemoryItemRecord,
  type LanSyncMemoryProvenanceRecord,
  type LanSyncNoteMetaEntry,
  type LanSyncPendingRunRecord,
  type MobileLanSyncStartOptions,
  type MobileLanSyncStatusSnapshot,
} from './mobileLanSyncContract';
import {
  createMobileLanSyncService,
  type MobileLanSyncNoteRecord,
  type MobileLanSyncNotesStore,
} from './mobileLanSyncService';

const MAX_NOTE_SCAN_DEPTH = 20;
const MAX_NOTE_FILE_BYTES = 5 * 1024 * 1024;
const SKIPPED_NOTE_SEGMENTS = new Set(['.git', 'node_modules', '.lifemanager', '.conflicts']);
const RETRYABLE_RENAME_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);
const RENAME_RETRY_DELAYS_MS = [25, 50, 100, 150, 200] as const;

const PROFILE_AUTHORITIES = new Set<ProfileAuthority>([
  'user_locked',
  'user_edited',
  'ai_inferred',
]);
const PRIVACY_LEVELS = new Set<PrivacyLevel>([
  'standard',
  'local_only',
  'excluded_from_ai',
]);
const PROFILE_ACTORS = new Set<ProfileActor>(['user', 'ai']);
const PROPOSAL_STATUSES = new Set<ProposalStatus>([
  'pending',
  'accepted',
  'rejected',
  'expired',
]);
const MEMORY_TYPES = new Set<MemoryType>(['episodic', 'semantic', 'procedural']);
const MEMORY_STATUSES = new Set<MemoryStatus>(['active', 'archived', 'invalidated']);
const MEMORY_AUTHORITIES = new Set<MemoryAuthority>([
  'user_explicit',
  'user_edited',
  'ai_inferred',
  'log_derived',
]);
const PENDING_RUN_STATUSES = new Set<LanSyncPendingRunRecord['status']>([
  'awaiting_approval',
  'resumed',
  'rejected',
  'expired',
]);

const sleepMs = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

const getErrnoCode = (error: unknown): string => {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : '';
};

const isSkippedSegment = (segment: string): boolean =>
  segment.startsWith('.') || SKIPPED_NOTE_SEGMENTS.has(segment.toLowerCase());

const isCaseInsensitiveFs = (): boolean =>
  process.platform === 'win32' || process.platform === 'darwin';

const toMetaGroupKey = (normalizedPosix: string): string =>
  isCaseInsensitiveFs() ? normalizedPosix.toLowerCase() : normalizedPosix;

const isSameMetaNormalizedPath = (leftNormalized: string, rightNormalized: string): boolean =>
  toMetaGroupKey(leftNormalized) === toMetaGroupKey(rightNormalized);

const assertNotesRootSafe = async (
  resolvedRoot: string,
  allowMissing: boolean,
): Promise<void> => {
  let rootStat: Awaited<ReturnType<typeof fs.lstat>>;
  try {
    rootStat = await fs.lstat(resolvedRoot);
  } catch (error) {
    const code = getErrnoCode(error);
    if (allowMissing && (code === 'ENOENT' || code === 'ENOTDIR')) {
      return;
    }
    throw error;
  }
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    throw new Error('笔记根目录为符号链接或非法目录，出于安全边界已拒绝访问');
  }
};

const normalizeSafeLanMetaKey = (rawKey: string): string | null => {
  if (DANGEROUS_OBJECT_KEYS.has(rawKey)) {
    return null;
  }
  let normalizedKey: string;
  try {
    normalizedKey = normalizeLanNotePosixPath(rawKey);
  } catch {
    return null;
  }
  const segments = normalizedKey.split('/');
  if (segments.length === 0 || segments.some((seg) => isSkippedSegment(seg))) {
    return null;
  }
  const leaf = segments[segments.length - 1];
  if (!leaf || !isMarkdownFileName(leaf)) {
    return null;
  }
  return normalizedKey;
};

const assertNotesMetaPathSafe = async (resolvedRoot: string): Promise<void> => {
  let rootStat: Awaited<ReturnType<typeof fs.lstat>> | null = null;
  try {
    rootStat = await fs.lstat(resolvedRoot);
  } catch (error) {
    const code = getErrnoCode(error);
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return;
    }
    throw error;
  }
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    throw new Error('笔记根目录路径异常，已拒绝访问元数据');
  }

  const metaDirPath = path.join(resolvedRoot, '.lifemanager');
  const metaFilePath = path.join(metaDirPath, 'note-meta.json');
  const metaSec = await assertNoSymlinkSegments(resolvedRoot, metaFilePath);
  if (!metaSec.ok) {
    throw new Error(metaSec.reason);
  }

  const realRoot = await fs.realpath(resolvedRoot);

  let metaDirStat: Awaited<ReturnType<typeof fs.lstat>> | null = null;
  try {
    metaDirStat = await fs.lstat(metaDirPath);
  } catch (error) {
    const code = getErrnoCode(error);
    if (code !== 'ENOENT' && code !== 'ENOTDIR') {
      throw error;
    }
  }
  let realMetaDir: string | null = null;
  if (metaDirStat) {
    if (metaDirStat.isSymbolicLink() || !metaDirStat.isDirectory()) {
      throw new Error('检测到符号链接或非法元数据目录，出于安全边界已拒绝访问');
    }
    realMetaDir = await fs.realpath(metaDirPath);
    const relMetaDir = getRelativeWithinRoot(realMetaDir, realRoot);
    const expectedMetaDir = '.lifemanager';
    const isExactMetaDir =
      relMetaDir !== null
      && (isCaseInsensitiveFs()
        ? relMetaDir.toLowerCase() === expectedMetaDir
        : relMetaDir === expectedMetaDir);
    if (!isExactMetaDir) {
      throw new Error('检测到符号链接越界，已拒绝访问元数据目录');
    }
  }

  let metaFileStat: Awaited<ReturnType<typeof fs.lstat>> | null = null;
  try {
    metaFileStat = await fs.lstat(metaFilePath);
  } catch (error) {
    const code = getErrnoCode(error);
    if (code !== 'ENOENT' && code !== 'ENOTDIR') {
      throw error;
    }
  }
  if (metaFileStat) {
    if (metaFileStat.isSymbolicLink() || !metaFileStat.isFile()) {
      throw new Error('检测到符号链接或非法元数据文件，出于安全边界已拒绝访问');
    }
    const realMetaFile = await fs.realpath(metaFilePath);
    const relMetaFile = getRelativeWithinRoot(realMetaFile, realRoot);
    const expectedMetaFile = path.join('.lifemanager', 'note-meta.json');
    const isExactMetaFile =
      relMetaFile !== null
      && (isCaseInsensitiveFs()
        ? relMetaFile.toLowerCase() === expectedMetaFile
        : relMetaFile === expectedMetaFile);
    if (!isExactMetaFile) {
      throw new Error('检测到符号链接越界，已拒绝访问元数据文件');
    }
    if (realMetaDir) {
      const fileInMetaDirCheck = assertRealRelativePathSafe(realMetaDir, realMetaFile);
      if (!fileInMetaDirCheck.ok) {
        throw new Error(fileInMetaDirCheck.reason);
      }
    }
  }
};

const cleanupLanNotesMetaOnDelete = async (
  resolvedRoot: string,
  deletedNormalizedPosix: string,
): Promise<void> => {
  const existing = await readNotesMetaFromRoot(resolvedRoot);
  const patchDocs: Record<string, NoteMetaEntry | null> = {};
  let changed = false;
  for (const rawKey of Object.keys(existing.docs ?? {})) {
    if (DANGEROUS_OBJECT_KEYS.has(rawKey)) {
      continue;
    }
    let normKey: string;
    try {
      normKey = normalizeLanNotePosixPath(rawKey);
    } catch {
      continue;
    }
    if (isSameMetaNormalizedPath(normKey, deletedNormalizedPosix)) {
      patchDocs[rawKey] = null;
      changed = true;
    }
  }
  if (changed) {
    await writeMergedNotesMetaToRoot(resolvedRoot, {
      version: 1,
      docs: patchDocs,
    });
  }
};

const migrateLanNotesMetaOnRename = async (
  resolvedRoot: string,
  fromNormalizedPosix: string,
  toNormalizedPosix: string,
): Promise<void> => {
  const existing = await readNotesMetaFromRoot(resolvedRoot);
  const matchedRawKeys: string[] = [];
  const mergedTags: string[] = [];
  const seenTags = new Set<string>();
  let mergedStarred = false;
  let baseEntry: NoteMetaEntry | null = null;

  for (const [rawKey, entry] of Object.entries(existing.docs ?? {})) {
    if (DANGEROUS_OBJECT_KEYS.has(rawKey) || !entry || typeof entry !== 'object') {
      continue;
    }
    let normKey: string;
    try {
      normKey = normalizeLanNotePosixPath(rawKey);
    } catch {
      continue;
    }
    if (!isSameMetaNormalizedPath(normKey, fromNormalizedPosix)) {
      continue;
    }
    matchedRawKeys.push(rawKey);
    if (!baseEntry || rawKey === fromNormalizedPosix) {
      baseEntry = entry;
    }
    if (Array.isArray(entry.tags)) {
      for (const tag of entry.tags) {
        if (typeof tag === 'string') {
          const trimmed = tag.trim();
          if (trimmed && !seenTags.has(trimmed)) {
            seenTags.add(trimmed);
            mergedTags.push(trimmed);
          }
        }
      }
    }
    if (entry.starred === true) {
      mergedStarred = true;
    }
  }

  if (matchedRawKeys.length === 0) {
    if (isSameMetaNormalizedPath(fromNormalizedPosix, toNormalizedPosix)) {
      return;
    }
    const patchDocs: Record<string, NoteMetaEntry | null> = {};
    let hasStaleTarget = false;
    for (const rawKey of Object.keys(existing.docs ?? {})) {
      if (DANGEROUS_OBJECT_KEYS.has(rawKey)) {
        continue;
      }
      let normKey: string;
      try {
        normKey = normalizeLanNotePosixPath(rawKey);
      } catch {
        continue;
      }
      if (isSameMetaNormalizedPath(normKey, toNormalizedPosix)) {
        patchDocs[rawKey] = null;
        hasStaleTarget = true;
      }
    }
    if (hasStaleTarget) {
      await writeMergedNotesMetaToRoot(resolvedRoot, {
        version: 1,
        docs: patchDocs,
      });
    }
    return;
  }
  if (matchedRawKeys.length === 1 && matchedRawKeys[0] === toNormalizedPosix) {
    return;
  }

  const patchDocs: Record<string, NoteMetaEntry | null> = {};
  for (const rawKey of matchedRawKeys) {
    if (rawKey !== toNormalizedPosix) {
      patchDocs[rawKey] = null;
    }
  }
  for (const rawKey of Object.keys(existing.docs ?? {})) {
    if (DANGEROUS_OBJECT_KEYS.has(rawKey) || rawKey === toNormalizedPosix) {
      continue;
    }
    let normKey: string;
    try {
      normKey = normalizeLanNotePosixPath(rawKey);
    } catch {
      continue;
    }
    if (isSameMetaNormalizedPath(normKey, toNormalizedPosix)) {
      patchDocs[rawKey] = null;
    }
  }

  patchDocs[toNormalizedPosix] = {
    ...(baseEntry ?? {}),
    tags: mergedTags,
    ...(mergedStarred ? { starred: true } : { starred: false }),
  };

  await writeMergedNotesMetaToRoot(resolvedRoot, {
    version: 1,
    docs: patchDocs,
  });
};

const extractExactSegmentsPreservingUnicode = (rawRelPosix: string): string[] => {
  // Always run full canonical validation first (throws on traversal, control chars, hidden, reserved, etc.)
  normalizeLanNotePosixPath(rawRelPosix);
  let trimmed = rawRelPosix.trim().replace(/\\/g, '/');
  while (trimmed.startsWith('./')) {
    trimmed = trimmed.slice(2);
  }
  const segments = trimmed.split('/').filter((seg) => seg.length > 0 && seg !== '.');
  if (segments.length === 0) {
    throw new Error('笔记路径不能为空');
  }
  for (const segment of segments) {
    if (segment === '..' || isSkippedSegment(segment) || DANGEROUS_OBJECT_KEYS.has(segment)) {
      throw new Error('禁止访问受限或隐藏笔记路径');
    }
  }
  return segments;
};

const renameWithRetry = async (fromPath: string, toPath: string): Promise<void> => {
  for (let attempt = 0; attempt <= RENAME_RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      await fs.rename(fromPath, toPath);
      return;
    } catch (error) {
      const code = getErrnoCode(error);
      if (attempt >= RENAME_RETRY_DELAYS_MS.length || !RETRYABLE_RENAME_CODES.has(code)) {
        throw error;
      }
      await sleepMs(RENAME_RETRY_DELAYS_MS[attempt]!);
    }
  }
};

const allocateUniqueTempRenamePath = async (parentDir: string): Promise<string> => {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const candidate = path.join(parentDir, `.lm-rename-${randomBytes(6).toString('hex')}.tmp`);
    try {
      await fs.lstat(candidate);
    } catch (error) {
      if (getErrnoCode(error) === 'ENOENT') {
        return candidate;
      }
      throw error;
    }
  }
  throw new Error('无法为原子重命名分配唯一临时文件路径');
};

export interface DesktopLanNotesStoreDeps {
  getNotesRoot: () => string;
  assertWriteAllowed?: () => void;
  onNotesMutated?: () => Promise<void> | void;
}

/**
 * 创建面向桌面端真实本地笔记目录的局域网同步存储适配层：
 * - 统一校验 POSIX 路径规范化、`resolvePathInRoot` 越界防护与 `assertNoSymlinkSegments` 符号链接拦截；
 * - 支持跨平台两跳原子重命名（`absFrom -> absTemp -> absTo`），解决 macOS APFS/HFS+ 下 NFD -> NFC 覆盖误删风险；
 * - 读写 `note-meta.json` 时复用 `notesFsCore` 原子锁并保留已有非同步字段。
 */
export function createDesktopLanNotesStore(
  deps: DesktopLanNotesStoreDeps,
): MobileLanSyncNotesStore {
  const resolveSafeTarget = async (
    rawRelPosix: string,
    mode: 'exact' | 'canonical',
    overrideRoot?: string,
  ): Promise<{ absPath: string; resolvedRoot: string; normalizedPosix: string }> => {
    const normalizedPosix = normalizeLanNotePosixPath(rawRelPosix);
    const segments =
      mode === 'canonical'
        ? normalizedPosix.split('/')
        : extractExactSegmentsPreservingUnicode(rawRelPosix);
    for (const seg of segments) {
      if (isSkippedSegment(seg)) {
        throw new Error('禁止访问受限目录或隐藏路径');
      }
    }
    const leafName = segments[segments.length - 1];
    if (!leafName || !isMarkdownFileName(leafName)) {
      throw new Error('仅允许同步 Markdown（.md）笔记文件');
    }
    const resolvedRoot = path.resolve(overrideRoot ?? deps.getNotesRoot());
    await assertNotesRootSafe(resolvedRoot, true);
    const candidate = path.join(resolvedRoot, ...segments);
    const absPath = resolvePathInRoot(candidate, resolvedRoot);
    const sec = await assertNoSymlinkSegments(resolvedRoot, absPath);
    if (!sec.ok) {
      throw new Error(sec.reason);
    }
    return { absPath, resolvedRoot, normalizedPosix };
  };

  const verifyRealTargetInsideRoot = async (
    resolvedRoot: string,
    absPath: string,
  ): Promise<void> => {
    const [realRoot, realTarget] = await Promise.all([
      fs.realpath(resolvedRoot),
      fs.realpath(absPath),
    ]);
    const check = assertRealRelativePathSafe(realRoot, realTarget);
    if (!check.ok) {
      throw new Error(check.reason);
    }
  };

  return {
    async listFiles(): Promise<MobileLanSyncNoteRecord[]> {
      deps.assertWriteAllowed?.();
      const resolvedRoot = path.resolve(deps.getNotesRoot());
      let rootStat;
      try {
        rootStat = await fs.lstat(resolvedRoot);
      } catch (error) {
        const code = getErrnoCode(error);
        if (code === 'ENOENT' || code === 'ENOTDIR') {
          return [];
        }
        throw error;
      }
      if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
        return [];
      }

      const records: MobileLanSyncNoteRecord[] = [];
      const walk = async (
        currentDir: string,
        relSegments: readonly string[],
        depth: number,
      ): Promise<void> => {
        if (depth > MAX_NOTE_SCAN_DEPTH) {
          return;
        }
        let entries;
        try {
          entries = await fs.readdir(currentDir, { withFileTypes: true });
        } catch {
          return;
        }
        for (const entry of entries) {
          if (isSkippedSegment(entry.name) || entry.isSymbolicLink()) {
            continue;
          }
          const childAbs = path.join(currentDir, entry.name);
          let stat;
          try {
            stat = await fs.lstat(childAbs);
          } catch {
            continue;
          }
          if (stat.isSymbolicLink()) {
            continue;
          }
          if (stat.isDirectory()) {
            if (depth < MAX_NOTE_SCAN_DEPTH) {
              await walk(childAbs, [...relSegments, entry.name], depth + 1);
            }
            continue;
          }
          if (!stat.isFile() || !isMarkdownFileName(entry.name)) {
            continue;
          }
          if (stat.size > MAX_NOTE_FILE_BYTES) {
            continue;
          }
          const posixRel = [...relSegments, entry.name].join('/');
          try {
            normalizeLanNotePosixPath(posixRel);
          } catch {
            continue;
          }
          records.push({
            path: posixRel,
            updatedAt: stat.mtime.toISOString(),
          });
        }
      };

      await walk(resolvedRoot, [], 0);
      records.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
      return records;
    },

    async readFile(
      relativePosixPath: string,
    ): Promise<{ content: string; updatedAt: string } | null> {
      deps.assertWriteAllowed?.();
      const { absPath, resolvedRoot } = await resolveSafeTarget(relativePosixPath, 'exact');
      let stat;
      try {
        stat = await fs.lstat(absPath);
      } catch (error) {
        const code = getErrnoCode(error);
        if (code === 'ENOENT' || code === 'ENOTDIR') {
          return null;
        }
        throw error;
      }
      if (stat.isSymbolicLink()) {
        throw new Error('检测到符号链接路径，出于安全边界已拒绝访问');
      }
      if (!stat.isFile()) {
        return null;
      }
      if (stat.size > MAX_NOTE_FILE_BYTES) {
        throw new Error('笔记文件体积超出同步上限（5MB）');
      }
      await verifyRealTargetInsideRoot(resolvedRoot, absPath);
      const content = await fs.readFile(absPath, 'utf8');
      return {
        content,
        updatedAt: stat.mtime.toISOString(),
      };
    },

    async writeFile(
      relativePosixPath: string,
      content: string,
      updatedAt: string,
    ): Promise<void> {
      deps.assertWriteAllowed?.();
      if (Buffer.byteLength(content, 'utf8') > MAX_NOTE_FILE_BYTES) {
        throw new Error('笔记文件体积超出同步上限（5MB）');
      }
      const { absPath, resolvedRoot } = await resolveSafeTarget(relativePosixPath, 'canonical');
      const parentDir = path.dirname(absPath);
      await fs.mkdir(parentDir, { recursive: true });

      // 创建父目录后二次复检根目录、路径与符号链接，避免 TOCTOU 竞争
      await assertNotesRootSafe(resolvedRoot, false);
      resolvePathInRoot(absPath, resolvedRoot);
      const secAfterMkdir = await assertNoSymlinkSegments(resolvedRoot, absPath);
      if (!secAfterMkdir.ok) {
        throw new Error(secAfterMkdir.reason);
      }
      await verifyRealTargetInsideRoot(resolvedRoot, parentDir);

      try {
        const existingStat = await fs.lstat(absPath);
        if (existingStat.isSymbolicLink()) {
          throw new Error('检测到符号链接路径，出于安全边界已拒绝写入');
        }
        if (!existingStat.isFile()) {
          throw new Error('目标路径已存在且不是普通文件，无法覆盖写入');
        }
      } catch (error) {
        if (getErrnoCode(error) !== 'ENOENT') {
          throw error;
        }
      }

      await atomicWriteFileSafe(absPath, content);

      const parsedMs = Date.parse(updatedAt);
      if (Number.isFinite(parsedMs)) {
        const mtime = new Date(parsedMs);
        await fs.utimes(absPath, mtime, mtime).catch(() => undefined);
      }

      await deps.onNotesMutated?.();
    },

    async deleteFile(relativePosixPath: string): Promise<void> {
      deps.assertWriteAllowed?.();
      const { absPath, resolvedRoot, normalizedPosix } = await resolveSafeTarget(
        relativePosixPath,
        'exact',
      );
      await assertNotesMetaPathSafe(resolvedRoot);
      let stat;
      try {
        stat = await fs.lstat(absPath);
      } catch (error) {
        const code = getErrnoCode(error);
        if (code === 'ENOENT' || code === 'ENOTDIR') {
          return;
        }
        throw error;
      }
      if (stat.isSymbolicLink()) {
        throw new Error('检测到符号链接路径，出于安全边界已拒绝删除');
      }
      if (!stat.isFile()) {
        throw new Error('目标路径不是普通文件，无法删除');
      }
      await verifyRealTargetInsideRoot(resolvedRoot, absPath);

      try {
        await fs.unlink(absPath);
      } catch (error) {
        if (getErrnoCode(error) !== 'ENOENT') {
          throw error;
        }
      }
      try {
        await assertNotesMetaPathSafe(resolvedRoot);
        await cleanupLanNotesMetaOnDelete(resolvedRoot, normalizedPosix);
      } catch (metaError) {
        console.warn('[MobileLanSync] Failed to clean up note metadata after deleteFile:', metaError);
      } finally {
        await deps.onNotesMutated?.();
      }
    },

    async renameFile(
      fromRelativePosixPath: string,
      toRelativePosixPath: string,
    ): Promise<void> {
      deps.assertWriteAllowed?.();
      const activeRoot = deps.getNotesRoot();
      const fromTarget = await resolveSafeTarget(fromRelativePosixPath, 'exact', activeRoot);
      const toTarget = await resolveSafeTarget(toRelativePosixPath, 'canonical', activeRoot);
      const absFrom = fromTarget.absPath;
      const absTo = toTarget.absPath;
      const resolvedRoot = toTarget.resolvedRoot;
      await assertNotesMetaPathSafe(resolvedRoot);

      const fromStat = await fs.lstat(absFrom, { bigint: true });
      if (fromStat.isSymbolicLink()) {
        throw new Error('检测到符号链接路径，出于安全边界已拒绝重命名');
      }
      if (!fromStat.isFile()) {
        throw new Error('源路径不是普通文件，无法重命名');
      }
      await verifyRealTargetInsideRoot(resolvedRoot, absFrom);

      if (absFrom === absTo) {
        return;
      }

      const targetParentDir = path.dirname(absTo);
      await fs.mkdir(targetParentDir, { recursive: true });
      await assertNotesRootSafe(resolvedRoot, false);
      resolvePathInRoot(absTo, resolvedRoot);
      const secAfterMkdir = await assertNoSymlinkSegments(resolvedRoot, absTo);
      if (!secAfterMkdir.ok) {
        throw new Error(secAfterMkdir.reason);
      }
      await verifyRealTargetInsideRoot(resolvedRoot, targetParentDir);

      let toStat: Awaited<ReturnType<typeof fs.lstat>> | null = null;
      let sameInode = false;
      try {
        const bigToStat = await fs.lstat(absTo, { bigint: true });
        if (bigToStat.isSymbolicLink()) {
          throw new Error('目标路径为符号链接，出于安全边界已拒绝重命名');
        }
        if (!bigToStat.isFile()) {
          throw new Error('目标路径已存在且不是普通文件，无法重命名覆盖');
        }
        sameInode =
          bigToStat.dev === fromStat.dev
          && bigToStat.ino === fromStat.ino
          && fromStat.ino !== 0n;
        toStat = bigToStat as unknown as Awaited<ReturnType<typeof fs.lstat>>;
      } catch (error) {
        if (getErrnoCode(error) !== 'ENOENT') {
          throw error;
        }
      }

      // 两跳原子重命名（absFrom -> absTemp -> absTo），确保 APFS/HFS+（规范化/大小写不敏感）、
      // Windows NTFS 与 Linux ext4 均能无损更新目录项并在异常时安全回滚。
      const absTemp = await allocateUniqueTempRenamePath(targetParentDir);
      await renameWithRetry(absFrom, absTemp);

      try {
        await renameWithRetry(absTemp, absTo);
      } catch (secondError) {
        const code = getErrnoCode(secondError);
        if (
          toStat
          && !sameInode
          && (code === 'EEXIST' || code === 'EPERM' || code === 'EACCES')
        ) {
          const absBackup = await allocateUniqueTempRenamePath(targetParentDir);
          let backedUp = false;
          try {
            await renameWithRetry(absTo, absBackup);
            backedUp = true;
            await renameWithRetry(absTemp, absTo);
            await fs.rm(absBackup, { force: true }).catch(() => undefined);
          } catch (swapError) {
            if (backedUp) {
              await renameWithRetry(absBackup, absTo).catch(() => undefined);
            }
            await renameWithRetry(absTemp, absFrom).catch(() => undefined);
            throw swapError;
          }
        } else {
          await renameWithRetry(absTemp, absFrom).catch(() => undefined);
          throw secondError;
        }
      }

      try {
        await assertNotesMetaPathSafe(resolvedRoot);
        await migrateLanNotesMetaOnRename(
          resolvedRoot,
          fromTarget.normalizedPosix,
          toTarget.normalizedPosix,
        );
      } catch (metaError) {
        console.warn('[MobileLanSync] Failed to migrate note metadata after renameFile:', metaError);
      } finally {
        await deps.onNotesMutated?.();
      }
    },

    async readMeta(): Promise<Record<string, LanSyncNoteMetaEntry>> {
      deps.assertWriteAllowed?.();
      const resolvedRoot = path.resolve(deps.getNotesRoot());
      try {
        await fs.lstat(resolvedRoot);
      } catch (error) {
        const code = getErrnoCode(error);
        if (code === 'ENOENT' || code === 'ENOTDIR') {
          return {};
        }
        throw error;
      }
      await assertNotesMetaPathSafe(resolvedRoot);

      const rawMeta = await readNotesMetaFromRoot(resolvedRoot);
      const grouped = new Map<
        string,
        { canonicalKey: string; hasExactRawKey: boolean; tags: string[]; starred?: boolean }
      >();
      for (const [rawKey, entry] of Object.entries(rawMeta.docs ?? {})) {
        if (!entry || typeof entry !== 'object') {
          continue;
        }
        const normalizedKey = normalizeSafeLanMetaKey(rawKey);
        if (!normalizedKey) {
          continue;
        }
        const groupKey = toMetaGroupKey(normalizedKey);
        const isExactRawKey = rawKey === normalizedKey;
        const tags = Array.isArray(entry.tags)
          ? Array.from(
              new Set(
                entry.tags
                  .filter((t): t is string => typeof t === 'string')
                  .map((t) => t.trim())
                  .filter(Boolean),
              ),
            )
          : [];
        const prev = grouped.get(groupKey);
        if (prev) {
          const mergedTags = Array.from(new Set([...prev.tags, ...tags]));
          const mergedStarred = prev.starred === true || entry.starred === true;
          const canonicalKey = !prev.hasExactRawKey && isExactRawKey
            ? normalizedKey
            : prev.canonicalKey;
          grouped.set(groupKey, {
            canonicalKey,
            hasExactRawKey: prev.hasExactRawKey || isExactRawKey,
            tags: mergedTags,
            ...(mergedStarred ? { starred: true } : {}),
          });
        } else {
          grouped.set(groupKey, {
            canonicalKey: normalizedKey,
            hasExactRawKey: isExactRawKey,
            tags,
            ...(typeof entry.starred === 'boolean' ? { starred: entry.starred } : {}),
          });
        }
      }

      const result: Record<string, LanSyncNoteMetaEntry> = Object.create(null) as Record<
        string,
        LanSyncNoteMetaEntry
      >;
      for (const { canonicalKey, tags, starred } of grouped.values()) {
        result[canonicalKey] = {
          tags,
          ...(typeof starred === 'boolean' ? { starred } : {}),
        };
      }
      return result;
    },

    async writeMeta(merged: Record<string, LanSyncNoteMetaEntry>): Promise<void> {
      deps.assertWriteAllowed?.();
      const resolvedRoot = path.resolve(deps.getNotesRoot());
      await assertNotesMetaPathSafe(resolvedRoot);
      await fs.mkdir(resolvedRoot, { recursive: true });
      await assertNotesMetaPathSafe(resolvedRoot);
      const existing = await readNotesMetaFromRoot(resolvedRoot);

      const existingByNorm = new Map<
        string,
        { canonicalKey: string; hasExactRawKey: boolean; rawKeys: string[]; entry: NoteMetaEntry }
      >();
      for (const [rawKey, entry] of Object.entries(existing.docs ?? {})) {
        if (!entry || typeof entry !== 'object') {
          continue;
        }
        const normKey = normalizeSafeLanMetaKey(rawKey);
        if (!normKey) {
          // 保留非标准键（如非 .md 或受限目录）原样不误删
          continue;
        }
        const groupKey = toMetaGroupKey(normKey);
        const isExactRawKey = rawKey === normKey;
        const prev = existingByNorm.get(groupKey);
        if (prev) {
          prev.rawKeys.push(rawKey);
          if (isExactRawKey && !prev.hasExactRawKey) {
            prev.canonicalKey = normKey;
            prev.hasExactRawKey = true;
            prev.entry = entry;
          } else if (isExactRawKey && rawKey === prev.canonicalKey) {
            prev.entry = entry;
          }
        } else {
          existingByNorm.set(groupKey, {
            canonicalKey: normKey,
            hasExactRawKey: isExactRawKey,
            rawKeys: [rawKey],
            entry,
          });
        }
      }

      const incomingByNorm = new Map<
        string,
        { canonicalKey: string; tags: string[]; starred?: boolean }
      >();
      for (const [rawKey, entry] of Object.entries(merged ?? {})) {
        if (!entry || typeof entry !== 'object') {
          continue;
        }
        const normKey = normalizeSafeLanMetaKey(rawKey);
        if (!normKey) {
          continue;
        }
        const groupKey = toMetaGroupKey(normKey);
        const tags = Array.isArray(entry.tags)
          ? Array.from(
              new Set(
                entry.tags
                  .filter((t): t is string => typeof t === 'string')
                  .map((t) => t.trim())
                  .filter(Boolean),
              ),
            )
          : [];
        const nextStarred = entry.starred === true;
        const prev = incomingByNorm.get(groupKey);
        if (prev) {
          const mergedTags = Array.from(new Set([...prev.tags, ...tags]));
          const mergedStarred = prev.starred === true || nextStarred;
          const canonicalKey = existingByNorm.get(groupKey)?.canonicalKey ?? prev.canonicalKey;
          incomingByNorm.set(groupKey, {
            canonicalKey,
            tags: mergedTags,
            ...(mergedStarred ? { starred: true } : {}),
          });
        } else {
          const canonicalKey = existingByNorm.get(groupKey)?.canonicalKey ?? normKey;
          incomingByNorm.set(groupKey, {
            canonicalKey,
            tags,
            ...(typeof entry.starred === 'boolean' ? { starred: entry.starred } : {}),
          });
        }
      }

      const patchDocs: Record<string, NoteMetaEntry | null> = Object.create(null) as Record<
        string,
        NoteMetaEntry | null
      >;
      for (const [groupKey, { rawKeys }] of existingByNorm.entries()) {
        if (!incomingByNorm.has(groupKey)) {
          for (const rk of rawKeys) {
            patchDocs[rk] = null;
          }
        }
      }
      for (const [groupKey, entry] of incomingByNorm.entries()) {
        const existingGroup = existingByNorm.get(groupKey);
        const existingRecord = existingGroup?.entry;
        const targetKey = entry.canonicalKey;
        const starred = entry.starred === true;
        if (entry.tags.length === 0 && !starred) {
          for (const rk of existingGroup?.rawKeys ?? []) {
            if (rk !== targetKey) {
              patchDocs[rk] = null;
            }
          }
          patchDocs[targetKey] = null;
          continue;
        }
        for (const rk of existingGroup?.rawKeys ?? []) {
          if (rk !== targetKey) {
            patchDocs[rk] = null;
          }
        }
        const nextEntry: NoteMetaEntry = {
          ...(existingRecord ?? {}),
          tags: entry.tags,
          ...(starred ? { starred: true } : { starred: false }),
        };
        patchDocs[targetKey] = nextEntry;
      }

      await writeMergedNotesMetaToRoot(resolvedRoot, {
        version: 1,
        docs: patchDocs,
      });
      await deps.onNotesMutated?.();
    },
  };
}

// ============================================================================
// Desktop AI v2 SQLite Sync Adapter (6 v2 tables + memory_items_fts)
// ============================================================================

interface RawProfileFieldRow {
  field_key: string;
  category: string;
  label: string;
  value_text: string;
  authority: ProfileAuthority;
  confidence: number;
  evidence_count: number;
  evidence_refs_json: string;
  privacy_level: PrivacyLevel;
  updated_by: ProfileActor;
  created_at: string;
  updated_at: string;
}

interface RawProposalRow {
  id: string;
  field_key: string;
  current_value: string | null;
  proposed_value: string;
  rationale: string;
  evidence_refs_json: string;
  confidence: number;
  status: ProposalStatus;
  cooldown_until: string | null;
  created_at: string;
  resolved_at: string | null;
}

interface RawMemoryItemRow {
  id: string;
  memory_type: MemoryType;
  domain: string;
  title: string;
  content: string;
  segmented_text: string;
  tags_json: string;
  valid_from: string;
  valid_to: string | null;
  created_at: string;
  invalid_at: string | null;
  superseded_by: string | null;
  status: MemoryStatus;
  importance: number;
  confidence: number;
  evidence_count: number;
  last_accessed_at: string | null;
  last_confirmed_at: string;
  pinned: number;
  authority: MemoryAuthority;
  privacy_level: PrivacyLevel;
  deleted_at: string | null;
}

interface RawProvenanceRow {
  id: number;
  memory_id: string;
  source_type: string;
  source_id: string;
  source_date: string;
  source_excerpt: string | null;
  created_at: string;
}

interface RawAuditLogRow {
  id: number;
  target_table: string;
  target_id: string;
  action: string;
  actor: string;
  before_json: string | null;
  after_json: string | null;
  reason: string | null;
  created_at: string;
}

interface RawPendingRunRow {
  run_id: string;
  session_id: string;
  assistant_message_id: string;
  state_json: string;
  expected_versions_json: string;
  idempotency_key: string | null;
  status: LanSyncPendingRunRecord['status'];
  expires_at: string;
  created_at: string;
  updated_at: string;
}

const sqliteTableExists = (db: Database.Database, tableName: string): boolean => {
  const row = db
    .prepare(`SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1`)
    .get(tableName) as { found?: number } | undefined;
  return Boolean(row?.found);
};

const safeParseJsonArray = <T>(raw: string): T[] => {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
};

const clamp01 = (value: unknown, fallback: number): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(1, Math.max(0, value));
};

const clampImportance = (value: unknown, fallback = 5): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(10, Math.max(1, Math.round(value)));
};

const clampEvidenceCount = (value: unknown, fallback = 1): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.round(value));
};

const nonEmptyOrFallback = (value: unknown, fallback: string): string =>
  typeof value === 'string' && value.trim().length > 0 ? value : fallback;

const nullableString = (value: unknown): string | null =>
  typeof value === 'string' && value.length > 0 ? value : null;

export interface DesktopAiV2SyncAdapterDeps {
  getSqliteDatabase: () => Database.Database | null;
  onAiMemoryChanged?: () => void;
}

export interface DesktopAiV2SyncAdapter {
  getAiV2Snapshot: () => LanSyncAiV2Payload;
  applyAiV2Snapshot: (merged: LanSyncAiV2Payload) => void;
}

/**
 * 创建桌面端 6 张 AI v2 SQLite 表 + `memory_items_fts` 同步适配器。
 * SQLite 不可用（例如 lowdb 回退模式）时安全降级为空快照 / no-op。
 */
export function createDesktopAiV2SyncAdapter(
  deps: DesktopAiV2SyncAdapterDeps,
): DesktopAiV2SyncAdapter {
  const getOpenDb = (): Database.Database | null => {
    const db = deps.getSqliteDatabase();
    if (!db || !db.open) {
      return null;
    }
    return db;
  };

  return {
    getAiV2Snapshot(): LanSyncAiV2Payload {
      const db = getOpenDb();
      if (!db) {
        return {};
      }

      const payload: LanSyncAiV2Payload = {};

      if (sqliteTableExists(db, 'user_profile_fields')) {
        const rows = db
          .prepare('SELECT * FROM "user_profile_fields" ORDER BY field_key ASC')
          .all() as RawProfileFieldRow[];
        payload.userProfileFields = rows.map((row): UserProfileFieldView => ({
          fieldKey: row.field_key,
          category: row.category,
          label: row.label,
          valueText: row.value_text,
          authority: row.authority,
          confidence: row.confidence,
          evidenceCount: row.evidence_count,
          evidenceRefs: safeParseJsonArray<MemoryEvidenceRef>(row.evidence_refs_json),
          privacyLevel: row.privacy_level,
          updatedBy: row.updated_by,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        }));
      }

      if (sqliteTableExists(db, 'profile_revision_proposals')) {
        const rows = db
          .prepare('SELECT * FROM "profile_revision_proposals" ORDER BY created_at ASC, id ASC')
          .all() as RawProposalRow[];
        payload.profileRevisionProposals = rows.map((row): ProfileRevisionProposalView => ({
          id: row.id,
          fieldKey: row.field_key,
          currentValue: row.current_value,
          proposedValue: row.proposed_value,
          rationale: row.rationale,
          evidenceRefs: safeParseJsonArray<MemoryEvidenceRef>(row.evidence_refs_json),
          confidence: row.confidence,
          status: row.status,
          cooldownUntil: row.cooldown_until,
          createdAt: row.created_at,
          resolvedAt: row.resolved_at,
        }));
      }

      const provenanceByMemoryId = new Map<string, MemoryProvenanceView[]>();
      if (sqliteTableExists(db, 'memory_provenance')) {
        const provRows = db
          .prepare('SELECT * FROM "memory_provenance" ORDER BY id ASC')
          .all() as RawProvenanceRow[];
        payload.memoryProvenance = provRows.map((row): LanSyncMemoryProvenanceRecord => {
          const item: MemoryProvenanceView = {
            id: row.id,
            memoryId: row.memory_id,
            sourceType: row.source_type,
            sourceId: row.source_id,
            sourceDate: row.source_date,
            sourceExcerpt: row.source_excerpt,
            createdAt: row.created_at,
          };
          const list = provenanceByMemoryId.get(row.memory_id);
          if (list) {
            list.push(item);
          } else {
            provenanceByMemoryId.set(row.memory_id, [item]);
          }
          return item;
        });
      }

      if (sqliteTableExists(db, 'memory_items')) {
        const rows = db
          .prepare('SELECT * FROM "memory_items" ORDER BY created_at ASC, id ASC')
          .all() as RawMemoryItemRow[];
        payload.memoryItems = rows.map((row): LanSyncMemoryItemRecord => ({
          id: row.id,
          memoryType: row.memory_type,
          domain: row.domain,
          title: row.title,
          content: row.content,
          segmentedText: row.segmented_text,
          tags: safeParseJsonArray<string>(row.tags_json),
          validFrom: row.valid_from,
          validTo: row.valid_to,
          createdAt: row.created_at,
          invalidAt: row.invalid_at,
          supersededBy: row.superseded_by,
          status: row.status,
          importance: row.importance,
          confidence: row.confidence,
          evidenceCount: row.evidence_count,
          lastAccessedAt: row.last_accessed_at,
          lastConfirmedAt: row.last_confirmed_at,
          pinned: row.pinned === 1,
          authority: row.authority,
          privacyLevel: row.privacy_level,
          deletedAt: row.deleted_at ?? null,
          provenance: provenanceByMemoryId.get(row.id) ?? [],
        }));
      }

      if (sqliteTableExists(db, 'memory_audit_log')) {
        const rows = db
          .prepare('SELECT * FROM "memory_audit_log" ORDER BY id ASC')
          .all() as RawAuditLogRow[];
        payload.memoryAuditLog = rows.map((row): LanSyncMemoryAuditLogRecord => ({
          id: row.id,
          targetTable: row.target_table,
          targetId: row.target_id,
          action: row.action,
          actor: row.actor,
          beforeJson: row.before_json,
          afterJson: row.after_json,
          reason: row.reason,
          createdAt: row.created_at,
        }));
      }

      if (sqliteTableExists(db, 'agent_pending_runs')) {
        const rows = db
          .prepare('SELECT * FROM "agent_pending_runs" ORDER BY created_at ASC, run_id ASC')
          .all() as RawPendingRunRow[];
        payload.agentPendingRuns = rows.map((row): LanSyncPendingRunRecord => ({
          runId: row.run_id,
          sessionId: row.session_id,
          assistantMessageId: row.assistant_message_id,
          stateJson: row.state_json,
          expectedVersions: safeParseJsonArray<unknown>(row.expected_versions_json),
          idempotencyKey: row.idempotency_key,
          status: row.status,
          expiresAt: row.expires_at,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        }));
      }

      return payload;
    },

    applyAiV2Snapshot(merged: LanSyncAiV2Payload): void {
      const db = getOpenDb();
      if (!db || !merged || typeof merged !== 'object') {
        return;
      }

      const fallbackIso = new Date().toISOString();

      const applyTransaction = db.transaction(() => {
        // 1. user_profile_fields
        if (
          Array.isArray(merged.userProfileFields)
          && merged.userProfileFields.length > 0
          && sqliteTableExists(db, 'user_profile_fields')
        ) {
          const upsertProfileStmt = db.prepare(`
            INSERT INTO "user_profile_fields" (
              field_key, category, label, value_text, authority, confidence,
              evidence_count, evidence_refs_json, privacy_level, updated_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(field_key) DO UPDATE SET
              category = excluded.category,
              label = excluded.label,
              value_text = excluded.value_text,
              authority = excluded.authority,
              confidence = excluded.confidence,
              evidence_count = excluded.evidence_count,
              evidence_refs_json = excluded.evidence_refs_json,
              privacy_level = excluded.privacy_level,
              updated_by = excluded.updated_by,
              created_at = excluded.created_at,
              updated_at = excluded.updated_at
          `);
          for (const field of merged.userProfileFields) {
            if (!field || typeof field.fieldKey !== 'string' || !field.fieldKey.trim()) {
              continue;
            }
            const authority: ProfileAuthority = PROFILE_AUTHORITIES.has(field.authority)
              ? field.authority
              : 'ai_inferred';
            const privacyLevel: PrivacyLevel = PRIVACY_LEVELS.has(field.privacyLevel)
              ? field.privacyLevel
              : 'standard';
            const updatedBy: ProfileActor = PROFILE_ACTORS.has(field.updatedBy)
              ? field.updatedBy
              : 'ai';
            const createdAt = nonEmptyOrFallback(field.createdAt, fallbackIso);
            const updatedAt = nonEmptyOrFallback(field.updatedAt, createdAt);
            upsertProfileStmt.run(
              field.fieldKey,
              typeof field.category === 'string' ? field.category : 'general',
              typeof field.label === 'string' ? field.label : field.fieldKey,
              typeof field.valueText === 'string' ? field.valueText : '',
              authority,
              clamp01(field.confidence, 0.6),
              clampEvidenceCount(field.evidenceCount, 1),
              JSON.stringify(Array.isArray(field.evidenceRefs) ? field.evidenceRefs : []),
              privacyLevel,
              updatedBy,
              createdAt,
              updatedAt,
            );
          }
        }

        // 2. profile_revision_proposals
        if (
          Array.isArray(merged.profileRevisionProposals)
          && merged.profileRevisionProposals.length > 0
          && sqliteTableExists(db, 'profile_revision_proposals')
        ) {
          const upsertProposalStmt = db.prepare(`
            INSERT INTO "profile_revision_proposals" (
              id, field_key, current_value, proposed_value, rationale,
              evidence_refs_json, confidence, status, cooldown_until, created_at, resolved_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              field_key = excluded.field_key,
              current_value = excluded.current_value,
              proposed_value = excluded.proposed_value,
              rationale = excluded.rationale,
              evidence_refs_json = excluded.evidence_refs_json,
              confidence = excluded.confidence,
              status = excluded.status,
              cooldown_until = excluded.cooldown_until,
              created_at = excluded.created_at,
              resolved_at = excluded.resolved_at
          `);
          for (const proposal of merged.profileRevisionProposals) {
            if (!proposal || typeof proposal.id !== 'string' || !proposal.id.trim()) {
              continue;
            }
            const status: ProposalStatus = PROPOSAL_STATUSES.has(proposal.status)
              ? proposal.status
              : 'pending';
            upsertProposalStmt.run(
              proposal.id,
              typeof proposal.fieldKey === 'string' ? proposal.fieldKey : '',
              nullableString(proposal.currentValue),
              typeof proposal.proposedValue === 'string' ? proposal.proposedValue : '',
              typeof proposal.rationale === 'string' ? proposal.rationale : '',
              JSON.stringify(Array.isArray(proposal.evidenceRefs) ? proposal.evidenceRefs : []),
              clamp01(proposal.confidence, 0.7),
              status,
              nullableString(proposal.cooldownUntil),
              nonEmptyOrFallback(proposal.createdAt, fallbackIso),
              nullableString(proposal.resolvedAt),
            );
          }
        }

        // 3. memory_items (+ memory_items_fts rebuild, two-pass superseded_by FK resolution)
        const hasMemoryItems = sqliteTableExists(db, 'memory_items');
        const hasMemoryFts = sqliteTableExists(db, 'memory_items_fts');
        if (Array.isArray(merged.memoryItems) && merged.memoryItems.length > 0 && hasMemoryItems) {
          const upsertMemoryStmt = db.prepare(`
            INSERT INTO "memory_items" (
              id, memory_type, domain, title, content, segmented_text, tags_json,
              valid_from, valid_to, created_at, invalid_at, superseded_by,
              status, importance, confidence, evidence_count,
              last_accessed_at, last_confirmed_at, pinned, authority, privacy_level, deleted_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              memory_type = excluded.memory_type,
              domain = excluded.domain,
              title = excluded.title,
              content = excluded.content,
              segmented_text = excluded.segmented_text,
              tags_json = excluded.tags_json,
              valid_from = excluded.valid_from,
              valid_to = excluded.valid_to,
              created_at = excluded.created_at,
              invalid_at = excluded.invalid_at,
              superseded_by = NULL,
              status = excluded.status,
              importance = excluded.importance,
              confidence = excluded.confidence,
              evidence_count = excluded.evidence_count,
              last_accessed_at = excluded.last_accessed_at,
              last_confirmed_at = excluded.last_confirmed_at,
              pinned = excluded.pinned,
              authority = excluded.authority,
              privacy_level = excluded.privacy_level,
              deleted_at = excluded.deleted_at
          `);
          const deleteFtsStmt = hasMemoryFts
            ? db.prepare('DELETE FROM "memory_items_fts" WHERE memory_id = ?')
            : null;
          const insertFtsStmt = hasMemoryFts
            ? db.prepare(
                'INSERT INTO "memory_items_fts" (memory_id, segmented_text, tags_text) VALUES (?, ?, ?)',
              )
            : null;

          const pendingSupersededLinks: Array<{ id: string; supersededBy: string }> = [];

          for (const item of merged.memoryItems) {
            if (!item || typeof item.id !== 'string' || !item.id.trim()) {
              continue;
            }
            const memoryType: MemoryType = MEMORY_TYPES.has(item.memoryType)
              ? item.memoryType
              : 'episodic';
            const status: MemoryStatus = MEMORY_STATUSES.has(item.status)
              ? item.status
              : 'active';
            const authority: MemoryAuthority = MEMORY_AUTHORITIES.has(item.authority)
              ? item.authority
              : 'ai_inferred';
            const privacyLevel: PrivacyLevel = PRIVACY_LEVELS.has(item.privacyLevel)
              ? item.privacyLevel
              : 'standard';
            const title = typeof item.title === 'string' ? item.title : '';
            const content = typeof item.content === 'string' ? item.content : '';
            const tags = Array.isArray(item.tags)
              ? item.tags
                  .filter((tag): tag is string => typeof tag === 'string')
                  .map((tag) => tag.trim())
                  .filter(Boolean)
              : [];
            const segmentedText = segmentForFtsIndex(`${title}\n${content}`);
            const tagsText = segmentForFtsIndex(tags.join(' '));
            const createdAt = nonEmptyOrFallback(item.createdAt, fallbackIso);
            const validFrom = nonEmptyOrFallback(item.validFrom, createdAt);
            const lastConfirmedAt = nonEmptyOrFallback(item.lastConfirmedAt, createdAt);
            const invalidAt = nullableString(item.invalidAt);
            const deletedAt = nullableString(item.deletedAt);

            upsertMemoryStmt.run(
              item.id,
              memoryType,
              typeof item.domain === 'string' && item.domain.trim() ? item.domain : 'general',
              title,
              content,
              segmentedText,
              JSON.stringify(tags),
              validFrom,
              nullableString(item.validTo),
              createdAt,
              invalidAt,
              status,
              clampImportance(item.importance, 5),
              clamp01(item.confidence, 0.7),
              clampEvidenceCount(item.evidenceCount, 1),
              nullableString(item.lastAccessedAt),
              lastConfirmedAt,
              item.pinned ? 1 : 0,
              authority,
              privacyLevel,
              deletedAt,
            );

            if (typeof item.supersededBy === 'string' && item.supersededBy.trim()) {
              pendingSupersededLinks.push({ id: item.id, supersededBy: item.supersededBy.trim() });
            }

            if (deleteFtsStmt && insertFtsStmt) {
              deleteFtsStmt.run(item.id);
              if (status !== 'invalidated' && invalidAt === null && deletedAt === null) {
                insertFtsStmt.run(item.id, segmentedText, tagsText);
              }
            }
          }

          if (pendingSupersededLinks.length > 0) {
            const existsStmt = db.prepare('SELECT 1 AS found FROM "memory_items" WHERE id = ? LIMIT 1');
            const updateSupersededStmt = db.prepare(
              'UPDATE "memory_items" SET superseded_by = ? WHERE id = ?',
            );
            for (const link of pendingSupersededLinks) {
              const targetExists = existsStmt.get(link.supersededBy) as
                | { found?: number }
                | undefined;
              if (targetExists?.found) {
                updateSupersededStmt.run(link.supersededBy, link.id);
              }
            }
          }
        }

        // 4. memory_provenance (deduplicated insert, guarded by memory_items FK)
        if (sqliteTableExists(db, 'memory_provenance') && hasMemoryItems) {
          const allProvenance: LanSyncMemoryProvenanceRecord[] = [];
          if (Array.isArray(merged.memoryProvenance)) {
            allProvenance.push(...merged.memoryProvenance);
          }
          if (Array.isArray(merged.memoryItems)) {
            for (const mem of merged.memoryItems) {
              if (Array.isArray(mem?.provenance)) {
                allProvenance.push(...mem.provenance);
              }
            }
          }

          if (allProvenance.length > 0) {
            const existingProvKeys = new Set<string>();
            const existingProvRows = db
              .prepare(
                'SELECT memory_id, source_type, source_id, source_date FROM "memory_provenance"',
              )
              .all() as Array<{
              memory_id: string;
              source_type: string;
              source_id: string;
              source_date: string;
            }>;
            for (const row of existingProvRows) {
              existingProvKeys.add(
                `${row.memory_id}|${row.source_type}|${row.source_id}|${row.source_date}`,
              );
            }

            const existingMemoryIds = new Set<string>(
              (
                db.prepare('SELECT id FROM "memory_items"').all() as Array<{ id: string }>
              ).map((r) => r.id),
            );
            const insertProvStmt = db.prepare(`
              INSERT INTO "memory_provenance" (
                memory_id, source_type, source_id, source_date, source_excerpt, created_at
              ) VALUES (?, ?, ?, ?, ?, ?)
            `);

            for (const prov of allProvenance) {
              if (
                !prov
                || typeof prov.memoryId !== 'string'
                || !prov.memoryId
                || typeof prov.sourceType !== 'string'
                || !prov.sourceType
                || typeof prov.sourceId !== 'string'
                || !prov.sourceId
                || typeof prov.sourceDate !== 'string'
                || !prov.sourceDate
              ) {
                continue;
              }
              if (!existingMemoryIds.has(prov.memoryId)) {
                continue;
              }
              const key = `${prov.memoryId}|${prov.sourceType}|${prov.sourceId}|${prov.sourceDate}`;
              if (existingProvKeys.has(key)) {
                continue;
              }
              existingProvKeys.add(key);
              insertProvStmt.run(
                prov.memoryId,
                prov.sourceType,
                prov.sourceId,
                prov.sourceDate,
                nullableString(prov.sourceExcerpt),
                nonEmptyOrFallback(prov.createdAt, fallbackIso),
              );
            }
          }
        }

        // 5. memory_audit_log (deduplicated insert)
        if (
          Array.isArray(merged.memoryAuditLog)
          && merged.memoryAuditLog.length > 0
          && sqliteTableExists(db, 'memory_audit_log')
        ) {
          const existingAuditKeys = new Set<string>();
          const existingAuditRows = db
            .prepare(
              'SELECT target_table, target_id, action, actor, created_at FROM "memory_audit_log"',
            )
            .all() as Array<{
            target_table: string;
            target_id: string;
            action: string;
            actor: string;
            created_at: string;
          }>;
          for (const row of existingAuditRows) {
            existingAuditKeys.add(
              `${row.target_table}|${row.target_id}|${row.action}|${row.actor}|${row.created_at}`,
            );
          }

          const insertAuditStmt = db.prepare(`
            INSERT INTO "memory_audit_log" (
              target_table, target_id, action, actor, before_json, after_json, reason, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          `);

          for (const audit of merged.memoryAuditLog) {
            if (
              !audit
              || typeof audit.targetTable !== 'string'
              || !audit.targetTable
              || typeof audit.targetId !== 'string'
              || !audit.targetId
              || typeof audit.action !== 'string'
              || !audit.action
              || typeof audit.actor !== 'string'
              || !audit.actor
            ) {
              continue;
            }
            const createdAt = nonEmptyOrFallback(audit.createdAt, fallbackIso);
            const key = `${audit.targetTable}|${audit.targetId}|${audit.action}|${audit.actor}|${createdAt}`;
            if (existingAuditKeys.has(key)) {
              continue;
            }
            existingAuditKeys.add(key);
            insertAuditStmt.run(
              audit.targetTable,
              audit.targetId,
              audit.action,
              audit.actor,
              nullableString(audit.beforeJson),
              nullableString(audit.afterJson),
              nullableString(audit.reason),
              createdAt,
            );
          }
        }

        // 6. agent_pending_runs
        if (
          Array.isArray(merged.agentPendingRuns)
          && merged.agentPendingRuns.length > 0
          && sqliteTableExists(db, 'agent_pending_runs')
        ) {
          const upsertRunStmt = db.prepare(`
            INSERT INTO "agent_pending_runs" (
              run_id, session_id, assistant_message_id, state_json, expected_versions_json,
              idempotency_key, status, expires_at, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(run_id) DO UPDATE SET
              session_id = excluded.session_id,
              assistant_message_id = excluded.assistant_message_id,
              state_json = excluded.state_json,
              expected_versions_json = excluded.expected_versions_json,
              idempotency_key = excluded.idempotency_key,
              status = excluded.status,
              expires_at = excluded.expires_at,
              created_at = excluded.created_at,
              updated_at = excluded.updated_at
          `);
          for (const run of merged.agentPendingRuns) {
            if (!run || typeof run.runId !== 'string' || !run.runId.trim()) {
              continue;
            }
            const status: LanSyncPendingRunRecord['status'] = PENDING_RUN_STATUSES.has(run.status)
              ? run.status
              : 'expired';
            const createdAt = nonEmptyOrFallback(run.createdAt, fallbackIso);
            const updatedAt = nonEmptyOrFallback(run.updatedAt, createdAt);
            const expiresAt = nonEmptyOrFallback(run.expiresAt, updatedAt);
            upsertRunStmt.run(
              run.runId,
              typeof run.sessionId === 'string' ? run.sessionId : '',
              typeof run.assistantMessageId === 'string' ? run.assistantMessageId : '',
              typeof run.stateJson === 'string' ? run.stateJson : '{}',
              JSON.stringify(Array.isArray(run.expectedVersions) ? run.expectedVersions : []),
              nullableString(run.idempotencyKey),
              status,
              expiresAt,
              createdAt,
              updatedAt,
            );
          }
        }
      });

      applyTransaction();
      deps.onAiMemoryChanged?.();
    },
  };
}

// ============================================================================
// Desktop Main Controller (binds HTTP service + DB lock + FTS + Journal + Notes)
// ============================================================================

export interface MobileLanSyncMainControllerDeps {
  host?: string;
  port?: number;
  advertiseHost?: string;
  readStoredDeviceId: () => string | null;
  writeStoredDeviceId: (deviceId: string) => void;
  getDeviceName?: () => string;
  getSnapshot: () => Promise<DBData> | DBData;
  replaceAllSnapshot: (snapshot: DBData) => Promise<void> | void;
  withDBLock: <T>(task: () => Promise<T>) => Promise<T>;
  isShuttingDown?: () => boolean;
  isBackupInFlight?: () => boolean;
  isExternalWriteLeaseActive?: () => boolean;
  isInternalAgentRunActive?: () => boolean;
  onCollectionsSynced?: (changedCollections: string[]) => void;
  syncFtsRecords?: () => Promise<void> | void;
  reconcileJournalMirror?: (journals: DBData['journals']) => Promise<void> | void;
  broadcastJournalLibraryChanged?: () => void;
  broadcastAllDBCollections: () => void;
  getNotesRoot: () => string;
  drainNotesRootQueue?: (root: string) => Promise<void> | void;
  syncNotesFtsBestEffort?: () => Promise<void> | void;
  broadcastNotesChanged?: () => void;
  getSqliteDatabase: () => Database.Database | null;
  onAiMemoryChanged?: () => void;
  getApiKey?: () => Promise<string | null> | string | null;
  hasDesktopAiApiKey?: () => Promise<boolean> | boolean;
  onStatusChanged?: (status: MobileLanSyncStatusSnapshot) => void;
  now?: () => number;
  nowIso?: () => string;
}

export interface MobileLanSyncMainController {
  start: (options?: MobileLanSyncStartOptions) => Promise<MobileLanSyncStatusSnapshot>;
  stop: () => Promise<MobileLanSyncStatusSnapshot>;
  getStatus: () => Promise<MobileLanSyncStatusSnapshot>;
  refreshPairing: () => Promise<MobileLanSyncStatusSnapshot>;
  setAllowApiKeyTransfer: (allow: boolean) => Promise<MobileLanSyncStatusSnapshot>;
  revokeSessions: () => Promise<MobileLanSyncStatusSnapshot>;
  notifyStatusChanged: () => void;
  isNotesSyncActive: () => boolean;
  waitForNotesSyncIdle: () => Promise<void>;
}

const resolveOrCreateDeviceId = (deps: {
  readStoredDeviceId: () => string | null;
  writeStoredDeviceId: (deviceId: string) => void;
}): string => {
  try {
    const stored = deps.readStoredDeviceId();
    if (typeof stored === 'string' && stored.trim()) {
      return stored.trim();
    }
  } catch {
    // Fall through to generate a fresh ID
  }
  const generated = `desktop-${randomUUID()}`;
  try {
    deps.writeStoredDeviceId(generated);
  } catch {
    // Ignore store persistence failure while retaining in-memory deviceId
  }
  return generated;
};

/**
 * 创建桌面主进程同 Wi-Fi 手机同步控制器，统一串联：
 * - 持久化 `deviceId` / `deviceName`
 * - 本地笔记目录适配器（含两跳原子重命名与 FTS / 渲染层广播）
 * - AI v2 6 张 SQLite 表适配器（含 `memory_items_fts` 与共享记忆缓存失效）
 * - 主库写锁、备份/外部写入租约互斥、日记库镜像对账与双轨 DB 刷新广播
 */
export function createMobileLanSyncMainController(
  deps: MobileLanSyncMainControllerDeps,
): MobileLanSyncMainController {
  const deviceId = resolveOrCreateDeviceId(deps);
  const deviceName = (deps.getDeviceName?.() ?? os.hostname() ?? '').trim() || '青竹桌面端';

  const assertSyncWriteAllowed = (): void => {
    if (deps.isShuttingDown?.()) {
      throw new MobileLanSyncHttpError(
        503,
        'APP_SHUTTING_DOWN',
        '桌面端正在退出，已暂停同 Wi-Fi 同步',
      );
    }
    if (deps.isBackupInFlight?.()) {
      throw new MobileLanSyncHttpError(
        503,
        'BACKUP_IN_FLIGHT',
        '正在执行备份或恢复操作，请等待完成后再同步',
        3,
      );
    }
    if (deps.isExternalWriteLeaseActive?.()) {
      throw new MobileLanSyncHttpError(
        409,
        'EXTERNAL_WRITE_LEASE_ACTIVE',
        '外部 AI 正在协同写入数据，请稍后再同步',
        2,
      );
    }
    if (deps.isInternalAgentRunActive?.()) {
      throw new MobileLanSyncHttpError(
        409,
        'INTERNAL_AGENT_RUN_ACTIVE',
        '内置 AI 助手正在处理对话，请稍后再同步',
        2,
      );
    }
  };

  let notesSyncQueue: Promise<void> = Promise.resolve();
  let notesSyncActive = false;
  let pinnedNotesRoot: string | null = null;
  let inNotesBatch = false;
  let mutatedInBatch = false;

  const flushNotesBatchNotifications = async (): Promise<void> => {
    try {
      await deps.syncNotesFtsBestEffort?.();
    } catch (error) {
      console.warn('[MobileLanSync] Failed to sync notes FTS after mobile sync:', error);
    }
    try {
      deps.broadcastNotesChanged?.();
    } catch (error) {
      console.warn('[MobileLanSync] Failed to broadcast notes changed after mobile sync:', error);
    }
  };

  const runNotesSerialized = async <T>(task: () => Promise<T>): Promise<T> => {
    const prev = notesSyncQueue;
    let release!: () => void;
    notesSyncQueue = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prev;
    try {
      assertSyncWriteAllowed();
      notesSyncActive = true;
      const initialRoot = deps.getNotesRoot();
      await deps.drainNotesRootQueue?.(initialRoot);
      const postDrainRoot = deps.getNotesRoot();
      if (postDrainRoot !== initialRoot) {
        await deps.drainNotesRootQueue?.(postDrainRoot);
      }
      assertSyncWriteAllowed();
      pinnedNotesRoot = deps.getNotesRoot();
      inNotesBatch = true;
      mutatedInBatch = false;
      const result = await task();
      assertSyncWriteAllowed();
      return result;
    } finally {
      try {
        if (mutatedInBatch) {
          await flushNotesBatchNotifications();
        }
      } finally {
        inNotesBatch = false;
        mutatedInBatch = false;
        pinnedNotesRoot = null;
        notesSyncActive = false;
        release();
      }
    }
  };

  const aiV2Adapter = createDesktopAiV2SyncAdapter({
    getSqliteDatabase: deps.getSqliteDatabase,
    onAiMemoryChanged: deps.onAiMemoryChanged,
  });

  const notesStore = createDesktopLanNotesStore({
    getNotesRoot: () => pinnedNotesRoot ?? deps.getNotesRoot(),
    assertWriteAllowed: assertSyncWriteAllowed,
    onNotesMutated: async () => {
      if (inNotesBatch) {
        mutatedInBatch = true;
        return;
      }
      await flushNotesBatchNotifications();
    },
  });

  const service = createMobileLanSyncService({
    host: deps.host ?? '0.0.0.0',
    port: deps.port ?? 0,
    advertiseHost: deps.advertiseHost,
    deviceId,
    deviceName,
    allowApiKeyTransfer: false,
    getApiKey: deps.getApiKey,
    hasDesktopAiApiKey: deps.hasDesktopAiApiKey,
    assertSyncAllowed: assertSyncWriteAllowed,
    withDeltaLock: (task) =>
      deps.withDBLock(async () => {
        assertSyncWriteAllowed();
        return task();
      }),
    withNotesLock: runNotesSerialized,
    getSnapshot: deps.getSnapshot,
    applyMergedSnapshot: async (snapshot, meta) => {
      const nextSnapshot = meta.changedCollections.includes('focusLogs')
        ? {
            ...snapshot,
            dailyStats: buildDailyStatsFromFocusLogs(
              (snapshot.focusLogs ?? []).flatMap((log) => {
                if (
                  !log ||
                  typeof log.date !== 'string' ||
                  !log.date.trim() ||
                  typeof log.duration !== 'number' ||
                  !Number.isFinite(log.duration) ||
                  log.duration < 0
                ) {
                  return [];
                }
                const trimmedDate = log.date.trim();
                return trimmedDate === log.date ? [log] : [{ ...log, date: trimmedDate }];
              }),
            ),
          }
        : snapshot;
      await deps.replaceAllSnapshot(nextSnapshot);
      try {
        deps.onCollectionsSynced?.(meta.changedCollections);
      } catch (error) {
        console.warn('[MobileLanSync] onCollectionsSynced listener threw:', error);
      }
      try {
        await deps.syncFtsRecords?.();
      } catch (error) {
        console.warn('[MobileLanSync] Failed to sync FTS records after delta sync:', error);
      }
      deps.broadcastAllDBCollections();
      if (meta.journalsChanged) {
        if (deps.reconcileJournalMirror) {
          try {
            await deps.reconcileJournalMirror(nextSnapshot.journals ?? {});
          } catch (error) {
            console.warn('[MobileLanSync] Failed to reconcile journal mirror after delta sync:', error);
          }
        }
        try {
          deps.broadcastJournalLibraryChanged?.();
        } catch (error) {
          console.warn('[MobileLanSync] Failed to broadcast journal library changed after delta sync:', error);
        }
      }
    },
    getAiV2Snapshot: () => aiV2Adapter.getAiV2Snapshot(),
    applyAiV2Snapshot: (merged) => {
      aiV2Adapter.applyAiV2Snapshot(merged);
    },
    notesStore,
    onStateChange: (status) => {
      try {
        deps.onStatusChanged?.(status);
      } catch (error) {
        console.warn('[MobileLanSync] onStatusChanged listener threw:', error);
      }
    },
    now: deps.now,
    nowIso: deps.nowIso,
  });

  let running = false;
  let lifecycleQueue: Promise<void> = Promise.resolve();

  const runSerialized = async <T>(task: () => Promise<T>): Promise<T> => {
    const prev = lifecycleQueue;
    let release!: () => void;
    lifecycleQueue = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prev;
    try {
      return await task();
    } finally {
      release();
    }
  };

  return {
    start(options?: MobileLanSyncStartOptions): Promise<MobileLanSyncStatusSnapshot> {
      return runSerialized(async () => {
        if (!running) {
          const effectiveAllowApiKey =
            options?.allowApiKeyTransfer !== undefined
              ? Boolean(options.allowApiKeyTransfer)
              : (await service.getStatusSnapshot()).allowApiKeyTransfer;
          await service.start();
          running = true;
          service.setAllowApiKeyTransfer(effectiveAllowApiKey);
          service.createPairingSession({ allowApiKeyTransfer: effectiveAllowApiKey });
        } else {
          if (options?.allowApiKeyTransfer !== undefined) {
            service.setAllowApiKeyTransfer(Boolean(options.allowApiKeyTransfer));
          }
          if (!service.getActivePairingSession()) {
            const current = await service.getStatusSnapshot();
            service.createPairingSession({ allowApiKeyTransfer: current.allowApiKeyTransfer });
          }
        }
        return service.getStatusSnapshot();
      });
    },

    stop(): Promise<MobileLanSyncStatusSnapshot> {
      return runSerialized(async () => {
        if (running) {
          await service.stop();
          running = false;
        } else {
          await service.stop();
        }
        return service.getStatusSnapshot();
      });
    },

    getStatus(): Promise<MobileLanSyncStatusSnapshot> {
      return service.getStatusSnapshot();
    },

    refreshPairing(): Promise<MobileLanSyncStatusSnapshot> {
      return runSerialized(async () => {
        if (!running) {
          throw new Error('请先开启同 Wi-Fi 同步服务');
        }
        const current = await service.getStatusSnapshot();
        service.createPairingSession({
          allowApiKeyTransfer: current.allowApiKeyTransfer,
        });
        return service.getStatusSnapshot();
      });
    },

    setAllowApiKeyTransfer(allow: boolean): Promise<MobileLanSyncStatusSnapshot> {
      return runSerialized(async () => {
        service.setAllowApiKeyTransfer(Boolean(allow));
        return service.getStatusSnapshot();
      });
    },

    revokeSessions(): Promise<MobileLanSyncStatusSnapshot> {
      return runSerialized(async () => {
        const before = await service.getStatusSnapshot();
        service.revokeSessions();
        if (running) {
          service.createPairingSession({
            allowApiKeyTransfer: before.allowApiKeyTransfer,
          });
        }
        return service.getStatusSnapshot();
      });
    },

    notifyStatusChanged(): void {
      service.refreshStatus();
    },

    isNotesSyncActive(): boolean {
      return notesSyncActive;
    },

    async waitForNotesSyncIdle(): Promise<void> {
      let last: Promise<void> | null = null;
      while (last !== notesSyncQueue) {
        last = notesSyncQueue;
        await last.catch(() => undefined);
      }
    },
  };
}
