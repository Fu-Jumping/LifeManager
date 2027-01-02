import React, { useEffect, useMemo, useRef, useState } from 'react';
import { App, Dropdown, message } from 'antd';
import type { MenuProps } from 'antd';
import { FigmaIcon } from '../../../../components/design-system';
import { paperFloatingPanelClassNames } from '../../../../components/paper';
import type { FileNode } from '../../../../global';
import { getNotesAPI } from '../../../../services/notes';
import { getJournalMoodColor, JOURNAL_MOODS, type JournalMood } from '../../../JournalLibrary/journalMoods';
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

export type JournalTreeTemplateOption = {
  id: string;
  name: string;
  isDefault?: boolean;
};

export type JournalTreeMenuHandlers = {
  onApplyTemplate: (path: string, templateId?: string) => void;
  onManageTemplates?: (path: string) => void;
  templateOptions?: JournalTreeTemplateOption[];
  onSelectMood: (path: string, mood: JournalMood) => void;
  onCopyMarkdown: (path: string) => void;
  onExportMarkdown: (path: string) => void;
  onReveal?: (path: string) => void;
};

type PrototypeFileTreeProps = {
  treeData: FileNode[];
  rootPath?: string;
  activeFile: string | null;
  onSelect: (path: string) => void;
  onRenameCommit?: (path: string, nextName: string) => void | boolean | Promise<void | boolean>;
  onDelete: (path: string) => void;
  onMove: (source: string, target: string) => void | boolean | Promise<void | boolean>;
  onCreateInFolder?: (folderPath: string, type: 'file' | 'directory') => void;
  onInlineCreateInFolder?: (
    folderPath: string,
    rawName: string,
    type: 'file' | 'directory',
  ) => void | boolean | Promise<void | boolean>;
  onToggleStar?: (path: string) => void;
  onDuplicate?: (path: string) => void;
  onExportMarkdown?: (path: string) => void;
  expandAllSignal?: number;
  collapseAllSignal?: number;
  journalMenuHandlers?: JournalTreeMenuHandlers;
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
      next.add(normalizePathKey(rewritePathPrefix(entry, oldPrefix, newPrefix)));
      changed = true;
    } else {
      next.add(normalizePathKey(entry));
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

const collectBranchDirectoryPaths = (nodes: FileNode[], folderPath: string): string[] => {
  const target = findNodeInTree(nodes, folderPath);
  if (!target || target.isLeaf) return [folderPath];
  return collectDirectoryPaths([target]);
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
  onInlineCreateInFolder,
  onToggleStar,
  onDuplicate,
  onExportMarkdown,
  expandAllSignal,
  collapseAllSignal,
  journalMenuHandlers,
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
  const [inlineCreateState, setInlineCreateState] = useState<{
    folderPath: string;
    type: 'file' | 'directory';
  } | null>(null);
  const [inlineCreateDraft, setInlineCreateDraft] = useState('');
  const focusedNodePathRef = useRef<string | null>(null);
  const inlineCreateHandledRef = useRef(false);
  const skipInlineCreateBlurRef = useRef(false);
  const prevExpandAllSignalRef = useRef(expandAllSignal ?? 0);
  const prevCollapseAllSignalRef = useRef(collapseAllSignal ?? 0);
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

  useEffect(() => {
    const nextSignal = expandAllSignal ?? 0;
    if (nextSignal !== prevExpandAllSignalRef.current) {
      prevExpandAllSignalRef.current = nextSignal;
      setCollapsed(new Set());
      directoryPaths.forEach((dirPath) => onFolderCollapseChange?.(dirPath, false));
    }
  }, [directoryPaths, expandAllSignal, onFolderCollapseChange]);

  useEffect(() => {
    const nextSignal = collapseAllSignal ?? 0;
    if (nextSignal !== prevCollapseAllSignalRef.current) {
      prevCollapseAllSignalRef.current = nextSignal;
      setCollapsed(new Set(directoryPaths.map((p) => normalizePathKey(p))));
      directoryPaths.forEach((dirPath) => onFolderCollapseChange?.(dirPath, true));
    }
  }, [collapseAllSignal, directoryPaths, onFolderCollapseChange]);

  const startInlineCreate = (folderPath: string, type: 'file' | 'directory') => {
    if (!onInlineCreateInFolder) {
      onCreateInFolder?.(folderPath, type);
      return;
    }
    setCollapsed((previous) => removePathsFromCollapsed(previous, [folderPath]));
    onFolderCollapseChange?.(folderPath, false);
    inlineCreateHandledRef.current = false;
    skipInlineCreateBlurRef.current = false;
    setInlineCreateDraft('');
    setInlineCreateState({ folderPath, type });
  };

  const cancelInlineCreate = () => {
    skipInlineCreateBlurRef.current = true;
    inlineCreateHandledRef.current = true;
    setInlineCreateState(null);
    setInlineCreateDraft('');
  };

  const commitInlineCreate = () => {
    if (!inlineCreateState || skipInlineCreateBlurRef.current || inlineCreateHandledRef.current) {
      return;
    }
    const trimmed = inlineCreateDraft.trim();
    const current = inlineCreateState;
    if (!trimmed) {
      setInlineCreateState(null);
      setInlineCreateDraft('');
      return;
    }
    inlineCreateHandledRef.current = true;
    setInlineCreateState(null);
    setInlineCreateDraft('');
    const result = onInlineCreateInFolder?.(current.folderPath, trimmed, current.type);
    if (result && typeof (result as Promise<unknown>).then === 'function') {
      void (result as Promise<boolean | void>).catch(() => undefined);
    }
  };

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
    if (commitResult && typeof (commitResult as Promise<unknown>).then === 'function') {
      void (commitResult as Promise<boolean | void>)
        .then((resolved) => {
          if (isDirectory && resolved !== false) {
            setCollapsed((previous) => rewriteCollapsedPrefix(previous, path, nextPath));
          }
        })
        .catch(() => undefined);
    } else if (isDirectory) {
      setCollapsed((previous) => rewriteCollapsedPrefix(previous, path, nextPath));
    }
  };

  const rejectMove = (reason: string) => {
    if (onInvalidMove) onInvalidMove(reason);
    else messageApi.warning(reason);
  };

  const setBranchCollapsed = (folderPath: string, shouldCollapse: boolean) => {
    const branchPaths = collectBranchDirectoryPaths(treeData, folderPath);
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (shouldCollapse) {
        branchPaths.forEach((p) => {
          if (!Array.from(next).some((existing) => isSamePath(existing, p))) {
            next.add(p);
          }
        });
      } else {
        Array.from(next).forEach((existing) => {
          if (branchPaths.some((p) => isSamePath(existing, p))) {
            next.delete(existing);
          }
        });
      }
      return next;
    });
    branchPaths.forEach((p) => onFolderCollapseChange?.(p, shouldCollapse));
  };

  const isAnyInBranchCollapsed = (folderPath: string): boolean => {
    const branchPaths = collectBranchDirectoryPaths(treeData, folderPath);
    return branchPaths.some((p) => collapsed.has(normalizePathKey(p)));
  };

  const handleMenuClick = (key: string, path: string, isDirectory: boolean) => {
    if (key === 'journal-template' && !isDirectory) {
      journalMenuHandlers?.onApplyTemplate(path);
      return;
    }
    if (key.startsWith('journal-template:') && !isDirectory) {
      const tplId = key.slice('journal-template:'.length);
      journalMenuHandlers?.onApplyTemplate(path, tplId);
      return;
    }
    if (key === 'journal-template-manage' && !isDirectory) {
      journalMenuHandlers?.onManageTemplates?.(path);
      return;
    }
    if (key.startsWith('journal-mood:') && !isDirectory) {
      const mood = key.slice('journal-mood:'.length) as JournalMood;
      journalMenuHandlers?.onSelectMood(path, mood);
      return;
    }
    if (key === 'journal-copy' && !isDirectory) {
      journalMenuHandlers?.onCopyMarkdown(path);
      return;
    }
    if (key === 'journal-export' && !isDirectory) {
      journalMenuHandlers?.onExportMarkdown(path);
      return;
    }
    if (key === 'journal-reveal' || key === 'month-reveal') {
      if (journalMenuHandlers?.onReveal) {
        journalMenuHandlers.onReveal(path);
        return;
      }
    }
    if (key === 'month-toggle' && isDirectory) {
      toggleFolder(path);
      return;
    }
    if (key === 'rename' && !readOnly) {
      startRename(path, isDirectory);
      return;
    }
    if (key === 'toggle-star' && !isDirectory && !readOnly) {
      onToggleStar?.(path);
      return;
    }
    if (key === 'duplicate' && !isDirectory && !readOnly) {
      onDuplicate?.(path);
      return;
    }
    if (key === 'export-md' && !isDirectory && !readOnly) {
      onExportMarkdown?.(path);
      return;
    }
    if (key === 'expand-branch' && isDirectory) {
      setBranchCollapsed(path, false);
      return;
    }
    if (key === 'collapse-branch' && isDirectory) {
      setBranchCollapsed(path, true);
      return;
    }
    if (key.startsWith('move:') && !readOnly) {
      const targetFolder = key.slice('move:'.length);
      handleDropTo(targetFolder, path);
      return;
    }
    if (key === 'delete' && !readOnly) {
      for (const active of inFlightOpsRef.current) {
        if (isSamePath(path, active) || isDescendantPath(path, active) || isDescendantPath(active, path)) {
          return;
        }
      }
      onDelete(path);
    }
    if (key === 'reveal' || key === 'journal-reveal' || key === 'month-reveal') {
      void (async () => {
        try {
          const res = await getNotesAPI().reveal(path);
          if (!res.success) messageApi.error(res.error || '打开失败');
        } catch {
          messageApi.error('打开失败');
        }
      })();
    }
    if (key === 'new-file-here' && isDirectory && !readOnly) startInlineCreate(path, 'file');
    if (key === 'new-folder-here' && isDirectory && !readOnly) startInlineCreate(path, 'directory');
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

  const hasJournalSafeMenu = Boolean(readOnly && journalMenuHandlers);

  const buildJournalMenu = (path: string, isDirectory: boolean): MenuProps => {
    if (isDirectory) {
      const isCollapsedDir = collapsed.has(normalizePathKey(path));
      const baseName = getBasename(path);
      const isMonthFolder = /^\d{4}-\d{2}$/.test(baseName);
      return {
        items: [
          {
            key: 'month-toggle',
            label: isMonthFolder
              ? (isCollapsedDir ? '展开本月' : '收起本月')
              : (isCollapsedDir ? '展开' : '收起'),
            icon: <FigmaIcon name={isCollapsedDir ? 'chevron-down' : 'chevron-right'} size={14} />,
          },
          { key: 'month-reveal', label: '在文件夹中显示', icon: <FigmaIcon name="folder-open" size={14} /> },
        ],
        onClick: ({ key }) => handleMenuClick(key, path, true),
      };
    }

    const currentMood = normalizedMoodByPath.get(normalizePathKey(path));
    const templateOptions = journalMenuHandlers?.templateOptions ?? [];
    const templateMenuItem: NonNullable<MenuProps['items']>[number] = templateOptions.length > 0
      ? {
          key: 'journal-template-sub',
          label: '套用日记模板',
          icon: <FigmaIcon name="file-text" size={14} />,
          children: [
            ...templateOptions.map((tpl) => ({
              key: `journal-template:${tpl.id}`,
              label: tpl.isDefault ? `${tpl.name}（默认）` : tpl.name,
            })),
            ...(journalMenuHandlers?.onManageTemplates
              ? [
                  { type: 'divider' as const },
                  { key: 'journal-template-manage', label: '管理模板库…' },
                ]
              : []),
          ],
        }
      : { key: 'journal-template', label: '套用日记模板', icon: <FigmaIcon name="file-text" size={14} /> };
    return {
      items: [
        templateMenuItem,
        {
          key: 'journal-mood-sub',
          label: '切换心情',
          icon: <FigmaIcon name="smile" size={14} />,
          children: JOURNAL_MOODS.map((mood) => ({
            key: `journal-mood:${mood.key}`,
            label: (
              <span className="notes-mood-option">
                <i className="notes-mood-dot" data-mood={mood.key} style={{ background: mood.color }} aria-hidden="true" />
                <span>{mood.key}</span>
                {currentMood === mood.key ? <FigmaIcon name="check" size={12} className="notes-more-check" /> : null}
              </span>
            ),
          })),
        },
        { key: 'journal-copy', label: '复制全文', icon: <FigmaIcon name="copy" size={14} /> },
        { type: 'divider' as const },
        { key: 'journal-export', label: '导出为 Markdown (.md)', icon: <FigmaIcon name="download" size={14} /> },
        { key: 'journal-reveal', label: '在文件夹中显示', icon: <FigmaIcon name="folder-open" size={14} /> },
      ],
      onClick: ({ key }) => handleMenuClick(key, path, false),
    };
  };

  const buildMenu = (path: string, isDirectory: boolean): MenuProps => {
    if (hasJournalSafeMenu) {
      return buildJournalMenu(path, isDirectory);
    }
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
    const isStarredDoc = !isDirectory && normalizedStarredPaths.has(normalizePathKey(path));
    const anyBranchCollapsed = isDirectory ? isAnyInBranchCollapsed(path) : false;
    return {
      items: [
        ...(isDirectory
          ? [
              { key: 'new-file-here', label: '在此文件夹中新建笔记', icon: <FigmaIcon name="file-text" size={14} /> },
              { key: 'new-folder-here', label: '在此文件夹中新建文件夹', icon: <FigmaIcon name="folder" size={14} /> },
              { type: 'divider' as const },
              { key: 'rename', label: '重命名', extra: 'F2', icon: <FigmaIcon name="edit" size={14} /> },
              {
                key: 'move',
                label: '移动到',
                icon: <FigmaIcon name="folder" size={14} />,
                disabled: moveTargets.length === 0,
                children: moveTargets,
              },
              {
                key: anyBranchCollapsed ? 'expand-branch' : 'collapse-branch',
                label: anyBranchCollapsed ? '展开全部子项' : '折叠全部子项',
                icon: <FigmaIcon name={anyBranchCollapsed ? 'chevron-down' : 'chevron-right'} size={14} />,
              },
              { type: 'divider' as const },
              { key: 'reveal', label: '在资源管理器打开', icon: <FigmaIcon name="folder-open" size={14} /> },
              { type: 'divider' as const },
              { key: 'delete', label: '删除', danger: true, icon: <FigmaIcon name="trash" size={14} /> },
            ]
          : [
              { key: 'rename', label: '重命名', extra: 'F2', icon: <FigmaIcon name="edit" size={14} /> },
              ...(onToggleStar
                ? [{
                    key: 'toggle-star',
                    label: isStarredDoc ? '取消收藏' : '收藏星标',
                    icon: <FigmaIcon name="star" size={14} />,
                  }]
                : []),
              ...(onDuplicate
                ? [{
                    key: 'duplicate',
                    label: '创建副本',
                    icon: <FigmaIcon name="copy" size={14} />,
                  }]
                : []),
              {
                key: 'move',
                label: '移动到',
                icon: <FigmaIcon name="folder" size={14} />,
                disabled: moveTargets.length === 0,
                children: moveTargets,
              },
              { type: 'divider' as const },
              ...(onExportMarkdown
                ? [{
                    key: 'export-md',
                    label: '导出为 Markdown (.md)',
                    icon: <FigmaIcon name="download" size={14} />,
                  }]
                : []),
              { key: 'reveal', label: '在资源管理器打开', icon: <FigmaIcon name="folder-open" size={14} /> },
              { type: 'divider' as const },
              { key: 'delete', label: '删除', danger: true, icon: <FigmaIcon name="trash" size={14} /> },
            ]),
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
    if (moveResult && typeof (moveResult as Promise<unknown>).then === 'function') {
      void (moveResult as Promise<boolean | void>)
        .then((resolved) => {
          if (isDirectory && resolved !== false) {
            setCollapsed((previous) => rewriteCollapsedPrefix(previous, source, nextPath));
          }
        })
        .catch(() => undefined);
    } else if (isDirectory) {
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

  const isCollapsedKey = (targetPath: string): boolean => collapsed.has(normalizePathKey(targetPath));

  const toggleFolder = (path: string) => {
    const key = normalizePathKey(path);
    const currentlyCollapsed = collapsed.has(key);
    const willCollapse = !currentlyCollapsed;
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (currentlyCollapsed) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
    onFolderCollapseChange?.(path, willCollapse);
  };

  const renderNode = (node: FileNode): React.ReactNode => {
    const isDirectory = !node.isLeaf;
    const isCollapsed = !expandAll && isCollapsedKey(node.key);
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
          data-node-path={node.key}
          data-node-type="directory"
          role="treeitem"
          aria-expanded={!isCollapsed}
        >
          <Dropdown
            menu={!readOnly || hasJournalSafeMenu ? buildMenu(node.key, true) : undefined}
            trigger={!readOnly || hasJournalSafeMenu ? ['contextMenu'] : []}
            classNames={{ root: paperFloatingPanelClassNames.dropdown }}
          >
            <div
              className={`notes-folder-row${isDropTarget ? ' is-drop-target' : ''}${isRenaming ? ' is-renaming' : ''}${isDragging ? ' is-dragging' : ''}`}
              draggable={!readOnly && !isRenaming}
              onFocusCapture={() => {
                focusedNodePathRef.current = node.key;
              }}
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
                  data-node-focus="true"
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
                      startInlineCreate(node.key, 'file');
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
              ) : hasJournalSafeMenu ? (
                <div className="notes-folder-actions">
                  <Dropdown
                    menu={buildMenu(node.key, true)}
                    trigger={['click']}
                    placement="bottomRight"
                    classNames={{ root: paperFloatingPanelClassNames.dropdown }}
                  >
                    <button
                      type="button"
                      className="notes-folder-act"
                      aria-label={`管理月份${node.title}`}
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
              {inlineCreateState && isSamePath(inlineCreateState.folderPath, node.key) ? (
                <div className={inlineCreateState.type === 'directory' ? 'notes-folder-row is-creating-folder' : 'notes-doc-row is-creating-doc'}>
                  <div className={inlineCreateState.type === 'directory' ? 'notes-folder-toggle' : 'notes-doc-item'}>
                    <FigmaIcon
                      name={inlineCreateState.type === 'directory' ? 'folder' : 'file-text'}
                      size={15}
                      className={inlineCreateState.type === 'directory' ? 'notes-folder-icon' : 'notes-doc-icon'}
                    />
                    <input
                      className="notes-inline-rename-input"
                      autoFocus
                      value={inlineCreateDraft}
                      placeholder={inlineCreateState.type === 'directory' ? '新文件夹（支持 父类/子类）' : '新笔记名称（支持 路径/名称）'}
                      aria-label={inlineCreateState.type === 'directory' ? '在此目录新建文件夹' : '在此目录新建笔记'}
                      onChange={(event) => setInlineCreateDraft(event.target.value)}
                      onBlur={() => commitInlineCreate()}
                      onKeyDown={(event) => {
                        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          commitInlineCreate();
                        }
                        if (event.key === 'Escape') {
                          event.preventDefault();
                          event.stopPropagation();
                          cancelInlineCreate();
                        }
                      }}
                    />
                  </div>
                </div>
              ) : null}
              {node.children?.map(renderNode)}
              {!node.children?.length && !(inlineCreateState && isSamePath(inlineCreateState.folderPath, node.key))
                ? <div className="notes-tree-empty-folder">无 Markdown 笔记</div>
                : null}
            </div>
          ) : null}
        </div>
      );
    }

    return (
      <Dropdown
        key={node.key}
        menu={!readOnly || hasJournalSafeMenu ? buildMenu(node.key, false) : undefined}
        trigger={!readOnly || hasJournalSafeMenu ? ['contextMenu'] : []}
        classNames={{ root: paperFloatingPanelClassNames.dropdown }}
      >
        <div
          className={`notes-doc-row${isActive ? ' is-selected' : ''}${isRenaming ? ' is-renaming' : ''}${isDragging ? ' is-dragging' : ''}`}
          role="treeitem"
          data-node-path={node.key}
          data-node-type="file"
          aria-selected={isActive}
          draggable={!readOnly && !isRenaming}
          onFocusCapture={() => {
            focusedNodePathRef.current = node.key;
          }}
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
              data-node-focus="true"
              aria-current={isActive ? 'true' : 'false'}
              title={node.title}
              onClick={() => onSelect(node.key)}
            >
              <FigmaIcon name="file-text" size={15} className="notes-doc-icon" />
              <span className="notes-doc-item__title">{node.title.replace(/\.md$/i, '')}</span>
              {nodeMood || isStarred ? (
                <span className="notes-doc-trailing-meta">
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
                </span>
              ) : null}
            </button>
          )}
          {!readOnly || hasJournalSafeMenu ? (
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

  const handleTreeKeyDown: React.KeyboardEventHandler<HTMLDivElement> = (event) => {
    if (renamingPath || event.nativeEvent.isComposing || event.keyCode === 229) return;
    const targetEl = event.target instanceof Element ? event.target : null;
    if (targetEl?.closest('input, textarea, [contenteditable=""], [contenteditable="true"]')) {
      return;
    }

    if (
      event.key === 'ArrowDown'
      || event.key === 'ArrowUp'
      || event.key === 'Home'
      || event.key === 'End'
      || event.key === 'ArrowLeft'
      || event.key === 'ArrowRight'
    ) {
      const treeRoot = event.currentTarget;
      const focusableRows = Array.from(
        treeRoot.querySelectorAll<HTMLElement>('[data-node-path] button[data-node-focus="true"]'),
      ).filter((el) => el.offsetParent !== null);
      if (focusableRows.length > 0) {
        const currentRow = targetEl?.closest<HTMLElement>('[data-node-path] button[data-node-focus="true"]');
        const idx = currentRow ? focusableRows.indexOf(currentRow) : -1;
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          const next = focusableRows[Math.min(focusableRows.length - 1, idx + 1)];
          next?.focus();
          return;
        }
        if (event.key === 'ArrowUp') {
          event.preventDefault();
          const prev = focusableRows[Math.max(0, idx <= 0 ? 0 : idx - 1)];
          prev?.focus();
          return;
        }
        if (event.key === 'Home') {
          event.preventDefault();
          focusableRows[0]?.focus();
          return;
        }
        if (event.key === 'End') {
          event.preventDefault();
          focusableRows[focusableRows.length - 1]?.focus();
          return;
        }
      }
      const nodeEl = targetEl?.closest<HTMLElement>('[data-node-path]');
      const nodePath = nodeEl?.getAttribute('data-node-path');
      const nodeType = nodeEl?.getAttribute('data-node-type');
      if (nodePath && nodeType === 'directory') {
        const collapsedNow = isCollapsedKey(nodePath);
        if (event.key === 'ArrowRight' && collapsedNow) {
          event.preventDefault();
          toggleFolder(nodePath);
          return;
        }
        if (event.key === 'ArrowLeft' && !collapsedNow) {
          event.preventDefault();
          toggleFolder(nodePath);
          return;
        }
      }
    }

    if (readOnly || event.key !== 'F2') return;
    const rowEl = targetEl?.closest<HTMLElement>('[data-node-path]');
    const targetPath = rowEl?.getAttribute('data-node-path')
      || focusedNodePathRef.current
      || activeFile;
    if (!targetPath) return;
    const node = findNodeInTree(treeData, targetPath);
    if (!node) return;
    event.preventDefault();
    event.stopPropagation();
    startRename(node.key, !node.isLeaf);
  };

  return (
    <div
      className={`notes-tree-root${rootPath && dropTarget && isSamePath(dropTarget, rootPath) ? ' is-root-drop-target' : ''}`}
      role="tree"
      aria-label="笔记文件夹目录"
      data-known-paths={allPaths.length}
      onKeyDown={handleTreeKeyDown}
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
