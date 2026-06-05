// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { DBData } from '../src/types';

const writeMock = vi.fn(async () => {});
const createDbData = (): DBData => ({
  tasks: [],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  progressRecords: [],
  countdowns: [],
  journals: {},
  dailyStats: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [],
  sleepRecords: [],
  dietRecords: [],
  waterRecords: [],
  settings: undefined as never,
});

const dbMock: { data: DBData; write: typeof writeMock } = {
  data: createDbData(),
  write: writeMock,
};

vi.mock('./db', () => ({
  getMainDB: vi.fn(() => dbMock),
}));

describe('focus session command adapter', () => {
  it('persists focus sessions through the main-process lowdb adapter and keeps derived stats aligned', async () => {
    dbMock.data = createDbData();
    writeMock.mockClear();

    const { createMainProcessFocusSessionCommands } = await import('./focusSessionCommandAdapter');
    const commands = createMainProcessFocusSessionCommands({
      createId: () => 'focus-1',
      now: () => '2026-06-05T09:30:00.000Z',
    });

    await commands.addFocusSession({
      date: '2026-06-05',
      startTime: '09:00',
      endTime: '09:01',
      duration: 1,
      tag: '写计划',
    });

    expect(dbMock.data.focusLogs).toEqual([
      expect.objectContaining({
        id: 'focus-1',
        date: '2026-06-05',
        startTime: '09:00',
        endTime: '09:01',
        duration: 1,
        tag: '写计划',
        createdAt: '2026-06-05T09:30:00.000Z',
        updatedAt: '2026-06-05T09:30:00.000Z',
        deletedAt: null,
      }),
    ]);
    expect(dbMock.data.dailyStats).toEqual([
      { date: '2026-06-05', focusDuration: 1 },
    ]);
    expect(writeMock).toHaveBeenCalled();
  });
});
