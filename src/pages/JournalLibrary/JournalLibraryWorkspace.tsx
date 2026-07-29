import React, { Suspense, useEffect, useMemo, useState } from 'react';
import { Button, Space, message } from 'antd';
import type { MenuProps } from 'antd';
import { FileSearch, FileText, FolderOpen, LoaderCircle } from 'lucide-react';
import type { FileNode, NoteSearchResult } from '../../global';
import CustomLoading from '../../components/CustomLoading';
import { GreenhouseModal } from '../../components/greenhouse-modal';
import FileTree from '../Notes/components/FileSidebar/FileTree';
import NotesTopBar from '../Notes/components/TopBar/NotesTopBar';
import {
  figmaGreenhouseAssetGroups,
  figmaGreenhouseAssets,
} from '../../assets/figma-greenhouse/figmaAssetManifest';
import { getBasename, getPathSeparator, isDescendantPath, isSamePath } from '../Notes/utils/path';
import { useJournalLibrary } from './hooks/useJournalLibrary';
import '../Notes/notes.css';

const SEARCH_DEBOUNCE_MS = 200;
const MdxEditorWrapper = React.lazy(() => import('../Notes/components/Editor/MdxEditorWrapper'));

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

interface JournalLibraryWorkspaceProps {
  onNavigate?: (key: string) => void;
}

