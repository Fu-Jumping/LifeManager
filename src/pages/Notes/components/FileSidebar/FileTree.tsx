import React, { useMemo, useState } from 'react';
import { Dropdown, Tree, message } from 'antd';
import type { MenuProps, TreeProps } from 'antd';
import type { DataNode } from 'antd/es/tree';
import { ChevronDown, ChevronRight, File as FileIcon, FileText, Folder, MoreHorizontal } from 'lucide-react';
import type { FileNode } from '../../../../global';
import { getNotesAPI } from '../../../../services/notes';
import { greenhouseModalFloatingPanelClassNames } from '../../../../components/greenhouse-modal';
import {
  canMovePath,
  getBasename,
  getParentPathForDrop,
  isSamePath,
  joinPath,
} from '../../utils/path';

interface FileTreeProps {
  treeData: FileNode[];
  activeFile: string | null;
  onSelect: (path: string) => void;
  onRename: (path: string) => void;
  onDelete: (path: string) => void;
  onMove: (source: string, target: string) => void;
  onCreateInFolder?: (folderPath: string, type: 'file' | 'directory') => void;
  expandedKeys?: React.Key[];
  onExpandedKeysChange?: (keys: React.Key[]) => void;
  onInvalidMove?: (reason: string) => void;
  readOnly?: boolean;
}

const convertToAntData = (nodes: FileNode[], dragOverFolderKey: string | null): DataNode[] => {
  return nodes.map((node) => ({
    key: node.key,
    title: node.title,
    isLeaf: node.isLeaf,
    className: !node.isLeaf && dragOverFolderKey === node.key ? 'notes-drop-folder-node' : undefined,
    children: node.children ? convertToAntData(node.children, dragOverFolderKey) : undefined,
  }));
};

