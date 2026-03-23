import type { JournalUpsertPayload } from '../global';
import {
  journalRepository,
  type JournalRepository,
  type JournalUpsertResult,
} from '../repositories/journalRepository';

export interface JournalCommands {
  upsertJournalEntry: (payload: JournalUpsertPayload) => Promise<JournalUpsertResult>;
}

export const createJournalCommands = (
  deps: { journalRepository?: JournalRepository } = {},
): JournalCommands => {
  const repository = deps.journalRepository ?? journalRepository;

  return {
    upsertJournalEntry: async (payload) => repository.upsertEntry(payload),
  };
};

const defaultJournalCommands = createJournalCommands();

export const upsertJournalEntry = defaultJournalCommands.upsertJournalEntry;
