// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { FocusLog, Habit, HabitRecord } from '../types';
import {
  findActiveHabitRecord,
  isActiveFocusLog,
  isActiveHabit,
  isActiveHabitRecord,
  isActiveSyncEntity,
} from './syncFilters';

describe('syncFilters malformed element resilience', () => {
  it('returns false safely for null or undefined collection items', () => {
    expect(isActiveSyncEntity(null)).toBe(false);
    expect(isActiveSyncEntity(undefined)).toBe(false);
    expect(isActiveSyncEntity({ deletedAt: null })).toBe(true);
    expect(isActiveSyncEntity({ deletedAt: '2026-04-20T00:00:00.000Z' })).toBe(false);

    expect(isActiveHabit(null)).toBe(false);
    expect(isActiveHabit(undefined)).toBe(false);
    expect(isActiveHabit({ id: 'h1', archived: true, deletedAt: null } as Habit)).toBe(false);
    expect(isActiveHabit({ id: 'h2', archived: false, deletedAt: null } as Habit)).toBe(true);

    expect(isActiveHabitRecord(null)).toBe(false);
    expect(isActiveHabitRecord(undefined)).toBe(false);
    expect(isActiveFocusLog(null)).toBe(false);
    expect(isActiveFocusLog(undefined)).toBe(false);
    expect(isActiveFocusLog({ id: 'fl-1', deletedAt: null } as FocusLog)).toBe(true);
    expect(isActiveFocusLog({ id: 'fl-2', deletedAt: '2026-04-20T00:00:00.000Z' } as FocusLog)).toBe(false);
  });

  it('skips null/undefined entries and handles non-array input in findActiveHabitRecord', () => {
    expect(findActiveHabitRecord(null as unknown as HabitRecord[], 'h1', '2026-04-20')).toBeUndefined();

    const records = [
      null as unknown as HabitRecord,
      undefined as unknown as HabitRecord,
      {
        id: 'r1',
        habitId: 'h1',
        date: '2026-04-20',
        completed: true,
        value: 1,
        updatedAt: '2026-04-20T08:00:00.000Z',
        deletedAt: null,
      } as HabitRecord,
      {
        id: 'r2',
        habitId: 'h1',
        date: '2026-04-20',
        completed: true,
        value: 2,
        updatedAt: '2026-04-20T12:00:00.000Z',
        deletedAt: '2026-04-20T13:00:00.000Z',
      } as HabitRecord,
      {
        id: 'r3',
        habitId: 'h1',
        date: '2026-04-20',
        completed: true,
        value: 3,
        updatedAt: '2026-04-20T10:00:00.000Z',
        deletedAt: null,
      } as HabitRecord,
    ];

    const latest = findActiveHabitRecord(records, 'h1', '2026-04-20');
    expect(latest?.id).toBe('r3');
    expect(latest?.value).toBe(3);
  });
});
