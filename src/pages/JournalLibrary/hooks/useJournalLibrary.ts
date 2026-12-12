import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { message } from 'antd';
import type { FileNode, JournalMetaEntry, NoteSearchResult } from '../../../global';
import { getJournalLibraryAPI } from '../../../services/journalLibrary';
import type { NotesSaveState } from '../../Notes/types';
import { toAppUserFriendlyError } from '../../../shared/userFacingErrors';
import { getBasename, isSamePath } from '../../Notes/utils/path';
import {
  findMatchingLeafPath,
  readLastActiveFile,
  writeLastActiveFile,
} from '../../Notes/utils/workspacePreferences';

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

const getTodayFileName = (date = new Date()): string => {
  const year = String(date.getFullYear());
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}.md`;
};

const getTodayDate = (date = new Date()): string => {
  return getTodayFileName(date).replace(/\.md$/i, '');
};

const getDefaultJournalPath = (tree: FileNode[]): string | null => {
  const filePaths = listFilePaths(tree);
  if (filePaths.length === 0) {
    return null;
  }

  const todayFileName = getTodayFileName();
  return filePaths.find((path) => getBasename(path) === todayFileName) ?? filePaths[0];
};

const getTodayJournalPath = (tree: FileNode[]): string | null => {
  const todayFileName = getTodayFileName();
  return listFilePaths(tree).find((path) => getBasename(path) === todayFileName) ?? null;
};

const hasPathInTree = (tree: FileNode[], targetPath: string): boolean => {
  return listFilePaths(tree).some((path) => isSamePath(path, targetPath));
};

export const useJournalLibrary = () => {
  const api = useMemo(() => getJournalLibraryAPI(), []);

  const [rootPath, setRootPath] = useState('');
  const [fileTree, setFileTree] = useState<FileNode[]>([]);
  const [activeFile, setActiveFile] = useState<string | null>(null);
  const [draftContent, setDraftContent] = useState('');
  const [persistedContent, setPersistedContent] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [saveState, setSaveState] = useState<NotesSaveState>('idle');
  const [nav, setNav] = useState<NotesNavigationState>(EMPTY_NAVIGATION);
  const [metaByDate, setMetaByDate] = useState<Record<string, JournalMetaEntry>>({});

  const activeFileRef = useRef<string | null>(null);
  const draftContentRef = useRef('');
  const persistedContentRef = useRef('');
  const navRef = useRef<NotesNavigationState>(EMPTY_NAVIGATION);
  const openRequestIdRef = useRef(0);
  const saveTimerRef = useRef<number | null>(null);
  const pendingSaveRef = useRef<PendingSave | null>(null);
  const currentWritePromiseRef = useRef<Promise<boolean> | null>(null);
  const openFileRef = useRef<(path: string, pushHistory?: boolean) => Promise<boolean>>(async () => false);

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

  const syncTreeState = useCallback(async () => {
    const result = await api.readDir();
    if (!result.success) {
      message.error(toAppUserFriendlyError(result.error, '加载日记库失败'));
      return null;
    }

    const nextTree = result.data || [];
    setFileTree(nextTree);
    setRootPath(result.rootPath || '');
    return nextTree;
  }, [api]);

  const flushPendingSave = useCallback(
    async (_reason: string = 'manual') => {
      clearSaveTimer();

      while (currentWritePromiseRef.current) {
        const writeSucceeded = await currentWritePromiseRef.current;
        if (!writeSucceeded) {
          return false;
        }
      }

      while (pendingSaveRef.current) {
        const nextSave = pendingSaveRef.current;
        pendingSaveRef.current = null;
        setSaveState('saving');

        const writePromise = api
          .writeFile(nextSave.path, nextSave.content)
          .then((result) => {
            if (!result.success) {
              pendingSaveRef.current = nextSave;
              setSaveState('error');
              message.error(toAppUserFriendlyError(result.error, '保存日记失败'));
              return false;
            }

            if (activeFileRef.current && isSamePath(activeFileRef.current, nextSave.path)) {
              syncPersistedContent(nextSave.content);
              setSaveState(draftContentRef.current === nextSave.content ? 'idle' : 'dirty');
            } else if (!pendingSaveRef.current) {
              setSaveState('idle');
            }

            return true;
          })
          .catch((error: unknown) => {
            pendingSaveRef.current = nextSave;
            setSaveState('error');
            message.error(toAppUserFriendlyError(error, '保存日记失败'));
            return false;
          })
          .finally(() => {
            currentWritePromiseRef.current = null;
          });

        currentWritePromiseRef.current = writePromise;
        const writeSucceeded = await writePromise;
        if (!writeSucceeded) {
          return false;
        }

        const nextTree = await syncTreeState();
        if (!nextTree) {
          return false;
        }

        const currentPath = activeFileRef.current;
        if (currentPath && !hasPathInTree(nextTree, currentPath)) {
          clearActiveSelection();
          const fallbackPath = getDefaultJournalPath(nextTree);
          if (fallbackPath) {
            await openFileRef.current(fallbackPath);
          } else {
            writeLastActiveFile('journals', null);
          }
        }
      }

      if (draftContentRef.current === persistedContentRef.current) {
        setSaveState('idle');
      }

      return true;
    },
    [api, clearActiveSelection, clearSaveTimer, syncPersistedContent, syncTreeState],
  );

  const openFile = useCallback(
    async (path: string, pushHistory = true) => {
      const switchingFiles = !activeFileRef.current || !isSamePath(activeFileRef.current, path);
      if (switchingFiles) {
        const flushed = await flushPendingSave('open-file');
        if (!flushed) {
          return false;
        }
      }

      const requestId = openRequestIdRef.current + 1;
      openRequestIdRef.current = requestId;

      const result = await api.readFile(path);
      if (requestId !== openRequestIdRef.current) {
        return false;
      }

      if (!result || !result.success || typeof result.content !== 'string') {
        message.error(toAppUserFriendlyError(result?.error, '读取日记失败'));
        return false;
      }

      syncActiveFile(path);
      syncDraftContent(result.content);
      syncPersistedContent(result.content);
      setSaveState('idle');
      writeLastActiveFile('journals', path);

      if (pushHistory) {
        updateNavigation((prev) => {
          const prefix = prev.stack.slice(0, prev.index + 1);
          const lastPath = prefix[prefix.length - 1];
          if (lastPath && isSamePath(lastPath, path)) {
            return prev;
          }

          const stack = [...prefix, path];
          return { stack, index: stack.length - 1 };
        });
      }

      return true;
    },
    [api, flushPendingSave, syncActiveFile, syncDraftContent, syncPersistedContent, updateNavigation],
  );

  openFileRef.current = openFile;

  const loadTree = useCallback(async () => {
    setIsLoading(true);

    try {
      const nextTree = await syncTreeState();
      if (!nextTree) {
        return false;
      }

      const currentPath = activeFileRef.current;
      if (currentPath && hasPathInTree(nextTree, currentPath)) {
        return true;
      }

      if (!currentPath) {
        const remembered = readLastActiveFile('journals');
        const matched = findMatchingLeafPath(nextTree, remembered);
        if (matched) {
          await openFileRef.current(matched, true);
        }
        return true;
      }

      clearActiveSelection();
      const fallbackPath = getDefaultJournalPath(nextTree);
      if (fallbackPath) {
        await openFileRef.current(fallbackPath);
      }

      return true;
    } finally {
      setIsLoading(false);
    }
  }, [clearActiveSelection, syncTreeState]);

  const scheduleSave = useCallback(
    (path: string, content: string) => {
      pendingSaveRef.current = { path, content };
      clearSaveTimer();
      saveTimerRef.current = window.setTimeout(() => {
        void flushPendingSave('debounce');
      }, SAVE_DEBOUNCE_MS);
    },
    [clearSaveTimer, flushPendingSave],
  );

  const updateDraft = useCallback(
    (path: string, content: string) => {
      if (!activeFileRef.current || !isSamePath(activeFileRef.current, path)) {
        return;
      }

      syncDraftContent(content);

      if (content === persistedContentRef.current) {
        pendingSaveRef.current = null;
        clearSaveTimer();
        setSaveState('idle');
        return;
      }

      setSaveState('dirty');
      scheduleSave(path, content);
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

  const openToday = useCallback(async () => {
    const latestTree = await syncTreeState();
    if (!latestTree) {
      return { status: 'error' } as OpenTodayResult;
    }

    const target = getTodayJournalPath(latestTree);
    if (!target) {
      return { status: 'missing_today' } as OpenTodayResult;
    }

    const opened = await openFileRef.current(target);
    return opened ? ({ status: 'opened' } as OpenTodayResult) : ({ status: 'error' } as OpenTodayResult);
  }, [syncTreeState]);

  const createTodayJournal = useCallback(
    async (seedContent: string) => {
      const result = await api.upsertEntry({
        date: getTodayDate(),
        lifeLog: seedContent,
        showInLibrary: true,
      });

      if (!result.success) {
        message.error(toAppUserFriendlyError(result.error, '创建今日日记失败'));
        return false;
      }

      const latestTree = await syncTreeState();
      if (!latestTree) {
        return false;
      }

      const targetPath = result.filePath || getTodayJournalPath(latestTree);
      if (!targetPath) {
        message.error('未找到今日日记文件');
        return false;
      }

      return openFileRef.current(targetPath);
    },
    [api, syncTreeState],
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

    updateNavigation({ stack: currentNav.stack, index: nextIndex });
    await openFileRef.current(path, false);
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

    updateNavigation({ stack: currentNav.stack, index: nextIndex });
    await openFileRef.current(path, false);
  }, [updateNavigation]);

  useEffect(() => {
    void loadTree();
  }, [loadTree]);

  useEffect(() => {
    if (!api.getMeta) return;
    let cancelled = false;
    void api.getMeta().then((result) => {
      if (cancelled || !result.success || !result.meta) return;
      setMetaByDate(result.meta);
    }).catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [api, fileTree.length]);

  const updateJournalMeta = useCallback(
    async (date: string, patch: { mood?: string; starred?: boolean }) => {
      if (!api.updateMeta) return false;
      const result = await api.updateMeta({ date, ...patch });
      if (!result.success) return false;
      setMetaByDate((previous) => ({
        ...previous,
        [date]: {
          ...previous[date],
          ...patch,
          updatedAt: result.journal?.updatedAt ?? previous[date]?.updatedAt,
        },
      }));
      return true;
    },
    [api],
  );

  useEffect(() => {
    return () => {
      clearSaveTimer();
      void flushPendingSave('unmount');
    };
  }, [clearSaveTimer, flushPendingSave]);

  return {
    rootPath,
    fileTree,
    activeFile,
    draftContent,
    fileContent: draftContent,
    isLoading,
    saveState,
    metaByDate,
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
    reveal: api.reveal,
  };
};
