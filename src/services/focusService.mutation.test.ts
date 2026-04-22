import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FocusLog } from '../types';
import { deleteFocusRecord, replaceFocusRecord } from './focusService';

vi.mock('../commands/focus', () => ({
  addFocusSession: vi.fn(),
  replaceFocusSession: vi.fn(),
  deleteFocusSession: vi.fn(),
}));

import {
  deleteFocusSession,
  replaceFocusSession,
} from '../commands/focus';

describe('focusService mutation compatibility wrappers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('delegates replaceFocusRecord to the focus command owner', async () => {
    const draft: Omit<FocusLog, 'id'> = {
      date: '2026-03-19',
      startTime: '10:00',
      endTime: '10:10',
      duration: 10,
      tag: 'Edited Focus',
      taskId: 'task-1',
    };

    await replaceFocusRecord('focus-1', draft);

    expect(replaceFocusSession).toHaveBeenCalledWith('focus-1', draft);
  });

  it('delegates deleteFocusRecord to the focus command owner', async () => {
    await deleteFocusRecord('focus-1');

    expect(deleteFocusSession).toHaveBeenCalledWith('focus-1');
  });
});
