import React, { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { App, Dropdown, message } from 'antd';
import type { MenuProps } from 'antd';
import { DSButton, DSGhostButton, FigmaIcon, getSidebarToggleIconName } from '../../components/design-system';
import type { FileNode, NoteSearchResult } from '../../global';
import type { AppSettings, DBData } from '../../types';
import CustomLoading from '../../components/CustomLoading';
import { PaperModal, paperFloatingPanelClassNames } from '../../components/paper';
import { DB_UPDATED_EVENT, getDB } from '../../services/db';
import { formatClockTimeByHourCycle, formatDate } from '../../utils/dateFormatting';
import { useDailyJournalTemplates } from '../../hooks/useDailyJournalTemplates';
import {
  buildJournalTemplateContextFromData,
  findJournalTemplateById,
  getOrderedQuickTemplates,
  resolveJournalTemplateVariables,
  setAutoApplyOnNewDay,
  type JournalTemplateContext,
} from '../../services/dailyJournalTemplates';
import { countMarkdownVisibleChars } from '../../utils/markdownPlainText';
import HomeTemplateApplyModal from '../home/HomeTemplateApplyModal';
import HomeTemplateStudioModal, { type HomeTemplateDraftSeed } from '../home/HomeTemplateStudioModal';
import PrototypeFileTree, { type JournalTreeMenuHandlers } from '../Notes/components/FileSidebar/PrototypeFileTree';
import {
  getDisplayModeLabel,
  readStoredDisplayMode,
  type NotesEditorDisplayMode,
} from '../Notes/components/Editor/notesEditorDisplayMode';
import NotesOutlineRail from '../Notes/components/Outline/NotesOutlineRail';
import { scrollToOutlineHeading, type NotesOutlineItem } from '../Notes/utils/outline';
import { getBasename, getDirname, getPathSeparator, isDescendantPath, isSamePath, normalizePathKey } from '../Notes/utils/path';
import { useJournalLibrary } from './hooks/useJournalLibrary';
import { useTransientScrollbar } from '../../hooks/useTransientScrollbar';
import { useResponsiveRailState } from '../../hooks/useResponsiveRailState';
import { hasVisibleAntdOverlay } from '../focus-timer/useFocusZenAndShortcuts';
import { toAppUserFriendlyError } from '../../shared/userFacingErrors';
import { copyTextSafely } from '../../utils/clipboard';
import { formatLogicalDate } from '../../utils/logicalDate';
import { getJournalMoodColor, JOURNAL_MOODS, type JournalMood } from './journalMoods';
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
} from '../Notes/utils/workspacePreferences';
import '../Notes/notes.css';
import '../Notes/notes-prototype.css';

const SEARCH_DEBOUNCE_MS = 200;
const JOURNAL_DELETE_RESTRICTION_NOTICE =
  '当前阶段日记库仍不开放正式删除入口，清空正文只会保留为空白日记。';
const MdxEditorWrapper = React.lazy(() => import('../Notes/components/Editor/MdxEditorWrapper'));

const countLeafNodes = (nodes: FileNode[]): number => (
  nodes.reduce((total, node) => (
    node.isLeaf ? total + 1 : total + countLeafNodes(node.children ?? [])
  ), 0)
);

const treeContainsFileName = (nodes: FileNode[], fileName: string): boolean => {
  for (const node of nodes) {
    if (node.isLeaf && getBasename(node.key) === fileName) return true;
    if (node.children?.length && treeContainsFileName(node.children, fileName)) return true;
  }
  return false;
};

const filterTreeByPaths = (nodes: FileNode[], paths: Set<string>): FileNode[] => {
  const normalizedPaths = new Set(Array.from(paths, (item) => normalizePathKey(item)));
  const visit = (items: FileNode[]): FileNode[] =>
    items.flatMap((node) => {
      if (node.isLeaf) return normalizedPaths.has(normalizePathKey(node.key)) ? [node] : [];
      const children = visit(node.children ?? []);
      return children.length ? [{ ...node, children }] : [];
    });
  return visit(nodes);
};

const filterTreeByPredicate = (nodes: FileNode[], predicate: (path: string) => boolean): FileNode[] => (
  nodes.flatMap((node) => {
    if (node.isLeaf) return predicate(node.key) ? [node] : [];
    const children = filterTreeByPredicate(node.children ?? [], predicate);
    return children.length ? [{ ...node, children }] : [];
  })
);

const journalEditorLoadingFallback = (
  <div className="notes-empty">
    <div className="notes-empty-card">
      <CustomLoading size={32} />
      <div className="notes-empty-title">正在加载日记编辑器</div>
      <div className="notes-empty-copy">首次打开日记时会按需加载编辑器依赖。</div>
    </div>
  </div>
);

const getRelativePath = (fullPath: string | null, rootPath: string): string | null => {
  if (!fullPath || !rootPath) return null;
  if (isSamePath(fullPath, rootPath)) {
    return getBasename(fullPath);
  }

  if (!isDescendantPath(fullPath, rootPath)) {
    return getBasename(fullPath);
  }

  const separator = getPathSeparator(fullPath || rootPath);
  const normalizedRoot = rootPath.replace(/[\\/]+/g, separator).replace(/[\\/]+$/, '');
  const normalizedFullPath = fullPath.replace(/[\\/]+/g, separator);
  return normalizedFullPath.slice(normalizedRoot.length + 1);
};

const formatJournalUpdatedAt = (
  updatedAt?: string,
  settings?: AppSettings | null,
): string | null => {
  if (!updatedAt) return null;
  const parsed = new Date(updatedAt);
  if (Number.isNaN(parsed.getTime())) return null;
  const hourCycle = settings?.schedule?.timeFormat === '12h' ? '12h' : '24h';
  const datePart = formatDate(parsed, settings ?? undefined);
  const timePart = formatClockTimeByHourCycle(parsed, hourCycle);
  return datePart && timePart ? `${datePart} ${timePart}` : null;
};

const formatJournalHeaderPath = (relativePath: string | null): string => {
  if (!relativePath) return '日记库';
  const dir = getDirname(relativePath);
  if (!dir) return '日记库';
  const segments = dir.split(/[\\/]+/).filter(Boolean);
  return segments.length ? segments.join(' / ') : '日记库';
};

interface JournalLibraryWorkspaceProps {
  onNavigate?: (key: string) => void;
}

