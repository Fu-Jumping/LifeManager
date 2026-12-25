import { describe, expect, it } from 'vitest';
import type { Habit, HabitRecord } from '../types';
import { calculateHabitStreak, isHabitDueOnDate } from './habitSchedule';

const makeHabit = (overrides: Partial<Habit> = {}): Habit => ({
  id: 'habit-1',
  title: '习惯',
  type: 'boolean',
  goal: 1,
  unit: '次',
  frequency: { type: 'daily' },
  archived: false,
  createdAt: '2026-01-01T08:00:00.000Z',
  ...overrides,
});

const makeRecord = (date: string, completed = true, overrides: Partial<HabitRecord> = {}): HabitRecord => ({
  id: `rec-${date}`,
  habitId: 'habit-1',
  date,
  value: completed ? 1 : 0,
  completed,
  ...overrides,
});

describe('habitSchedule', () => {
  it('handles daily, weekly (including 7 as Sunday), monthly end-of-month clamping, and archived/deleted habits', () => {
    expect(isHabitDueOnDate(makeHabit(), '2026-05-10')).toBe(true);
    expect(isHabitDueOnDate(makeHabit({ archived: true }), '2026-05-10')).toBe(false);
    expect(isHabitDueOnDate(makeHabit({ deletedAt: '2026-05-09T00:00:00.000Z' }), '2026-05-10')).toBe(false);

    const weekly = makeHabit({ frequency: { type: 'weekly', days: [1, 3, 7] } });
    expect(isHabitDueOnDate(weekly, '2026-05-10')).toBe(true); // Sunday
    expect(isHabitDueOnDate(weekly, '2026-05-11')).toBe(true); // Monday
    expect(isHabitDueOnDate(weekly, '2026-05-12')).toBe(false); // Tuesday

    const monthly31 = makeHabit({ frequency: { type: 'monthly', days: [31] } });
    expect(isHabitDueOnDate(monthly31, '2026-01-31')).toBe(true);
    expect(isHabitDueOnDate(monthly31, '2026-02-28')).toBe(true);
    expect(isHabitDueOnDate(monthly31, '2026-02-27')).toBe(false);
    expect(isHabitDueOnDate(monthly31, '2026-04-30')).toBe(true);
    expect(isHabitDueOnDate(monthly31, '2024-02-29')).toBe(true);
    expect(isHabitDueOnDate(monthly31, '2024-02-28')).toBe(false);
  });

  it('normalizes custom interval createdAt to logical day start and uses stable fallback anchor when createdAt is missing', () => {
    const customEvening = makeHabit({
      frequency: { type: 'custom', interval: 2 },
      createdAt: new Date(2026, 3, 10, 18, 0, 0).toISOString(),
    });
    expect(isHabitDueOnDate(customEvening, '2026-04-10', 0)).toBe(true);
    expect(isHabitDueOnDate(customEvening, '2026-04-11', 0)).toBe(false);
    expect(isHabitDueOnDate(customEvening, '2026-04-12', 0)).toBe(true);

    const customEarlyMorning = makeHabit({
      frequency: { type: 'custom', interval: 2 },
      createdAt: new Date(2026, 3, 11, 2, 0, 0).toISOString(),
    });
    // dayStartHour=4 => logical created date is 2026-04-10
    expect(isHabitDueOnDate(customEarlyMorning, '2026-04-10', 4)).toBe(true);
    expect(isHabitDueOnDate(customEarlyMorning, '2026-04-11', 4)).toBe(false);
    expect(isHabitDueOnDate(customEarlyMorning, '2026-04-12', 4)).toBe(true);

    // T07-12: 缺少 createdAt 时不退化为每天到期，而是回退到稳定锚点（updatedAt 或 1970-01-01）按 interval=2 交替
    const noCreatedAt = makeHabit({
      frequency: { type: 'custom', interval: 2 },
      createdAt: '',
    });
    expect(isHabitDueOnDate(noCreatedAt, '2026-04-12')).toBe(false);
    expect(isHabitDueOnDate(noCreatedAt, '2026-04-13')).toBe(true);

    const fallbackToUpdatedAt = makeHabit({
      frequency: { type: 'custom', interval: 3 },
      createdAt: '',
      updatedAt: '2026-04-10T09:00:00.000Z',
    });
    expect(isHabitDueOnDate(fallbackToUpdatedAt, '2026-04-10')).toBe(true);
    expect(isHabitDueOnDate(fallbackToUpdatedAt, '2026-04-11')).toBe(false);
    expect(isHabitDueOnDate(fallbackToUpdatedAt, '2026-04-13')).toBe(true);
  });

  it('calculates habit streak skipping non-due days and preserving yesterday when today is incomplete', () => {
    const mwfHabit = makeHabit({
      frequency: { type: 'weekly', days: [1, 3, 5] },
      createdAt: '2026-05-01T00:00:00.000Z',
    });
    // 2026-05-11 (Mon), 2026-05-13 (Wed), 2026-05-15 (Fri)
    const records: HabitRecord[] = [
      makeRecord('2026-05-11', true),
      makeRecord('2026-05-13', true),
      makeRecord('2026-05-15', true),
    ];

    // On Sat 2026-05-16 (not due), streak stays 3
    expect(calculateHabitStreak(mwfHabit, records, '2026-05-16')).toBe(3);
    // On Mon 2026-05-18 (due, not yet checked in), streak carries 3
    expect(calculateHabitStreak(mwfHabit, records, '2026-05-18')).toBe(3);
    // After checking in Mon 2026-05-18, streak becomes 4
    expect(calculateHabitStreak(mwfHabit, [...records, makeRecord('2026-05-18', true)], '2026-05-18')).toBe(4);
    // On Tue 2026-05-19 after missing Mon 2026-05-18, streak resets to 0
    expect(calculateHabitStreak(mwfHabit, records, '2026-05-19')).toBe(0);
  });
});
