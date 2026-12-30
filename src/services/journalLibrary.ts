import type { DailyJournal } from '../types';
import type { JournalLibraryAPI, JournalUpsertPayload, JournalWriteOptions } from '../global';
import type { NotesChangedEventPayload } from '../types/electronApi';
import { isDevRuntime } from './devEnv';
import {
  getExternalAgentWriteBlockedMessage,
  isExternalAgentWriteBlocked,
} from './externalAgentLeaseState';
import { showGlobalToast } from './globalToast';

export const JOURNAL_LIBRARY_CHANGED_EVENT = 'lifemanager:journal-library-changed';

export const dispatchJournalLibraryChanged = (): void => {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(JOURNAL_LIBRARY_CHANGED_EVENT));
  }
};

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

const getBlockedJournalWriteResult = (): {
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

const withSpectatorJournalGuard = (api: JournalLibraryAPI): JournalLibraryAPI => ({
  ...api,
  writeFile: async (path: string, content: string, options?: JournalWriteOptions) => {
    const blocked = getBlockedJournalWriteResult();
    if (blocked) return blocked;
    return options !== undefined ? api.writeFile(path, content, options) : api.writeFile(path, content);
  },
  upsertEntry: async (payload: JournalUpsertPayload) => {
    const blocked = getBlockedJournalWriteResult();
    if (blocked) return blocked;
    return api.upsertEntry(payload);
  },
  updateMeta: async (payload: { date: string; mood?: string; starred?: boolean }) => {
    const blocked = getBlockedJournalWriteResult();
    if (blocked) return blocked;
    return api.updateMeta(payload);
  },
  saveConflictBackup: api.saveConflictBackup
    ? async (payload: { date: string; content: string; label?: string }) => api.saveConflictBackup!(payload)
    : undefined,
  onChanged: (callback: (payload?: NotesChangedEventPayload) => void) => {
    const disposeNative = typeof api.onChanged === 'function' ? api.onChanged(callback) : undefined;
    const handleEvent = (event: Event) => {
      const detail = (event as CustomEvent<NotesChangedEventPayload | undefined>).detail;
      callback(detail);
    };
    if (typeof window !== 'undefined') {
      window.addEventListener(JOURNAL_LIBRARY_CHANGED_EVENT, handleEvent);
    }
    return () => {
      disposeNative?.();
      if (typeof window !== 'undefined') {
        window.removeEventListener(JOURNAL_LIBRARY_CHANGED_EVENT, handleEvent);
      }
    };
  },
});

export const getJournalLibraryAPI = (): JournalLibraryAPI => {
  if (isFigmaJournalsPreview()) {
    return withSpectatorJournalGuard({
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
      saveConflictBackup: async () => ({ success: true, backupPath: '' }),
      getMeta: async () => ({ success: true, meta: {} }),
      updateMeta: async () => ({ success: false }),
    });
  }

  if (window.journalLibraryAPI) {
    return withSpectatorJournalGuard(window.journalLibraryAPI);
  }

  if (shouldWarnMissingJournalLibraryAPI()) {
    console.warn('Journal Library API not found, using mock');
  }

  return withSpectatorJournalGuard({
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
    saveConflictBackup: async () => ({ success: true, backupPath: '' }),
    getMeta: async () => ({ success: true, meta: {} }),
    updateMeta: async () => ({ success: false }),
  });
};

/**
 * 订阅日记库文件镜像变更事件（同时桥接主进程 journal-library:changed 与本地刷新广播）。
 */
export const subscribeJournalLibraryChanged = (
  callback: (payload?: NotesChangedEventPayload) => void,
): (() => void) => {
  const api = getJournalLibraryAPI();
  return api.onChanged ? api.onChanged(callback) : () => undefined;
};
