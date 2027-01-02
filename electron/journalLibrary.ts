import crypto from 'node:crypto';
import * as electron from 'electron';
import dayjs from 'dayjs';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import * as dbModule from './db';
import { broadcastDBUpdated, enqueueMainDBWrite, getMainDB } from './db';
import { getSharedFtsIndexRepository } from './storage/ftsIndexRepository';
import { atomicWriteFileSafe } from './external/atomicFile';
import type { ExternalWriteLeaseGuard } from './external/bridgeContract';
import { assertMainWindowSender } from './ipcSenderGuard';
import { formatLogicalDate, normalizeDayStartHour } from '../src/utils/logicalDate';
import { toAppUserFriendlyError } from '../src/shared/userFacingErrors';
import {
  APP_DEFAULT_DOCUMENTS_DIR_NAME,
  APP_LEGACY_DOCUMENTS_DIR_NAME,
} from '../src/shared/brand';

const { app, ipcMain, shell } = electron;

export interface JournalFileNode {
  key: string;
  title: string;
  isLeaf: boolean;
  children?: JournalFileNode[];
  type: 'file' | 'directory';
}

export interface JournalSearchResult {
  path: string;
  title: string;
  relativePath: string;
  matchType: 'title' | 'content';
  excerpt: string;
}

export type DailyJournal = {
  date: string;
  lifeLog: string;
  showInLibrary?: boolean;
  mood?: string;
  starred?: boolean;
  updatedAt?: string;
};

export const JOURNAL_MIRROR_META_FILE = '.lifemanager-mirror-meta.json';
export const JOURNAL_CONFLICTS_DIR = '.conflicts';

export interface JournalMirrorConflict {
  kind: 'external-modified' | 'unrecognized-file';
  date?: string;
  filePath: string;
  backupPath?: string;
  detectedAt: string;
}

export interface JournalMirrorMetaEntry {
  sha256: string;
  updatedAt: string;
}

export interface JournalMirrorMetaFile {
  version: 1;
  files: Record<string, JournalMirrorMetaEntry>;
}

export interface ReconcileJournalMirrorResult {
  removedFiles: number;
  writtenFiles: number;
  conflicts?: JournalMirrorConflict[];
}

type JournalMap = Record<string, DailyJournal>;
type JournalMirrorOptions = {
  showInLibrary?: boolean;
  previousLifeLog?: string;
};

export interface JournalWriteConflict {
  kind: 'concurrent-edit';
  date: string;
  filePath?: string;
  backupPath?: string;
  latestContent: string;
  latestUpdatedAt?: string;
  latestSha256: string;
  detectedAt: string;
}

export interface JournalWriteOptions {
  expectedUpdatedAt?: string;
  expectedSha256?: string;
  expectedBaseLifeLog?: string;
  forceOverwrite?: boolean;
}

type JournalLibraryErrorCode =
  | 'INVALID_DATE'
  | 'INVALID_PATH'
  | 'FILE_TOO_LARGE'
  | 'ENTRY_NOT_FOUND'
  | 'JOURNAL_CONFLICT'
  | 'FOCUS_LOCK_BLOCKED'
  | 'JOURNAL_LIBRARY_UNKNOWN_ERROR';

type JournalLibraryError = Error & { code?: JournalLibraryErrorCode };

const JOURNAL_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DANGEROUS_JOURNAL_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);

const createJournalLibraryError = (code: JournalLibraryErrorCode, message: string): JournalLibraryError => {
  const error = new Error(message) as JournalLibraryError;
  error.code = code;
  return error;
};

const toErrorResult = (error: unknown, fallbackMessage: string) => {
  const resolvedError = error as JournalLibraryError;
  const friendlyFallback = toAppUserFriendlyError(fallbackMessage, '操作未能完成，请稍后重试。');
  return {
    success: false as const,
    error: toAppUserFriendlyError(resolvedError?.message || fallbackMessage, friendlyFallback),
    code: resolvedError?.code || 'JOURNAL_LIBRARY_UNKNOWN_ERROR',
  };
};

const computeJournalSha256 = (content: string): string =>
  crypto.createHash('sha256').update(content, 'utf8').digest('hex');

const detectJournalWriteConflict = (
  previous: DailyJournal | undefined,
  nextContent: string,
  options?: JournalWriteOptions,
): { latestContent: string; latestUpdatedAt?: string; latestSha256: string } | null => {
  if (options?.forceOverwrite === true) {
    return null;
  }
  const currentLifeLog = typeof previous?.lifeLog === 'string' ? previous.lifeLog : '';
  if (currentLifeLog === nextContent) {
    return null;
  }
  const currentSha256 = computeJournalSha256(currentLifeLog);

  const hasExpectedSha =
    typeof options?.expectedSha256 === 'string' && options.expectedSha256.length > 0;
  const hasExpectedBaseLifeLog = typeof options?.expectedBaseLifeLog === 'string';
  const hasExpectedUpdatedAt =
    typeof options?.expectedUpdatedAt === 'string' && options.expectedUpdatedAt.length > 0;

  let mismatched = false;
  if (hasExpectedSha) {
    mismatched = currentSha256 !== options!.expectedSha256;
  } else if (hasExpectedBaseLifeLog) {
    mismatched = currentLifeLog !== options!.expectedBaseLifeLog;
  } else if (hasExpectedUpdatedAt) {
    mismatched =
      typeof previous?.updatedAt === 'string'
      && previous.updatedAt.length > 0
      && previous.updatedAt !== options!.expectedUpdatedAt;
  }

  if (!mismatched) {
    return null;
  }
  return {
    latestContent: currentLifeLog,
    ...(typeof previous?.updatedAt === 'string' && previous.updatedAt ? { latestUpdatedAt: previous.updatedAt } : {}),
    latestSha256: currentSha256,
  };
};

const createJournalWriteConflictPayload = async (
  rootPath: string,
  date: string,
  detail: { latestContent: string; latestUpdatedAt?: string; latestSha256: string },
) => {
  const mirrorPath = getJournalMirrorPath(rootPath, date);
  let backupPath: string | undefined;
  try {
    backupPath = await createConflictBackup(rootPath, mirrorPath, detail.latestContent);
  } catch (backupError) {
    console.warn('[journal-library] failed to save conflict backup:', backupError);
  }
  const writeConflict: JournalWriteConflict = {
    kind: 'concurrent-edit',
    date,
    filePath: mirrorPath,
    ...(backupPath ? { backupPath } : {}),
    latestContent: detail.latestContent,
    ...(detail.latestUpdatedAt ? { latestUpdatedAt: detail.latestUpdatedAt } : {}),
    latestSha256: detail.latestSha256,
    detectedAt: new Date().toISOString(),
  };
  return {
    success: false as const,
    code: 'JOURNAL_CONFLICT' as const,
    error: '当前日期的日记已在其他位置被修改，请选择保留外部新版或覆盖为当前草稿',
    writeConflict,
  };
};

const registerHandle = (channel: string, handler: Parameters<typeof ipcMain.handle>[1]) => {
  ipcMain.removeHandler?.(channel);
  ipcMain.handle(channel, handler);
};

const fallbackWriteQueue = (() => {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(task: () => Promise<T>): Promise<T> => {
    const run = tail.then(task, task);
    tail = run.catch(() => undefined);
    return run;
  };
})();

const runSerializedDBWrite = <T>(task: () => Promise<T>): Promise<T> => {
  const enqueue = typeof enqueueMainDBWrite === 'function' ? enqueueMainDBWrite : fallbackWriteQueue;
  return enqueue(task);
};

const notifyJournalsUpdated = (journals: JournalMap) => {
  if (typeof broadcastDBUpdated === 'function') {
    broadcastDBUpdated(null, 'journals', journals);
  }
};

const bumpJournalsGenerationSafely = (): void => {
  let bumpFn: unknown;
  try {
    bumpFn = dbModule.bumpCollectionGenerations;
  } catch {
    // Vitest partial module mocks throw when accessing an unmocked named export.
    return;
  }
  if (typeof bumpFn === 'function') {
    (bumpFn as typeof dbModule.bumpCollectionGenerations)(['journals']);
  }
};

const syncJournalsFtsSafely = (snapshot: ReturnType<typeof getMainDB>['data']): void => {
  let getSqlite: unknown;
  try {
    getSqlite = dbModule.getMainSqliteDatabase;
  } catch {
    // Vitest partial module mocks throw when accessing an unmocked named export.
    return;
  }
  if (typeof getSqlite !== 'function') {
    return;
  }
  let sqliteDb: ReturnType<typeof dbModule.getMainSqliteDatabase> = null;
  try {
    sqliteDb = (getSqlite as typeof dbModule.getMainSqliteDatabase)();
  } catch {
    return;
  }
  if (!sqliteDb || !sqliteDb.open) {
    return;
  }
  try {
    getSharedFtsIndexRepository(sqliteDb).syncRecordsFromSnapshot(snapshot, {
      collections: new Set(['journals']),
    });
  } catch (ftsError) {
    console.warn('[journal-library] FTS sync failed after journal write:', ftsError);
  }
};

