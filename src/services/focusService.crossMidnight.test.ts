import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FocusLog } from '../types';
import { addSupplementaryRecord } from './focusService';

vi.mock('../commands/focus', () => ({
  addFocusSession: vi.fn(),
  replaceFocusSession: vi.fn(),
  deleteFocusSession: vi.fn(),
}));

import { addFocusSession } from '../commands/focus';

describe('focusService cross-midnight compatibility wrapper', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('still forwards cross-midnight supplementary inserts to the focus command owner', async () => {
    const draft: Omit<FocusLog, 'id'> = {
      date: '2026-03-19',
      startTime: '23:50',
      endTime: '00:10',
      duration: 20,
      tag: 'Night Focus',
      taskId: 'task-1',
      sessionId: 'session-1',
    };

    await addSupplementaryRecord(draft);

    expect(addFocusSession).toHaveBeenCalledWith(draft);
  });
});
