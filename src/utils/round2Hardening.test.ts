import { describe, expect, it, vi } from 'vitest';
import { computeFocusMutationDraft } from '../commands/focus';
import { createHabitCommands } from '../commands/habits';
import { createTaskProgressCommands } from '../commands/taskProgress';
import { getWeekRange } from '../pages/AIAssistant/utils/aiAssistantPageHelpers';
import { resolveTasksForDateRange } from '../services/recurringTasks';
import type { DBData, FocusLog, Habit, HabitRecord, ProgressRecord, Task } from '../types';
import { isFocusLogCrossMidnight, resolveFocusLogAbsoluteInterval } from './focusLogForm';
import { resolveSemesterWeekNumber } from './semesterWeek';
import { safeLocalStorageRemoveItem, safeLocalStorageSetItem } from './storage';
import { isSafeExternalLinkUrl, isSafeImageSrc, localMediaSourceToFilePath } from './urlUtils';

const createBaseSnapshot = (): DBData => ({
  tasks: [],
  taskOccurrences: [],
  progressRecords: [],
  journals: {},
  habits: [],
  habitRecords: [],
  focusLogs: [],
  dailyStats: {},
  sleepRecords: [],
  dietRecords: [],
  dietFavorites: [],
  waterRecords: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  countdowns: [],
  weeklyReviews: [],
  reflectionLetters: [],
  settings: {
    general: { username: '测试用户', theme: 'emerald' },
    companion: { enabled: true },
    schedule: { startOfWeek: 1, dayStartHour: 0, showWeekend: true },
    focus: {
      defaultDuration: 25,
      allowManualEntry: true,
      pomodoro: {
        workDuration: 25,
        shortBreakDuration: 5,
        longBreakDuration: 15,
        roundsBeforeLongBreak: 4,
      },
      sounds: { enabled: false, volume: 50, tickSound: 'none', alarmSound: 'bell' },
    },
    notifications: {
      enabled: true,
      focusReminder: { enabled: false, interval: 60 },
      dailySummaryReminder: { enabled: false, time: '22:00' },
    },
    diet: { dailyWaterGoal: 2000 },
    dailySummary: { sections: {} },
    interface: { compactMode: false, animationsEnabled: true },
    ai: {},
  } as unknown as DBData['settings'],
} as unknown as DBData);