const normalizeJournalMood = (mood: unknown): string | undefined => {
  if (typeof mood !== 'string') return undefined;
  const trimmed = mood.trim();
  return trimmed.length > 0 ? trimmed : undefined;
};

let externalWriteLeaseGuard: ExternalWriteLeaseGuard | null = null;

export const setExternalWriteLeaseGuard = (guard: ExternalWriteLeaseGuard | null): void => {
  externalWriteLeaseGuard = guard;
};

const assertNoExternalWriteLease = (channel: string): void => {
  externalWriteLeaseGuard?.(channel);
};

const isBackupOperationInFlightSafe = (): boolean => {
  try {
    const fn = dbModule.isBackupOperationInFlight;
    return typeof fn === 'function' ? Boolean(fn()) : false;
  } catch {
    return false;
  }
};

const assertNoBackupInFlight = (): void => {
  try {
    const assertFn = dbModule.assertNoBackupInFlight;
    if (typeof assertFn === 'function') {
      assertFn();
      return;
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes('备份或恢复')) {
      throw error;
    }
  }
  if (isBackupOperationInFlightSafe()) {
    throw new Error('正在执行备份或恢复操作，请等待完成后再试');
  }
};

const getConfiguredDayStartHour = (): number => {
  try {
    const raw = getMainDB().data.settings?.schedule?.dayStartHour ?? 0;
    return normalizeDayStartHour(raw);
  } catch {
    return 0;
  }
};

export const resolveLogicalTodayDate = (
  now = dayjs(),
  dayStartHour = getConfiguredDayStartHour(),
): string => formatLogicalDate(now, dayStartHour);

const resolveTargetJournalDate = (date?: string): string => {
  if (typeof date === 'string' && date.trim().length > 0) {
    return normalizeDate(date);
  }
  return resolveLogicalTodayDate();
};

const isValidCalendarDate = (ymd: string): boolean => {
  if (!JOURNAL_DATE_RE.test(ymd)) return false;
  const [yearStr, monthStr, dayStr] = ymd.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return false;
  }
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const parsed = new Date(0);
  parsed.setFullYear(year, month - 1, day);
  parsed.setHours(0, 0, 0, 0);
  return (
    parsed.getFullYear() === year
    && parsed.getMonth() === month - 1
    && parsed.getDate() === day
  );
};

const normalizeDate = (date: string): string => {
  const trimmed = date.trim();
  if (!isValidCalendarDate(trimmed)) {
    throw createJournalLibraryError('INVALID_DATE', 'Invalid journal date');
  }
  return trimmed;
};

const getYearMonthParts = (date: string) => {
  const normalizedDate = normalizeDate(date);
  return {
    normalizedDate,
    year: normalizedDate.slice(0, 4),
    month: normalizedDate.slice(0, 7),
    fileName: `${normalizedDate}.md`,
  };
};

export const getJournalRoot = (): string => {
  // 隔离验收/自动化场景可通过 LM_JOURNAL_ROOT 把 Markdown 镜像重定向到临时目录。
  // 未设置时默认使用 Documents/青竹/Journals；若新目录尚未创建且磁盘上已存在历史 Documents/LifeManager/Journals 则自动沿用。
  const override = process.env.LM_JOURNAL_ROOT?.trim();
  if (override) {
    return path.resolve(override);
  }
  const documentsDir = app.getPath('documents');
  const nextDefault = path.join(documentsDir, APP_DEFAULT_DOCUMENTS_DIR_NAME, 'Journals');
  const legacyDefault = path.join(documentsDir, APP_LEGACY_DOCUMENTS_DIR_NAME, 'Journals');
  if (!existsSync(nextDefault) && existsSync(legacyDefault)) {
    return legacyDefault;
  }
  return nextDefault;
};

const ensureJournalRootExists = async () => {
  const root = getJournalRoot();
  await fs.mkdir(root, { recursive: true });
  return root;
};

export const getJournalMirrorPath = (rootPath: string, date: string): string => {
  const { normalizedDate, year, month, fileName } = getYearMonthParts(date);
  void normalizedDate;
  return path.join(rootPath, year, month, fileName);
};

const hasVisibleJournalEntry = (entry: DailyJournal | undefined): entry is DailyJournal => {
  if (!entry) {
    return false;
  }

  return (typeof entry.lifeLog === 'string' && entry.lifeLog.trim().length > 0) || entry.showInLibrary === true;
};

const isJournalVisibleInLibrary = hasVisibleJournalEntry;

const pruneEmptyParents = async (rootPath: string, date: string) => {
  const { year, month } = getYearMonthParts(date);
  const monthDir = path.join(rootPath, year, month);
  const yearDir = path.join(rootPath, year);

  try {
    await fs.rmdir(monthDir);
  } catch {
    return;
  }

  try {
    await fs.rmdir(yearDir);
  } catch {
    return;
  }
};

const mirrorQueue = (() => {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(task: () => Promise<T>): Promise<T> => {
    const run = tail.then(task, task);
    tail = run.catch(() => undefined);
    return run;
  };
})();

interface MirrorMetaContext {
  meta: JournalMirrorMetaFile;
  existed: boolean;
  dirty: boolean;
}

const computeMirrorSha256 = (content: string): string =>
  crypto.createHash('sha256').update(content, 'utf8').digest('hex');

const toPosixRelativePath = (rootPath: string, targetPath: string): string => {
  const rel = getRelativeWithinJournalRoot(targetPath, rootPath);
  if (rel !== null) {
    return rel.replace(/\\/g, '/');
  }
  return path.relative(path.resolve(rootPath), path.resolve(targetPath)).replace(/\\/g, '/');
};

const getMirrorMetaPath = (rootPath: string): string =>
  path.join(rootPath, JOURNAL_MIRROR_META_FILE);

const readMirrorMeta = async (rootPath: string): Promise<{ meta: JournalMirrorMetaFile; existed: boolean }> => {
  const metaPath = getMirrorMetaPath(rootPath);
  try {
    const raw = await fs.readFile(metaPath, 'utf-8');
    if (typeof raw !== 'string') {
      return { meta: { version: 1, files: {} }, existed: false };
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { meta: { version: 1, files: {} }, existed: false };
    }
    const candidate = parsed as { version?: unknown; files?: unknown };
    if (candidate.version !== 1 || !candidate.files || typeof candidate.files !== 'object' || Array.isArray(candidate.files)) {
      return { meta: { version: 1, files: {} }, existed: false };
    }
    const files: Record<string, JournalMirrorMetaEntry> = {};
    for (const [key, value] of Object.entries(candidate.files as Record<string, unknown>)) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
      const entry = value as { sha256?: unknown; updatedAt?: unknown };
      if (typeof entry.sha256 === 'string' && entry.sha256.length > 0) {
        files[key] = {
          sha256: entry.sha256,
          updatedAt: typeof entry.updatedAt === 'string' ? entry.updatedAt : '',
        };
      }
    }
    return { meta: { version: 1, files }, existed: true };
  } catch {
    return { meta: { version: 1, files: {} }, existed: false };
  }
};

const writeMirrorMetaIfDirty = async (
  rootPath: string,
  meta: JournalMirrorMetaFile,
  dirty: boolean,
  existed: boolean,
): Promise<void> => {
  if (!dirty) return;
  if (Object.keys(meta.files).length === 0 && !existed) {
    return;
  }
  await atomicWriteFileSafe(getMirrorMetaPath(rootPath), JSON.stringify(meta, null, 2));
};

const readDiskTextIfExists = async (filePath: string): Promise<string | null> => {
  try {
    if (typeof fs.stat === 'function') {
      const stat = await fs.stat(filePath);
      if (stat && typeof stat.size === 'number' && stat.size > MAX_CONFLICT_BACKUP_BYTES) {
        throw createJournalLibraryError('FILE_TOO_LARGE', '日记镜像文件超过 20 MB 上限，无法读取');
      }
    }
    const raw: unknown = await fs.readFile(filePath, 'utf-8');
    if (typeof raw === 'string') {
      return raw;
    }
    if (Buffer.isBuffer(raw)) {
      return raw.toString('utf-8');
    }
    return null;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | null)?.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return null;
    }
    throw error;
  }
};