const JournalLibraryWorkspace: React.FC<JournalLibraryWorkspaceProps> = ({ onNavigate }) => {
  const app = App.useApp();
  const messageApi = typeof app.message?.success === 'function' ? app.message : message;
  const {
    store: templateStore,
    saveStore: saveTemplateStore,
    lastError: templateStoreError,
  } = useDailyJournalTemplates();
  const [dbSnapshot, setDbSnapshot] = useState<DBData | null>(null);
  const [templateStudioOpen, setTemplateStudioOpen] = useState(false);
  const [studioInitialTemplateId, setStudioInitialTemplateId] = useState<string | null>(null);
  const [studioInitialDraft, setStudioInitialDraft] = useState<HomeTemplateDraftSeed | null>(null);
  const [studioTargetFile, setStudioTargetFile] = useState<string | null>(null);
  const [studioTargetDate, setStudioTargetDate] = useState<string | null>(null);
  const [journalUndoState, setJournalUndoState] = useState<{
    path: string;
    previousContent: string;
    message: string;
  } | null>(null);
  const [pendingTemplateApply, setPendingTemplateApply] = useState<{
    targetFile: string;
    targetDate: string;
    templateName: string;
    resolvedContent: string;
    existingContent: string;
  } | null>(null);
  const {
    rootPath,
    todayDate: hookTodayDate,
    fileTree,
    activeFile,
    fileContent,
    isLoading,
    saveState,
    isExternalLeaseLocked = false,
    metaByDate = {},
    mirrorConflicts = [],
    lastMirrorConflict = null,
    dismissMirrorConflict = () => undefined,
    writeConflict = null,
    resolveWriteConflict,
    updateJournalMeta = async () => false,
    openFile,
    updateDraft,
    search,
    openToday,
    createTodayJournal,
    resolveCurrentTodayDate,
    loadTree,
    openRoot,
    openPath = async () => ({ success: true }),
    reveal,
  } = useJournalLibrary();

  const activeFileRef = useRef<string | null>(activeFile);
  activeFileRef.current = activeFile;
  const fileContentRef = useRef<string>(fileContent);
  fileContentRef.current = fileContent;

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<NoteSearchResult[]>([]);
  const [searchState, setSearchState] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const [isMissingTodayModalOpen, setIsMissingTodayModalOpen] = useState(false);
  const [isCreatingTodayJournal, setIsCreatingTodayJournal] = useState(false);
  const [isTodayActionPending, setIsTodayActionPending] = useState(false);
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
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [activeMoodFilter, setActiveMoodFilter] = useState<'all' | JournalMood>('all');
  const [sidebarWidth, setSidebarWidth] = useState(() => readSharedSidebarWidth());
  const [stageWidth, setStageWidth] = useState(0);
  const [fontFamily, setFontFamily] = useState<WorkspaceFontFamily>(() => readSharedFontFamily());
  const [fontSize, setFontSize] = useState<WorkspaceFontSize>(() => readSharedFontSize());
  const [editorDisplayMode, setEditorDisplayMode] = useState<NotesEditorDisplayMode>(() => readStoredDisplayMode());
  const shellRef = useRef<HTMLDivElement | null>(null);
  const stageWidthRef = useRef(0);
  const showOutlineRailRef = useRef(false);
  const emptyBodyNoticeShownForRef = useRef<string | null>(null);
  const sidebarWidthRef = useRef(sidebarWidth);
  const sidebarResizeCleanupRef = useRef<(() => void) | null>(null);
  const todayActionLockRef = useRef(false);
  const treeScrollbar = useTransientScrollbar();

  const refreshDbSnapshot = useCallback(async (): Promise<DBData | null> => {
    try {
      const db = await getDB();
      setDbSnapshot(db);
      return db;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    void refreshDbSnapshot();
  }, [refreshDbSnapshot]);

  useEffect(() => {
    const handleDbUpdated = (event: Event) => {
      const detail = (event as CustomEvent<{ key?: string } | undefined>).detail;
      if (!detail?.key || detail.key === 'settings' || detail.key === 'all') {
        void refreshDbSnapshot();
      }
    };
    window.addEventListener(DB_UPDATED_EVENT, handleDbUpdated as EventListener);
    return () => window.removeEventListener(DB_UPDATED_EVENT, handleDbUpdated as EventListener);
  }, [refreshDbSnapshot]);

  useEffect(() => {
    if (templateStoreError) {
      messageApi.error(templateStoreError);
    }
  }, [messageApi, templateStoreError]);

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

  const setSidebarCollapsed = (nextCollapsed: boolean) => {
    if (!nextCollapsed && isNarrowStage) {
      closeOutlineNarrow();
    }
    setSidebarRailOpen(!nextCollapsed);
  };

  useEffect(() => {
    const isNarrowOutlineOpen = Boolean(activeFile && isOutlineOpen);
    if (!isNarrowStage || (isSidebarCollapsed && !isNarrowOutlineOpen)) return;
    const handleEsc = (event: KeyboardEvent) => {
      if (event.repeat || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      if (event.key === 'Escape') {
        if (hasVisibleAntdOverlay()) return;
        event.preventDefault();
        event.stopPropagation();
        closeSidebarNarrow();
        closeOutlineNarrow();
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [activeFile, closeOutlineNarrow, closeSidebarNarrow, isNarrowStage, isOutlineOpen, isSidebarCollapsed]);

  useEffect(() => {
    const handleQuickSearch = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'f') return;
      if (event.defaultPrevented || event.repeat || hasVisibleAntdOverlay()) return;
      event.preventDefault();
      if (isNarrowStage) {
        closeOutlineNarrow();
      }
      setSidebarRailOpen(true);
      setIsSearchOpen(true);
    };
    window.addEventListener('keydown', handleQuickSearch);
    return () => window.removeEventListener('keydown', handleQuickSearch);
  }, [closeOutlineNarrow, isNarrowStage, setSidebarRailOpen]);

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

  useEffect(() => {
    if (!isSearchOpen) return;
    const frame = window.requestAnimationFrame(() => {
      const input = document.getElementById('notes-search-input') as HTMLInputElement | null;
      input?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [isSearchOpen]);

  const trimmedSearchQuery = searchQuery.trim();
  const isSearchMode = trimmedSearchQuery.length > 0;
  const activeRelativePath = useMemo(() => getRelativePath(activeFile, rootPath), [activeFile, rootPath]);
  const resolvedTodayDate = hookTodayDate || formatLogicalDate(new Date(), 0);
  const hasTodayJournal = useMemo(
    () => treeContainsFileName(fileTree, `${resolvedTodayDate}.md`),
    [fileTree, resolvedTodayDate],
  );
  const activeJournalDate = activeRelativePath ? getBasename(activeRelativePath).replace(/\.md$/i, '') : '';
  const activeMeta = activeJournalDate ? metaByDate[activeJournalDate] : undefined;
  const activeMood = activeMeta?.mood;
  const starredOverrideRef = useRef<{ date: string; value: boolean } | null>(null);
  useEffect(() => {
    starredOverrideRef.current = null;
  }, [activeJournalDate, activeMeta?.starred]);
  const moodByPath = useMemo(() => {
    const map: Record<string, string> = {};
    const walk = (nodes: FileNode[]) => {
      nodes.forEach((node) => {
        if (node.isLeaf) {
          const date = getBasename(node.key).replace(/\.md$/i, '');
          const mood = metaByDate[date]?.mood;
          if (mood) map[node.key] = mood;
        } else if (node.children) {
          walk(node.children);
        }
      });
    };
    walk(fileTree);
    return map;
  }, [fileTree, metaByDate]);
  const starredJournalPaths = useMemo(() => {
    const paths = new Set<string>();
    const walk = (nodes: FileNode[]) => {
      nodes.forEach((node) => {
        if (node.isLeaf) {
          const date = getBasename(node.key).replace(/\.md$/i, '');
          if (metaByDate[date]?.starred) paths.add(node.key);
        } else if (node.children) {
          walk(node.children);
        }
      });
    };
    walk(fileTree);
    return paths;
  }, [fileTree, metaByDate]);
  const displayFileTree = useMemo(() => {
    const moodFiltered = activeMoodFilter === 'all'
      ? fileTree
      : filterTreeByPredicate(fileTree, (path) => (
        metaByDate[getBasename(path).replace(/\.md$/i, '')]?.mood === activeMoodFilter
      ));
    return isSearchMode
      ? filterTreeByPaths(moodFiltered, new Set(searchResults.map((result) => result.path)))
      : moodFiltered;
  }, [activeMoodFilter, fileTree, isSearchMode, metaByDate, searchResults]);
  const visibleMatchCount = useMemo(() => countLeafNodes(displayFileTree), [displayFileTree]);

  useEffect(() => {
    if (!trimmedSearchQuery) {
      setSearchState('idle');
      setSearchResults([]);
      return;
    }

    let cancelled = false;
    setSearchState('loading');

    const timer = window.setTimeout(async () => {
      try {
        const results = await search(trimmedSearchQuery, { limit: 50 });
        if (cancelled) {
          return;
        }

        setSearchResults(results);
        setSearchState('success');
      } catch (error) {
        if (cancelled) {
          return;
        }

        setSearchResults([]);
        setSearchState('error');
        messageApi.error(toAppUserFriendlyError(error, '搜索日记失败'));
      }
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [messageApi, search, trimmedSearchQuery]);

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

  const handleOutlineSelect = (heading: NotesOutlineItem) => {
    const editorRoot = document.querySelector('.notes-editor-pane') ?? document.querySelector('.notes-mdxeditor');
    scrollToOutlineHeading(editorRoot, heading);
    if (isNarrowStage) {
      closeOutlineNarrow();
    }
  };

  const resolveTemplateForDate = useCallback(
    async (rawContent: string, targetDate: string, options?: { forceFreshDb?: boolean }): Promise<string> => {
      const freshDb = options?.forceFreshDb
        ? ((await refreshDbSnapshot()) ?? dbSnapshot)
        : (dbSnapshot ?? (await refreshDbSnapshot()));
      const ctx = buildJournalTemplateContextFromData(freshDb, targetDate);
      return resolveJournalTemplateVariables(rawContent, ctx);
    },
    [dbSnapshot, refreshDbSnapshot],
  );

  const resolveAutoApplyTodayTemplate = useCallback(async (targetDate?: string): Promise<string> => {
    const resolvedDate = targetDate ?? resolvedTodayDate;
    const freshDb = (await refreshDbSnapshot()) ?? dbSnapshot;
    // 若当日在主库已有记录（例如用户在每日总结中刻意清空成空白），绝不重新灌回模板
    if (freshDb?.journals && Object.prototype.hasOwnProperty.call(freshDb.journals, resolvedDate)) {
      return '';
    }
    if (!templateStore.autoApplyOnNewDay || !templateStore.defaultTemplateId) {
      return '';
    }
    const defaultTpl = findJournalTemplateById(templateStore, templateStore.defaultTemplateId);
    if (!defaultTpl || defaultTpl.isHidden || !defaultTpl.content.trim()) {
      return '';
    }
    const ctx = buildJournalTemplateContextFromData(freshDb, resolvedDate);
    return resolveJournalTemplateVariables(defaultTpl.content, ctx);
  }, [dbSnapshot, refreshDbSnapshot, resolvedTodayDate, templateStore]);

  const handleOpenToday = async () => {
    if (todayActionLockRef.current || isCreatingTodayJournal) {
      return;
    }

    todayActionLockRef.current = true;
    setIsTodayActionPending(true);
    try {
      setSearchQuery('');
      setActiveMoodFilter('all');
      const result = await openToday();
      if (result.status === 'opened') {
        if (isNarrowStage) {
          setSidebarCollapsed(true);
        }
      } else if (result.status === 'missing_today') {
        const targetTodayDate = result.todayDate ?? await (resolveCurrentTodayDate?.() ?? Promise.resolve(resolvedTodayDate));
        const template = await resolveAutoApplyTodayTemplate(targetTodayDate);
        const created = await createTodayJournal(template, targetTodayDate);
        if (created) {
          messageApi.success('已创建今日日记');
          if (isNarrowStage) {
            setSidebarCollapsed(true);
          }
        } else {
          setIsMissingTodayModalOpen(true);
        }
      }
    } finally {
      todayActionLockRef.current = false;
      setIsTodayActionPending(false);
    }
  };

  const handleSelectMood = async (mood: JournalMood) => {
    if (!activeJournalDate || activeMood === mood) return;
    const updated = await updateJournalMeta(activeJournalDate, { mood });
    if (updated) messageApi.success(`已记录心情：${mood}`);
  };

  const handleToggleStar = async () => {
    if (!activeJournalDate) return;
    const currentStarred = starredOverrideRef.current?.date === activeJournalDate
      ? starredOverrideRef.current.value
      : Boolean(activeMeta?.starred);
    const nextStarred = !currentStarred;
    starredOverrideRef.current = { date: activeJournalDate, value: nextStarred };
    const updated = await updateJournalMeta(activeJournalDate, { starred: nextStarred });
    if (updated) {
      messageApi.success(nextStarred ? '已收藏日记' : '已取消收藏');
    } else {
      starredOverrideRef.current = null;
    }
  };

  const executeApplyJournalTemplate = useCallback(
    (
      targetFile: string,
      existingContent: string,
      resolvedContent: string,
      mode: 'append' | 'replace',
      templateName?: string,
    ) => {
      const nextContent = mode === 'append' && existingContent.trim().length > 0
        ? `${existingContent}${
            existingContent.endsWith('\n\n')
              ? ''
              : existingContent.endsWith('\n')
                ? '\n'
                : '\n\n'
          }${resolvedContent}`
        : resolvedContent;
      const applied = updateDraft(targetFile, nextContent);
      if (!applied) {
        messageApi.warning('未能写入目标日记，请确认当前已切换至该日记后再试');
        return false;
      }
      const label = templateName ? `模板「${templateName}」` : '日记模板';
      setJournalUndoState({
        path: targetFile,
        previousContent: existingContent,
        message: mode === 'append' && existingContent.trim().length > 0
          ? `已将${label}追加到末尾`
          : `已套用${label}`,
      });
      if (mode === 'append' && existingContent.trim().length > 0) {
        messageApi.success(`已将${label}追加到末尾`);
      } else if (existingContent.trim().length > 0) {
        messageApi.success(`已用${label}替换当前内容`);
      } else {
        messageApi.success(`已套用${label}`);
      }
      return true;
    },
    [messageApi, updateDraft],
  );

  const handleUndoTemplateApply = useCallback(() => {
    if (!journalUndoState) return;
    if (isExternalLeaseLocked) return;
    const restored = updateDraft(journalUndoState.path, journalUndoState.previousContent);
    setJournalUndoState(null);
    if (restored) {
      messageApi.success('已恢复套用前的内容');
    }
  }, [isExternalLeaseLocked, journalUndoState, messageApi, updateDraft]);

  const handleToggleAutoApplyTemplate = useCallback(async (nextEnabled: boolean) => {
    if (isExternalLeaseLocked) return;
    const nextStore = setAutoApplyOnNewDay(templateStore, nextEnabled);
    if (nextEnabled && !nextStore.defaultTemplateId) {
      messageApi.warning('暂无可用模板，请先在模板库中新建或恢复模板');
      setStudioInitialDraft(null);
      setTemplateStudioOpen(true);
      return;
    }
    const ok = await saveTemplateStore(nextStore);
    if (!ok) {
      messageApi.error('更新自动套用设置失败，请重试');
      return;
    }
    if (nextEnabled) {
      const defaultTpl = findJournalTemplateById(nextStore, nextStore.defaultTemplateId);
      messageApi.success(defaultTpl
        ? `已开启新的一天自动套用（默认：${defaultTpl.name}）`
        : '已开启新的一天自动套用');
    } else {
      messageApi.success('已关闭自动套用，新的一天将空白开始');
    }
  }, [isExternalLeaseLocked, messageApi, saveTemplateStore, templateStore]);

  const openTemplateApplyFlow = useCallback(
    async (
      targetFile: string,
      targetContent: string,
      templateSpec?: { name: string; content: string; alreadyResolved?: boolean },
    ) => {
      const targetDate = getBasename(targetFile).replace(/\.md$/i, '') || resolvedTodayDate;
      const chosenTemplate = templateSpec
        ?? findJournalTemplateById(templateStore, templateStore.defaultTemplateId)
        ?? null;

      if (!chosenTemplate || !chosenTemplate.content.trim()) {
        messageApi.info(chosenTemplate ? '当前模板内容为空，请先编辑后再套用' : '请先在模板库中选择要套用的模板');
        setStudioTargetFile(targetFile);
        setStudioTargetDate(targetDate);
        setStudioInitialTemplateId(null);
        setStudioInitialDraft(null);
        setTemplateStudioOpen(true);
        return;
      }

      const startedActiveFile = activeFileRef.current;
      const resolvedContent = (
        'alreadyResolved' in chosenTemplate && chosenTemplate.alreadyResolved
      )
        ? chosenTemplate.content
        : await resolveTemplateForDate(chosenTemplate.content, targetDate);

      // 异步读取模板变量期间若用户已切换日记，放弃本次套用；若从文件树右键打开目标文件后 React 尚未提交新渲染，
      // startedActiveFile 仍为切换前文件，不得误判为中途切走而静默丢弃套用。
      const latestActiveFile = activeFileRef.current;
      if (latestActiveFile && !isSamePath(latestActiveFile, targetFile)) {
        const stillBeforeCommit = Boolean(startedActiveFile && isSamePath(latestActiveFile, startedActiveFile));
        if (!stillBeforeCommit) {
          return;
        }
      }
      const latestContent = latestActiveFile && isSamePath(latestActiveFile, targetFile)
        ? fileContentRef.current
        : targetContent;

      if (latestContent.trim().length === 0) {
        executeApplyJournalTemplate(targetFile, latestContent, resolvedContent, 'replace', chosenTemplate.name);
        return;
      }
      if (latestContent === resolvedContent) {
        messageApi.info('当前内容已与模板一致');
        return;
      }

      setPendingTemplateApply({
        targetFile,
        targetDate,
        templateName: chosenTemplate.name,
        resolvedContent,
        existingContent: latestContent,
      });
    },
    [executeApplyJournalTemplate, messageApi, resolveTemplateForDate, resolvedTodayDate, templateStore],
  );

  const handleOpenTemplateStudio = useCallback(
    (
      targetFile?: string | null,
      initialTemplateId?: string | null,
      initialDraft?: HomeTemplateDraftSeed | null,
    ) => {
      const resolvedFile = targetFile ?? activeFile;
      const resolvedDate = resolvedFile
        ? (getBasename(resolvedFile).replace(/\.md$/i, '') || resolvedTodayDate)
        : resolvedTodayDate;
      void refreshDbSnapshot();
      setStudioTargetFile(resolvedFile ?? null);
      setStudioTargetDate(resolvedDate);
      setStudioInitialTemplateId(initialTemplateId ?? null);
      setStudioInitialDraft(initialDraft ?? null);
      setTemplateStudioOpen(true);
    },
    [activeFile, refreshDbSnapshot, resolvedTodayDate],
  );

  const readJournalTextForPath = async (targetPath: string): Promise<string | null> => {
    if (activeFile && isSamePath(activeFile, targetPath)) {
      return fileContent;
    }
    try {
      const api = await import('../../services/journalLibrary').then((mod) => mod.getJournalLibraryAPI());
      const res = await api.readFile(targetPath);
      if (!res?.success || typeof res.content !== 'string') {
        messageApi.error(toAppUserFriendlyError(res?.error, '读取日记内容失败'));
        return null;
      }
      return res.content;
    } catch (error) {
      messageApi.error(toAppUserFriendlyError(error, '读取日记内容失败'));
      return null;
    }
  };

  const visibleQuickTemplates = useMemo(
    () => getOrderedQuickTemplates(templateStore, 0),
    [templateStore],
  );

  const journalMenuHandlers: JournalTreeMenuHandlers = useMemo(() => ({
    templateOptions: visibleQuickTemplates.map((tpl) => ({
      id: tpl.id,
      name: tpl.name,
      isDefault: tpl.id === templateStore.defaultTemplateId,
    })),
    onManageTemplates: (targetPath: string) => {
      handleOpenTemplateStudio(targetPath);
    },
    onApplyTemplate: (targetPath: string, templateId?: string) => {
      void (async () => {
        // TPL-22: 严格校验 openFile 返回值；切文件失败时立刻阻断并禁止弹出假成功提示。
        if (!activeFile || !isSamePath(activeFile, targetPath)) {
          const opened = await openFile(targetPath);
          if (!opened) {
            messageApi.warning('未能切换到目标日记，已取消套用模板');
            return;
          }
        }
        const content = await readJournalTextForPath(targetPath);
        if (content === null) return;
        const picked = templateId ? findJournalTemplateById(templateStore, templateId) : null;
        await openTemplateApplyFlow(
          targetPath,
          content,
          picked ? { name: picked.name, content: picked.content } : undefined,
        );
      })();
    },
    onSelectMood: (targetPath: string, mood: JournalMood) => {
      const dateText = getBasename(targetPath).replace(/\.md$/i, '');
      if (!dateText) return;
      void (async () => {
        const updated = await updateJournalMeta(dateText, { mood });
        if (updated) {
          messageApi.success(`已记录心情：${mood}`);
        }
      })();
    },
    onCopyMarkdown: (targetPath: string) => {
      void (async () => {
        const content = await readJournalTextForPath(targetPath);
        if (content === null) return;
        try {
          await copyTextSafely(content);
          messageApi.success('已复制全文');
        } catch {
          messageApi.error('复制失败');
        }
      })();
    },
    onExportMarkdown: (targetPath: string) => {
      void (async () => {
        const content = await readJournalTextForPath(targetPath);
        if (content === null) return;
        const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = getBasename(targetPath);
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        messageApi.success('已导出 Markdown 文件');
      })();
    },
    onReveal: (targetPath: string) => {
      void (async () => {
        try {
          const result = await reveal(targetPath);
          if (!result.success) {
            messageApi.error(toAppUserFriendlyError(result.error, '打开失败'));
          } else {
            messageApi.info({
              content: '本地日记文件夹仅为只读镜像，外部改动不会导入主库',
              key: 'journal-mirror-readonly-notice',
              duration: 4,
            });
          }
        } catch (error) {
          messageApi.error(toAppUserFriendlyError(error, '打开失败'));
        }
      })();
    },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [activeFile, fileContent, handleOpenTemplateStudio, openFile, openTemplateApplyFlow, reveal, templateStore, updateJournalMeta, visibleQuickTemplates]);

  const handleSaveTemplate = () => {
    if (!activeFile) return;
    if (!fileContent.trim()) {
      messageApi.warning('当前日记正文为空，无法存为模板');
      return;
    }
    const labelDate = activeJournalDate || resolvedTodayDate;
    handleOpenTemplateStudio(activeFile, null, {
      name: `${labelDate} 模板`,
      content: fileContent,
      sourceLabel: `${labelDate} 日记`,
    });
  };

  const handleCreateTodayJournal = async () => {
    if (todayActionLockRef.current || isCreatingTodayJournal) {
      return;
    }

    todayActionLockRef.current = true;
    setIsCreatingTodayJournal(true);

    try {
      const targetTodayDate = await (resolveCurrentTodayDate?.() ?? Promise.resolve(resolvedTodayDate));
      const template = await resolveAutoApplyTodayTemplate(targetTodayDate);
      const created = await createTodayJournal(template, targetTodayDate);
      if (created) {
        setIsMissingTodayModalOpen(false);
        if (isNarrowStage) {
          setSidebarCollapsed(true);
        }
      }
    } finally {
      todayActionLockRef.current = false;
      setIsCreatingTodayJournal(false);
    }
  };

  const handleNavigateToDailySummary = () => {
    setIsMissingTodayModalOpen(false);
    onNavigate?.('1');
  };

  const handleOpenRoot = async () => {
    try {
      const result = await openRoot();
      if (!result.success) {
        messageApi.error(toAppUserFriendlyError(result.error, '打开失败'));
      } else {
        messageApi.info({
          content: '本地日记文件夹仅为只读镜像，外部改动不会导入主库',
          key: 'journal-mirror-readonly-notice',
          duration: 4,
        });
      }
    } catch (error) {
      messageApi.error(toAppUserFriendlyError(error, '打开失败'));
    }
  };

  const handleOpenConflictPath = async (targetPath?: string) => {
    if (!targetPath) {
      await handleOpenRoot();
      return;
    }
    try {
      const result = await openPath(targetPath);
      if (!result.success) {
        await handleOpenRoot();
      }
    } catch {
      await handleOpenRoot();
    }
  };

  const handleMoreMenuClick = async (key: string) => {
    if (key === 'copy-markdown') {
      if (!activeFile) return;
      try {
        await copyTextSafely(fileContent);
        messageApi.success('已复制全文');
      } catch {
        messageApi.error('复制失败');
      }
      return;
    }
    if (key === 'export-md') {
      if (!activeFile) return;
      const blob = new Blob([fileContent], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = getBasename(activeFile);
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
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
        closeSidebarNarrow();
      }
      setOutlineRailOpen(nextOutline);
      return;
    }
    if (key === 'font-sans') {
      setFontFamily('sans');
      return;
    }
    if (key === 'font-serif') {
      setFontFamily('serif');
      return;
    }
    if (key === 'font-sm') {
      setFontSize('sm');
      return;
    }
    if (key === 'font-md') {
      setFontSize('md');
      return;
    }
    if (key === 'font-lg') {
      setFontSize('lg');
      return;
    }
    if (key === 'refresh') {
      void loadTree();
      return;
    }
    if (key === 'open-in-explorer') {
      if (!activeFile) return;
      try {
        const result = await reveal(activeFile);
        if (!result.success) {
          messageApi.error(toAppUserFriendlyError(result.error, '打开失败'));
        } else {
          messageApi.info({
            content: '本地日记文件夹仅为只读镜像，外部改动不会导入主库',
            key: 'journal-mirror-readonly-notice',
            duration: 4,
          });
        }
      } catch (error) {
        messageApi.error(toAppUserFriendlyError(error, '打开失败'));
      }
      return;
    }
    if (key === 'open-root') {
      void handleOpenRoot();
      return;
    }
    if (key === 'open-notes') {
      onNavigate?.('9');
      return;
    }
    if (key === 'delete-journal') {
      messageApi.info(JOURNAL_DELETE_RESTRICTION_NOTICE);
    }
  };

  const showOutlineRail = Boolean(activeFile && isOutlineOpen);
  const showNarrowBackdrop = isNarrowStage && (!isSidebarCollapsed || showOutlineRail);
  const showWriteConflictBanner = Boolean(
    writeConflict && activeFile && isSamePath(writeConflict.path, activeFile),
  );
  const showConflictBanner = Boolean(showWriteConflictBanner || lastMirrorConflict || mirrorConflicts.length > 0);
  const readonlyMirrorTooltip = rootPath
    ? `${rootPath}（本地日记文件夹仅为只读镜像，数据以应用内记录为准）`
    : '本地日记文件夹仅为只读镜像，数据以应用内记录为准';
  const conflictBannerNode = showWriteConflictBanner && writeConflict ? (
    <div
      role="alert"
      data-testid="journal-write-conflict-banner"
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
          ? `当前日期的日记已在其他位置被修改，外部新版已备份为 ${getBasename(writeConflict.conflict.backupPath)}，请选择处理方式。`
          : '当前日期的日记已在其他位置被修改，请选择保留外部新版或覆盖为当前草稿。'}
      </span>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, flexShrink: 0 }}>
        <DSButton
          htmlType="button"
          mode="secondary"
          size="sm"
          onClick={() => { void resolveWriteConflict?.('keep-external'); }}
        >
          保留外部新版
        </DSButton>
        <DSButton
          htmlType="button"
          mode="primary"
          size="sm"
          onClick={() => { void resolveWriteConflict?.('overwrite-local'); }}
        >
          覆盖为当前草稿
        </DSButton>
        {writeConflict.conflict.backupPath ? (
          <DSButton
            htmlType="button"
            mode="secondary"
            size="sm"
            onClick={() => {
              void handleOpenConflictPath(
                getDirname(writeConflict.conflict.backupPath!) || writeConflict.conflict.backupPath,
              );
            }}
          >
            查看冲突备份
          </DSButton>
        ) : null}
      </div>
    </div>
  ) : showConflictBanner ? (
    <div
      role="alert"
      data-testid="journal-mirror-conflict-banner"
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
        {lastMirrorConflict?.kind === 'external-modified'
          ? `检测到外部修改了本地日记镜像文件，已备份为 ${lastMirrorConflict.backupPath ? getBasename(lastMirrorConflict.backupPath) : '冲突副本'}，当前仍以应用内记录为准。`
          : `检测到日记镜像文件夹中有 ${mirrorConflicts.length} 个未受管 .md 文件，已保持原样未删除（应用仅以内置记录为准）。`}
      </span>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, flexShrink: 0 }}>
        <DSButton
          htmlType="button"
          mode="secondary"
          size="sm"
          onClick={() => {
            void handleOpenConflictPath(
              lastMirrorConflict?.backupPath
                ? getDirname(lastMirrorConflict.backupPath) || lastMirrorConflict.backupPath
                : mirrorConflicts[0]?.filePath
                  ? getDirname(mirrorConflicts[0].filePath)
                  : undefined,
            );
          }}
        >
          {lastMirrorConflict?.backupPath ? '查看冲突备份' : '打开文件夹'}
        </DSButton>
        <DSButton
          htmlType="button"
          mode="secondary"
          size="sm"
          onClick={dismissMirrorConflict}
        >
          知道了
        </DSButton>
      </div>
    </div>
  ) : null;
  const moreMenuItems: MenuProps['items'] = [
    {
      type: 'group',
      label: '导出与分享',
      children: [
        { key: 'copy-markdown', label: '复制全文', disabled: !activeFile },
        { key: 'export-md', label: '导出为 Markdown (.md)', disabled: !activeFile },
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
      label: '文件与工作区（只读镜像）',
      children: [
        { key: 'open-in-explorer', label: '在资源管理器中打开', disabled: !activeFile },
        { key: 'refresh', label: '刷新' },
        { key: 'open-root', label: '打开日记主文件夹' },
        { key: 'open-notes', label: '打开笔记' },
      ],
    },
    { type: 'divider' },
    { key: 'delete-journal', label: '删除', disabled: !activeFile },
  ];

  showOutlineRailRef.current = showOutlineRail;
  const maxSidebarWidth = computeEffectiveWorkspaceSidebarMaxWidth(stageWidth, showOutlineRail);
  const effectiveSidebarWidth = Math.min(sidebarWidth, maxSidebarWidth);

  return (
    <div
      ref={shellRef}
      className="notes-root notes-shell notes-figma-scene journal-paper-scene"
      id="page-notes"
      data-testid="notes-figma-scene"
      data-paper-scene="journals"
      data-external-lease-locked={isExternalLeaseLocked ? 'true' : undefined}
      style={{ height: '100%', overflow: 'hidden' }}
    >
      <div className="wb-workbench notes-workbench" data-testid="journal-library-workbench" data-outline-open={showOutlineRail ? 'true' : 'false'}>
        <button
          type="button"
          className="notes-rail-backdrop"
          id="notes-rail-backdrop"
          aria-label={showOutlineRail ? '收起日记大纲或目录' : '收起日记目录'}
          hidden={!showNarrowBackdrop}
          onClick={() => {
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
        >
          <div className="notes-rail-top">
            <div className="tm-tablist notes-lib-tabs" role="group" aria-label="文档库切换">
              <button type="button" className="tm-tab" data-notes-lib="notes" aria-pressed="false" onClick={() => onNavigate?.('9')}>
                <FigmaIcon name="file-text" size={14} className="i" />
                笔记文档
              </button>
              <button type="button" className="tm-tab" data-notes-lib="journals" aria-pressed="true">
                <FigmaIcon name="book" size={14} className="i" />
                日记库
              </button>
            </div>

            <div className="notes-journal-rail-bar">
              <DSButton
                htmlType="button"
                size="sm"
                mode="primary"
                className="notes-journal-today-btn"
                id="notes-new-btn"
                loading={isTodayActionPending || isCreatingTodayJournal}
                disabled={isTodayActionPending || isCreatingTodayJournal || (isExternalLeaseLocked && !hasTodayJournal)}
                icon={<FigmaIcon name="book" size={13} className="i" />}
                onClick={() => void handleOpenToday()}
              >
                <span>{hasTodayJournal ? '打开今日日记' : '新建今日日记'}</span>
              </DSButton>
              <button
                type="button"
                className="notes-icon-bar__btn"
                aria-pressed={isSearchOpen || isSearchMode}
                title="搜索日记"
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
                  placeholder="搜索日记标题或正文…"
                  autoComplete="off"
                  onChange={(event) => setSearchQuery(event.target.value)}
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

            <div className="notes-filter-strip" role="group" aria-label="心情筛选">
              <button
                type="button"
                className="notes-filter-chip"
                aria-pressed={activeMoodFilter === 'all'}
                onClick={() => setActiveMoodFilter('all')}
              >
                全部
              </button>
              {JOURNAL_MOODS.map((mood) => (
                <button
                  key={mood.key}
                  type="button"
                  className="notes-filter-chip"
                  data-notes-mood={mood.key}
                  aria-pressed={activeMoodFilter === mood.key}
                  onClick={() => setActiveMoodFilter(mood.key)}
                >
                  <i className="notes-mood-dot" data-mood={mood.key} style={{ background: mood.color }} aria-hidden="true" />
                  {mood.key}
                </button>
              ))}
            </div>
          </div>

          <div className={`notes-tree-scroll scroll-hint-y ${treeScrollbar.scrollbarClassName}`} id="notes-tree-scroll" onScroll={treeScrollbar.handleScroll}>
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
                    ? (searchState === 'loading'
                      ? '正在搜索日记…'
                      : (searchState === 'error' ? '搜索日记失败' : '没有找到匹配的日记'))
                    : activeMoodFilter !== 'all'
                      ? `没有「${activeMoodFilter}」心情的日记`
                      : '还没有可查看的日记'}
                </span>
                {isSearchMode ? (
                  <span className="notes-rail-empty__hint">
                    {searchState === 'loading'
                      ? '正在检索标题与正文，请稍候'
                      : (searchState === 'error' ? '搜索服务暂时不可用，请稍后重试' : '试试更换关键词或清空筛选条件')}
                  </span>
                ) : activeMoodFilter !== 'all' ? (
                  <span className="notes-rail-empty__hint">试试切换其他心情或恢复全部显示</span>
                ) : null}
                <button
                  type="button"
                  className="notes-mini-btn"
                  onClick={() => {
                    if (isSearchMode) setSearchQuery('');
                    else if (activeMoodFilter !== 'all') setActiveMoodFilter('all');
                    else void loadTree();
                  }}
                >
                  {isSearchMode ? '清空搜索' : activeMoodFilter !== 'all' ? '恢复全部' : '重新加载'}
                </button>
              </div>
            ) : (
              <PrototypeFileTree
                treeData={displayFileTree}
                activeFile={activeFile}
                onSelect={(path) => {
                  void openFile(path);
                  if (isNarrowStage) {
                    setSidebarCollapsed(true);
                  }
                }}
                onDelete={() => undefined}
                onMove={() => undefined}
                expandAll={isSearchMode || activeMoodFilter !== 'all'}
                readOnly
                journalMenuHandlers={journalMenuHandlers}
                moodByPath={moodByPath}
                starredPaths={starredJournalPaths}
              />
            )}
          </div>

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
        </aside>

        <div
          className={`wb-center-stage notes-center-stage${activeFile ? '' : ' is-empty'}${activeFile && showConflictBanner ? ' has-missing-target-banner' : ''}`}
          id="notes-center-stage"
          aria-readonly={isExternalLeaseLocked ? 'true' : undefined}
          onBeforeInputCapture={(event) => {
            if (isExternalLeaseLocked) {
              event.preventDefault();
              event.stopPropagation();
            }
          }}
          onPasteCapture={(event) => {
            if (isExternalLeaseLocked) {
              event.preventDefault();
              event.stopPropagation();
            }
          }}
          onCutCapture={(event) => {
            if (isExternalLeaseLocked) {
              event.preventDefault();
              event.stopPropagation();
            }
          }}
          onDropCapture={(event) => {
            if (isExternalLeaseLocked) {
              event.preventDefault();
              event.stopPropagation();
            }
          }}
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
                  <span className="notes-head-path" title={readonlyMirrorTooltip}>
                    {formatJournalHeaderPath(activeRelativePath)}
                  </span>
                  <span className="notes-head-sep" aria-hidden="true">/</span>
                  <span className="notes-head-journal-title">
                    {activeRelativePath ? getBasename(activeRelativePath).replace(/\.md$/i, '') : '今日日记'}
                  </span>
                </div>
                <div className="notes-stage-head__right">
                  <Dropdown
                    menu={{
                      items: [
                        ...(visibleQuickTemplates.length > 0
                          ? visibleQuickTemplates.map((tpl) => ({
                              key: `tpl:${tpl.id}`,
                              label: tpl.id === templateStore.defaultTemplateId
                                ? `${tpl.name}（默认）`
                                : tpl.name,
                            }))
                          : [{ key: 'empty-hint', label: '暂无可用模板', disabled: true }]),
                        { type: 'divider' as const },
                        {
                          key: 'toggle-auto-apply',
                          label: templateStore.autoApplyOnNewDay
                            ? '新的一天自动套用：已开启'
                            : '新的一天自动套用：已关闭',
                        },
                        { key: 'save-as-template', label: '将当前内容存为模板…' },
                        { key: 'manage-templates', label: '管理模板库…' },
                      ],
                      onClick: ({ key }: { key: string }) => {
                        if (key.startsWith('tpl:') && activeFile) {
                          const tpl = findJournalTemplateById(templateStore, key.slice(4));
                          if (tpl) {
                            void openTemplateApplyFlow(activeFile, fileContent, {
                              name: tpl.name,
                              content: tpl.content,
                            });
                          }
                          return;
                        }
                        if (key === 'toggle-auto-apply') {
                          void handleToggleAutoApplyTemplate(!templateStore.autoApplyOnNewDay);
                          return;
                        }
                        if (key === 'save-as-template') {
                          handleSaveTemplate();
                          return;
                        }
                        if (key === 'manage-templates') {
                          handleOpenTemplateStudio(activeFile);
                        }
                      },
                    }}
                    trigger={['click']}
                    placement="bottomRight"
                    classNames={{ root: paperFloatingPanelClassNames.dropdown }}
                  >
                    <button
                      type="button"
                      className="notes-doc-action-btn"
                      aria-label="套用或管理日记模板"
                      aria-haspopup="menu"
                      title="套用或管理日记模板"
                    >
                      <FigmaIcon name="file-text" size={14} className="i" />
                      <span>模板</span>
                    </button>
                  </Dropdown>

                  <Dropdown
                    menu={{
                      items: JOURNAL_MOODS.map((mood) => ({
                        key: mood.key,
                        label: (
                          <span className="notes-mood-option">
                            <i className="notes-mood-dot" data-mood={mood.key} style={{ background: mood.color }} aria-hidden="true" />
                            <span>{mood.key}</span>
                            {activeMood === mood.key ? <span className="notes-more-check">✓</span> : null}
                          </span>
                        ),
                      })),
                      onClick: ({ key }: { key: string }) => {
                        void handleSelectMood(key as JournalMood);
                      },
                    }}
                    trigger={['click']}
                    placement="bottomRight"
                    classNames={{ root: paperFloatingPanelClassNames.dropdown }}
                  >
                    <button
                      type="button"
                      className="notes-doc-action-btn"
                      aria-label="切换当日心情"
                      aria-haspopup="menu"
                      title="切换当日心情"
                    >
                      <i
                        className={`notes-mood-dot${activeMood ? '' : ' is-unset'}`}
                        data-mood={activeMood || undefined}
                        style={activeMood ? { background: getJournalMoodColor(activeMood) } : undefined}
                        aria-hidden="true"
                      />
                      <span>{activeMood || '心情'}</span>
                    </button>
                  </Dropdown>

                  <button
                    type="button"
                    className={`notes-head-icon-btn${activeMeta?.starred ? ' is-starred' : ''}`}
                    aria-pressed={Boolean(activeMeta?.starred)}
                    aria-label={activeMeta?.starred ? '取消收藏' : '收藏此日记'}
                    title={activeMeta?.starred ? '取消收藏' : '收藏此日记'}
                    onClick={() => void handleToggleStar()}
                  >
                    <FigmaIcon name="star" size={15} className="i" />
                  </button>

                  <Dropdown
                    menu={{
                      items: moreMenuItems,
                      onClick: ({ key }: { key: string }) => {
                        void handleMoreMenuClick(key);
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

              {conflictBannerNode}

              {journalUndoState && activeFile && isSamePath(journalUndoState.path, activeFile) ? (
                <div
                  role="status"
                  aria-live="polite"
                  data-testid="journal-library-undo-bar"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    padding: '7px 16px',
                    borderBottom: '1px solid var(--lm-paper-accent-line)',
                    background: 'var(--lm-paper-accent-soft)',
                    color: 'var(--lm-paper-text)',
                    fontSize: 13,
                    flexShrink: 0,
                  }}
                >
                  <span>{journalUndoState.message}</span>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                    <DSButton
                      htmlType="button"
                      size="sm"
                      intent="themed"
                      mode="outlined"
                      icon="undo"
                      data-testid="journal-library-undo-btn"
                      onClick={handleUndoTemplateApply}
                    >
                      撤销
                    </DSButton>
                    <DSGhostButton
                      size="sm"
                      iconOnly
                      aria-label="关闭撤销提示"
                      icon={<FigmaIcon name="close" size={12} />}
                      onClick={() => setJournalUndoState(null)}
                    />
                  </div>
                </div>
              ) : null}

              <Suspense fallback={journalEditorLoadingFallback}>
                <MdxEditorWrapper
                  key={activeFile}
                  markdown={fileContent}
                  fileName={activeFile}
                  baseDir={activeFile ? (getDirname(activeFile) || null) : null}
                  rootDir={rootPath || null}
                  requireRootDir
                  uploadImageMode="journal"
                  relativePath={activeRelativePath}
                  readOnly={isExternalLeaseLocked}
                  onChange={(markdown) => {
                    if (isExternalLeaseLocked) {
                      return;
                    }
                    setJournalUndoState((prev) => (prev && isSamePath(prev.path, activeFile) ? null : prev));
                    const hadText = fileContent.trim().length > 0;
                    const isNowEmpty = markdown.trim().length === 0;
                    if (!isNowEmpty) {
                      if (emptyBodyNoticeShownForRef.current === activeFile) {
                        emptyBodyNoticeShownForRef.current = null;
                      }
                    } else if (hadText && emptyBodyNoticeShownForRef.current !== activeFile) {
                      emptyBodyNoticeShownForRef.current = activeFile;
                      messageApi.info(JOURNAL_DELETE_RESTRICTION_NOTICE);
                    }
                    updateDraft(activeFile, markdown);
                  }}
                  saveState={saveState}
                  titleEditable={false}
                  showTitlebar={false}
                  fontFamily={fontFamily}
                  fontSize={fontSize}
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
                  <span className="notes-head-path" title={readonlyMirrorTooltip}>日记库</span>
                </div>
              </header>
              <div className="notes-empty-stage">
                {conflictBannerNode}
                <span className="notes-empty-stage__icon" aria-hidden="true">
                  <FigmaIcon name="book" size={22} className="i" />
                </span>
                <h3>
                  {isSearchMode
                    ? (searchState === 'error' ? '搜索日记失败' : '没有找到匹配的日记')
                    : activeMoodFilter !== 'all'
                      ? `没有「${activeMoodFilter}」心情的日记`
                      : fileTree.length
                        ? '选择一篇日记开始查看'
                        : '还没有可查看的日记'}
                </h3>
                <p>
                  {isSearchMode
                    ? (searchState === 'error' ? '搜索服务暂时不可用，请稍后重试。' : '试试更换关键词或清空筛选条件。')
                    : activeMoodFilter !== 'all'
                      ? `没有找到标记为「${activeMoodFilter}」心情的日记，试试切换其他心情或恢复全部显示。`
                      : fileTree.length
                        ? '从左侧日期目录选择一篇日记，或回到今天继续记录。'
                        : '先在每日总结里写下今日记录，日记库会自动生成文档。'}
                </p>
                <div className="notes-empty-stage__actions">
                  {isSearchMode ? (
                    <DSButton
                      htmlType="button"
                      mode="secondary"
                      icon={<FigmaIcon name="close" size={14} />}
                      onClick={() => setSearchQuery('')}
                    >
                      清空搜索
                    </DSButton>
                  ) : null}
                  {activeMoodFilter !== 'all' ? (
                    <DSButton htmlType="button" mode="secondary" onClick={() => setActiveMoodFilter('all')}>
                      恢复全部
                    </DSButton>
                  ) : null}
                  <DSButton
                    htmlType="button"
                    mode="primary"
                    loading={isTodayActionPending || isCreatingTodayJournal}
                    disabled={isTodayActionPending || isCreatingTodayJournal}
                    icon={<FigmaIcon name="book" size={14} />}
                    onClick={() => void handleOpenToday()}
                  >
                    回到今天
                  </DSButton>
                  <DSButton htmlType="button" mode="secondary" onClick={() => void loadTree()}>
                    重新加载
                  </DSButton>
                </div>
              </div>
            </>
          )}
        </div>

        {showOutlineRail ? (
          <NotesOutlineRail
            key={activeFile}
            documentKey={activeFile}
            markdown={fileContent}
            onSelectHeading={handleOutlineSelect}
            onClose={() => setOutlineRailOpen(false)}
            updatedText={formatJournalUpdatedAt(activeMeta?.updatedAt, dbSnapshot?.settings)
              ?? (saveState === 'saving' ? '保存中' : saveState === 'dirty' ? '未保存' : '已更新到每日总结')}
          />
        ) : null}
      </div>

      <PaperModal
        title="今天还没有日记"
        open={isMissingTodayModalOpen}
        onClose={() => setIsMissingTodayModalOpen(false)}
        size="compact"
        width={460}
        fixedFooter
        footer={
          <div className="paper-compact-actions">
            <DSButton htmlType="button" mode="secondary" onClick={() => setIsMissingTodayModalOpen(false)}>
              取消
            </DSButton>
            <DSButton htmlType="button" mode="secondary" onClick={handleNavigateToDailySummary}>
              跳到每日总结
            </DSButton>
            <DSButton
              htmlType="button"
              mode="primary"
              loading={isCreatingTodayJournal}
              disabled={isTodayActionPending || isCreatingTodayJournal}
              onClick={() => void handleCreateTodayJournal()}
            >
              直接创建
            </DSButton>
          </div>
        }
        destroyOnHidden
      >
        <div className="paper-section-card">
          你可以直接创建今日日记，或者先跳到每日总结补写记录。
        </div>
      </PaperModal>

      <HomeTemplateStudioModal
        open={templateStudioOpen}
        store={templateStore}
        context={buildJournalTemplateContextFromData(dbSnapshot, studioTargetDate ?? (activeJournalDate || resolvedTodayDate)) as JournalTemplateContext}
        targetDate={studioTargetDate ?? (activeJournalDate || resolvedTodayDate)}
        contextKind="journal-library"
        entryMode="manage"
        initialActiveTemplateId={studioInitialTemplateId}
        initialDraft={studioInitialDraft}
        onSaveStore={saveTemplateStore}
        onApplyTemplate={(tpl) => {
          const targetFile = studioTargetFile ?? activeFile;
          if (!targetFile) {
            messageApi.info('请先选择一篇日记后再套用模板');
            return;
          }
          setTemplateStudioOpen(false);
          setStudioInitialDraft(null);
          void (async () => {
            if (!activeFile || !isSamePath(activeFile, targetFile)) {
              const opened = await openFile(targetFile);
              if (!opened) {
                messageApi.warning('未能切换到目标日记，已取消套用模板');
                return;
              }
            }
            const content = await readJournalTextForPath(targetFile);
            if (content === null) return;
            await openTemplateApplyFlow(targetFile, content, tpl);
          })();
        }}
        onClose={() => {
          setTemplateStudioOpen(false);
          setStudioInitialDraft(null);
        }}
      />

      <HomeTemplateApplyModal
        open={Boolean(pendingTemplateApply)}
        templateName={pendingTemplateApply?.templateName ?? ''}
        previewText={pendingTemplateApply?.resolvedContent ?? ''}
        targetDate={pendingTemplateApply?.targetDate ?? undefined}
        targetLabel={pendingTemplateApply?.targetDate ? `${pendingTemplateApply.targetDate} 日记` : '当前日记'}
        existingChars={pendingTemplateApply ? countMarkdownVisibleChars(pendingTemplateApply.existingContent) : 0}
        onAppend={() => {
          if (!pendingTemplateApply) return;
          const payload = pendingTemplateApply;
          const latestExisting = activeFile && isSamePath(activeFile, payload.targetFile)
            ? fileContent
            : payload.existingContent;
          setPendingTemplateApply(null);
          executeApplyJournalTemplate(
            payload.targetFile,
            latestExisting,
            payload.resolvedContent,
            'append',
            payload.templateName,
          );
        }}
        onReplace={() => {
          if (!pendingTemplateApply) return;
          const payload = pendingTemplateApply;
          const latestExisting = activeFile && isSamePath(activeFile, payload.targetFile)
            ? fileContent
            : payload.existingContent;
          setPendingTemplateApply(null);
          executeApplyJournalTemplate(
            payload.targetFile,
            latestExisting,
            payload.resolvedContent,
            'replace',
            payload.templateName,
          );
        }}
        onCancel={() => setPendingTemplateApply(null)}
      />
    </div>
  );
};

export default JournalLibraryWorkspace;
