import { describe, expect, it, vi } from 'vitest';
import type { Habit, HabitRecord } from '../types';
import * as dbSnapshot from '../services/dbSnapshot';
import { habitRepository } from '../repositories/habitRepository';
import {
  archiveHabit,
  createHabitCommands,
  incrementHabitRecord,
  MIN_HABIT_GOAL,
  saveHabit,
  softDeleteHabitRecord,
  upsertHabitRecord,
} from './habits';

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

  it('rejects non-positive habit goal and serializes concurrent saves (LM-068)', async () => {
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

    await expect(commands.saveHabit({
      id: 'habit-zero',
      title: 'Habit Zero',
      type: 'count',
      goal: 0,
      unit: '次',
      frequency: { type: 'daily' },
      archived: false,
      createdAt: '2026-03-23T08:00:00.000Z',
    })).rejects.toThrow(`目标数值不能小于 ${MIN_HABIT_GOAL}`);

    await expect(commands.saveHabit({
      id: 'habit-neg',
      title: 'Habit Neg',
      type: 'count',
      goal: -3,
      unit: '次',
      frequency: { type: 'daily' },
      archived: false,
      createdAt: '2026-03-23T08:00:00.000Z',
    })).rejects.toThrow(`目标数值不能小于 ${MIN_HABIT_GOAL}`);

    const [first, second] = await Promise.all([
      commands.saveHabit({
        id: 'habit-a',
        title: 'Habit A',
        type: 'count',
        goal: 2,
        unit: '次',
        frequency: { type: 'daily' },
        archived: false,
        createdAt: '2026-03-23T08:00:00.000Z',
      }),
      commands.saveHabit({
        id: 'habit-b',
        title: 'Habit B',
        type: 'count',
        goal: 3,
        unit: '次',
        frequency: { type: 'daily' },
        archived: false,
        createdAt: '2026-03-23T08:00:00.000Z',
      }),
    ]);

    expect(first.habit.goal).toBe(2);
    expect(second.habit.goal).toBe(3);
    expect(store.map((item) => item.id)).toEqual(['habit-a', 'habit-b']);
  });

  it('TASKS-10: reconciles today active HabitRecord.completed when editing habit goal or type without altering past records', async () => {
    let habits: Habit[] = [
      {
        id: 'habit-goal',
        title: '喝水',
        type: 'count',
        goal: 8,
        unit: '杯',
        frequency: { type: 'daily' },
        archived: false,
        createdAt: '2026-05-01T08:00:00.000Z',
        updatedAt: '2026-05-01T08:00:00.000Z',
        deletedAt: null,
      },
    ];
    let records: HabitRecord[] = [
      {
        id: 'rec-yesterday',
        habitId: 'habit-goal',
        date: '2026-05-09',
        value: 8,
        completed: true,
        createdAt: '2026-05-09T20:00:00.000Z',
        updatedAt: '2026-05-09T20:00:00.000Z',
        deletedAt: null,
      },
      {
        id: 'rec-today',
        habitId: 'habit-goal',
        date: '2026-05-10',
        value: 4,
        completed: false,
        createdAt: '2026-05-10T09:00:00.000Z',
        updatedAt: '2026-05-10T09:00:00.000Z',
        deletedAt: null,
      },
    ];
    const writeHabitRecords = vi.fn(async (next: HabitRecord[]) => {
      records = next;
      return next;
    });

    const commands = createHabitCommands({
      habitRepository: {
        readHabits: async () => habits,
        writeHabits: async (next) => {
          habits = next;
          return next;
        },
        readHabitRecords: async () => records,
        writeHabitRecords,
      },
    });

    const noonMay10 = new Date(2026, 4, 10, 12, 0, 0).toISOString();

    // Case A1: goal 从 8 降到 4 -> 今日 4/4 立即变为 completed: true
    const lowered = await commands.saveHabit(
      { ...habits[0], goal: 4 },
      noonMay10,
    );
    expect(lowered.habit.goal).toBe(4);
    expect(records.find((r) => r.id === 'rec-today')?.completed).toBe(true);
    expect(records.find((r) => r.id === 'rec-yesterday')?.completed).toBe(true);
    expect(writeHabitRecords).toHaveBeenCalledTimes(1);

    // Case B: goal 从 4 升到 10 -> 今日 4/10 立即变为 completed: false，且历史记录不动
    const raised = await commands.saveHabit(
      { ...habits[0], goal: 10 },
      noonMay10,
    );
    expect(raised.habit.goal).toBe(10);
    expect(records.find((r) => r.id === 'rec-today')?.completed).toBe(false);
    expect(records.find((r) => r.id === 'rec-yesterday')?.completed).toBe(true);

    // 此时再点 +1（5/10）仍为未完成，不会出现从已完成突然掉回未完成的反常
    const incremented = await commands.incrementHabitRecord(
      { habitId: 'habit-goal', date: '2026-05-10', delta: 1 },
      noonMay10,
    );
    expect(incremented.record.value).toBe(5);
    expect(incremented.record.completed).toBe(false);

    // Case A2: type 切换为 boolean -> goal 规范化为 1，今日 5 >= 1 立即变为 completed: true
    const switchedToBool = await commands.saveHabit(
      { ...habits[0], type: 'boolean', goal: 10 },
      noonMay10,
    );
    expect(switchedToBool.habit.type).toBe('boolean');
    expect(switchedToBool.habit.goal).toBe(1);
    expect(records.find((r) => r.id === 'rec-today')?.completed).toBe(true);
  });

  it('TASKS-10: uses dayStartHour logical today when reconciling HabitRecord.completed on saveHabit', async () => {
    let habits: Habit[] = [
      {
        id: 'habit-night',
        title: '夜间阅读',
        type: 'count',
        goal: 10,
        unit: '页',
        frequency: { type: 'daily' },
        archived: false,
        createdAt: '2026-05-01T08:00:00.000Z',
        updatedAt: '2026-05-01T08:00:00.000Z',
        deletedAt: null,
      },
    ];
    let records: HabitRecord[] = [
      {
        id: 'rec-logical-today',
        habitId: 'habit-night',
        date: '2026-05-09',
        value: 5,
        completed: false,
        createdAt: '2026-05-09T23:00:00.000Z',
        updatedAt: '2026-05-09T23:00:00.000Z',
        deletedAt: null,
      },
      {
        id: 'rec-physical-next',
        habitId: 'habit-night',
        date: '2026-05-10',
        value: 5,
        completed: false,
        createdAt: '2026-05-10T01:00:00.000Z',
        updatedAt: '2026-05-10T01:00:00.000Z',
        deletedAt: null,
      },
    ];

    const commands = createHabitCommands({
      habitRepository: {
        readHabits: async () => habits,
        writeHabits: async (next) => {
          habits = next;
          return next;
        },
        readHabitRecords: async () => records,
        writeHabitRecords: async (next) => {
          records = next;
          return next;
        },
      },
      appRepo: {
        readSnapshot: async () => ({
          tasks: [],
          habits,
          habitRecords: records,
          focusLogs: [],
          countdowns: [],
          journals: {},
          dailyStats: [],
          settings: { schedule: { startOfWeek: 1, dayStartHour: 4 } } as never,
        }) as unknown as Awaited<ReturnType<import('../repositories/appRepository').AppRepository['readSnapshot']>>,
      },
    });

    // 本地 2026-05-10 02:00 在 dayStartHour=4 下属于逻辑日 2026-05-09
    const twoAmLocal = new Date(2026, 4, 10, 2, 0, 0).toISOString();
    await commands.saveHabit({ ...habits[0], goal: 5 }, twoAmLocal);

    expect(records.find((r) => r.id === 'rec-logical-today')?.completed).toBe(true);
    expect(records.find((r) => r.id === 'rec-physical-next')?.completed).toBe(false);
  });

  it('HS-2: falls back to existing active record when input.id is missing or optimistic, preventing duplicate active rows', async () => {
    let records: HabitRecord[] = [
      {
        id: 'real-uuid-record',
        habitId: 'habit-1',
        date: '2026-05-10',
        value: 1,
        completed: false,
        createdAt: '2026-05-10T09:00:00.000Z',
        updatedAt: '2026-05-10T09:00:00.000Z',
        deletedAt: null,
      },
    ];
    const commands = createHabitCommands({
      habitRepository: {
        readHabits: async () => [
          {
            id: 'habit-1',
            title: '喝水',
            type: 'count',
            goal: 3,
            unit: '杯',
            frequency: { type: 'daily' },
            archived: false,
            createdAt: '2026-05-01T08:00:00.000Z',
            updatedAt: '2026-05-01T08:00:00.000Z',
            deletedAt: null,
          },
        ],
        writeHabits: async (habits) => habits,
        readHabitRecords: async () => records,
        writeHabitRecords: async (next) => {
          records = next;
          return next;
        },
      },
    });

    const updated = await commands.upsertHabitRecord(
      {
        id: 'optimistic:habit-1:2026-05-10',
        habitId: 'habit-1',
        date: '2026-05-10',
        value: 3,
      },
      '2026-05-10T09:05:00.000Z',
    );

    expect(updated.records).toHaveLength(1);
    expect(updated.record.id).toBe('real-uuid-record');
    expect(updated.record.value).toBe(3);
    expect(updated.record.completed).toBe(true);

    // When no record exists yet, an optimistic ID is never persisted literally
    const created = await commands.upsertHabitRecord(
      {
        id: 'optimistic:habit-1:2026-05-11',
        habitId: 'habit-1',
        date: '2026-05-11',
        value: 2,
      },
      '2026-05-11T09:00:00.000Z',
    );

    expect(created.record.id).not.toMatch(/^optimistic:/);
    expect(created.records).toHaveLength(2);
  });

  it('PC-2: upsertHabitRecord preserves existing HabitRecord.note when note is omitted and updates it when explicitly provided', async () => {
    let records: HabitRecord[] = [
      {
        id: 'rec-with-note',
        habitId: 'habit-1',
        date: '2026-05-10',
        value: 2,
        completed: false,
        note: '晨间AI助手记录的备注',
        createdAt: '2026-05-10T08:00:00.000Z',
        updatedAt: '2026-05-10T08:00:00.000Z',
        deletedAt: null,
      },
    ];
    const commands = createHabitCommands({
      habitRepository: {
        readHabits: async () => [
          {
            id: 'habit-1',
            title: '喝水',
            type: 'count',
            goal: 8,
            unit: '杯',
            frequency: { type: 'daily' },
            archived: false,
            createdAt: '2026-05-01T08:00:00.000Z',
            updatedAt: '2026-05-01T08:00:00.000Z',
            deletedAt: null,
          },
        ],
        writeHabits: async (habits) => habits,
        readHabitRecords: async () => records,
        writeHabitRecords: async (next) => {
          records = next;
          return next;
        },
      },
    });

    // 省略 note 更新数值时保留原有 note
    const preserved = await commands.upsertHabitRecord(
      {
        id: 'rec-with-note',
        habitId: 'habit-1',
        date: '2026-05-10',
        value: 3,
      },
      '2026-05-10T09:00:00.000Z',
    );
    expect(preserved.record.value).toBe(3);
    expect(preserved.record.note).toBe('晨间AI助手记录的备注');

    // 显式传入 note 时覆盖更新
    const updated = await commands.upsertHabitRecord(
      {
        id: 'rec-with-note',
        habitId: 'habit-1',
        date: '2026-05-10',
        value: 4,
        note: '更新后的备注',
      },
      '2026-05-10T10:00:00.000Z',
    );
    expect(updated.record.note).toBe('更新后的备注');
  });

  it('T07-15: invalidates raw db snapshot consistently across all default habit mutations', async () => {
    const habit: Habit = {
      id: 'habit-inv-1',
      title: '喝水',
      type: 'count',
      goal: 3,
      unit: '杯',
      frequency: { type: 'daily' },
      archived: false,
      createdAt: '2026-05-01T08:00:00.000Z',
      updatedAt: '2026-05-01T08:00:00.000Z',
      deletedAt: null,
    };
    let habitsStore: Habit[] = [habit];
    let recordsStore: HabitRecord[] = [];

    const invalidateSpy = vi.spyOn(dbSnapshot, 'invalidateRawDbSnapshot');
    const readHabitsSpy = vi.spyOn(habitRepository, 'readHabits').mockImplementation(async () => habitsStore);
    const writeHabitsSpy = vi.spyOn(habitRepository, 'writeHabits').mockImplementation(async (next) => {
      habitsStore = next;
      return next;
    });
    const readRecordsSpy = vi.spyOn(habitRepository, 'readHabitRecords').mockImplementation(async () => recordsStore);
    const writeRecordsSpy = vi.spyOn(habitRepository, 'writeHabitRecords').mockImplementation(async (next) => {
      recordsStore = next;
      return next;
    });

    try {
      await upsertHabitRecord({ habitId: habit.id, date: '2026-05-10', value: 1 }, '2026-05-10T08:00:00.000Z');
      expect(invalidateSpy).toHaveBeenCalledTimes(1);

      await incrementHabitRecord({ habitId: habit.id, date: '2026-05-10', delta: 1 }, '2026-05-10T08:05:00.000Z');
      expect(invalidateSpy).toHaveBeenCalledTimes(2);

      await softDeleteHabitRecord(recordsStore[0].id, '2026-05-10T08:10:00.000Z');
      expect(invalidateSpy).toHaveBeenCalledTimes(3);

      await saveHabit({ ...habit, title: '多喝温水' }, '2026-05-10T08:15:00.000Z');
      expect(invalidateSpy).toHaveBeenCalledTimes(4);

      await archiveHabit(habit.id, '2026-05-10T08:20:00.000Z');
      expect(invalidateSpy).toHaveBeenCalledTimes(5);
    } finally {
      invalidateSpy.mockRestore();
      readHabitsSpy.mockRestore();
      writeHabitsSpy.mockRestore();
      readRecordsSpy.mockRestore();
      writeRecordsSpy.mockRestore();
    }
  });

  it('LM-068: rejects habit goal below MIN_HABIT_GOAL and never marks zero value completed', async () => {
    let habitsStore: Habit[] = [];
    let recordsStore: HabitRecord[] = [];
    const commands = createHabitCommands({
      habitRepository: {
        readHabits: async () => habitsStore,
        writeHabits: async (next) => {
          habitsStore = next;
          return next;
        },
        readHabitRecords: async () => recordsStore,
        writeHabitRecords: async (next) => {
          recordsStore = next;
          return next;
        },
      },
    });

    const baseHabit: Habit = {
      id: 'habit-tiny-goal',
      title: '喝水',
      type: 'count',
      goal: 1e-7,
      unit: '杯',
      frequency: { type: 'daily' },
      archived: false,
      color: '#1677ff',
      createdAt: '2026-05-01T08:00:00.000Z',
      updatedAt: '2026-05-01T08:00:00.000Z',
      deletedAt: null,
    };

    await expect(commands.saveHabit(baseHabit, '2026-05-01T08:00:00.000Z')).rejects.toThrow(`目标数值不能小于 ${MIN_HABIT_GOAL}`);
    await expect(commands.saveHabit({ ...baseHabit, goal: 0 }, '2026-05-01T08:00:00.000Z')).rejects.toThrow(`目标数值不能小于 ${MIN_HABIT_GOAL}`);

    // 兼容历史库里残留 goal=0 的记录：打卡值为 0 时不得自动判定已完成
    habitsStore = [{ ...baseHabit, goal: 0 }];
    const upserted = await commands.upsertHabitRecord(
      { habitId: baseHabit.id, date: '2026-05-10', value: 0 },
      '2026-05-10T08:00:00.000Z',
    );
    expect(upserted.record.completed).toBe(false);
  });

  it('TM-74: rejects invalid calendar date and future date respecting dayStartHour', async () => {
    const habit: Habit = {
      id: 'h-date-guard',
      title: '早起',
      type: 'boolean',
      goal: 1,
      unit: '次',
      frequency: { type: 'daily' },
      archived: false,
      createdAt: '2026-05-01T00:00:00.000Z',
    };
    const commands = createHabitCommands({
      habitRepository: {
        readHabits: async () => [habit],
        writeHabits: async (next) => next,
        readHabitRecords: async () => [],
        writeHabitRecords: async (next) => next,
      },
      appRepo: {
        readSnapshot: async () => ({ settings: { schedule: { dayStartHour: 4 } } }),
      } as any,
    });

    const earlyAmMay10 = new Date(2026, 4, 10, 2, 0, 0).toISOString(); // logical today = 2026-05-09
    await expect(
      commands.upsertHabitRecord({ habitId: habit.id, date: '2026-02-30', value: 1 }, earlyAmMay10),
    ).rejects.toThrow('打卡日期格式无效');
    await expect(
      commands.upsertHabitRecord({ habitId: habit.id, date: '2026-05-10', value: 1 }, earlyAmMay10),
    ).rejects.toThrow('未来日期不可打卡');
    await expect(
      commands.incrementHabitRecord({ habitId: habit.id, date: '2026-05-10', delta: 1 }, earlyAmMay10),
    ).rejects.toThrow('未来日期不可打卡');

    const valid = await commands.upsertHabitRecord({ habitId: habit.id, date: '2026-05-09', value: 1 }, earlyAmMay10);
    expect(valid.record.date).toBe('2026-05-09');
  });

  it('clears existing deletedAt tombstone when saveHabit explicitly passes deletedAt: null, while preserving tombstone when omitted', async () => {
    let habitsStore: Habit[] = [
      {
        id: 'habit-tombstone',
        title: '冥想',
        type: 'boolean',
        goal: 1,
        unit: '次',
        frequency: { type: 'daily' },
        archived: true,
        createdAt: '2026-05-01T08:00:00.000Z',
        updatedAt: '2026-05-08T08:00:00.000Z',
        deletedAt: '2026-05-08T08:00:00.000Z',
      },
    ];
    const commands = createHabitCommands({
      habitRepository: {
        readHabits: async () => habitsStore,
        writeHabits: async (next) => {
          habitsStore = next;
          return next;
        },
        readHabitRecords: async () => [],
        writeHabitRecords: async (next) => next,
      },
    });

    const preserved = await commands.saveHabit(
      {
        ...habitsStore[0],
        deletedAt: undefined,
        title: '冥想（仍软删）',
      },
      '2026-05-09T08:00:00.000Z',
    );
    expect(preserved.habit.deletedAt).toBe('2026-05-08T08:00:00.000Z');

    const restored = await commands.saveHabit(
      {
        ...habitsStore[0],
        archived: false,
        deletedAt: null,
      },
      '2026-05-10T08:00:00.000Z',
    );
    expect(restored.habit.deletedAt).toBeNull();
    expect(habitsStore[0].deletedAt).toBeNull();
  });

  it('normalizes and deduplicates weekly/monthly frequency.days in saveHabit', async () => {
    let habitsStore: Habit[] = [];
    const commands = createHabitCommands({
      habitRepository: {
        readHabits: async () => habitsStore,
        writeHabits: async (next) => {
          habitsStore = next;
          return next;
        },
        readHabitRecords: async () => [],
        writeHabitRecords: async (next) => next,
      },
    });

    const weeklyRes = await commands.saveHabit(
      {
        id: 'h-freq-weekly',
        title: '周频去重',
        type: 'boolean',
        goal: 1,
        unit: '次',
        frequency: { type: 'weekly', days: [7, 1, 0, 1, 9, -1] },
        archived: false,
        createdAt: '2026-05-01T08:00:00.000Z',
      },
      '2026-05-01T08:00:00.000Z',
    );
    expect(weeklyRes.habit.frequency).toEqual({ type: 'weekly', days: [0, 1] });

    const monthlyRes = await commands.saveHabit(
      {
        id: 'h-freq-monthly',
        title: '月频去重',
        type: 'boolean',
        goal: 1,
        unit: '次',
        frequency: { type: 'monthly', days: [15, 1, 15, 0, 32] },
        archived: false,
        createdAt: '2026-05-01T08:00:00.000Z',
      },
      '2026-05-01T08:00:00.000Z',
    );
    expect(monthlyRes.habit.frequency).toEqual({ type: 'monthly', days: [1, 15] });
  });

  it('R4: rejects null/empty/boolean frequency.days coercion, preserves existing goal on partial saveHabit, guards mismatched record id, and deduplicates duplicate active habitRecords', async () => {
    let habitsStore: Habit[] = [
      {
        id: 'h-count',
        title: '喝水',
        type: 'count',
        goal: 8,
        unit: '杯',
        frequency: { type: 'daily' },
        archived: false,
        createdAt: '2026-05-01T08:00:00.000Z',
        updatedAt: '2026-05-01T08:00:00.000Z',
        deletedAt: null,
      },
      {
        id: 'h-other',
        title: '阅读',
        type: 'count',
        goal: 30,
        unit: '分钟',
        frequency: { type: 'daily' },
        archived: false,
        createdAt: '2026-05-01T08:00:00.000Z',
        updatedAt: '2026-05-01T08:00:00.000Z',
        deletedAt: null,
      },
    ];
    let recordsStore: HabitRecord[] = [
      {
        id: 'rec-other-habit',
        habitId: 'h-other',
        date: '2026-05-10',
        value: 20,
        completed: false,
        createdAt: '2026-05-10T07:00:00.000Z',
        updatedAt: '2026-05-10T07:00:00.000Z',
        deletedAt: null,
      },
      {
        id: 'rec-dup-1',
        habitId: 'h-count',
        date: '2026-05-10',
        value: 2,
        completed: false,
        createdAt: '2026-05-10T07:00:00.000Z',
        updatedAt: '2026-05-10T07:00:00.000Z',
        deletedAt: null,
      },
      {
        id: 'rec-dup-2',
        habitId: 'h-count',
        date: '2026-05-10',
        value: 3,
        completed: false,
        createdAt: '2026-05-10T07:05:00.000Z',
        updatedAt: '2026-05-10T07:05:00.000Z',
        deletedAt: null,
      },
    ];
    const commands = createHabitCommands({
      habitRepository: {
        readHabits: async () => habitsStore,
        writeHabits: async (next) => {
          habitsStore = next;
          return next;
        },
        readHabitRecords: async () => recordsStore,
        writeHabitRecords: async (next) => {
          recordsStore = next;
          return next;
        },
      },
    });

    // 1. Garbage values in frequency.days must NOT coerce null/''/false -> 0 or true -> 1; '7' maps to 0
    const savedFreq = await commands.saveHabit(
      {
        ...habitsStore[0],
        goal: undefined as any,
        frequency: { type: 'weekly', days: [null, '', false, true, '7', '2'] as any },
      },
      '2026-05-10T08:00:00.000Z',
    );
    expect(savedFreq.habit.frequency).toEqual({ type: 'weekly', days: [0, 2] });
    expect(savedFreq.habit.goal).toBe(8);

    // 2. Passing another habit's record id does not overwrite that other habit's record,
    //    and duplicate active records for (h-count, 2026-05-10) are deduplicated
    const upserted = await commands.upsertHabitRecord(
      {
        id: 'rec-other-habit',
        habitId: 'h-count',
        date: '2026-05-10',
        value: 5,
      },
      '2026-05-10T09:00:00.000Z',
    );
    expect(upserted.record.habitId).toBe('h-count');
    expect(recordsStore.find((r) => r.id === 'rec-other-habit')).toMatchObject({
      habitId: 'h-other',
      value: 20,
      deletedAt: null,
    });
    const activeForCount = recordsStore.filter(
      (r) => r.habitId === 'h-count' && r.date === '2026-05-10' && !r.deletedAt,
    );
    expect(activeForCount).toHaveLength(1);
    expect(activeForCount[0].value).toBe(5);
  });
});
