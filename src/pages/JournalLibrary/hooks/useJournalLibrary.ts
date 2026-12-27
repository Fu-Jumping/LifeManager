import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { message } from 'antd';
import type { FileNode, JournalMetaEntry, NoteSearchResult } from '../../../global';
import type { DailyJournal } from '../../../types';
import { DB_UPDATED_EVENT } from '../../../services/dbEvents';
import { invalidateRawDbSnapshot } from '../../../services/dbSnapshot';
import { getJournalLibraryAPI } from '../../../services/journalLibrary';
import { readSettingsSnapshot } from '../../../services/settingsSnapshot';
import type { NotesSaveState } from '../../Notes/types';
import { toAppUserFriendlyError } from '../../../shared/userFacingErrors';
import {
  clearRendererDirty,
  markRendererDirty,
  trackInflightRendererFlush,
} from '../../../services/externalAgentLeaseState';
import { formatLogicalDate } from '../../../utils/logicalDate';
import { getBasename, isSamePath, normalizePathKey } from '../../Notes/utils/path';
import {
  findMatchingLeafPath,
  readLastActiveFile,
  writeLastActiveFile,
} from '../../Notes/utils/workspacePreferences';

export interface JournalMirrorConflict {
  kind: 'external-modified' | 'unrecognized-file';
  date?: string;
  filePath: string;
  backupPath?: string;
  detectedAt: string;
}

type NotesNavigationState = {
  stack: string[];
  index: number;
};

type PendingSave = {
  path: string;
  content: string;
};

type OpenTodayResult =
  | { status: 'opened' }
  | { status: 'missing_today' }
  | { status: 'error' };

const SAVE_DEBOUNCE_MS = 320;

const EMPTY_NAVIGATION: NotesNavigationState = {
  stack: [],
  index: -1,
};

const listFilePaths = (nodes: FileNode[]): string[] => {
  return nodes.flatMap((node) => {
    if (node.isLeaf) {
      return [node.key];
    }

    return node.children ? listFilePaths(node.children) : [];
  });
};

const JOURNAL_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const toJournalFileName = (dateStr: string): string => `${dateStr}.md`;

const getJournalDateFromPath = (filePath: string): string => (
  getBasename(filePath).replace(/\.md$/i, '')
);

const getDefaultJournalPath = (tree: FileNode[], todayDate: string): string | null => {
  const filePaths = listFilePaths(tree);
  if (filePaths.length === 0) {
    return null;
  }

  const todayFileName = toJournalFileName(todayDate);
  return filePaths.find((path) => getBasename(path) === todayFileName) ?? filePaths[0];
};

const getTodayJournalPath = (tree: FileNode[], todayDate: string): string | null => {
  const todayFileName = toJournalFileName(todayDate);
  return listFilePaths(tree).find((path) => getBasename(path) === todayFileName) ?? null;
};

const hasPathInTree = (tree: FileNode[], targetPath: string): boolean => {
  return listFilePaths(tree).some((path) => isSamePath(path, targetPath));
};