const MAX_CONFLICT_BACKUP_BYTES = 20 * 1024 * 1024;
const MAX_CONFLICT_BACKUP_LABEL_LENGTH = 48;

const isControlChar = (char: string): boolean => {
  const code = char.charCodeAt(0);
  return code <= 0x1f || code === 0x7f;
};

const sanitizeConflictBackupLabel = (rawLabel: unknown): string => {
  if (typeof rawLabel !== 'string') {
    return '';
  }
  const withoutControl = Array.from(rawLabel.trim(), (char) => (isControlChar(char) ? '-' : char)).join('');
  const cleaned = withoutControl
    .replace(/[<>:"/\\|?*.]+/g, '-')
    .replace(/[^\p{L}\p{N}_-]+/gu, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, MAX_CONFLICT_BACKUP_LABEL_LENGTH);
  return cleaned;
};

const writeExclusiveConflictFile = async (filePath: string, content: string): Promise<boolean> => {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  let handle: Awaited<ReturnType<typeof fs.open>> | null = null;
  try {
    handle = await fs.open(filePath, 'wx');
    await handle.writeFile(content, 'utf-8');
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | null)?.code;
    if (code === 'EEXIST') {
      return false;
    }
    throw error;
  } finally {
    if (handle) {
      await handle.close().catch(() => undefined);
    }
  }
};

const createConflictBackup = async (
  rootPath: string,
  sourceFilePath: string,
  content: string,
  label?: string,
): Promise<string> => {
  const conflictsDir = path.join(rootPath, JOURNAL_CONFLICTS_DIR);
  const rawExt = path.extname(sourceFilePath);
  const stem = path.basename(sourceFilePath, rawExt) || 'journal';
  const safeLabel = sanitizeConflictBackupLabel(label);
  const labelledStem = safeLabel ? `${stem}.${safeLabel}` : stem;
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');

  for (let attempt = 0; attempt < 20; attempt += 1) {
    const suffix = attempt === 0 ? '' : `-${attempt}`;
    const candidate = path.join(conflictsDir, `${labelledStem}.conflict-${timestamp}${suffix}.md`);
    if (typeof fs.open === 'function') {
      const created = await writeExclusiveConflictFile(candidate, content);
      if (created) {
        return candidate;
      }
      continue;
    }
    const existing = await readDiskTextIfExists(candidate);
    if (existing === null) {
      await atomicWriteFileSafe(candidate, content);
      return candidate;
    }
  }

  const fallback = path.join(
    conflictsDir,
    `${labelledStem}.conflict-${timestamp}-${crypto.randomBytes(3).toString('hex')}.md`,
  );
  if (typeof fs.open === 'function') {
    const created = await writeExclusiveConflictFile(fallback, content);
    if (!created) {
      throw createJournalLibraryError('JOURNAL_CONFLICT', '无法生成唯一的冲突备份文件名');
    }
    return fallback;
  }
  await atomicWriteFileSafe(fallback, content);
  return fallback;
};

interface ResolvedJournalRecord {
  storageKey: string;
  entry: DailyJournal;
}

const resolveCanonicalEntryDate = (key: string, entry: DailyJournal | undefined): string | null => {
  if (!entry || typeof entry !== 'object') return null;
  const rawDate = typeof entry.date === 'string' && entry.date.trim().length > 0 ? entry.date : key;
  const trimmed = rawDate.trim();
  return isValidCalendarDate(trimmed) ? trimmed : null;
};

const parseUpdatedAtMs = (updatedAt: unknown): number => {
  if (typeof updatedAt !== 'string' || !updatedAt.trim()) return -1;
  const parsed = Date.parse(updatedAt);
  return Number.isFinite(parsed) ? parsed : -1;
};

const isPreferredJournalRecord = (
  candidate: ResolvedJournalRecord,
  current: ResolvedJournalRecord,
  canonicalDate: string,
): boolean => {
  const candidateExact = candidate.storageKey === canonicalDate;
  const currentExact = current.storageKey === canonicalDate;
  if (candidateExact !== currentExact) {
    return candidateExact;
  }

  const candidateVisible = hasVisibleJournalEntry(candidate.entry);
  const currentVisible = hasVisibleJournalEntry(current.entry);
  if (candidateVisible !== currentVisible) {
    return candidateVisible;
  }

  const candidateUpdatedAt = parseUpdatedAtMs(candidate.entry.updatedAt);
  const currentUpdatedAt = parseUpdatedAtMs(current.entry.updatedAt);
  if (candidateUpdatedAt !== currentUpdatedAt) {
    return candidateUpdatedAt > currentUpdatedAt;
  }

  return false;
};

const collectCanonicalJournalRecords = (
  journals: JournalMap | undefined,
  options?: { visibleOnly?: boolean },
): Map<string, ResolvedJournalRecord> => {
  const resolved = new Map<string, ResolvedJournalRecord>();
  for (const [storageKey, entry] of Object.entries(journals || {})) {
    const canonicalDate = resolveCanonicalEntryDate(storageKey, entry);
    if (!canonicalDate) continue;
    if (options?.visibleOnly && !hasVisibleJournalEntry(entry)) continue;

    const normalizedEntry: DailyJournal = {
      ...entry,
      date: canonicalDate,
      lifeLog: typeof entry.lifeLog === 'string' ? entry.lifeLog : '',
    };
    const candidate: ResolvedJournalRecord = { storageKey, entry: normalizedEntry };
    const existing = resolved.get(canonicalDate);
    if (!existing || isPreferredJournalRecord(candidate, existing, canonicalDate)) {
      resolved.set(canonicalDate, candidate);
    }
  }
  return resolved;
};

const findJournalEntryRecord = (
  journals: JournalMap | undefined,
  normalizedDate: string,
): ResolvedJournalRecord | undefined => {
  let best: ResolvedJournalRecord | undefined;
  for (const [storageKey, entry] of Object.entries(journals || {})) {
    const canonicalDate = resolveCanonicalEntryDate(storageKey, entry);
    if (canonicalDate !== normalizedDate) continue;

    const normalizedEntry: DailyJournal = {
      ...entry,
      date: canonicalDate,
      lifeLog: typeof entry.lifeLog === 'string' ? entry.lifeLog : '',
    };
    const candidate: ResolvedJournalRecord = { storageKey, entry: normalizedEntry };
    if (!best || isPreferredJournalRecord(candidate, best, canonicalDate)) {
      best = candidate;
    }
  }
  return best;
};

const omitCanonicalDateKeys = (journals: JournalMap | undefined, canonicalDate: string): JournalMap => {
  const next: JournalMap = {};
  for (const [storageKey, entry] of Object.entries(journals || {})) {
    if (DANGEROUS_JOURNAL_KEYS.has(storageKey)) {
      continue;
    }
    if (storageKey !== canonicalDate && resolveCanonicalEntryDate(storageKey, entry) === canonicalDate) {
      continue;
    }
    next[storageKey] = entry;
  }
  return next;
};

const buildExpectedJournalMap = (journals: Record<string, DailyJournal>): Map<string, DailyJournal> => {
  const records = collectCanonicalJournalRecords(journals, { visibleOnly: true });
  const expectedEntries = new Map<string, DailyJournal>();
  for (const [date, record] of records.entries()) {
    expectedEntries.set(date, record.entry);
  }
  return expectedEntries;
};

const isCaseSensitiveJournalPlatform = (
  platform: NodeJS.Platform = process.platform,
): boolean => platform !== 'win32' && platform !== 'darwin';

const scanUnrecognizedMarkdownFiles = async (
  rootPath: string,
  expectedEntries: Map<string, DailyJournal>,
): Promise<JournalMirrorConflict[]> => {
  const conflicts: JournalMirrorConflict[] = [];
  const detectedAt = new Date().toISOString();
  const caseSensitive = isCaseSensitiveJournalPlatform();

  const walk = async (dirPath: string, depth: number): Promise<void> => {
    if (depth > 8) return;
    let dirEntries;
    try {
      dirEntries = await fs.readdir(dirPath, { withFileTypes: true });
    } catch {
      return;
    }
    if (!Array.isArray(dirEntries)) return;

    const sorted = [...dirEntries].sort((a, b) => a.name.localeCompare(b.name));
    const exactFileNames = new Set(
      sorted.filter((entry) => entry.isFile()).map((entry) => entry.name),
    );
    for (const entry of sorted) {
      if (!entry.name || entry.name.startsWith('.')) continue;
      if (typeof entry.isSymbolicLink === 'function' && entry.isSymbolicLink()) continue;

      const fullPath = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath, depth + 1);
        continue;
      }
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.md')) continue;

      const relPosix = toPosixRelativePath(rootPath, fullPath);
      const mirrorMatch = /^(\d{4})\/(\d{4}-\d{2})\/(\d{4}-\d{2}-\d{2})\.md$/i.exec(relPosix);
      if (
        mirrorMatch
        && mirrorMatch[1] === mirrorMatch[3].slice(0, 4)
        && mirrorMatch[2] === mirrorMatch[3].slice(0, 7)
        && expectedEntries.has(mirrorMatch[3])
      ) {
        const canonicalName = `${mirrorMatch[3]}.md`;
        const isCaseCollision =
          entry.name !== canonicalName
          && (caseSensitive || exactFileNames.has(canonicalName));
        if (!isCaseCollision) {
          continue;
        }
      }

      const nameDateMatch = /^(\d{4}-\d{2}-\d{2})\.md$/i.exec(entry.name);
      const parsedDate = nameDateMatch && isValidCalendarDate(nameDateMatch[1]) ? nameDateMatch[1] : undefined;
      conflicts.push({
        kind: 'unrecognized-file',
        ...(parsedDate ? { date: parsedDate } : {}),
        filePath: fullPath,
        detectedAt,
      });
    }
  };

  await walk(rootPath, 0);
  return conflicts;
};

