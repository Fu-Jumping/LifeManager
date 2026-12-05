// src/services/notes.ts

import type { FileNode, NotesAPI } from '../global';
import { isDevRuntime } from './devEnv';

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

export const getNotesAPI = (): NotesAPI => {
  if (isFigmaNotesPreview()) {
    return browserMockNotesAPI;
  }

  if (window.notesAPI) {
    return window.notesAPI;
  }
  
  // Mock for browser dev (read-only / limited)
  console.warn('Notes API not found, using mock');
  return browserMockNotesAPI;
};
