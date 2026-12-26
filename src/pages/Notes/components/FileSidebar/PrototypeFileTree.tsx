import React, { useEffect, useMemo, useRef, useState } from 'react';
import { App, Dropdown, message } from 'antd';
import type { MenuProps } from 'antd';
import { FigmaIcon } from '../../../../components/design-system';
import { paperFloatingPanelClassNames } from '../../../../components/paper';
import type { FileNode } from '../../../../global';
import { getNotesAPI } from '../../../../services/notes';
import { getJournalMoodColor } from '../../../JournalLibrary/journalMoods';
import {
  canMovePath,
  getBasename,
  getDirname,
  getPathSeparator,
  isDescendantPath,
  isSamePath,
  joinPath,
  normalizeNoteFileName,
  normalizePathKey,
  rewritePathPrefix,
  validateNoteSegmentName,
} from '../../utils/path';

type PrototypeFileTreeProps = {
  treeData: FileNode[];
  rootPath?: string;
  activeFile: string | null;
  onSelect: (path: string) => void;
  onRenameCommit?: (path: string, nextName: string) => void | boolean | Promise<void | boolean>;
  onDelete: (path: string) => void;
  onMove: (source: string, target: string) => void | boolean | Promise<void | boolean>;
  onCreateInFolder?: (folderPath: string, type: 'file' | 'directory') => void;
  onInvalidMove?: (reason: string) => void;
  expandedKeys?: React.Key[];
  onFolderCollapseChange?: (folderPath: string, collapsed: boolean) => void;
  onDragSourceChange?: (sourcePath: string | null) => void;
  expandAll?: boolean;
  readOnly?: boolean;
  starredPaths?: Set<string>;
  moodByPath?: Record<string, string>;
};

const INTERNAL_DRAG_MIME = 'application/x-lifemanager-note-path';

const collectPaths = (nodes: FileNode[]): string[] => nodes.flatMap((node) => (
  node.children?.length ? [node.key, ...collectPaths(node.children)] : [node.key]
));

const collectDirectoryPaths = (nodes: FileNode[]): string[] => nodes.flatMap((node) => (
  node.isLeaf ? [] : [node.key, ...collectDirectoryPaths(node.children ?? [])]
));

const findAncestorDirectoryPaths = (
  nodes: FileNode[],
  targetPath: string,
  trail: string[] = [],
): string[] => {
  for (const node of nodes) {
    if (isSamePath(node.key, targetPath)) {
      return trail;
    }
    if (!node.isLeaf && node.children?.length) {
      const matched = findAncestorDirectoryPaths(node.children, targetPath, [...trail, node.key]);
      if (matched.length > 0) {
        return matched;
      }
    }
  }
  return [];
};

const findNodeInTree = (nodes: FileNode[], targetPath: string): FileNode | null => {
  for (const node of nodes) {
    if (isSamePath(node.key, targetPath)) return node;
    if (node.children?.length) {
      const matched = findNodeInTree(node.children, targetPath);
      if (matched) return matched;
    }
  }
  return null;
};

const rewriteCollapsedPrefix = (
  previous: Set<string>,
  oldPrefix: string,
  newPrefix: string,
): Set<string> => {
  let changed = false;
  const next = new Set<string>();
  previous.forEach((entry) => {
    if (isSamePath(entry, oldPrefix) || isDescendantPath(entry, oldPrefix)) {
      next.add(rewritePathPrefix(entry, oldPrefix, newPrefix));
      changed = true;
    } else {
      next.add(entry);
    }
  });
  return changed ? next : previous;
};

const removePathsFromCollapsed = (
  previous: Set<string>,
  pathsToExpand: string[],
): Set<string> => {
  if (pathsToExpand.length === 0 || previous.size === 0) return previous;
  let changed = false;
  const next = new Set<string>();
  previous.forEach((entry) => {
    if (pathsToExpand.some((expandPath) => isSamePath(entry, expandPath))) {
      changed = true;
    } else {
      next.add(entry);
    }
  });
  return changed ? next : previous;
};

