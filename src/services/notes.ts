// src/services/notes.ts

import type {
  FileNode,
  NoteWriteOptions,
  NotesAPI,
  NotesLibraryMeta,
  NotesLibraryMetaWritePayload,
} from '../global';
import { isDevRuntime } from './devEnv';
import {
  getExternalAgentWriteBlockedMessage,
  isExternalAgentWriteBlocked,
} from './externalAgentLeaseState';
import { showGlobalToast } from './globalToast';

export const NOTES_CHANGED_EVENT = 'lifemanager:notes-changed';

let notesMutationVersion = 0;

export const getNotesMutationVersion = (): number => notesMutationVersion;

export const dispatchNotesChanged = (): void => {
  notesMutationVersion += 1;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(NOTES_CHANGED_EVENT));
  }
};

export const isFigmaNotesPreview = () =>
  isDevRuntime()
  && typeof window !== 'undefined'
  && new URLSearchParams(window.location.search).get('lmVisualPage') === 'notes';

const FIGMA_NOTES_ROOT = 'G:/LifeManager/FigmaNotesPreview';
const FIGMA_NOTES_SAMPLE_FILE = '111/周一/寒假计划.md';

export const getFigmaNotesPreviewDefaultFile = (tree: FileNode[]): string | null => {
  const listFilePaths = (nodes: FileNode[]): string[] => nodes.flatMap((node): string[] => {
    if (node.isLeaf) {
      return [node.key];
    }

    return listFilePaths(node.children ?? []);
  });

  const filePaths = listFilePaths(tree);
  return filePaths.find((path) => path.replace(/\\/g, '/').endsWith(FIGMA_NOTES_SAMPLE_FILE)) ?? filePaths[0] ?? null;
};

const figmaNotesTree: FileNode[] = [
  {
    key: '111',
    title: '本周工作安排',
    isLeaf: false,
    type: 'directory' as const,
    children: [
      {
        key: '111/周一',
        title: '周一',
        isLeaf: false,
        type: 'directory' as const,
        children: [
          {
            key: '111/周一/寒假计划.md',
            title: '寒假计划.md',
            isLeaf: true,
            type: 'file' as const,
          },
          ...Array.from({ length: 9 }, (_, index) => ({
            key: `111/周一/打扫卫生-${index + 1}.md`,
            title: '打扫卫生',
            isLeaf: true,
            type: 'file' as const,
          })),
        ],
      },
    ],
  },
];

const figmaNotesMarkdown = [
  '## 工具软件(全部完成)',
  '',
  '- 二选一',
  '- 制作PPT',
  '- 复习功课',
  '',
  '## 考试复习',
  '',
  '语文',
  '',
  '1. 每日复习功课',
  '2. 练习库',
  '',
  '数学',
  '',
  '1. 每日复习功课',
  '2. 练习库',
].join('\n');

const browserMockNotesAPI: NotesAPI = {
  readDir: async () => ({
    success: true,
    rootPath: isFigmaNotesPreview() ? FIGMA_NOTES_ROOT : undefined,
    data: isFigmaNotesPreview() ? figmaNotesTree : [],
  }),
  readFile: async () => ({ success: true, content: isFigmaNotesPreview() ? figmaNotesMarkdown : '' }),
  writeFile: async () => ({ success: true }),
  create: async () => ({ success: true }),
  rename: async () => ({ success: true }),
  delete: async () => ({ success: true }),
  undoDelete: async () => ({ success: true }),
  deleteFolderKeepNotes: async () => ({ success: true, movedCount: 0 }),
  duplicate: async () => ({ success: true }),
  exportMarkdown: async () => ({ success: true, canceled: true }),
  importFolder: async () => ({ success: true, importedCount: 0, skippedCount: 0, importedPaths: [] }),
  move: async () => ({ success: true }),
  reveal: async () => ({ success: true }),
  openPath: async () => ({ success: true }),
  importMarkdown: async () => ({ success: true }),
  getRoot: async () => (isFigmaNotesPreview() ? FIGMA_NOTES_ROOT : ''),
  setRoot: async () => ({ success: true }),
  exportPDF: async () => ({ success: true }),
  search: async (query) => ({
    success: true,
    results: isFigmaNotesPreview() && query
      ? [
          {
            path: '111/周一/寒假计划.md',
            title: '寒假计划',
            relativePath: '111/周一/寒假计划.md',
            matchType: 'content',
            excerpt: '工具软件(全部完成) / 考试复习',
          },
        ]
      : [],
  }),
  readMeta: async () => ({ success: true, meta: { version: 1, docs: {} } }),
  writeMeta: async () => ({ success: true }),
};

const getBlockedNotesWriteResult = (): {
  success: false;
  error: string;
  code: string;
} | null => {
  if (!isExternalAgentWriteBlocked()) {
    return null;
  }

  const blockedMessage = getExternalAgentWriteBlockedMessage();
  showGlobalToast({
    type: 'warning',
    content: blockedMessage,
    duration: 2.5,
    key: 'external-agent-write-blocked',
  });
  return {
    success: false,
    error: blockedMessage,
    code: 'EXTERNAL_WRITE_LEASE_ACTIVE',
  };
};

