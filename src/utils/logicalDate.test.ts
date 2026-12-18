import dayjs from 'dayjs';
import { describe, expect, it } from 'vitest';
import {
  formatLogicalDate,
  isLogicalToday,
  normalizeDayStartHour,
  resolveLogicalDate,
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
});