const syncJournalMirrorUnlocked = async (
  rootPath: string,
  date: string,
  lifeLog: string,
  options: JournalMirrorOptions = {},
  sharedMetaContext?: MirrorMetaContext,
): Promise<{ filePath: string; conflict?: JournalMirrorConflict }> => {
  const safeLifeLog = typeof lifeLog === 'string' ? lifeLog : '';
  const filePath = await resolvePathInRoot(getJournalMirrorPath(rootPath, date), rootPath);
  const relPosix = toPosixRelativePath(rootPath, filePath);
  const trimmedContent = safeLifeLog.trim();
  const keepVisibleWhenEmpty = options.showInLibrary === true;
  const metaCtx = sharedMetaContext ?? await (async () => {
    const loaded = await readMirrorMeta(rootPath);
    return { meta: loaded.meta, existed: loaded.existed, dirty: false };
  })();

  const diskContent = await readDiskTextIfExists(filePath);
  let conflict: JournalMirrorConflict | undefined;

  if (!trimmedContent && !keepVisibleWhenEmpty) {
    if (diskContent !== null) {
      const diskHash = computeMirrorSha256(diskContent);
      const recordedHash = metaCtx.meta.files[relPosix]?.sha256;
      const prevHash =
        typeof options.previousLifeLog === 'string' && options.previousLifeLog.trim().length > 0
          ? computeMirrorSha256(options.previousLifeLog)
          : null;
      const matchesMeta = recordedHash !== undefined && recordedHash === diskHash;
      const matchesPrevious = prevHash !== null && prevHash === diskHash;
      if (!matchesMeta && !matchesPrevious && diskContent.length > 0) {
        const backupPath = await createConflictBackup(rootPath, filePath, diskContent);
        conflict = {
          kind: 'external-modified',
          date,
          filePath,
          backupPath,
          detectedAt: new Date().toISOString(),
        };
      }
    }

    let deleted = false;
    try {
      await fs.unlink(filePath);
      deleted = true;
    } catch {
      deleted = false;
    }

    if (Object.prototype.hasOwnProperty.call(metaCtx.meta.files, relPosix)) {
      delete metaCtx.meta.files[relPosix];
      metaCtx.dirty = true;
    }
    if (!sharedMetaContext) {
      await writeMirrorMetaIfDirty(rootPath, metaCtx.meta, metaCtx.dirty, metaCtx.existed);
    }
    if (deleted) {
      await pruneEmptyParents(rootPath, date);
    }
    return { filePath, ...(conflict ? { conflict } : {}) };
  }

  const targetContent = trimmedContent ? safeLifeLog : '';
  const expectedHash = computeMirrorSha256(targetContent);
  const recordedEntry = metaCtx.meta.files[relPosix];

  if (diskContent !== null) {
    const diskHash = computeMirrorSha256(diskContent);
    if (diskHash === expectedHash) {
      if (!recordedEntry || recordedEntry.sha256 !== expectedHash) {
        metaCtx.meta.files[relPosix] = {
          sha256: expectedHash,
          updatedAt: new Date().toISOString(),
        };
        metaCtx.dirty = true;
        if (!sharedMetaContext) {
          await writeMirrorMetaIfDirty(rootPath, metaCtx.meta, metaCtx.dirty, metaCtx.existed);
        }
      }
      return { filePath };
    }

    const prevHash =
      typeof options.previousLifeLog === 'string'
        ? computeMirrorSha256(options.previousLifeLog)
        : null;
    const matchesMeta = recordedEntry !== undefined && recordedEntry.sha256 === diskHash;
    const matchesPrevious = prevHash !== null && prevHash === diskHash;
    if (!matchesMeta && !matchesPrevious) {
      const backupPath = await createConflictBackup(rootPath, filePath, diskContent);
      conflict = {
        kind: 'external-modified',
        date,
        filePath,
        backupPath,
        detectedAt: new Date().toISOString(),
      };
    }
  }

  await atomicWriteFileSafe(filePath, targetContent);
  metaCtx.meta.files[relPosix] = {
    sha256: expectedHash,
    updatedAt: new Date().toISOString(),
  };
  metaCtx.dirty = true;
  if (!sharedMetaContext) {
    await writeMirrorMetaIfDirty(rootPath, metaCtx.meta, metaCtx.dirty, metaCtx.existed);
  }
  return { filePath, ...(conflict ? { conflict } : {}) };
};

export const syncJournalMirror = (
  rootPath: string,
  date: string,
  lifeLog: string,
  options: JournalMirrorOptions = {},
): Promise<string> => mirrorQueue(async () => {
  const result = await syncJournalMirrorUnlocked(rootPath, date, lifeLog, options);
  return result.filePath;
});

export const drainJournalMirrorQueue = (): Promise<void> =>
  mirrorQueue(async () => undefined);

