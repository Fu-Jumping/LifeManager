import React, { useMemo, useRef, useState } from 'react';
import { Dropdown, message } from 'antd';
import type { MenuProps } from 'antd';
import { FigmaIcon } from '../../../../components/design-system';
import { paperFloatingPanelClassNames } from '../../../../components/paper';
import type { FileNode } from '../../../../global';
import { getNotesAPI } from '../../../../services/notes';
import { getJournalMoodColor } from '../../../JournalLibrary/journalMoods';
import {
  canMovePath,
  getBasename,
  isSamePath,
  joinPath,
} from '../../utils/path';

type PrototypeFileTreeProps = {
  treeData: FileNode[];
  rootPath?: string;
  activeFile: string | null;
  onSelect: (path: string) => void;
  onRename: (path: string) => void;
  onRenameCommit?: (path: string, nextName: string) => void;
  onDelete: (path: string) => void;
  onMove: (source: string, target: string) => void;
  onCreateInFolder?: (folderPath: string, type: 'file' | 'directory') => void;
  onInvalidMove?: (reason: string) => void;
  readOnly?: boolean;
  starredPaths?: Set<string>;
  moodByPath?: Record<string, string>;
};

const collectPaths = (nodes: FileNode[]): string[] => nodes.flatMap((node) => (
  node.children?.length ? [node.key, ...collectPaths(node.children)] : [node.key]
));

const collectDirectoryPaths = (nodes: FileNode[]): string[] => nodes.flatMap((node) => (
  node.isLeaf ? [] : [node.key, ...collectDirectoryPaths(node.children ?? [])]
));

const PrototypeFileTree: React.FC<PrototypeFileTreeProps> = ({
  treeData,
  rootPath,
  activeFile,
  onSelect,
  onRename,
  onRenameCommit,
  onDelete,
  onMove,
  onCreateInFolder,
  onInvalidMove,
  readOnly = false,
  starredPaths,
  moodByPath,
}) => {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const dragSourceRef = useRef<string | null>(null);

  const allPaths = useMemo(() => collectPaths(treeData), [treeData]);
  const directoryPaths = useMemo(() => collectDirectoryPaths(treeData), [treeData]);

  const startRename = (path: string) => {
    setRenameDraft(getBasename(path).replace(/\.md$/i, ''));
    setRenamingPath(path);
  };

  const commitRename = (path: string) => {
    const nextName = renameDraft.trim();
    setRenamingPath(null);
    if (nextName) onRenameCommit?.(path, nextName);
  };

  const rejectMove = (reason: string) => {
    if (onInvalidMove) onInvalidMove(reason);
    else message.warning(reason);
  };

  const handleMenuClick = (key: string, path: string, isDirectory: boolean) => {
    if (key === 'rename') {
      startRename(path);
      return;
    }
    if (key.startsWith('move:')) {
      const targetFolder = key.slice('move:'.length);
      handleDropTo(targetFolder, path);
      return;
    }
    if (key === 'delete') onDelete(path);
    if (key === 'reveal') {
      void (async () => {
        const res = await getNotesAPI().reveal(path);
        if (!res.success) message.error('打开失败');
      })();
    }
    if (key === 'new-file-here' && isDirectory) onCreateInFolder?.(path, 'file');
    if (key === 'new-folder-here' && isDirectory) onCreateInFolder?.(path, 'directory');
  };

  const buildMenu = (path: string, isDirectory: boolean): MenuProps => {
    const moveTargets = [
      ...(rootPath && canMovePath(path, rootPath)
        ? [{ key: `move:${rootPath}`, label: '根目录' }]
        : []),
      ...directoryPaths
        .filter((target) => canMovePath(path, target))
        .map((target) => ({
          key: `move:${target}`,
          label: getBasename(target),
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
    onMove(source, nextPath);
  };

  const handleDrop = (targetFolder: string, event: React.DragEvent) => {
    event.preventDefault();
    setDropTarget(null);
    const source = dragSourceRef.current;
    dragSourceRef.current = null;
    if (!source) return;
    performMove(source, targetFolder);
  };

  const handleDropTo = (targetFolder: string, source: string) => {
    if (!isSamePath(source, targetFolder)) performMove(source, targetFolder);
    else rejectMove('不能移动到当前位置或其子目录');
  };

  const toggleFolder = (path: string) => {
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const renderNode = (node: FileNode): React.ReactNode => {
    const isDirectory = !node.isLeaf;
    const isCollapsed = collapsed.has(node.key);
    const isActive = node.key === activeFile;
    const isStarred = starredPaths?.has(node.key);

    if (isDirectory) {
      return (
        <div className="notes-tree-node" key={node.key} data-folder-path={node.key}>
          <Dropdown
            menu={readOnly ? undefined : buildMenu(node.key, true)}
            trigger={readOnly ? [] : ['contextMenu']}
            classNames={{ root: paperFloatingPanelClassNames.dropdown }}
          >
            <div
              className={`notes-folder-row${dropTarget === node.key ? ' is-drop-target' : ''}`}
              draggable={!readOnly}
              onDragStart={(event) => {
                if (readOnly) return;
                dragSourceRef.current = node.key;
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData('text/plain', node.key);
              }}
              onDragOver={(event) => {
                if (readOnly) return;
                event.preventDefault();
                setDropTarget(node.key);
              }}
              onDragLeave={(event) => {
                if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
                setDropTarget((current) => (current === node.key ? null : current));
              }}
              onDrop={(event) => handleDrop(node.key, event)}
              onContextMenu={(event) => event.stopPropagation()}
            >
              {renamingPath === node.key ? (
                <div className="notes-folder-toggle">
                  <FigmaIcon name={isCollapsed ? 'chevron-right' : 'chevron-down'} size={12} className="notes-folder-chevron" />
                  <FigmaIcon name={isCollapsed ? 'folder' : 'folder-open'} size={15} className="notes-folder-icon" />
                  <input
                    className="notes-inline-rename-input"
                    autoFocus
                    value={renameDraft}
                    aria-label="重命名文件夹"
                    onChange={(event) => setRenameDraft(event.target.value)}
                    onBlur={() => commitRename(node.key)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        commitRename(node.key);
                      }
                      if (event.key === 'Escape') {
                        event.preventDefault();
                        setRenamingPath(null);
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
                  <FigmaIcon name={isCollapsed ? 'chevron-right' : 'chevron-down'} size={12} className="notes-folder-chevron" />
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
            <div className="notes-tree-children">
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
          className={`notes-doc-row${isActive ? ' is-selected' : ''}`}
          draggable={!readOnly}
          onDragStart={(event) => {
            if (readOnly) return;
            dragSourceRef.current = node.key;
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('text/plain', node.key);
          }}
          onContextMenu={(event) => event.stopPropagation()}
        >
          {renamingPath === node.key ? (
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
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    commitRename(node.key);
                  }
                  if (event.key === 'Escape') {
                    event.preventDefault();
                    setRenamingPath(null);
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
              {moodByPath?.[node.key] ? (
                <span
                  className="notes-journal-mood-inline"
                  title={`心情：${moodByPath[node.key]}`}
                  aria-label={`心情：${moodByPath[node.key]}`}
                >
                  <i
                    className="notes-mood-dot"
                    style={{ background: getJournalMoodColor(moodByPath[node.key]) }}
                    aria-hidden="true"
                  />
                  <span>{moodByPath[node.key]}</span>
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
    <div className="notes-tree-root" role="tree" aria-label="笔记文件夹目录" data-known-paths={allPaths.length}>
      {treeData.map(renderNode)}
    </div>
  );
};

export default PrototypeFileTree;
