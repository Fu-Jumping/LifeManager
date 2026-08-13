import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Suspense } from 'react';
import { useCallback } from 'react';
import { Button, Dropdown, Form, Input, Modal, Tooltip, message } from 'antd';
import type { InputRef, MenuProps } from 'antd';
import { createPortal } from 'react-dom';
import {
  Copy,
  FilePlus2,
  FileSearch,
  FileText,
  FileUp,
  FolderOpen,
  LoaderCircle,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
} from 'lucide-react';
import type { FileNode, NoteSearchResult } from '../../global';
import { getNotesAPI } from '../../services/notes';
import {
  figmaGreenhouseAssetGroups,
  figmaGreenhouseAssets,
} from '../../assets/figma-greenhouse/figmaAssetManifest';
import CustomLoading from '../../components/CustomLoading';
import FileTree from './components/FileSidebar/FileTree';
import NotesTopBar from './components/TopBar/NotesTopBar';
import {
  GreenhouseModal,
  greenhouseModalCompatClassNames,
  greenhouseModalFloatingPanelClassNames,
} from '../../components/greenhouse-modal';
import { useFileSystem } from './hooks/useFileSystem';
import {
  getBasename,
  getDirname,
  getPathSeparator,
  isDescendantPath,
  isSamePath,
  joinPath,
  normalizeNoteFileName,
} from './utils/path';
import './notes.css';
import PageLoadingState from '../../components/PageLoadingState';

const JournalLibraryWorkspace = React.lazy(() => import('../JournalLibrary/JournalLibraryWorkspace'));
const MdxEditorWrapper = React.lazy(() => import('./components/Editor/MdxEditorWrapper'));

const SIDEBAR_WIDTH_KEY = 'notesSidebarWidth';
const SIDEBAR_COLLAPSED_KEY = 'notesSidebarCollapsed';
const SIDEBAR_MIN_WIDTH = 320;
const SIDEBAR_MAX_WIDTH = 420;
const SIDEBAR_DEFAULT_WIDTH = 360;
const SIDEBAR_KEYBOARD_STEP = 20;
const SEARCH_DEBOUNCE_MS = 200;
const LIBRARY_MODE_STORAGE_KEY = 'notesLibraryMode';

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
    if (node.key === targetPath) return node;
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
    if (node.key === targetPath) {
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

const readStoredSidebarWidth = (): number => {
  const rawValue = localStorage.getItem(SIDEBAR_WIDTH_KEY);
  if (!rawValue) return SIDEBAR_DEFAULT_WIDTH;

  const parsed = Number(rawValue);
  if (!Number.isFinite(parsed)) return SIDEBAR_DEFAULT_WIDTH;
  return Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, parsed));
};

const readStoredSidebarCollapsed = (): boolean => {
  return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === 'true';
};

const readStoredLibraryMode = (): LibraryMode => {
  return localStorage.getItem(LIBRARY_MODE_STORAGE_KEY) === 'journals' ? 'journals' : 'notes';
};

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