export const reconcileJournalLibraryMirror = (
  root: string,
  journals: Record<string, DailyJournal>,
): Promise<ReconcileJournalMirrorResult> => mirrorQueue(async () => {
  await fs.mkdir(root, { recursive: true });

  const expectedEntries = buildExpectedJournalMap(journals || {});
  const loadedMeta = await readMirrorMeta(root);
  const metaCtx: MirrorMetaContext = {
    meta: loadedMeta.meta,
    existed: loadedMeta.existed,
    dirty: false,
  };

  let removedFiles = 0;
  let writtenFiles = 0;
  const conflicts: JournalMirrorConflict[] = [];

  const yearEntries = await fs.readdir(root, { withFileTypes: true });
  for (const yearEntry of yearEntries) {
    if (!yearEntry.isDirectory() || !/^\d{4}$/.test(yearEntry.name)) continue;
    const yearDir = path.join(root, yearEntry.name);
    let monthEntries;
    try {
      monthEntries = await fs.readdir(yearDir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const monthEntry of monthEntries) {
      if (!monthEntry.isDirectory() || !/^\d{4}-\d{2}$/.test(monthEntry.name)) continue;
      const monthDir = path.join(yearDir, monthEntry.name);
      let dayEntries;
      try {
        dayEntries = await fs.readdir(monthDir, { withFileTypes: true });
      } catch {
        continue;
      }

      const exactDayFileNames = new Set(
        dayEntries.filter((entry) => entry.isFile()).map((entry) => entry.name),
      );
      const caseSensitive = isCaseSensitiveJournalPlatform();
      for (const dayEntry of dayEntries) {
        if (!dayEntry.isFile()) continue;
        const match = /^(\d{4}-\d{2}-\d{2})\.md$/i.exec(dayEntry.name);
        if (!match) continue;
        const fileDate = match[1];
        const canonicalName = `${fileDate}.md`;
        const isMisplaced = yearEntry.name !== fileDate.slice(0, 4) || monthEntry.name !== fileDate.slice(0, 7);
        const isCaseCollision =
          dayEntry.name !== canonicalName
          && (caseSensitive || exactDayFileNames.has(canonicalName));
        if (!expectedEntries.has(fileDate) || isMisplaced || isCaseCollision) {
          const fullFilePath = path.join(monthDir, dayEntry.name);
          const relPosix = toPosixRelativePath(root, fullFilePath);
          const diskContent = await readDiskTextIfExists(fullFilePath);
          const recordedEntry = metaCtx.meta.files[relPosix];
          if (diskContent !== null) {
            const diskHash = computeMirrorSha256(diskContent);
            const matchesRecorded = recordedEntry !== undefined && recordedEntry.sha256 === diskHash;
            if (!matchesRecorded) {
              const backupPath = await createConflictBackup(root, fullFilePath, diskContent);
              conflicts.push({
                kind: recordedEntry ? 'external-modified' : 'unrecognized-file',
                ...(!isMisplaced && isValidCalendarDate(fileDate) ? { date: fileDate } : {}),
                filePath: fullFilePath,
                backupPath,
                detectedAt: new Date().toISOString(),
              });
            }
          }
          try {
            await fs.unlink(fullFilePath);
            removedFiles += 1;
            if (Object.prototype.hasOwnProperty.call(metaCtx.meta.files, relPosix)) {
              delete metaCtx.meta.files[relPosix];
              metaCtx.dirty = true;
            }
          } catch {
            // ignore missing file race
          }
        }
      }

      try {
        await fs.rmdir(monthDir);
      } catch {
        // directory not empty
      }
    }

    try {
      await fs.rmdir(yearDir);
    } catch {
      // directory not empty
    }
  }

  // Prune any leftover metadata keys whose mirror files are no longer expected
  for (const existingRel of Object.keys(metaCtx.meta.files)) {
    const mirrorMatch = /^(\d{4})\/(\d{4}-\d{2})\/(\d{4}-\d{2}-\d{2})\.md$/i.exec(existingRel);
    const matchesExpected =
      mirrorMatch
      && mirrorMatch[1] === mirrorMatch[3].slice(0, 4)
      && mirrorMatch[2] === mirrorMatch[3].slice(0, 7)
      && expectedEntries.has(mirrorMatch[3]);
    if (!matchesExpected) {
      delete metaCtx.meta.files[existingRel];
      metaCtx.dirty = true;
    }
  }

  const unrecognizedFiles = await scanUnrecognizedMarkdownFiles(root, expectedEntries);
  if (unrecognizedFiles.length > 0) {
    conflicts.push(...unrecognizedFiles);
  }

  const sortedDates = [...expectedEntries.keys()].sort((left, right) => left.localeCompare(right));
  for (const date of sortedDates) {
    const entry = expectedEntries.get(date)!;
    const outcome = await syncJournalMirrorUnlocked(
      root,
      date,
      entry.lifeLog,
      { showInLibrary: entry.showInLibrary },
      metaCtx,
    );
    if (outcome.conflict) {
      conflicts.push(outcome.conflict);
    }
    writtenFiles += 1;
  }

  await writeMirrorMetaIfDirty(root, metaCtx.meta, metaCtx.dirty, metaCtx.existed);

  return conflicts.length > 0
    ? { removedFiles, writtenFiles, conflicts }
    : { removedFiles, writtenFiles };
});

const getJournalEntries = (journals: JournalMap) => {
  return [...collectCanonicalJournalRecords(journals, { visibleOnly: true }).values()]
    .map((record) => record.entry)
    .sort((left, right) => right.date.localeCompare(left.date));
};

export const buildJournalTree = (
  journals: JournalMap,
  rootPath = getJournalRoot(),
): JournalFileNode[] => {
  const yearMap = new Map<string, Map<string, JournalFileNode[]>>();

  for (const entry of getJournalEntries(journals)) {
    const { year, month, fileName } = getYearMonthParts(entry.date);
    if (!yearMap.has(year)) {
      yearMap.set(year, new Map<string, JournalFileNode[]>());
    }
    const monthMap = yearMap.get(year)!;
    if (!monthMap.has(month)) {
      monthMap.set(month, []);
    }

    monthMap.get(month)!.push({
      key: getJournalMirrorPath(rootPath, entry.date),
      title: fileName,
      isLeaf: true,
      type: 'file',
    });
  }

  return [...yearMap.entries()]
    .sort(([left], [right]) => right.localeCompare(left))
    .map(([year, monthMap]) => ({
      key: path.join(rootPath, year),
      title: year,
      isLeaf: false,
      type: 'directory' as const,
      children: [...monthMap.entries()]
        .sort(([left], [right]) => right.localeCompare(left))
        .map(([month, files]) => ({
          key: path.join(rootPath, year, month),
          title: month,
          isLeaf: false,
          type: 'directory' as const,
          children: files.sort((left, right) => right.title.localeCompare(left.title)),
        })),
    }));
};

const getSearchExcerpt = (content: string, queryIndex: number): string => {
  const lineStart = content.lastIndexOf('\n', queryIndex);
  const lineEnd = content.indexOf('\n', queryIndex);
  const start = lineStart >= 0 ? lineStart + 1 : 0;
  const end = lineEnd >= 0 ? lineEnd : content.length;
  const rawLine = content.slice(start, end).trim();
  const excerptSource = rawLine || content.trim();

  if (excerptSource.length <= 120) {
    return excerptSource;
  }

  const sliceStart = Math.max(0, queryIndex - 36);
  const sliceEnd = Math.min(content.length, queryIndex + 84);
  const snippet = content.slice(sliceStart, sliceEnd).replace(/\s+/g, ' ').trim();
  return `${sliceStart > 0 ? '...' : ''}${snippet}${sliceEnd < content.length ? '...' : ''}`;
};

export const searchJournalEntries = (
  journals: JournalMap,
  query: string,
  options?: { limit?: number },
  rootPath = getJournalRoot(),
): JournalSearchResult[] => {
  if (typeof query !== 'string') return [];
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) return [];

  const rawLimit = typeof options?.limit === 'number' && Number.isFinite(options.limit)
    ? options.limit
    : 50;
  const limit = Math.min(500, Math.max(1, Math.floor(rawLimit)));
  const results = getJournalEntries(journals)
    .map((entry) => {
      const { year, month, fileName } = getYearMonthParts(entry.date);
      const normalizedTitle = fileName.toLowerCase();
      const safeLifeLog = typeof entry.lifeLog === 'string' ? entry.lifeLog : '';
      const normalizedContent = safeLifeLog.toLowerCase();
      const titleMatches = normalizedTitle.includes(normalizedQuery);
      const contentMatchIndex = normalizedContent.indexOf(normalizedQuery);

      if (!titleMatches && contentMatchIndex < 0) {
        return null;
      }

      return {
        path: getJournalMirrorPath(rootPath, entry.date),
        title: fileName,
        relativePath: path.join(year, month, fileName),
        matchType: titleMatches ? 'title' as const : 'content' as const,
        excerpt: getSearchExcerpt(entry.lifeLog, Math.max(contentMatchIndex, 0)),
      };
    })
    .filter((entry): entry is JournalSearchResult => !!entry);

  return results
    .sort((left, right) => {
      if (left.matchType !== right.matchType) {
        return left.matchType === 'title' ? -1 : 1;
      }
      return right.title.localeCompare(left.title);
    })
    .slice(0, limit);
};

export const getRelativeWithinJournalRoot = (
  targetPath: string,
  rootPath: string,
  platform: NodeJS.Platform = process.platform,
): string | null => {
  const pathImpl = platform === 'win32' ? path.win32 : path.posix;
  const resolvedRoot = pathImpl.resolve(rootPath);
  const resolvedTarget = pathImpl.resolve(targetPath);
  if (platform === 'win32' || platform === 'darwin') {
    const rootPrefix = pathImpl.parse(resolvedRoot).root;
    const targetPrefix = pathImpl.parse(resolvedTarget).root;
    if (rootPrefix.toLowerCase() !== targetPrefix.toLowerCase()) {
      return null;
    }
    const rootSegments = resolvedRoot.slice(rootPrefix.length).split(pathImpl.sep).filter(Boolean);
    const targetSegments = resolvedTarget
      .slice(targetPrefix.length)
      .split(pathImpl.sep)
      .filter(Boolean);
    if (targetSegments.length < rootSegments.length) {
      return null;
    }
    for (let i = 0; i < rootSegments.length; i += 1) {
      if (targetSegments[i]!.toLowerCase() !== rootSegments[i]!.toLowerCase()) {
        return null;
      }
    }
    return targetSegments.slice(rootSegments.length).join(pathImpl.sep);
  }
  const relativePath = pathImpl.relative(resolvedRoot, resolvedTarget);
  if (
    relativePath === '..'
    || relativePath.startsWith(`..${pathImpl.sep}`)
    || pathImpl.isAbsolute(relativePath)
  ) {
    return null;
  }
  return relativePath;
};

const isPathWithinRoot = (targetPath: string, rootPath: string): boolean =>
  getRelativeWithinJournalRoot(targetPath, rootPath) !== null;

