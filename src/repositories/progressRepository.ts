import type { ProgressRecord } from '../types';
import { appRepository, type AppRepository } from './appRepository';

export interface ProgressRepository {
  readAll: () => Promise<ProgressRecord[]>;
  writeAll: (records: ProgressRecord[]) => Promise<ProgressRecord[]>;
}

export const createProgressRepository = (
  deps: { appRepo?: AppRepository } = {},
): ProgressRepository => {
  const appRepo = deps.appRepo ?? appRepository;

  return {
    readAll: async () => (await appRepo.readCollection('progressRecords')) ?? [],
    writeAll: async (records) => {
      await appRepo.writeCollection('progressRecords', records);
      return records;
    },
  };
};

export const progressRepository = createProgressRepository();