const parseMetaTimestampMs = (value?: string): number | null => {
  if (typeof value !== 'string' || !value.trim()) {
    return null;
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const normalizeJournalMoodValue = (mood?: string): string | undefined => {
  if (typeof mood !== 'string') {
    return undefined;
  }
  const trimmed = mood.trim();
  return trimmed.length > 0 ? trimmed : undefined;
};

export const useJournalLibrary = () => {
  const api = useMemo(() => getJournalLibraryAPI(), []);

  const [rootPath, setRootPath] = useState('');
  const [fileTree, setFileTree] = useState<FileNode[]>([]);
  const [activeFile, setActiveFile] = useState<string | null>(null);
  const [draftContent, setDraftContent] = useState('');
  const [, setPersistedContent] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [saveState, setSaveState] = useState<NotesSaveState>('idle');
  const [nav, setNav] = useState<NotesNavigationState>(EMPTY_NAVIGATION);
  const [metaByDate, setMetaByDate] = useState<Record<string, JournalMetaEntry>>({});
  const [dayStartHour, setDayStartHour] = useState(0);
  const [serverTodayDate, setServerTodayDate] = useState<string | null>(null);
  const [mirrorConflicts, setMirrorConflicts] = useState<JournalMirrorConflict[]>([]);
  const [lastMirrorConflict, setLastMirrorConflict] = useState<JournalMirrorConflict | null>(null);

  const activeFileRef = useRef<string | null>(null);
  const draftContentRef = useRef('');
  const persistedContentRef = useRef('');
  const navRef = useRef<NotesNavigationState>(EMPTY_NAVIGATION);
  const openRequestIdRef = useRef(0);
  const openingTargetPathRef = useRef<string | null>(null);
  const pendingSwitchTargetRef = useRef<{ requestId: number; path: string } | null>(null);
  const treeLoadSeqRef = useRef(0);
  const externalRefreshSeqRef = useRef(0);
  const saveTimerRef = useRef<number | null>(null);
  const pendingSaveRef = useRef<Map<string, PendingSave>>(new Map());
  const currentWritePromiseRef = useRef<Promise<boolean> | null>(null);
  const currentWriteRef = useRef<PendingSave | null>(null);
  const notifiedConflictKeysRef = useRef<Set<string>>(new Set());
  const openFileRef = useRef<(path: string, pushHistory?: boolean) => Promise<boolean>>(async () => false);
  const dayStartHourRef = useRef(0);
  const dayStartHourLoadedRef = useRef(false);
  const settingsFetchPromiseRef = useRef<Promise<number> | null>(null);
  const serverTodayDateRef = useRef<string | null>(null);
  const lastLogicalDayRef = useRef<string | null>(null);
  const createTodayLockRef = useRef<Promise<boolean> | null>(null);
  const openTodayLockRef = useRef<Promise<OpenTodayResult> | null>(null);

  const metaByDateRef = useRef<Record<string, JournalMetaEntry>>({});
  const lastConfirmedMetaByDateRef = useRef<Record<string, JournalMetaEntry>>({});
  const metaRevisionByDateRef = useRef<Map<string, number>>(new Map());
  const confirmedLocalMetaGenByDateRef = useRef<Map<string, number>>(new Map());
  const metaFieldRevisionRef = useRef<Map<string, number>>(new Map());
  const inFlightMetaCountRef = useRef<Map<string, number>>(new Map());
  const metaQueueByDateRef = useRef<Map<string, Promise<boolean>>>(new Map());
  const metaFetchSeqRef = useRef(0);

  const syncMetaByDate = useCallback(
    (
      updater:
        | Record<string, JournalMetaEntry>
        | ((prev: Record<string, JournalMetaEntry>) => Record<string, JournalMetaEntry>),
    ) => {
      const next = typeof updater === 'function' ? updater(metaByDateRef.current) : updater;
      metaByDateRef.current = next;
      setMetaByDate(next);
    },
    [],
  );

  const ensureDayStartHour = useCallback(async (): Promise<number> => {
    if (dayStartHourLoadedRef.current) {
      return dayStartHourRef.current;
    }
    if (settingsFetchPromiseRef.current) {
      return settingsFetchPromiseRef.current;
    }
    const promise = readSettingsSnapshot()
      .then((settings) => {
        const nextHour = settings?.schedule?.dayStartHour ?? 0;
        const nextLogicalToday = formatLogicalDate(new Date(), nextHour);
        dayStartHourRef.current = nextHour;
        dayStartHourLoadedRef.current = true;
        lastLogicalDayRef.current ??= nextLogicalToday;
        if (serverTodayDateRef.current && serverTodayDateRef.current !== nextLogicalToday) {
          serverTodayDateRef.current = null;
          setServerTodayDate(null);
        }
        setDayStartHour(nextHour);
        return nextHour;
      })
      .catch(() => dayStartHourRef.current)
      .finally(() => {
        settingsFetchPromiseRef.current = null;
      });
    settingsFetchPromiseRef.current = promise;
    return promise;
  }, []);

  const resolveCurrentTodayDate = useCallback(async (): Promise<string> => {
    const resolvedHour = await ensureDayStartHour();
    const localLogicalToday = formatLogicalDate(new Date(), resolvedHour);
    if (serverTodayDateRef.current && serverTodayDateRef.current !== localLogicalToday) {
      serverTodayDateRef.current = null;
      setServerTodayDate(null);
    }
    lastLogicalDayRef.current = localLogicalToday;
    if (serverTodayDateRef.current) {
      return serverTodayDateRef.current;
    }
    return localLogicalToday;
  }, [ensureDayStartHour]);

  const syncActiveFile = useCallback((nextActiveFile: string | null) => {
    activeFileRef.current = nextActiveFile;
    setActiveFile(nextActiveFile);
  }, []);

  const syncDraftContent = useCallback((content: string) => {
    draftContentRef.current = content;
    setDraftContent(content);
  }, []);

  const syncPersistedContent = useCallback((content: string) => {
    persistedContentRef.current = content;
    setPersistedContent(content);
  }, []);

  const clearActiveSelection = useCallback(() => {
    if (
      pendingSwitchTargetRef.current
      && pendingSwitchTargetRef.current.requestId === openRequestIdRef.current
    ) {
      pendingSwitchTargetRef.current = null;
    }
    syncActiveFile(null);
    syncDraftContent('');
    syncPersistedContent('');
    setSaveState('idle');
  }, [syncActiveFile, syncDraftContent, syncPersistedContent]);

  const updateNavigation = useCallback(
    (updater: NotesNavigationState | ((prev: NotesNavigationState) => NotesNavigationState)) => {
      setNav((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        navRef.current = next;
        return next;
      });
    },
    [],
  );

  const clearSaveTimer = useCallback(() => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
  }, []);

  const recordMirrorConflict = useCallback((conflict: JournalMirrorConflict | undefined) => {
    if (!conflict || typeof conflict !== 'object' || !conflict.filePath) {
      return;
    }
    setLastMirrorConflict(conflict);
    const dedupeKey = `${conflict.kind}:${conflict.filePath}:${conflict.backupPath ?? conflict.detectedAt}`;
    if (notifiedConflictKeysRef.current.has(dedupeKey)) {
      return;
    }
    notifiedConflictKeysRef.current.add(dedupeKey);
    const backupName = conflict.backupPath ? getBasename(conflict.backupPath) : null;
    message.warning({
      content: backupName
        ? `检测到外部修改了日记文件，已备份为 ${backupName}，当前以应用内记录为准。`
        : '检测到外部修改了日记文件，当前仍以应用内记录为准。',
      key: 'journal-mirror-external-conflict',
      duration: 5,
    });
  }, []);

  const syncUnrecognizedConflicts = useCallback((conflicts: JournalMirrorConflict[] | undefined) => {
    if (!Array.isArray(conflicts)) {
      return;
    }
    setMirrorConflicts(conflicts);
    if (conflicts.length === 0) {
      return;
    }
    const batchKey = conflicts
      .map((item) => `${item.filePath}:${item.detectedAt}`)
      .sort()
      .join('|');
    if (notifiedConflictKeysRef.current.has(`unrecognized:${batchKey}`)) {
      return;
    }
    notifiedConflictKeysRef.current.add(`unrecognized:${batchKey}`);
    message.warning({
      content: `检测到日记文件夹中有 ${conflicts.length} 个未受管 .md 文件，已保持原样未删除（应用仅以内置记录为准）。`,
      key: 'journal-mirror-unrecognized-conflict',
      duration: 5,
    });
  }, []);

  const dismissMirrorConflict = useCallback(() => {
    setLastMirrorConflict(null);
    setMirrorConflicts([]);
  }, []);

  const syncTreeState = useCallback(async () => {
    const seq = ++treeLoadSeqRef.current;
    const result = await api.readDir();
    if (seq !== treeLoadSeqRef.current) {
      return null;
    }
    if (!result.success) {
      message.error(toAppUserFriendlyError(result.error, '加载日记库失败'));
      return null;
    }

    const conflicts = (result as { conflicts?: JournalMirrorConflict[] }).conflicts;
    if (Array.isArray(conflicts)) {
      syncUnrecognizedConflicts(conflicts);
    }

    if (typeof result.todayDate === 'string' && JOURNAL_DATE_RE.test(result.todayDate)) {
      serverTodayDateRef.current = result.todayDate;
      setServerTodayDate(result.todayDate);
    } else {
      serverTodayDateRef.current = null;
      setServerTodayDate(null);
    }

    const nextTree = result.data || [];
    setFileTree(nextTree);
    setRootPath(result.rootPath || '');
    return nextTree;
  }, [api, syncUnrecognizedConflicts]);

  const refreshMeta = useCallback(async () => {
    if (!api.getMeta) {
      return;
    }

    const fetchSeq = ++metaFetchSeqRef.current;
    const startedRevisions = new Map(metaRevisionByDateRef.current);

    try {
      const result = await api.getMeta();
      if (!result?.success || !result.meta) {
        return;
      }
      if (fetchSeq !== metaFetchSeqRef.current) {
        return;
      }

      const incomingMeta: Record<string, JournalMetaEntry> = {};
      for (const [date, entry] of Object.entries(result.meta)) {
        if (!entry || typeof entry !== 'object') continue;
        incomingMeta[date] = {
          ...entry,
          mood: normalizeJournalMoodValue(entry.mood),
        };
      }

      const isEntryStaleOrGuarded = (date: string, incomingEntry: JournalMetaEntry): boolean => {
        const rev = metaRevisionByDateRef.current.get(date) ?? 0;
        const startedRev = startedRevisions.get(date) ?? 0;
        const inFlight = (inFlightMetaCountRef.current.get(date) ?? 0) > 0;
        if (rev !== startedRev || inFlight) {
          return true;
        }
        const confirmedMs = parseMetaTimestampMs(lastConfirmedMetaByDateRef.current[date]?.updatedAt);
        const incomingMs = parseMetaTimestampMs(incomingEntry.updatedAt);
        return confirmedMs !== null && incomingMs !== null && incomingMs < confirmedMs;
      };

      syncMetaByDate((previous) => {
        const next: Record<string, JournalMetaEntry> = { ...incomingMeta };
        const candidateDates = new Set([
          ...Object.keys(incomingMeta),
          ...Array.from(metaRevisionByDateRef.current.keys()),
        ]);
        for (const date of candidateDates) {
          const incomingEntry = incomingMeta[date];
          if (!incomingEntry) {
            const rev = metaRevisionByDateRef.current.get(date) ?? 0;
            const startedRev = startedRevisions.get(date) ?? 0;
            const inFlight = (inFlightMetaCountRef.current.get(date) ?? 0) > 0;
            if ((rev !== startedRev || inFlight) && previous[date]) {
              next[date] = previous[date];
            }
            continue;
          }
          if (isEntryStaleOrGuarded(date, incomingEntry) && previous[date]) {
            next[date] = previous[date];
          }
        }
        return next;
      });

      const nextConfirmed: Record<string, JournalMetaEntry> = { ...incomingMeta };
      const confirmedDates = new Set([
        ...Object.keys(incomingMeta),
        ...Array.from(metaRevisionByDateRef.current.keys()),
      ]);
      for (const date of confirmedDates) {
        const incomingEntry = incomingMeta[date];
        if (!incomingEntry) {
          const rev = metaRevisionByDateRef.current.get(date) ?? 0;
          const startedRev = startedRevisions.get(date) ?? 0;
          const inFlight = (inFlightMetaCountRef.current.get(date) ?? 0) > 0;
          if ((rev !== startedRev || inFlight) && lastConfirmedMetaByDateRef.current[date]) {
            nextConfirmed[date] = lastConfirmedMetaByDateRef.current[date];
          }
          continue;
        }
        if (isEntryStaleOrGuarded(date, incomingEntry) && lastConfirmedMetaByDateRef.current[date]) {
          nextConfirmed[date] = lastConfirmedMetaByDateRef.current[date];
        }
      }
      lastConfirmedMetaByDateRef.current = nextConfirmed;
    } catch {
      // Ignore transient meta load failures
    }
  }, [api, syncMetaByDate]);

  const applyIncomingJournalsMeta = useCallback(
    (incomingJournals: Record<string, DailyJournal>) => {
      const nextMetaFromEvent: Record<string, JournalMetaEntry> = {};
      for (const [dateKey, entry] of Object.entries(incomingJournals)) {
        if (!entry || typeof entry !== 'object') {
          continue;
        }
        const normalizedDate = typeof entry.date === 'string' && entry.date.trim() ? entry.date.trim() : dateKey;
        nextMetaFromEvent[normalizedDate] = {
          mood: normalizeJournalMoodValue(entry.mood),
          starred: entry.starred,
          updatedAt: entry.updatedAt,
        };
      }

      const shouldRejectIncomingEntry = (
        date: string,
        incomingEntry: JournalMetaEntry,
        fallbackEntry?: JournalMetaEntry,
      ): boolean => {
        if ((inFlightMetaCountRef.current.get(date) ?? 0) > 0) {
          return true;
        }
        const localEditGen = confirmedLocalMetaGenByDateRef.current.get(date) ?? 0;
        const confirmedMs = parseMetaTimestampMs(
          lastConfirmedMetaByDateRef.current[date]?.updatedAt ?? fallbackEntry?.updatedAt,
        );
        const incomingMs = parseMetaTimestampMs(incomingEntry.updatedAt);

        if (localEditGen > 0) {
          if (incomingMs === null) {
            return true;
          }
          if (confirmedMs !== null && incomingMs <= confirmedMs) {
            return true;
          }
          return false;
        }

        return confirmedMs !== null && incomingMs !== null && incomingMs < confirmedMs;
      };

      syncMetaByDate((previous) => {
        const next: Record<string, JournalMetaEntry> = { ...nextMetaFromEvent };
        for (const [date, incomingEntry] of Object.entries(nextMetaFromEvent)) {
          if (shouldRejectIncomingEntry(date, incomingEntry, previous[date]) && previous[date]) {
            next[date] = previous[date];
          }
        }
        for (const [date, inFlightCount] of inFlightMetaCountRef.current.entries()) {
          if (inFlightCount > 0 && previous[date]) {
            next[date] = previous[date];
          }
        }
        return next;
      });

      const nextConfirmed: Record<string, JournalMetaEntry> = { ...nextMetaFromEvent };
      for (const [date, incomingEntry] of Object.entries(nextMetaFromEvent)) {
        const existingConfirmed = lastConfirmedMetaByDateRef.current[date];
        if (shouldRejectIncomingEntry(date, incomingEntry, existingConfirmed) && existingConfirmed) {
          nextConfirmed[date] = existingConfirmed;
        }
      }
      for (const [date, inFlightCount] of inFlightMetaCountRef.current.entries()) {
        if (inFlightCount > 0 && lastConfirmedMetaByDateRef.current[date]) {
          nextConfirmed[date] = lastConfirmedMetaByDateRef.current[date];
        }
      }
      lastConfirmedMetaByDateRef.current = nextConfirmed;
    },
    [syncMetaByDate],
  );

  const flushPendingSave = useCallback(
    async (_reason: string = 'manual') => {
      clearSaveTimer();

      while (currentWritePromiseRef.current) {
        const writeSucceeded = await currentWritePromiseRef.current;
        if (!writeSucceeded) {
          return false;
        }
      }

      while (pendingSaveRef.current.size > 0) {
        const nextEntry = pendingSaveRef.current.entries().next().value as [string, PendingSave] | undefined;
        if (!nextEntry) {
          break;
        }
        const [pathKey, nextSave] = nextEntry;
        clearSaveTimer();
        pendingSaveRef.current.delete(pathKey);
        currentWriteRef.current = nextSave;
        setSaveState('saving');

        const writePromise = api
          .writeFile(nextSave.path, nextSave.content)
          .then((result) => {
            if (!result.success) {
              const isLeaseBlocked =
                result.code === 'EXTERNAL_WRITE_LEASE_ACTIVE'
                || String(result.error || '').includes('EXTERNAL_WRITE_LEASE_ACTIVE');
              // T10-02: 写锁拦截或写盘失败时均保留待存草稿，防止切换文件或解锁后丢失编辑内容。
              if (!pendingSaveRef.current.has(pathKey)) {
                pendingSaveRef.current.set(pathKey, nextSave);
              }
              if (isLeaseBlocked) {
                markRendererDirty('journal-library-editor', '日记库');
              }
              setSaveState('error');
              if (isLeaseBlocked) {
                message.warning(
                  toAppUserFriendlyError(
                    result.error,
                    '当前处于只读观战模式，未保存日记已保留，请等待外部整理完成后再试',
                  ),
                );
              } else {
                message.error(toAppUserFriendlyError(result.error, '保存日记失败'));
              }
              return false;
            }

            const writeConflict = (result as { conflict?: JournalMirrorConflict }).conflict;
            if (writeConflict) {
              recordMirrorConflict(writeConflict);
            }

            if (activeFileRef.current && isSamePath(activeFileRef.current, nextSave.path)) {
              syncPersistedContent(nextSave.content);
              const hasNewerPending = pendingSaveRef.current.has(pathKey);
              const stillDirty = hasNewerPending || draftContentRef.current !== nextSave.content;
              setSaveState(stillDirty ? 'dirty' : 'idle');
              if (!stillDirty && pendingSaveRef.current.size === 0) {
                clearRendererDirty('journal-library-editor');
              }
            } else if (pendingSaveRef.current.size === 0) {
              setSaveState('idle');
              clearRendererDirty('journal-library-editor');
            }

            invalidateRawDbSnapshot();
            if (result.updatedAt) {
              const savedDate = getJournalDateFromPath(nextSave.path);
              metaRevisionByDateRef.current.set(
                savedDate,
                (metaRevisionByDateRef.current.get(savedDate) ?? 0) + 1,
              );
              lastConfirmedMetaByDateRef.current = {
                ...lastConfirmedMetaByDateRef.current,
                [savedDate]: {
                  ...lastConfirmedMetaByDateRef.current[savedDate],
                  updatedAt: result.updatedAt,
                },
              };
              syncMetaByDate((previous) => ({
                ...previous,
                [savedDate]: {
                  ...previous[savedDate],
                  updatedAt: result.updatedAt,
                },
              }));
            }

            return true;
          })
          .catch((error: unknown) => {
            if (!pendingSaveRef.current.has(pathKey)) {
              pendingSaveRef.current.set(pathKey, nextSave);
            }
            setSaveState('error');
            message.error(toAppUserFriendlyError(error, '保存日记失败'));
            return false;
          })
          .finally(() => {
            currentWritePromiseRef.current = null;
            currentWriteRef.current = null;
          });

        currentWritePromiseRef.current = writePromise;
        const writeSucceeded = await writePromise;
        if (!writeSucceeded) {
          return false;
        }

        const nextTree = await syncTreeState();
        if (!nextTree) {
          continue;
        }

        const currentPath = activeFileRef.current;
        if (currentPath && !hasPathInTree(nextTree, currentPath)) {
          clearActiveSelection();
          const fallbackToday = serverTodayDateRef.current ?? formatLogicalDate(new Date(), dayStartHourRef.current);
          const fallbackPath = getDefaultJournalPath(nextTree, fallbackToday);
          if (fallbackPath) {
            await openFileRef.current(fallbackPath);
          } else {
            writeLastActiveFile('journals', null);
          }
        }
      }

      if (draftContentRef.current === persistedContentRef.current && pendingSaveRef.current.size === 0) {
        setSaveState('idle');
        clearRendererDirty('journal-library-editor');
      }

      return true;
    },
    [api, clearActiveSelection, clearSaveTimer, recordMirrorConflict, syncMetaByDate, syncPersistedContent, syncTreeState],
  );

  const openFile = useCallback(
    async (path: string, pushHistory = true) => {
      const pathKey = normalizePathKey(path);
      const switchingFiles = !activeFileRef.current || !isSamePath(activeFileRef.current, path);
      if (!switchingFiles) {
        const hasQueuedSave =
          pendingSaveRef.current.has(pathKey) ||
          (currentWriteRef.current !== null && isSamePath(currentWriteRef.current.path, path));
        const isDirty = hasQueuedSave || draftContentRef.current !== persistedContentRef.current;
        if (isDirty) {
          return false;
        }
      }

      const requestId = openRequestIdRef.current + 1;
      openRequestIdRef.current = requestId;
      // T10-03 / AUD-163: 冲洗旧日记与读取新日记期间均保持 openingTargetPathRef 为 null，
      // 避免等待落盘或读取期间用户在当前日记的新输入被 updateDraft 静默丢弃。
      openingTargetPathRef.current = null;
      pendingSwitchTargetRef.current = { requestId, path };

      try {
        if (switchingFiles) {
          const flushed = await flushPendingSave('open-file');
          if (requestId !== openRequestIdRef.current) {
            return false;
          }
          if (!flushed) {
            return false;
          }
        }

        const pathBeforeRead = activeFileRef.current;
        const draftBeforeRead = draftContentRef.current;
        const targetPath =
          pendingSwitchTargetRef.current?.requestId === requestId
            ? pendingSwitchTargetRef.current.path
            : path;
        const result = await api.readFile(targetPath);
      if (requestId !== openRequestIdRef.current) {
        return false;
      }
        if (requestId !== openRequestIdRef.current) {
          return false;
        }

        if (!result || !result.success || typeof result.content !== 'string') {
          message.error(toAppUserFriendlyError(result?.error, '读取日记失败'));
          return false;
        }

        const preFlushResolvedPath =
          pendingSwitchTargetRef.current?.requestId === requestId
            ? pendingSwitchTargetRef.current.path
            : targetPath;
        const hasNewDraftEditDuringRead = Boolean(
          pathBeforeRead
          && activeFileRef.current
          && isSamePath(activeFileRef.current, pathBeforeRead)
          && draftContentRef.current !== draftBeforeRead,
        );
        const hasPendingSaveDuringRead =
          pendingSaveRef.current.size > 0 || currentWritePromiseRef.current !== null;
        if (hasNewDraftEditDuringRead || hasPendingSaveDuringRead) {
          const wasSameFile = Boolean(
            activeFileRef.current && isSamePath(activeFileRef.current, preFlushResolvedPath),
          );
          const draftBeforePostReadFlush = draftContentRef.current;
          const flushedPostRead = await flushPendingSave('open-file-post-read');
          if (requestId !== openRequestIdRef.current || !flushedPostRead) {
            return false;
          }
          if (
            draftContentRef.current !== draftBeforePostReadFlush
            || pendingSaveRef.current.size > 0
            || currentWritePromiseRef.current !== null
            || (
              activeFileRef.current
              && isSamePath(activeFileRef.current, pathBeforeRead ?? activeFileRef.current)
              && draftContentRef.current !== persistedContentRef.current
            )
          ) {
            return false;
          }
          if (wasSameFile) {
            return true;
          }
        }

        const resolvedPath =
          pendingSwitchTargetRef.current?.requestId === requestId
            ? pendingSwitchTargetRef.current.path
            : preFlushResolvedPath;
        const resolvedPathKey = normalizePathKey(resolvedPath);

        const readConflict = (result as { conflict?: JournalMirrorConflict }).conflict;
        if (readConflict) {
          recordMirrorConflict(readConflict);
        }

        syncActiveFile(resolvedPath);
        syncDraftContent(result.content);
        syncPersistedContent(result.content);
        const hasPending = pendingSaveRef.current.has(resolvedPathKey);
        setSaveState(hasPending ? 'dirty' : 'idle');
        if (!hasPending && pendingSaveRef.current.size === 0) {
          clearRendererDirty('journal-library-editor');
        }
        writeLastActiveFile('journals', resolvedPath);

        if (pushHistory) {
          updateNavigation((prev) => {
            const prefix = prev.stack.slice(0, prev.index + 1);
            const lastPath = prefix[prefix.length - 1];
            if (lastPath && isSamePath(lastPath, resolvedPath)) {
              return prev;
            }

            const stack = [...prefix, resolvedPath];
            return { stack, index: stack.length - 1 };
          });
        }

        return true;
      } catch (error) {
        if (requestId !== openRequestIdRef.current) {
          return false;
        }
        message.error(toAppUserFriendlyError(error, '读取日记失败'));
        return false;
      } finally {
        if (pendingSwitchTargetRef.current?.requestId === requestId) {
          pendingSwitchTargetRef.current = null;
        }
        if (requestId === openRequestIdRef.current) {
          openingTargetPathRef.current = null;
        }
      }
    },
    [api, flushPendingSave, recordMirrorConflict, syncActiveFile, syncDraftContent, syncPersistedContent, updateNavigation],
  );

  openFileRef.current = openFile;

  const loadTree = useCallback(async () => {
    const openSeqAtStart = openRequestIdRef.current;
    setIsLoading(true);

    try {
      const [nextTree] = await Promise.all([
        syncTreeState(),
        refreshMeta(),
        ensureDayStartHour(),
      ]);
      if (!nextTree) {
        return false;
      }

      const currentPath = activeFileRef.current;
      if (currentPath && hasPathInTree(nextTree, currentPath)) {
        return true;
      }

      if (!currentPath) {
        if (
          openSeqAtStart !== openRequestIdRef.current
          || openingTargetPathRef.current
          || pendingSwitchTargetRef.current
        ) {
          return true;
        }
        const remembered = readLastActiveFile('journals');
        const matched = findMatchingLeafPath(nextTree, remembered);
        if (matched) {
          await openFileRef.current(matched, true);
        }
        return true;
      }

      clearActiveSelection();
      const fallbackToday = serverTodayDateRef.current ?? formatLogicalDate(new Date(), dayStartHourRef.current);
      const fallbackPath = getDefaultJournalPath(nextTree, fallbackToday);
      if (fallbackPath) {
        await openFileRef.current(fallbackPath);
      }

      return true;
    } finally {
      setIsLoading(false);
    }
  }, [clearActiveSelection, ensureDayStartHour, refreshMeta, syncTreeState]);

  const scheduleSave = useCallback(
    (path: string, content: string) => {
      pendingSaveRef.current.set(normalizePathKey(path), { path, content });
      markRendererDirty('journal-library-editor', '日记库');
      clearSaveTimer();
      saveTimerRef.current = window.setTimeout(() => {
        void flushPendingSave('debounce');
      }, SAVE_DEBOUNCE_MS);
    },
    [clearSaveTimer, flushPendingSave],
  );

  const updateDraft = useCallback(
    (path: string, content: string): boolean => {
      if (openingTargetPathRef.current && !isSamePath(openingTargetPathRef.current, path)) {
        return false;
      }
      if (!activeFileRef.current || !isSamePath(activeFileRef.current, path)) {
        return false;
      }

      syncDraftContent(content);

      const pathKey = normalizePathKey(path);
      const activeWriteMatches = Boolean(
        currentWriteRef.current && isSamePath(currentWriteRef.current.path, path),
      );
      if (
        content === persistedContentRef.current &&
        (!activeWriteMatches || content === currentWriteRef.current?.content)
      ) {
        pendingSaveRef.current.delete(pathKey);
        if (pendingSaveRef.current.size === 0) {
          clearSaveTimer();
          setSaveState(activeWriteMatches ? 'saving' : 'idle');
          clearRendererDirty('journal-library-editor');
        }
        return true;
      }

      setSaveState('dirty');
      markRendererDirty('journal-library-editor', '日记库');
      scheduleSave(path, content);
      return true;
    },
    [clearSaveTimer, scheduleSave, syncDraftContent],
  );

  const search = useCallback(
    async (query: string, options?: { limit?: number }): Promise<NoteSearchResult[]> => {
      const result = await api.search(query, options);
      if (!result.success) {
        throw new Error(result.error || '搜索日记失败');
      }

      return result.results || [];
    },
    [api],
  );

  const openToday = useCallback(async (): Promise<OpenTodayResult> => {
    if (openTodayLockRef.current) {
      return openTodayLockRef.current;
    }

    const task = (async (): Promise<OpenTodayResult> => {
      const [latestTree] = await Promise.all([syncTreeState(), ensureDayStartHour()]);
      if (!latestTree) {
        return { status: 'error' };
      }

      const currentTodayDate = serverTodayDateRef.current ?? formatLogicalDate(new Date(), dayStartHourRef.current);
      const target = getTodayJournalPath(latestTree, currentTodayDate);
      if (!target) {
        return { status: 'missing_today' };
      }

      const opened = await openFileRef.current(target);
      return opened ? { status: 'opened' } : { status: 'error' };
    })().finally(() => {
      openTodayLockRef.current = null;
    });

    openTodayLockRef.current = task;
    return task;
  }, [ensureDayStartHour, syncTreeState]);

  const createTodayJournal = useCallback(
    async (seedContent: string): Promise<boolean> => {
      if (createTodayLockRef.current) {
        return createTodayLockRef.current;
      }

      const task = (async (): Promise<boolean> => {
        const targetTodayDate = await resolveCurrentTodayDate();
        const result = await api.upsertEntry({
          date: targetTodayDate,
          lifeLog: seedContent,
          showInLibrary: true,
          createIfMissing: true,
        });

        if (!result.success) {
          message.error(toAppUserFriendlyError(result.error, '创建今日日记失败'));
          return false;
        }

        const upsertConflict = (result as { conflict?: JournalMirrorConflict }).conflict;
        if (upsertConflict) {
          recordMirrorConflict(upsertConflict);
        }

        invalidateRawDbSnapshot();
        if (result.journal?.date) {
          const entryDate = result.journal.date;
          metaRevisionByDateRef.current.set(
            entryDate,
            (metaRevisionByDateRef.current.get(entryDate) ?? 0) + 1,
          );
          const nextEntryMeta: JournalMetaEntry = {
            ...lastConfirmedMetaByDateRef.current[entryDate],
            ...(result.journal.mood !== undefined ? { mood: result.journal.mood } : {}),
            ...(result.journal.starred !== undefined ? { starred: result.journal.starred } : {}),
            ...(result.journal.updatedAt !== undefined ? { updatedAt: result.journal.updatedAt } : {}),
          };
          lastConfirmedMetaByDateRef.current = {
            ...lastConfirmedMetaByDateRef.current,
            [entryDate]: nextEntryMeta,
          };
          syncMetaByDate((previous) => ({
            ...previous,
            [entryDate]: {
              ...previous[entryDate],
              ...nextEntryMeta,
            },
          }));
        }

        const latestTree = await syncTreeState();
        if (!latestTree) {
          return false;
        }

        const resolvedTodayDate = serverTodayDateRef.current ?? targetTodayDate;
        const targetPath = result.filePath || getTodayJournalPath(latestTree, resolvedTodayDate);
        if (!targetPath) {
          message.error('未找到今日日记文件');
          return false;
        }

        return openFileRef.current(targetPath);
      })().finally(() => {
        createTodayLockRef.current = null;
      });

      createTodayLockRef.current = task;
      return task;
    },
    [api, recordMirrorConflict, resolveCurrentTodayDate, syncMetaByDate, syncTreeState],
  );

  const canBack = nav.index > 0;
  const canForward = nav.index >= 0 && nav.index < nav.stack.length - 1;

  const back = useCallback(async () => {
    const currentNav = navRef.current;
    if (currentNav.index <= 0) {
      return;
    }

    const nextIndex = currentNav.index - 1;
    const path = currentNav.stack[nextIndex];
    if (!path) {
      return;
    }

    const opened = await openFileRef.current(path, false);
    if (opened) {
      updateNavigation({ stack: currentNav.stack, index: nextIndex });
    }
  }, [updateNavigation]);

  const forward = useCallback(async () => {
    const currentNav = navRef.current;
    if (currentNav.index >= currentNav.stack.length - 1) {
      return;
    }

    const nextIndex = currentNav.index + 1;
    const path = currentNav.stack[nextIndex];
    if (!path) {
      return;
    }

    const opened = await openFileRef.current(path, false);
    if (opened) {
      updateNavigation({ stack: currentNav.stack, index: nextIndex });
    }
  }, [updateNavigation]);

  useEffect(() => {
    void loadTree();
  }, [loadTree]);

  useEffect(() => {
    const handleDbUpdated = (event: Event) => {
      const detail = (event as CustomEvent<{ key?: string; value?: unknown } | undefined>).detail;
      const key = detail?.key;

      if (key === 'settings') {
        serverTodayDateRef.current = null;
        setServerTodayDate(null);
        const nextHour = (detail?.value as { schedule?: { dayStartHour?: number } } | undefined)?.schedule?.dayStartHour;
        if (typeof nextHour === 'number') {
          dayStartHourRef.current = nextHour;
          dayStartHourLoadedRef.current = true;
          lastLogicalDayRef.current = formatLogicalDate(new Date(), nextHour);
          setDayStartHour(nextHour);
        } else {
          dayStartHourLoadedRef.current = false;
          void ensureDayStartHour();
        }
        void syncTreeState();
        return;
      }

      if (key && key !== 'journals' && key !== 'all') {
        return;
      }

      if (!key || key === 'all') {
        serverTodayDateRef.current = null;
        setServerTodayDate(null);
        dayStartHourLoadedRef.current = false;
        void ensureDayStartHour();
      }

      const incomingJournals =
        key === 'journals' && detail?.value && typeof detail.value === 'object' && !Array.isArray(detail.value)
          ? (detail.value as Record<string, DailyJournal>)
          : null;

      void (async () => {
        try {
          const refreshSeq = ++externalRefreshSeqRef.current;

        if (incomingJournals) {
          applyIncomingJournalsMeta(incomingJournals);
        } else {
          void refreshMeta();
        }

        const nextTree = await syncTreeState();
        if (!nextTree || refreshSeq !== externalRefreshSeqRef.current) {
          return;
        }

        const currentPath = activeFileRef.current;
        if (!currentPath) {
          return;
        }

        const isClean =
          draftContentRef.current === persistedContentRef.current &&
          pendingSaveRef.current.size === 0 &&
          !currentWritePromiseRef.current;

        if (!isClean) {
          return;
        }

        if (!hasPathInTree(nextTree, currentPath)) {
          clearActiveSelection();
          const fallbackToday = serverTodayDateRef.current ?? formatLogicalDate(new Date(), dayStartHourRef.current);
          const fallbackPath = getDefaultJournalPath(nextTree, fallbackToday);
          if (fallbackPath) {
            await openFileRef.current(fallbackPath);
          } else {
            writeLastActiveFile('journals', null);
          }
          return;
        }

        const currentDate = getJournalDateFromPath(currentPath);
        const incomingEntry = incomingJournals?.[currentDate];
        if (incomingEntry && typeof incomingEntry.lifeLog === 'string') {
          const incomingMs = parseMetaTimestampMs(incomingEntry.updatedAt);
          const confirmedMs = parseMetaTimestampMs(lastConfirmedMetaByDateRef.current[currentDate]?.updatedAt);
          const isStaleLifeLog = confirmedMs !== null && incomingMs !== null && incomingMs < confirmedMs;
          if (
            !isStaleLifeLog &&
            activeFileRef.current &&
            isSamePath(activeFileRef.current, currentPath) &&
            draftContentRef.current === persistedContentRef.current &&
            pendingSaveRef.current.size === 0 &&
            !currentWritePromiseRef.current
          ) {
            if (incomingEntry.lifeLog !== persistedContentRef.current) {
              syncDraftContent(incomingEntry.lifeLog);
              syncPersistedContent(incomingEntry.lifeLog);
            }
            setSaveState('idle');
          }
          return;
        }

        const openSeqBefore = openRequestIdRef.current;
        const fileResult = await api.readFile(currentPath);
        if (
          openRequestIdRef.current !== openSeqBefore ||
          refreshSeq !== externalRefreshSeqRef.current ||
          !activeFileRef.current ||
          !isSamePath(activeFileRef.current, currentPath)
        ) {
          return;
        }

        const stillClean =
          draftContentRef.current === persistedContentRef.current &&
          pendingSaveRef.current.size === 0 &&
          !currentWritePromiseRef.current;
        if (!stillClean || !fileResult?.success || typeof fileResult.content !== 'string') {
          return;
        }

          if (fileResult.content !== persistedContentRef.current) {
            syncDraftContent(fileResult.content);
            syncPersistedContent(fileResult.content);
          }
          setSaveState('idle');
        } catch (error) {
          console.error('Failed to sync external journal update:', error);
        }
      })();
    };

    window.addEventListener(DB_UPDATED_EVENT, handleDbUpdated as EventListener);
    const unsubscribeChanged = api.onChanged?.(() => {
      void (async () => {
        try {
          const refreshSeq = ++externalRefreshSeqRef.current;
          void refreshMeta();
          const nextTree = await syncTreeState();
          if (!nextTree || refreshSeq !== externalRefreshSeqRef.current) {
            return;
          }
          const currentPath = activeFileRef.current;
          const isClean =
            draftContentRef.current === persistedContentRef.current
            && pendingSaveRef.current.size === 0
            && !currentWritePromiseRef.current;
          if (!currentPath || !isClean) return;
          if (!hasPathInTree(nextTree, currentPath)) {
            clearActiveSelection();
            const fallbackToday = serverTodayDateRef.current ?? formatLogicalDate(new Date(), dayStartHourRef.current);
            const fallbackPath = getDefaultJournalPath(nextTree, fallbackToday);
            if (fallbackPath) {
              await openFileRef.current(fallbackPath);
            } else {
              writeLastActiveFile('journals', null);
            }
            return;
          }
          const openSeqBefore = openRequestIdRef.current;
          const fileResult = await api.readFile(currentPath);
          if (
            openRequestIdRef.current !== openSeqBefore
            || refreshSeq !== externalRefreshSeqRef.current
            || !activeFileRef.current
            || !isSamePath(activeFileRef.current, currentPath)
            || draftContentRef.current !== persistedContentRef.current
            || pendingSaveRef.current.size > 0
            || currentWritePromiseRef.current
            || !fileResult?.success
            || typeof fileResult.content !== 'string'
          ) {
            return;
          }
          if (fileResult.content !== persistedContentRef.current) {
            syncDraftContent(fileResult.content);
            syncPersistedContent(fileResult.content);
          }
          setSaveState('idle');
        } catch {
          // 忽略后台变更刷新时的瞬时错误
        }
      })();
    });
    return () => {
      window.removeEventListener(DB_UPDATED_EVENT, handleDbUpdated as EventListener);
      unsubscribeChanged?.();
    };
  }, [
    api,
    applyIncomingJournalsMeta,
    clearActiveSelection,
    ensureDayStartHour,
    refreshMeta,
    syncDraftContent,
    syncPersistedContent,
    syncTreeState,
  ]);

  const updateJournalMeta = useCallback(
    async (date: string, patch: { mood?: string; starred?: boolean }) => {
      if (!api.updateMeta) {
        return false;
      }

      const nextRev = (metaRevisionByDateRef.current.get(date) ?? 0) + 1;
      metaRevisionByDateRef.current.set(date, nextRev);
      inFlightMetaCountRef.current.set(date, (inFlightMetaCountRef.current.get(date) ?? 0) + 1);

      let moodRev: number | null = null;
      if ('mood' in patch) {
        moodRev = (metaFieldRevisionRef.current.get(`${date}:mood`) ?? 0) + 1;
        metaFieldRevisionRef.current.set(`${date}:mood`, moodRev);
      }
      let starredRev: number | null = null;
      if ('starred' in patch) {
        starredRev = (metaFieldRevisionRef.current.get(`${date}:starred`) ?? 0) + 1;
        metaFieldRevisionRef.current.set(`${date}:starred`, starredRev);
      }

      const normalizedPatch: { mood?: string; starred?: boolean } = {
        ...('mood' in patch ? { mood: normalizeJournalMoodValue(patch.mood) } : {}),
        ...('starred' in patch ? { starred: patch.starred } : {}),
      };

      const previousFallback = lastConfirmedMetaByDateRef.current[date] ?? metaByDateRef.current[date];

      syncMetaByDate((previous) => ({
        ...previous,
        [date]: {
          ...previous[date],
          ...normalizedPatch,
        },
      }));

      const previousQueue = metaQueueByDateRef.current.get(date) ?? Promise.resolve(true);

      const runTask = async (): Promise<boolean> => {
        try {
          const result = await api.updateMeta!({ date, ...patch });
          if (!result?.success) {
            message.error(toAppUserFriendlyError(result?.error, '更新日记状态失败'));
            const confirmed = lastConfirmedMetaByDateRef.current[date] ?? previousFallback;
            syncMetaByDate((previous) => {
              const nextEntry: JournalMetaEntry = { ...previous[date] };
              if (moodRev !== null && metaFieldRevisionRef.current.get(`${date}:mood`) === moodRev) {
                nextEntry.mood = confirmed?.mood;
              }
              if (starredRev !== null && metaFieldRevisionRef.current.get(`${date}:starred`) === starredRev) {
                nextEntry.starred = confirmed?.starred;
              }
              nextEntry.updatedAt = confirmed?.updatedAt ?? previous[date]?.updatedAt;
              return { ...previous, [date]: nextEntry };
            });
            return false;
          }

          invalidateRawDbSnapshot();
          confirmedLocalMetaGenByDateRef.current.set(
            date,
            (confirmedLocalMetaGenByDateRef.current.get(date) ?? 0) + 1,
          );
          const nextUpdatedAt = result.updatedAt ?? result.journal?.updatedAt;
          const baseConfirmed = lastConfirmedMetaByDateRef.current[date] ?? previousFallback;
          const nextConfirmedEntry: JournalMetaEntry = {
            ...baseConfirmed,
            ...normalizedPatch,
            ...(nextUpdatedAt ? { updatedAt: nextUpdatedAt } : {}),
          };
          lastConfirmedMetaByDateRef.current = {
            ...lastConfirmedMetaByDateRef.current,
            [date]: nextConfirmedEntry,
          };

          syncMetaByDate((previous) => {
            const nextEntry: JournalMetaEntry = { ...previous[date] };
            if (moodRev !== null && metaFieldRevisionRef.current.get(`${date}:mood`) === moodRev) {
              nextEntry.mood = normalizedPatch.mood;
            }
            if (starredRev !== null && metaFieldRevisionRef.current.get(`${date}:starred`) === starredRev) {
              nextEntry.starred = normalizedPatch.starred;
            }
            if (metaRevisionByDateRef.current.get(date) === nextRev && nextUpdatedAt) {
              nextEntry.updatedAt = nextUpdatedAt;
            }
            return { ...previous, [date]: nextEntry };
          });

          return true;
        } catch (error: unknown) {
          message.error(toAppUserFriendlyError(error, '更新日记状态失败'));
          const confirmed = lastConfirmedMetaByDateRef.current[date] ?? previousFallback;
          syncMetaByDate((previous) => {
            const nextEntry: JournalMetaEntry = { ...previous[date] };
            if (moodRev !== null && metaFieldRevisionRef.current.get(`${date}:mood`) === moodRev) {
              nextEntry.mood = confirmed?.mood;
            }
            if (starredRev !== null && metaFieldRevisionRef.current.get(`${date}:starred`) === starredRev) {
              nextEntry.starred = confirmed?.starred;
            }
            nextEntry.updatedAt = confirmed?.updatedAt ?? previous[date]?.updatedAt;
            return { ...previous, [date]: nextEntry };
          });
          return false;
        } finally {
          const remaining = (inFlightMetaCountRef.current.get(date) ?? 1) - 1;
          if (remaining <= 0) {
            inFlightMetaCountRef.current.delete(date);
          } else {
            inFlightMetaCountRef.current.set(date, remaining);
          }
        }
      };

      const queuedPromise = previousQueue.then(runTask, runTask);
      const cleanupPromise = queuedPromise.finally(() => {
        if (metaQueueByDateRef.current.get(date) === cleanupPromise) {
          metaQueueByDateRef.current.delete(date);
        }
      });
      metaQueueByDateRef.current.set(date, cleanupPromise);
      return queuedPromise;
    },
    [api, syncMetaByDate],
  );

  useEffect(() => {
    const checkLogicalDayRollover = () => {
      if (!dayStartHourLoadedRef.current) return;
      const nextLogicalDay = formatLogicalDate(new Date(), dayStartHourRef.current);
      if (lastLogicalDayRef.current && lastLogicalDayRef.current !== nextLogicalDay) {
        lastLogicalDayRef.current = nextLogicalDay;
        serverTodayDateRef.current = null;
        setServerTodayDate(null);
        void syncTreeState();
      } else if (!lastLogicalDayRef.current) {
        lastLogicalDayRef.current = nextLogicalDay;
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        checkLogicalDayRollover();
      }
    };

    window.addEventListener('focus', checkLogicalDayRollover);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    const timer = window.setInterval(checkLogicalDayRollover, 60_000);
    return () => {
      window.removeEventListener('focus', checkLogicalDayRollover);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.clearInterval(timer);
    };
  }, [syncTreeState]);

  useEffect(() => {
    const unsubscribeBeforeQuit = window.electronAPI?.onBeforeQuitFlush?.(async () => {
      await flushPendingSave('before-quit');
      await Promise.allSettled(Array.from(metaQueueByDateRef.current.values()));
    });
    const handlePageHide = () => {
      if (pendingSaveRef.current.size > 0 || saveTimerRef.current !== null) {
        void flushPendingSave('pagehide');
      }
    };
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handlePageHide);
    return () => {
      unsubscribeBeforeQuit?.();
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handlePageHide);
    };
  }, [flushPendingSave]);

  useEffect(() => {
    const pendingSaves = pendingSaveRef.current;
    const metaQueueByDate = metaQueueByDateRef.current;
    return () => {
      const hasPendingWork =
        pendingSaves.size > 0
        || currentWritePromiseRef.current !== null
        || saveTimerRef.current !== null
        || metaQueueByDate.size > 0;
      clearSaveTimer();
      const pendingMetaFlushes = Array.from(metaQueueByDate.values());
      const flushPromise = flushPendingSave('unmount').then(async (flushed) => {
        if (pendingMetaFlushes.length > 0) {
          await Promise.allSettled(pendingMetaFlushes);
        }
        return flushed;
      });
      if (hasPendingWork) {
        trackInflightRendererFlush('journal-library-editor', flushPromise);
      }
      void flushPromise.then(
        (flushed) => {
          if (flushed && pendingSaves.size === 0) {
            clearRendererDirty('journal-library-editor');
          }
        },
        () => undefined,
      );
    };
  }, [clearSaveTimer, flushPendingSave]);

  const reveal = useCallback(
    async (filePath: string) => {
      const result = await api.reveal(filePath);
      const revealConflict = (result as { conflict?: JournalMirrorConflict } | undefined)?.conflict;
      if (revealConflict) {
        recordMirrorConflict(revealConflict);
      }
      return result;
    },
    [api, recordMirrorConflict],
  );

  const todayDate = serverTodayDate ?? formatLogicalDate(new Date(), dayStartHour);

  return {
    rootPath,
    todayDate,
    fileTree,
    activeFile,
    draftContent,
    fileContent: draftContent,
    isLoading,
    saveState,
    metaByDate,
    mirrorConflicts,
    lastMirrorConflict,
    dismissMirrorConflict,
    updateJournalMeta,
    loadTree,
    openFile,
    updateDraft,
    flushPendingSave,
    search,
    openToday,
    createTodayJournal,
    canBack,
    canForward,
    back,
    forward,
    openRoot: api.openRoot,
    openPath: api.openPath,
    reveal,
  };
};
