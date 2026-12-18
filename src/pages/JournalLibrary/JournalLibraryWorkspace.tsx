import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { App, Dropdown, message } from 'antd';
import type { MenuProps } from 'antd';
import { DSButton, FigmaIcon } from '../../components/design-system';
import type { FileNode, NoteSearchResult } from '../../global';
import CustomLoading from '../../components/CustomLoading';
import { PaperModal, paperFloatingPanelClassNames, paperModalCompatClassNames } from '../../components/paper';
import PrototypeFileTree from '../Notes/components/FileSidebar/PrototypeFileTree';
import NotesOutlineRail from '../Notes/components/Outline/NotesOutlineRail';
import { scrollToOutlineHeading, type NotesOutlineItem } from '../Notes/utils/outline';
import { getBasename, getDirname, getPathSeparator, isDescendantPath, isSamePath } from '../Notes/utils/path';
import { useJournalLibrary } from './hooks/useJournalLibrary';
import { useTransientScrollbar } from '../../hooks/useTransientScrollbar';
import { toAppUserFriendlyError } from '../../shared/userFacingErrors';
import { formatLogicalDate } from '../../utils/logicalDate';
import { getJournalMoodColor, JOURNAL_MOODS, type JournalMood } from './journalMoods';
import {
  WORKSPACE_SIDEBAR_KEYBOARD_STEP,
  WORKSPACE_SIDEBAR_MAX_WIDTH,
  WORKSPACE_SIDEBAR_MIN_WIDTH,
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

const filterTreeByPaths = (nodes: FileNode[], paths: Set<string>): FileNode[] => (
  nodes.flatMap((node) => {
    if (node.isLeaf) return paths.has(node.key) ? [node] : [];
    const children = filterTreeByPaths(node.children ?? [], paths);
    return children.length ? [{ ...node, children }] : [];
  })
);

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

const formatJournalUpdatedAt = (updatedAt?: string): string | null => {
  if (!updatedAt) return null;
  const parsed = new Date(updatedAt);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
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
  const { modal } = App.useApp();
  const {
    rootPath,
    todayDate: hookTodayDate,
    fileTree,
    activeFile,
    fileContent,
    isLoading,
    saveState,
    metaByDate = {},
    updateJournalMeta = async () => false,
    openFile,
    updateDraft,
    search,
    openToday,
    createTodayJournal,
    canBack,
    canForward,
    back,
    forward,
    loadTree,
    openRoot,
    reveal,
  } = useJournalLibrary();

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<NoteSearchResult[]>([]);
  const [searchState, setSearchState] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const [isMissingTodayModalOpen, setIsMissingTodayModalOpen] = useState(false);
  const [isCreatingTodayJournal, setIsCreatingTodayJournal] = useState(false);
  const [isTodayActionPending, setIsTodayActionPending] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(() => readSharedSidebarCollapsed());
  const [isOutlineOpen, setIsOutlineOpen] = useState(() => readSharedOutlineOpen());
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [activeMoodFilter, setActiveMoodFilter] = useState<'all' | JournalMood>('all');
  const [sidebarWidth, setSidebarWidth] = useState(() => readSharedSidebarWidth());
  const [isNarrowStage, setIsNarrowStage] = useState(false);
  const [fontFamily, setFontFamily] = useState<WorkspaceFontFamily>(() => readSharedFontFamily());
  const [fontSize, setFontSize] = useState<WorkspaceFontSize>(() => readSharedFontSize());
  const shellRef = useRef<HTMLDivElement | null>(null);
  const wasNarrowRef = useRef<boolean | null>(null);
  const skipNextCollapsedPersistRef = useRef(false);
  const emptyBodyNoticeShownForRef = useRef<string | null>(null);
  const sidebarWidthRef = useRef(sidebarWidth);
  const todayActionLockRef = useRef(false);
  const treeScrollbar = useTransientScrollbar();

  useEffect(() => {
    const clamped = writeSharedSidebarWidth(sidebarWidth);
    sidebarWidthRef.current = clamped;
  }, [sidebarWidth]);

  useEffect(() => {
    if (skipNextCollapsedPersistRef.current) {
      skipNextCollapsedPersistRef.current = false;
      return;
    }
    writeSharedSidebarCollapsed(isSidebarCollapsed);
  }, [isSidebarCollapsed]);

  useEffect(() => {
    writeSharedOutlineOpen(isOutlineOpen);
  }, [isOutlineOpen]);

  useEffect(() => {
    writeSharedFontFamily(fontFamily);
  }, [fontFamily]);

  useEffect(() => {
    writeSharedFontSize(fontSize);
  }, [fontSize]);

  useEffect(() => {
    const shell = shellRef.current;
    if (!shell) return;
    const syncNarrow = (width: number) => {
      if (width <= 0) return;
      const narrow = width < 1060;
      setIsNarrowStage(narrow);
      if (narrow && wasNarrowRef.current !== true) {
        skipNextCollapsedPersistRef.current = true;
        setIsSidebarCollapsed(true);
      }
      wasNarrowRef.current = narrow;
    };
    syncNarrow(shell.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect?.width ?? shell.clientWidth;
      syncNarrow(width);
    });
    observer.observe(shell);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!isNarrowStage || isSidebarCollapsed) return;
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsSidebarCollapsed(true);
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [isNarrowStage, isSidebarCollapsed]);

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
  const activeStarredRef = useRef(Boolean(activeMeta?.starred));
  useEffect(() => {
    activeStarredRef.current = Boolean(activeMeta?.starred);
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
        message.error(toAppUserFriendlyError(error, '搜索日记失败'));
      }
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [search, trimmedSearchQuery]);

  const handleSidebarResizeStart: React.MouseEventHandler<HTMLDivElement> = (event) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = sidebarWidthRef.current;

    const handleMouseMove = (moveEvent: MouseEvent) => {
      const nextWidth = Math.min(
        WORKSPACE_SIDEBAR_MAX_WIDTH,
        Math.max(WORKSPACE_SIDEBAR_MIN_WIDTH, startWidth + (moveEvent.clientX - startX)),
      );
      setSidebarWidth(nextWidth);
    };

    const handleMouseUp = () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
  };

  const handleSidebarResizeKeyDown: React.KeyboardEventHandler<HTMLDivElement> = (event) => {
    let nextWidth: number | null = null;

    if (event.key === 'ArrowLeft') {
      nextWidth = sidebarWidthRef.current - WORKSPACE_SIDEBAR_KEYBOARD_STEP;
    } else if (event.key === 'ArrowRight') {
      nextWidth = sidebarWidthRef.current + WORKSPACE_SIDEBAR_KEYBOARD_STEP;
    } else if (event.key === 'Home') {
      nextWidth = WORKSPACE_SIDEBAR_MIN_WIDTH;
    } else if (event.key === 'End') {
      nextWidth = WORKSPACE_SIDEBAR_MAX_WIDTH;
    }

    if (nextWidth === null) {
      return;
    }

    event.preventDefault();
    setSidebarWidth(
      Math.min(WORKSPACE_SIDEBAR_MAX_WIDTH, Math.max(WORKSPACE_SIDEBAR_MIN_WIDTH, nextWidth)),
    );
  };

  const handleOutlineSelect = (heading: NotesOutlineItem) => {
    const editorRoot = document.querySelector('.notes-editor-pane') ?? document.querySelector('.notes-mdxeditor');
    scrollToOutlineHeading(editorRoot, heading);
  };

  const shareMenuItems: MenuProps['items'] = [
    {
      key: 'copy-markdown',
      label: '复制 Markdown 内容',
      icon: <FigmaIcon name="file-text" size={14} />,
      disabled: !activeFile,
    },
    {
      key: 'open-in-explorer',
      label: '在资源管理器中打开',
      icon: <FigmaIcon name="folder-open" size={14} />,
      disabled: !activeFile,
    },
  ];

  const handleShareMenuClick: MenuProps['onClick'] = async ({ key }) => {
    if (!activeFile) {
      return;
    }

    try {
      if (key === 'copy-markdown') {
        await navigator.clipboard.writeText(fileContent);
        message.success('已复制 Markdown 内容');
      }

      if (key === 'open-in-explorer') {
        const result = await reveal(activeFile);
        if (!result.success) {
          message.error(toAppUserFriendlyError(result.error, '打开失败'));
        }
      }
    } catch (error) {
      void error;
      message.error('操作失败');
    }
  };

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
      if (result.status === 'missing_today') {
        const template = localStorage.getItem('dailyJournalTemplate') || '';
        const created = await createTodayJournal(template);
        if (created) {
          message.success('已创建今日日记');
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
    if (!activeJournalDate) return;
    const updated = await updateJournalMeta(activeJournalDate, { mood });
    if (updated) message.success(`已记录心情：${mood}`);
  };

  const handleToggleStar = async () => {
    if (!activeJournalDate) return;
    const nextStarred = !activeStarredRef.current;
    activeStarredRef.current = nextStarred;
    const updated = await updateJournalMeta(activeJournalDate, { starred: nextStarred });
    if (updated) message.success(nextStarred ? '已收藏日记' : '已取消收藏');
  };

  const handleApplyTemplate = () => {
    if (!activeFile) return;
    const targetFile = activeFile;
    const template = localStorage.getItem('dailyJournalTemplate') || '';
    if (!template.trim()) {
      message.info('还没有日记模板，可先把当前内容保存为模板');
      return;
    }
    if (fileContent.trim().length === 0) {
      updateDraft(targetFile, template);
      message.success('已套用日记模板');
      return;
    }
    if (fileContent === template) {
      message.info('当前内容已与模板一致');
      return;
    }

    const confirmModal = modal.confirm({
      title: '套用日记模板',
      icon: <FigmaIcon name="file-text" size={18} />,
      content: '当前日记已有正文内容，请选择套用方式：',
      rootClassName: paperModalCompatClassNames.root,
      className: paperModalCompatClassNames.confirm,
      maskClosable: true,
      closable: true,
      footer: () => (
        <div className="paper-compact-actions">
          <DSButton
            htmlType="button"
            mode="secondary"
            icon={<FigmaIcon name="close" size={14} />}
            onClick={() => {
              confirmModal.destroy();
            }}
          >
            取消
          </DSButton>
          <DSButton
            htmlType="button"
            mode="secondary"
            icon={<FigmaIcon name="plus" size={14} />}
            onClick={() => {
              confirmModal.destroy();
              const separator = fileContent.endsWith('\n\n')
                ? ''
                : fileContent.endsWith('\n')
                  ? '\n'
                  : '\n\n';
              updateDraft(targetFile, `${fileContent}${separator}${template}`);
              message.success('已将日记模板追加到末尾');
            }}
          >
            追加到末尾
          </DSButton>
          <DSButton
            htmlType="button"
            mode="primary"
            intent="warning"
            icon={<FigmaIcon name="file-text" size={14} />}
            onClick={() => {
              confirmModal.destroy();
              updateDraft(targetFile, template);
              message.success('已用模板覆盖当前内容');
            }}
          >
            覆盖当前内容
          </DSButton>
        </div>
      ),
    });
  };

  const handleSaveTemplate = () => {
    if (!activeFile) return;
    localStorage.setItem('dailyJournalTemplate', fileContent);
    message.success('已用当前内容更新日记模板');
  };

  const handleCreateTodayJournal = async () => {
    if (todayActionLockRef.current || isCreatingTodayJournal) {
      return;
    }

    todayActionLockRef.current = true;
    setIsCreatingTodayJournal(true);

    try {
      const template = localStorage.getItem('dailyJournalTemplate') || '';
      const created = await createTodayJournal(template);
      if (created) {
        setIsMissingTodayModalOpen(false);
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
    const result = await openRoot();
    if (!result.success) {
      message.error(toAppUserFriendlyError(result.error, '打开失败'));
    }
  };

  const handleMoreMenuClick = async (key: string) => {
    if (key === 'copy-markdown') {
      if (!activeFile) return;
      try {
        await navigator.clipboard.writeText(fileContent);
        message.success('已复制全文');
      } catch {
        message.error('复制失败');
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
      URL.revokeObjectURL(url);
      message.success('已导出 Markdown 文件');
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
      setIsOutlineOpen((open) => !open);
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
    if (key === 'open-root') {
      void handleOpenRoot();
      return;
    }
    if (key === 'open-notes') {
      onNavigate?.('9');
      return;
    }
    if (key === 'delete-journal') {
      message.info(JOURNAL_DELETE_RESTRICTION_NOTICE);
    }
  };

  return (
    <div
      ref={shellRef}
      className="notes-root notes-shell notes-figma-scene journal-paper-scene"
      id="page-notes"
      data-testid="notes-figma-scene"
      data-paper-scene="journals"
      style={{ height: '100%', overflow: 'hidden' }}
    >
      <div className="wb-workbench notes-workbench" data-testid="journal-library-workbench" data-outline-open={activeFile && isOutlineOpen ? 'true' : 'false'}>
        <button
          type="button"
          className="notes-rail-backdrop"
          id="notes-rail-backdrop"
          aria-label="收起日记目录"
          hidden={!(isNarrowStage && !isSidebarCollapsed)}
          onClick={() => setIsSidebarCollapsed(true)}
        />
        <aside
          className="wb-left-rail notes-left-rail"
          id="notes-left-rail"
          aria-label="笔记文件夹与日记归档"
          hidden={isSidebarCollapsed}
          style={{ width: sidebarWidth }}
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
                disabled={isTodayActionPending || isCreatingTodayJournal}
                icon={<FigmaIcon name="plus" size={13} className="i" />}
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
                onClick={() => setIsSearchOpen((open) => {
                  if (open) setSearchQuery('');
                  return !open;
                })}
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
                    if (event.key === 'Escape') {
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
                  <i className="notes-mood-dot" style={{ background: mood.color }} aria-hidden="true" />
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
                    ? '没有找到匹配的日记'
                    : activeMoodFilter !== 'all'
                      ? `没有「${activeMoodFilter}」心情的日记`
                      : '还没有可查看的日记'}
                </span>
                {isSearchMode ? (
                  <span className="notes-rail-empty__hint">试试更换关键词或清空筛选条件</span>
                ) : activeMoodFilter !== 'all' ? (
                  <span className="notes-rail-empty__hint">切换其他心情或恢复显示全部日记</span>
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
                onSelect={(path) => void openFile(path)}
                onDelete={() => undefined}
                onMove={() => undefined}
                readOnly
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
            aria-valuemax={WORKSPACE_SIDEBAR_MAX_WIDTH}
            aria-valuenow={sidebarWidth}
            tabIndex={0}
            onMouseDown={handleSidebarResizeStart}
            onKeyDown={handleSidebarResizeKeyDown}
          />
        </aside>

        <div className={`wb-center-stage notes-center-stage${activeFile ? '' : ' is-empty'}`} id="notes-center-stage">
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
                    onClick={() => setIsSidebarCollapsed(!isSidebarCollapsed)}
                  >
                    <FigmaIcon name="sidebar-left" size={16} className="i" />
                  </button>
                  <span className="notes-head-path" title={rootPath || ''}>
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
                        { key: 'apply', label: '套用日记模板' },
                        { key: 'save', label: '用当前内容更新模板' },
                      ],
                      onClick: ({ key }: { key: string }) => {
                        if (key === 'apply') handleApplyTemplate();
                        if (key === 'save') handleSaveTemplate();
                      },
                    }}
                    trigger={['click']}
                    placement="bottomRight"
                    classNames={{ root: paperFloatingPanelClassNames.dropdown }}
                  >
                    <button type="button" className="notes-doc-action-btn" aria-label="套用或管理日记模板" title="套用或管理日记模板">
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
                            <i className="notes-mood-dot" style={{ background: mood.color }} aria-hidden="true" />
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
                    <button type="button" className="notes-doc-action-btn" aria-label="切换当日心情" title="切换当日心情">
                      <i
                        className="notes-mood-dot"
                        style={activeMood
                          ? { background: getJournalMoodColor(activeMood) }
                          : { background: 'transparent', border: '1px dashed var(--n-text-3)' }}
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
                      items: [
                        { key: 'copy-markdown', label: '复制全文', disabled: !activeFile },
                        { key: 'export-md', label: '导出为 Markdown (.md)', disabled: !activeFile },
                        { key: 'print', label: '打印', disabled: !activeFile },
                        { type: 'divider' as const },
                        { key: 'toggle-width', label: '切换栏宽', disabled: !activeFile },
                        { key: 'outline', label: isOutlineOpen ? '隐藏目录大纲' : '显示目录大纲', disabled: !activeFile },
                        { type: 'divider' as const },
                        { key: 'font-sans', label: `默认字体${fontFamily === 'sans' ? ' ✓' : ''}` },
                        { key: 'font-serif', label: `衬线字体${fontFamily === 'serif' ? ' ✓' : ''}` },
                        { key: 'font-sm', label: `小号字${fontSize === 'sm' ? ' ✓' : ''}` },
                        { key: 'font-md', label: `中号字${fontSize === 'md' ? ' ✓' : ''}` },
                        { key: 'font-lg', label: `大号字${fontSize === 'lg' ? ' ✓' : ''}` },
                        { type: 'divider' as const },
                        { key: 'refresh', label: '刷新' },
                        { key: 'open-root', label: '打开日记主文件夹' },
                        { key: 'open-notes', label: '打开笔记' },
                        { type: 'divider' as const },
                        { key: 'delete-journal', label: '删除', disabled: !activeFile },
                      ],
                      onClick: ({ key }: { key: string }) => {
                        void handleMoreMenuClick(key);
                      },
                    }}
                    trigger={['click']}
                    placement="bottomRight"
                    classNames={{ root: paperFloatingPanelClassNames.dropdown }}
                  >
                    <button type="button" className="notes-head-icon-btn" aria-label="更多排版与文档设置" title="更多排版与文档设置">
                      <FigmaIcon name="more" size={15} className="i" />
                    </button>
                  </Dropdown>
                </div>
              </header>

              <Suspense fallback={journalEditorLoadingFallback}>
                <MdxEditorWrapper
                  key={activeFile}
                  markdown={fileContent}
                  fileName={activeFile}
                  relativePath={activeRelativePath}
                  onChange={(markdown) => {
                    const hadText = fileContent.trim().length > 0;
                    const isNowEmpty = markdown.trim().length === 0;
                    if (!isNowEmpty) {
                      if (emptyBodyNoticeShownForRef.current === activeFile) {
                        emptyBodyNoticeShownForRef.current = null;
                      }
                    } else if (hadText && emptyBodyNoticeShownForRef.current !== activeFile) {
                      emptyBodyNoticeShownForRef.current = activeFile;
                      message.info(JOURNAL_DELETE_RESTRICTION_NOTICE);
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
                    aria-expanded={!isSidebarCollapsed}
                    aria-label="展开或收起文档目录"
                    title="展开或收起文档目录"
                    onClick={() => setIsSidebarCollapsed(!isSidebarCollapsed)}
                  >
                    <FigmaIcon name="sidebar-left" size={16} className="i" />
                  </button>
                  <span className="notes-head-path">日记库</span>
                </div>
              </header>
              <div className="notes-empty-stage">
                <span className="notes-empty-stage__icon" aria-hidden="true">
                  <FigmaIcon name="book" size={22} className="i" />
                </span>
                <h3>
                  {isSearchMode
                    ? '没有找到匹配的日记'
                    : activeMoodFilter !== 'all'
                      ? `没有「${activeMoodFilter}」心情的日记`
                      : fileTree.length
                        ? '选择一篇日记开始查看'
                        : '还没有可查看的日记'}
                </h3>
                <p>
                  {isSearchMode
                    ? '试试更换关键词或清空筛选条件。'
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

        {activeFile && isOutlineOpen ? (
          <NotesOutlineRail
            key={activeFile}
            documentKey={activeFile}
            markdown={fileContent}
            onSelectHeading={handleOutlineSelect}
            onClose={() => setIsOutlineOpen(false)}
            updatedText={formatJournalUpdatedAt(activeMeta?.updatedAt)
              ?? (saveState === 'saving' ? '保存中' : saveState === 'dirty' ? '未保存' : '已更新到每日总结')}
          />
        ) : null}
      </div>

      <PaperModal
        title="今天还没有日记"
        open={isMissingTodayModalOpen}
        onClose={() => setIsMissingTodayModalOpen(false)}
        size="compact"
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
    </div>
  );
};

export default JournalLibraryWorkspace;
