import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Suspense } from 'react';
import { useCallback } from 'react';
import { App, Dropdown, Form, Modal, message } from 'antd';
import type { MenuProps } from 'antd';
import { createPortal } from 'react-dom';
import { DSButton, DSInput, FigmaIcon, getSidebarToggleIconName } from '../../components/design-system';
import type { FileNode, NoteMetaEntry, NoteSearchResult } from '../../global';
import type { AppSettings } from '../../types';
import { DB_UPDATED_EVENT } from '../../services/dbEvents';
import { readSettingsSnapshot } from '../../services/settingsSnapshot';
import { formatClockTimeByHourCycle, formatDate } from '../../utils/dateFormatting';
import { getNotesAPI } from '../../services/notes';
import CustomLoading from '../../components/CustomLoading';
import PrototypeFileTree from './components/FileSidebar/PrototypeFileTree';
import {
  getDisplayModeLabel,
  readStoredDisplayMode,
  type NotesEditorDisplayMode,
} from './components/Editor/notesEditorDisplayMode';
import NotesOutlineRail from './components/Outline/NotesOutlineRail';
import { scrollToOutlineHeading, type NotesOutlineItem } from './utils/outline';
import { PaperModal, paperFloatingPanelClassNames, paperModalCompatClassNames } from '../../components/paper';
import { useTransientScrollbar } from '../../hooks/useTransientScrollbar';
import { useResponsiveRailState } from '../../hooks/useResponsiveRailState';
import { copyTextSafely } from '../../utils/clipboard';
import { safeLocalStorageSetItem } from '../../utils/storage';
import { useFileSystem } from './hooks/useFileSystem';
import {
  canMovePath,
  getBasename,
  getDirname,
  getPathSeparator,
  isDescendantPath,
  isExactSamePath,
  isSamePath,
  joinPath,
  normalizeNoteFileName,
  normalizePathKey,
  rewritePathPrefix,
  validateNoteSegmentName,
} from './utils/path';
import './notes.css';
import './notes-prototype.css';
import PageLoadingState from '../../components/PageLoadingState';
import { hasVisibleAntdOverlay } from '../focus-timer/useFocusZenAndShortcuts';
import { toAppUserFriendlyError } from '../../shared/userFacingErrors';
import {
  WORKSPACE_SIDEBAR_KEYBOARD_STEP,
  WORKSPACE_SIDEBAR_MIN_WIDTH,
  computeEffectiveWorkspaceSidebarMaxWidth,
  readSharedFontFamily,
  readSharedFontSize,
  readSharedOutlineOpen,
  readSharedSidebarCollapsed,
  readSharedSidebarWidth,
  writeSharedFontFamily,
  writeSharedFontSize,
  writeSharedOutlineOpen,
  writeSharedSidebarCollapsed,
  writeSharedSidebarWidth,
  type WorkspaceFontFamily,
  type WorkspaceFontSize,
} from './utils/workspacePreferences';

const JournalLibraryWorkspace = React.lazy(() => import('../JournalLibrary/JournalLibraryWorkspace'));
const MdxEditorWrapper = React.lazy(() => import('./components/Editor/MdxEditorWrapper'));

const SEARCH_DEBOUNCE_MS = 200;
const LIBRARY_MODE_STORAGE_KEY = 'notesLibraryMode';
const NOTES_SHOW_TAGS_KEY = 'notesShowTags';

type LibraryMode = 'notes' | 'journals';

interface NotesPageProps {
  onNavigate?: (key: string) => void;
  libraryMode?: LibraryMode;
  requestedLibraryMode?: LibraryMode;
  enableInternalLibrarySwitch?: boolean;
}

type RenameTarget = {
  path: string;
  name: string;
  type: 'file' | 'directory';
};

const notesEditorLoadingFallback = (
  <div className="notes-empty">
    <div className="notes-empty-card">
      <CustomLoading size={32} />
      <div className="notes-empty-title">正在加载编辑器</div>
      <div className="notes-empty-copy">首次打开笔记编辑器时会按需加载相关依赖。</div>
    </div>
  </div>
);

const journalWorkspaceLoadingFallback = (
  <PageLoadingState size={48} />
);

const stripMarkdownExtension = (name: string): string => {
  return name.replace(/\.md$/i, '');
};

const findNodeByPath = (nodes: FileNode[], targetPath: string): FileNode | null => {
  for (const node of nodes) {
    if (isSamePath(node.key, targetPath)) return node;
    if (node.children?.length) {
      const matched = findNodeByPath(node.children, targetPath);
      if (matched) return matched;
    }
  }

  return null;
};

const findAncestorKeys = (
  nodes: FileNode[],
  targetPath: string,
  trail: React.Key[] = [],
): React.Key[] => {
  for (const node of nodes) {
    if (isSamePath(node.key, targetPath)) {
      return trail;
    }

    if (node.children?.length) {
      const matched = findAncestorKeys(node.children, targetPath, [...trail, node.key]);
      if (matched.length > 0) {
        return matched;
      }
    }
  }

  return [];
};

const countLeafNodes = (nodes: FileNode[]): number => (
  nodes.reduce((total, node) => (
    node.isLeaf ? total + 1 : total + countLeafNodes(node.children ?? [])
  ), 0)
);

const formatRelativeDirBreadcrumb = (relativePath: string | null): string => {
  if (!relativePath) return '主文件夹';
  const dir = getDirname(relativePath);
  if (!dir) return '主文件夹';
  const segments = dir.split(/[\\/]+/).filter(Boolean);
  return segments.length ? segments.join(' / ') : '主文件夹';
};

const validateNestedRelativePath = (
  rawInput: string,
): { segments: string[]; error: null } | { segments: []; error: string } => {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { segments: [], error: '请输入名称' };
  }
  if (/^[\\/]/.test(trimmed) || /[\\/]$/.test(trimmed)) {
    return { segments: [], error: '路径不能以 / 或 \\ 开头或结尾' };
  }
  const rawSegments = trimmed.split(/[\\/]/);
  if (rawSegments.some((segment) => !segment.trim())) {
    return { segments: [], error: '路径不能包含空层级（如 //）' };
  }
  const segments: string[] = [];
  for (const rawSegment of rawSegments) {
    const error = validateNoteSegmentName(rawSegment);
    if (error) {
      return { segments: [], error };
    }
    segments.push(rawSegment.trim());
  }
  return { segments, error: null };
};

const readStoredLibraryMode = (): LibraryMode => {
  return localStorage.getItem(LIBRARY_MODE_STORAGE_KEY) === 'journals' ? 'journals' : 'notes';
};

const sortFileTree = (nodes: FileNode[], mode: 'time' | 'name'): FileNode[] => {
  const sorted = nodes
    .map((node) => ({
      ...node,
      children: node.children ? sortFileTree(node.children, mode) : node.children,
    }))
    .sort((a, b) => {
      if (Boolean(a.isLeaf) !== Boolean(b.isLeaf)) return a.isLeaf ? 1 : -1;
      if (mode === 'time') {
        return (b.mtimeMs ?? 0) - (a.mtimeMs ?? 0) || a.title.localeCompare(b.title, 'zh-Hans-CN');
      }
      return a.title.localeCompare(b.title, 'zh-Hans-CN');
    });
  return sorted;
};

const filterStarredTree = (nodes: FileNode[], starred: Set<string>): FileNode[] => {
  const normalizedStarred = new Set(Array.from(starred).map(normalizePathKey));
  const walk = (items: FileNode[]): FileNode[] => items.flatMap((node) => {
    if (node.isLeaf) return normalizedStarred.has(normalizePathKey(node.key)) ? [node] : [];
    const children = walk(node.children ?? []);
    return children.length ? [{ ...node, children }] : [];
  });
  return walk(nodes);
};

const filterTreeByPaths = (nodes: FileNode[], paths: Set<string>): FileNode[] => {
  const normalizedPaths = new Set(Array.from(paths).map(normalizePathKey));
  const walk = (items: FileNode[]): FileNode[] => items.flatMap((node) => {
    if (node.isLeaf) return normalizedPaths.has(normalizePathKey(node.key)) ? [node] : [];
    const children = walk(node.children ?? []);
    return children.length ? [{ ...node, children }] : [];
  });
  return walk(nodes);
};

const relocateMetaPath = (entryPath: string, oldPath: string, newPath: string | null): string | null => {
  if (isSamePath(entryPath, oldPath)) {
    return newPath;
  }
  if (isDescendantPath(entryPath, oldPath)) {
    if (!newPath) return null;
    const sep = getPathSeparator(entryPath);
    const normalizedEntry = entryPath.replace(/[\\/]+/g, sep);
    const normalizedOld = oldPath.replace(/[\\/]+$/, '').replace(/[\\/]+/g, sep);
    return `${newPath.replace(/[\\/]+$/, '')}${normalizedEntry.slice(normalizedOld.length)}`;
  }
  return entryPath;
};

const applyPathMigrationsToMeta = (
  tagsMap: Record<string, string[]>,
  starredSet: Set<string>,
  migrations: ReadonlyArray<{ oldPath: string; newPath: string | null }>,
): { tags: Record<string, string[]>; starred: Set<string> } => {
  let currentTags = tagsMap;
  let currentStarred = starredSet;
  for (const { oldPath, newPath } of migrations) {
    const nextTags: Record<string, string[]> = {};
    Object.entries(currentTags).forEach(([key, tags]) => {
      const nextKey = relocateMetaPath(key, oldPath, newPath);
      if (nextKey) nextTags[nextKey] = tags;
    });
    const nextStarred = new Set<string>();
    currentStarred.forEach((item) => {
      const nextItem = relocateMetaPath(item, oldPath, newPath);
      if (nextItem) nextStarred.add(nextItem);
    });
    currentTags = nextTags;
    currentStarred = nextStarred;
  }
  return { tags: currentTags, starred: currentStarred };
};

const relocateNormalizedPathKeySet = (
  keys: Set<string>,
  oldPath: string,
  newPath: string | null,
): Set<string> => {
  const nextKeys = new Set<string>();
  keys.forEach((entryKey) => {
    const relocated = relocateMetaPath(entryKey, oldPath, newPath);
    if (relocated) {
      nextKeys.add(normalizePathKey(relocated));
    }
  });
  return nextKeys;
};

const getRelativePath = (fullPath: string | null, rootPath: string): string | null => {
  if (!fullPath || !rootPath) return null;
  if (!isDescendantPath(fullPath, rootPath)) {
    return null;
  }

  const separator = getPathSeparator(fullPath || rootPath);
  const normalizedRoot = rootPath.replace(/[\\/]+/g, separator).replace(/[\\/]+$/, '');
  const normalizedFullPath = fullPath.replace(/[\\/]+/g, separator);
  return normalizedFullPath.slice(normalizedRoot.length + 1);
};

