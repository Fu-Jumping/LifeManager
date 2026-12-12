import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { message } from 'antd';
import type { FileNode } from '../../../global';
import { getFigmaNotesPreviewDefaultFile, getNotesAPI, isFigmaNotesPreview } from '../../../services/notes';
import {
  isDescendantPath,
  isSamePath,
  rewritePathPrefix,
} from '../utils/path';
import {
  findMatchingLeafPath,
  readLastActiveFile,
  writeLastActiveFile,
} from '../utils/workspacePreferences';
import type { NotesSaveState } from '../types';
import { toAppUserFriendlyError } from '../../../shared/userFacingErrors';

type NotesNavigationState = {
  stack: string[];
  index: number;
};

type PendingSave = {
  path: string;
  content: string;
};

const SAVE_DEBOUNCE_MS = 320;

const EMPTY_NAVIGATION: NotesNavigationState = {
  stack: [],
  index: -1,
};

const isWithinPrefix = (pathValue: string, pathPrefix: string): boolean => {
  return isSamePath(pathValue, pathPrefix) || isDescendantPath(pathValue, pathPrefix);
};

const flattenLeafPaths = (nodes: FileNode[]): string[] => {
  return nodes.flatMap((node) => {
    if (node.isLeaf) return [node.key];
    return node.children ? flattenLeafPaths(node.children) : [];
  });
};