const FileTree: React.FC<FileTreeProps> = ({
  treeData,
  activeFile,
  onSelect,
  onRename,
  onDelete,
  onMove,
  onCreateInFolder,
  expandedKeys,
  onExpandedKeysChange,
  onInvalidMove,
  readOnly = false,
}) => {
  const [dragOverFolderKey, setDragOverFolderKey] = useState<string | null>(null);
  const antData = useMemo(() => convertToAntData(treeData, dragOverFolderKey), [treeData, dragOverFolderKey]);
  const [internalExpandedKeys, setInternalExpandedKeys] = useState<React.Key[]>([]);

  const mergedExpandedKeys = expandedKeys ?? internalExpandedKeys;

  const setExpandedKeys = (keys: React.Key[]) => {
    if (onExpandedKeysChange) {
      onExpandedKeysChange(keys);
      return;
    }

    if (expandedKeys === undefined) {
      setInternalExpandedKeys(keys);
    }
  };

  const rejectMove = (reason: string) => {
    if (onInvalidMove) {
      onInvalidMove(reason);
      return;
    }

    message.warning(reason);
  };

  const onDrop: TreeProps['onDrop'] = (info) => {
    const dropKey = info.node.key as string;
    const dragKey = info.dragNode.key as string;
    const isTargetDirectory = !info.node.isLeaf;
    const targetParentPath = getParentPathForDrop(dropKey, isTargetDirectory, info.dropToGap);

    if (!targetParentPath) {
      rejectMove('不能拖拽到文件节点');
      setDragOverFolderKey(null);
      return;
    }

    if (!canMovePath(dragKey, targetParentPath)) {
      rejectMove('不能移动到当前位置或其子目录');
      setDragOverFolderKey(null);
      return;
    }

    const newFullPath = joinPath(targetParentPath, getBasename(dragKey));
    if (isSamePath(dragKey, newFullPath)) {
      setDragOverFolderKey(null);
      return;
    }

    onMove(dragKey, newFullPath);
    setDragOverFolderKey(null);
  };

  const handleMenuClick = (key: string, path: string) => {
    if (key === 'rename') onRename(path);
    if (key === 'delete') onDelete(path);
    if (key === 'reveal') {
      void (async () => {
        const res = await getNotesAPI().reveal(path);
        if (!res.success) {
          message.error('打开失败');
        }
      })();
    }
    if (key === 'new-file-here') onCreateInFolder?.(path, 'file');
    if (key === 'new-folder-here') onCreateInFolder?.(path, 'directory');
  };

  const getContextMenu = (path: string, isDirectory: boolean): MenuProps => ({
    items: [
      ...(isDirectory
        ? [
            {
              key: 'new-file-here',
              label: '在此文件夹中新建笔记',
              icon: <FileText size={14} strokeWidth={1.6} />,
            },
            {
              key: 'new-folder-here',
              label: '在此文件夹中新建文件夹',
              icon: <Folder size={14} strokeWidth={1.6} />,
            },
            { type: 'divider' as const },
          ]
        : []),
      { key: 'rename', label: '重命名', icon: <FileIcon size={14} strokeWidth={1.6} /> },
      { key: 'reveal', label: '在资源管理器打开', icon: <Folder size={14} strokeWidth={1.6} /> },
      { type: 'divider' as const },
      { key: 'delete', label: '删除', danger: true, icon: <MoreHorizontal size={14} strokeWidth={1.6} /> },
    ],
    onClick: ({ key }) => handleMenuClick(key, path),
  });

  const isSwitcherInteraction = (target: EventTarget | null) => {
    if (!(target instanceof Element)) return false;
    return Boolean(target.closest('.ant-tree-switcher'));
  };

  return (
    <div className="file-tree-container">
      <Tree
        treeData={antData}
        selectedKeys={activeFile ? [activeFile] : []}
        expandedKeys={mergedExpandedKeys}
        onExpand={(keys) => setExpandedKeys(keys)}
        onSelect={(keys, info) => {
          const nativeEvent = info.nativeEvent as MouseEvent | undefined;
          if (nativeEvent && nativeEvent.button !== 0) return;
          if (nativeEvent && isSwitcherInteraction(nativeEvent.target)) return;
          if (keys.length === 0) return;

          if (info.node.isLeaf) {
            onSelect(keys[0] as string);
            return;
          }

          const key = info.node.key as React.Key;
          setExpandedKeys(
            mergedExpandedKeys.includes(key)
              ? mergedExpandedKeys.filter((entry) => entry !== key)
              : [...mergedExpandedKeys, key],
          );
        }}
        draggable={readOnly ? false : { icon: false }}
        blockNode
        onDrop={readOnly ? undefined : onDrop}
        onDragEnter={readOnly ? undefined : ((info) => {
          const key = info.node.key as string;
          setDragOverFolderKey(info.node.isLeaf ? null : key);
        })}
        onDragLeave={readOnly ? undefined : (() => setDragOverFolderKey(null))}
        onDragEnd={readOnly ? undefined : (() => setDragOverFolderKey(null))}
        showLine={false}
        switcherIcon={({ expanded }) => (
          <span className="notes-tree-switcher-shell">
            <span className="notes-tree-switcher-icon">
              <span className="notes-tree-switcher-glyph">
                {expanded ? (
                  <ChevronDown size={12} strokeWidth={1.6} color="var(--color-text-tertiary)" />
                ) : (
                  <ChevronRight size={12} strokeWidth={1.6} color="var(--color-text-tertiary)" />
                )}
              </span>
            </span>
          </span>
        )}
        titleRender={(node) => {
          const nodeKey = node.key as string;
          const isDirectory = !node.isLeaf;

          if (readOnly) {
            return (
              <div className="notes-tree-node-row">
                <span className="notes-tree-node-icon" aria-hidden="true">
                  {isDirectory ? (
                    <Folder size={16} strokeWidth={1.6} color="currentColor" />
                  ) : (
                    <FileText size={16} strokeWidth={1.6} color="currentColor" />
                  )}
                </span>
                <span className="notes-tree-node-label">{node.title as React.ReactNode}</span>
              </div>
            );
          }

          return (
            <Dropdown
              menu={getContextMenu(nodeKey, isDirectory)}
              trigger={['contextMenu']}
              classNames={{ root: greenhouseModalFloatingPanelClassNames.dropdown }}
            >
              <div
                onMouseDown={(event) => {
                  if (event.button !== 0) {
                    event.preventDefault();
                    event.stopPropagation();
                  }
                }}
                onDragEnter={(event) => {
                  event.stopPropagation();
                  setDragOverFolderKey(isDirectory ? nodeKey : null);
                }}
                onDragOver={(event) => {
                  if (isDirectory) {
                    event.preventDefault();
                  }
                }}
                onDragLeave={(event) => {
                  event.stopPropagation();
                  if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                    setDragOverFolderKey(null);
                  }
                }}
                onContextMenu={(event) => event.stopPropagation()}
                className="notes-tree-node-row"
              >
                <span className="notes-tree-node-icon" aria-hidden="true">
                  {isDirectory ? (
                    <Folder size={16} strokeWidth={1.6} color="currentColor" />
                  ) : (
                    <FileText size={16} strokeWidth={1.6} color="currentColor" />
                  )}
                </span>
                <span className="notes-tree-node-label">{node.title as React.ReactNode}</span>
                <span className="notes-tree-action-slot">
                  <Dropdown
                    menu={getContextMenu(nodeKey, isDirectory)}
                    trigger={['click']}
                    placement="bottomRight"
                    classNames={{ root: greenhouseModalFloatingPanelClassNames.dropdown }}
                  >
                    <button
                      type="button"
                      aria-label={`更多操作 ${String(node.title)}`}
                      className="notes-tree-action-btn notes-more-btn"
                      onClick={(event) => event.stopPropagation()}
                      onKeyDown={(event) => event.stopPropagation()}
                    >
                      <MoreHorizontal size={16} strokeWidth={1.6} color="currentColor" />
                    </button>
                  </Dropdown>
                </span>
              </div>
            </Dropdown>
          );
        }}
      />
    </div>
  );
};

export default FileTree;
