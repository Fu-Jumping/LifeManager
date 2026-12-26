import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearAllData,
  consumeLastDBCleanupWarnings,
  getDB,
  replaceAllData,
} from '../services/db';
import { createAppRepository } from '../repositories/appRepository';
import { createTaskCommands } from '../commands/tasks';
import { createTaskProgressCommands } from '../commands/taskProgress';
import { createHabitCommands } from '../commands/habits';
import { resetRawDbSnapshotForTests } from '../services/dbSnapshot';
import { mergeSettings } from '../shared/settings';
import type { DBData, Habit, ProgressRecord, Task } from '../types';

const iso = '2026-12-26T10:00:00.000Z';

const makeEmptyDB = (overrides: Partial<DBData> = {}): DBData => ({
  tasks: [],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  progressRecords: [],
  taskOccurrences: [],
  countdowns: [],
  journals: {},
  dailyStats: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [],
  sleepRecords: [],
  dietRecords: [],
  waterRecords: [],
  dietFavorites: [],
  aiChatSessions: [],
  aiChatMessages: [],
  aiActionProposals: [],
  aiActionExecutions: [],
  aiAssistantProfiles: [],
  aiExternalToolConfigs: [],
  reflectionLetters: [],
  settings: mergeSettings({}),
  ...overrides,
});

