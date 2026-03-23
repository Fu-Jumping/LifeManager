import type { DailyJournal } from '../types';
import type { JournalLibraryAPI, JournalUpsertPayload } from '../global';
import { getJournalLibraryAPI } from '../services/journalLibrary';
import { appRepository, type AppRepository } from './appRepository';

export type JournalUpsertResult = Awaited<ReturnType<JournalLibraryAPI['upsertEntry']>>;

export interface JournalRepository {
  readAll: () => Promise<Record<string, DailyJournal>>;
  upsertEntry: (payload: JournalUpsertPayload) => Promise<JournalUpsertResult>;
}

export const createJournalRepository = (
  deps: {
    appRepo?: AppRepository;
    getLibraryAPI?: () => JournalLibraryAPI;
  } = {},
): JournalRepository => {
  const appRepo = deps.appRepo ?? appRepository;
  const getLibraryAPI = deps.getLibraryAPI ?? getJournalLibraryAPI;

  return {
    readAll: async () => appRepo.readCollection('journals'),
    upsertEntry: async (payload) => {
      const api = getLibraryAPI();
      return api.upsertEntry(payload);
    },
  };
};

export const journalRepository = createJournalRepository();
