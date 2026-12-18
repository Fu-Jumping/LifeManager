import { describe, expect, it, vi } from 'vitest';
import type { Habit, HabitRecord } from '../types';
import { createHabitCommands } from './habits';

describe('habit commands', () => {
  it('saves a habit by id and refreshes its updatedAt metadata', async () => {
    const existingHabit: Habit = {
      id: 'habit-1',
      title: 'Walk',
      type: 'count',
      goal: 1,
      unit: '次',
      frequency: { type: 'daily' },
      archived: false,
      color: '#1677ff',
      createdAt: '2026-03-23T09:00:00.000Z',
      updatedAt: '2026-03-23T09:05:00.000Z',
      deletedAt: null,
    };
    const writeHabits = vi.fn();
    const commands = createHabitCommands({
      habitRepository: {
        readHabits: async () => [existingHabit],
        writeHabits: async (habits) => {
          writeHabits(habits);
          return habits;
        },
        readHabitRecords: async () => [],
        writeHabitRecords: async (records) => records,
      },
    });

    const result = await commands.saveHabit(
      {
        ...existingHabit,
        title: 'Walk outside',
      },
      '2026-03-23T10:00:00.000Z',
    );

    expect(writeHabits).toHaveBeenCalledWith([
      {
        ...existingHabit,
        title: 'Walk outside',
        updatedAt: '2026-03-23T10:00:00.000Z',
        deletedAt: null,
      },
    ]);
    expect(result.habit).toEqual({
      ...existingHabit,
      title: 'Walk outside',
      updatedAt: '2026-03-23T10:00:00.000Z',
      deletedAt: null,
    });
    expect(result.created).toBe(false);
  });

  it('archives a habit with tombstone metadata instead of removing it', async () => {
    const existingHabit: Habit = {
      id: 'habit-1',
      title: 'Walk',
      type: 'count',
      goal: 1,
      unit: '次',
      frequency: { type: 'daily' },
      archived: false,
      color: '#1677ff',
      createdAt: '2026-03-23T09:00:00.000Z',
      updatedAt: '2026-03-23T09:05:00.000Z',
      deletedAt: null,
    };
    const writeHabits = vi.fn();
    const commands = createHabitCommands({
      habitRepository: {
        readHabits: async () => [existingHabit],
        writeHabits: async (habits) => {
          writeHabits(habits);
          return habits;
        },
        readHabitRecords: async () => [],
        writeHabitRecords: async (records) => records,
      },
    });

    const result = await commands.archiveHabit('habit-1', '2026-03-23T10:00:00.000Z');

    expect(writeHabits).toHaveBeenCalledWith([
      {
        ...existingHabit,
        archived: true,
        updatedAt: '2026-03-23T10:00:00.000Z',
        deletedAt: '2026-03-23T10:00:00.000Z',
      },
    ]);
    expect(result.changed).toBe(true);
    expect(result.habit).toEqual({
      ...existingHabit,
      archived: true,
      updatedAt: '2026-03-23T10:00:00.000Z',
      deletedAt: '2026-03-23T10:00:00.000Z',
    });
  });

  it('prefers the active habit record over older tombstones when upserting by habit/date', async () => {
    const records: HabitRecord[] = [
      {
        id: 'deleted-record',
        habitId: 'habit-1',
        date: '2026-03-23',
        value: 1,
        completed: true,
        createdAt: '2026-03-23T08:00:00.000Z',
        updatedAt: '2026-03-23T08:30:00.000Z',
        deletedAt: '2026-03-23T09:00:00.000Z',
      },
      {
        id: 'active-record',
        habitId: 'habit-1',
        date: '2026-03-23',
        value: 2,
        completed: true,
        createdAt: '2026-03-23T09:30:00.000Z',
        updatedAt: '2026-03-23T09:45:00.000Z',
        deletedAt: null,
      },
    ];
    const writeHabitRecords = vi.fn();
    const commands = createHabitCommands({
      habitRepository: {
        readHabits: async () => [
          {
            id: 'habit-1',
            title: 'Walk',
            type: 'count',
            goal: 2,
            unit: '次',
            frequency: { type: 'daily' },
            archived: false,
            createdAt: '2026-03-23T08:00:00.000Z',
            updatedAt: '2026-03-23T08:00:00.000Z',
            deletedAt: null,
          },
        ],
        writeHabits: async (habits) => habits,
        readHabitRecords: async () => records,
        writeHabitRecords: async (nextRecords) => {
          writeHabitRecords(nextRecords);
          return nextRecords;
        },
      },
    });

    const result = await commands.upsertHabitRecord(
      {
        habitId: 'habit-1',
        date: '2026-03-23',
        value: 3,
      },
      '2026-03-23T10:00:00.000Z',
    );

    expect(result.record.id).toBe('active-record');
    expect(writeHabitRecords).toHaveBeenCalledWith([
      records[0],
      {
        ...records[1],
        value: 3,
        completed: true,
        updatedAt: '2026-03-23T10:00:00.000Z',
        deletedAt: null,
      },
    ]);
  });

  it('normalizes empty or non-positive habit goal to 1 and serializes concurrent saves', async () => {
    let store: Habit[] = [];
    const commands = createHabitCommands({
      habitRepository: {
        readHabits: async () => {
          const snapshot = [...store];
          await new Promise((resolve) => setTimeout(resolve, 10));
          return snapshot;
        },
        writeHabits: async (habits) => {
          store = habits;
          return habits;
        },
        readHabitRecords: async () => [],
        writeHabitRecords: async (records) => records,
      },
    });

    const [first, second] = await Promise.all([
      commands.saveHabit({
        id: 'habit-a',
        title: 'Habit A',
        type: 'count',
        goal: 0,
        unit: '次',
        frequency: { type: 'daily' },
        archived: false,
        createdAt: '2026-03-23T08:00:00.000Z',
      }),
      commands.saveHabit({
        id: 'habit-b',
        title: 'Habit B',
        type: 'count',
        goal: -3,
        unit: '次',
        frequency: { type: 'daily' },
        archived: false,
        createdAt: '2026-03-23T08:00:00.000Z',
      }),
    ]);

    expect(first.habit.goal).toBe(1);
    expect(second.habit.goal).toBe(1);
    expect(store.map((item) => item.id)).toEqual(['habit-a', 'habit-b']);
  });
});