describe('Batch 1A M2 Renderer — AUD-008 cleanup warnings & AUD-028 atomic multi-collection writes', () => {
  beforeEach(() => {
    resetRawDbSnapshotForTests();
    delete window.__lmRawDbSnapshotPromise;
    consumeLastDBCleanupWarnings();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete (window as any).electronAPI;
  });

  it('AUD-008: replaceAllData and clearAllData capture, strip, and drain cleanup warnings via consumeLastDBCleanupWarnings', async () => {
    const dbReplaceAll = vi.fn(async () => ({
      ...makeEmptyDB(),
      warnings: ['部分 AI 记忆未能清理'],
    }));
    const dbClearAll = vi.fn(async () => ({
      ...makeEmptyDB(),
      warnings: ['部分托管图片未能清理'],
    }));
    (window as any).electronAPI = {
      dbRead: vi.fn(async () => makeEmptyDB()),
      dbReplaceAll,
      dbClearAll,
    };

    const replaced = await replaceAllData({ tasks: [], habits: [], journals: {} });
    expect('warnings' in replaced).toBe(false);
    expect(consumeLastDBCleanupWarnings()).toEqual(['部分 AI 记忆未能清理']);
    expect(consumeLastDBCleanupWarnings()).toEqual([]);

    const cleared = await clearAllData({ keepSettings: true });
    expect('warnings' in cleared).toBe(false);
    expect(consumeLastDBCleanupWarnings()).toEqual(['部分托管图片未能清理']);
    expect(consumeLastDBCleanupWarnings()).toEqual([]);
  });

  it('AUD-028: appRepository.updateCollection passes expectedGeneration, preserves 2-arg mocks, and retries DB_GENERATION_CONFLICT', async () => {
    const customUpdate = vi.fn(async () => makeEmptyDB());
    const customRepo = createAppRepository({
      readDB: async () => makeEmptyDB(),
      updateDBValue: customUpdate as any,
      replaceDBSnapshot: async () => makeEmptyDB(),
    });
    await customRepo.updateCollection('tasks', (cur) => cur);
    expect(customUpdate).toHaveBeenCalledWith('tasks', []);

    // With window.electronAPI.dbGetGenerations + conflict on first attempt -> retries cleanly
    let gen = 5;
    let calls = 0;
    (window as any).electronAPI = {
      dbRead: vi.fn(async () =>
        makeEmptyDB({
          tasks: [
            {
              id: 'existing',
              title: calls > 0 ? 'Concurrent' : 'Initial',
              status: 'todo',
              isDailyPlan: false,
              timeSpent: 0,
              createdAt: iso,
              updatedAt: iso,
            } as Task,
          ],
        }),
      ),
      dbGetGenerations: vi.fn(async () => ({
        mainDBGeneration: gen,
        collectionGenerations: { tasks: gen },
      })),
      dbUpdate: vi.fn(async (_key: string, value: unknown, options?: { expectedGeneration?: number; conflictMode?: string }) => {
        calls += 1;
        if (calls === 1) {
          gen = 6;
          throw Object.assign(new Error('DB_GENERATION_CONFLICT'), { code: 'DB_GENERATION_CONFLICT' });
        }
        expect(options).toEqual({ expectedGeneration: 6, conflictMode: 'reject' });
        return makeEmptyDB({ tasks: value as Task[] });
      }),
    };

    const defaultRepo = createAppRepository();
    const updated = await defaultRepo.updateCollection('tasks', (tasks) => [
      ...tasks,
      {
        id: 'added',
        title: 'Added',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: iso,
        updatedAt: iso,
      } as Task,
    ]);
    expect(calls).toBe(2);
    expect(updated.tasks.map((t) => t.id)).toEqual(['existing', 'added']);
  });

  it('AUD-028: tasks.permanentlyDeleteTask, taskProgress.softDeleteProgressRecord, habits.saveHabit, and getDB recurring migration commit atomically via dbWrite and retry conflicts', async () => {
    const task: Task = {
      id: 't-proj',
      title: 'Project',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'progress',
      progressConfig: { type: 'count', total: 10, unit: '页', currentCount: 2 },
      createdAt: iso,
      updatedAt: iso,
    };
    const progress: ProgressRecord = {
      id: 'pr-1',
      taskId: 't-proj',
      date: '2026-12-26',
      unitType: 'count',
      delta: 2,
      createdAt: iso,
      updatedAt: iso,
    };
    const habit: Habit = {
      id: 'h-1',
      title: 'Drink Water',
      type: 'count',
      goal: 3,
      unit: 'cups',
      frequency: { type: 'daily' },
      archived: false,
      createdAt: iso,
      updatedAt: iso,
    };

    let liveDb = makeEmptyDB({
      tasks: [task],
      progressRecords: [progress],
      habits: [habit],
      habitRecords: [{ id: 'hr-1', habitId: 'h-1', date: '2026-12-26', value: 2, completed: false, updatedAt: iso }],
    });
    let gen = 1;
    let conflictNext = true;

    const dbWriteSpy = vi.fn(async (patch: Partial<DBData>, options?: { expectedGenerations?: Partial<Record<keyof DBData, number>>; conflictMode?: string }) => {
      expect(options?.conflictMode).toBe('reject');
      if (conflictNext) {
        conflictNext = false;
        gen += 1;
        throw Object.assign(new Error('DB_GENERATION_CONFLICT'), { code: 'DB_GENERATION_CONFLICT' });
      }
      liveDb = { ...liveDb, ...structuredClone(patch) };
      gen += 1;
      return liveDb;
    });

    (window as any).electronAPI = {
      dbRead: vi.fn(async () => structuredClone(liveDb)),
      dbGetGenerations: vi.fn(async () => ({
        mainDBGeneration: gen,
        collectionGenerations: {
          tasks: gen,
          progressRecords: gen,
          taskOccurrences: gen,
          courses: gen,
          focusLogs: gen,
          habits: gen,
          habitRecords: gen,
        },
      })),
      dbWrite: dbWriteSpy,
      dbUpdate: vi.fn(),
    };

    // 1. softDeleteProgressRecord (retries conflict & commits progressRecords + tasks atomically)
    const progressCmds = createTaskProgressCommands();
    await progressCmds.softDeleteProgressRecord('pr-1', iso);
    expect(dbWriteSpy).toHaveBeenCalledTimes(2);
    expect(dbWriteSpy.mock.calls[1]?.[0]).toMatchObject({
      progressRecords: expect.any(Array),
      tasks: expect.any(Array),
    });

    // 2. permanentlyDeleteTask (commits cleaned collections atomically in 1 dbWrite call)
    liveDb = {
      ...liveDb,
      tasks: liveDb.tasks.map((t) => (t.id === 't-proj' ? { ...t, deletedAt: iso } : t)),
    };
    dbWriteSpy.mockClear();
    conflictNext = true;
    const taskCmds = createTaskCommands();
    await taskCmds.permanentlyDeleteTask('t-proj');
    expect(dbWriteSpy).toHaveBeenCalledTimes(2);
    expect(liveDb.tasks).toEqual([]);
    expect(liveDb.progressRecords).toEqual([]);

    // 3. saveHabit with goal change (commits habits + habitRecords atomically in 1 dbWrite call)
    dbWriteSpy.mockClear();
    conflictNext = true;
    const habitCmds = createHabitCommands();
    await habitCmds.saveHabit({ ...habit, goal: 2 }, iso);
    expect(dbWriteSpy).toHaveBeenCalledTimes(2);
    expect(dbWriteSpy.mock.calls[1]?.[0]).toMatchObject({
      habits: expect.any(Array),
      habitRecords: expect.any(Array),
    });
    expect(liveDb.habitRecords[0]?.completed).toBe(true);

    // 4. getDB() recurring legacy migration commits taskOccurrences + tasks in 1 atomic dbWrite call
    dbWriteSpy.mockClear();
    resetRawDbSnapshotForTests();
    liveDb = makeEmptyDB({
      tasks: [
        {
          id: 'rec-1',
          title: 'Daily',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          dateMode: 'recurring',
          startDate: '2026-12-20',
          recurringRule: { frequency: 'daily', interval: 1 },
          createdAt: iso,
          updatedAt: iso,
        },
        {
          id: 'legacy-child',
          parentTaskId: 'rec-1',
          title: 'Daily',
          status: 'completed',
          isDailyPlan: false,
          timeSpent: 0,
          startDate: '2026-12-21',
          planDate: '2026-12-21',
          createdAt: iso,
          updatedAt: iso,
        },
      ],
    });
    await getDB();
    expect(dbWriteSpy).toHaveBeenCalledTimes(1);
    expect(dbWriteSpy.mock.calls[0]?.[0]).toMatchObject({
      taskOccurrences: expect.any(Array),
      tasks: expect.any(Array),
    });
  });
});
