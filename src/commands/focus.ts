import type { FocusLog } from '../types';
import { focusRepository, type FocusRepository } from '../repositories/focusRepository';

export interface FocusCommands {
  addFocusSession: (log: Omit<FocusLog, 'id'>) => Promise<void>;
  replaceFocusSession: (recordId: string, log: Omit<FocusLog, 'id'>) => Promise<void>;
  deleteFocusSession: (recordId: string) => Promise<void>;
}

export const createFocusCommands = (
  deps: { focusRepository?: FocusRepository } = {},
): FocusCommands => {
  const repository = deps.focusRepository ?? focusRepository;

  return {
    addFocusSession: async (log) => repository.addSession(log),
    replaceFocusSession: async (recordId, log) => repository.replaceSession(recordId, log),
    deleteFocusSession: async (recordId) => repository.deleteSession(recordId),
  };
};

const defaultFocusCommands = createFocusCommands();

export const addFocusSession = defaultFocusCommands.addFocusSession;
export const replaceFocusSession = defaultFocusCommands.replaceFocusSession;
export const deleteFocusSession = defaultFocusCommands.deleteFocusSession;
