import * as electron from 'electron';
import dayjs from 'dayjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import * as dbModule from './db';
import { broadcastDBUpdated, enqueueMainDBWrite, getMainDB } from './db';
import { createFtsIndexRepository } from './storage/ftsIndexRepository';
import { atomicWriteFileSafe } from './external/atomicFile';
import type { ExternalWriteLeaseGuard } from './external/bridgeContract';
import { assertMainWindowSender } from './ipcSenderGuard';
import { formatLogicalDate, normalizeDayStartHour } from '../src/utils/logicalDate';
import { toAppUserFriendlyError } from '../src/shared/userFacingErrors';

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

type JournalMap = Record<string, DailyJournal>;
type JournalMirrorOptions = {
  showInLibrary?: boolean;
};

type JournalLibraryErrorCode =
  | 'INVALID_DATE'
  | 'INVALID_PATH'
  | 'ENTRY_NOT_FOUND'
  | 'JOURNAL_LIBRARY_UNKNOWN_ERROR';

type JournalLibraryError = Error & { code?: JournalLibraryErrorCode };

const JOURNAL_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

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
    broadcastDBUpdated(null, 'journals', JSON.parse(JSON.stringify(journals)));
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
    createFtsIndexRepository(sqliteDb).syncRecordsFromSnapshot(snapshot);
  } catch (ftsError) {
    console.warn('[journal-library] FTS sync failed after journal write:', ftsError);
  }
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
  // 未设置时保持正式行为（Documents/LifeManager/Journals）。
  const override = process.env.LM_JOURNAL_ROOT?.trim();
  if (override) {
    return override;
  }
  return path.join(app.getPath('documents'), 'LifeManager', 'Journals');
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

const syncJournalMirrorUnlocked = async (
  rootPath: string,
  date: string,
  lifeLog: string,
  options: JournalMirrorOptions = {},
): Promise<string> => {
  const safeLifeLog = typeof lifeLog === 'string' ? lifeLog : '';
  const filePath = getJournalMirrorPath(rootPath, date);
  const trimmedContent = safeLifeLog.trim();
  const keepVisibleWhenEmpty = options.showInLibrary === true;

  if (!trimmedContent && !keepVisibleWhenEmpty) {
    try {
      await fs.unlink(filePath);
    } catch {
      return filePath;
    }

    await pruneEmptyParents(rootPath, date);
    return filePath;
  }

  await atomicWriteFileSafe(filePath, trimmedContent ? safeLifeLog : '');
  return filePath;
};

export const syncJournalMirror = (
  rootPath: string,
  date: string,
  lifeLog: string,
  options: JournalMirrorOptions = {},
): Promise<string> => mirrorQueue(() => syncJournalMirrorUnlocked(rootPath, date, lifeLog, options));

export const drainJournalMirrorQueue = (): Promise<void> =>
  mirrorQueue(async () => undefined);

