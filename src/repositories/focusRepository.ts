import type { FocusLog } from '../types';
import { appRepository, type AppRepository } from './appRepository';

export interface FocusRepository {
  readAll: () => Promise<FocusLog[]>;
  writeAll: (logs: FocusLog[]) => Promise<FocusLog[]>;
}

interface FocusRepositoryDeps {
  appRepo?: AppRepository;
}

export const createFocusRepository = (deps: FocusRepositoryDeps = {}): FocusRepository => {
  const appRepo = deps.appRepo ?? appRepository;

  return {
    readAll: async () => (await appRepo.readCollection('focusLogs')) ?? [],
    writeAll: async (logs) => {
      await appRepo.writeCollection('focusLogs', logs);
      return logs;
    },
  };
};

export const focusRepository = createFocusRepository();
