import type { DailyJournal } from '../types';
import type { JournalLibraryAPI, JournalUpsertPayload } from '../global';

const buildFallbackJournal = (payload: JournalUpsertPayload): DailyJournal => ({
  date: payload.date,
  lifeLog: payload.lifeLog,
  tomorrowPlan: payload.tomorrowPlan ?? '',
  showInLibrary: payload.showInLibrary,
  updatedAt: new Date().toISOString(),
});

const shouldWarnMissingJournalLibraryAPI = () => {
  if (typeof navigator === 'undefined') {
    return true;
  }

  return !/jsdom/i.test(navigator.userAgent);
};

export const getJournalLibraryAPI = (): JournalLibraryAPI => {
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
  };
};
