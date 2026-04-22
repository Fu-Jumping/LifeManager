import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FocusLog } from '../types';
import { addSupplementaryRecord } from './focusService';

vi.mock('../commands/focus', () => ({
  addFocusSession: vi.fn(),
  replaceFocusSession: vi.fn(),
  deleteFocusSession: vi.fn(),
}));

import { addFocusSession } from '../commands/focus';

describe('focusService add compatibility wrapper', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('delegates addSupplementaryRecord to the focus command owner', async () => {
    const draft: Omit<FocusLog, 'id'> = {
      date: '2026-03-07',
      startTime: '10:00',
      endTime: '10:02',
      duration: 2,
      tag: 'x',
      taskId: 't1',
    };

    await addSupplementaryRecord(draft);

    expect(addFocusSession).toHaveBeenCalledWith(draft);
  });
});
