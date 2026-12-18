import dayjs from 'dayjs';
import { describe, expect, it } from 'vitest';
import type { DBData } from '../types';
import {
  buildDailySummaryExportData,
  resolveDailySummaryLogicalDate,
} from './dailySummaryExport';

describe('dailySummaryExport', () => {
  it('resolves logical date using dayStartHour', () => {
    expect(resolveDailySummaryLogicalDate(dayjs('2026-12-18T02:15:00'), 3)).toBe('2026-12-17');
    expect(resolveDailySummaryLogicalDate(dayjs('2026-12-18T03:00:00'), 3)).toBe('2026-12-18');
  });

  it('filters out soft-deleted sleep and water records when building export data', () => {
    const dbData: DBData = {
      tasks: [],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      countdowns: [],
      journals: {},
      courses: [],
      courseExceptions: [],
      semesters: [],
      weeklyReviews: [],
      dietRecords: [],
      sleepRecords: [
        {
          id: 'sleep-deleted',
          date: '2026-12-17',
          bedTime: '23:00',
          wakeTime: '06:00',
          duration: 420,
          quality: 2,
          tags: [],
          createdAt: '2026-12-17T06:00:00.000Z',
          updatedAt: '2026-12-17T06:10:00.000Z',
          deletedAt: '2026-12-17T06:10:00.000Z',
        },
        {
          id: 'sleep-active',
          date: '2026-12-17',
          bedTime: '23:30',
          wakeTime: '07:30',
          duration: 480,
          quality: 5,
          tags: [],
          createdAt: '2026-12-17T07:30:00.000Z',
          updatedAt: '2026-12-17T07:30:00.000Z',
          deletedAt: null,
        },
      ],
      waterRecords: [
        {
          id: 'water:2026-12-17:deleted',
          date: '2026-12-17',
          amount: 500,
          goal: 2000,
          goalUpdatedAt: '2026-12-17T08:00:00.000Z',
          intakes: [],
          createdAt: '2026-12-17T08:00:00.000Z',
          updatedAt: '2026-12-17T09:00:00.000Z',
          deletedAt: '2026-12-17T09:00:00.000Z',
        },
      ],
    };

    const result = buildDailySummaryExportData(dbData, '2026-12-17');

    expect(result.sleep?.id).toBe('sleep-active');
    expect(result.waterRecord).toBeUndefined();
  });
});
