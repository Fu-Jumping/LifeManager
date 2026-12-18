import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DB_UPDATED_EVENT } from '../services/dbEvents';
import { resetRawDbSnapshotForTests } from '../services/dbSnapshot';
import { createJournalCommands } from './journals';

describe('journal commands', () => {
  beforeEach(() => {
    resetRawDbSnapshotForTests();
  });

  it('invalidates raw snapshot and dispatches DB_UPDATED_EVENT when upsert succeeds', async () => {
    const journalsMap = {
      '2026-12-17': {
        date: '2026-12-17',
        lifeLog: '今天写完了阶段一修复。',
        updatedAt: '2026-12-17T20:00:00.000Z',
      },
    };
    const commands = createJournalCommands({
      journalRepository: {
        readAll: vi.fn(async () => ({})),
        upsertEntry: vi.fn(async () => ({
          success: true,
          journal: journalsMap['2026-12-17'],
          journals: journalsMap,
        })),
      },
    });

    const events: CustomEvent[] = [];
    const listener = (event: Event) => events.push(event as CustomEvent);
    window.addEventListener(DB_UPDATED_EVENT, listener);

    try {
      const result = await commands.upsertJournalEntry({
        date: '2026-12-17',
        lifeLog: '今天写完了阶段一修复。',
      });

      expect(result.success).toBe(true);
      expect(events).toHaveLength(1);
      expect(events[0].detail).toEqual({
        key: 'journals',
        value: journalsMap,
      });
    } finally {
      window.removeEventListener(DB_UPDATED_EVENT, listener);
    }
  });

  it('does not dispatch DB_UPDATED_EVENT when upsert fails', async () => {
    const commands = createJournalCommands({
      journalRepository: {
        readAll: vi.fn(async () => ({})),
        upsertEntry: vi.fn(async () => ({
          success: false,
          error: 'disk full',
        })),
      },
    });

    const events: Event[] = [];
    const listener = (event: Event) => events.push(event);
    window.addEventListener(DB_UPDATED_EVENT, listener);

    try {
      const result = await commands.upsertJournalEntry({
        date: '2026-12-17',
        lifeLog: 'failed write',
      });

      expect(result.success).toBe(false);
      expect(events).toHaveLength(0);
    } finally {
      window.removeEventListener(DB_UPDATED_EVENT, listener);
    }
  });
});
