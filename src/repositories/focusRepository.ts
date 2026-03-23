import type { FocusLog } from '../types';
import {
  addSupplementaryRecord,
  deleteFocusRecord,
  replaceFocusRecord,
} from '../services/focusService';
import { appRepository, type AppRepository } from './appRepository';

export interface FocusRepository {
  readAll: () => Promise<FocusLog[]>;
  writeAll: (logs: FocusLog[]) => Promise<FocusLog[]>;
  addSession: (log: Omit<FocusLog, 'id'>) => Promise<void>;
  replaceSession: (recordId: string, log: Omit<FocusLog, 'id'>) => Promise<void>;
  deleteSession: (recordId: string) => Promise<void>;
}

interface FocusRepositoryDeps {
  appRepo?: AppRepository;
  addSession?: (log: Omit<FocusLog, 'id'>) => Promise<void>;
  replaceSession?: (recordId: string, log: Omit<FocusLog, 'id'>) => Promise<void>;
  deleteSession?: (recordId: string) => Promise<void>;
}

export const createFocusRepository = (deps: FocusRepositoryDeps = {}): FocusRepository => {
  const appRepo = deps.appRepo ?? appRepository;
  const addSession = deps.addSession ?? addSupplementaryRecord;
  const replaceSession = deps.replaceSession ?? replaceFocusRecord;
  const deleteSession = deps.deleteSession ?? deleteFocusRecord;

  return {
    readAll: async () => appRepo.readCollection('focusLogs'),
    writeAll: async (logs) => {
      await appRepo.writeCollection('focusLogs', logs);
      return logs;
    },
    addSession,
    replaceSession,
    deleteSession,
  };
};

export const focusRepository = createFocusRepository();