const withSpectatorNotesGuard = (api: NotesAPI): NotesAPI => ({
  ...api,
  writeFile: async (path: string, content: string, options?: NoteWriteOptions) => {
    const blocked = getBlockedNotesWriteResult();
    if (blocked) return blocked;
    return options !== undefined ? api.writeFile(path, content, options) : api.writeFile(path, content);
  },
  create: async (path: string, type: 'file' | 'directory') => {
    const blocked = getBlockedNotesWriteResult();
    if (blocked) return blocked;
    const res = await api.create(path, type);
    if (res.success) dispatchNotesChanged();
    return res;
  },
  rename: async (oldPath: string, newPath: string) => {
    const blocked = getBlockedNotesWriteResult();
    if (blocked) return blocked;
    const res = await api.rename(oldPath, newPath);
    if (res.success) dispatchNotesChanged();
    return res;
  },
  delete: async (path: string) => {
    const blocked = getBlockedNotesWriteResult();
    if (blocked) return blocked;
    const res = await api.delete(path);
    if (res.success) dispatchNotesChanged();
    return res;
  },
  undoDelete: async (undoToken: string) => {
    const blocked = getBlockedNotesWriteResult();
    if (blocked) return blocked;
    if (typeof api.undoDelete !== 'function') {
      return { success: false, error: '当前环境暂不支持撤回删除笔记' };
    }
    const res = await api.undoDelete(undoToken);
    if (res.success) dispatchNotesChanged();
    return res;
  },
  deleteFolderKeepNotes: async (folderPath: string) => {
    const blocked = getBlockedNotesWriteResult();
    if (blocked) return blocked;
    if (typeof api.deleteFolderKeepNotes !== 'function') {
      return { success: false, error: '当前环境暂不支持删壳留笔记' };
    }
    const res = await api.deleteFolderKeepNotes(folderPath);
    if (res.success) dispatchNotesChanged();
    return res;
  },
  duplicate: async (filePath: string) => {
    const blocked = getBlockedNotesWriteResult();
    if (blocked) return blocked;
    if (typeof api.duplicate !== 'function') {
      return { success: false, error: '当前环境暂不支持创建笔记副本' };
    }
    const res = await api.duplicate(filePath);
    if (res.success) dispatchNotesChanged();
    return res;
  },
  exportMarkdown: async (filePath: string, defaultFileName?: string) => {
    return typeof api.exportMarkdown === 'function'
      ? api.exportMarkdown(filePath, defaultFileName)
      : { success: false, error: '当前环境暂不支持导出 Markdown' };
  },
  importFolder: async (sourceDir: string, targetDir?: string) => {
    const blocked = getBlockedNotesWriteResult();
    if (blocked) return blocked;
    if (typeof api.importFolder !== 'function') {
      return { success: false, error: '当前环境暂不支持导入文件夹' };
    }
    const res = await api.importFolder(sourceDir, targetDir);
    if (res.success) dispatchNotesChanged();
    return res;
  },
  move: async (sourcePath: string, targetPath: string) => {
    const blocked = getBlockedNotesWriteResult();
    if (blocked) return blocked;
    const res = await api.move(sourcePath, targetPath);
    if (res.success) dispatchNotesChanged();
    return res;
  },
  importMarkdown: async (sourcePath: string, targetDir?: string) => {
    const blocked = getBlockedNotesWriteResult();
    if (blocked) return blocked;
    const res = await api.importMarkdown(sourcePath, targetDir);
    if (res.success) dispatchNotesChanged();
    return res;
  },
  setRoot: async (path: string) => {
    const blocked = getBlockedNotesWriteResult();
    if (blocked) return blocked;
    const res = await api.setRoot(path);
    if (res.success) dispatchNotesChanged();
    return res;
  },
  writeMeta: async (meta: NotesLibraryMeta | NotesLibraryMetaWritePayload, expectedRootPath?: string) => {
    const blocked = getBlockedNotesWriteResult();
    if (blocked) return blocked;
    return expectedRootPath !== undefined ? api.writeMeta(meta, expectedRootPath) : api.writeMeta(meta);
  },
  onChanged: (callback: (payload?: { forceReload?: boolean; reason?: string }) => void) => {
    const disposeNative = typeof api.onChanged === 'function' ? api.onChanged(callback) : undefined;
    const handleEvent = () => callback();
    if (typeof window !== 'undefined') {
      window.addEventListener(NOTES_CHANGED_EVENT, handleEvent);
    }
    return () => {
      disposeNative?.();
      if (typeof window !== 'undefined') {
        window.removeEventListener(NOTES_CHANGED_EVENT, handleEvent);
      }
    };
  },
});

export const getNotesAPI = (): NotesAPI => {
  if (isFigmaNotesPreview()) {
    return withSpectatorNotesGuard(browserMockNotesAPI);
  }

  if (window.notesAPI) {
    return withSpectatorNotesGuard(window.notesAPI);
  }

  // Mock for browser dev (read-only / limited)
  console.warn('Notes API not found, using mock');
  return withSpectatorNotesGuard(browserMockNotesAPI);
};

/**
 * 订阅笔记工作区变更事件（同时桥接主进程 notes:changed 与本地刷新广播）。
 */
export const subscribeNotesChanged = (
  callback: (payload?: { forceReload?: boolean; reason?: string }) => void,
): (() => void) => {
  const api = getNotesAPI();
  return api.onChanged ? api.onChanged(callback) : () => undefined;
};
