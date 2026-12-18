import type { JournalUpsertPayload } from '../global';
import {
  journalRepository,
  type JournalRepository,
  type JournalUpsertResult,
} from '../repositories/journalRepository';
import { dispatchDBUpdated } from '../services/dbEvents';
import { invalidateRawDbSnapshot } from '../services/dbSnapshot';

export interface JournalCommands {
  upsertJournalEntry: (payload: JournalUpsertPayload) => Promise<JournalUpsertResult>;
}

export const createJournalCommands = (
  deps: { journalRepository?: JournalRepository } = {},
): JournalCommands => {
  const repository = deps.journalRepository ?? journalRepository;

  return {
    upsertJournalEntry: async (payload) => {
      const result = await repository.upsertEntry(payload);
      if (result.success) {
        invalidateRawDbSnapshot();
        const journals = result.journals ?? {
          ...(await repository.readAll().catch(() => ({}))),
          ...(result.journal ? { [payload.date]: result.journal } : {}),
        };
        if (typeof window !== 'undefined') {
          dispatchDBUpdated('journals', journals);
        }
      }
      return result;
    },
  };
};

const defaultJournalCommands = createJournalCommands();

export const upsertJournalEntry = defaultJournalCommands.upsertJournalEntry;