export const reconcileJournalLibraryMirror = (
  root: string,
  journals: Record<string, DailyJournal>,
): Promise<{ removedFiles: number; writtenFiles: number }> => mirrorQueue(async () => {
  await fs.mkdir(root, { recursive: true });

  const expectedEntries = new Map<string, DailyJournal>();
  for (const [key, entry] of Object.entries(journals || {})) {
    if (!entry || typeof entry !== 'object') continue;
    const rawDate = typeof entry.date === 'string' && entry.date.trim() ? entry.date : key;
    const trimmedDate = rawDate.trim();
    if (!isValidCalendarDate(trimmedDate)) continue;
    if (!hasVisibleJournalEntry(entry)) continue;
    expectedEntries.set(trimmedDate, {
      ...entry,
      date: trimmedDate,
      lifeLog: typeof entry.lifeLog === 'string' ? entry.lifeLog : '',
    });
  }

  let removedFiles = 0;
  let writtenFiles = 0;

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

      for (const dayEntry of dayEntries) {
        if (!dayEntry.isFile()) continue;
        const match = /^(\d{4}-\d{2}-\d{2})\.md$/i.exec(dayEntry.name);
        if (!match) continue;
        const fileDate = match[1];
        const isMisplaced = yearEntry.name !== fileDate.slice(0, 4) || monthEntry.name !== fileDate.slice(0, 7);
        if (!expectedEntries.has(fileDate) || isMisplaced) {
          try {
            await fs.unlink(path.join(monthDir, dayEntry.name));
            removedFiles += 1;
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

  const sortedDates = [...expectedEntries.keys()].sort((left, right) => left.localeCompare(right));
  for (const date of sortedDates) {
    const entry = expectedEntries.get(date)!;
    await syncJournalMirrorUnlocked(root, date, entry.lifeLog, { showInLibrary: entry.showInLibrary });
    writtenFiles += 1;
  }

  return { removedFiles, writtenFiles };
});

const getJournalEntries = (journals: JournalMap) => {
  return Object.values(journals || {})
    .filter((entry): entry is DailyJournal => (
      isJournalVisibleInLibrary(entry)
      && typeof entry.date === 'string'
      && isValidCalendarDate(entry.date.trim())
    ))
    .map((entry) => ({
      ...entry,
      date: entry.date.trim(),
      lifeLog: typeof entry.lifeLog === 'string' ? entry.lifeLog : '',
    }))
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
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) return [];

  const limit = Math.max(1, Math.floor(options?.limit ?? 50));
  const results = getJournalEntries(journals)
    .map((entry) => {
      const { year, month, fileName } = getYearMonthParts(entry.date);
      const normalizedTitle = fileName.toLowerCase();
      const normalizedContent = entry.lifeLog.toLowerCase();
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

const isPathWithinRoot = (targetPath: string, rootPath: string): boolean => {
  const resolvedRoot = path.resolve(rootPath);
  const resolvedTarget = path.resolve(targetPath);
  const relativePath = path.relative(resolvedRoot, resolvedTarget);
  return (
    relativePath === '' ||
    (relativePath !== '..' && !relativePath.startsWith(`..${path.sep}`) && !path.isAbsolute(relativePath))
  );
};

const resolvePathInRoot = (inputPath: string, rootPath: string): string => {
  const resolvedRoot = path.resolve(rootPath);
  const candidate = path.isAbsolute(inputPath)
    ? path.resolve(inputPath)
    : path.resolve(resolvedRoot, inputPath);

  if (!isPathWithinRoot(candidate, resolvedRoot)) {
    throw createJournalLibraryError('INVALID_PATH', 'Path is outside journal root');
  }

  return candidate;
};

const getJournalDateFromPath = (filePath: string, rootPath: string): string => {
  const safePath = resolvePathInRoot(filePath, rootPath);
  const fileName = path.basename(safePath);
  const date = fileName.replace(/\.md$/i, '');
  return normalizeDate(date);
};

const getJournalEntryByDate = (date: string): DailyJournal | undefined => {
  const db = getMainDB();
  return db.data.journals?.[date];
};

const syncLatestJournalMirror = (
  rootPath: string,
  date: string,
  options?: { skipIfBackupInFlight?: boolean },
): Promise<string> => mirrorQueue(async () => {
  if (options?.skipIfBackupInFlight && isBackupOperationInFlightSafe()) {
    return getJournalMirrorPath(rootPath, date);
  }
  await fs.mkdir(rootPath, { recursive: true });
  const latest = getJournalEntryByDate(date);
  const safeLifeLog = typeof latest?.lifeLog === 'string' ? latest.lifeLog : '';
  return syncJournalMirrorUnlocked(rootPath, date, safeLifeLog, {
    showInLibrary: latest?.showInLibrary,
  });
});

const ensureMirrorForEntry = async (rootPath: string, date: string, entry: DailyJournal | undefined) => {
  if (!isJournalVisibleInLibrary(entry)) {
    throw createJournalLibraryError('ENTRY_NOT_FOUND', 'Journal entry not found');
  }
  await syncLatestJournalMirror(rootPath, date);
};

export const setupJournalLibraryHandlers = () => {
  registerHandle('journal-library:read-dir', async () => {
    try {
      const root = getJournalRoot();
      const tree = buildJournalTree(getMainDB().data.journals || {}, root);
      return { success: true, rootPath: root, data: tree, todayDate: resolveLogicalTodayDate() };
    } catch (error) {
      return toErrorResult(error, 'Failed to read journal library');
    }
  });

  registerHandle('journal-library:read-file', async (_event, filePath: string) => {
    try {
      const root = getJournalRoot();
      const date = getJournalDateFromPath(filePath, root);
      const entry = getJournalEntryByDate(date);
      if (!isJournalVisibleInLibrary(entry)) {
        throw createJournalLibraryError('ENTRY_NOT_FOUND', 'Journal entry not found');
      }
      const safeLifeLog = typeof entry.lifeLog === 'string' ? entry.lifeLog : '';
      if (!isBackupOperationInFlightSafe()) {
        try {
          await syncLatestJournalMirror(root, date, { skipIfBackupInFlight: true });
        } catch (mirrorError) {
          console.warn('[journal-library] read-file mirror sync failed:', mirrorError);
        }
      }
      return { success: true, content: safeLifeLog };
    } catch (error) {
      return toErrorResult(error, 'Failed to read journal');
    }
  });

  registerHandle('journal-library:write-file', async (event, filePath: string, content: string) => {
    try {
      assertMainWindowSender(event, 'journal-library:write-file');
      assertNoExternalWriteLease('journal-library:write-file');
      assertNoBackupInFlight();
      const root = getJournalRoot();
      const date = getJournalDateFromPath(filePath, root);
      const showInLibrary = true;
      const nowIso = new Date().toISOString();
      const { updatedJournals, mirrorPromise } = await runSerializedDBWrite(async () => {
        assertNoExternalWriteLease('journal-library:write-file');
        assertNoBackupInFlight();
        const db = getMainDB();
        const previous = db.data.journals?.[date];
        const previousJournals = db.data.journals;
        const nextJournalsMap: JournalMap = {
          ...previousJournals,
          [date]: {
            date,
            lifeLog: content,
            showInLibrary,
            mood: previous?.mood,
            starred: previous?.starred,
            updatedAt: nowIso,
          },
        };
        db.data.journals = nextJournalsMap;
        try {
          await db.write();
        } catch (error) {
          db.data.journals = previousJournals;
          throw error;
        }
        // NOTES-9: 在 DB 锁内顺序入队 mirrorQueue（不阻塞锁释放），并在队列内执行 mkdir 与重读最新主库记录，
        // 避免解锁后未串行化的 mkdir 间隙导致旧版本倒灌覆盖 .md 镜像。
        const queuedMirror = syncLatestJournalMirror(root, date, { skipIfBackupInFlight: true });
        queuedMirror.catch(() => undefined);
        return { updatedJournals: nextJournalsMap, mirrorPromise: queuedMirror };
      });
      notifyJournalsUpdated(updatedJournals);
      syncJournalsFtsSafely(getMainDB().data);
      // 2026-11-12（D3）：主数据落库成功后，镜像文件失败不再作为整体失败上报——
      // 渲染层若收到失败会重试，导致同一段内容重复追加。镜像有自愈机制
      // （读树/搜索均以主数据为准、按需重写），失败仅记录警告。
      try {
        await mirrorPromise;
      } catch (mirrorError) {
        console.warn('[journal-library] journal mirror sync failed:', mirrorError);
      }
      return { success: true, updatedAt: nowIso };
    } catch (error) {
      return toErrorResult(error, 'Failed to write journal');
    }
  });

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
      },
    ) => {
    try {
      assertMainWindowSender(event, 'journal-library:upsert-entry');
      assertNoExternalWriteLease('journal-library:upsert-entry');
      assertNoBackupInFlight();
      const root = getJournalRoot();
      const date = resolveTargetJournalDate(payload?.date);
      const outcome = await runSerializedDBWrite(async () => {
        assertNoExternalWriteLease('journal-library:upsert-entry');
        assertNoBackupInFlight();
        const db = getMainDB();
        const previous = db.data.journals?.[date];
        if (payload?.createIfMissing === true && hasVisibleJournalEntry(previous)) {
          const queuedMirror = syncLatestJournalMirror(root, date, { skipIfBackupInFlight: true });
          queuedMirror.catch(() => undefined);
          return {
            mutated: false as const,
            journal: previous,
            journals: db.data.journals || {},
            mirrorPromise: queuedMirror,
          };
        }

        const showInLibrary = payload.showInLibrary ?? previous?.showInLibrary;
        const nowIso = new Date().toISOString();
        const nextEntry: DailyJournal = {
          date,
          lifeLog: payload.lifeLog,
          showInLibrary,
          mood: payload.mood ?? previous?.mood,
          starred: payload.starred ?? previous?.starred,
          updatedAt: nowIso,
        };
        const previousJournals = db.data.journals;
        const updatedJournals: JournalMap = {
          ...previousJournals,
          [date]: nextEntry,
        };
        db.data.journals = updatedJournals;
        try {
          await db.write();
        } catch (error) {
          db.data.journals = previousJournals;
          throw error;
        }
        const queuedMirror = syncLatestJournalMirror(root, date, { skipIfBackupInFlight: true });
        queuedMirror.catch(() => undefined);
        return {
          mutated: true as const,
          journal: nextEntry,
          journals: updatedJournals,
          mirrorPromise: queuedMirror,
        };
      });

      if (outcome.mutated) {
        notifyJournalsUpdated(outcome.journals);
        syncJournalsFtsSafely(getMainDB().data);
      }
      // 2026-11-12（D3）：镜像失败降级为警告（同 write-file 注释），主数据已落库
      // 即返回成功，避免渲染层把失败当「可重试」而重复追加日记内容。
      let filePath = '';
      try {
        filePath = await outcome.mirrorPromise;
      } catch (mirrorError) {
        console.warn('[journal-library] journal mirror sync failed:', mirrorError);
      }
      return {
        success: true,
        journal: outcome.journal,
        filePath,
        journals: JSON.parse(JSON.stringify(outcome.journals)),
      };
    } catch (error) {
      return toErrorResult(error, 'Failed to save journal entry');
    }
    },
  );

  registerHandle('journal-library:get-meta', async () => {
    try {
      const journals = getMainDB().data.journals || {};
      const meta = Object.fromEntries(
        Object.entries(journals).map(([date, entry]) => [
          date,
          { mood: entry.mood, starred: entry.starred, updatedAt: entry.updatedAt },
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
        const date = resolveTargetJournalDate(payload?.date);
        const outcome = await runSerializedDBWrite(async () => {
          assertNoExternalWriteLease('journal-library:update-meta');
          assertNoBackupInFlight();
          const db = getMainDB();
          const previous = db.data.journals?.[date];
          if (!previous) {
            return null;
          }
          const nowIso = new Date().toISOString();
          const next: DailyJournal = {
            ...previous,
            mood: payload.mood !== undefined ? payload.mood : previous.mood,
            starred: payload.starred !== undefined ? payload.starred : previous.starred,
            updatedAt: nowIso,
          };
          const previousJournals = db.data.journals;
          const updatedJournals: JournalMap = {
            ...previousJournals,
            [date]: next,
          };
          db.data.journals = updatedJournals;
          try {
            await db.write();
          } catch (error) {
            db.data.journals = previousJournals;
            throw error;
          }
          return {
            journal: next,
            journals: updatedJournals,
            updatedAt: nowIso,
          };
        });

        if (!outcome) {
          return { success: false, error: '日记不存在' };
        }

        notifyJournalsUpdated(outcome.journals);
        syncJournalsFtsSafely(getMainDB().data);
        return { success: true, journal: outcome.journal, updatedAt: outcome.updatedAt };
      } catch (error) {
        return toErrorResult(error, 'Failed to update journal metadata');
      }
    },
  );

  registerHandle('journal-library:search', async (_event, query: string, options?: { limit?: number }) => {
    try {
      const root = getJournalRoot();
      const results = searchJournalEntries(getMainDB().data.journals || {}, query, options, root);
      return { success: true, results };
    } catch (error) {
      return toErrorResult(error, 'Failed to search journals');
    }
  });

  registerHandle('journal-library:get-root', async () => {
    return ensureJournalRootExists();
  });

  registerHandle('journal-library:open-root', async (event) => {
    try {
      assertMainWindowSender(event, 'journal-library:open-root');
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
      const root = await ensureJournalRootExists();
      const safePath = resolvePathInRoot(targetPath, root);
      const realRoot = await fs.realpath(root).catch(() => path.resolve(root));
      const realTarget = await fs.realpath(safePath).catch(() => safePath);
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

  registerHandle('journal-library:reveal', async (_event, filePath: string) => {
    try {
      const root = getJournalRoot();
      const date = getJournalDateFromPath(filePath, root);
      const entry = getJournalEntryByDate(date);
      await ensureMirrorForEntry(root, date, entry);
      const safePath = getJournalMirrorPath(root, date);
      shell.showItemInFolder(safePath);
      return { success: true };
    } catch (error) {
      return toErrorResult(error, 'Failed to reveal journal');
    }
  });
};
