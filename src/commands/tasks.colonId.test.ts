import { describe, expect, it, vi } from 'vitest';
import type { DBData, Task, TaskOccurrenceRecord } from '../types';
import { createTaskCommands } from './tasks';

function createInMemoryHarness(initial: {
  tasks: Task[];
  taskOccurrences?: TaskOccurrenceRecord[];
}) {
  let tasks = structuredClone(initial.tasks);
  let taskOccurrences = structuredClone(initial.taskOccurrences ?? []);
  const writeTasksSpy = vi.fn(async (next: Task[]) => {
    tasks = structuredClone(next);
    return tasks;
  });
  const writeCollectionSpy = vi.fn(async (key: string, value: unknown) => {
    if (key === 'taskOccurrences') {
      taskOccurrences = structuredClone(value as TaskOccurrenceRecord[]);
    } else if (key === 'tasks') {
      tasks = structuredClone(value as Task[]);
    }
    return buildSnapshot();
  });

  const buildSnapshot = (): DBData => ({
    tasks: structuredClone(tasks),
    taskOccurrences: structuredClone(taskOccurrences),
    habits: [],
    habitRecords: [],
    focusLogs: [],
    progressRecords: [],
    countdowns: [],
    journals: {},
    dailyStats: [],
    courses: [],
    courseExceptions: [],
    semesters: [],
    weeklyReviews: [],
    sleepRecords: [],
    dietRecords: [],
    dietFavorites: [],
    waterRecords: [],
    reflectionLetters: [],
    aiMemoryCards: [],
    aiChatSessions: [],
    aiChatMessages: [],
    aiActionProposals: [],
    aiActionExecutions: [],
    aiAssistantProfiles: [],
    aiExternalToolConfigs: [],
    settings: {
      general: { username: 'User', theme: 'emerald' },
      companion: {
        useCustomName: false,
        customName: '',
        tone: 'gentle',
        nameUsage: 'balanced',
        lateNightCare: true,
        focusCare: true,
      },
      schedule: {
        startHour: 7,
        endHour: 23,
        startOfWeek: 1,
        dayStartHour: 0,
        timeFormat: '24h',
        dateFormat: 'YYYY-MM-DD',
        dateSeparator: '-',
      },
      focus: {
        defaultDuration: 25,
        allowManualEntry: true,
        pomodoro: {
          enabled: false,
          rounds: 4,
          shortBreakMinutes: 5,
          longBreakMinutes: 15,
          sets: 1,
          autoStartNext: false,
        },
        sounds: { enabled: true, volume: 50 },
        display: {
          clockMode: 'timer',
          clockHourCycle: '24h',
          showClockSeconds: false,
          fontFamily: 'mono',
          timeSize: 'normal',
        },
      },
      notifications: {
        dailySummary: { enabled: true, time: '21:00' },
        focusReminder: { enabled: true, interval: 120 },
      },
      interface: { showSplashScreen: true, buttonSfxEnabled: true, closeAction: 'ask' },
      diet: { dailyWaterGoal: 2000 },
      dailySummary: {
        sections: {
          sleep: true,
          focus: true,
          diet: true,
          journal: true,
          tasks: true,
          projectProgress: true,
          habits: true,
          tomorrowTasks: true,
        },
      },
      ai: {
        providerPreset: 'openai',
        enableStreaming: true,
        allowWellnessWrites: false,
      },
    },
  });

  const commands = createTaskCommands({
    taskRepo: {
      readAll: async () => structuredClone(tasks),
      writeAll: writeTasksSpy,
      findById: async (id) => structuredClone(tasks.find((item) => item.id === id)),
    },
    appRepo: {
      readSnapshot: async () => buildSnapshot(),
      readCollection: async (key) => (buildSnapshot()[key] as any),
      writeCollection: writeCollectionSpy as any,
      replaceSnapshot: async () => buildSnapshot(),
      updateCollection: async () => buildSnapshot(),
    },
  });

  return {
    commands,
    getTasks: () => tasks,
    getOccurrences: () => taskOccurrences,
    writeTasksSpy,
    writeCollectionSpy,
  };
}