export const useFileSystem = () => {
  const api = useMemo(() => getNotesAPI(), []);

  const [rootPath, setRootPath] = useState('');
  const [fileTree, setFileTree] = useState<FileNode[]>([]);
  const [activeFile, setActiveFile] = useState<string | null>(null);
  const [draftContent, setDraftContent] = useState('');
  const [persistedContent, setPersistedContent] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [saveState, setSaveState] = useState<NotesSaveState>('idle');
  const [nav, setNav] = useState<NotesNavigationState>(EMPTY_NAVIGATION);

  const activeFileRef = useRef<string | null>(null);
  const fileTreeRef = useRef<FileNode[]>([]);
  const draftContentRef = useRef('');
  const persistedContentRef = useRef('');
  const navRef = useRef<NotesNavigationState>(EMPTY_NAVIGATION);
  const openRequestIdRef = useRef(0);
  const saveTimerRef = useRef<number | null>(null);
  const pendingSaveRef = useRef<PendingSave | null>(null);
  const currentWritePromiseRef = useRef<Promise<boolean> | null>(null);
  const currentWritePathRef = useRef<string | null>(null);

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

  const loadTreeNodes = useCallback(async (): Promise<FileNode[] | null> => {
    setIsLoading(true);
    try {
      const res = await api.readDir();
      if (res.success && res.data) {
        fileTreeRef.current = res.data;
        setFileTree(res.data);
        if (res.rootPath) {
          setRootPath(res.rootPath);
        }
        if (!activeFileRef.current) {
          const previewDefault = isFigmaNotesPreview()
            ? getFigmaNotesPreviewDefaultFile(res.data)
            : null;
          const targetDefaultFile = previewDefault
            ?? findMatchingLeafPath(res.data, readLastActiveFile('notes'));
          if (targetDefaultFile) {
            const fileRes = await api.readFile(targetDefaultFile);
            if (fileRes.success && typeof fileRes.content === 'string' && !activeFileRef.current) {
              syncActiveFile(targetDefaultFile);
              syncDraftContent(fileRes.content);
              syncPersistedContent(fileRes.content);
              setSaveState('idle');
              updateNavigation({ stack: [targetDefaultFile], index: 0 });
            }
          }
        }
        return res.data;
      }

      message.error(toAppUserFriendlyError(res.error, '加载笔记失败'));
      return null;
    } finally {
      setIsLoading(false);
    }
  }, [api, syncActiveFile, syncDraftContent, syncPersistedContent, updateNavigation]);

  const loadTree = useCallback(async () => {
    const nodes = await loadTreeNodes();
    return Boolean(nodes);
  }, [loadTreeNodes]);

  const scheduleSave = useCallback(
    (path: string, content: string) => {
      pendingSaveRef.current = { path, content };
      clearSaveTimer();
      saveTimerRef.current = window.setTimeout(() => {
        void flushPendingSave('debounce');
      }, SAVE_DEBOUNCE_MS);
    },
    [clearSaveTimer],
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

      while (pendingSaveRef.current) {
        const nextSave = pendingSaveRef.current;
        pendingSaveRef.current = null;
        setSaveState('saving');

        currentWritePathRef.current = nextSave.path;
        const writePromise = api
          .writeFile(nextSave.path, nextSave.content)
          .then((res) => {
            if (!res.success) {
              pendingSaveRef.current = nextSave;
              setSaveState('error');
              message.error(toAppUserFriendlyError(res.error, '保存文件失败'));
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
            message.error(toAppUserFriendlyError(error, '保存文件失败'));
            return false;
          })
          .finally(() => {
            currentWritePromiseRef.current = null;
            currentWritePathRef.current = null;
          });

        currentWritePromiseRef.current = writePromise;
        const writeSucceeded = await writePromise;
        if (!writeSucceeded) {
          return false;
        }
      }

      if (draftContentRef.current === persistedContentRef.current) {
        setSaveState('idle');
      }

      return true;
    },
    [api, clearSaveTimer, syncPersistedContent],
  );

  const cancelPendingSaveForPrefix = useCallback(
    (pathPrefix: string) => {
      if (pendingSaveRef.current && isWithinPrefix(pendingSaveRef.current.path, pathPrefix)) {
        pendingSaveRef.current = null;
        clearSaveTimer();
      }
    },
    [clearSaveTimer],
  );

  const rewriteTrackedPaths = useCallback(
    (oldPrefix: string, newPrefix: string) => {
      const rewritePath = (pathValue: string | null): string | null => {
        if (!pathValue) return pathValue;
        if (!isWithinPrefix(pathValue, oldPrefix)) return pathValue;
        return rewritePathPrefix(pathValue, oldPrefix, newPrefix);
      };

      syncActiveFile(rewritePath(activeFileRef.current));

      const remembered = readLastActiveFile('notes');
      if (remembered && isWithinPrefix(remembered, oldPrefix)) {
        writeLastActiveFile('notes', rewritePathPrefix(remembered, oldPrefix, newPrefix));
      }

      if (pendingSaveRef.current && isWithinPrefix(pendingSaveRef.current.path, oldPrefix)) {
        pendingSaveRef.current = {
          ...pendingSaveRef.current,
          path: rewritePathPrefix(pendingSaveRef.current.path, oldPrefix, newPrefix),
        };
      }

      if (currentWritePathRef.current && isWithinPrefix(currentWritePathRef.current, oldPrefix)) {
        currentWritePathRef.current = rewritePathPrefix(currentWritePathRef.current, oldPrefix, newPrefix);
      }

      updateNavigation((prev) => ({
        stack: prev.stack.map((entry) => rewritePath(entry) || entry),
        index: prev.index,
      }));
    },
    [syncActiveFile, updateNavigation],
  );

  const clearSelectionForPrefix = useCallback(
    (pathPrefix: string) => {
      if (activeFileRef.current && isWithinPrefix(activeFileRef.current, pathPrefix)) {
        syncActiveFile(null);
        syncDraftContent('');
        syncPersistedContent('');
        setSaveState('idle');
      }

      const remembered = readLastActiveFile('notes');
      if (remembered && isWithinPrefix(remembered, pathPrefix)) {
        writeLastActiveFile('notes', null);
      }

      updateNavigation((prev) => {
        if (prev.stack.length === 0) return prev;

        const currentEntry = prev.stack[prev.index] ?? null;
        const stack = prev.stack.filter((entry) => !isWithinPrefix(entry, pathPrefix));
        if (stack.length === 0) {
          return EMPTY_NAVIGATION;
        }

        if (currentEntry) {
          const nextIndex = stack.findIndex((entry) => isSamePath(entry, currentEntry));
          if (nextIndex >= 0) {
            return { stack, index: nextIndex };
          }
        }

        return { stack, index: Math.min(prev.index, stack.length - 1) };
      });
    },
    [syncActiveFile, syncDraftContent, syncPersistedContent, updateNavigation],
  );

  const openFile = useCallback(
    async (path: string, pushHistory = true) => {
      const switchingFiles = !activeFileRef.current || !isSamePath(activeFileRef.current, path);
      if (switchingFiles) {
        const flushed = await flushPendingSave('open-file');
        if (!flushed) {
          return;
        }
      }

      const requestId = openRequestIdRef.current + 1;
      openRequestIdRef.current = requestId;

      const res = await api.readFile(path);
      if (requestId !== openRequestIdRef.current) {
        return;
      }

      if (res.success && typeof res.content === 'string') {
        syncActiveFile(path);
        syncDraftContent(res.content);
        syncPersistedContent(res.content);
        setSaveState('idle');
        if (!isFigmaNotesPreview()) {
          writeLastActiveFile('notes', path);
        }
      } else {
        message.error(toAppUserFriendlyError(res.error, '读取笔记内容失败'));
        return;
      }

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
    },
    [api, flushPendingSave, syncActiveFile, syncDraftContent, syncPersistedContent, updateNavigation],
  );

  const saveFile = useCallback(
    (path: string, content: string) => {
      if (activeFileRef.current && isSamePath(activeFileRef.current, path)) {
        syncDraftContent(content);
      }

      if (activeFileRef.current && isSamePath(activeFileRef.current, path) && content === persistedContentRef.current) {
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

  const createFile = useCallback(
    async (path: string, type: 'file' | 'directory') => {
      const res = await api.create(path, type);
      if (!res.success) {
        message.error(toAppUserFriendlyError(res.error, '新建笔记或文件夹失败'));
        return false;
      }

      await loadTree();
      if (type === 'file') {
        await openFile(path);
      }
      return true;
    },
    [api, loadTree, openFile],
  );

  const renameNode = useCallback(
    async (oldPath: string, newPath: string) => {
      const flushed = await flushPendingSave('rename');
      if (!flushed) return false;

      const res = await api.rename(oldPath, newPath);
      if (!res.success) {
        message.error(toAppUserFriendlyError(res.error, '重命名失败'));
        return false;
      }

      rewriteTrackedPaths(oldPath, newPath);
      await loadTree();
      return true;
    },
    [api, flushPendingSave, loadTree, rewriteTrackedPaths],
  );

  const deleteNode = useCallback(
    async (path: string) => {
      const flushed = await flushPendingSave('delete');
      if (!flushed) return false;

      const wasActiveAffected = Boolean(activeFileRef.current && isWithinPrefix(activeFileRef.current, path));
      const prevLeaves = flattenLeafPaths(fileTreeRef.current);
      const deletedIndex = activeFileRef.current
        ? prevLeaves.findIndex((item) => isSamePath(item, activeFileRef.current!))
        : -1;

      const res = await api.delete(path);
      if (!res.success) {
        message.error(toAppUserFriendlyError(res.error, '删除失败'));
        return false;
      }

      cancelPendingSaveForPrefix(path);
      clearSelectionForPrefix(path);
      const nextTree = await loadTreeNodes();
      if (wasActiveAffected && nextTree) {
        const nextLeaves = flattenLeafPaths(nextTree);
        if (nextLeaves.length > 0) {
          const targetIdx = deletedIndex >= 0 ? Math.min(deletedIndex, nextLeaves.length - 1) : 0;
          await openFile(nextLeaves[targetIdx], false);
        }
      }
      return true;
    },
    [api, cancelPendingSaveForPrefix, clearSelectionForPrefix, flushPendingSave, loadTreeNodes, openFile],
  );

  const moveNode = useCallback(
    async (sourcePath: string, targetPath: string) => {
      const flushed = await flushPendingSave('move');
      if (!flushed) return false;

      const res = await api.move(sourcePath, targetPath);
      if (!res.success) {
        message.error(toAppUserFriendlyError(res.error, '移动失败'));
        return false;
      }

      rewriteTrackedPaths(sourcePath, targetPath);
      await loadTree();
      return true;
    },
    [api, flushPendingSave, loadTree, rewriteTrackedPaths],
  );

  const setRoot = useCallback(
    async (nextRoot: string) => {
      const flushed = await flushPendingSave('set-root');
      if (!flushed) return false;

      const res = await api.setRoot(nextRoot);
      if (!res.success) {
        message.error(toAppUserFriendlyError(res.error, '更换笔记文件夹失败'));
        return false;
      }

      pendingSaveRef.current = null;
      clearSaveTimer();
      setRootPath(res.rootPath || nextRoot);
      syncActiveFile(null);
      writeLastActiveFile('notes', null);
      syncDraftContent('');
      syncPersistedContent('');
      setSaveState('idle');
      updateNavigation(EMPTY_NAVIGATION);
      await loadTree();
      return true;
    },
    [api, clearSaveTimer, flushPendingSave, loadTree, syncActiveFile, syncDraftContent, syncPersistedContent, updateNavigation],
  );

  const canBack = useMemo(() => nav.index > 0, [nav.index]);
  const canForward = useMemo(() => nav.index >= 0 && nav.index < nav.stack.length - 1, [nav.index, nav.stack.length]);

  const back = useCallback(async () => {
    const currentNav = navRef.current;
    if (currentNav.index <= 0) return;

    const nextIndex = currentNav.index - 1;
    const path = currentNav.stack[nextIndex];
    if (!path) return;

    updateNavigation({ stack: currentNav.stack, index: nextIndex });
    await openFile(path, false);
  }, [openFile, updateNavigation]);

  const forward = useCallback(async () => {
    const currentNav = navRef.current;
    if (currentNav.index >= currentNav.stack.length - 1) return;

    const nextIndex = currentNav.index + 1;
    const path = currentNav.stack[nextIndex];
    if (!path) return;

    updateNavigation({ stack: currentNav.stack, index: nextIndex });
    await openFile(path, false);
  }, [openFile, updateNavigation]);

  useEffect(() => {
    void loadTree();
  }, [loadTree]);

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
    persistedContent,
    fileContent: draftContent,
    isLoading,
    isSaving: saveState === 'saving',
    saveState,
    loadTree,
    openFile,
    saveFile,
    updateDraft,
    flushPendingSave,
    createFile,
    renameNode,
    deleteNode,
    moveNode,
    setRoot,
    canBack,
    canForward,
    back,
    forward,
    setFileContent: syncDraftContent,
  };
};
