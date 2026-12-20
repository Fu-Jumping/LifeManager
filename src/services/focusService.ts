import type { FocusLog } from '../types';
import {
  addFocusSession,
  deleteFocusSession,
  replaceFocusSession,
} from '../commands/focus';

// Legacy compatibility wrappers for older call sites and tests.
// The actual mutation owner now lives in src/commands/focus.ts.
export const addSupplementaryRecord = async (
  log: Omit<FocusLog, 'id'>,
): Promise<void> => addFocusSession(log);

export const replaceFocusRecord = async (
  recordId: string,
  log: Omit<FocusLog, 'id'>,
): Promise<{ changed: boolean }> => replaceFocusSession(recordId, log);

export const deleteFocusRecord = async (recordId: string): Promise<void> =>
  deleteFocusSession(recordId);