const findDeepestExistingRealPath = async (
  targetPath: string,
  stopAtRoot: string,
): Promise<string | null> => {
  if (typeof fs.realpath !== 'function') {
    return null;
  }
  let cursor = path.resolve(targetPath);
  const normalizedStop = path.resolve(stopAtRoot);
  while (true) {
    try {
      const resolved = await fs.realpath(cursor);
      if (typeof resolved === 'string' && resolved.length > 0) {
        return resolved;
      }
      return null;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | null)?.code;
      if (code && code !== 'ENOENT' && code !== 'ENOTDIR') {
        throw createJournalLibraryError('INVALID_PATH', 'Path is outside journal root');
      }
      if (typeof fs.lstat === 'function') {
        const lstat = await fs.lstat(cursor).catch(() => null);
        if (lstat && typeof lstat.isSymbolicLink === 'function' && lstat.isSymbolicLink()) {
          throw createJournalLibraryError('INVALID_PATH', 'Path is outside journal root');
        }
      }
      if (getRelativeWithinJournalRoot(cursor, normalizedStop) === '') {
        return null;
      }
      const parent = path.dirname(cursor);
      if (parent === cursor || !isPathWithinRoot(parent, normalizedStop)) {
        return null;
      }
      cursor = parent;
    }
  }
};

const assertNoSymlinkSegmentsInJournalRoot = async (
  candidatePath: string,
  resolvedRoot: string,
): Promise<void> => {
  if (typeof fs.lstat !== 'function') {
    return;
  }
  const relativePath = getRelativeWithinJournalRoot(candidatePath, resolvedRoot);
  if (relativePath === null) {
    throw createJournalLibraryError('INVALID_PATH', 'Path is outside journal root');
  }
  if (!relativePath) {
    return;
  }
  let cursor = resolvedRoot;
  for (const segment of relativePath.split(path.sep).filter(Boolean)) {
    cursor = path.join(cursor, segment);
    let stat;
    try {
      stat = await fs.lstat(cursor);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | null)?.code;
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        break;
      }
      throw createJournalLibraryError('INVALID_PATH', 'Path is outside journal root');
    }
    if (stat && typeof stat.isSymbolicLink === 'function' && stat.isSymbolicLink()) {
      throw createJournalLibraryError('INVALID_PATH', 'Path is outside journal root');
    }
  }
};

export const resolvePathInRoot = async (inputPath: string, rootPath: string): Promise<string> => {
  const resolvedRoot = path.resolve(rootPath);
  const candidate = path.isAbsolute(inputPath)
    ? path.resolve(inputPath)
    : path.resolve(resolvedRoot, inputPath);

  if (!isPathWithinRoot(candidate, resolvedRoot)) {
    throw createJournalLibraryError('INVALID_PATH', 'Path is outside journal root');
  }

  await assertNoSymlinkSegmentsInJournalRoot(candidate, resolvedRoot);

  if (typeof fs.realpath === 'function') {
    let realRoot: string | null = null;
    try {
      const resolved = await fs.realpath(resolvedRoot);
      if (typeof resolved === 'string' && resolved.length > 0) {
        realRoot = resolved;
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | null)?.code;
      if (code && code !== 'ENOENT' && code !== 'ENOTDIR') {
        throw createJournalLibraryError('INVALID_PATH', 'Path is outside journal root');
      }
    }

    if (realRoot) {
      const realTargetAncestor = await findDeepestExistingRealPath(candidate, resolvedRoot);
      if (realTargetAncestor) {
        if (!isPathWithinRoot(realTargetAncestor, realRoot)) {
          throw createJournalLibraryError('INVALID_PATH', 'Path is outside journal root');
        }
        const lexicalRel = getRelativeWithinJournalRoot(candidate, resolvedRoot) ?? '';
        const lexicalHasHiddenSegment =
          lexicalRel !== '' && lexicalRel.split(path.sep).some((seg) => seg.startsWith('.'));
        if (!lexicalHasHiddenSegment) {
          const realRel = getRelativeWithinJournalRoot(realTargetAncestor, realRoot) ?? '';
          if (realRel !== '' && realRel.split(path.sep).some((seg) => seg.startsWith('.'))) {
            throw createJournalLibraryError('INVALID_PATH', 'Path is outside journal root');
          }
        }
      }
    }
  }

  return candidate;
};

const getJournalDateFromPath = async (filePath: string, rootPath: string): Promise<string> => {
  const safePath = await resolvePathInRoot(filePath, rootPath);
  const relPosix = toPosixRelativePath(rootPath, safePath);
  const match = /^(\d{4})\/(\d{4}-\d{2})\/(\d{4}-\d{2}-\d{2})\.md$/i.exec(relPosix);
  if (!match || match[1] !== match[3].slice(0, 4) || match[2] !== match[3].slice(0, 7)) {
    throw createJournalLibraryError('INVALID_PATH', 'Invalid journal file path');
  }
  return normalizeDate(match[3]);
};

const getJournalEntryByDate = (date: string): DailyJournal | undefined => {
  const normalizedDate = normalizeDate(date);
  const db = getMainDB();
  return findJournalEntryRecord(db.data.journals, normalizedDate)?.entry;
};

const syncLatestJournalMirrorDetailed = (
  rootPath: string,
  date: string,
  options?: { skipIfBackupInFlight?: boolean; previousLifeLog?: string },
): Promise<{ filePath: string; conflict?: JournalMirrorConflict }> => mirrorQueue(async () => {
  if (options?.skipIfBackupInFlight && isBackupOperationInFlightSafe()) {
    return { filePath: getJournalMirrorPath(rootPath, date) };
  }
  await fs.mkdir(rootPath, { recursive: true });
  const latest = getJournalEntryByDate(date);
  const safeLifeLog = typeof latest?.lifeLog === 'string' ? latest.lifeLog : '';
  return syncJournalMirrorUnlocked(rootPath, date, safeLifeLog, {
    showInLibrary: latest?.showInLibrary,
    previousLifeLog: options?.previousLifeLog,
  });
});

const ensureMirrorForEntry = async (rootPath: string, date: string, entry: DailyJournal | undefined) => {
  if (!isJournalVisibleInLibrary(entry)) {
    throw createJournalLibraryError('ENTRY_NOT_FOUND', 'Journal entry not found');
  }
  return syncLatestJournalMirrorDetailed(rootPath, date, { skipIfBackupInFlight: true });
};

export interface SetupJournalLibraryHandlersOptions {
  checkExternalOpenGate?: () => { allowed: boolean; reason?: string };
}

let journalExternalOpenGate: (() => { allowed: boolean; reason?: string }) | null = null;

const assertJournalExternalOpenAllowed = (): void => {
  const decision = journalExternalOpenGate?.();
  if (decision && !decision.allowed) {
    throw createJournalLibraryError(
      'FOCUS_LOCK_BLOCKED',
      decision.reason ?? '当前处于离屏锁屏模式，暂不允许打开外部文件或资源管理器',
    );
  }
};

const assertJournalReadSender = (event: unknown, channel: string): void => {
  const ev = event as { sender?: unknown; senderFrame?: unknown } | null | undefined;
  if (process.env.VITEST && !ev?.sender) {
    return;
  }
  assertMainWindowSender(ev as Parameters<typeof assertMainWindowSender>[0], channel);
};