const NotesWorkspace: React.FC<Pick<NotesPageProps, 'onNavigate'>> = ({ onNavigate }) => {
  const notesAPI = useMemo(() => getNotesAPI(), []);
  const notesFigmaAssets = figmaGreenhouseAssetGroups.notes;
  const {
    fileTree,
    activeFile,
    fileContent,
    draftContent,
    isLoading,
    saveState,
    openFile,
    updateDraft,
    flushPendingSave,
    createFile,
    renameNode,
    deleteNode,
    moveNode,
    canBack,
    canForward,
    back,
    forward,
    rootPath,
    loadTree,
    setRoot,
  } = useFileSystem();

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<NoteSearchResult[]>([]);
  const [searchState, setSearchState] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const [isRenameModalOpen, setIsRenameModalOpen] = useState(false);
  const [renameTarget, setRenameTarget] = useState<RenameTarget | null>(null);
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [createType, setCreateType] = useState<'file' | 'directory'>('file');
  const [createParentPath, setCreateParentPath] = useState<string | null>(null);
  const [browsingExpandedKeys, setBrowsingExpandedKeys] = useState<React.Key[]>([]);
  const [sidebarWidth, setSidebarWidth] = useState(() => readStoredSidebarWidth());
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(() => readStoredSidebarCollapsed());
  const [isWorkspacePanelOpen, setIsWorkspacePanelOpen] = useState(false);
  const [workspacePanelStyle, setWorkspacePanelStyle] = useState<React.CSSProperties | null>(null);

  const importInputRef = useRef<HTMLInputElement | null>(null);
  const searchInputRef = useRef<InputRef | null>(null);
  const workspaceMenuRef = useRef<HTMLDivElement | null>(null);
  const workspacePanelRef = useRef<HTMLDivElement | null>(null);
  const searchRequestIdRef = useRef(0);
  const sidebarWidthRef = useRef(sidebarWidth);
  const [form] = Form.useForm();
  const [createForm] = Form.useForm();

  const trimmedSearchQuery = searchQuery.trim();
  const isSearchMode = trimmedSearchQuery.length > 0;
  const activeRelativePath = useMemo(() => getRelativePath(activeFile, rootPath), [activeFile, rootPath]);
  const workspaceName = useMemo(() => (rootPath ? getBasename(rootPath) : '未设置工作区'), [rootPath]);

  useEffect(() => {
    localStorage.setItem(SIDEBAR_WIDTH_KEY, String(sidebarWidth));
    sidebarWidthRef.current = sidebarWidth;
  }, [sidebarWidth]);

  useEffect(() => {
    localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(isSidebarCollapsed));
  }, [isSidebarCollapsed]);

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
      maxWidth: 'calc(100vw - 48px)',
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
      if (event.key === 'Escape') {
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

  useEffect(() => {
    if (!trimmedSearchQuery) {
      setSearchState('idle');
      setSearchResults([]);
      return;
    }

    if (trimmedSearchQuery.length < 2) {
      setSearchState('idle');
      setSearchResults([]);
      return;
    }

    const requestId = searchRequestIdRef.current + 1;
    searchRequestIdRef.current = requestId;
    setSearchState('loading');

    const timer = window.setTimeout(async () => {
      const result = await notesAPI.search(trimmedSearchQuery, { limit: 50 });
      if (requestId !== searchRequestIdRef.current) {
        return;
      }

      if (!result.success) {
        setSearchState('error');
        setSearchResults([]);
        message.error(result.error || '搜索失败');
        return;
      }

      setSearchState('success');
      setSearchResults(result.results || []);
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timer);
    };
  }, [notesAPI, trimmedSearchQuery]);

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

  const openRenameModal = (path: string) => {
    const node = findNodeByPath(fileTree, path);
    if (!node) return;

    const name = node.type === 'file' ? stripMarkdownExtension(getBasename(path)) : getBasename(path);
    setRenameTarget({ path, name, type: node.type });
    form.setFieldsValue({ name });
    setIsRenameModalOpen(true);
  };

  const handleRenameSubmit = async () => {
    try {
      const values = await form.validateFields();
      if (!renameTarget) return;

      const nextPath = buildRenamedPath(renameTarget, values.name);
      if (nextPath === renameTarget.path) {
        setIsRenameModalOpen(false);
        return;
      }

      const succeeded = await renameNode(renameTarget.path, nextPath);
      if (succeeded !== false) {
        setIsRenameModalOpen(false);
      }
    } catch (error) {
      void error;
    }
  };

  const openCreateModal = (type: 'file' | 'directory', parentPath?: string) => {
    setCreateType(type);
    setCreateParentPath(parentPath || null);
    createForm.setFieldsValue({ name: '' });
    setIsCreateModalOpen(true);
  };

  const handleCreateSubmit = async () => {
    try {
      const values = await createForm.validateFields();
      const parentPath = createParentPath || rootPath;
      const name = createType === 'file' ? normalizeNoteFileName(values.name) : values.name.trim();
      const path = joinPath(parentPath, name);
      const succeeded = await createFile(path, createType);
      if (succeeded !== false) {
        setCreateParentPath(null);
        setIsCreateModalOpen(false);
      }
    } catch (error) {
      void error;
    }
  };

  const handleDelete = (path: string) => {
    Modal.confirm({
      title: '确认删除',
      content: '确定要将此项目移至回收站吗？',
      okText: '删除',
      okType: 'danger',
      cancelText: '取消',
      rootClassName: greenhouseModalCompatClassNames.root,
      className: greenhouseModalCompatClassNames.confirm,
      onOk: () => deleteNode(path),
    });
  };

  const shareMenuItems: MenuProps['items'] = [
    {
      key: 'copy-path',
      label: '复制文件路径',
      icon: <Copy size={14} strokeWidth={1.6} />,
      disabled: !activeFile,
    },
    {
      key: 'open-in-explorer',
      label: '在资源管理器中打开',
      icon: <FolderOpen size={14} strokeWidth={1.6} />,
      disabled: !activeFile,
    },
    {
      key: 'copy-markdown',
      label: '复制 Markdown 内容',
      icon: <FileText size={14} strokeWidth={1.6} />,
      disabled: !activeFile,
    },
  ];

  const handleShareMenuClick: MenuProps['onClick'] = async ({ key }) => {
    if (!activeFile) return;

    try {
      if (key === 'copy-path') {
        await navigator.clipboard.writeText(activeFile);
        message.success('已复制文件路径');
      }

      if (key === 'open-in-explorer') {
        await notesAPI.reveal(activeFile);
      }

      if (key === 'copy-markdown') {
        await navigator.clipboard.writeText(fileContent);
        message.success('已复制 Markdown 内容');
      }
    } catch (error) {
      void error;
      message.error('操作失败');
    }
  };

  const moreMenuItems: MenuProps['items'] = [
    { key: 'new-file', label: '新建笔记' },
    { key: 'new-folder', label: '新建文件夹' },
    { type: 'divider' },
    { key: 'export-pdf', label: '导出为 PDF', disabled: !activeFile },
    { type: 'divider' },
    { key: 'refresh', label: '刷新' },
    { key: 'open-root', label: '打开笔记根目录' },
    { key: 'set-root', label: '切换笔记根目录' },
  ];

  const handleOpenRoot = async () => {
    if (!rootPath) return;

    const res = await notesAPI.openPath(rootPath);
    if (!res.success) {
      message.error(res.error || '打开失败');
    }
  };

  const handleSwitchWorkspace = async () => {
    const picker = window.electronAPI?.selectMedia;
    if (!picker) {
      message.error('当前环境不支持切换目录');
      return;
    }

    const picked = await picker({ mode: 'folder', kind: 'background', defaultPath: rootPath || undefined });
    if (picked.canceled || picked.filePaths.length === 0) return;

    await setRoot(picked.filePaths[0]);
    setIsWorkspacePanelOpen(false);
    message.success('笔记根目录已更新');
  };

  const handleCopyRootPath = async () => {
    if (!rootPath) return;

    try {
      await navigator.clipboard.writeText(rootPath);
      message.success('已复制工作区路径');
    } catch (error) {
      void error;
      message.error('复制失败');
    }
  };

  const handleMoreMenuClick: MenuProps['onClick'] = async ({ key }) => {
    if (key === 'new-file') openCreateModal('file');
    if (key === 'new-folder') openCreateModal('directory');
    if (key === 'refresh') {
      await loadTree();
    }

    if (key === 'open-root') {
      if (!rootPath) return;
      const res = await notesAPI.openPath(rootPath);
      if (!res.success) message.error(res.error || '打开失败');
    }

    if (key === 'set-root') {
      const picker = window.electronAPI?.selectMedia;
      if (!picker) {
        message.error('当前环境不支持切换目录');
        return;
      }

      const picked = await picker({ mode: 'folder', kind: 'background', defaultPath: rootPath || undefined });
      if (picked.canceled || picked.filePaths.length === 0) return;

      await setRoot(picked.filePaths[0]);
      message.success('笔记根目录已更新');
    }

    if (key === 'export-pdf') {
      if (!activeFile) return;

      const flushed = await flushPendingSave('export-pdf');
      if (!flushed) return;

      const res = await notesAPI.exportPDF({ filePath: activeFile });
      if (res.success) {
        message.success(`已导出到 ${res.filePath}`);
      } else if (!res.canceled) {
        message.error(res.error || '导出失败');
      }
    }
  };

  const importMarkdownFiles = async (files: File[]) => {
    const targetDir = activeFile ? getDirname(activeFile) : rootPath;
    const markdownFiles = files.filter((file) => file.name.toLowerCase().endsWith('.md'));
    if (markdownFiles.length === 0) return;

    if (!window.electronAPI?.getPathForFile) {
      message.error('当前环境不支持导入');
      return;
    }

    for (const file of markdownFiles) {
      const sourcePath = window.electronAPI.getPathForFile(file);
      const res = await notesAPI.importMarkdown(sourcePath, targetDir || undefined);
      if (!res.success || !res.importedPath) {
        message.error(res.error || '导入失败');
        continue;
      }

      await loadTree();
      await openFile(res.importedPath);
      message.success('导入成功');
    }
  };

  const handleImportDrop: React.DragEventHandler<HTMLElement> = async (event) => {
    event.preventDefault();
    await importMarkdownFiles(Array.from(event.dataTransfer.files));
  };

  const handleImportDragOver: React.DragEventHandler<HTMLElement> = (event) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  };

  const handleImportClick = () => {
    importInputRef.current?.click();
  };

  const handleImportInputChange: React.ChangeEventHandler<HTMLInputElement> = async (event) => {
    const files = event.target.files ? Array.from(event.target.files) : [];
    await importMarkdownFiles(files);
    event.target.value = '';
  };

  const sidebarContextMenu: MenuProps = {
    items: [
      { key: 'new-file', label: '新建笔记' },
      { key: 'new-folder', label: '新建文件夹' },
      { type: 'divider' },
      { key: 'refresh', label: '刷新' },
    ],
    onClick: ({ key }) => {
      if (key === 'new-file') openCreateModal('file');
      if (key === 'new-folder') openCreateModal('directory');
      if (key === 'refresh') {
        void loadTree();
      }
    },
  };

  const setSidebarCollapsed = (nextCollapsed: boolean) => {
    if (nextCollapsed) {
      setIsWorkspacePanelOpen(false);
    }
    setIsSidebarCollapsed(nextCollapsed);
  };

  const handleSearchChange = (nextValue: string) => {
    setSearchQuery(nextValue);
    if (isSidebarCollapsed && nextValue.trim()) {
      setSidebarCollapsed(false);
    }
  };

  const handleExpandSearch = () => {
    setSidebarCollapsed(false);
    searchInputRef.current?.focus();
  };

  const handleSidebarResizeStart: React.MouseEventHandler<HTMLDivElement> = (event) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = sidebarWidthRef.current;

    const handleMouseMove = (moveEvent: MouseEvent) => {
      const nextWidth = Math.min(
        SIDEBAR_MAX_WIDTH,
        Math.max(SIDEBAR_MIN_WIDTH, startWidth + (moveEvent.clientX - startX)),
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
      nextWidth = sidebarWidthRef.current - SIDEBAR_KEYBOARD_STEP;
    } else if (event.key === 'ArrowRight') {
      nextWidth = sidebarWidthRef.current + SIDEBAR_KEYBOARD_STEP;
    } else if (event.key === 'Home') {
      nextWidth = SIDEBAR_MIN_WIDTH;
    } else if (event.key === 'End') {
      nextWidth = SIDEBAR_MAX_WIDTH;
    }

    if (nextWidth === null) {
      return;
    }

    event.preventDefault();
    setSidebarWidth(Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, nextWidth)));
  };

  const renderSearchContent = () => {
    if (trimmedSearchQuery.length < 2) {
      return (
        <div className="notes-search-state">
          <FileSearch size={22} strokeWidth={1.6} />
          <div className="notes-search-state-title">至少输入 2 个字符</div>
          <div className="notes-search-state-copy">搜索标题、路径或正文内容。</div>
        </div>
      );
    }

    if (searchState === 'loading') {
      return (
        <div className="notes-search-state">
          <LoaderCircle size={22} strokeWidth={1.6} className="notes-spin" />
          <div className="notes-search-state-title">正在搜索笔记</div>
          <div className="notes-search-state-copy">按标题优先、正文其次返回结果。</div>
        </div>
      );
    }

    if (searchState === 'error') {
      return (
        <div className="notes-search-state">
          <FileSearch size={22} strokeWidth={1.6} />
          <div className="notes-search-state-title">搜索失败</div>
          <div className="notes-search-state-copy">请稍后重试或检查笔记目录。</div>
        </div>
      );
    }

    if (searchResults.length === 0) {
      return (
        <div className="notes-search-state">
          <FileSearch size={22} strokeWidth={1.6} />
          <div className="notes-search-state-title">没有找到匹配的笔记</div>
          <div className="notes-search-state-copy">试试搜索标题、路径或正文内容</div>
        </div>
      );
    }

    return (
      <div className="notes-search-results" role="list" aria-label="搜索结果">
        <div className="notes-search-summary">{`搜索结果 ${searchResults.length} 条`}</div>
        {searchResults.map((result) => (
          <button
            key={result.path}
            type="button"
            className="notes-search-result"
            onClick={() => void openFile(result.path)}
            aria-label={`打开搜索结果 ${result.title}`}
          >
            <div className="notes-search-result-head">
              <span className="notes-search-result-title">{result.title}</span>
              <span className="notes-search-result-badge">
                {result.matchType === 'title' ? '标题命中' : '正文命中'}
              </span>
            </div>
            <div className="notes-search-result-path">{result.relativePath}</div>
            <div className="notes-search-result-excerpt">{result.excerpt}</div>
          </button>
        ))}
      </div>
    );
  };

  return (
    <div
      className="notes-root notes-greenhouse notes-figma-scene"
      data-testid="notes-figma-scene"
      data-background-source="app-shared-greenhouse"
      data-background-asset="daily-summary-garden/garden-ground.png"
      style={{ height: '100%', overflow: 'hidden' }}
    >
      <NotesTopBar
        canBack={canBack}
        canForward={canForward}
        onBack={() => void back()}
        onForward={() => void forward()}
        onRefresh={() => void loadTree()}
        searchValue={searchQuery}
        onSearchChange={handleSearchChange}
        onCreateNote={() => openCreateModal('file')}
        onImportMarkdown={handleImportClick}
        searchInputRef={searchInputRef}
        shareMenuItems={shareMenuItems}
        onShareMenuClick={handleShareMenuClick}
        shareDisabled={!activeFile}
        moreMenuItems={moreMenuItems}
        onMoreMenuClick={handleMoreMenuClick}
        extraActions={
          <Button
            className="notes-topbar-action"
            onClick={() => onNavigate?.('10')}
          >
            打开日记库
          </Button>
        }
      />

      <div className="notes-shell">
        <div
          className={`notes-sidebar notes-figma-sidebar${isSidebarCollapsed ? ' is-collapsed' : ''}`}
          style={isSidebarCollapsed ? undefined : { width: sidebarWidth }}
          onDrop={handleImportDrop}
          onDragOver={handleImportDragOver}
        >
          {isSidebarCollapsed ? (
            <div className="notes-sidebar-rail">
              <Tooltip title="展开侧栏" placement="right">
                <Button
                  className="notes-rail-btn"
                  type="text"
                  aria-label="展开侧栏"
                  icon={<PanelLeftOpen size={18} strokeWidth={1.7} />}
                  onClick={() => setSidebarCollapsed(false)}
                />
              </Tooltip>
              <Tooltip title="展开搜索" placement="right">
                <Button
                  className="notes-rail-btn"
                  type="text"
                  aria-label="展开搜索"
                  icon={<Search size={18} strokeWidth={1.7} />}
                  onClick={handleExpandSearch}
                />
              </Tooltip>
            </div>
          ) : (
            <>
              <div className="notes-sidebar-header">
                <div className="notes-sidebar-heading">
                  <img
                    aria-hidden="true"
                    alt=""
                    data-testid="notes-figma-sidebar-header-plant"
                    className="notes-figma-sidebar__header-plant"
                    src={figmaGreenhouseAssets.notes[notesFigmaAssets.fileTree.headerPlant]}
                  />
                  <div className="notes-sidebar-heading-copy">
                    <div className="notes-sidebar-title">笔记工作区</div>
                    <div className="notes-sidebar-workspace-name" title={rootPath || ''}>
                      {workspaceName}
                    </div>
                  </div>
                  <div className="notes-sidebar-heading-actions">
                    <div className="notes-workspace-menu" ref={workspaceMenuRef}>
                      <Button
                        className="notes-sidebar-info-btn"
                        type="text"
                        aria-label="工作区详情"
                        aria-haspopup="dialog"
                        aria-expanded={isWorkspacePanelOpen}
                        icon={<MoreHorizontal size={18} strokeWidth={1.7} />}
                        onClick={() => setIsWorkspacePanelOpen((open) => !open)}
                      />
                    </div>
                    <Button
                      className="notes-sidebar-toggle"
                      type="text"
                      aria-label="收起侧栏"
                      icon={<PanelLeftClose size={18} strokeWidth={1.7} />}
                      onClick={() => setSidebarCollapsed(true)}
                    />
                  </div>
                </div>
              </div>

              <div className="notes-sidebar-content">
                {isSearchMode ? (
                  renderSearchContent()
                ) : (
                  <Dropdown
                    menu={sidebarContextMenu}
                    trigger={['contextMenu']}
                    classNames={{ root: greenhouseModalFloatingPanelClassNames.dropdown }}
                  >
                    <div className="notes-tree">
                      {isLoading && fileTree.length === 0 ? (
                        <div className="notes-loading">
                          <CustomLoading size={28} />
                        </div>
                      ) : (
                        <FileTree
                          treeData={fileTree}
                          activeFile={activeFile}
                          expandedKeys={browsingExpandedKeys}
                          onExpandedKeysChange={setBrowsingExpandedKeys}
                          onSelect={openFile}
                          onRename={openRenameModal}
                          onDelete={handleDelete}
                          onMove={moveNode}
                          onInvalidMove={(reason) => message.warning(reason)}
                          onCreateInFolder={(folderPath, type) => openCreateModal(type, folderPath)}
                        />
                      )}
                    </div>
                  </Dropdown>
                )}
              </div>

              <div className="notes-sidebar-import">
                <button
                  type="button"
                  className="notes-sidebar-import-btn"
                  onClick={handleImportClick}
                  onDrop={handleImportDrop}
                  onDragOver={handleImportDragOver}
                >
                  点击或拖曳至此导入markdown
                </button>
              </div>

              <div className="notes-figma-sidebar__bottom-decor" aria-hidden="true">
                {notesFigmaAssets.fileTree.bottomDecor.map((fileName) => (
                  <img
                    key={fileName}
                    alt=""
                    data-testid="notes-figma-sidebar-bottom-decor"
                    src={figmaGreenhouseAssets.notes[fileName]}
                  />
                ))}
              </div>

              <div
                className="notes-sidebar-resize"
                role="separator"
                aria-label="调整侧栏宽度"
                aria-orientation="vertical"
                aria-valuemin={SIDEBAR_MIN_WIDTH}
                aria-valuemax={SIDEBAR_MAX_WIDTH}
                aria-valuenow={sidebarWidth}
                tabIndex={0}
                onMouseDown={handleSidebarResizeStart}
                onKeyDown={handleSidebarResizeKeyDown}
              />
            </>
          )}

          <input
            ref={importInputRef}
            type="file"
            accept=".md"
            multiple
            style={{ display: 'none' }}
            onChange={handleImportInputChange}
          />
        </div>

        <div className="notes-editor notes-figma-editor">
          <img
            aria-hidden="true"
            alt=""
            data-testid="notes-figma-editor-title-plant"
            className="notes-figma-editor__title-plant"
            src={figmaGreenhouseAssets.notes[notesFigmaAssets.editor.titlePlant]}
          />
          <img
            aria-hidden="true"
            alt=""
            data-testid="notes-figma-editor-right-plant"
            className="notes-figma-editor__right-plant"
            src={figmaGreenhouseAssets.notes[notesFigmaAssets.editor.rightPlant]}
          />
          <img
            aria-hidden="true"
            alt=""
            data-testid="notes-figma-editor-bottom-strip"
            className="notes-figma-editor__bottom-strip"
            src={figmaGreenhouseAssets.notes[notesFigmaAssets.editor.bottomFenceCatPots]}
          />
          <img
            aria-hidden="true"
            alt=""
            data-testid="notes-figma-editor-right-vine"
            className="notes-figma-editor__right-vine"
            src={figmaGreenhouseAssets.notes[notesFigmaAssets.editor.rightVine]}
          />
          <img
            aria-hidden="true"
            alt=""
            data-testid="notes-figma-editor-terrarium"
            className="notes-figma-editor__terrarium"
            src={figmaGreenhouseAssets.notes[notesFigmaAssets.editor.glassTerrarium]}
          />
          {activeFile ? (
            <Suspense fallback={notesEditorLoadingFallback}>
              <MdxEditorWrapper
                key={activeFile}
                markdown={draftContent}
                fileName={activeFile}
                relativePath={activeRelativePath}
                onChange={(markdown) => {
                  updateDraft(activeFile, markdown);
                }}
                onRename={async (newName) => {
                  const target: RenameTarget = {
                    path: activeFile,
                    type: 'file',
                    name: stripMarkdownExtension(getBasename(activeFile)),
                  };
                  const nextPath = buildRenamedPath(target, newName);
                  if (nextPath === activeFile) {
                    return true;
                  }
                  return renameNode(activeFile, nextPath);
                }}
                saveState={saveState}
                isSaving={saveState === 'saving'}
              />
            </Suspense>
          ) : (
            <div className="notes-empty" onDrop={handleImportDrop} onDragOver={handleImportDragOver}>
              <div className="notes-empty-card">
                <FileText size={56} strokeWidth={1.2} />
                <div className="notes-empty-title">选择或创建一篇笔记</div>
                <div className="notes-empty-copy">
                  {rootPath ? `当前根目录 · ${rootPath}` : '当前根目录未设置'}
                </div>
                <div className="notes-empty-actions">
                  <Button
                    type="primary"
                    icon={<FilePlus2 size={16} strokeWidth={1.7} />}
                    onClick={() => openCreateModal('file')}
                  >
                    新建笔记
                  </Button>
                  <Button
                    icon={<FileUp size={16} strokeWidth={1.7} />}
                    onClick={handleImportClick}
                  >
                    导入 Markdown
                  </Button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {isWorkspacePanelOpen && workspacePanelStyle
        ? createPortal(
            <div
              ref={workspacePanelRef}
              className="notes-workspace-panel"
              role="dialog"
              aria-label="工作区详情"
              style={workspacePanelStyle}
            >
              <div className="notes-workspace-panel-label">完整路径</div>
              <Input
                value={rootPath || ''}
                readOnly
                aria-label="工作区完整路径"
                className="notes-workspace-panel-path"
              />
              <div className="notes-workspace-panel-actions">
                <Button onClick={() => void handleCopyRootPath()} disabled={!rootPath}>
                  复制路径
                </Button>
                <Button onClick={() => void handleOpenRoot()} disabled={!rootPath}>
                  在资源管理器中打开
                </Button>
                <Button type="primary" onClick={() => void handleSwitchWorkspace()}>
                  切换工作区
                </Button>
              </div>
            </div>,
            document.body,
          )
        : null}

      <GreenhouseModal
        title="重命名"
        open={isRenameModalOpen}
        onClose={() => setIsRenameModalOpen(false)}
        kind="form"
        size="compact"
        width={520}
        fixedFooter
        closeLabel="关闭重命名"
        dataTestId="notes-rename-greenhouse-modal"
        footer={[
          <Button key="cancel" onClick={() => setIsRenameModalOpen(false)}>
            取消
          </Button>,
          <Button key="submit" type="primary" onClick={handleRenameSubmit}>
            保存
          </Button>,
        ]}
        destroyOnHidden
      >
        <Form form={form} layout="vertical" className="greenhouse-modal-form-stack notes-rename-greenhouse-form">
          <section className="greenhouse-modal-section-card">
          <Form.Item
            name="name"
            label="名称"
            rules={[{ required: true, message: '请输入名称' }]}
          >
            <Input autoFocus />
          </Form.Item>
          </section>
        </Form>
      </GreenhouseModal>

      <GreenhouseModal
        title={createType === 'file' ? '新建笔记' : '新建文件夹'}
        open={isCreateModalOpen}
        onClose={() => setIsCreateModalOpen(false)}
        kind="form"
        size="compact"
        width={520}
        fixedFooter
        closeLabel={createType === 'file' ? '关闭新建笔记' : '关闭新建文件夹'}
        dataTestId="notes-create-greenhouse-modal"
        footer={[
          <Button key="cancel" onClick={() => setIsCreateModalOpen(false)}>
            取消
          </Button>,
          <Button key="submit" type="primary" onClick={handleCreateSubmit}>
            创建
          </Button>,
        ]}
        destroyOnHidden
      >
        <Form form={createForm} layout="vertical" className="greenhouse-modal-form-stack notes-create-greenhouse-form">
          <section className="greenhouse-modal-section-card">
          <Form.Item
            name="name"
            label="名称"
            rules={[{ required: true, message: '请输入名称' }]}
          >
            <Input
              autoFocus
              placeholder={createType === 'file' ? 'My Note（自动补全 .md）' : 'My Folder'}
            />
          </Form.Item>
          </section>
        </Form>
      </GreenhouseModal>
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
    localStorage.setItem(LIBRARY_MODE_STORAGE_KEY, nextLibraryMode);
  }, [libraryMode, requestedLibraryMode]);

  const updateLibraryMode = (nextLibraryMode: LibraryMode) => {
    setCurrentLibraryMode(nextLibraryMode);
    localStorage.setItem(LIBRARY_MODE_STORAGE_KEY, nextLibraryMode);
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
