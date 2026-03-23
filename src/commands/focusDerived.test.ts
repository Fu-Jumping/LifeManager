import { describe, expect, it } from 'vitest';
import type { DailyStat, FocusLog } from '../types';
import { buildDailyStatsFromFocusLogs, resolveDailyStatsForDisplay } from './focusDerived';

describe('focus derived commands', () => {
  it('rebuilds dailyStats from active focus logs in date order', () => {
    const logs: FocusLog[] = [
      {
        id: 'focus-2',
        date: '2026-03-20',
        startTime: '10:00',
        endTime: '10:15',
        duration: 15,
        tag: 'Later',
      },
      {
        id: 'focus-1',
        date: '2026-03-19',
        startTime: '09:00',
        endTime: '09:30',
        duration: 30,
        tag: 'Earlier',
      },
      {
        id: 'focus-3',
        date: '2026-03-20',
        startTime: '11:00',
        endTime: '11:10',
        duration: 10,
        tag: 'Later 2',
      },
      {
        id: 'focus-4',
        date: '2026-03-20',
        startTime: '12:00',
        endTime: '12:05',
        duration: 5,
        tag: 'Deleted',
        deletedAt: '2026-03-21T00:00:00.000Z',
      },
    ];

    expect(buildDailyStatsFromFocusLogs(logs)).toEqual([
      { date: '2026-03-19', focusDuration: 30 },
      { date: '2026-03-20', focusDuration: 25 },
    ]);
  });

  it('falls back to rebuilt dailyStats only when persisted dailyStats are missing', () => {
    const rebuilt = resolveDailyStatsForDisplay([], [
      {
        id: 'focus-1',
        date: '2026-03-19',
        startTime: '09:00',
        endTime: '09:30',
        duration: 30,
        tag: 'Earlier',
      },
    ]);
    const existing: DailyStat[] = [{ date: '2026-03-18', focusDuration: 60 }];

    expect(rebuilt).toEqual([{ date: '2026-03-19', focusDuration: 30 }]);
    expect(resolveDailyStatsForDisplay(existing, [])).toBe(existing);
  });
});