const NotesWorkspace: React.FC<Pick<NotesPageProps, 'onNavigate'>> = ({ onNavigate }) => {
  const app = App.useApp();
  const messageApi = typeof app.message?.success === 'function' ? app.message : message;
  const messageApiRef = useRef(messageApi);
  messageApiRef.current = messageApi;
  const modalApi = typeof app.modal?.confirm === 'function' ? app.modal : Modal;
  const notesAPI = useMemo(() => getNotesAPI(), []);
  const {
    fileTree,
    activeFile,
    fileContent,
    draftContent,
    isLoading,
    saveState,
    isExternalLeaseLocked,
    missingTarget,
    writeConflict,
    openFile,
    updateDraft,
    flushPendingSave,
    recreateMissingTarget,
    discardMissingTarget,
    resolveWriteConflict,
    createFile,
    renameNode,
    deleteNode,
    consumeLastDeleteUndoToken,
    deleteFolderKeepNotes,
    undoDelete,
    moveNode,
    rootPath,
    loadTree,
    setRoot,
  } = useFileSystem();

  const [searchQuery, setSearchQuery] = useState('');
  const [scheduleSettings, setScheduleSettings] = useState<AppSettings | null>(null);

  useEffect(() => {
    let alive = true;
    const syncSettings = () => {
      void readSettingsSnapshot()
        .then((settings) => {
          if (alive) {
            setScheduleSettings(settings);
          }
        })
        .catch(() => undefined);
    };
    syncSettings();
    const handleDbUpdated = (event: Event) => {
      const detail = (event as CustomEvent<{ key?: string } | undefined>).detail;
      if (!detail?.key || detail.key === 'settings' || detail.key === 'all') {
        syncSettings();
      }
    };
    window.addEventListener(DB_UPDATED_EVENT, handleDbUpdated as EventListener);
    return () => {
      alive = false;
      window.removeEventListener(DB_UPDATED_EVENT, handleDbUpdated as EventListener);
    };
  }, []);
  const [searchResults, setSearchResults] = useState<NoteSearchResult[]>([]);
  const [searchState, setSearchState] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [createType, setCreateType] = useState<'file' | 'directory'>('file');
  const [createParentPath, setCreateParentPath] = useState<string | null>(null);
  const [browsingExpandedKeys, setBrowsingExpandedKeys] = useState<React.Key[]>([]);
  const [sidebarWidth, setSidebarWidth] = useState(() => readSharedSidebarWidth());
  const [stageWidth, setStageWidth] = useState(0);
  const [isNarrowStage, setIsNarrowStage] = useState(false);
  const handleWideSidebarOpenChange = useCallback((nextOpen: boolean) => {
    writeSharedSidebarCollapsed(!nextOpen);
  }, []);
  const handleWideOutlineOpenChange = useCallback((nextOpen: boolean) => {
    writeSharedOutlineOpen(nextOpen);
  }, []);
  const sidebarRail = useResponsiveRailState({
    isNarrow: isNarrowStage,
    defaultWideOpen: () => !readSharedSidebarCollapsed(),
    onWideOpenChange: handleWideSidebarOpenChange,
  });
  const outlineRail = useResponsiveRailState({
    isNarrow: isNarrowStage,
    defaultWideOpen: () => readSharedOutlineOpen(),
    onWideOpenChange: handleWideOutlineOpenChange,
  });
  const {
    open: sidebarRailOpen,
    setOpen: setSidebarRailOpen,
    closeNarrow: closeSidebarNarrow,
  } = sidebarRail;
  const {
    open: isOutlineOpen,
    setOpen: setOutlineRailOpen,
    closeNarrow: closeOutlineNarrow,
  } = outlineRail;
  const isSidebarCollapsed = !sidebarRailOpen;
  const [isWorkspacePanelOpen, setIsWorkspacePanelOpen] = useState(false);
  const [workspacePanelStyle, setWorkspacePanelStyle] = useState<React.CSSProperties | null>(null);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [sortBy, setSortBy] = useState<'time' | 'name'>('time');
  const [starredOnly, setStarredOnly] = useState(false);
  const [starredPaths, setStarredPaths] = useState<Set<string>>(() => new Set());
  const [editorTitle, setEditorTitle] = useState('');
  const [showTags, setShowTags] = useState(() => localStorage.getItem(NOTES_SHOW_TAGS_KEY) === 'true');
  const [fontFamily, setFontFamily] = useState<WorkspaceFontFamily>(() => readSharedFontFamily());
  const [fontSize, setFontSize] = useState<WorkspaceFontSize>(() => readSharedFontSize());
  const [editorDisplayMode, setEditorDisplayMode] = useState<NotesEditorDisplayMode>(() => readStoredDisplayMode());
  const [nonEmptyDeleteTarget, setNonEmptyDeleteTarget] = useState<{
    path: string;
    name: string;
    fileCount: number;
  } | null>(null);
  const [isDeletingFolder, setIsDeletingFolder] = useState(false);
  const [notesToast, setNotesToast] = useState<{ message: string; undoToken?: string } | null>(null);
  const [treeExpandSignal, setTreeExpandSignal] = useState(0);
  const [treeCollapseSignal, setTreeCollapseSignal] = useState(0);
  const [noteTags, setNoteTags] = useState<Record<string, string[]>>({});
  const [tagInput, setTagInput] = useState('');
  const [isCreatingFolderInline, setIsCreatingFolderInline] = useState(false);
  const [inlineFolderName, setInlineFolderName] = useState('');
  const [isTreeRootDropOver, setIsTreeRootDropOver] = useState(false);
  const treeScrollbar = useTransientScrollbar();

  const shellRef = useRef<HTMLDivElement | null>(null);
  const stageWidthRef = useRef(0);
  const showOutlineRailRef = useRef(false);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const workspaceMenuRef = useRef<HTMLButtonElement | null>(null);
  const workspacePanelRef = useRef<HTMLDivElement | null>(null);
  const searchRequestIdRef = useRef(0);
  const sidebarWidthRef = useRef(sidebarWidth);
  const sidebarResizeCleanupRef = useRef<(() => void) | null>(null);
  const internalTreeDragSourceRef = useRef<string | null>(null);
  const isExportingPdfRef = useRef(false);
  const isCreatingRef = useRef(false);
  const isRenamingTitleRef = useRef(false);
  const selectingRootRef = useRef(false);
  const isSwitchingRootRef = useRef(false);
  const isRecoveringMissingTargetRef = useRef(false);
  const [isRecoveringMissingTarget, setIsRecoveringMissingTarget] = useState(false);
  const isResolvingWriteConflictRef = useRef(false);
  const [isResolvingWriteConflict, setIsResolvingWriteConflict] = useState(false);
  const [pendingSwitchAfterMissingTarget, setPendingSwitchAfterMissingTarget] = useState<string | null>(null);
  const deleteConfirmOpenRef = useRef(false);
  const pendingPathOpsRef = useRef<Set<string>>(new Set());
  const importQueueRef = useRef<Promise<void>>(Promise.resolve());
  const lastOpenRootAtRef = useRef(0);
  const activeFileRef = useRef<string | null>(activeFile);
  activeFileRef.current = activeFile;
  const rootPathRef = useRef(rootPath);
  rootPathRef.current = rootPath;
  const metaWorkspaceEpochRef = useRef(0);
  const noteTagsRef = useRef<Record<string, string[]>>(noteTags);
  const starredPathsRef = useRef<Set<string>>(starredPaths);
  const metaQueueRef = useRef<Promise<void>>(Promise.resolve());
  const metaLoadedRef = useRef(false);
  const metaLoadStateRef = useRef<'loading' | 'ready' | 'failed'>('loading');
  const metaReadPromiseRef = useRef<Promise<void>>(Promise.resolve());
  const loadedDiskMetaRef = useRef<{ tags: Record<string, string[]>; starred: Set<string> } | null>(null);
  const pendingMetaPathMigrationsRef = useRef<Array<{ oldPath: string; newPath: string | null }>>([]);
  const preLoadEditedTagKeysRef = useRef<Set<string>>(new Set());
  const preLoadEditedStarKeysRef = useRef<Set<string>>(new Set());
  const pendingMetaWritesRef = useRef(0);
  const metaReadSeqRef = useRef(0);
  const skipInlineFolderBlurRef = useRef(false);
  const inlineFolderCreatingRef = useRef(false);
  const isDeletingFolderRef = useRef(false);
  const isUndoingDeleteRef = useRef(false);
  const notesToastTimerRef = useRef<number | null>(null);
  const notesToastSeqRef = useRef(0);
  const deleteConfirmRef = useRef<{ destroy: () => void } | null>(null);
  const prevRootPathForSearchRef = useRef(rootPath);
  const editorSessionIdRef = useRef(0);
  const prevActiveFileRef = useRef<string | null>(activeFile);
  const pendingPathMigrationRef = useRef<{ from: string; to: string } | null>(null);
  const [createForm] = Form.useForm();

  if (prevActiveFileRef.current !== activeFile) {
    const prevActive = prevActiveFileRef.current;
    const pendingMigration = pendingPathMigrationRef.current;
    const isMigratedInPlace = Boolean(
      prevActive &&
      activeFile &&
      pendingMigration &&
      (isSamePath(prevActive, pendingMigration.from) || isDescendantPath(prevActive, pendingMigration.from)) &&
      isSamePath(activeFile, rewritePathPrefix(prevActive, pendingMigration.from, pendingMigration.to)),
    );

    prevActiveFileRef.current = activeFile;

    if (isMigratedInPlace) {
      pendingPathMigrationRef.current = null;
    } else if (!prevActive || !activeFile || !isSamePath(prevActive, activeFile)) {
      pendingPathMigrationRef.current = null;
      editorSessionIdRef.current += 1;
    } else {
      pendingPathMigrationRef.current = null;
    }
  }

  const editorSessionKey = `note-session-${editorSessionIdRef.current}`;

  const trimmedSearchQuery = searchQuery.trim();
  const isSearchMode = trimmedSearchQuery.length > 0;
  const activeRelativePath = useMemo(() => getRelativePath(activeFile, rootPath), [activeFile, rootPath]);
  const workspaceName = useMemo(() => (rootPath ? getBasename(rootPath) : '未设置笔记文件夹'), [rootPath]);
  const activeTags = useMemo(() => {
    if (!activeFile) return [];
    const targetKey = normalizePathKey(activeFile);
    for (const [entryPath, tags] of Object.entries(noteTags)) {
      if (normalizePathKey(entryPath) === targetKey) {
        return tags;
      }
    }
    return [];
  }, [activeFile, noteTags]);

  const buildNoteMetaDocs = useCallback(
    (tagsMap: Record<string, string[]>, starredSet: Set<string>, targetRootPath: string) => {
      const normalizedTagsMap = new Map<string, { path: string; tags: string[] }>();
      Object.entries(tagsMap).forEach(([absolutePath, tags]) => {
        normalizedTagsMap.set(normalizePathKey(absolutePath), { path: absolutePath, tags });
      });
      const normalizedStarredMap = new Map<string, string>();
      starredSet.forEach((absolutePath) => {
        normalizedStarredMap.set(normalizePathKey(absolutePath), absolutePath);
      });
      const allKeys = new Set([
        ...Array.from(normalizedTagsMap.keys()),
        ...Array.from(normalizedStarredMap.keys()),
      ]);
      const docs: Record<string, { tags: string[]; starred?: boolean }> = {};
      allKeys.forEach((key) => {
        const absolutePath = normalizedTagsMap.get(key)?.path ?? normalizedStarredMap.get(key);
        if (!absolutePath) return;
        const relativePath = getRelativePath(absolutePath, targetRootPath);
        if (!relativePath) return;
        const tags = normalizedTagsMap.get(key)?.tags ?? [];
        const starred = normalizedStarredMap.has(key);
        if (tags.length === 0 && !starred) return;
        docs[relativePath] = {
          tags,
          ...(starred ? { starred: true } : {}),
        };
      });
      return docs;
    },
    [],
  );

  const drainPendingMetaWrites = useCallback(async () => {
    while (true) {
      const currentQueue = metaQueueRef.current;
      await currentQueue.catch(() => undefined);
      if (currentQueue === metaQueueRef.current) {
        break;
      }
    }
  }, []);

  const persistNoteMeta = useCallback(
    async (
      nextTags: Record<string, string[]>,
      nextStarred: Set<string>,
      previousTags?: Record<string, string[]>,
      previousStarred?: Set<string>,
      patchDocs?: Record<string, NoteMetaEntry | null>,
    ) => {
      const prevTagsSnapshot = previousTags ?? noteTagsRef.current;
      const prevStarredSnapshot = previousStarred ?? starredPathsRef.current;
      if (isSwitchingRootRef.current) return;
      if (metaLoadStateRef.current === 'failed') {
        messageApi.warning('读取笔记标签与星标失败，为避免覆盖原配置，已暂停保存标记');
        return;
      }
      const mutationSeq = ++metaReadSeqRef.current;
      noteTagsRef.current = nextTags;
      starredPathsRef.current = nextStarred;
      setNoteTags(nextTags);
      setStarredPaths(nextStarred);
      if (!rootPath || !notesAPI.writeMeta) return;
      const capturedRootPath = rootPath;
      const capturedEpoch = metaWorkspaceEpochRef.current;
      const wasLoadedBeforeMutation = metaLoadedRef.current;
      pendingMetaWritesRef.current += 1;
      const task = async () => {
        try {
          if (!metaLoadedRef.current) {
            await metaReadPromiseRef.current;
          }
          if (
            metaWorkspaceEpochRef.current !== capturedEpoch
            || !isSamePath(rootPathRef.current, capturedRootPath)
          ) {
            return;
          }
          if (metaLoadStateRef.current === 'failed') {
            if (metaReadSeqRef.current === mutationSeq) {
              noteTagsRef.current = prevTagsSnapshot;
              starredPathsRef.current = prevStarredSnapshot;
              setNoteTags(prevTagsSnapshot);
              setStarredPaths(prevStarredSnapshot);
            }
            messageApi.warning('读取笔记标签与星标失败，为避免覆盖原配置，已暂停保存标记');
            return;
          }
          // NOTES-7: 初始 readMeta 完成时已将待迁移路径与首载前本地修改合并进当前 ref；
          // 因此在首载前排队的写入直接使用已水合后的最新 ref，避免覆盖路径迁移结果。
          const mergedTags = wasLoadedBeforeMutation ? nextTags : noteTagsRef.current;
          const mergedStarred = wasLoadedBeforeMutation ? nextStarred : starredPathsRef.current;
          const useIncrementalMerge = Boolean(wasLoadedBeforeMutation && patchDocs && Object.keys(patchDocs).length > 0);
          const payload = useIncrementalMerge
            ? {
                version: 1 as const,
                docs: patchDocs!,
                expectedRootPath: capturedRootPath,
                merge: true as const,
              }
            : {
                version: 1 as const,
                docs: buildNoteMetaDocs(mergedTags, mergedStarred, capturedRootPath),
                expectedRootPath: capturedRootPath,
              };
          const res = await notesAPI.writeMeta!(payload);
          if (res && typeof res === 'object' && 'code' in res && res.code === 'STALE_NOTES_ROOT') {
            return;
          }
          if (res && typeof res === 'object' && 'success' in res && !res.success) {
            throw new Error((res as { error?: string }).error || '保存笔记元数据失败');
          }
          loadedDiskMetaRef.current = { tags: mergedTags, starred: new Set(mergedStarred) };
        } catch (error) {
          if (
            metaWorkspaceEpochRef.current === capturedEpoch
            && metaReadSeqRef.current === mutationSeq
          ) {
            const rollbackTags = wasLoadedBeforeMutation
              ? prevTagsSnapshot
              : (loadedDiskMetaRef.current?.tags ?? prevTagsSnapshot);
            const rollbackStarred = wasLoadedBeforeMutation
              ? prevStarredSnapshot
              : new Set(loadedDiskMetaRef.current?.starred ?? prevStarredSnapshot);
            noteTagsRef.current = rollbackTags;
            starredPathsRef.current = rollbackStarred;
            setNoteTags(rollbackTags);
            setStarredPaths(rollbackStarred);
          }
          messageApi.error(toAppUserFriendlyError(error, '保存标签或星标失败'));
        } finally {
          pendingMetaWritesRef.current = Math.max(0, pendingMetaWritesRef.current - 1);
        }
      };
      metaQueueRef.current = metaQueueRef.current.then(task, task);
      await metaQueueRef.current;
    },
    [buildNoteMetaDocs, messageApi, notesAPI, rootPath],
  );

  const migrateMetaForPathChange = useCallback(
    (oldPath: string, newPath: string | null) => {
      if (metaLoadStateRef.current === 'failed') {
        return;
      }
      const prevTags = noteTagsRef.current;
      const prevStarred = starredPathsRef.current;
      const { tags: nextTags, starred: nextStarred } = applyPathMigrationsToMeta(
        prevTags,
        prevStarred,
        [{ oldPath, newPath }],
      );

      if (!metaLoadedRef.current) {
        // NOTES-7: 首载尚未结束时记录路径迁移日志；等 readMeta 返回后对磁盘快照应用全部迁移，
        // 避免用首载前的旧路径覆盖主进程已迁移好的 note-meta.json。
        pendingMetaPathMigrationsRef.current.push({ oldPath, newPath });
        preLoadEditedTagKeysRef.current = relocateNormalizedPathKeySet(
          preLoadEditedTagKeysRef.current,
          oldPath,
          newPath,
        );
        preLoadEditedStarKeysRef.current = relocateNormalizedPathKeySet(
          preLoadEditedStarKeysRef.current,
          oldPath,
          newPath,
        );
        noteTagsRef.current = nextTags;
        starredPathsRef.current = nextStarred;
        setNoteTags(nextTags);
        setStarredPaths(nextStarred);
        if (isSwitchingRootRef.current || !rootPath || !notesAPI.writeMeta) return;
        const capturedRootPath = rootPath;
        const capturedEpoch = metaWorkspaceEpochRef.current;
        metaReadSeqRef.current += 1;
        pendingMetaWritesRef.current += 1;
        const task = async () => {
          try {
            await metaReadPromiseRef.current;
            if (
              metaWorkspaceEpochRef.current !== capturedEpoch
              || !isSamePath(rootPathRef.current, capturedRootPath)
            ) {
              return;
            }
            if (metaLoadStateRef.current === 'failed') {
              return;
            }
            if (
              loadedDiskMetaRef.current === null
              && Object.keys(noteTagsRef.current).length === 0
              && starredPathsRef.current.size === 0
            ) {
              return;
            }
            const currentTags = noteTagsRef.current;
            const currentStarred = starredPathsRef.current;
            const docs = buildNoteMetaDocs(currentTags, currentStarred, capturedRootPath);
            const res = await notesAPI.writeMeta!({
              version: 1,
              docs,
              expectedRootPath: capturedRootPath,
            });
            if (res && typeof res === 'object' && 'code' in res && res.code === 'STALE_NOTES_ROOT') {
              return;
            }
            if (res && typeof res === 'object' && 'success' in res && !res.success) {
              throw new Error((res as { error?: string }).error || '保存笔记元数据失败');
            }
            loadedDiskMetaRef.current = { tags: currentTags, starred: new Set(currentStarred) };
          } catch (error) {
            messageApi.error(toAppUserFriendlyError(error, '保存标签或星标失败'));
          } finally {
            pendingMetaWritesRef.current = Math.max(0, pendingMetaWritesRef.current - 1);
          }
        };
        metaQueueRef.current = metaQueueRef.current.then(task, task);
        return;
      }

      const patchDocs: Record<string, NoteMetaEntry | null> = {};
      if (rootPath) {
        const prevDocs = buildNoteMetaDocs(prevTags, prevStarred, rootPath);
        const nextDocs = buildNoteMetaDocs(nextTags, nextStarred, rootPath);
        for (const relKey of Object.keys(prevDocs)) {
          if (!(relKey in nextDocs)) {
            patchDocs[relKey] = null;
          }
        }
        for (const [relKey, entry] of Object.entries(nextDocs)) {
          const prevEntry = prevDocs[relKey];
          if (
            !prevEntry
            || prevEntry.starred !== entry.starred
            || JSON.stringify(prevEntry.tags) !== JSON.stringify(entry.tags)
          ) {
            patchDocs[relKey] = entry;
          }
        }
      }
      if (Object.keys(patchDocs).length === 0) {
        return;
      }
      void persistNoteMeta(nextTags, nextStarred, prevTags, prevStarred, patchDocs);
    },
    [buildNoteMetaDocs, messageApi, notesAPI, persistNoteMeta, rootPath],
  );

  const updateActiveTags = (updater: (tags: string[]) => string[]) => {
    if (!activeFile) return;
    if (metaLoadStateRef.current === 'failed') {
      messageApi.warning('读取笔记标签与星标失败，为避免覆盖原配置，已暂停保存标记');
      return;
    }
    const activeKey = normalizePathKey(activeFile);
    if (!metaLoadedRef.current) {
      preLoadEditedTagKeysRef.current.add(activeKey);
    }
    const prevTags = noteTagsRef.current;
    const prevStarred = starredPathsRef.current;
    let currentActiveTags: string[] = [];
    const nextTagsMap: Record<string, string[]> = {};
    Object.entries(prevTags).forEach(([entryPath, tags]) => {
      if (normalizePathKey(entryPath) === activeKey) {
        currentActiveTags = tags;
      } else {
        nextTagsMap[entryPath] = tags;
      }
    });
    const nextTags = updater(currentActiveTags).slice(0, 20);
    if (nextTags.length > 0) {
      nextTagsMap[activeFile] = nextTags;
    }
    const isStarred = Array.from(prevStarred).some((entryPath) => normalizePathKey(entryPath) === activeKey);
    const relPath = rootPath ? getRelativePath(activeFile, rootPath) : null;
    const patchDocs = relPath
      ? {
          [relPath]: nextTags.length === 0 && !isStarred
            ? null
            : { tags: nextTags, ...(isStarred ? { starred: true } : {}) },
        }
      : undefined;
    void persistNoteMeta(nextTagsMap, prevStarred, prevTags, prevStarred, patchDocs);
  };

  useEffect(() => {
    const clamped = writeSharedSidebarWidth(sidebarWidth);
    sidebarWidthRef.current = clamped;
  }, [sidebarWidth]);

  useEffect(() => {
    writeSharedFontFamily(fontFamily);
  }, [fontFamily]);

  useEffect(() => {
    writeSharedFontSize(fontSize);
  }, [fontSize]);

  useEffect(() => {
    safeLocalStorageSetItem(NOTES_SHOW_TAGS_KEY, String(showTags));
  }, [showTags]);

  useEffect(() => {
    const unsubscribeBeforeQuit = window.electronAPI?.onBeforeQuitFlush?.(async () => {
      await metaQueueRef.current.catch(() => undefined);
    });
    return () => {
      unsubscribeBeforeQuit?.();
    };
  }, []);

  useEffect(() => () => {
    deleteConfirmRef.current?.destroy();
    deleteConfirmRef.current = null;
    deleteConfirmOpenRef.current = false;
    searchRequestIdRef.current += 1;
  }, []);

  useEffect(() => {
    const capturedEpoch = ++metaWorkspaceEpochRef.current;
    metaLoadedRef.current = false;
    metaLoadStateRef.current = 'loading';
    loadedDiskMetaRef.current = null;
    pendingMetaPathMigrationsRef.current = [];
    preLoadEditedTagKeysRef.current.clear();
    preLoadEditedStarKeysRef.current.clear();
    const seq = ++metaReadSeqRef.current;
    noteTagsRef.current = {};
    starredPathsRef.current = new Set();
    setNoteTags({});
    setStarredPaths(new Set());
    if (!rootPath) {
      metaLoadedRef.current = true;
      metaLoadStateRef.current = 'ready';
      metaReadPromiseRef.current = Promise.resolve();
      return undefined;
    }
    let cancelled = false;
    if (!notesAPI.readMeta) {
      metaLoadedRef.current = true;
      metaLoadStateRef.current = 'ready';
      metaReadPromiseRef.current = Promise.resolve();
      return undefined;
    }

    const applyReadMeta = async (expectedSeq: number, isInitial: boolean) => {
      try {
        const result = await notesAPI.readMeta!();
        if (cancelled || capturedEpoch !== metaWorkspaceEpochRef.current) return;
        if (!result.success || !result.meta) {
          metaLoadStateRef.current = 'failed';
          if (isInitial) {
            messageApiRef.current.warning(
              toAppUserFriendlyError(
                result.error,
                '读取笔记标签与星标失败，为避免覆盖原配置，已暂停保存标记',
              ),
            );
          }
          return;
        }
        metaLoadStateRef.current = 'ready';
        if (result.warning) {
          messageApiRef.current.warning(result.warning);
        }
        const rawTags: Record<string, string[]> = {};
        const rawStarred = new Set<string>();
        Object.entries(result.meta.docs).forEach(([relativePath, entry]) => {
          const absPath = joinPath(rootPath, relativePath);
          if (!isDescendantPath(absPath, rootPath)) {
            return;
          }
          if (entry.tags?.length) {
            rawTags[absPath] = entry.tags;
          }
          if (entry.starred) {
            rawStarred.add(absPath);
          }
        });

        if (isInitial) {
          const pendingMigrations = pendingMetaPathMigrationsRef.current;
          pendingMetaPathMigrationsRef.current = [];
          const { tags: migratedTags, starred: migratedStarred } = pendingMigrations.length > 0
            ? applyPathMigrationsToMeta(rawTags, rawStarred, pendingMigrations)
            : { tags: rawTags, starred: rawStarred };
          loadedDiskMetaRef.current = { tags: migratedTags, starred: new Set(migratedStarred) };

          const localTags = noteTagsRef.current;
          const localStarred = starredPathsRef.current;
          const localTagKeys = new Set(Object.keys(localTags).map((p) => normalizePathKey(p)));
          const localStarKeys = new Set(Array.from(localStarred).map((p) => normalizePathKey(p)));
          const editedTagKeys = preLoadEditedTagKeysRef.current;
          const editedStarKeys = preLoadEditedStarKeysRef.current;

          const mergedTags: Record<string, string[]> = { ...localTags };
          Object.entries(migratedTags).forEach(([absPath, tags]) => {
            const key = normalizePathKey(absPath);
            if (!localTagKeys.has(key) && !editedTagKeys.has(key)) {
              mergedTags[absPath] = tags;
            }
          });
          const mergedStarred = new Set(localStarred);
          migratedStarred.forEach((absPath) => {
            const key = normalizePathKey(absPath);
            if (!localStarKeys.has(key) && !editedStarKeys.has(key)) {
              mergedStarred.add(absPath);
            }
          });

          editedTagKeys.clear();
          editedStarKeys.clear();
          noteTagsRef.current = mergedTags;
          starredPathsRef.current = mergedStarred;
          setNoteTags(mergedTags);
          setStarredPaths(mergedStarred);
          return;
        }

        if (expectedSeq !== metaReadSeqRef.current || pendingMetaWritesRef.current > 0) return;
        loadedDiskMetaRef.current = { tags: rawTags, starred: new Set(rawStarred) };
        noteTagsRef.current = rawTags;
        starredPathsRef.current = rawStarred;
        setNoteTags(rawTags);
        setStarredPaths(rawStarred);
      } catch (error) {
        if (!cancelled && capturedEpoch === metaWorkspaceEpochRef.current) {
          metaLoadStateRef.current = 'failed';
          if (isInitial) {
            messageApiRef.current.warning(
              toAppUserFriendlyError(
                error,
                '读取笔记标签与星标失败，为避免覆盖原配置，已暂停保存标记',
              ),
            );
          }
        }
      } finally {
        if (!cancelled && isInitial) {
          pendingMetaPathMigrationsRef.current = [];
          preLoadEditedTagKeysRef.current.clear();
          preLoadEditedStarKeysRef.current.clear();
          metaLoadedRef.current = true;
        }
      }
    };

    const initialPromise = applyReadMeta(seq, true);
    metaReadPromiseRef.current = initialPromise;

    const unsubscribeChanged = notesAPI.onChanged?.(() => {
      if (cancelled || !metaLoadedRef.current || pendingMetaWritesRef.current > 0) return;
      const refreshSeq = ++metaReadSeqRef.current;
      void applyReadMeta(refreshSeq, false);
    });

    return () => {
      cancelled = true;
      unsubscribeChanged?.();
    };
  }, [notesAPI, rootPath]);

  useEffect(() => {
    if (!activeFile) {
      setEditorTitle('');
      return;
    }
    setEditorTitle(stripMarkdownExtension(getBasename(activeFile)));
  }, [activeFile]);

  useEffect(() => {
    if (trimmedSearchQuery) {
      setIsSearchOpen(true);
    }
  }, [trimmedSearchQuery]);

  useEffect(() => {
    if (!isSearchOpen) return;
    const frame = window.requestAnimationFrame(() => {
      const input = document.getElementById('notes-search-input') as HTMLInputElement | null;
      input?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [isSearchOpen]);

  useEffect(() => {
    const handleQuickSearch = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'f') return;
      if (event.defaultPrevented || event.repeat || hasVisibleAntdOverlay()) return;
      event.preventDefault();
      setIsWorkspacePanelOpen(false);
      if (isNarrowStage) {
        closeOutlineNarrow();
      }
      setSidebarRailOpen(true);
      setIsSearchOpen(true);
    };
    window.addEventListener('keydown', handleQuickSearch);
    return () => window.removeEventListener('keydown', handleQuickSearch);
  }, [closeOutlineNarrow, isNarrowStage, setSidebarRailOpen]);

  const updateWorkspacePanelPosition = useCallback(() => {
    const anchor = workspaceMenuRef.current;
    if (!anchor) {
      return;
    }

    const anchorRect = anchor.getBoundingClientRect();
    const panelWidth = Math.max(220, Math.min(320, window.innerWidth - 48));
    const panelHeight = workspacePanelRef.current?.offsetHeight ?? 220;

    let left = anchorRect.right - panelWidth;
    left = Math.min(Math.max(left, 24), window.innerWidth - panelWidth - 24);

    let top = anchorRect.bottom + 10;
    if (top + panelHeight > window.innerHeight - 24) {
      top = Math.max(24, anchorRect.top - panelHeight - 10);
    }

    setWorkspacePanelStyle({
      position: 'fixed',
      top,
      left,
      right: 'auto',
      width: panelWidth,
      maxWidth: 'calc(100dvw - 48px)',
      zIndex: 1200,
    });
  }, []);

  useEffect(() => {
    if (!isWorkspacePanelOpen) {
      setWorkspacePanelStyle(null);
      return;
    }

    updateWorkspacePanelPosition();

    const handlePointerDown = (event: MouseEvent) => {
      if (!(event.target instanceof Node)) {
        return;
      }

      if (workspaceMenuRef.current?.contains(event.target) || workspacePanelRef.current?.contains(event.target)) {
        return;
      }

      setIsWorkspacePanelOpen(false);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      if (event.key === 'Escape') {
        if (hasVisibleAntdOverlay()) return;
        event.preventDefault();
        event.stopPropagation();
        setIsWorkspacePanelOpen(false);
      }
    };

    const handleViewportChange = () => {
      updateWorkspacePanelPosition();
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleViewportChange);
    window.addEventListener('scroll', handleViewportChange, true);

    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleViewportChange);
      window.removeEventListener('scroll', handleViewportChange, true);
    };
  }, [isWorkspacePanelOpen, updateWorkspacePanelPosition]);

  useLayoutEffect(() => {
    const shell = shellRef.current;
    if (!shell) return;
    const readShellWidth = () => {
      const rectWidth = shell.getBoundingClientRect().width;
      return rectWidth > 0 ? rectWidth : shell.clientWidth;
    };
    const syncNarrow = (width: number) => {
      if (width <= 0) return;
      stageWidthRef.current = width;
      setStageWidth((prev) => (prev === width ? prev : width));
      setIsNarrowStage(width < 1060);
    };
    syncNarrow(readShellWidth());
    if (typeof ResizeObserver === 'undefined') {
      const onResize = () => syncNarrow(readShellWidth());
      window.addEventListener('resize', onResize);
      return () => window.removeEventListener('resize', onResize);
    }
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      const entryWidth = entry?.borderBoxSize?.[0]?.inlineSize ?? entry?.contentRect?.width;
      const width = typeof entryWidth === 'number' && entryWidth > 0 ? entryWidth : readShellWidth();
      syncNarrow(width);
    });
    observer.observe(shell);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const isNarrowOutlineOpen = Boolean(activeFile && isOutlineOpen);
    if (!isNarrowStage || (isSidebarCollapsed && !isNarrowOutlineOpen)) return;
    const handleEsc = (event: KeyboardEvent) => {
      if (event.repeat || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      if (event.key === 'Escape') {
        if (hasVisibleAntdOverlay()) return;
        event.preventDefault();
        event.stopPropagation();
        setIsWorkspacePanelOpen(false);
        closeSidebarNarrow();
        closeOutlineNarrow();
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [activeFile, closeOutlineNarrow, closeSidebarNarrow, isNarrowStage, isOutlineOpen, isSidebarCollapsed]);

  useEffect(() => {
    if (prevRootPathForSearchRef.current !== rootPath) {
      prevRootPathForSearchRef.current = rootPath;
      searchRequestIdRef.current += 1;
      setSearchQuery('');
      setSearchResults([]);
      setSearchState('idle');
      setIsSearchOpen(false);
    }
  }, [rootPath]);

  useEffect(() => {
    if (!trimmedSearchQuery) {
      setSearchState('idle');
      setSearchResults([]);
      return;
    }

    const requestId = searchRequestIdRef.current + 1;
    searchRequestIdRef.current = requestId;
    setSearchState('loading');

    const timer = window.setTimeout(async () => {
      try {
        const result = await notesAPI.search(trimmedSearchQuery, { limit: 50 });
        if (requestId !== searchRequestIdRef.current) {
          return;
        }

        if (!result.success) {
          setSearchState('error');
          setSearchResults([]);
          messageApi.error(toAppUserFriendlyError(result.error, '搜索失败'));
          return;
        }

        setSearchState('success');
        setSearchResults(result.results || []);
      } catch (error) {
        if (requestId !== searchRequestIdRef.current) {
          return;
        }
        setSearchState('error');
        setSearchResults([]);
        messageApi.error(toAppUserFriendlyError(error, '搜索失败'));
      }
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timer);
      searchRequestIdRef.current += 1;
    };
  }, [messageApi, notesAPI, trimmedSearchQuery]);

  useEffect(() => {
    setIsWorkspacePanelOpen(false);
  }, [rootPath, isSidebarCollapsed]);

  useEffect(() => {
    if (!activeFile) {
      return;
    }

    const nextKeys = findAncestorKeys(fileTree, activeFile);
    if (nextKeys.length > 0) {
      setBrowsingExpandedKeys((prev) => Array.from(new Set([...prev, ...nextKeys])));
    }
  }, [activeFile, fileTree]);

  const buildRenamedPath = (target: RenameTarget, rawName: string): string => {
    const parentPath = getDirname(target.path);
    const normalizedName =
      target.type === 'file'
        ? normalizeNoteFileName(rawName)
        : rawName.trim();

    return joinPath(parentPath, normalizedName);
  };

  useEffect(() => {
    const handleDisplayModeChanged = (event: Event) => {
      const nextMode = (event as CustomEvent<{ mode?: NotesEditorDisplayMode }>).detail?.mode;
      if (nextMode === 'narrow' || nextMode === 'wide') {
        setEditorDisplayMode(nextMode);
      }
    };
    window.addEventListener('notes-display-mode-changed', handleDisplayModeChanged);
    return () => window.removeEventListener('notes-display-mode-changed', handleDisplayModeChanged);
  }, []);

  useEffect(() => () => {
    if (notesToastTimerRef.current !== null) {
      window.clearTimeout(notesToastTimerRef.current);
      notesToastTimerRef.current = null;
    }
  }, []);

  const clearNotesToast = useCallback(() => {
    notesToastSeqRef.current += 1;
    if (notesToastTimerRef.current !== null) {
      window.clearTimeout(notesToastTimerRef.current);
      notesToastTimerRef.current = null;
    }
    setNotesToast(null);
  }, []);

  const showNotesToast = useCallback((text: string, undoToken?: string) => {
    const seq = ++notesToastSeqRef.current;
    if (notesToastTimerRef.current !== null) {
      window.clearTimeout(notesToastTimerRef.current);
      notesToastTimerRef.current = null;
    }
    setNotesToast({ message: text, undoToken });
    notesToastTimerRef.current = window.setTimeout(() => {
      if (notesToastSeqRef.current !== seq) return;
      notesToastTimerRef.current = null;
      setNotesToast(null);
    }, 8000);
  }, []);

  const reloadMetaFromDisk = useCallback(async () => {
    if (!rootPath || !notesAPI.readMeta) return;
    const capturedRootPath = rootPath;
    const capturedEpoch = metaWorkspaceEpochRef.current;
    try {
      const result = await notesAPI.readMeta();
      if (
        metaWorkspaceEpochRef.current !== capturedEpoch
        || !isSamePath(rootPathRef.current, capturedRootPath)
        || !result.success
        || !result.meta
      ) {
        return;
      }
      metaLoadStateRef.current = 'ready';
      const rawTags: Record<string, string[]> = {};
      const rawStarred = new Set<string>();
      Object.entries(result.meta.docs).forEach(([relativePath, entry]) => {
        const absPath = joinPath(capturedRootPath, relativePath);
        if (!isDescendantPath(absPath, capturedRootPath)) {
          return;
        }
        if (entry.tags?.length) {
          rawTags[absPath] = entry.tags;
        }
        if (entry.starred) {
          rawStarred.add(absPath);
        }
      });
      loadedDiskMetaRef.current = { tags: rawTags, starred: new Set(rawStarred) };
      noteTagsRef.current = rawTags;
      starredPathsRef.current = rawStarred;
      setNoteTags(rawTags);
      setStarredPaths(rawStarred);
    } catch {
      // 忽略刷新元数据时偶发错误，保持当前状态
    }
  }, [notesAPI, rootPath]);

  const handleUndoDelete = useCallback(async (undoToken: string) => {
    if (isUndoingDeleteRef.current || !undoDelete) return;
    isUndoingDeleteRef.current = true;
    const capturedEpoch = metaWorkspaceEpochRef.current;
    clearNotesToast();
    const toastSeqAtStart = notesToastSeqRef.current;
    try {
      await drainPendingMetaWrites();
      const result = await undoDelete(undoToken);
      if (result.success) {
        await reloadMetaFromDisk();
        if (
          metaWorkspaceEpochRef.current === capturedEpoch
          && notesToastSeqRef.current === toastSeqAtStart
        ) {
          showNotesToast('已撤销删除');
        }
      }
    } catch (error) {
      messageApi.error(toAppUserFriendlyError(error, '撤销删除失败'));
    } finally {
      isUndoingDeleteRef.current = false;
    }
  }, [clearNotesToast, drainPendingMetaWrites, messageApi, reloadMetaFromDisk, showNotesToast, undoDelete]);

  const createNestedDirectories = async (
    baseDir: string,
    segments: string[],
  ): Promise<{ finalPath: string; expandedPaths: string[] } | null> => {
    let currentPath = baseDir;
    const expandedPaths: string[] = [baseDir];
    for (const segment of segments) {
      currentPath = joinPath(currentPath, segment);
      const existing = findNodeByPath(fileTree, currentPath);
      if (existing) {
        if (existing.isLeaf) {
          messageApi.warning(`已存在同名笔记「${segment}」，无法创建文件夹`);
          return null;
        }
        expandedPaths.push(currentPath);
        continue;
      }
      const created = await createFile(currentPath, 'directory');
      if (created === false) {
        return null;
      }
      expandedPaths.push(currentPath);
    }
    return { finalPath: currentPath, expandedPaths };
  };

  const hasOverlappingPendingPath = (candidates: string[]): boolean => {
    for (const activePath of pendingPathOpsRef.current) {
      if (candidates.some((item) => isSamePath(item, activePath) || isDescendantPath(item, activePath) || isDescendantPath(activePath, item))) {
        return true;
      }
    }
    return false;
  };

  const handleCreateFolderInline = async () => {
    if (inlineFolderCreatingRef.current) {
      return;
    }
    if (!rootPath) {
      setIsCreatingFolderInline(false);
      setInlineFolderName('');
      return;
    }
    const parsed = validateNestedRelativePath(inlineFolderName);
    if (parsed.error) {
      messageApi.warning(parsed.error);
      return;
    }
    const plannedDirPaths: string[] = [];
    let cursorPath = rootPath;
    for (const segment of parsed.segments) {
      cursorPath = joinPath(cursorPath, segment);
      plannedDirPaths.push(cursorPath);
    }
    if (hasOverlappingPendingPath(plannedDirPaths)) {
      return;
    }
    inlineFolderCreatingRef.current = true;
    plannedDirPaths.forEach((p) => pendingPathOpsRef.current.add(p));
    try {
      const displayLabel = parsed.segments.join('/');
      const created = await createNestedDirectories(rootPath, parsed.segments);
      if (created) {
        setIsCreatingFolderInline(false);
        setInlineFolderName('');
        setBrowsingExpandedKeys((prev) => Array.from(new Set([...prev, ...created.expandedPaths.slice(1)])));
        await loadTree();
        messageApi.success(`已新建文件夹「${displayLabel}」`);
      }
    } catch (error) {
      messageApi.error(toAppUserFriendlyError(error, '新建文件夹失败'));
    } finally {
      plannedDirPaths.forEach((p) => pendingPathOpsRef.current.delete(p));
      inlineFolderCreatingRef.current = false;
    }
  };

  const handleInlineCreateInFolder = async (
    folderPath: string,
    rawName: string,
    type: 'file' | 'directory',
  ): Promise<boolean> => {
    const parsed = validateNestedRelativePath(rawName);
    if (parsed.error) {
      messageApi.warning(parsed.error);
      return false;
    }
    const dirSegments = type === 'directory' ? parsed.segments : parsed.segments.slice(0, -1);
    const lockPaths: string[] = [];
    let plannedPath = folderPath;
    for (const seg of dirSegments) {
      plannedPath = joinPath(plannedPath, seg);
      lockPaths.push(plannedPath);
    }
    const plannedFilePath = type === 'file'
      ? joinPath(plannedPath, normalizeNoteFileName(parsed.segments[parsed.segments.length - 1]))
      : null;
    if (plannedFilePath) {
      lockPaths.push(plannedFilePath);
    }
    if (lockPaths.length > 0 && hasOverlappingPendingPath(lockPaths)) {
      return false;
    }
    lockPaths.forEach((p) => pendingPathOpsRef.current.add(p));
    try {
      const parentResult = dirSegments.length > 0
        ? await createNestedDirectories(folderPath, dirSegments)
        : { finalPath: folderPath, expandedPaths: [folderPath] };
      if (!parentResult) return false;

      if (type === 'directory') {
        setBrowsingExpandedKeys((prev) => Array.from(new Set([...prev, ...parentResult.expandedPaths])));
        await loadTree();
        messageApi.success(`已新建文件夹「${parsed.segments.join('/')}」`);
        return true;
      }

      const leafName = normalizeNoteFileName(parsed.segments[parsed.segments.length - 1]);
      const targetFilePath = joinPath(parentResult.finalPath, leafName);
      const succeeded = await createFile(targetFilePath, 'file');
      if (succeeded === false) return false;
      setBrowsingExpandedKeys((prev) => Array.from(new Set([...prev, ...parentResult.expandedPaths])));
      return true;
    } finally {
      lockPaths.forEach((p) => pendingPathOpsRef.current.delete(p));
    }
  };

  const openCreateModal = (type: 'file' | 'directory', parentPath?: string) => {
    setCreateType(type);
    setCreateParentPath(parentPath || null);
    createForm.setFieldsValue({ name: '' });
    setIsCreateModalOpen(true);
  };

  const affectsActiveFile = (sourcePath: string): boolean => {
    const currentActive = activeFileRef.current;
    return Boolean(
      currentActive &&
      (isSamePath(currentActive, sourcePath) || isDescendantPath(currentActive, sourcePath)),
    );
  };

  const handleInlineRename = async (path: string, nextName: string): Promise<boolean> => {
    const validationError = validateNoteSegmentName(nextName);
    if (validationError) {
      messageApi.warning(validationError);
      return false;
    }
    const node = findNodeByPath(fileTree, path);
    const target: RenameTarget = {
      path,
      type: node?.isLeaf ? 'file' : 'directory',
      name: getBasename(path).replace(/\.md$/i, ''),
    };
    const nextPath = buildRenamedPath(target, nextName);
    if (isExactSamePath(nextPath, path)) return true;
    const lockPaths = [path, nextPath];
    if (hasOverlappingPendingPath(lockPaths)) {
      return false;
    }
    lockPaths.forEach((p) => pendingPathOpsRef.current.add(p));
    const tracksMigration = affectsActiveFile(path);
    try {
      await drainPendingMetaWrites();
      if (tracksMigration) {
        pendingPathMigrationRef.current = { from: path, to: nextPath };
      }
      const succeeded = await renameNode(path, nextPath);
      if (succeeded === false) {
        if (tracksMigration) {
          pendingPathMigrationRef.current = null;
        }
        return false;
      }
      migrateMetaForPathChange(path, nextPath);
      messageApi.success('已重命名');
      return true;
    } catch (error) {
      if (tracksMigration) {
        pendingPathMigrationRef.current = null;
      }
      throw error;
    } finally {
      lockPaths.forEach((p) => pendingPathOpsRef.current.delete(p));
    }
  };

  const handleMoveNode = async (source: string, target: string): Promise<boolean> => {
    const lockPaths = [source, target];
    if (hasOverlappingPendingPath(lockPaths)) {
      return false;
    }
    lockPaths.forEach((p) => pendingPathOpsRef.current.add(p));
    const tracksMigration = affectsActiveFile(source);
    try {
      await drainPendingMetaWrites();
      if (tracksMigration) {
        pendingPathMigrationRef.current = { from: source, to: target };
      }
      const succeeded = await moveNode(source, target);
      if (succeeded === false) {
        if (tracksMigration) {
          pendingPathMigrationRef.current = null;
        }
        return false;
      }
      migrateMetaForPathChange(source, target);
      return true;
    } catch (error) {
      if (tracksMigration) {
        pendingPathMigrationRef.current = null;
      }
      throw error;
    } finally {
      lockPaths.forEach((p) => pendingPathOpsRef.current.delete(p));
    }
  };

  const handleCreateSubmit = async () => {
    if (!isCreateModalOpen || isCreatingRef.current) {
      return;
    }
    isCreatingRef.current = true;
    setIsCreating(true);
    try {
      const values = await createForm.validateFields();
      const validationError = validateNoteSegmentName(values.name);
      if (validationError) {
        messageApi.warning(validationError);
        return;
      }
      const parentPath = createParentPath || rootPath;
      const name = createType === 'file' ? normalizeNoteFileName(values.name) : values.name.trim();
      const path = joinPath(parentPath, name);
      if (hasOverlappingPendingPath([path])) {
        return;
      }
      pendingPathOpsRef.current.add(path);
      try {
        const succeeded = await createFile(path, createType);
        if (succeeded !== false) {
          if (createParentPath) {
            const ancestors = findAncestorKeys(fileTree, createParentPath);
            setBrowsingExpandedKeys((prev) => Array.from(new Set([...prev, ...ancestors, createParentPath])));
          }
          setCreateParentPath(null);
          setIsCreateModalOpen(false);
        }
      } finally {
        pendingPathOpsRef.current.delete(path);
      }
    } catch (error) {
      void error;
    } finally {
      isCreatingRef.current = false;
      setIsCreating(false);
    }
  };

  const handleDelete = (path: string) => {
    if (deleteConfirmOpenRef.current || isDeletingFolderRef.current || hasOverlappingPendingPath([path])) {
      return;
    }
    const targetNode = findNodeByPath(fileTree, path);
    if (targetNode && !targetNode.isLeaf && (targetNode.children?.length ?? 0) > 0) {
      setNonEmptyDeleteTarget({
        path,
        name: targetNode.title || getBasename(path),
        fileCount: countLeafNodes(targetNode.children ?? []),
      });
      return;
    }
    deleteConfirmOpenRef.current = true;
    const clearConfirm = () => {
      deleteConfirmOpenRef.current = false;
      deleteConfirmRef.current = null;
    };
    const confirmModal = modalApi.confirm({
      title: '确认删除',
      icon: <FigmaIcon name="trash" size={18} />,
      content: '确定要将此项目移至回收站吗？',
      okText: '删除',
      okType: 'danger',
      cancelText: '取消',
      rootClassName: paperModalCompatClassNames.root,
      className: paperModalCompatClassNames.confirm,
      onCancel: clearConfirm,
      afterClose: clearConfirm,
      onOk: async () => {
        if (hasOverlappingPendingPath([path])) return;
        pendingPathOpsRef.current.add(path);
        try {
          await drainPendingMetaWrites();
          const succeeded = await deleteNode(path);
          if (succeeded === false) return;
          const undoToken = consumeLastDeleteUndoToken?.() ?? undefined;
          migrateMetaForPathChange(path, null);
          showNotesToast('已移入回收站', undoToken);
        } finally {
          pendingPathOpsRef.current.delete(path);
          clearConfirm();
        }
      },
    });
    deleteConfirmRef.current = confirmModal;
  };

  const handleConfirmDeleteFolderKeepNotes = async () => {
    const target = nonEmptyDeleteTarget;
    if (!target || isDeletingFolderRef.current || hasOverlappingPendingPath([target.path])) {
      return;
    }
    if (!deleteFolderKeepNotes) {
      messageApi.error('当前环境不支持仅删除文件夹');
      return;
    }
    isDeletingFolderRef.current = true;
    setIsDeletingFolder(true);
    pendingPathOpsRef.current.add(target.path);
    try {
      await drainPendingMetaWrites();
      const result = await deleteFolderKeepNotes(target.path);
      if (!result.success) return;
      setNonEmptyDeleteTarget(null);
      await reloadMetaFromDisk();
      const movedCount = result.movedCount ?? target.fileCount;
      showNotesToast(`已删除文件夹，并将 ${movedCount} 篇笔记移至根目录`, result.undoToken);
    } finally {
      pendingPathOpsRef.current.delete(target.path);
      isDeletingFolderRef.current = false;
      setIsDeletingFolder(false);
    }
  };

  const handleConfirmDeleteFolderWithAll = async () => {
    const target = nonEmptyDeleteTarget;
    if (!target || isDeletingFolderRef.current || hasOverlappingPendingPath([target.path])) {
      return;
    }
    isDeletingFolderRef.current = true;
    setIsDeletingFolder(true);
    pendingPathOpsRef.current.add(target.path);
    try {
      await drainPendingMetaWrites();
      const succeeded = await deleteNode(target.path);
      if (succeeded === false) return;
      const undoToken = consumeLastDeleteUndoToken?.() ?? undefined;
      setNonEmptyDeleteTarget(null);
      migrateMetaForPathChange(target.path, null);
      showNotesToast('已移入回收站', undoToken);
    } finally {
      pendingPathOpsRef.current.delete(target.path);
      isDeletingFolderRef.current = false;
      setIsDeletingFolder(false);
    }
  };

  const handleShareMenuClick = async ({ key }: { key: string }) => {
    if (!activeFile) return;

    try {
      if (key === 'copy-path') {
        await copyTextSafely(activeFile);
        messageApi.success('已复制文件路径');
      }

      if (key === 'open-in-explorer') {
        const now = Date.now();
        if (now - lastOpenRootAtRef.current < 600) return;
        lastOpenRootAtRef.current = now;
        const res = await notesAPI.reveal(activeFile);
        if (!res?.success) {
          messageApi.error(toAppUserFriendlyError(res?.error, '打开失败'));
        }
      }

      if (key === 'copy-markdown') {
        await copyTextSafely(fileContent);
        messageApi.success('已复制 Markdown 内容');
      }
    } catch (error) {
      void error;
      messageApi.error('操作失败');
    }
  };

  const moreMenuItems: MenuProps['items'] = [
    {
      type: 'group',
      label: '导出与分享',
      children: [
        { key: 'copy-markdown', label: '复制全文', disabled: !activeFile },
        { key: 'export-md', label: '导出为 Markdown (.md)', disabled: !activeFile },
        { key: 'export-pdf', label: '导出为 PDF', disabled: !activeFile },
        { key: 'print', label: '打印', disabled: !activeFile },
      ],
    },
    { type: 'divider' },
    {
      type: 'group',
      label: '视图与排版',
      children: [
        {
          key: 'toggle-width',
          disabled: !activeFile,
          label: (
            <span className="notes-more-width-item">
              <span>切换栏宽</span>
              <span className="notes-more-width-meta">
                <FigmaIcon name="check" size={12} />
                <span>{getDisplayModeLabel(editorDisplayMode)}</span>
              </span>
            </span>
          ),
        },
        { key: 'outline', label: isOutlineOpen ? '隐藏目录大纲' : '显示目录大纲', disabled: !activeFile },
        { key: 'toggle-tags', label: `显示标签${showTags ? ' ✓' : ''}`, disabled: !activeFile },
        { key: 'font-sans', label: `默认字体${fontFamily === 'sans' ? ' ✓' : ''}` },
        { key: 'font-serif', label: `衬线字体${fontFamily === 'serif' ? ' ✓' : ''}` },
        {
          key: 'font-size-row',
          className: 'notes-more-fontsize-item',
          label: (
            <div className="notes-more-fontsize-row" onClick={(event) => event.stopPropagation()}>
              <span className="notes-more-fontsize-label">字号</span>
              <div className="notes-more-fontsize-group" role="group" aria-label="字号大小">
                {(
                  [
                    { key: 'sm', short: '小', aria: '小号字' },
                    { key: 'md', short: '中', aria: '中号字' },
                    { key: 'lg', short: '大', aria: '大号字' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    aria-label={item.aria}
                    aria-pressed={fontSize === item.key}
                    className={`notes-more-fontsize-btn${fontSize === item.key ? ' is-active' : ''}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      setFontSize(item.key);
                    }}
                  >
                    {item.short}
                  </button>
                ))}
              </div>
            </div>
          ),
        },
      ],
    },
    { type: 'divider' },
    {
      type: 'group',
      label: '文件与工作区',
      children: [
        { key: 'copy-path', label: '复制文件路径', disabled: !activeFile },
        { key: 'open-in-explorer', label: '在资源管理器中打开', disabled: !activeFile },
        { key: 'new-file', label: '新建笔记' },
        { key: 'new-folder', label: '新建文件夹' },
        { key: 'refresh', label: '刷新' },
        { key: 'open-root', label: '打开笔记主文件夹' },
        { key: 'set-root', label: '更换笔记主文件夹' },
      ],
    },
    { type: 'divider' },
    { key: 'delete-doc', label: '删除此文档', danger: true, disabled: !activeFile },
  ];

  const handleOpenRoot = async () => {
    if (!rootPath) return;
    const now = Date.now();
    if (now - lastOpenRootAtRef.current < 600) return;
    lastOpenRootAtRef.current = now;

    try {
      const res = await notesAPI.openPath(rootPath);
      if (!res.success) {
        messageApi.error(toAppUserFriendlyError(res.error, '打开失败'));
      }
    } catch (error) {
      messageApi.error(toAppUserFriendlyError(error, '打开失败'));
    }
  };

  const switchNotesRoot = async (selectedRoot: string): Promise<boolean> => {
    isSwitchingRootRef.current = true;
    try {
      await metaQueueRef.current.catch(() => undefined);
      const changed = await setRoot(selectedRoot);
      if (changed) {
        clearNotesToast();
      }
      return changed;
    } finally {
      isSwitchingRootRef.current = false;
    }
  };

  const handleSwitchWorkspace = async () => {
    if (selectingRootRef.current) return;
    const selectDir = window.electronAPI?.selectDirectory;
    const selectMedia = window.electronAPI?.selectMedia;
    if (!selectDir && !selectMedia) {
      messageApi.error('当前环境不支持切换目录');
      return;
    }

    selectingRootRef.current = true;
    try {
      const picked = selectDir
        ? await selectDir({ defaultPath: rootPath || undefined })
        : await selectMedia!({ mode: 'folder', kind: 'background', defaultPath: rootPath || undefined });
      const selectedRoot = (picked as { dirPath?: string | null }).dirPath ?? picked.baseDir;
      if (picked.canceled || !selectedRoot) return;

      const changed = await switchNotesRoot(selectedRoot);
      if (!changed) return;
      clearNotesToast();
      setIsWorkspacePanelOpen(false);
      messageApi.success('笔记主文件夹已更新');
    } catch (error) {
      messageApi.error(toAppUserFriendlyError(error, '更换笔记文件夹失败'));
    } finally {
      selectingRootRef.current = false;
    }
  };

  const handleCopyRootPath = async () => {
    if (!rootPath) return;

    try {
      await copyTextSafely(rootPath);
      messageApi.success('已复制笔记文件夹路径');
    } catch (error) {
      void error;
      messageApi.error('复制失败');
    }
  };

  const handleMoreMenuClick = async ({ key }: { key: string }) => {
    if (key === 'copy-markdown' || key === 'copy-path' || key === 'open-in-explorer') {
      await handleShareMenuClick({ key });
      return;
    }

    if (key === 'export-md') {
      if (!activeFile) return;
      if (typeof notesAPI.exportMarkdown === 'function') {
        await handleExportMarkdownNode(activeFile);
        return;
      }
      const blob = new Blob([fileContent], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = getBasename(activeFile);
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      messageApi.success('已导出 Markdown 文件');
      return;
    }

    if (key === 'print') {
      if (!activeFile) return;
      window.print();
      return;
    }

    if (key === 'toggle-width') {
      window.dispatchEvent(new CustomEvent('notes-toggle-display-mode'));
      return;
    }

    if (key === 'outline') {
      if (!activeFile) return;
      const nextOutline = !isOutlineOpen;
      if (nextOutline && isNarrowStage) {
        setIsWorkspacePanelOpen(false);
        closeSidebarNarrow();
      }
      setOutlineRailOpen(nextOutline);
      return;
    }

    if (key === 'toggle-tags') {
      setShowTags((show) => !show);
      return;
    }

    if (key === 'font-sans') setFontFamily('sans');
    if (key === 'font-serif') setFontFamily('serif');
    if (key === 'font-sm') setFontSize('sm');
    if (key === 'font-md') setFontSize('md');
    if (key === 'font-lg') setFontSize('lg');

    if (key === 'delete-doc') {
      if (activeFile) handleDelete(activeFile);
      return;
    }

    if (key === 'new-file') openCreateModal('file');
    if (key === 'new-folder') openCreateModal('directory');
    if (key === 'refresh') {
      await loadTree();
    }

    if (key === 'open-root') {
      if (!rootPath) return;
      const now = Date.now();
      if (now - lastOpenRootAtRef.current < 600) return;
      lastOpenRootAtRef.current = now;
      try {
        const res = await notesAPI.openPath(rootPath);
        if (!res.success) messageApi.error(toAppUserFriendlyError(res.error, '打开失败'));
      } catch (error) {
        messageApi.error(toAppUserFriendlyError(error, '打开失败'));
      }
    }

    if (key === 'set-root') {
      await handleSwitchWorkspace();
    }

    if (key === 'export-pdf') {
      if (!activeFile || isExportingPdfRef.current) return;
      if (missingTarget && isSamePath(missingTarget.path, activeFile)) {
        messageApi.warning('当前笔记文件已在外部删除或移动，请先点击「重建并保存」后再导出');
        return;
      }
      if (writeConflict && isSamePath(writeConflict.path, activeFile)) {
        messageApi.warning('当前笔记存在外部修改冲突，请先处理冲突后再导出');
        return;
      }
      isExportingPdfRef.current = true;
      const hideLoading = messageApi.loading('正在导出 PDF…', 0);
      try {
        const flushed = await flushPendingSave('export-pdf');
        if (!flushed) return;

        const res = await notesAPI.exportPDF({ filePath: activeFile });
        if (res.success) {
          messageApi.success(`已导出到 ${res.filePath}`);
        } else if (!res.canceled) {
          messageApi.error(toAppUserFriendlyError(res.error, '导出失败'));
        }
      } catch (error) {
        messageApi.error(toAppUserFriendlyError(error, '导出失败'));
      } finally {
        hideLoading?.();
        isExportingPdfRef.current = false;
      }
    }
  };

  const importMarkdownFiles = async (
    files: File[],
    options?: { hasDirectory?: boolean; directoryIndices?: Set<number>; overrideTargetDir?: string },
  ) => {
    const directoryIndices = options?.directoryIndices;
    const directoryFiles = files.filter((_file, index) => Boolean(directoryIndices?.has(index)));
    const markdownFiles = files.filter((file, index) => (
      !(directoryIndices?.has(index)) && file.name.toLowerCase().endsWith('.md')
    ));
    const skippedNonMdCount = files.length - directoryFiles.length - markdownFiles.length;
    const hasDirectory = Boolean(options?.hasDirectory) || directoryFiles.length > 0;

    if (files.length === 0 && !hasDirectory) return;

    if (markdownFiles.length === 0 && directoryFiles.length === 0) {
      messageApi.warning('仅支持导入 .md 格式的 Markdown 笔记文件或包含 .md 的文件夹');
      return;
    }

    if (skippedNonMdCount > 0) {
      messageApi.warning('已忽略非 .md 文件，仅导入 .md 笔记');
    }

    if (!window.electronAPI?.getPathForFile) {
      messageApi.error('当前环境不支持导入');
      return;
    }

    const runImport = async () => {
      const currentRoot = rootPathRef.current || rootPath;
      const activeDir = activeFileRef.current ? getDirname(activeFileRef.current) : '';
      const activeInRoot = Boolean(
        activeDir
        && currentRoot
        && (isSamePath(activeDir, currentRoot) || isDescendantPath(activeDir, currentRoot)),
      );
      const targetDir = options?.overrideTargetDir !== undefined
        ? options.overrideTargetDir
        : (activeInRoot ? activeDir : currentRoot);
      let totalImported = 0;
      let totalSkipped = 0;
      let lastImportedPath: string | null = null;

      for (const dirFile of directoryFiles) {
        try {
          if (typeof notesAPI.importFolder !== 'function') {
            messageApi.error('当前环境不支持导入文件夹');
            continue;
          }
          const sourceDir = window.electronAPI!.getPathForFile(dirFile);
          const res = await notesAPI.importFolder(sourceDir, targetDir || undefined);
          if (!res.success) {
            messageApi.error(toAppUserFriendlyError(res.error, '导入文件夹失败'));
            continue;
          }
          totalImported += res.importedCount ?? 0;
          totalSkipped += res.skippedCount ?? 0;
          if (res.importedPaths?.length) {
            lastImportedPath = res.importedPaths[res.importedPaths.length - 1];
          }
        } catch (error) {
          messageApi.error(toAppUserFriendlyError(error, '导入文件夹失败'));
        }
      }

      for (const file of markdownFiles) {
        try {
          const sourcePath = window.electronAPI!.getPathForFile(file);
          const res = await notesAPI.importMarkdown(sourcePath, targetDir || undefined);
          if (!res.success || !res.importedPath) {
            messageApi.error(toAppUserFriendlyError(res.error, '导入失败'));
            continue;
          }
          totalImported += 1;
          lastImportedPath = res.importedPath;
        } catch (error) {
          messageApi.error(toAppUserFriendlyError(error, '导入失败'));
        }
      }

      if (totalImported > 0 || lastImportedPath) {
        await loadTree();
        if (lastImportedPath) {
          await openFile(lastImportedPath);
        }
        if (directoryFiles.length > 0) {
          messageApi.success(
            totalSkipped > 0
              ? `已导入 ${totalImported} 篇笔记，跳过 ${totalSkipped} 项`
              : `已导入 ${totalImported} 篇笔记`,
          );
        } else {
          messageApi.success('导入成功');
        }
      } else if (directoryFiles.length > 0) {
        messageApi.warning(
          totalSkipped > 0
            ? `文件夹中未找到可导入的 .md 笔记，已跳过 ${totalSkipped} 项`
            : '文件夹中没有可导入的 .md 笔记',
        );
      }
    };
    importQueueRef.current = importQueueRef.current.then(runImport, runImport);
    await importQueueRef.current;
  };

  const handleImportDrop: React.DragEventHandler<HTMLElement> = async (event) => {
    event.preventDefault();
    event.stopPropagation();
    const isInternalDrag = Boolean(
      internalTreeDragSourceRef.current
      || event.dataTransfer?.types?.includes('application/x-lifemanager-note-path'),
    );
    const files = Array.from(event.dataTransfer?.files ?? []);
    if (isInternalDrag && files.length === 0) {
      return;
    }

    const items = Array.from(event.dataTransfer?.items ?? []);
    const directoryIndices = new Set<number>();
    let hasDirectory = false;
    let fileItemIdx = 0;
    for (const item of items) {
      if (item.kind !== 'file') continue;
      const entry = (
        item as DataTransferItem & { webkitGetAsEntry?: () => { isDirectory?: boolean } | null }
      ).webkitGetAsEntry?.();
      if (entry?.isDirectory) {
        hasDirectory = true;
        directoryIndices.add(fileItemIdx);
      }
      fileItemIdx += 1;
    }

    await importMarkdownFiles(files, {
      hasDirectory,
      directoryIndices,
      overrideTargetDir: rootPathRef.current || rootPath,
    });
  };

  const handleImportDragOver: React.DragEventHandler<HTMLElement> = (event) => {
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'copy';
  };

  const handleImportClick = () => {
    importInputRef.current?.click();
  };

  const handleImportInputChange: React.ChangeEventHandler<HTMLInputElement> = async (event) => {
    const input = event.target;
    const files = input.files ? Array.from(input.files) : [];
    try {
      await importMarkdownFiles(files);
    } finally {
      input.value = '';
    }
  };

  const sidebarContextMenu: MenuProps = {
    items: [
      { key: 'new-file', label: '新建笔记', icon: <FigmaIcon name="file-plus" size={14} /> },
      { key: 'new-folder', label: '新建文件夹', icon: <FigmaIcon name="folder" size={14} /> },
      { key: 'import-md', label: '导入 .md 文件', icon: <FigmaIcon name="file-up" size={14} /> },
      { type: 'divider' },
      { key: 'expand-all', label: '全部展开', icon: <FigmaIcon name="chevron-down" size={14} /> },
      { key: 'collapse-all', label: '全部折叠', icon: <FigmaIcon name="chevron-right" size={14} /> },
      { type: 'divider' },
      { key: 'refresh', label: '刷新', icon: <FigmaIcon name="refresh" size={14} /> },
    ],
    onClick: ({ key }) => {
      if (key === 'new-file') openCreateModal('file');
      if (key === 'new-folder') openCreateModal('directory');
      if (key === 'import-md') handleImportClick();
      if (key === 'expand-all') setTreeExpandSignal((count) => count + 1);
      if (key === 'collapse-all') setTreeCollapseSignal((count) => count + 1);
      if (key === 'refresh') {
        void loadTree();
      }
    },
  };

  const setSidebarCollapsed = (nextCollapsed: boolean) => {
    if (nextCollapsed) {
      setIsWorkspacePanelOpen(false);
    } else if (isNarrowStage) {
      closeOutlineNarrow();
    }
    setSidebarRailOpen(!nextCollapsed);
  };

  const handleSearchChange = (nextValue: string) => {
    setSearchQuery(nextValue);
    if (isSidebarCollapsed && nextValue.trim()) {
      setSidebarCollapsed(false);
    }
  };

  const handleOutlineSelect = useCallback((heading: NotesOutlineItem) => {
    const editorRoot = document.querySelector('.notes-editor-pane') ?? document.querySelector('.notes-mdxeditor');
    scrollToOutlineHeading(editorRoot, heading);
    if (isNarrowStage) {
      closeOutlineNarrow();
    }
  }, [closeOutlineNarrow, isNarrowStage]);

  const displayFileTree = useMemo(() => {
    const sorted = sortFileTree(fileTree, sortBy);
    const filtered = isSearchMode
      ? filterTreeByPaths(sorted, new Set(searchResults.map((result) => result.path)))
      : sorted;
    return starredOnly ? filterStarredTree(filtered, starredPaths) : filtered;
  }, [fileTree, isSearchMode, searchResults, sortBy, starredOnly, starredPaths]);
  const visibleMatchCount = useMemo(() => countLeafNodes(displayFileTree), [displayFileTree]);

  const activeIsStarred = useMemo(() => {
    if (!activeFile) return false;
    const targetKey = normalizePathKey(activeFile);
    for (const entryPath of starredPaths) {
      if (normalizePathKey(entryPath) === targetKey) {
        return true;
      }
    }
    return false;
  }, [activeFile, starredPaths]);

  const toggleStarForPath = (targetPath: string) => {
    if (!targetPath) return;
    if (metaLoadStateRef.current === 'failed') {
      messageApi.warning('读取笔记标签与星标失败，为避免覆盖原配置，已暂停保存标记');
      return;
    }
    const targetKey = normalizePathKey(targetPath);
    if (!metaLoadedRef.current) {
      preLoadEditedStarKeysRef.current.add(targetKey);
    }
    const prevTags = noteTagsRef.current;
    const prevStarred = starredPathsRef.current;
    const next = new Set<string>();
    let removed = false;
    prevStarred.forEach((entryPath) => {
      if (normalizePathKey(entryPath) === targetKey) {
        removed = true;
      } else {
        next.add(entryPath);
      }
    });
    if (!removed) {
      next.add(targetPath);
    }
    let tagsForTarget: string[] = [];
    for (const [entryPath, tags] of Object.entries(prevTags)) {
      if (normalizePathKey(entryPath) === targetKey) {
        tagsForTarget = tags;
        break;
      }
    }
    const nextStarred = !removed;
    const relPath = rootPath ? getRelativePath(targetPath, rootPath) : null;
    const patchDocs = relPath
      ? {
          [relPath]: tagsForTarget.length === 0 && !nextStarred
            ? null
            : { tags: tagsForTarget, ...(nextStarred ? { starred: true } : {}) },
        }
      : undefined;
    void persistNoteMeta(prevTags, next, prevTags, prevStarred, patchDocs);
    messageApi.success(nextStarred ? '已收藏星标' : '已取消收藏');
  };

  const toggleActiveStar = () => {
    if (!activeFile) return;
    toggleStarForPath(activeFile);
  };

  const handleDuplicateNode = async (targetPath: string) => {
    if (typeof notesAPI.duplicate !== 'function') {
      messageApi.error('当前环境不支持创建副本');
      return;
    }
    if (hasOverlappingPendingPath([targetPath])) {
      return;
    }
    const isActiveTarget = Boolean(activeFileRef.current && isSamePath(activeFileRef.current, targetPath));
    if (isActiveTarget && missingTarget && isSamePath(missingTarget.path, targetPath)) {
      messageApi.warning('当前笔记文件已在外部删除或移动，请先点击「重建并保存」后再创建副本');
      return;
    }
    if (isActiveTarget && writeConflict && isSamePath(writeConflict.path, targetPath)) {
      messageApi.warning('当前笔记存在外部修改冲突，请先处理冲突后再创建副本');
      return;
    }
    pendingPathOpsRef.current.add(targetPath);
    try {
      if (isActiveTarget) {
        const flushed = await flushPendingSave('duplicate');
        if (!flushed) return;
      }
      await drainPendingMetaWrites();
      const res = await notesAPI.duplicate(targetPath);
      if (!res.success) {
        messageApi.error(toAppUserFriendlyError(res.error, '创建副本失败'));
        return;
      }
      await loadTree();
      await reloadMetaFromDisk();
      if (res.duplicatedPath) {
        await openFile(res.duplicatedPath);
      }
      messageApi.success('已创建笔记副本');
    } catch (error) {
      messageApi.error(toAppUserFriendlyError(error, '创建副本失败'));
    } finally {
      pendingPathOpsRef.current.delete(targetPath);
    }
  };

  const handleExportMarkdownNode = async (targetPath: string) => {
    if (typeof notesAPI.exportMarkdown !== 'function') {
      messageApi.error('当前环境不支持导出 Markdown');
      return;
    }
    const isActiveTarget = Boolean(activeFileRef.current && isSamePath(activeFileRef.current, targetPath));
    if (isActiveTarget && missingTarget && isSamePath(missingTarget.path, targetPath)) {
      messageApi.warning('当前笔记文件已在外部删除或移动，请先点击「重建并保存」后再导出 Markdown');
      return;
    }
    if (isActiveTarget && writeConflict && isSamePath(writeConflict.path, targetPath)) {
      messageApi.warning('当前笔记存在外部修改冲突，请先处理冲突后再导出 Markdown');
      return;
    }
    try {
      if (isActiveTarget) {
        const flushed = await flushPendingSave('export-md');
        if (!flushed) return;
      }
      const res = await notesAPI.exportMarkdown(targetPath, getBasename(targetPath));
      if (!res.success) {
        messageApi.error(toAppUserFriendlyError(res.error, '导出 Markdown 失败'));
        return;
      }
      if (res.canceled) return;
      messageApi.success(res.savedPath ? `已导出到 ${res.savedPath}` : '已导出 Markdown 文件');
    } catch (error) {
      messageApi.error(toAppUserFriendlyError(error, '导出 Markdown 失败'));
    }
  };

  const commitEditorTitle = async () => {
    const sourceFile = activeFileRef.current;
    if (!sourceFile || isRenamingTitleRef.current) return;
    const nextTitle = editorTitle.trim();
    const previousTitle = stripMarkdownExtension(getBasename(sourceFile));
    if (!nextTitle) {
      setEditorTitle(previousTitle);
      return;
    }
    const validationError = validateNoteSegmentName(editorTitle);
    if (validationError) {
      messageApi.warning(validationError);
      setEditorTitle(previousTitle);
      return;
    }
    if (nextTitle === previousTitle) return;
    const target: RenameTarget = { path: sourceFile, type: 'file', name: previousTitle };
    const nextPath = buildRenamedPath(target, nextTitle);
    if (isExactSamePath(nextPath, sourceFile)) return;
    const lockPaths = [sourceFile, nextPath];
    if (hasOverlappingPendingPath(lockPaths)) return;
    isRenamingTitleRef.current = true;
    lockPaths.forEach((p) => pendingPathOpsRef.current.add(p));
    try {
      await drainPendingMetaWrites();
      pendingPathMigrationRef.current = { from: sourceFile, to: nextPath };
      const succeeded = await renameNode(sourceFile, nextPath);
      if (succeeded === false) {
        pendingPathMigrationRef.current = null;
        if (activeFileRef.current === sourceFile) {
          setEditorTitle(previousTitle);
        }
        return;
      }
      migrateMetaForPathChange(sourceFile, nextPath);
    } finally {
      lockPaths.forEach((p) => pendingPathOpsRef.current.delete(p));
      isRenamingTitleRef.current = false;
    }
  };

  useEffect(() => () => {
    sidebarResizeCleanupRef.current?.();
  }, []);

  const handleSidebarResizeStart: React.MouseEventHandler<HTMLDivElement> = (event) => {
    event.preventDefault();
    sidebarResizeCleanupRef.current?.();
    const startX = event.clientX;
    const maxAllowed = computeEffectiveWorkspaceSidebarMaxWidth(
      stageWidthRef.current,
      showOutlineRailRef.current,
    );
    const startWidth = Math.min(sidebarWidthRef.current, maxAllowed);

    const cleanup = () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
      window.removeEventListener('blur', handleMouseUp);
      if (sidebarResizeCleanupRef.current === cleanup) {
        sidebarResizeCleanupRef.current = null;
      }
    };

    const handleMouseMove = (moveEvent: MouseEvent) => {
      if ((moveEvent.buttons & 1) === 0) {
        cleanup();
        return;
      }
      const dynamicMax = computeEffectiveWorkspaceSidebarMaxWidth(
        stageWidthRef.current,
        showOutlineRailRef.current,
      );
      const nextWidth = Math.min(
        dynamicMax,
        Math.max(WORKSPACE_SIDEBAR_MIN_WIDTH, startWidth + (moveEvent.clientX - startX)),
      );
      setSidebarWidth(nextWidth);
    };

    const handleMouseUp = () => {
      cleanup();
    };

    sidebarResizeCleanupRef.current = cleanup;
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    window.addEventListener('blur', handleMouseUp);
  };

  const handleSidebarResizeKeyDown: React.KeyboardEventHandler<HTMLDivElement> = (event) => {
    const dynamicMax = computeEffectiveWorkspaceSidebarMaxWidth(
      stageWidthRef.current,
      showOutlineRailRef.current,
    );
    const currentEffective = Math.min(sidebarWidthRef.current, dynamicMax);
    let nextWidth: number | null = null;

    if (event.key === 'ArrowLeft') {
      nextWidth = currentEffective - WORKSPACE_SIDEBAR_KEYBOARD_STEP;
    } else if (event.key === 'ArrowRight') {
      nextWidth = currentEffective + WORKSPACE_SIDEBAR_KEYBOARD_STEP;
    } else if (event.key === 'Home') {
      nextWidth = WORKSPACE_SIDEBAR_MIN_WIDTH;
    } else if (event.key === 'End') {
      nextWidth = dynamicMax;
    }

    if (nextWidth === null) {
      return;
    }

    event.preventDefault();
    setSidebarWidth(
      Math.min(dynamicMax, Math.max(WORKSPACE_SIDEBAR_MIN_WIDTH, nextWidth)),
    );
  };

  const activeFileNode = activeFile ? findNodeByPath(fileTree, activeFile) : null;
  const activeUpdatedTimestamp = activeFileNode?.mtimeMs;
  const activeUpdatedText = saveState === 'saving'
    ? '保存中'
    : saveState === 'dirty'
      ? '未保存'
      : saveState === 'error'
        ? '保存失败'
        : activeUpdatedTimestamp
          ? (() => {
              const parsed = new Date(activeUpdatedTimestamp);
              if (Number.isNaN(parsed.getTime())) return '已自动保存';
              const hourCycle = scheduleSettings?.schedule?.timeFormat === '12h' ? '12h' : '24h';
              const datePart = formatDate(parsed, scheduleSettings ?? undefined);
              const timePart = formatClockTimeByHourCycle(parsed, hourCycle);
              return datePart && timePart ? `${datePart} ${timePart}` : '已自动保存';
            })()
          : '已自动保存';
  const showMissingTargetBanner = Boolean(
    missingTarget && activeFile && isSamePath(missingTarget.path, activeFile),
  );
  const showWriteConflictBanner = Boolean(
    writeConflict && activeFile && isSamePath(writeConflict.path, activeFile),
  );

  const handleRecreateMissingTarget = async () => {
    if (isRecoveringMissingTargetRef.current) return;
    isRecoveringMissingTargetRef.current = true;
    setIsRecoveringMissingTarget(true);
    try {
      await recreateMissingTarget?.();
    } finally {
      isRecoveringMissingTargetRef.current = false;
      setIsRecoveringMissingTarget(false);
    }
  };

  const handleDiscardMissingTarget = async () => {
    if (isRecoveringMissingTargetRef.current) return;
    isRecoveringMissingTargetRef.current = true;
    setIsRecoveringMissingTarget(true);
    try {
      await discardMissingTarget?.();
    } finally {
      isRecoveringMissingTargetRef.current = false;
      setIsRecoveringMissingTarget(false);
    }
  };

  const handleResolveWriteConflict = async (choice: 'keep-external' | 'overwrite-local') => {
    if (isResolvingWriteConflictRef.current) return;
    isResolvingWriteConflictRef.current = true;
    setIsResolvingWriteConflict(true);
    try {
      await resolveWriteConflict?.(choice);
    } finally {
      isResolvingWriteConflictRef.current = false;
      setIsResolvingWriteConflict(false);
    }
  };

  const requestOpenNoteFile = (targetPath: string, collapseNarrowSidebar = false) => {
    if (
      missingTarget
      && activeFile
      && isSamePath(missingTarget.path, activeFile)
      && !isSamePath(activeFile, targetPath)
    ) {
      setPendingSwitchAfterMissingTarget(targetPath);
      return;
    }
    void openFile(targetPath);
    if (collapseNarrowSidebar && isNarrowStage) {
      setSidebarCollapsed(true);
    }
  };

  const handleConfirmSwitchAfterMissingTarget = async (action: 'recreate' | 'discard') => {
    const targetPath = pendingSwitchAfterMissingTarget;
    if (!targetPath || isRecoveringMissingTargetRef.current) return;
    isRecoveringMissingTargetRef.current = true;
    setIsRecoveringMissingTarget(true);
    try {
      if (action === 'recreate') {
        const recreated = await recreateMissingTarget?.();
        if (!recreated) {
          return;
        }
        setPendingSwitchAfterMissingTarget(null);
        await openFile(targetPath);
      } else {
        setPendingSwitchAfterMissingTarget(null);
        await openFile(targetPath, true, { discardMissingTarget: true });
      }
      if (isNarrowStage) {
        setSidebarCollapsed(true);
      }
    } finally {
      isRecoveringMissingTargetRef.current = false;
      setIsRecoveringMissingTarget(false);
    }
  };

  const handleRevealConflictBackup = async (backupPath: string) => {
    try {
      const res = await notesAPI.reveal(backupPath);
      if (!res?.success) {
        messageApi.error(toAppUserFriendlyError(res?.error, '打开备份位置失败'));
      }
    } catch (error) {
      messageApi.error(toAppUserFriendlyError(error, '打开备份位置失败'));
    }
  };

  const showOutlineRail = Boolean(activeFile && isOutlineOpen);
  showOutlineRailRef.current = showOutlineRail;
  const maxSidebarWidth = computeEffectiveWorkspaceSidebarMaxWidth(stageWidth, showOutlineRail);
  const effectiveSidebarWidth = Math.min(sidebarWidth, maxSidebarWidth);
  const showNarrowBackdrop = isNarrowStage && (!isSidebarCollapsed || showOutlineRail);

  return (
    <div
      ref={shellRef}
      className="notes-root notes-shell notes-figma-scene"
      id="page-notes"
      data-testid="notes-figma-scene"
      data-paper-scene="notes"
      style={{ height: '100%', overflow: 'hidden' }}
    >
      <div className="wb-workbench notes-workbench" data-testid="notes-workbench" data-outline-open={showOutlineRail ? 'true' : 'false'}>
        <button
          type="button"
          className="notes-rail-backdrop"
          id="notes-rail-backdrop"
          aria-label={showOutlineRail ? '收起文档大纲或目录' : '收起文档目录'}
          hidden={!showNarrowBackdrop}
          onClick={() => {
            setIsWorkspacePanelOpen(false);
            closeSidebarNarrow();
            closeOutlineNarrow();
          }}
        />
        <aside
          className="wb-left-rail notes-left-rail"
          id="notes-left-rail"
          aria-label="笔记文件夹与日记归档"
          hidden={isSidebarCollapsed}
          style={isNarrowStage ? undefined : { width: effectiveSidebarWidth }}
          onDrop={handleImportDrop}
          onDragOver={handleImportDragOver}
        >
          <div className="notes-rail-top">
            <div className="tm-tablist notes-lib-tabs" role="group" aria-label="文档库切换">
              <button type="button" className="tm-tab" data-notes-lib="notes" aria-pressed="true">
                <FigmaIcon name="file-text" size={14} className="i" />
                笔记文档
              </button>
              <button type="button" className="tm-tab" data-notes-lib="journals" aria-pressed="false" onClick={() => onNavigate?.('10')}>
                <FigmaIcon name="book" size={14} className="i" />
                日记库
              </button>
            </div>

            <div className="notes-icon-bar" role="toolbar" aria-label="笔记快捷操作">
              <button type="button" className="notes-icon-bar__btn" title="新建笔记" aria-label="新建笔记" onClick={() => openCreateModal('file')}>
                <FigmaIcon name="file-plus" size={15} className="i" />
              </button>
              <button type="button" className="notes-icon-bar__btn" title="新建文件夹" aria-label="新建文件夹" onClick={() => {
                setSidebarCollapsed(false);
                skipInlineFolderBlurRef.current = false;
                setIsCreatingFolderInline(true);
                setInlineFolderName('');
              }}>
                <FigmaIcon name="folder" size={15} className="i" />
              </button>
              <button
                type="button"
                className="notes-icon-bar__btn"
                aria-pressed={sortBy === 'name'}
                title={sortBy === 'name' ? '按名称排序（点击切按时间）' : '按时间排序（点击切按名称）'}
                aria-label="切换笔记排序方式"
                onClick={() => {
                  const next = sortBy === 'time' ? 'name' : 'time';
                  setSortBy(next);
                  messageApi.success(next === 'name' ? '已切换为按名称排序' : '已切换为按时间排序');
                }}
              >
                <FigmaIcon name="filter" size={15} className="i" />
              </button>
              <button
                type="button"
                className="notes-icon-bar__btn"
                aria-pressed={starredOnly}
                title={starredOnly ? '显示全部笔记' : '仅看收藏星标'}
                aria-label="仅看收藏星标"
                onClick={() => setStarredOnly((value) => !value)}
              >
                <FigmaIcon name="star" size={15} className="i" />
              </button>
              <button
                type="button"
                className="notes-icon-bar__btn"
                aria-pressed={isSearchOpen || isSearchMode}
                title="搜索笔记"
                aria-label="展开或收起搜索框"
                onClick={() => {
                  if (isSearchOpen) {
                    setSearchQuery('');
                  }
                  setIsSearchOpen(!isSearchOpen);
                }}
              >
                <FigmaIcon name="search" size={15} className="i" />
              </button>
            </div>

            {isSearchOpen || isSearchMode ? (
              <div className="notes-rail-search" id="notes-search-box">
                <FigmaIcon name="search" size={13} className="i" />
                <label htmlFor="notes-search-input" className="notes-sr-only">搜索标题或正文</label>
                <input
                  id="notes-search-input"
                  type="text"
                  value={searchQuery}
                  placeholder="搜索笔记标题或正文…"
                  autoComplete="off"
                  onChange={(event) => handleSearchChange(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing || event.keyCode === 229 || event.key === 'Process') return;
                    if (event.key === 'Escape') {
                      event.preventDefault();
                      event.stopPropagation();
                      setSearchQuery('');
                      setIsSearchOpen(false);
                    }
                  }}
                />
                {isSearchMode ? (
                  <button type="button" className="notes-rail-search__clear" aria-label="清空搜索" title="清空搜索" onClick={() => setSearchQuery('')}>×</button>
                ) : null}
              </div>
            ) : null}
          </div>

          <Dropdown
            menu={sidebarContextMenu}
            trigger={['contextMenu']}
            classNames={{ root: paperFloatingPanelClassNames.dropdown }}
          >
            <div
              className={`notes-tree-scroll scroll-hint-y ${treeScrollbar.scrollbarClassName}${isTreeRootDropOver ? ' is-root-drop-target' : ''}`}
              id="notes-tree-scroll"
              onScroll={treeScrollbar.handleScroll}
              onDragOver={(event) => {
                const source = internalTreeDragSourceRef.current;
                const hasInternalDrag = Boolean(
                  source ||
                  event.dataTransfer?.types?.includes('application/x-lifemanager-note-path'),
                );
                if (!hasInternalDrag || !rootPath) return;
                event.preventDefault();
                event.stopPropagation();
                if (source && !canMovePath(source, rootPath)) {
                  event.dataTransfer.dropEffect = 'none';
                  setIsTreeRootDropOver(false);
                  return;
                }
                event.dataTransfer.dropEffect = 'move';
                setIsTreeRootDropOver(true);
              }}
              onDragLeave={(event) => {
                if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
                setIsTreeRootDropOver(false);
              }}
              onDrop={(event) => {
                const source = internalTreeDragSourceRef.current || event.dataTransfer?.getData('application/x-lifemanager-note-path') || null;
                if (!source || !rootPath) return;
                event.preventDefault();
                event.stopPropagation();
                internalTreeDragSourceRef.current = null;
                setIsTreeRootDropOver(false);
                if (!canMovePath(source, rootPath)) {
                  messageApi.warning('不能移动到当前位置或其子目录');
                  return;
                }
                const nextPath = joinPath(rootPath, getBasename(source));
                if (!isSamePath(source, nextPath)) {
                  void handleMoveNode(source, nextPath);
                }
              }}
            >
              {isCreatingFolderInline ? (
                <div className="notes-folder-row is-creating-folder">
                  <div className="notes-folder-toggle">
                    <FigmaIcon name="folder" size={15} className="notes-folder-icon" />
                    <input
                      className="notes-inline-rename-input"
                      autoFocus
                      value={inlineFolderName}
                      placeholder="新文件夹（支持 父类/子类）"
                      aria-label="新文件夹名称"
                      onChange={(event) => setInlineFolderName(event.target.value)}
                      onBlur={() => {
                        if (skipInlineFolderBlurRef.current) {
                          skipInlineFolderBlurRef.current = false;
                          return;
                        }
                        if (!inlineFolderName.trim()) {
                          setIsCreatingFolderInline(false);
                          setInlineFolderName('');
                          return;
                        }
                        void handleCreateFolderInline();
                      }}
                      onKeyDown={(event) => {
                        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          skipInlineFolderBlurRef.current = true;
                          void handleCreateFolderInline();
                        }
                        if (event.key === 'Escape') {
                          event.preventDefault();
                          event.stopPropagation();
                          skipInlineFolderBlurRef.current = true;
                          setIsCreatingFolderInline(false);
                          setInlineFolderName('');
                        }
                      }}
                    />
                  </div>
                </div>
              ) : null}
              {isSearchMode ? (
                <div className="notes-search-summary">
                  {`搜索结果 ${searchState === 'loading' ? '…' : visibleMatchCount} 条`}
                </div>
              ) : null}
              {isLoading && fileTree.length === 0 ? (
                <div className="notes-loading"><CustomLoading size={28} /></div>
              ) : displayFileTree.length === 0 ? (
                <div className="notes-rail-empty">
                  <span>
                    {isSearchMode
                      ? '没有找到匹配的笔记'
                      : starredOnly
                        ? '还没有收藏星标笔记。'
                        : '暂无笔记，点击上方图标或右键新建。'}
                  </span>
                  {isSearchMode ? (
                    <span className="notes-rail-empty__hint">
                      {searchState === 'error' ? '请检查笔记目录后重试' : '试试搜索标题、路径或正文内容'}
                    </span>
                  ) : null}
                  {starredOnly ? <button type="button" className="notes-mini-btn" onClick={() => setStarredOnly(false)}>恢复全部</button> : null}
                </div>
              ) : (
                <PrototypeFileTree
                  treeData={displayFileTree}
                  rootPath={rootPath}
                  activeFile={activeFile}
                  onSelect={(path) => {
                    requestOpenNoteFile(path, true);
                  }}
                  onRenameCommit={(path, nextName) => handleInlineRename(path, nextName)}
                  onDelete={handleDelete}
                  onMove={(source, target) => handleMoveNode(source, target)}
                  onCreateInFolder={(folderPath, type) => openCreateModal(type, folderPath)}
                  onInlineCreateInFolder={handleInlineCreateInFolder}
                  onToggleStar={toggleStarForPath}
                  onDuplicate={(path) => { void handleDuplicateNode(path); }}
                  onExportMarkdown={(path) => { void handleExportMarkdownNode(path); }}
                  expandAllSignal={treeExpandSignal}
                  collapseAllSignal={treeCollapseSignal}
                  onInvalidMove={(reason) => messageApi.warning(reason)}
                  expandedKeys={browsingExpandedKeys}
                  expandAll={isSearchMode}
                  onFolderCollapseChange={(folderPath, isCollapsedFolder) => {
                    if (isCollapsedFolder) {
                      setBrowsingExpandedKeys((prev) => prev.filter((key) => !isSamePath(String(key), folderPath)));
                    } else {
                      setBrowsingExpandedKeys((prev) => (
                        prev.some((key) => isSamePath(String(key), folderPath)) ? prev : [...prev, folderPath]
                      ));
                    }
                  }}
                  onDragSourceChange={(sourcePath) => {
                    internalTreeDragSourceRef.current = sourcePath;
                    if (!sourcePath) {
                      setIsTreeRootDropOver(false);
                    }
                  }}
                  starredPaths={starredPaths}
                />
              )}
            </div>
          </Dropdown>

          <button type="button" className="notes-import-bar" id="notes-import-dropzone" onClick={handleImportClick} onDrop={handleImportDrop} onDragOver={handleImportDragOver}>
            <FigmaIcon name="file-up" size={13} className="i" />
            <span>拖拽 .md 文件或文件夹到此处导入</span>
          </button>

          <div
            className="notes-sidebar-resize"
            role="separator"
            aria-label="调整侧栏宽度"
            aria-orientation="vertical"
            aria-valuemin={WORKSPACE_SIDEBAR_MIN_WIDTH}
            aria-valuemax={maxSidebarWidth}
            aria-valuenow={effectiveSidebarWidth}
            tabIndex={0}
            onMouseDown={handleSidebarResizeStart}
            onKeyDown={handleSidebarResizeKeyDown}
          />
          <input
            ref={importInputRef}
            type="file"
            accept=".md"
            multiple
            aria-hidden="true"
            tabIndex={-1}
            style={{ display: 'none' }}
            onChange={handleImportInputChange}
          />
        </aside>

        <div
          className={`wb-center-stage notes-center-stage${activeFile ? '' : ' is-empty'}${(showMissingTargetBanner || showWriteConflictBanner) ? ' has-missing-target-banner' : ''}`}
          id="notes-center-stage"
          data-external-lease-locked={isExternalLeaseLocked ? 'true' : undefined}
          aria-readonly={isExternalLeaseLocked ? 'true' : undefined}
        >
          {activeFile ? (
            <>
              <header className="notes-stage-head">
                <div className="notes-stage-head__left">
                  <button
                    type="button"
                    className="notes-head-icon-btn sidebar-toggle"
                    id="notes-toggle-left-btn"
                    data-side="left"
                    aria-expanded={!isSidebarCollapsed}
                    aria-controls="notes-left-rail"
                    aria-label="展开或收起文档目录"
                    title="展开或收起文档目录"
                    onClick={() => setSidebarCollapsed(!isSidebarCollapsed)}
                  >
                    <FigmaIcon name={getSidebarToggleIconName(!isSidebarCollapsed)} size={16} className="i" />
                  </button>
                  <button
                    type="button"
                    ref={workspaceMenuRef}
                    className="notes-head-path notes-workspace-trigger"
                    title={rootPath || workspaceName}
                    onClick={() => setIsWorkspacePanelOpen((open) => !open)}
                  >
                    {activeRelativePath ? formatRelativeDirBreadcrumb(activeRelativePath) : workspaceName}
                  </button>
                  <span className="notes-head-sep" aria-hidden="true">/</span>
                  <label htmlFor="notes-title-input" className="notes-sr-only">文档标题</label>
                  <input
                    id="notes-title-input"
                    className="notes-head-title-input"
                    type="text"
                    value={editorTitle}
                    readOnly={isExternalLeaseLocked}
                    placeholder="输入文档标题…"
                    onChange={(event) => setEditorTitle(event.target.value)}
                    onBlur={() => { void commitEditorTitle(); }}
                    onKeyDown={(event) => {
                      if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        event.currentTarget.blur();
                      }
                      if (event.key === 'Escape') {
                        event.preventDefault();
                        event.stopPropagation();
                        setEditorTitle(stripMarkdownExtension(getBasename(activeFile)));
                      }
                    }}
                  />
                </div>
                <div className="notes-stage-head__right">
                  <button
                    type="button"
                    className={`notes-head-icon-btn${activeIsStarred ? ' is-starred' : ''}`}
                    aria-pressed={activeIsStarred}
                    title={activeIsStarred ? '取消收藏' : '收藏此文档'}
                    aria-label={activeIsStarred ? '取消收藏' : '收藏此文档'}
                    onClick={toggleActiveStar}
                  >
                    <FigmaIcon name="star" size={15} className="i" />
                  </button>
                  <Dropdown
                    menu={{
                      items: moreMenuItems,
                      onClick: ({ key }) => {
                        void handleMoreMenuClick({ key });
                      },
                    }}
                    trigger={['click']}
                    placement="bottomRight"
                    classNames={{ root: `${paperFloatingPanelClassNames.dropdown} notes-more-dropdown` }}
                  >
                    <button
                      type="button"
                      className="notes-head-icon-btn"
                      aria-label="更多排版与文档设置"
                      aria-haspopup="menu"
                      title="更多排版与文档设置"
                    >
                      <FigmaIcon name="more" size={15} className="i" />
                    </button>
                  </Dropdown>
                </div>
              </header>

              {showMissingTargetBanner ? (
                <div
                  role="alert"
                  data-testid="notes-missing-target-banner"
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    padding: '8px 16px',
                    borderBottom: '1px solid var(--lm-paper-line-strong)',
                    background: 'var(--lm-paper-surface-subtle)',
                    color: 'var(--lm-paper-text)',
                    fontSize: 13,
                    flexShrink: 0,
                  }}
                >
                  <span style={{ minWidth: 0, flex: '1 1 220px', overflowWrap: 'anywhere' }}>当前笔记文件已在外部被删除或移动，未保存内容暂留在编辑器中。</span>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                    <DSButton
                      htmlType="button"
                      mode="primary"
                      size="sm"
                      disabled={isRecoveringMissingTarget}
                      onClick={() => { void handleRecreateMissingTarget(); }}
                    >
                      重建并保存
                    </DSButton>
                    <DSButton
                      htmlType="button"
                      mode="secondary"
                      size="sm"
                      disabled={isRecoveringMissingTarget}
                      onClick={() => { void handleDiscardMissingTarget(); }}
                    >
                      放弃修改
                    </DSButton>
                  </div>
                </div>
              ) : null}

              {showWriteConflictBanner && writeConflict ? (
                <div
                  role="alert"
                  data-testid="notes-write-conflict-banner"
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    padding: '8px 16px',
                    borderBottom: '1px solid var(--lm-paper-line-strong)',
                    background: 'var(--lm-paper-surface-subtle)',
                    color: 'var(--lm-paper-text)',
                    fontSize: 13,
                    flexShrink: 0,
                  }}
                >
                  <span style={{ minWidth: 0, flex: '1 1 220px', overflowWrap: 'anywhere' }}>
                    {writeConflict.conflict.backupPath
                      ? `当前笔记在外部已被修改，已将外部版本备份为 ${getBasename(writeConflict.conflict.backupPath)}，请选择处理方式。`
                      : '当前笔记在外部已被修改，请选择保留外部版本或用当前草稿覆盖。'}
                  </span>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                    <DSButton
                      htmlType="button"
                      mode="secondary"
                      size="sm"
                      disabled={isResolvingWriteConflict}
                      onClick={() => { void handleResolveWriteConflict('keep-external'); }}
                    >
                      保留外部版本
                    </DSButton>
                    <DSButton
                      htmlType="button"
                      mode="primary"
                      size="sm"
                      disabled={isResolvingWriteConflict}
                      onClick={() => { void handleResolveWriteConflict('overwrite-local'); }}
                    >
                      覆盖为当前草稿
                    </DSButton>
                    {writeConflict.conflict.backupPath ? (
                      <DSButton
                        htmlType="button"
                        mode="secondary"
                        size="sm"
                        disabled={isResolvingWriteConflict}
                        onClick={() => { void handleRevealConflictBackup(writeConflict.conflict.backupPath!); }}
                      >
                        查看外部备份
                      </DSButton>
                    ) : null}
                  </div>
                </div>
              ) : null}

              <Suspense fallback={notesEditorLoadingFallback}>
                <MdxEditorWrapper
                  key={editorSessionKey}
                  sessionKey={editorSessionKey}
                  markdown={draftContent}
                  fileName={activeFile}
                  baseDir={getDirname(activeFile) || null}
                  rootDir={rootPath || null}
                  relativePath={activeRelativePath}
                  readOnly={isExternalLeaseLocked}
                  onChange={(markdown) => {
                    if (isExternalLeaseLocked) return;
                    const currentFile = activeFileRef.current;
                    if (currentFile) {
                      updateDraft(currentFile, markdown);
                    }
                  }}
                  onRename={async (newName) => {
                    if (isExternalLeaseLocked) return false;
                    const sourceFile = activeFileRef.current;
                    if (!sourceFile || isRenamingTitleRef.current) return false;
                    const validationError = validateNoteSegmentName(newName);
                    if (validationError) {
                      messageApi.warning(validationError);
                      return false;
                    }
                    const target: RenameTarget = {
                      path: sourceFile,
                      type: 'file',
                      name: stripMarkdownExtension(getBasename(sourceFile)),
                    };
                    const nextPath = buildRenamedPath(target, newName);
                    if (isExactSamePath(nextPath, sourceFile)) return true;
                    const lockPaths = [sourceFile, nextPath];
                    if (hasOverlappingPendingPath(lockPaths)) return false;
                    isRenamingTitleRef.current = true;
                    lockPaths.forEach((p) => pendingPathOpsRef.current.add(p));
                    try {
                      await drainPendingMetaWrites();
                      pendingPathMigrationRef.current = { from: sourceFile, to: nextPath };
                      const succeeded = await renameNode(sourceFile, nextPath);
                      if (succeeded !== false) {
                        migrateMetaForPathChange(sourceFile, nextPath);
                      } else {
                        pendingPathMigrationRef.current = null;
                      }
                      return succeeded;
                    } finally {
                      lockPaths.forEach((p) => pendingPathOpsRef.current.delete(p));
                      isRenamingTitleRef.current = false;
                    }
                  }}
                  saveState={saveState}
                  isSaving={saveState === 'saving'}
                  showTitlebar={false}
                  fontFamily={fontFamily}
                  fontSize={fontSize}
                  metaBar={showTags ? (
                    <div className="notes-meta-bar" aria-label="文档标签">
                      <span className="notes-meta-label">标签</span>
                      {activeTags.map((tag) => (
                        <span key={tag} className="notes-tag-chip">
                          <span>#{tag}</span>
                          <button
                            type="button"
                            className="notes-tag-chip__remove"
                            aria-label={`移除标签 ${tag}`}
                            onClick={() => updateActiveTags((tags) => tags.filter((item) => item !== tag))}
                          >
                            ×
                          </button>
                        </span>
                      ))}
                      <input
                        className="notes-tag-input"
                        type="text"
                        value={tagInput}
                        readOnly={isExternalLeaseLocked}
                        maxLength={14}
                        placeholder="回车添加标签"
                        aria-label="添加标签"
                        onChange={(event) => setTagInput(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                          if (event.key !== 'Enter') return;
                          event.preventDefault();
                          const nextTag = tagInput.trim().replace(/^#+/, '').trim();
                          if (!nextTag) return;
                          if (activeTags.includes(nextTag)) {
                            messageApi.info(`标签「${nextTag}」已存在`);
                            setTagInput('');
                            return;
                          }
                          if (activeTags.length >= 20) {
                            messageApi.warning('每篇笔记最多添加 20 个标签');
                            return;
                          }
                          updateActiveTags((tags) => [...tags, nextTag]);
                          setTagInput('');
                        }}
                      />
                    </div>
                  ) : null}
                />
              </Suspense>
            </>
          ) : (
            <>
              <header className="notes-stage-head">
                <div className="notes-stage-head__left">
                  <button
                    type="button"
                    className="notes-head-icon-btn sidebar-toggle"
                    id="notes-toggle-left-btn"
                    data-side="left"
                    aria-expanded={!isSidebarCollapsed}
                    aria-controls="notes-left-rail"
                    aria-label="展开或收起文档目录"
                    title="展开或收起文档目录"
                    onClick={() => setSidebarCollapsed(!isSidebarCollapsed)}
                  >
                    <FigmaIcon name={getSidebarToggleIconName(!isSidebarCollapsed)} size={16} className="i" />
                  </button>
                  <button
                    type="button"
                    ref={workspaceMenuRef}
                    className="notes-head-path notes-workspace-trigger"
                    title={rootPath || workspaceName}
                    onClick={() => setIsWorkspacePanelOpen((open) => !open)}
                  >
                    {workspaceName}
                  </button>
                </div>
              </header>
              <div className="notes-empty-stage">
                <span className="notes-empty-stage__icon" aria-hidden="true">
                  <FigmaIcon name="file-text" size={22} className="i" />
                </span>
                <h3>
                  {isSearchMode
                    ? '没有找到匹配的文档'
                    : fileTree.length > 0
                      ? '选择一篇笔记开始写作'
                      : '还没有笔记文档'}
                </h3>
                <p>
                  {isSearchMode
                    ? '试试更换关键词或清空筛选条件，也可以直接新建一篇继续记录。'
                    : fileTree.length > 0
                      ? '从左侧文件列表选择已有笔记，或新建、导入一篇继续记录。'
                      : '点击下方按钮开始写下今天的第一条想法。'}
                </p>
                <div className="notes-empty-stage__actions">
                  {isSearchMode ? (
                    <DSButton htmlType="button" mode="secondary" onClick={() => setSearchQuery('')}>
                      恢复全部
                    </DSButton>
                  ) : null}
                  <DSButton htmlType="button" mode="primary" onClick={() => openCreateModal('file')}>
                    新建一篇笔记
                  </DSButton>
                  <DSButton htmlType="button" mode="secondary" onClick={handleImportClick}>
                    导入 Markdown
                  </DSButton>
                </div>
              </div>
            </>
          )}
        </div>

        {showOutlineRail ? (
          <NotesOutlineRail
            markdown={draftContent}
            documentKey={editorSessionKey}
            onSelectHeading={handleOutlineSelect}
            onClose={() => setOutlineRailOpen(false)}
            updatedText={activeUpdatedText}
          />
        ) : null}
      </div>

      {isWorkspacePanelOpen && workspacePanelStyle
        ? createPortal(
            <div
              ref={workspacePanelRef}
              className="notes-workspace-panel"
              role="dialog"
              aria-label="笔记位置详情"
              style={workspacePanelStyle}
            >
              <div className="notes-workspace-panel-label">完整路径</div>
              <DSInput
                value={rootPath || ''}
                readOnly
                aria-label="笔记完整路径"
                className="notes-workspace-panel-path"
              />
              <div className="notes-workspace-panel-actions">
                <DSButton htmlType="button" mode="secondary" onClick={() => void handleCopyRootPath()} disabled={!rootPath}>
                  复制路径
                </DSButton>
                <DSButton htmlType="button" mode="secondary" onClick={() => void handleOpenRoot()} disabled={!rootPath}>
                  在资源管理器中打开
                </DSButton>
                <DSButton htmlType="button" mode="primary" onClick={() => void handleSwitchWorkspace()}>
                  更换笔记文件夹
                </DSButton>
              </div>
            </div>,
            document.body,
          )
        : null}

      <PaperModal
        title="删除非空文件夹"
        open={Boolean(nonEmptyDeleteTarget)}
        onClose={() => {
          if (isDeletingFolderRef.current) return;
          setNonEmptyDeleteTarget(null);
        }}
        closeDisabled={isDeletingFolder}
        kind="form"
        size="compact"
        width={556}
        fixedFooter
        closeLabel="关闭删除非空文件夹确认"
        className="notes-del-folder-dialog"
        dataTestId="notes-del-folder-dialog"
        destroyOnHidden
        footer={(
          <div className="notes-del-folder-foot">
            <DSButton
              htmlType="button"
              mode="secondary"
              disabled={isDeletingFolder}
              onClick={() => setNonEmptyDeleteTarget(null)}
            >
              取消
            </DSButton>
            <DSButton
              htmlType="button"
              mode="secondary"
              icon={<FigmaIcon name="folder" size={14} />}
              loading={isDeletingFolder}
              disabled={isDeletingFolder}
              onClick={() => { void handleConfirmDeleteFolderKeepNotes(); }}
            >
              仅删文件夹，笔记移至根目录保留
            </DSButton>
            <DSButton
              htmlType="button"
              mode="primary"
              intent="danger"
              icon={<FigmaIcon name="trash" size={14} />}
              loading={isDeletingFolder}
              disabled={isDeletingFolder}
              onClick={() => { void handleConfirmDeleteFolderWithAll(); }}
            >
              连同笔记一起删除
            </DSButton>
          </div>
        )}
      >
        <p className="notes-del-folder-desc">
          文件夹 <strong>「{nonEmptyDeleteTarget?.name ?? ''}」</strong> 内包含{' '}
          <strong>{nonEmptyDeleteTarget?.fileCount ?? 0}</strong> 篇笔记或子项，请选择处理方式：
        </p>
      </PaperModal>

      <div
        className="notes-toast"
        id="notes-toast"
        data-testid="notes-toast"
        role="status"
        aria-live="polite"
        hidden={!notesToast}
      >
        <span>{notesToast?.message ?? ''}</span>
        {notesToast?.undoToken ? (
          <button
            type="button"
            className="notes-toast__undo"
            onClick={() => { void handleUndoDelete(notesToast.undoToken!); }}
          >
            撤销
          </button>
        ) : null}
      </div>

      <PaperModal
        title={createType === 'file' ? '新建笔记' : '新建文件夹'}
        open={isCreateModalOpen}
        onClose={() => {
          if (isCreatingRef.current) return;
          setIsCreateModalOpen(false);
        }}
        closeDisabled={isCreating}
        kind="form"
        size="compact"
        width={520}
        fixedFooter
        closeLabel={createType === 'file' ? '关闭新建笔记' : '关闭新建文件夹'}
        dataTestId="notes-create-paper-modal"
        footer={[
          <DSButton key="cancel" htmlType="button" mode="secondary" disabled={isCreating} onClick={() => setIsCreateModalOpen(false)}>
            取消
          </DSButton>,
          <DSButton key="submit" htmlType="button" mode="primary" loading={isCreating} disabled={isCreating} onClick={handleCreateSubmit}>
            创建
          </DSButton>,
        ]}
        destroyOnHidden
      >
        <Form form={createForm} layout="vertical" className="paper-form-stack notes-create-paper-form">
          <section className="paper-section-card">
          <Form.Item
            name="name"
            label="名称"
            rules={[
              { required: true, whitespace: true, message: '请输入名称' },
              {
                validator: (_, value: string) => {
                  if (typeof value !== 'string' || !value.trim()) {
                    return Promise.resolve();
                  }
                  const error = validateNoteSegmentName(value);
                  return error ? Promise.reject(new Error(error)) : Promise.resolve();
                },
              },
            ]}
          >
            <DSInput
              autoFocus
              disabled={isCreating}
              placeholder={createType === 'file' ? '输入笔记名称（自动补全 .md）' : '输入文件夹名称'}
              onPressEnter={() => {
                if (isCreatingRef.current) return;
                void handleCreateSubmit();
              }}
            />
          </Form.Item>
          </section>
        </Form>
      </PaperModal>

      <PaperModal
        title="未保存内容尚未恢复"
        open={pendingSwitchAfterMissingTarget !== null}
        onClose={() => {
          if (!isRecoveringMissingTarget) {
            setPendingSwitchAfterMissingTarget(null);
          }
        }}
        kind="form"
        size="compact"
        stackLevel={2}
        fixedFooter
        closeLabel="取消切换笔记"
        dataTestId="notes-missing-target-switch-modal"
        footer={[
          <DSButton
            key="cancel"
            htmlType="button"
            mode="secondary"
            disabled={isRecoveringMissingTarget}
            onClick={() => setPendingSwitchAfterMissingTarget(null)}
          >
            取消
          </DSButton>,
          <DSButton
            key="discard"
            htmlType="button"
            mode="secondary"
            disabled={isRecoveringMissingTarget}
            onClick={() => { void handleConfirmSwitchAfterMissingTarget('discard'); }}
          >
            放弃草稿并切换
          </DSButton>,
          <DSButton
            key="recreate"
            htmlType="button"
            mode="primary"
            loading={isRecoveringMissingTarget}
            disabled={isRecoveringMissingTarget}
            onClick={() => { void handleConfirmSwitchAfterMissingTarget('recreate'); }}
          >
            重建并保存，再切换
          </DSButton>,
        ]}
        destroyOnHidden
      >
        <p style={{ margin: 0, lineHeight: 1.6 }}>
          当前笔记文件已在外部被删除或移动，未保存的草稿暂留在编辑器中。切换前请选择处理方式：
        </p>
      </PaperModal>
    </div>
  );
};

const NotesPage: React.FC<NotesPageProps> = ({
  onNavigate,
  libraryMode,
  requestedLibraryMode,
  enableInternalLibrarySwitch = true,
}) => {
  const [currentLibraryMode, setCurrentLibraryMode] = useState<LibraryMode>(() => (
    requestedLibraryMode || libraryMode || readStoredLibraryMode()
  ));

  useEffect(() => {
    const nextLibraryMode = requestedLibraryMode || libraryMode;
    if (!nextLibraryMode) {
      return;
    }

    setCurrentLibraryMode(nextLibraryMode);
    safeLocalStorageSetItem(LIBRARY_MODE_STORAGE_KEY, nextLibraryMode);
  }, [libraryMode, requestedLibraryMode]);

  const updateLibraryMode = (nextLibraryMode: LibraryMode) => {
    setCurrentLibraryMode(nextLibraryMode);
    safeLocalStorageSetItem(LIBRARY_MODE_STORAGE_KEY, nextLibraryMode);
  };

  const handleLibraryNavigate = (key: string) => {
    if (enableInternalLibrarySwitch && key === '10') {
      updateLibraryMode('journals');
    } else if (enableInternalLibrarySwitch && key === '9') {
      updateLibraryMode('notes');
    }

    onNavigate?.(key);
  };

  if (currentLibraryMode === 'journals') {
    return (
      <Suspense fallback={journalWorkspaceLoadingFallback}>
        <JournalLibraryWorkspace onNavigate={handleLibraryNavigate} />
      </Suspense>
    );
  }

  return <NotesWorkspace onNavigate={handleLibraryNavigate} />;
};

export default NotesPage;
