// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { ReflectionLetter } from '../types';
import {
  isWeeklyReflectionDue,
  markWeeklyReflectionPrompted,
  REFLECTION_SCHEDULE_WEEKDAY_OPTIONS,
  weekdayToDayOfWeek,
} from './weeklyReflectionSchedule';

const createLetter = (overrides: Partial<ReflectionLetter> = {}): ReflectionLetter => ({
  id: 'letter-1',
  weekStart: '2026-03-10',
  weekEnd: '2026-03-16',
  generatedAt: '2026-03-16T20:00:00.000Z',
  observations: [],
  suggestedAction: { title: '行动', status: 'suggested' },
  encouragement: '加油',
  privacyLevel: 'S1-local',
  derivedFrom: [],
  createdAt: '2026-03-16T20:00:00.000Z',
  updatedAt: '2026-03-16T20:00:00.000Z',
  deletedAt: null,
  ...overrides,
});

describe('weekly reflection schedule', () => {
  it('offers exactly the four approved weekdays (friday/saturday/sunday/monday)', () => {
    expect(REFLECTION_SCHEDULE_WEEKDAY_OPTIONS.map((option) => option.value)).toEqual([
      'friday',
      'saturday',
      'sunday',
      'monday',
    ]);
    expect(weekdayToDayOfWeek('friday')).toBe(5);
    expect(weekdayToDayOfWeek('saturday')).toBe(6);
    expect(weekdayToDayOfWeek('sunday')).toBe(0);
    expect(weekdayToDayOfWeek('monday')).toBe(1);
  });

  it('is due only on the configured weekday', () => {
    const schedule = { enabled: true, weekday: 'friday' as const, lastPromptedDate: null };

    expect(isWeeklyReflectionDue(schedule, '2026-03-13', [])).toBe(true);
    expect(isWeeklyReflectionDue(schedule, '2026-03-14', [])).toBe(false);
    expect(isWeeklyReflectionDue(schedule, '2026-03-16', [])).toBe(false);
  });

  it('does not fire when disabled or already prompted the same day', () => {
    expect(isWeeklyReflectionDue({ enabled: false, weekday: 'friday' }, '2026-03-13', [])).toBe(false);
    expect(
      isWeeklyReflectionDue(
        { enabled: true, weekday: 'friday', lastPromptedDate: '2026-03-13' },
        '2026-03-13',
        [],
      ),
    ).toBe(false);
  });

  it('does not fire when a reflection letter already covers today', () => {
    const letters = [createLetter({ weekStart: '2026-03-10', weekEnd: '2026-03-16' })];

    expect(isWeeklyReflectionDue({ enabled: true, weekday: 'monday' }, '2026-03-16', letters)).toBe(false);
    expect(isWeeklyReflectionDue({ enabled: true, weekday: 'monday' }, '2026-03-16', [])).toBe(true);
  });

  it('ignores deleted letters when checking coverage', () => {
    const letters = [createLetter({ deletedAt: '2026-03-16T21:00:00.000Z' })];

    expect(isWeeklyReflectionDue({ enabled: true, weekday: 'monday' }, '2026-03-16', letters)).toBe(true);
  });

  it('marks the prompted date for the given day', () => {
    expect(markWeeklyReflectionPrompted(null, '2026-03-13')).toEqual({
      enabled: false,
      weekday: 'sunday',
      lastPromptedDate: '2026-03-13',
    });
    expect(
      markWeeklyReflectionPrompted({ enabled: true, weekday: 'friday' }, '2026-03-13'),
    ).toEqual({
      enabled: true,
      weekday: 'friday',
      lastPromptedDate: '2026-03-13',
    });
  });
});