describe('Round 2 Slice B hardening', () => {
  it('D-01: getWeekRange keeps a 7-day span across month boundaries', () => {
    const range = getWeekRange(new Date(2026, 2, 1), 1); // 2026-03-01 Sunday
    expect(range).toEqual({ start: '2026-02-23', end: '2026-03-01' });

    const sundayStart = getWeekRange(new Date(2026, 2, 31), 0); // 2026-03-31 Tuesday
    expect(sundayStart).toEqual({ start: '2026-03-29', end: '2026-04-04' });
  });

  it('D-02: focusLogForm treats endTime === dayStartHour:00 as logical-day closing boundary', () => {
    expect(isFocusLogCrossMidnight('23:00', '04:00', 4)).toBe(false);
    expect(isFocusLogCrossMidnight('02:00', '04:00', 4)).toBe(false);
    expect(isFocusLogCrossMidnight('05:00', '03:00', 4)).toBe(false);
    expect(isFocusLogCrossMidnight('02:00', '05:00', 4)).toBe(true);
    expect(isFocusLogCrossMidnight('23:00', '01:00', 0)).toBe(true);

    const interval = resolveFocusLogAbsoluteInterval(
      { date: '2026-12-10', startTime: '02:30', endTime: '04:00' },
      { dayStartHour: 4, dateKind: 'logical' },
    );
    expect(interval).not.toBeNull();
    expect(interval!.startAt.format('YYYY-MM-DD HH:mm')).toBe('2026-12-11 02:30');
    expect(interval!.endAt.format('YYYY-MM-DD HH:mm')).toBe('2026-12-11 04:00');
  });

  it('D-04: resolveTasksForDateRange honors startOfWeek=0 for weekly recurring rules', () => {
    const recurringTask: Task = {
      id: 'rec-weekly',
      title: '每周复盘',
      status: 'todo',
      dateMode: 'recurring',
      startDate: '2026-03-01',
      recurringRule: {
        frequency: 'weekly',
        interval: 2,
        daysOfWeek: [0], // Sunday
      },
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
    } as unknown as Task;

    const sundayTasks = resolveTasksForDateRange(
      { tasks: [recurringTask], taskOccurrences: [] },
      { startDate: '2026-03-01', endDate: '2026-03-15', startOfWeek: 0 },
    );
    expect(sundayTasks.map((item) => item.planDate)).toEqual(['2026-03-01', '2026-03-15']);
  });

  it('D-06: resolveSemesterWeekNumber aligns semester start week cleanly across Mondays and Sundays', () => {
    // 2026-09-02 is Wednesday; its Monday-aligned week 1 starts 2026-08-31.
    expect(resolveSemesterWeekNumber('2026-09-02', '2026-08-30', 1)).toBe(0);
    expect(resolveSemesterWeekNumber('2026-09-02', '2026-08-31', 1)).toBe(1);
    expect(resolveSemesterWeekNumber('2026-09-02', '2026-09-06', 1)).toBe(1);
    expect(resolveSemesterWeekNumber('2026-09-02', '2026-09-07', 1)).toBe(2);
    // Sunday-aligned week 1 starts 2026-08-30.
    expect(resolveSemesterWeekNumber('2026-09-02', '2026-08-30', 0)).toBe(1);
    expect(resolveSemesterWeekNumber('2026-09-02', '2026-09-06', 0)).toBe(2);
    expect(resolveSemesterWeekNumber('invalid', '2026-09-06', 1)).toBeNull();
  });

  it('B-20: urlUtils rejects malformed local URLs and unsafe protocols/images', () => {
    expect(localMediaSourceToFilePath('file://[bad')).toBeNull();
    expect(localMediaSourceToFilePath('lifemanager-file://[bad')).toBeNull();

    expect(isSafeExternalLinkUrl('https://example.com')).toBe(true);
    expect(isSafeExternalLinkUrl('mailto:a@b.com')).toBe(true);
    expect(isSafeExternalLinkUrl('#section-1')).toBe(true);
    expect(isSafeExternalLinkUrl('//evil.example/path')).toBe(false);
    expect(isSafeExternalLinkUrl('/etc/passwd')).toBe(false);
    expect(isSafeExternalLinkUrl('file:///C:/secret.txt')).toBe(false);
    expect(isSafeExternalLinkUrl('javascript:alert(1)')).toBe(false);

    expect(isSafeImageSrc('https://example.com/a.png')).toBe(true);
    expect(isSafeImageSrc('lifemanager-file://C/img.png')).toBe(true);
    expect(isSafeImageSrc('data:image/png;base64,iVBORw0KGgo=')).toBe(true);
    expect(isSafeImageSrc('data:image/svg+xml;base64,PHN2Zz4=')).toBe(false);
    expect(isSafeImageSrc('file:///C:/img.png')).toBe(false);
  });

  it('B-05: storage helpers swallow quota errors and return boolean', () => {
    const spySet = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    const spyRemove = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    expect(safeLocalStorageSetItem('k', 'v')).toBe(false);
    expect(safeLocalStorageRemoveItem('k')).toBe(false);
    spySet.mockRestore();
    spyRemove.mockRestore();
  });

  it('B-10 & S-12: taskProgress rejects NaN/Infinity and recomputes parent task on soft delete', async () => {
    const initialTask: Task = {
      id: 'proj-1',
      title: '阅读计划',
      status: 'todo',
      dateMode: 'progress',
      timeSpent: 0,
      progressConfig: { type: 'count', total: 10, currentCount: 5, unit: '章', logs: [] },
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    } as unknown as Task;
    const initialRecord: ProgressRecord = {
      id: 'pr-1',
      taskId: 'proj-1',
      date: '2026-12-10',
      unitType: 'count',
      delta: 5,
      note: '前五章',
      source: 'manual',
      createdAt: '2026-12-10T00:00:00.000Z',
      updatedAt: '2026-12-10T00:00:00.000Z',
    };
    let tasks = [initialTask];
    let records = [initialRecord];

    const commands = createTaskProgressCommands({
      taskRepo: {
        readAll: async () => tasks,
        writeAll: async (next: Task[]) => { tasks = next; },
      } as never,
      progressRepo: {
        readAll: async () => records,
        writeAll: async (next: ProgressRecord[]) => { records = next; },
      } as never,
      appRepo: {
        readSnapshot: async () => ({ ...createBaseSnapshot(), tasks, progressRecords: records }),
      },
    });

    const badResult = await commands.applyTaskProgress({
      taskId: 'proj-1',
      mode: 'delta',
      value: Number.NaN,
      source: 'manual',
    });
    expect(badResult.changed).toBe(false);

    const deleteResult = await commands.softDeleteProgressRecord('pr-1', '2026-12-11T00:00:00.000Z');
    expect(deleteResult.changed).toBe(true);
    expect(tasks[0].progressConfig?.currentCount).toBe(0);
  });

  it('B-10 & S-07: habit commands ignore NaN/Infinity values and respect rejectIfDeleted', async () => {
    const deletedHabit: Habit = {
      id: 'h-del',
      title: '已删除习惯',
      type: 'boolean',
      goal: 1,
      unit: '次',
      frequency: { type: 'daily' },
      color: '#10b981',
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-02T00:00:00.000Z',
      deletedAt: '2026-12-02T00:00:00.000Z',
    } as Habit;
    let habits: Habit[] = [deletedHabit];
    let habitRecords: HabitRecord[] = [];
    const commands = createHabitCommands({
      habitRepository: {
        readHabits: async () => habits,
        writeHabits: async (next: Habit[]) => { habits = next; return next; },
        readHabitRecords: async () => habitRecords,
        writeHabitRecords: async (next: HabitRecord[]) => { habitRecords = next; return next; },
      },
    });

    await expect(
      commands.saveHabit({ ...deletedHabit, title: '复活尝试' }, '2026-12-03T00:00:00.000Z', {
        rejectIfDeleted: true,
      }),
    ).rejects.toThrow();

    await expect(
      commands.upsertHabitRecord({
        habitId: 'h-active',
        date: '2026-12-10',
        value: Number.POSITIVE_INFINITY,
      }),
    ).rejects.toThrow('习惯记录数值无效');
    expect(habitRecords).toHaveLength(0);
  });

  it('S-10 & S-17: computeFocusMutationDraft skips soft-deleted tasks and inactive habits', () => {
    const snapshot = createBaseSnapshot();
    snapshot.tasks = [
      {
        id: 't-del',
        title: '已删任务',
        status: 'todo',
        dateMode: 'progress',
        timeSpent: 0,
        progressConfig: { type: 'time', total: 5, currentCount: 0, unit: '天', logs: [] },
        deletedAt: '2026-12-01T00:00:00.000Z',
      } as unknown as Task,
    ];
    snapshot.habits = [
      {
        id: 'h-arch',
        title: '已归档习惯',
        type: 'duration' as unknown as Habit['type'],
        goal: 30,
        unit: '分钟',
        archived: true,
        frequency: { type: 'daily' },
        color: '#10b981',
        createdAt: '2026-12-01T00:00:00.000Z',
      } as unknown as Habit,
    ];
    const log: FocusLog = {
      id: 'fl-1',
      date: '2026-12-10',
      startTime: '09:00',
      endTime: '09:30',
      duration: 30,
      tag: '专注',
      taskId: 't-del',
      habitId: 'h-arch',
    };

    const draft = computeFocusMutationDraft(
      snapshot,
      [log],
      [],
      '2026-12-10T10:00:00.000Z',
      () => 'generated-id',
    );
    expect(draft.updatedProgressRecords ?? []).toHaveLength(0);
    expect(draft.updatedHabitRecords ?? []).toHaveLength(0);
  });
});