export const setupJournalLibraryHandlers = (options?: SetupJournalLibraryHandlersOptions) => {
  journalExternalOpenGate = options?.checkExternalOpenGate ?? null;
  registerHandle('journal-library:read-dir', async (event) => {
    try {
      assertJournalReadSender(event, 'journal-library:read-dir');
      const root = getJournalRoot();
      const journals = getMainDB().data.journals || {};
      const tree = buildJournalTree(journals, root);
      const expectedEntries = buildExpectedJournalMap(journals);
      const unrecognized = await scanUnrecognizedMarkdownFiles(root, expectedEntries);
      return {
        success: true,
        rootPath: root,
        data: tree,
        todayDate: resolveLogicalTodayDate(),
        ...(unrecognized.length > 0 ? { conflicts: unrecognized } : {}),
      };
    } catch (error) {
      return toErrorResult(error, 'Failed to read journal library');
    }
  });

  registerHandle('journal-library:read-file', async (event, filePath: string) => {
    try {
      assertJournalReadSender(event, 'journal-library:read-file');
      const root = getJournalRoot();
      const date = await getJournalDateFromPath(filePath, root);
      const entry = getJournalEntryByDate(date);
      if (!isJournalVisibleInLibrary(entry)) {
        throw createJournalLibraryError('ENTRY_NOT_FOUND', 'Journal entry not found');
      }
      const safeLifeLog = typeof entry.lifeLog === 'string' ? entry.lifeLog : '';
      let conflict: JournalMirrorConflict | undefined;
      if (!isBackupOperationInFlightSafe()) {
        try {
          const syncOutcome = await syncLatestJournalMirrorDetailed(root, date, {
            skipIfBackupInFlight: true,
          });
          conflict = syncOutcome.conflict;
        } catch (mirrorError) {
          console.warn('[journal-library] read-file mirror sync failed:', mirrorError);
        }
      }
      return {
        success: true,
        content: safeLifeLog,
        ...(typeof entry.updatedAt === 'string' && entry.updatedAt ? { updatedAt: entry.updatedAt } : {}),
        sha256: computeJournalSha256(safeLifeLog),
        ...(conflict ? { conflict } : {}),
      };
    } catch (error) {
      return toErrorResult(error, 'Failed to read journal');
    }
  });

  registerHandle(
    'journal-library:write-file',
    async (event, filePath: string, content: string, options?: JournalWriteOptions) => {
    try {
      assertMainWindowSender(event, 'journal-library:write-file');
      assertNoExternalWriteLease('journal-library:write-file');
      assertNoBackupInFlight();
      if (typeof content !== 'string') {
        throw createJournalLibraryError('INVALID_PATH', '日记正文必须是文本字符串');
      }
      if (Buffer.byteLength(content, 'utf8') > 20 * 1024 * 1024) {
        throw createJournalLibraryError('INVALID_PATH', '日记内容超过 20 MB 上限');
      }
      const root = getJournalRoot();
      const date = await getJournalDateFromPath(filePath, root);
      const showInLibrary = true;
      const nowIso = new Date().toISOString();
      const outcome = await runSerializedDBWrite(async () => {
        assertNoExternalWriteLease('journal-library:write-file');
        assertNoBackupInFlight();
        const db = getMainDB();
        const previousJournals = db.data.journals;
        const previous = findJournalEntryRecord(previousJournals, date)?.entry;
        const conflictDetail = detectJournalWriteConflict(previous, content, options);
        if (conflictDetail) {
          return { conflicted: true as const, conflictDetail };
        }
        const overwrittenPreviousLifeLog =
          options?.forceOverwrite === true
          && typeof previous?.lifeLog === 'string'
          && previous.lifeLog !== content
            ? previous.lifeLog
            : undefined;
        const normalizedMood = normalizeJournalMood(previous?.mood);
        const nextEntry: DailyJournal = {
          date,
          lifeLog: content,
          showInLibrary,
          ...(normalizedMood !== undefined ? { mood: normalizedMood } : {}),
          starred: previous?.starred,
          updatedAt: nowIso,
        };
        const nextJournalsMap: JournalMap = {
          ...omitCanonicalDateKeys(previousJournals, date),
          [date]: nextEntry,
        };
        db.data.journals = nextJournalsMap;
        try {
          await db.write();
        } catch (error) {
          db.data.journals = previousJournals;
          throw error;
        }
        bumpJournalsGenerationSafely();
        notifyJournalsUpdated(nextJournalsMap);
        syncJournalsFtsSafely(db.data);
        // NOTES-9: 在 DB 锁内顺序入队 mirrorQueue（不阻塞锁释放），并在队列内执行 mkdir 与重读最新主库记录，
        // 避免解锁后未串行化的 mkdir 间隙导致旧版本倒灌覆盖 .md 镜像。
        const queuedMirror = syncLatestJournalMirrorDetailed(root, date, {
          skipIfBackupInFlight: true,
          previousLifeLog: previous?.lifeLog,
        });
        queuedMirror.catch(() => undefined);
        return {
          conflicted: false as const,
          mirrorPromise: queuedMirror,
          overwrittenPreviousLifeLog,
        };
      });
      if (outcome.conflicted) {
        return createJournalWriteConflictPayload(root, date, outcome.conflictDetail);
      }
      if (outcome.overwrittenPreviousLifeLog !== undefined) {
        try {
          await createConflictBackup(root, getJournalMirrorPath(root, date), outcome.overwrittenPreviousLifeLog);
        } catch (backupError) {
          console.warn('[journal-library] failed to backup overwritten journal version:', backupError);
        }
      }
      // 2026-11-12（D3）：主数据落库成功后，镜像文件失败不再作为整体失败上报——
      // 渲染层若收到失败会重试，导致同一段内容重复追加。镜像有自愈机制
      // （读树/搜索均以主数据为准、按需重写），失败仅记录警告。
      let conflict: JournalMirrorConflict | undefined;
      try {
        const mirrorOutcome = await outcome.mirrorPromise;
        conflict = mirrorOutcome.conflict;
      } catch (mirrorError) {
        console.warn('[journal-library] journal mirror sync failed:', mirrorError);
      }
      return {
        success: true,
        updatedAt: nowIso,
        sha256: computeJournalSha256(content),
        ...(conflict ? { conflict } : {}),
      };
    } catch (error) {
      return toErrorResult(error, 'Failed to write journal');
    }
    },
  );

  registerHandle(
    'journal-library:upsert-entry',
    async (
      event,
      payload: {
        date?: string;
        lifeLog: string;
        showInLibrary?: boolean;
        mood?: string;
        starred?: boolean;
        createIfMissing?: boolean;
        expectedUpdatedAt?: string;
        expectedSha256?: string;
        expectedBaseLifeLog?: string;
        forceOverwrite?: boolean;
      },
    ) => {
    try {
      assertMainWindowSender(event, 'journal-library:upsert-entry');
      assertNoExternalWriteLease('journal-library:upsert-entry');
      assertNoBackupInFlight();
      if (!payload || typeof payload !== 'object' || typeof payload.lifeLog !== 'string') {
        throw createJournalLibraryError('INVALID_PATH', '日记正文必须是文本字符串');
      }
      if (Buffer.byteLength(payload.lifeLog, 'utf8') > 20 * 1024 * 1024) {
        throw createJournalLibraryError('INVALID_PATH', '日记内容超过 20 MB 上限');
      }
      const root = getJournalRoot();
      const date = resolveTargetJournalDate(payload?.date);
      const outcome = await runSerializedDBWrite(async () => {
        assertNoExternalWriteLease('journal-library:upsert-entry');
        assertNoBackupInFlight();
        const db = getMainDB();
        const previousJournals = db.data.journals;
        const previous = findJournalEntryRecord(previousJournals, date)?.entry;
        if (payload?.createIfMissing === true && hasVisibleJournalEntry(previous)) {
          const queuedMirror = syncLatestJournalMirrorDetailed(root, date, {
            skipIfBackupInFlight: true,
          });
          queuedMirror.catch(() => undefined);
          return {
            conflicted: false as const,
            mutated: false as const,
            journal: previous,
            journals: db.data.journals || {},
            mirrorPromise: queuedMirror,
            overwrittenPreviousLifeLog: undefined,
          };
        }

        if (payload?.createIfMissing !== true) {
          const conflictDetail = detectJournalWriteConflict(previous, payload.lifeLog, {
            expectedUpdatedAt: payload.expectedUpdatedAt,
            expectedSha256: payload.expectedSha256,
            expectedBaseLifeLog: payload.expectedBaseLifeLog,
            forceOverwrite: payload.forceOverwrite,
          });
          if (conflictDetail) {
            return { conflicted: true as const, conflictDetail };
          }
        }

        const overwrittenPreviousLifeLog =
          payload?.forceOverwrite === true
          && typeof previous?.lifeLog === 'string'
          && previous.lifeLog !== payload.lifeLog
            ? previous.lifeLog
            : undefined;
        const showInLibrary = payload.showInLibrary ?? previous?.showInLibrary;
        const nowIso = new Date().toISOString();
        const normalizedMood = payload.mood !== undefined
          ? normalizeJournalMood(payload.mood)
          : normalizeJournalMood(previous?.mood);
        const nextEntry: DailyJournal = {
          date,
          lifeLog: payload.lifeLog,
          showInLibrary,
          ...(normalizedMood !== undefined ? { mood: normalizedMood } : {}),
          starred: payload.starred ?? previous?.starred,
          updatedAt: nowIso,
        };
        const updatedJournals: JournalMap = {
          ...omitCanonicalDateKeys(previousJournals, date),
          [date]: nextEntry,
        };
        db.data.journals = updatedJournals;
        try {
          await db.write();
        } catch (error) {
          db.data.journals = previousJournals;
          throw error;
        }
        bumpJournalsGenerationSafely();
        notifyJournalsUpdated(updatedJournals);
        syncJournalsFtsSafely(db.data);
        const queuedMirror = syncLatestJournalMirrorDetailed(root, date, {
          skipIfBackupInFlight: true,
          previousLifeLog: previous?.lifeLog,
        });
        queuedMirror.catch(() => undefined);
        return {
          conflicted: false as const,
          mutated: true as const,
          journal: nextEntry,
          journals: updatedJournals,
          mirrorPromise: queuedMirror,
          overwrittenPreviousLifeLog,
        };
      });
      if (outcome.conflicted) {
        return createJournalWriteConflictPayload(root, date, outcome.conflictDetail);
      }
      if (outcome.overwrittenPreviousLifeLog !== undefined) {
        try {
          await createConflictBackup(root, getJournalMirrorPath(root, date), outcome.overwrittenPreviousLifeLog);
        } catch (backupError) {
          console.warn('[journal-library] failed to backup overwritten journal version:', backupError);
        }
      }
      // 2026-11-12（D3）：镜像失败降级为警告（同 write-file 注释），主数据已落库
      // 即返回成功，避免渲染层把失败当「可重试」而重复追加日记内容。
      let filePath = '';
      let conflict: JournalMirrorConflict | undefined;
      try {
        const mirrorOutcome = await outcome.mirrorPromise;
        filePath = mirrorOutcome.filePath;
        conflict = mirrorOutcome.conflict;
      } catch (mirrorError) {
        console.warn('[journal-library] journal mirror sync failed:', mirrorError);
      }
      const persistedLifeLog = typeof outcome.journal?.lifeLog === 'string' ? outcome.journal.lifeLog : payload.lifeLog;
      return {
        success: true,
        journal: outcome.journal,
        filePath,
        journals: outcome.journals,
        sha256: computeJournalSha256(persistedLifeLog),
        ...(conflict ? { conflict } : {}),
      };
    } catch (error) {
      return toErrorResult(error, 'Failed to save journal entry');
    }
    },
  );

  registerHandle(
    'journal-library:save-conflict-backup',
    async (event, payload: { date?: string; content?: string; label?: string }) => {
      try {
        assertMainWindowSender(event, 'journal-library:save-conflict-backup');
        assertNoExternalWriteLease('journal-library:save-conflict-backup');
        assertNoBackupInFlight();
        const date = resolveTargetJournalDate(payload?.date);
        if (typeof payload?.content !== 'string') {
          throw createJournalLibraryError('INVALID_PATH', 'Invalid conflict backup content');
        }
        if (Buffer.byteLength(payload.content, 'utf8') > MAX_CONFLICT_BACKUP_BYTES) {
          throw createJournalLibraryError('FILE_TOO_LARGE', '冲突备份内容超过 20 MB 上限，无法保存');
        }
        const safeLabel = sanitizeConflictBackupLabel(payload?.label);
        const root = getJournalRoot();
        const backupPath = await createConflictBackup(
          root,
          getJournalMirrorPath(root, date),
          payload.content,
          safeLabel || undefined,
        );
        return { success: true, backupPath };
      } catch (error) {
        return toErrorResult(error, 'Failed to save conflict backup');
      }
    },
  );

  registerHandle('journal-library:get-meta', async (event) => {
    try {
      assertJournalReadSender(event, 'journal-library:get-meta');
      const journals = getMainDB().data.journals || {};
      const canonicalRecords = collectCanonicalJournalRecords(journals);
      const meta = Object.fromEntries(
        [...canonicalRecords.entries()].map(([date, record]) => [
          date,
          { mood: record.entry.mood, starred: record.entry.starred, updatedAt: record.entry.updatedAt },
        ]),
      );
      return { success: true, meta };
    } catch (error) {
      return toErrorResult(error, 'Failed to read journal metadata');
    }
  });

  registerHandle(
    'journal-library:update-meta',
    async (event, payload: { date?: string; mood?: string; starred?: boolean }) => {
      try {
        assertMainWindowSender(event, 'journal-library:update-meta');
        assertNoExternalWriteLease('journal-library:update-meta');
        assertNoBackupInFlight();
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
          throw createJournalLibraryError('INVALID_PATH', '日记元数据参数无效');
        }
        if (payload.starred !== undefined && typeof payload.starred !== 'boolean') {
          throw createJournalLibraryError('INVALID_PATH', '收藏标记必须是布尔值');
        }
        const date = resolveTargetJournalDate(payload?.date);
        const outcome = await runSerializedDBWrite(async () => {
          assertNoExternalWriteLease('journal-library:update-meta');
          assertNoBackupInFlight();
          const db = getMainDB();
          const previousJournals = db.data.journals;
          const previous = findJournalEntryRecord(previousJournals, date)?.entry;
          if (!previous) {
            return null;
          }
          const nowIso = new Date().toISOString();
          const normalizedMood = payload.mood !== undefined
            ? normalizeJournalMood(payload.mood)
            : normalizeJournalMood(previous.mood);
          const next: DailyJournal = {
            ...previous,
            date,
            starred: payload.starred !== undefined ? payload.starred : previous.starred,
            updatedAt: nowIso,
          };
          if (normalizedMood !== undefined) {
            next.mood = normalizedMood;
          } else {
            delete next.mood;
          }
          const updatedJournals: JournalMap = {
            ...omitCanonicalDateKeys(previousJournals, date),
            [date]: next,
          };
          db.data.journals = updatedJournals;
          try {
            await db.write();
          } catch (error) {
            db.data.journals = previousJournals;
            throw error;
          }
          bumpJournalsGenerationSafely();
          notifyJournalsUpdated(updatedJournals);
          syncJournalsFtsSafely(db.data);
          return {
            journal: next,
            updatedAt: nowIso,
          };
        });

        if (!outcome) {
          return { success: false, error: '日记不存在' };
        }

        return { success: true, journal: outcome.journal, updatedAt: outcome.updatedAt };
      } catch (error) {
        return toErrorResult(error, 'Failed to update journal metadata');
      }
    },
  );

  registerHandle('journal-library:search', async (event, query: string, options?: { limit?: number }) => {
    try {
      assertJournalReadSender(event, 'journal-library:search');
      const root = getJournalRoot();
      const results = searchJournalEntries(getMainDB().data.journals || {}, query, options, root);
      return { success: true, results };
    } catch (error) {
      return toErrorResult(error, 'Failed to search journals');
    }
  });

  registerHandle('journal-library:get-root', async (event) => {
    assertJournalReadSender(event, 'journal-library:get-root');
    return ensureJournalRootExists();
  });

  registerHandle('journal-library:open-root', async (event) => {
    try {
      assertMainWindowSender(event, 'journal-library:open-root');
      assertJournalExternalOpenAllowed();
      const root = await ensureJournalRootExists();
      const result = await shell.openPath(root);
      if (result) {
        throw createJournalLibraryError('INVALID_PATH', result);
      }
      return { success: true };
    } catch (error) {
      return toErrorResult(error, 'Failed to open journal root');
    }
  });

  registerHandle('journal-library:open-path', async (event, targetPath: string) => {
    try {
      assertMainWindowSender(event, 'journal-library:open-path');
      assertJournalExternalOpenAllowed();
      const root = await ensureJournalRootExists();
      const safePath = await resolvePathInRoot(targetPath, root);
      const realRoot = await fs.realpath(root);
      const realTarget = await fs.realpath(safePath);
      if (!isPathWithinRoot(realTarget, realRoot)) {
        throw createJournalLibraryError('INVALID_PATH', 'Path is outside journal root');
      }
      const targetStat = await fs.stat(realTarget);
      if (!targetStat.isDirectory() && !(targetStat.isFile() && realTarget.toLowerCase().endsWith('.md'))) {
        throw createJournalLibraryError('INVALID_PATH', '仅支持打开文件夹或 Markdown 日记文件');
      }
      const result = await shell.openPath(realTarget);
      if (result) {
        throw createJournalLibraryError('INVALID_PATH', result);
      }
      return { success: true };
    } catch (error) {
      return toErrorResult(error, 'Failed to open journal path');
    }
  });

  registerHandle('journal-library:reveal', async (event, filePath: string) => {
    try {
      assertMainWindowSender(event, 'journal-library:reveal');
      assertJournalExternalOpenAllowed();
      const root = getJournalRoot();
      const date = await getJournalDateFromPath(filePath, root);
      const entry = getJournalEntryByDate(date);
      const syncOutcome = await ensureMirrorForEntry(root, date, entry);
      const safePath = getJournalMirrorPath(root, date);
      shell.showItemInFolder(safePath);
      return {
        success: true,
        ...(syncOutcome.conflict ? { conflict: syncOutcome.conflict } : {}),
      };
    } catch (error) {
      return toErrorResult(error, 'Failed to reveal journal');
    }
  });
};