const JournalLibraryWorkspace: React.FC<JournalLibraryWorkspaceProps> = ({ onNavigate }) => {
  const notesFigmaAssets = figmaGreenhouseAssetGroups.notes;
  const {
    rootPath,
    fileTree,
    activeFile,
    fileContent,
    isLoading,
    saveState,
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
  const [expandedKeys, setExpandedKeys] = useState<React.Key[]>([]);
  const [isMissingTodayModalOpen, setIsMissingTodayModalOpen] = useState(false);
  const [isCreatingTodayJournal, setIsCreatingTodayJournal] = useState(false);

  const trimmedSearchQuery = searchQuery.trim();
  const isSearchMode = trimmedSearchQuery.length > 0;
  const activeRelativePath = useMemo(() => getRelativePath(activeFile, rootPath), [activeFile, rootPath]);

  useEffect(() => {
    if (!activeFile) {
      return;
    }

    const nextKeys = findAncestorKeys(fileTree, activeFile);
    if (nextKeys.length > 0) {
      setExpandedKeys((prev) => Array.from(new Set([...prev, ...nextKeys])));
    }
  }, [activeFile, fileTree]);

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
        message.error((error as Error).message || '搜索日记失败');
      }
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [search, trimmedSearchQuery]);

  const shareMenuItems: MenuProps['items'] = [
    {
      key: 'copy-markdown',
      label: '复制 Markdown 内容',
      icon: <FileText size={14} strokeWidth={1.6} />,
      disabled: !activeFile,
    },
    {
      key: 'open-in-explorer',
      label: '在资源管理器中打开',
      icon: <FolderOpen size={14} strokeWidth={1.6} />,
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
          message.error(result.error || '打开失败');
        }
      }
    } catch (error) {
      void error;
      message.error('操作失败');
    }
  };

  const handleOpenToday = async () => {
    setSearchQuery('');
    const result = await openToday();
    if (result.status === 'missing_today') {
      setIsMissingTodayModalOpen(true);
    }
  };

  const handleCreateTodayJournal = async () => {
    setIsCreatingTodayJournal(true);

    try {
      const template = localStorage.getItem('dailyJournalTemplate') || '';
      const created = await createTodayJournal(template);
      if (created) {
        setIsMissingTodayModalOpen(false);
      }
    } finally {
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
      message.error(result.error || '打开失败');
    }
  };

  const renderSearchContent = () => {
    if (trimmedSearchQuery.length < 2) {
      return (
        <div className="notes-search-state">
          <FileSearch size={22} strokeWidth={1.6} />
          <div className="notes-search-state-title">至少输入 2 个字符</div>
          <div className="notes-search-state-copy">可按日期、标题或正文片段搜索日记。</div>
        </div>
      );
    }

    if (searchState === 'loading') {
      return (
        <div className="notes-search-state">
          <LoaderCircle size={22} strokeWidth={1.6} className="notes-spin" />
          <div className="notes-search-state-title">正在搜索日记</div>
          <div className="notes-search-state-copy">优先匹配日期标题，其次匹配正文内容。</div>
        </div>
      );
    }

    if (searchState === 'error') {
      return (
        <div className="notes-search-state">
          <FileSearch size={22} strokeWidth={1.6} />
          <div className="notes-search-state-title">搜索失败</div>
          <div className="notes-search-state-copy">请稍后重试，或检查日记目录是否可用。</div>
        </div>
      );
    }

    if (searchResults.length === 0) {
      return (
        <div className="notes-search-state">
          <FileSearch size={22} strokeWidth={1.6} />
          <div className="notes-search-state-title">没有找到匹配的日记</div>
          <div className="notes-search-state-copy">试试输入完整日期，或正文中的关键词。</div>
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

  const renderSidebarContent = () => {
    if (isSearchMode) {
      return renderSearchContent();
    }

    if (isLoading && fileTree.length === 0) {
      return (
        <div className="notes-loading">
          <CustomLoading size={28} />
        </div>
      );
    }

    if (fileTree.length === 0) {
      return (
        <div className="notes-search-state">
          <FileText size={28} strokeWidth={1.6} />
          <div className="notes-search-state-title">还没有可查看的日记</div>
          <div className="notes-search-state-copy">先在每日总结里写下今日记录，日记库会自动生成文档。</div>
        </div>
      );
    }

    return (
      <div className="notes-tree">
        <FileTree
          treeData={fileTree}
          activeFile={activeFile}
          expandedKeys={expandedKeys}
          onExpandedKeysChange={setExpandedKeys}
          onSelect={openFile}
          onRename={() => undefined}
          onDelete={() => undefined}
          onMove={() => undefined}
          readOnly
        />
      </div>
    );
  };

  return (
    <div
      className="notes-root notes-greenhouse notes-figma-scene journal-greenhouse"
      data-testid="notes-figma-scene"
      data-background-source="app-shared-greenhouse"
      data-background-asset="daily-summary-garden/garden-ground.png"
      style={{ height: '100%', overflow: 'hidden' }}
    >
      <div data-testid="journal-library-workspace" className="journal-library-workspace">
        <span className="sr-only">日记库工作区</span>
      </div>
      <NotesTopBar
        canBack={canBack}
        canForward={canForward}
        onBack={() => void back()}
        onForward={() => void forward()}
        onRefresh={() => void loadTree()}
        searchValue={searchQuery}
        onSearchChange={setSearchQuery}
        shareMenuItems={shareMenuItems}
        onShareMenuClick={handleShareMenuClick}
        shareDisabled={!activeFile}
        showCreateAction={false}
        showImportAction={false}
        showMoreAction={false}
        extraActions={
          <Space size={8}>
            <Button className="notes-topbar-action" onClick={() => onNavigate?.('9')}>
              打开笔记
            </Button>
            <Button className="notes-topbar-action" onClick={() => void handleOpenToday()}>
              回到今天
            </Button>
            <Button className="notes-topbar-action" onClick={() => void handleOpenRoot()}>
              打开日记库根目录
            </Button>
          </Space>
        }
      />

      <div className="notes-shell">
        <div className="notes-sidebar notes-figma-sidebar" style={{ width: 360 }}>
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
                <div className="notes-sidebar-title">日记库</div>
                <div className="notes-sidebar-workspace-name" title={rootPath || ''}>
                  {rootPath || '尚未生成日记目录'}
                </div>
              </div>
            </div>
            <div
              role="note"
              style={{
                marginTop: 8,
                borderRadius: 10,
                padding: '8px 10px',
                fontSize: 12,
                lineHeight: 1.5,
                color: 'var(--color-text-secondary)',
                background: 'var(--color-bg-subtle)',
                border: '1px solid var(--color-border-light)',
              }}
            >
              当前阶段日记库仍不开放正式删除入口，清空正文只会保留为空白日记。
            </div>
          </div>

          <div className="notes-sidebar-content">{renderSidebarContent()}</div>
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
            <Suspense fallback={journalEditorLoadingFallback}>
              <MdxEditorWrapper
                key={activeFile}
                markdown={fileContent}
                fileName={activeFile}
                relativePath={activeRelativePath}
                onChange={(markdown) => {
                  updateDraft(activeFile, markdown);
                }}
                saveState={saveState}
                titleEditable={false}
              />
            </Suspense>
          ) : (
            <div className="notes-empty">
              <div className="notes-empty-card">
                <FileText size={56} strokeWidth={1.2} />
                <div className="notes-empty-title">选择一篇日记开始查看</div>
                <div className="notes-empty-copy">
                  {rootPath ? `当前根目录 · ${rootPath}` : '当前还没有可用的日记目录'}
                </div>
                <div className="notes-empty-actions">
                  <Button type="primary" onClick={() => void handleOpenToday()}>
                    回到今天
                  </Button>
                  <Button onClick={() => void loadTree()}>重新加载</Button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      <GreenhouseModal
        title="今天还没有日记"
        open={isMissingTodayModalOpen}
        onClose={() => setIsMissingTodayModalOpen(false)}
        size="compact"
        fixedFooter
        footer={
          <div className="greenhouse-modal-compact-actions">
            <Button key="cancel" onClick={() => setIsMissingTodayModalOpen(false)}>
              取消
            </Button>
            <Button key="daily-summary" onClick={handleNavigateToDailySummary}>
              跳到每日总结
            </Button>
            <Button
              key="create"
              type="primary"
              loading={isCreatingTodayJournal}
              onClick={() => void handleCreateTodayJournal()}
            >
              直接创建
            </Button>
          </div>
        }
        destroyOnHidden
      >
        <div className="greenhouse-modal-section-card">
          你可以直接创建今日日记，或者先跳到每日总结补写记录。
        </div>
      </GreenhouseModal>
    </div>
  );
};

export default JournalLibraryWorkspace;