describe('T06-01: tasks commands with colon in task ID', () => {
  it('routes regular tasks with non-date colon IDs (e.g. todo:abc) through regular task paths across all 5 write commands', async () => {
    const regularColonTask: Task = {
      id: 'todo:abc',
      title: '外部导入普通任务',
      status: 'todo',
      dateMode: 'single',
      startDate: '2026-12-20',
      planDate: '2026-12-20',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-12-20T08:00:00.000Z',
      updatedAt: '2026-12-20T08:00:00.000Z',
    };

    const h = createInMemoryHarness({ tasks: [regularColonTask] });

    const completed = await h.commands.setTaskCompleted('todo:abc', true, '2026-12-20T09:00:00.000Z');
    expect(completed.changed).toBe(true);
    expect(completed.task?.status).toBe('completed');

    const patched = await h.commands.patchTask(
      'todo:abc',
      (latest) => ({ ...latest, description: '补充说明' }),
      '2026-12-20T09:05:00.000Z',
    );
    expect(patched.changed).toBe(true);
    expect(patched.task?.description).toBe('补充说明');

    const updated = await h.commands.updateTaskFields(
      'todo:abc',
      { title: '已改名导入任务', quadrant: 'q1' },
      '2026-12-20T09:10:00.000Z',
    );
    expect(updated.changed).toBe(true);
    expect(updated.task?.title).toBe('已改名导入任务');
    expect(updated.task?.quadrant).toBe('q1');

    const rescheduled = await h.commands.setTaskPlanDate(
      'todo:abc',
      '2026-12-25',
      '2026-12-20T09:15:00.000Z',
    );
    expect(rescheduled.changed).toBe(true);
    expect(rescheduled.task?.planDate).toBe('2026-12-25');
    expect(rescheduled.task?.startDate).toBe('2026-12-25');

    const deleted = await h.commands.softDeleteTask('todo:abc', '2026-12-20T09:20:00.000Z');
    expect(deleted.changed).toBe(true);
    expect(deleted.task?.deletedAt).toBe('2026-12-20T09:20:00.000Z');

    expect(h.writeCollectionSpy).not.toHaveBeenCalled();
    expect(h.getOccurrences()).toEqual([]);
  });

  it('routes regular tasks whose ID has an invalid :YYYY-MM-DD suffix (e.g. todo:2026-02-30) as regular tasks', async () => {
    const invalidDateColonTask: Task = {
      id: 'todo:2026-02-30',
      title: '伪日期后缀普通任务',
      status: 'todo',
      dateMode: 'single',
      startDate: '2026-12-20',
      planDate: '2026-12-20',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-12-20T08:00:00.000Z',
      updatedAt: '2026-12-20T08:00:00.000Z',
    };

    const h = createInMemoryHarness({ tasks: [invalidDateColonTask] });

    expect((await h.commands.completeTask('todo:2026-02-30', '2026-12-20T09:00:00.000Z')).changed).toBe(true);
    expect((await h.commands.updateTaskFields('todo:2026-02-30', { title: '更新后' })).task?.title).toBe('更新后');
    expect((await h.commands.setTaskPlanDate('todo:2026-02-30', '2026-12-21')).task?.planDate).toBe('2026-12-21');
    expect((await h.commands.softDeleteTask('todo:2026-02-30')).task?.deletedAt).toBeTruthy();
    expect(h.writeCollectionSpy).not.toHaveBeenCalled();
  });

  it('prefers direct task ID match when a regular task ID literally ends with a valid :YYYY-MM-DD suffix', async () => {
    const regularValidDateSuffixTask: Task = {
      id: 'todo:2026-12-25',
      title: '直接匹配的任务',
      status: 'todo',
      dateMode: 'single',
      startDate: '2026-12-25',
      planDate: '2026-12-25',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-12-20T08:00:00.000Z',
      updatedAt: '2026-12-20T08:00:00.000Z',
    };
    // Even if a recurring task happens to have ID 'todo', exact task ID 'todo:2026-12-25' must win!
    const recurringSamePrefix: Task = {
      id: 'todo',
      title: '同名母任务',
      status: 'todo',
      dateMode: 'recurring',
      startDate: '2026-12-01',
      recurringRule: { frequency: 'daily', interval: 1 },
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-12-01T08:00:00.000Z',
      updatedAt: '2026-12-01T08:00:00.000Z',
    };

    const h = createInMemoryHarness({
      tasks: [regularValidDateSuffixTask, recurringSamePrefix],
    });

    const completed = await h.commands.setTaskCompleted('todo:2026-12-25', true, '2026-12-25T10:00:00.000Z');
    expect(completed.changed).toBe(true);
    expect(h.getTasks().find((t) => t.id === 'todo:2026-12-25')?.status).toBe('completed');
    expect(h.getOccurrences()).toEqual([]);

    const patched = await h.commands.patchTask(
      'todo:2026-12-25',
      (latest) => ({ ...latest, description: '已修改' }),
      '2026-12-25T10:01:00.000Z',
    );
    expect(patched.changed).toBe(true);
    expect(h.getTasks().find((t) => t.id === 'todo:2026-12-25')?.description).toBe('已修改');

    const updated = await h.commands.updateTaskFields(
      'todo:2026-12-25',
      { title: '新标题' },
      '2026-12-25T10:02:00.000Z',
    );
    expect(updated.changed).toBe(true);
    expect(h.getTasks().find((t) => t.id === 'todo:2026-12-25')?.title).toBe('新标题');

    const moved = await h.commands.setTaskPlanDate('todo:2026-12-25', '2026-12-26', '2026-12-25T10:03:00.000Z');
    expect(moved.changed).toBe(true);
    expect(h.getTasks().find((t) => t.id === 'todo:2026-12-25')?.planDate).toBe('2026-12-26');

    const deleted = await h.commands.softDeleteTask('todo:2026-12-25', '2026-12-25T10:04:00.000Z');
    expect(deleted.changed).toBe(true);
    expect(h.getTasks().find((t) => t.id === 'todo:2026-12-25')?.deletedAt).toBe('2026-12-25T10:04:00.000Z');
    expect(h.getOccurrences()).toEqual([]);
  });

  it('handles recurring parent tasks whose own ID contains colons cleanly across occurrence and parent operations', async () => {
    const recurringColonParent: Task = {
      id: 'import:101',
      title: '每日导入打卡',
      status: 'todo',
      dateMode: 'recurring',
      startDate: '2026-12-01',
      recurringRule: { frequency: 'daily', interval: 1 },
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-12-01T08:00:00.000Z',
      updatedAt: '2026-12-01T08:00:00.000Z',
    };
    const recurringDateSuffixParent: Task = {
      id: 'import:2026-01-01',
      title: '带日期后缀的母任务',
      status: 'todo',
      dateMode: 'recurring',
      startDate: '2026-12-01',
      recurringRule: { frequency: 'daily', interval: 1 },
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-12-01T08:00:00.000Z',
      updatedAt: '2026-12-01T08:00:00.000Z',
    };

    const h = createInMemoryHarness({
      tasks: [recurringColonParent, recurringDateSuffixParent],
    });

    // 1. Occurrence operations on import:101:2026-12-25
    const occCompleted = await h.commands.setTaskCompleted(
      'import:101:2026-12-25',
      true,
      '2026-12-25T09:00:00.000Z',
    );
    expect(occCompleted.changed).toBe(true);
    expect(occCompleted.task?.id).toBe('import:101:2026-12-25');
    expect(occCompleted.task?.status).toBe('completed');
    expect(h.getOccurrences().find((o) => o.id === 'import:101:2026-12-25')).toMatchObject({
      taskId: 'import:101',
      occurrenceDate: '2026-12-25',
      statusOverride: 'completed',
    });

    const occUpdated = await h.commands.updateTaskFields(
      'import:101:2026-12-25',
      { title: '今天微调标题' },
      '2026-12-25T09:05:00.000Z',
    );
    expect(occUpdated.changed).toBe(true);
    expect(occUpdated.task?.title).toBe('今天微调标题');

    const occPatched = await h.commands.patchTask(
      'import:101:2026-12-25',
      (latest) => ({ ...latest, description: '实例备注' }),
      '2026-12-25T09:06:00.000Z',
    );
    expect(occPatched.changed).toBe(true);
    expect(occPatched.task?.description).toBe('实例备注');

    const occMoved = await h.commands.setTaskPlanDate(
      'import:101:2026-12-25',
      '2026-12-26',
      '2026-12-25T09:07:00.000Z',
    );
    expect(occMoved.changed).toBe(true);
    expect(occMoved.task?.planDate).toBe('2026-12-26');

    const occSkipped = await h.commands.softDeleteTask(
      'import:101:2026-12-25',
      '2026-12-25T09:08:00.000Z',
    );
    expect(occSkipped.changed).toBe(true);
    expect(h.getOccurrences().find((o) => o.id === 'import:101:2026-12-25')?.statusOverride).toBe('skipped');

    // 2. Occurrence operations on import:2026-01-01:2026-12-25
    const nestedDateOcc = await h.commands.setTaskCompleted(
      'import:2026-01-01:2026-12-25',
      true,
      '2026-12-25T09:10:00.000Z',
    );
    expect(nestedDateOcc.changed).toBe(true);
    expect(nestedDateOcc.task?.occurrenceMeta).toMatchObject({
      taskId: 'import:2026-01-01',
      occurrenceDate: '2026-12-25',
    });

    // 3. Direct parent operations on import:101 and import:2026-01-01 target tasks collection, not occurrences
    const parentUpdated = await h.commands.updateTaskFields(
      'import:2026-01-01',
      { title: '母任务新标题' },
      '2026-12-25T09:15:00.000Z',
    );
    expect(parentUpdated.changed).toBe(true);
    expect(h.getTasks().find((t) => t.id === 'import:2026-01-01')?.title).toBe('母任务新标题');

    const parentDeleted = await h.commands.softDeleteTask('import:101', '2026-12-25T09:20:00.000Z');
    expect(parentDeleted.changed).toBe(true);
    expect(h.getTasks().find((t) => t.id === 'import:101')?.deletedAt).toBe('2026-12-25T09:20:00.000Z');
  });

  it('rejects missing or non-recurring tasks with :YYYY-MM-DD suffix without creating occurrences', async () => {
    const singleParent: Task = {
      id: 'single-1',
      title: '单日任务',
      status: 'todo',
      dateMode: 'single',
      startDate: '2026-12-20',
      planDate: '2026-12-20',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-12-20T08:00:00.000Z',
      updatedAt: '2026-12-20T08:00:00.000Z',
    };

    const h = createInMemoryHarness({ tasks: [singleParent] });

    expect((await h.commands.setTaskCompleted('single-1:2026-12-25', true)).changed).toBe(false);
    expect((await h.commands.patchTask('single-1:2026-12-25', (t) => ({ ...t, title: 'x' }))).changed).toBe(false);
    expect((await h.commands.updateTaskFields('single-1:2026-12-25', { title: 'x' })).changed).toBe(false);
    expect((await h.commands.setTaskPlanDate('single-1:2026-12-25', '2026-12-26')).changed).toBe(false);
    expect((await h.commands.softDeleteTask('single-1:2026-12-25')).changed).toBe(false);
    expect((await h.commands.setTaskCompleted('missing:2026-12-25', true)).changed).toBe(false);
    expect(h.writeCollectionSpy).not.toHaveBeenCalled();
  });

  it('works when only taskRepo is mocked (without appRepo) for colon-containing regular task IDs', async () => {
    let tasks: Task[] = [
      {
        id: 'sync:item:2026-12-25',
        title: '仅传 taskRepo 场景',
        status: 'todo',
        dateMode: 'single',
        startDate: '2026-12-25',
        planDate: '2026-12-25',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-12-20T08:00:00.000Z',
        updatedAt: '2026-12-20T08:00:00.000Z',
      },
    ];
    const commands = createTaskCommands({
      taskRepo: {
        readAll: async () => tasks,
        writeAll: async (next) => {
          tasks = next;
          return next;
        },
        findById: async (id) => tasks.find((t) => t.id === id),
      },
    });

    const completed = await commands.completeTask('sync:item:2026-12-25', '2026-12-25T10:00:00.000Z');
    expect(completed.changed).toBe(true);
    expect(tasks[0].status).toBe('completed');

    const updated = await commands.updateTaskFields('sync:item:2026-12-25', { title: '已更新' });
    expect(updated.changed).toBe(true);
    expect(tasks[0].title).toBe('已更新');
  });
});