const PrototypeFileTree: React.FC<PrototypeFileTreeProps> = ({
  treeData,
  rootPath,
  activeFile,
  onSelect,
  onRenameCommit,
  onDelete,
  onMove,
  onCreateInFolder,
  onInvalidMove,
  expandedKeys,
  onFolderCollapseChange,
  onDragSourceChange,
  expandAll = false,
  readOnly = false,
  starredPaths,
  moodByPath,
}) => {
  const app = App.useApp();
  const messageApi = typeof app.message?.warning === 'function' ? app.message : message;

  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [draggingPath, setDraggingPath] = useState<string | null>(null);
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const dragSourceRef = useRef<string | null>(null);
  const inFlightOpsRef = useRef<Set<string>>(new Set());

  const runPathOp = <T extends boolean | void>(
    paths: string[],
    fn: () => T | Promise<T>,
  ): T | Promise<T> | false => {
    const overlaps = (candidate: string) => {
      for (const active of inFlightOpsRef.current) {
        if (isSamePath(candidate, active) || isDescendantPath(candidate, active) || isDescendantPath(active, candidate)) {
          return true;
        }
      }
      return false;
    };
    if (paths.some(overlaps)) {
      return false;
    }
    const result = fn();
    if (result && typeof (result as Promise<unknown>).then === 'function') {
      paths.forEach((path) => inFlightOpsRef.current.add(path));
      return (result as Promise<T>).finally(() => {
        paths.forEach((path) => inFlightOpsRef.current.delete(path));
      });
    }
    return result;
  };
  const skipRenameBlurRef = useRef(false);
  const renameHandledRef = useRef(false);
  const prevRootPathRef = useRef<string | undefined>(rootPath);
  const lastAutoExpandedActiveRef = useRef<string | null>(null);
  const prevExpandedKeysRef = useRef<Set<string>>(new Set());

  const allPaths = useMemo(() => collectPaths(treeData), [treeData]);
  const directoryPaths = useMemo(() => collectDirectoryPaths(treeData), [treeData]);
  const normalizedStarredPaths = useMemo(
    () => new Set(Array.from(starredPaths ?? []).map(normalizePathKey)),
    [starredPaths],
  );
  const normalizedMoodByPath = useMemo(() => {
    const map = new Map<string, string>();
    Object.entries(moodByPath ?? {}).forEach(([entryPath, mood]) => {
      map.set(normalizePathKey(entryPath), mood);
    });
    return map;
  }, [moodByPath]);

  useEffect(() => {
    if (prevRootPathRef.current !== rootPath) {
      prevRootPathRef.current = rootPath;
      lastAutoExpandedActiveRef.current = null;
      prevExpandedKeysRef.current = new Set();
      setCollapsed(new Set());
    }
  }, [rootPath]);

  useEffect(() => {
    if (!activeFile) {
      lastAutoExpandedActiveRef.current = null;
      return;
    }
    if (lastAutoExpandedActiveRef.current && isSamePath(lastAutoExpandedActiveRef.current, activeFile)) {
      return;
    }
    const ancestors = findAncestorDirectoryPaths(treeData, activeFile);
    if (ancestors.length > 0) {
      lastAutoExpandedActiveRef.current = activeFile;
      setCollapsed((previous) => removePathsFromCollapsed(previous, ancestors));
    }
  }, [activeFile, treeData]);

  useEffect(() => {
    const nextKeys = (expandedKeys ?? []).map((key) => String(key));
    const newlyAdded = nextKeys.filter((key) => !prevExpandedKeysRef.current.has(key));
    prevExpandedKeysRef.current = new Set(nextKeys);
    if (newlyAdded.length > 0) {
      setCollapsed((previous) => removePathsFromCollapsed(previous, newlyAdded));
    }
  }, [expandedKeys]);

  const startRename = (path: string, isDirectoryArg?: boolean) => {
    skipRenameBlurRef.current = false;
    renameHandledRef.current = false;
    const isDirectory = isDirectoryArg ?? Boolean((() => {
      const node = findNodeInTree(treeData, path);
      return node && !node.isLeaf;
    })());
    const baseName = getBasename(path);
    setRenameDraft(isDirectory ? baseName : baseName.replace(/\.md$/i, ''));
    setRenamingPath(path);
  };

  const cancelRename = () => {
    skipRenameBlurRef.current = true;
    setRenamingPath(null);
  };

  const commitRename = (path: string) => {
    if (skipRenameBlurRef.current || renameHandledRef.current) {
      return;
    }
    renameHandledRef.current = true;
    const nextName = renameDraft.trim();
    setRenamingPath(null);
    if (!nextName) return;
    const validationError = validateNoteSegmentName(renameDraft);
    if (validationError) {
      messageApi.warning(validationError);
      return;
    }
    const node = findNodeInTree(treeData, path);
    const isDirectory = Boolean(node && !node.isLeaf);
    const targetName = isDirectory ? nextName : normalizeNoteFileName(nextName);
    const nextPath = joinPath(getDirname(path), targetName);
    const commitResult = runPathOp([path, nextPath], () => onRenameCommit?.(path, nextName));
    if (commitResult === false) return;
    if (!isDirectory) return;
    if (commitResult && typeof (commitResult as Promise<unknown>).then === 'function') {
      void (commitResult as Promise<boolean | void>).then((resolved) => {
        if (resolved !== false) {
          setCollapsed((previous) => rewriteCollapsedPrefix(previous, path, nextPath));
        }
      });
    } else {
      setCollapsed((previous) => rewriteCollapsedPrefix(previous, path, nextPath));
    }
  };

  const rejectMove = (reason: string) => {
    if (onInvalidMove) onInvalidMove(reason);
    else messageApi.warning(reason);
  };

  const handleMenuClick = (key: string, path: string, isDirectory: boolean) => {
    if (key === 'rename') {
      startRename(path, isDirectory);
      return;
    }
    if (key.startsWith('move:')) {
      const targetFolder = key.slice('move:'.length);
      handleDropTo(targetFolder, path);
      return;
    }
    if (key === 'delete') {
      for (const active of inFlightOpsRef.current) {
        if (isSamePath(path, active) || isDescendantPath(path, active) || isDescendantPath(active, path)) {
          return;
        }
      }
      onDelete(path);
    }
    if (key === 'reveal') {
      void (async () => {
        try {
          const res = await getNotesAPI().reveal(path);
          if (!res.success) messageApi.error(res.error || '打开失败');
        } catch {
          messageApi.error('打开失败');
        }
      })();
    }
    if (key === 'new-file-here' && isDirectory) onCreateInFolder?.(path, 'file');
    if (key === 'new-folder-here' && isDirectory) onCreateInFolder?.(path, 'directory');
  };

  const formatMoveTargetLabel = (targetPath: string): string => {
    if (rootPath && isDescendantPath(targetPath, rootPath)) {
      const separator = getPathSeparator(targetPath || rootPath);
      const normalizedRoot = rootPath.replace(/[\\/]+/g, separator).replace(/[\\/]+$/, '');
      const normalizedTarget = targetPath.replace(/[\\/]+/g, separator);
      const relative = normalizedTarget.slice(normalizedRoot.length + 1);
      const segments = relative.split(/[\\/]+/).filter(Boolean);
      if (segments.length > 0) {
        return segments.join(' / ');
      }
    }
    return getBasename(targetPath);
  };

  const buildMenu = (path: string, isDirectory: boolean): MenuProps => {
    const moveTargets = [
      ...(rootPath && canMovePath(path, rootPath)
        ? [{ key: `move:${rootPath}`, label: '主文件夹' }]
        : []),
      ...directoryPaths
        .filter((target) => canMovePath(path, target))
        .map((target) => ({
          key: `move:${target}`,
          label: formatMoveTargetLabel(target),
        })),
    ];
    return {
      items: [
        ...(isDirectory
          ? [
              { key: 'new-file-here', label: '在此文件夹中新建笔记', icon: <FigmaIcon name="file-text" size={14} /> },
              { key: 'new-folder-here', label: '在此文件夹中新建文件夹', icon: <FigmaIcon name="folder" size={14} /> },
              { type: 'divider' as const },
            ]
          : []),
        { key: 'rename', label: '重命名', icon: <FigmaIcon name="edit" size={14} /> },
        {
          key: 'move',
          label: '移动到',
          icon: <FigmaIcon name="folder" size={14} />,
          disabled: moveTargets.length === 0,
          children: moveTargets,
        },
        { key: 'reveal', label: '在资源管理器打开', icon: <FigmaIcon name="folder-open" size={14} /> },
        { type: 'divider' as const },
        { key: 'delete', label: '删除', danger: true, icon: <FigmaIcon name="trash" size={14} /> },
      ],
      onClick: ({ key }) => handleMenuClick(key, path, isDirectory),
    };
  };

  const performMove = (source: string, targetFolder: string) => {
    if (readOnly) return;
    if (!canMovePath(source, targetFolder)) {
      rejectMove('不能移动到当前位置或其子目录');
      return;
    }
    const nextPath = joinPath(targetFolder, getBasename(source));
    if (isSamePath(source, nextPath)) return;
    const node = findNodeInTree(treeData, source);
    const isDirectory = Boolean(node && !node.isLeaf);
    const moveResult = runPathOp([source, nextPath], () => onMove(source, nextPath));
    if (moveResult === false) return;
    if (!isDirectory) return;
    if (moveResult && typeof (moveResult as Promise<unknown>).then === 'function') {
      void (moveResult as Promise<boolean | void>).then((resolved) => {
        if (resolved !== false) {
          setCollapsed((previous) => rewriteCollapsedPrefix(previous, source, nextPath));
        }
      });
    } else {
      setCollapsed((previous) => rewriteCollapsedPrefix(previous, source, nextPath));
    }
  };

  const clearDragState = () => {
    setDropTarget(null);
    setDraggingPath(null);
    dragSourceRef.current = null;
    onDragSourceChange?.(null);
  };

  const handleDrop = (targetFolder: string, event: React.DragEvent) => {
    const source = dragSourceRef.current || event.dataTransfer?.getData(INTERNAL_DRAG_MIME) || null;
    if (!source && event.dataTransfer?.files?.length) {
      setDropTarget(null);
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    clearDragState();
    if (!source) return;
    performMove(source, targetFolder);
  };

  const handleDropTo = (targetFolder: string, source: string) => {
    if (!isSamePath(source, targetFolder)) performMove(source, targetFolder);
    else rejectMove('不能移动到当前位置或其子目录');
  };

  const toggleFolder = (path: string) => {
    const currentlyCollapsed = Array.from(collapsed).some((entry) => isSamePath(entry, path));
    const willCollapse = !currentlyCollapsed;
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (currentlyCollapsed) {
        Array.from(next).forEach((entry) => {
          if (isSamePath(entry, path)) next.delete(entry);
        });
      } else {
        next.add(path);
      }
      return next;
    });
    onFolderCollapseChange?.(path, willCollapse);
  };

  const renderNode = (node: FileNode): React.ReactNode => {
    const isDirectory = !node.isLeaf;
    const isCollapsed = !expandAll && Array.from(collapsed).some((entry) => isSamePath(entry, node.key));
    const isActive = Boolean(activeFile && isSamePath(node.key, activeFile));
    const isStarred = normalizedStarredPaths.has(normalizePathKey(node.key));
    const nodeMood = normalizedMoodByPath.get(normalizePathKey(node.key));
    const isRenaming = Boolean(renamingPath && isSamePath(renamingPath, node.key));
    const isDragging = Boolean(draggingPath && isSamePath(draggingPath, node.key));
    const isDropTarget = Boolean(dropTarget && isSamePath(dropTarget, node.key));

    if (isDirectory) {
      return (
        <div
          className="notes-tree-node"
          key={node.key}
          data-folder-path={node.key}
          role="treeitem"
          aria-expanded={!isCollapsed}
        >
          <Dropdown
            menu={readOnly ? undefined : buildMenu(node.key, true)}
            trigger={readOnly ? [] : ['contextMenu']}
            classNames={{ root: paperFloatingPanelClassNames.dropdown }}
          >
            <div
              className={`notes-folder-row${isDropTarget ? ' is-drop-target' : ''}${isRenaming ? ' is-renaming' : ''}${isDragging ? ' is-dragging' : ''}`}
              draggable={!readOnly && !isRenaming}
              onDragStart={(event) => {
                if (readOnly || isRenaming) return;
                dragSourceRef.current = node.key;
                setDraggingPath(node.key);
                onDragSourceChange?.(node.key);
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData('text/plain', node.key);
                event.dataTransfer.setData(INTERNAL_DRAG_MIME, node.key);
              }}
              onDragEnd={() => {
                clearDragState();
              }}
              onDragOver={(event) => {
                if (readOnly) return;
                const source = dragSourceRef.current;
                const hasInternalDrag = Boolean(
                  source || event.dataTransfer?.types?.includes(INTERNAL_DRAG_MIME),
                );
                if (!hasInternalDrag) return;
                event.preventDefault();
                event.stopPropagation();
                if (source && !canMovePath(source, node.key)) {
                  event.dataTransfer.dropEffect = 'none';
                  setDropTarget((current) => (current && isSamePath(current, node.key) ? null : current));
                  return;
                }
                event.dataTransfer.dropEffect = 'move';
                setDropTarget(node.key);
              }}
              onDragLeave={(event) => {
                if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
                setDropTarget((current) => (current && isSamePath(current, node.key) ? null : current));
              }}
              onDrop={(event) => handleDrop(node.key, event)}
              onContextMenu={(event) => event.stopPropagation()}
            >
              {isRenaming ? (
                <div className="notes-folder-toggle">
                  <FigmaIcon name="chevron-down" size={12} className="notes-folder-chevron" />
                  <FigmaIcon name={isCollapsed ? 'folder' : 'folder-open'} size={15} className="notes-folder-icon" />
                  <input
                    className="notes-inline-rename-input"
                    autoFocus
                    value={renameDraft}
                    aria-label="重命名文件夹"
                    onChange={(event) => setRenameDraft(event.target.value)}
                    onBlur={() => commitRename(node.key)}
                    onKeyDown={(event) => {
                      if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        commitRename(node.key);
                      }
                      if (event.key === 'Escape') {
                        event.preventDefault();
                        event.stopPropagation();
                        cancelRename();
                      }
                    }}
                  />
                </div>
              ) : (
                <button
                  type="button"
                  className="notes-folder-toggle"
                  aria-expanded={!isCollapsed}
                  title={node.key}
                  onClick={() => toggleFolder(node.key)}
                >
                  <FigmaIcon name="chevron-down" size={12} className="notes-folder-chevron" />
                  <FigmaIcon name={isCollapsed ? 'folder' : 'folder-open'} size={15} className="notes-folder-icon" />
                  <span className="notes-folder-toggle__name">{node.title}</span>
                </button>
              )}
              {!readOnly ? (
                <div className="notes-folder-actions">
                  <button
                    type="button"
                    className="notes-folder-act"
                    aria-label={`在${node.title}新建笔记`}
                    title="在此目录新建笔记"
                    onClick={(event) => {
                      event.stopPropagation();
                      onCreateInFolder?.(node.key, 'file');
                    }}
                  >
                    <FigmaIcon name="plus" size={12} />
                  </button>
                  <Dropdown
                    menu={buildMenu(node.key, true)}
                    trigger={['click']}
                    placement="bottomRight"
                    classNames={{ root: paperFloatingPanelClassNames.dropdown }}
                  >
                    <button
                      type="button"
                      className="notes-folder-act"
                      aria-label={`管理文件夹${node.title}`}
                      aria-haspopup="menu"
                      title="更多操作"
                      onClick={(event) => event.stopPropagation()}
                    >
                      <FigmaIcon name="more" size={12} />
                    </button>
                  </Dropdown>
                </div>
              ) : null}
            </div>
          </Dropdown>
          {!isCollapsed ? (
            <div className="notes-tree-children" role="group">
              {node.children?.map(renderNode)}
              {!node.children?.length ? <div className="notes-tree-empty-folder">空文件夹</div> : null}
            </div>
          ) : null}
        </div>
      );
    }

    return (
      <Dropdown
        key={node.key}
        menu={readOnly ? undefined : buildMenu(node.key, false)}
        trigger={readOnly ? [] : ['contextMenu']}
        classNames={{ root: paperFloatingPanelClassNames.dropdown }}
      >
        <div
          className={`notes-doc-row${isActive ? ' is-selected' : ''}${isRenaming ? ' is-renaming' : ''}${isDragging ? ' is-dragging' : ''}`}
          role="treeitem"
          aria-selected={isActive}
          draggable={!readOnly && !isRenaming}
          onDragStart={(event) => {
            if (readOnly || isRenaming) return;
            dragSourceRef.current = node.key;
            setDraggingPath(node.key);
            onDragSourceChange?.(node.key);
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('text/plain', node.key);
            event.dataTransfer.setData(INTERNAL_DRAG_MIME, node.key);
          }}
          onDragEnd={() => {
            clearDragState();
          }}
          onContextMenu={(event) => event.stopPropagation()}
        >
          {isRenaming ? (
            <div className="notes-doc-item">
              <FigmaIcon name="file-text" size={15} className="notes-doc-icon" />
              <input
                className="notes-inline-rename-input"
                autoFocus
                value={renameDraft}
                aria-label="重命名笔记"
                onChange={(event) => setRenameDraft(event.target.value)}
                onBlur={() => commitRename(node.key)}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    commitRename(node.key);
                  }
                  if (event.key === 'Escape') {
                    event.preventDefault();
                    event.stopPropagation();
                    cancelRename();
                  }
                }}
              />
            </div>
          ) : (
            <button
              type="button"
              className="notes-doc-item"
              aria-current={isActive ? 'true' : 'false'}
              title={node.title}
              onClick={() => onSelect(node.key)}
            >
              <FigmaIcon name="file-text" size={15} className="notes-doc-icon" />
              <span className="notes-doc-item__title">{node.title.replace(/\.md$/i, '')}</span>
              {nodeMood ? (
                <span
                  className="notes-journal-mood-inline"
                  title={`心情：${nodeMood}`}
                  aria-label={`心情：${nodeMood}`}
                >
                  <i
                    className="notes-mood-dot"
                    data-mood={nodeMood}
                    style={{ background: getJournalMoodColor(nodeMood) }}
                    aria-hidden="true"
                  />
                  <span>{nodeMood}</span>
                </span>
              ) : null}
              {isStarred ? <span className="notes-doc-star-dot" aria-label="已收藏">★</span> : null}
            </button>
          )}
          {!readOnly ? (
            <Dropdown
              menu={buildMenu(node.key, false)}
              trigger={['click']}
              placement="bottomRight"
              classNames={{ root: paperFloatingPanelClassNames.dropdown }}
            >
              <button
                type="button"
                className="notes-doc-more"
                aria-label="更多操作"
                aria-haspopup="menu"
                title="更多操作"
                onClick={(event) => event.stopPropagation()}
              >
                <FigmaIcon name="more" size={14} />
              </button>
            </Dropdown>
          ) : null}
        </div>
      </Dropdown>
    );
  };

  return (
    <div
      className={`notes-tree-root${rootPath && dropTarget && isSamePath(dropTarget, rootPath) ? ' is-root-drop-target' : ''}`}
      role="tree"
      aria-label="笔记文件夹目录"
      data-known-paths={allPaths.length}
      onDragOver={(event) => {
        if (readOnly || !rootPath) return;
        const source = dragSourceRef.current;
        const hasInternalDrag = Boolean(
          source || event.dataTransfer?.types?.includes(INTERNAL_DRAG_MIME),
        );
        if (!hasInternalDrag) return;
        event.preventDefault();
        event.stopPropagation();
        if (source && !canMovePath(source, rootPath)) {
          event.dataTransfer.dropEffect = 'none';
          setDropTarget((current) => (current && isSamePath(current, rootPath) ? null : current));
          return;
        }
        event.dataTransfer.dropEffect = 'move';
        setDropTarget(rootPath);
      }}
      onDragLeave={(event) => {
        if (!rootPath || event.currentTarget.contains(event.relatedTarget as Node | null)) return;
        setDropTarget((current) => (current && isSamePath(current, rootPath) ? null : current));
      }}
      onDrop={(event) => {
        if (readOnly || !rootPath) return;
        handleDrop(rootPath, event);
      }}
    >
      {treeData.map(renderNode)}
    </div>
  );
};

export default PrototypeFileTree;
