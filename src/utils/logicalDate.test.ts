import dayjs from 'dayjs';
import { describe, expect, it } from 'vitest';
import {
  computeCircularMeanMinutes,
  computeCircularStdDevMinutes,
  formatLocalClockTime,
  formatLocalDateFromIso,
  formatLogicalDate,
  isLogicalToday,
  isValidCalendarDate,
  normalizeDayStartHour,
  parseHourMinute,
  resolveLogicalDate,
  resolveLogicalDateTime,
  toLogicalDayMinutes,
} from './logicalDate';

describe('logicalDate', () => {
  it('normalizes dayStartHour into integer range 0..12', () => {
    expect(normalizeDayStartHour(undefined)).toBe(0);
    expect(normalizeDayStartHour(Number.NaN)).toBe(0);
    expect(normalizeDayStartHour(-3)).toBe(0);
    expect(normalizeDayStartHour(-0)).toBe(0);
    expect(normalizeDayStartHour(3)).toBe(3);
    expect(normalizeDayStartHour(4.9)).toBe(4);
    expect(normalizeDayStartHour(15)).toBe(12);
  });

  it('steps back one day when current hour is before dayStartHour', () => {
    const beforeBoundary = dayjs('2026-12-18T02:30:00');
    const atBoundary = dayjs('2026-12-18T03:00:00');

    expect(resolveLogicalDate(beforeBoundary, 3).format('YYYY-MM-DD HH:mm:ss')).toBe('2026-12-17 00:00:00');
    expect(formatLogicalDate(beforeBoundary, 3)).toBe('2026-12-17');
    expect(formatLogicalDate(atBoundary, 3)).toBe('2026-12-18');
  });

  it('evaluates isLogicalToday against dayStartHour boundary', () => {
    const lateNight = dayjs('2026-12-18T01:45:00');

    expect(isLogicalToday('2026-12-17', 3, lateNight)).toBe(true);
    expect(isLogicalToday('2026-12-18', 3, lateNight)).toBe(false);
    expect(isLogicalToday('2026-12-18', 0, lateNight)).toBe(true);
  });

  it('validates real calendar dates strictly', () => {
    expect(isValidCalendarDate('2026-04-10')).toBe(true);
    expect(isValidCalendarDate('2024-02-29')).toBe(true);
    expect(isValidCalendarDate('2025-02-29')).toBe(false);
    expect(isValidCalendarDate('2026-02-30')).toBe(false);
    expect(isValidCalendarDate('2026-02-31')).toBe(false);
    expect(isValidCalendarDate('2026-13-01')).toBe(false);
    expect(isValidCalendarDate('2026-4-10')).toBe(false);
  });

  it('parses hour/minute strictly with optional 24:00 support', () => {
    expect(parseHourMinute('9:05')).toEqual({ hour: 9, minute: 5, totalMinutes: 545 });
    expect(parseHourMinute('00:00')).toEqual({ hour: 0, minute: 0, totalMinutes: 0 });
    expect(parseHourMinute('23:59')).toEqual({ hour: 23, minute: 59, totalMinutes: 1439 });
    expect(parseHourMinute('24:00')).toBeNull();
    expect(parseHourMinute('24:00', { allow24: true })).toEqual({ hour: 24, minute: 0, totalMinutes: 1440 });
    expect(parseHourMinute('24:01', { allow24: true })).toBeNull();
    expect(parseHourMinute('25:99')).toBeNull();
    expect(parseHourMinute('bad')).toBeNull();
    expect(parseHourMinute('09:05:60')).toBeNull();
  });

  it('formats local date and clock time from ISO/Date/Dayjs safely', () => {
    expect(formatLocalDateFromIso('2026-04-10')).toBe('2026-04-10');
    expect(formatLocalDateFromIso('2026-02-30')).toBe('');
    expect(formatLocalDateFromIso('2026-02-30T10:00:00.000Z')).toBe('');
    const earlyLocal = new Date(2026, 3, 11, 2, 15, 0);
    expect(formatLocalDateFromIso(earlyLocal.toISOString(), 4)).toBe('2026-04-10');
    expect(formatLocalDateFromIso(earlyLocal.toISOString(), 0)).toBe('2026-04-11');
    expect(formatLocalClockTime(earlyLocal.toISOString())).toBe('02:15');
    expect(formatLocalClockTime('not-a-date')).toBe('');
    expect(formatLocalDateFromIso(null)).toBe('');
  });

  it('resolves logical datetime and logical day minutes consistently', () => {
    const logicalDt = resolveLogicalDateTime('2026-04-10', '01:30', 4, 'logical');
    expect(logicalDt.format('YYYY-MM-DD HH:mm')).toBe('2026-04-11 01:30');

    const physicalDt = resolveLogicalDateTime('2026-04-10', '01:30', 4, 'physical');
    expect(physicalDt.format('YYYY-MM-DD HH:mm')).toBe('2026-04-10 01:30');

    expect(resolveLogicalDateTime('2026-02-30', '01:30', 4, 'logical').isValid()).toBe(false);
    expect(toLogicalDayMinutes('01:00', 4)).toBe(1500);
    expect(toLogicalDayMinutes('09:00', 4)).toBe(540);
    expect(toLogicalDayMinutes('invalid', 4)).toBe(Number.POSITIVE_INFINITY);
  });

  it('computes 24h circular mean and standard deviation across midnight and noon', () => {
    const midnightMean = computeCircularMeanMinutes([23 * 60 + 30, 30]);
    expect(midnightMean).not.toBeNull();
    expect(midnightMean!).toBeCloseTo(0, 6);

    const midnightStd = computeCircularStdDevMinutes([23 * 60 + 30, 30]);
    expect(midnightStd).not.toBeNull();
    expect(midnightStd!).toBeCloseTo(30, 6);

    const noonMean = computeCircularMeanMinutes([11 * 60 + 30, 12 * 60 + 30]);
    expect(noonMean).not.toBeNull();
    expect(noonMean!).toBeCloseTo(12 * 60, 6);

    const noonStd = computeCircularStdDevMinutes([11 * 60 + 30, 12 * 60 + 30]);
    expect(noonStd).not.toBeNull();
    expect(noonStd!).toBeCloseTo(30, 6);

    expect(computeCircularStdDevMinutes([60])).toBeNull();
    expect(computeCircularMeanMinutes([])).toBeNull();
  });
});
