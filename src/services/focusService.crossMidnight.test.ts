import { beforeEach, describe, expect, it, vi } from 'vitest';
import { addSupplementaryRecord } from './focusService';

vi.mock('./db', () => ({
  getDB: vi.fn(),
  replaceAllData: vi.fn(),
  updateDB: vi.fn(),
}));

import { getDB, updateDB } from './db';

describe('addSupplementaryRecord cross-midnight', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('splits focusLogs and dailyStats across two dates', async () => {
    (getDB as any).mockResolvedValue({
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
    });

    await addSupplementaryRecord({
      date: '2026-03-19',
      startTime: '23:50',
      endTime: '00:10',
      duration: 20,
      tag: 'Night Study',
    });

    const calls = (updateDB as any).mock.calls as any[];
    const focusLogsCall = calls.find(([key]) => key === 'focusLogs');
    const dailyStatsCall = calls.find(([key]) => key === 'dailyStats');

    expect(focusLogsCall[1]).toHaveLength(2);
    expect(focusLogsCall[1].map((log: any) => [log.date, log.duration])).toEqual([
      ['2026-03-19', 10],
      ['2026-03-20', 10],
    ]);
    expect(dailyStatsCall[1]).toEqual(
      expect.arrayContaining([
        { date: '2026-03-19', focusDuration: 10 },
        { date: '2026-03-20', focusDuration: 10 },
      ]),
    );
  });
});
