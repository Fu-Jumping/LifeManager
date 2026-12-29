import dayjs from 'dayjs';
import { describe, expect, it } from 'vitest';

import {
  buildCountProgressTrend,
  resolveStatisticsExportTarget,
  resolveWeekBounds,
} from './exportLogic';

const formatRange = (value: { start: dayjs.Dayjs; end: dayjs.Dayjs }) => ({
  start: value.start.format('YYYY-MM-DD'),
  end: value.end.format('YYYY-MM-DD'),
});

describe('statistics export logic', () => {
  it('uses the previous full week on the first day of the current week when startOfWeek is monday', () => {
    const result = resolveStatisticsExportTarget({
      rangeType: 'week',
      dateRange: resolveWeekBounds(dayjs('2026-04-13'), 1),
      now: dayjs('2026-04-13T09:00:00'),
      startOfWeek: 1,
    });

    expect(formatRange(result.effectiveRange)).toEqual({
      start: '2026-04-06',
      end: '2026-04-12',
    });
    expect(result.warningMessage).toBeUndefined();
    expect(result.exportTemplate).toBe('weekly');
    expect(result.fileNameToken).toBe('2026-04-06_2026-04-12');
  });

  it('uses sunday-based week bounds when startOfWeek is sunday', () => {
    const currentWeek = resolveWeekBounds(dayjs('2026-04-12'), 0);
    const result = resolveStatisticsExportTarget({
      rangeType: 'week',
      dateRange: currentWeek,
      now: dayjs('2026-04-12T09:00:00'),
      startOfWeek: 0,
    });

    expect(formatRange(currentWeek)).toEqual({
      start: '2026-04-12',
      end: '2026-04-18',
    });
    expect(formatRange(result.effectiveRange)).toEqual({
      start: '2026-04-05',
      end: '2026-04-11',
    });
    expect(result.warningMessage).toBeUndefined();
  });

  it('exports a historical week directly', () => {
    const result = resolveStatisticsExportTarget({
      rangeType: 'week',
      dateRange: resolveWeekBounds(dayjs('2026-04-06'), 1),
      now: dayjs('2026-04-16T20:00:00'),
      startOfWeek: 1,
    });

    expect(formatRange(result.effectiveRange)).toEqual({
      start: '2026-04-06',
      end: '2026-04-12',
    });
    expect(result.warningMessage).toBeUndefined();
    expect(result.fileNameToken).toBe('2026-04-06_2026-04-12');
  });

  it('blocks exporting a future week', () => {
    const result = resolveStatisticsExportTarget({
      rangeType: 'week',
      dateRange: resolveWeekBounds(dayjs('2026-04-20'), 1),
      now: dayjs('2026-04-16T20:00:00'),
      startOfWeek: 1,
    });

    expect(result.warningMessage).toBeTruthy();
    expect(formatRange(result.effectiveRange)).toEqual({
      start: '2026-04-20',
      end: '2026-04-26',
    });
  });

  it('exports a historical month directly', () => {
    const result = resolveStatisticsExportTarget({
      rangeType: 'month',
      dateRange: {
        start: dayjs('2026-03-01'),
        end: dayjs('2026-03-31'),
      },
      now: dayjs('2026-04-14T10:00:00'),
      startOfWeek: 1,
    });

    expect(formatRange(result.effectiveRange)).toEqual({
      start: '2026-03-01',
      end: '2026-03-31',
    });
    expect(result.warningMessage).toBeUndefined();
    expect(result.exportTemplate).toBe('monthly');
    expect(result.fileNameToken).toBe('2026-03-01_2026-03-31');
  });

  it('blocks exporting a future month', () => {
    const result = resolveStatisticsExportTarget({
      rangeType: 'month',
      dateRange: {
        start: dayjs('2026-05-01'),
        end: dayjs('2026-05-31'),
      },
      now: dayjs('2026-04-14T10:00:00'),
      startOfWeek: 1,
    });

    expect(result.warningMessage).toBeTruthy();
    expect(formatRange(result.effectiveRange)).toEqual({
      start: '2026-05-01',
      end: '2026-05-31',
    });
  });

  it('uses the logical day for today exports', () => {
    const result = resolveStatisticsExportTarget({
      rangeType: 'today',
      dateRange: {
        start: dayjs('2026-04-13'),
        end: dayjs('2026-04-13'),
      },
      now: dayjs('2026-04-13T02:30:00'),
      startOfWeek: 1,
      dayStartHour: 4,
    });

    expect(formatRange(result.effectiveRange)).toEqual({
      start: '2026-04-12',
      end: '2026-04-12',
    });
    expect(result.exportTemplate).toBe('daily');
    expect(result.fileNameToken).toBe('2026-04-12');
  });

  it('uses a dedicated range export target for custom ranges', () => {
    const result = resolveStatisticsExportTarget({
      rangeType: 'custom',
      dateRange: {
        start: dayjs('2026-04-01'),
        end: dayjs('2026-04-10'),
      },
      now: dayjs('2026-04-14T10:00:00'),
      startOfWeek: 1,
    });

    expect(formatRange(result.effectiveRange)).toEqual({
      start: '2026-04-01',
      end: '2026-04-10',
    });
    expect(result.exportTemplate).toBe('range');
    expect(result.fileNameToken).toBe('2026-04-01_2026-04-10');
  });

  it('exports the selected calendar year through the range template', () => {
    const result = resolveStatisticsExportTarget({
      rangeType: 'year',
      dateRange: {
        start: dayjs('2025-01-01'),
        end: dayjs('2025-12-31'),
      },
      now: dayjs('2026-04-14T10:00:00'),
      startOfWeek: 1,
    });

    expect(formatRange(result.effectiveRange)).toEqual({
      start: '2025-01-01',
      end: '2025-12-31',
    });
    expect(result.warningMessage).toBeUndefined();
    expect(result.exportTemplate).toBe('range');
    expect(result.fileNameToken).toBe('2025-01-01_2025-12-31');
  });

  it('ignores deleted progress records when building export trends for count-based projects', () => {
    const trend = buildCountProgressTrend({
      taskId: 'project-1',
      rangeStart: dayjs('2026-04-01'),
      rangeEnd: dayjs('2026-04-03'),
      records: [
        {
          id: 'record-1',
          taskId: 'project-1',
          date: '2026-04-01',
          unitType: 'count',
          delta: 3,
          createdAt: '2026-04-01T08:00:00.000Z',
        },
        {
          id: 'record-2',
          taskId: 'project-1',
          date: '2026-04-02',
          unitType: 'count',
          delta: 5,
          createdAt: '2026-04-02T08:00:00.000Z',
          deletedAt: '2026-04-02T09:00:00.000Z',
        },
        {
          id: 'record-3',
          taskId: 'project-1',
          date: '2026-04-03',
          unitType: 'count',
          delta: 2,
          createdAt: '2026-04-03T08:00:00.000Z',
        },
      ],
    });

    expect(trend).toEqual([3, 0, 2]);
  });

  it('STAT-01: evaluates week and month export gates against logical day under dayStartHour', () => {
    // 1. Sunday 06-14 02:00 with dayStartHour=4 -> logical Saturday 06-13 -> blocked
    const sunPreDawn = resolveStatisticsExportTarget({
      rangeType: 'week',
      dateRange: resolveWeekBounds(dayjs('2026-06-13'), 1),
      now: dayjs('2026-06-14T02:00:00'),
      startOfWeek: 1,
      dayStartHour: 4,
    });
    expect(sunPreDawn.warningMessage).toBe('当前周仅可在本周最后一天导出');

    // 2. Tuesday 06-16 02:00 with dayStartHour=4 -> logical Monday 06-15 -> previous week
    const tuePreDawn = resolveStatisticsExportTarget({
      rangeType: 'week',
      dateRange: resolveWeekBounds(dayjs('2026-06-15'), 1),
      now: dayjs('2026-06-16T02:00:00'),
      startOfWeek: 1,
      dayStartHour: 4,
    });
    expect(tuePreDawn.warningMessage).toBeUndefined();
    expect(formatRange(tuePreDawn.effectiveRange)).toEqual({
      start: '2026-06-08',
      end: '2026-06-14',
    });

    // 3. July 2 02:00 with dayStartHour=4 -> logical July 1 -> previous month (June)
    const jul2PreDawn = resolveStatisticsExportTarget({
      rangeType: 'month',
      dateRange: { start: dayjs('2026-07-01'), end: dayjs('2026-07-31') },
      now: dayjs('2026-07-02T02:00:00'),
      startOfWeek: 1,
      dayStartHour: 4,
    });
    expect(jul2PreDawn.warningMessage).toBeUndefined();
    expect(formatRange(jul2PreDawn.effectiveRange)).toEqual({
      start: '2026-06-01',
      end: '2026-06-30',
    });

    // 4. June 28 02:00 with dayStartHour=4 -> logical June 27 (< 28) -> blocked
    const jun28PreDawn = resolveStatisticsExportTarget({
      rangeType: 'month',
      dateRange: { start: dayjs('2026-06-01'), end: dayjs('2026-06-30') },
      now: dayjs('2026-06-28T02:00:00'),
      startOfWeek: 1,
      dayStartHour: 4,
    });
    expect(jun28PreDawn.warningMessage).toBe('当前月仅可在月末最后 3 天或次月 1 日导出');
  });

  it('T12-09: provides noticeMessage on Monday/1st period shifts and restrictionHint on blocked weekdays', () => {
    const mondayShift = resolveStatisticsExportTarget({
      rangeType: 'week',
      dateRange: resolveWeekBounds(dayjs('2026-04-13'), 1),
      now: dayjs('2026-04-13T09:00:00'),
      startOfWeek: 1,
    });
    expect(mondayShift.warningMessage).toBeUndefined();
    expect(mondayShift.noticeMessage).toBe('当前为本周第一天，将导出上周完整周期数据');

    const firstDayShift = resolveStatisticsExportTarget({
      rangeType: 'month',
      dateRange: { start: dayjs('2026-05-01'), end: dayjs('2026-05-31') },
      now: dayjs('2026-05-01T09:00:00'),
      startOfWeek: 1,
    });
    expect(firstDayShift.warningMessage).toBeUndefined();
    expect(firstDayShift.noticeMessage).toBe('当前为本月 1 日，将导出上月完整周期数据');

    const midWeekBlocked = resolveStatisticsExportTarget({
      rangeType: 'week',
      dateRange: resolveWeekBounds(dayjs('2026-04-13'), 1),
      now: dayjs('2026-04-15T09:00:00'),
      startOfWeek: 1,
    });
    expect(midWeekBlocked.warningMessage).toBe('当前周仅可在本周最后一天导出');
    expect(midWeekBlocked.restrictionHint).toContain('自定义区间');
  });

  it('DC-08: blocks future custom ranges and future years', () => {
    const futureCustom = resolveStatisticsExportTarget({
      rangeType: 'custom',
      dateRange: {
        start: dayjs('2026-05-01'),
        end: dayjs('2026-05-10'),
      },
      now: dayjs('2026-04-14T10:00:00'),
      startOfWeek: 1,
    });
    expect(futureCustom.warningMessage).toBe('未来区间不可导出');

    const futureYear = resolveStatisticsExportTarget({
      rangeType: 'year',
      dateRange: {
        start: dayjs('2027-01-01'),
        end: dayjs('2027-12-31'),
      },
      now: dayjs('2026-04-14T10:00:00'),
      startOfWeek: 1,
    });
    expect(futureYear.warningMessage).toBe('未来年份不可导出');
  });

  it('DC-16#3: guards buildCountProgressTrend against extreme date spans and invalid dates', () => {
    const hugeTrend = buildCountProgressTrend({
      taskId: 'p1',
      rangeStart: dayjs('2020-01-01'),
      rangeEnd: dayjs('2030-01-01'),
      records: [],
    });
    expect(hugeTrend.length).toBeLessThanOrEqual(1100);

    const invalidTrend = buildCountProgressTrend({
      taskId: 'p1',
      rangeStart: dayjs('invalid'),
      rangeEnd: dayjs('2026-04-10'),
      records: [],
    });
    expect(invalidTrend).toEqual([]);
  });
});
