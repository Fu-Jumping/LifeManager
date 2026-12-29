import dayjs from 'dayjs';
import { describe, expect, it } from 'vitest';
import {
  computeCircularMeanMinutes,
  computeCircularStdDevMinutes,
  diffCalendarDaysUtc,
  formatLocalClockTime,
  formatLocalDateFromIso,
  formatLogicalDate,
  isLogicalToday,
  isValidCalendarDate,
  normalizeDayStartHour,
  parseHourMinute,
  parsePureCalendarDateParts,
  resolveLogicalDate,
  resolveLogicalDateTime,
  resolveYearWeekNumber,
  parseStrictDateInput,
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

  it('parses valid calendar date parts and rejects invalid dates', () => {
    expect(parsePureCalendarDateParts('2026-04-10')).toEqual({
      year: 2026,
      month: 4,
      day: 10,
    });
    expect(parsePureCalendarDateParts('2024-02-29')).toEqual({
      year: 2024,
      month: 2,
      day: 29,
    });
    expect(parsePureCalendarDateParts('2025-02-29')).toBeNull();
    expect(parsePureCalendarDateParts('2026-02-30')).toBeNull();
    expect(parsePureCalendarDateParts('2026-13-01')).toBeNull();
    expect(parsePureCalendarDateParts('2026-4-10')).toBeNull();
    expect(parsePureCalendarDateParts(' 2026-04-10')).toBeNull();
    expect(parsePureCalendarDateParts('')).toBeNull();
  });

  it('computes exact UTC calendar day differences immune to leap years and DST dates', () => {
    expect(diffCalendarDaysUtc('2026-04-10', '2026-04-10')).toBe(0);
    expect(diffCalendarDaysUtc('2026-04-10', '2026-04-15')).toBe(5);
    expect(diffCalendarDaysUtc('2026-04-15', '2026-04-10')).toBe(-5);
    // Leap vs non-leap February transitions
    expect(diffCalendarDaysUtc('2024-02-28', '2024-03-01')).toBe(2);
    expect(diffCalendarDaysUtc('2025-02-28', '2025-03-01')).toBe(1);
    // US & EU DST spring-forward / fall-back boundaries
    expect(diffCalendarDaysUtc('2026-03-07', '2026-03-09')).toBe(2);
    expect(diffCalendarDaysUtc('2026-10-31', '2026-11-02')).toBe(2);
    expect(diffCalendarDaysUtc('2026-03-28', '2026-03-30')).toBe(2);
    // Invalid dates return null
    expect(diffCalendarDaysUtc('2026-02-30', '2026-03-01')).toBeNull();
    expect(diffCalendarDaysUtc('2026-03-01', 'bad')).toBeNull();
  });

  it('rejects out-of-range times in ISO T-separated, fractional-second, and timezone-offset strings (TM-34)', () => {
    expect(parseStrictDateInput('2026-03-08T25:00:00')).toBeNull();
    expect(parseStrictDateInput('2026-03-08T02:99:00')).toBeNull();
    expect(parseStrictDateInput('2026-03-08 25:30:45.123')).toBeNull();
    expect(parseStrictDateInput('2026-03-08T12:00:60.000Z')).toBeNull();
    expect(parseStrictDateInput('2026-03-08T12:00:00+25:00')).toBeNull();
    expect(parseStrictDateInput('2026-03-08T12:00:00-05:99')).toBeNull();
    expect(parseStrictDateInput('2026-03-08Tabc')).toBeNull();

    const validLocalMs = parseStrictDateInput('2026-03-08 02:30:45.123');
    expect(validLocalMs?.isValid()).toBe(true);
    expect(validLocalMs?.format('YYYY-MM-DD HH:mm:ss.SSS')).toBe('2026-03-08 02:30:45.123');

    const validIsoZ = parseStrictDateInput('2026-03-08T02:30:45.500Z');
    expect(validIsoZ?.isValid()).toBe(true);
    const validIsoOffset = parseStrictDateInput('2026-03-08T23:59:59+08:00');
    expect(validIsoOffset?.isValid()).toBe(true);
  });

  it('computes year week numbers consistently for ISO Monday-start and Sunday-start weeks', () => {
    // ISO Monday-start (startOfWeek = 1)
    expect(resolveYearWeekNumber('2025-12-28', 1)).toEqual({ year: 2025, week: 52 });
    expect(resolveYearWeekNumber('2025-12-29', 1)).toEqual({ year: 2026, week: 1 });
    expect(resolveYearWeekNumber('2026-01-01', 1)).toEqual({ year: 2026, week: 1 });
    expect(resolveYearWeekNumber('2027-01-01', 1)).toEqual({ year: 2026, week: 53 });
    expect(resolveYearWeekNumber('2027-01-03', 1)).toEqual({ year: 2026, week: 53 });
    expect(resolveYearWeekNumber('2027-01-04', 1)).toEqual({ year: 2027, week: 1 });

    // Sunday-start (startOfWeek = 0): week containing Jan 1 is week 1
    expect(resolveYearWeekNumber('2025-12-28', 0)).toEqual({ year: 2025, week: 53 });
    expect(resolveYearWeekNumber('2026-01-01', 0)).toEqual({ year: 2026, week: 1 });
    expect(resolveYearWeekNumber('2026-01-04', 0)).toEqual({ year: 2026, week: 2 });
    expect(resolveYearWeekNumber('2027-01-01', 0)).toEqual({ year: 2027, week: 1 }); // Jan 1 Friday
    expect(resolveYearWeekNumber('2027-01-02', 0)).toEqual({ year: 2027, week: 1 }); // Saturday
    expect(resolveYearWeekNumber('2027-01-03', 0)).toEqual({ year: 2027, week: 2 }); // Sunday
    expect(resolveYearWeekNumber('2023-01-01', 0)).toEqual({ year: 2023, week: 1 }); // Jan 1 Sunday
    expect(resolveYearWeekNumber('2023-01-08', 0)).toEqual({ year: 2023, week: 2 });
    expect(resolveYearWeekNumber('2028-01-01', 0)).toEqual({ year: 2028, week: 1 }); // Jan 1 Saturday
    expect(resolveYearWeekNumber('2028-01-02', 0)).toEqual({ year: 2028, week: 2 });

    expect(Number.isNaN(resolveYearWeekNumber('invalid', 1).week)).toBe(true);
  });
});
