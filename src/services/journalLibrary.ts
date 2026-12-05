import type { DailyJournal } from '../types';
import type { JournalLibraryAPI, JournalUpsertPayload } from '../global';
import { isDevRuntime } from './devEnv';

const FIGMA_JOURNALS_ROOT = 'G:/LifeManager/FigmaJournalsPreview';
const FIGMA_JOURNALS_SAMPLE_PATH = `${FIGMA_JOURNALS_ROOT}/2026/2026-05-10.md`;
const FIGMA_JOURNALS_SAMPLE_CONTENT = [
  '# 2026-05-10',
  '',
  '## 阶段性复盘',
  '',
  '今天把温室工作台里的周历、笔记和日记都重新对齐了一遍。',
  '',
  '- 课程安排继续保持清晰',
  '- 文件树和编辑区贴近设计稿',
  '- 导出图用于沉淀每日总结',
].join('\n');

const buildFallbackJournal = (payload: JournalUpsertPayload): DailyJournal => ({
  date: payload.date,
  lifeLog: payload.lifeLog,
  showInLibrary: payload.showInLibrary,
  updatedAt: new Date().toISOString(),
});

const isFigmaJournalsPreview = () =>
  isDevRuntime()
  && typeof window !== 'undefined'
  && new URLSearchParams(window.location.search).get('lmVisualPage') === 'journals';

const shouldWarnMissingJournalLibraryAPI = () => {
  if (typeof navigator === 'undefined') {
    return true;
  }

  return !/jsdom/i.test(navigator.userAgent);
};

export const getJournalLibraryAPI = (): JournalLibraryAPI => {
  if (isFigmaJournalsPreview()) {
    return {
      readDir: async () => ({
        success: true,
        rootPath: FIGMA_JOURNALS_ROOT,
        data: [
          {
            key: `${FIGMA_JOURNALS_ROOT}/2026`,
            title: '2026',
            isLeaf: false,
            type: 'directory' as const,
            children: [
              {
                key: FIGMA_JOURNALS_SAMPLE_PATH,
                title: '2026-05-10.md',
                isLeaf: true,
                type: 'file' as const,
              },
            ],
          },
        ],
      }),
      readFile: async () => ({ success: true, content: FIGMA_JOURNALS_SAMPLE_CONTENT }),
      writeFile: async () => ({ success: true }),
      search: async () => ({
        success: true,
        results: [
          {
            path: FIGMA_JOURNALS_SAMPLE_PATH,
            title: '2026-05-10',
            relativePath: '2026/2026-05-10.md',
            matchType: 'content',
            excerpt: '阶段性复盘',
          },
        ],
      }),
      getRoot: async () => FIGMA_JOURNALS_ROOT,
      openRoot: async () => ({ success: true }),
      openPath: async () => ({ success: true }),
      reveal: async () => ({ success: true }),
      upsertEntry: async (payload) => {
        const journal = buildFallbackJournal(payload);
        return {
          success: true,
          journal,
          journals: { [journal.date]: journal },
          filePath: FIGMA_JOURNALS_SAMPLE_PATH,
        };
      },
      getMeta: async () => ({ success: true, meta: {} }),
      updateMeta: async () => ({ success: false }),
    };
  }

  if (window.journalLibraryAPI) {
    return window.journalLibraryAPI;
  }

  if (shouldWarnMissingJournalLibraryAPI()) {
    console.warn('Journal Library API not found, using mock');
  }

  return {
    readDir: async () => ({ success: true, data: [] }),
    readFile: async () => ({ success: true, content: '' }),
    writeFile: async () => ({ success: true }),
    search: async () => ({ success: true, results: [] }),
    getRoot: async () => '',
    openRoot: async () => ({ success: true }),
    openPath: async () => ({ success: true }),
    reveal: async () => ({ success: true }),
    upsertEntry: async (payload) => {
      const journal = buildFallbackJournal(payload);
      return {
        success: true,
        journal,
        journals: { [journal.date]: journal },
        filePath: '',
      };
    },
    getMeta: async () => ({ success: true, meta: {} }),
    updateMeta: async () => ({ success: false }),
  };
};
