import fs from 'node:fs';
import path from 'node:path';
import type { DietRecord } from '../src/types';
import { localMediaSourceToFilePath } from '../src/utils/urlUtils';

export const DEFAULT_DIET_MEDIA_SOFT_DELETE_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
export const DEFAULT_DIET_MEDIA_MIN_UNREFERENCED_AGE_MS = 60_000;

export interface CleanupOrphanedDietMediaOptions {
  userDataDir: string;
  dietRecords: readonly DietRecord[] | null | undefined;
  nowMs?: number;
  softDeleteRetentionMs?: number;
  minUnreferencedAgeMs?: number;
}

export interface CleanupOrphanedDietMediaResult {
  scannedCount: number;
  deletedFiles: string[];
  retainedCount: number;
}

const isCaseInsensitiveFs = (): boolean =>
  process.platform === 'win32' || process.platform === 'darwin';

const normalizeCompareKey = (targetPath: string): string => {
  const resolved = path.resolve(targetPath);
  return isCaseInsensitiveFs() ? resolved.toLowerCase() : resolved;
};

const normalizeBasenameKey = (fileName: string): string =>
  isCaseInsensitiveFs() ? fileName.toLowerCase() : fileName;

const isWithinDietMediaSubdir = (resolvedPath: string): boolean => {
  const parentDir = path.dirname(resolvedPath);
  const grandParentDir = path.dirname(parentDir);
  return (
    path.basename(parentDir).toLowerCase() === 'diet'
    && path.basename(grandParentDir).toLowerCase() === 'media'
  );
};

const shouldRetainDietRecordMedia = (
  record: DietRecord,
  nowMs: number,
  softDeleteRetentionMs: number,
): boolean => {
  if (!record || typeof record !== 'object') {
    return false;
  }
  if (typeof record.deletedAt === 'string' && record.deletedAt.trim().length > 0) {
    const deletedAtMs = Date.parse(record.deletedAt);
    if (Number.isFinite(deletedAtMs) && nowMs - deletedAtMs > softDeleteRetentionMs) {
      return false;
    }
  }
  return true;
};

/**
 * 清理 `<userDataDir>/media/diet` 下不再被有效饮食记录（含未过期的软删除记录）引用的孤立图片文件。
 * 忽略符号链接与不存在目录，并对刚落盘不久的文件保留缓冲时间避免误删竞态。
 */
export const cleanupOrphanedDietMediaFiles = async (
  options: CleanupOrphanedDietMediaOptions,
): Promise<CleanupOrphanedDietMediaResult> => {
  const userDataDir = typeof options.userDataDir === 'string' ? options.userDataDir.trim() : '';
  if (!userDataDir) {
    return { scannedCount: 0, deletedFiles: [], retainedCount: 0 };
  }

  const nowMs =
    typeof options.nowMs === 'number' && Number.isFinite(options.nowMs)
      ? options.nowMs
      : Date.now();
  const softDeleteRetentionMs =
    typeof options.softDeleteRetentionMs === 'number' && Number.isFinite(options.softDeleteRetentionMs)
      ? Math.max(0, options.softDeleteRetentionMs)
      : DEFAULT_DIET_MEDIA_SOFT_DELETE_RETENTION_MS;
  const minUnreferencedAgeMs =
    typeof options.minUnreferencedAgeMs === 'number' && Number.isFinite(options.minUnreferencedAgeMs)
      ? Math.max(0, options.minUnreferencedAgeMs)
      : DEFAULT_DIET_MEDIA_MIN_UNREFERENCED_AGE_MS;

  const dietMediaDir = path.join(userDataDir, 'media', 'diet');
  let dirLstat: fs.Stats;
  try {
    dirLstat = await fs.promises.lstat(dietMediaDir);
  } catch {
    return { scannedCount: 0, deletedFiles: [], retainedCount: 0 };
  }
  if (dirLstat.isSymbolicLink() || !dirLstat.isDirectory()) {
    return { scannedCount: 0, deletedFiles: [], retainedCount: 0 };
  }

  let realDietMediaDir: string;
  try {
    realDietMediaDir = await fs.promises.realpath(dietMediaDir);
  } catch {
    return { scannedCount: 0, deletedFiles: [], retainedCount: 0 };
  }

  const retainedCompareKeys = new Set<string>();
  const retainedDietBasenames = new Set<string>();

  const records = Array.isArray(options.dietRecords) ? options.dietRecords : [];
  for (const record of records) {
    if (!shouldRetainDietRecordMedia(record, nowMs, softDeleteRetentionMs)) {
      continue;
    }
    const rawImage = typeof record.image === 'string' ? record.image.trim() : '';
    if (!rawImage) {
      continue;
    }
    const localPath = localMediaSourceToFilePath(rawImage);
    if (!localPath) {
      continue;
    }
    const resolvedLocal = path.resolve(localPath);
    retainedCompareKeys.add(normalizeCompareKey(resolvedLocal));
    if (isWithinDietMediaSubdir(resolvedLocal)) {
      retainedDietBasenames.add(normalizeBasenameKey(path.basename(resolvedLocal)));
    }
    try {
      const realLocal = await fs.promises.realpath(resolvedLocal);
      retainedCompareKeys.add(normalizeCompareKey(realLocal));
      if (isWithinDietMediaSubdir(realLocal)) {
        retainedDietBasenames.add(normalizeBasenameKey(path.basename(realLocal)));
      }
    } catch {
      // 文件可能尚未同步或已从磁盘移除，保留路径比对集合即可
    }
  }

  let entries: fs.Dirent[];
  try {
    entries = await fs.promises.readdir(realDietMediaDir, { withFileTypes: true });
  } catch {
    return { scannedCount: 0, deletedFiles: [], retainedCount: 0 };
  }

  let scannedCount = 0;
  let retainedCount = 0;
  const deletedFiles: string[] = [];

  for (const entry of entries) {
    if (entry.isSymbolicLink() || !entry.isFile()) {
      continue;
    }
    const candidateRealPath = path.join(realDietMediaDir, entry.name);
    const candidateLogicalPath = path.join(dietMediaDir, entry.name);

    let fileStat: fs.Stats;
    try {
      fileStat = await fs.promises.lstat(candidateRealPath);
    } catch {
      continue;
    }
    if (fileStat.isSymbolicLink() || !fileStat.isFile()) {
      continue;
    }

    scannedCount += 1;

    const isRetained =
      retainedCompareKeys.has(normalizeCompareKey(candidateRealPath))
      || retainedCompareKeys.has(normalizeCompareKey(candidateLogicalPath))
      || retainedDietBasenames.has(normalizeBasenameKey(entry.name));

    if (isRetained) {
      retainedCount += 1;
      continue;
    }

    if (minUnreferencedAgeMs > 0 && nowMs - fileStat.mtimeMs < minUnreferencedAgeMs) {
      continue;
    }

    try {
      await fs.promises.unlink(candidateRealPath);
      deletedFiles.push(candidateRealPath);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | null)?.code;
      if (code !== 'ENOENT') {
        console.warn('[DietMediaCleanup] Failed to remove orphaned media file:', candidateRealPath, error);
      }
    }
  }

  return {
    scannedCount,
    deletedFiles,
    retainedCount,
  };
};
