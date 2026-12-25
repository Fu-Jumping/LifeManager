import { describe, expect, it } from 'vitest';
import { createTaskCommands } from '../commands/tasks';
import { createFocusCommands } from '../commands/focus';
import { createTaskProgressCommands } from '../commands/taskProgress';
import { migrateLegacyTaskLogsToRecords } from '../services/progressRecords';
import { applyManualProjectStatus, syncProjectTask } from '../services/projectRules';
import { syncProjectTasks } from '../services/projectMigration';
import { normalizeExpandedSyncCollections } from '../shared/expandedSyncNormalization';
import { cleanupOrphanedTaskDependentsInCollections } from '../shared/taskCleanup';
import type { DBData, Task } from '../types';

function createBaseSnapshot(): DBData {
  return {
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
    dietFavorites: [],
    waterRecords: [],
    aiMemoryCards: [],
    aiChatSessions: [],
    aiChatMessages: [],
    aiActionProposals: [],
    aiActionExecutions: [],
    aiAssistantProfiles: [],
    aiExternalToolConfigs: [],
    reflectionLetters: [],
  };
}

describe('Round 3 Slice A — domain hardening (M-03, M-08, M-10, M-11, M-12, Q-03)', () => {
  it('M-03: concurrent permanentlyDeleteTask + applyTaskProgress + addFocusSession do not deadlock', async () => {
    const db = createBaseSnapshot();
    const taskKeep: Task = {
      id: 'task-keep',
      title: 'Keep',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'progress',
      startDate: '2026-04-01',
      createdAt: '2026-04-01T00:00:00.000Z',
      updatedAt: '2026-04-01T00:00:00.000Z',
      progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 0 },
    };
    const taskDel: Task = {
      ...taskKeep,
      id: 'task-del',
      title: 'Delete me',
      deletedAt: '2026-04-02T00:00:00.000Z',
    };
    db.tasks = [taskKeep, taskDel];
    db.progressRecords = [
      { id: 'p-del', taskId: 'task-del', date: '2026-04-01', unitType: 'count', delta: 1, createdAt: '2026-04-01T00:00:00.000Z' },
    ];
    db.taskOccurrences = [
      { id: 'task-del:2026-04-01', taskId: 'task-del', occurrenceDate: '2026-04-01', createdAt: '2026-04-01T00:00:00.000Z', updatedAt: '2026-04-01T00:00:00.000Z' },
    ];
    db.courses = [
      {
        id: 'c1',
        name: 'Math',
        color: '#000',
        schedule: [],
        semesterId: 's1',
        linkedTaskIds: ['task-del', 'task-keep'],
        createdAt: '2026-04-01T00:00:00.000Z',
        updatedAt: '2026-04-01T00:00:00.000Z',
      },
    ];

    const appRepo = {
      readSnapshot: async () => structuredClone(db),
      readCollection: async <K extends keyof DBData>(key: K) => structuredClone(db[key]),
      writeCollection: async <K extends keyof DBData>(key: K, value: DBData[K]) => {
        db[key] = structuredClone(value);
        return db[key];
      },
      writeCollections: async (patch: Partial<DBData>) => {
        Object.assign(db, structuredClone(patch));
        return structuredClone(db);
      },
    } as any;

    const taskRepo = {
      readAll: async () => structuredClone(db.tasks),
      writeAll: async (tasks: Task[]) => {
        db.tasks = structuredClone(tasks);
        return db.tasks;
      },
      findById: async (id: string) => structuredClone(db.tasks.find((t) => t.id === id)),
    };

    const progressRepo = {
      readAll: async () => structuredClone(db.progressRecords ?? []),
      writeAll: async (records: DBData['progressRecords']) => {
        db.progressRecords = structuredClone(records ?? []);
        return db.progressRecords;
      },
    };

    const focusRepo = {
      writeAll: async (logs: DBData['focusLogs']) => {
        db.focusLogs = structuredClone(logs);
        return db.focusLogs;
      },
    };
    const habitRepo = {
      writeHabitRecords: async (records: DBData['habitRecords']) => {
        db.habitRecords = structuredClone(records);
        return db.habitRecords;
      },
    };

    const taskCommands = createTaskCommands({ appRepo, taskRepo });
    const progressCommands = createTaskProgressCommands({ taskRepo, progressRepo });
    const focusCommands = createFocusCommands({ appRepo, taskRepo, progressRepo, focusRepo, habitRepo });

    await Promise.all([
      taskCommands.permanentlyDeleteTask('task-del'),
      progressCommands.applyTaskProgress({ taskId: 'task-keep', date: '2026-04-03', mode: 'delta', value: 1, source: 'manual' }, '2026-04-03T10:00:00.000Z'),
      focusCommands.addFocusSession({
        taskId: 'task-keep',
        date: '2026-04-03',
        startTime: '09:00',
        endTime: '09:25',
        duration: 25,
        tag: 'study',
      }),
    ]);

    expect(db.tasks.some((t) => t.id === 'task-del')).toBe(false);
    expect((db.progressRecords ?? []).some((r) => r.taskId === 'task-del')).toBe(false);
    expect((db.taskOccurrences ?? []).some((o) => o.taskId === 'task-del')).toBe(false);
    expect(db.courses?.[0]?.linkedTaskIds).toEqual(['task-keep']);
  });

  it('M-08: normalizeExpandedSyncCollections filters null entries, deduplicates IDs, and merges same-day waterRecords', () => {
    const normalized = normalizeExpandedSyncCollections(
      {
        courses: [null as any, { id: '', name: 'A' } as any, { id: '', name: 'B' } as any, { id: 'dup', name: 'C' } as any, { id: 'dup', name: 'D' } as any],
        sleepRecords: [null as any, { id: 's1', date: '2026-04-01', naps: [null as any, { id: 'n1', startTime: '13:00', endTime: '13:20', duration: 20 }] } as any],
        waterRecords: [
          null as any,
          { id: 'w1', date: '2026-04-01', goal: 2000, intakes: [{ id: 'i1', time: '09:00', amount: 300 }] } as any,
          { id: 'w2', date: '2026-04-01', goal: 2000, intakes: [{ id: 'i2', time: '11:00', amount: 250 }] } as any,
        ],
      },
      2000,
    );

    expect(normalized.courses).toHaveLength(4);
    const ids = new Set(normalized.courses.map((c) => c.id));
    expect(ids.size).toBe(4);
    expect([...ids].every((id) => id.trim().length > 0)).toBe(true);
    expect(normalized.sleepRecords?.[0]?.naps).toHaveLength(1);
    expect(normalized.waterRecords).toHaveLength(1);
    expect(normalized.waterRecords?.[0]?.amount).toBe(550);
  });

  it('M-10 & Q-03: manual completed project stays completed on later unrelated edits, and soft-deleted focus-day records are preserved and reconciled on restore', async () => {
    const base: Task = {
      id: 'proj-1',
      title: 'Read Book',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'progress',
      startDate: '2026-04-01',
      createdAt: '2026-04-01T00:00:00.000Z',
      updatedAt: '2026-04-01T00:00:00.000Z',
      progressConfig: { type: 'time', total: 5, unit: '天', currentCount: 1 },
    };
    const manuallyCompleted = applyManualProjectStatus(base, 'completed', '2026-04-02');
    const editedLater = { ...manuallyCompleted, title: 'Read Book v2', updatedAt: '2026-04-10T09:00:00.000Z' };
    const synced = syncProjectTask(editedLater, '2026-04-10', 0);
    expect(synced.task.projectMeta?.status).toBe('completed');
    expect(synced.task.status).toBe('completed');
    expect(synced.reopened).toBe(false);

    // Soft-deleted tasks are skipped by syncProjectTasks
    const deletedSynced = syncProjectTasks([{ ...editedLater, deletedAt: '2026-04-11T00:00:00.000Z', updatedAt: '2026-04-11T00:00:00.000Z' }], '2026-04-11', 0);
    expect(deletedSynced.changed).toBe(false);

    // Soft-deleted day-unit project keeps its focus-day progress records when another task gets focus
    const db = createBaseSnapshot();
    const otherTask: Task = { ...base, id: 'other', title: 'Other', progressConfig: undefined, dateMode: 'single' };
    const deletedDayProj: Task = { ...base, deletedAt: '2026-04-03T00:00:00.000Z' };
    db.tasks = [otherTask, deletedDayProj];
    db.focusLogs = [
      { id: 'f1', taskId: 'proj-1', date: '2026-04-02', startTime: '09:00', endTime: '09:30', duration: 30, tag: 'read' },
    ];
    db.progressRecords = [
      { id: 'proj-1:2026-04-02:focus-day', taskId: 'proj-1', date: '2026-04-02', unitType: 'day', delta: 1, source: 'focus', createdAt: '2026-04-02T10:00:00.000Z' },
    ];

    const appRepo = {
      readSnapshot: async () => structuredClone(db),
      readCollection: async <K extends keyof DBData>(key: K) => structuredClone(db[key]),
      writeCollection: async <K extends keyof DBData>(key: K, value: DBData[K]) => {
        db[key] = structuredClone(value);
        return db[key];
      },
      writeCollections: async (patch: Partial<DBData>) => {
        Object.assign(db, structuredClone(patch));
        return structuredClone(db);
      },
    } as any;
    const taskRepo = {
      readAll: async () => structuredClone(db.tasks),
      writeAll: async (tasks: Task[]) => {
        db.tasks = structuredClone(tasks);
        return db.tasks;
      },
      findById: async (id: string) => structuredClone(db.tasks.find((t) => t.id === id)),
    };
    const focusRepo = {
      writeAll: async (logs: DBData['focusLogs']) => {
        db.focusLogs = structuredClone(logs);
        return db.focusLogs;
      },
    };
    const habitRepo = {
      writeHabitRecords: async (records: DBData['habitRecords']) => {
        db.habitRecords = structuredClone(records);
        return db.habitRecords;
      },
    };
    const progressRepo = {
      writeAll: async (records: DBData['progressRecords']) => {
        db.progressRecords = structuredClone(records ?? []);
        return db.progressRecords;
      },
    };
    const focusCommands = createFocusCommands({ appRepo, taskRepo, progressRepo, focusRepo, habitRepo });
    await focusCommands.addFocusSession({
      taskId: 'other',
      date: '2026-04-04',
      startTime: '10:00',
      endTime: '10:20',
      duration: 20,
      tag: 'work',
    });

    expect((db.progressRecords ?? []).some((r) => r.id === 'proj-1:2026-04-02:focus-day')).toBe(true);

    const taskCommands = createTaskCommands({ appRepo, taskRepo });
    const restored = await taskCommands.restoreDeletedTask('proj-1', '2026-04-05T08:00:00.000Z');
    expect(restored.changed).toBe(true);
    expect(restored.task?.timeSpent).toBe(30);
    expect(restored.task?.progressConfig?.currentCount).toBe(1);
  });

  it('M-11: cleanupOrphanedTaskDependentsInCollections removes orphaned child records', () => {
    const cleaned = cleanupOrphanedTaskDependentsInCollections({
      remainingTaskIds: new Set(['keep']),
      progressRecords: [
        { id: '1', taskId: 'keep', date: '2026-04-01', unitType: 'count', delta: 1, createdAt: '2026-04-01T00:00:00.000Z' },
        { id: '2', taskId: 'gone', date: '2026-04-01', unitType: 'count', delta: 1, createdAt: '2026-04-01T00:00:00.000Z' },
      ],
      taskOccurrences: [
        { id: 'gone:2026-04-01', taskId: 'gone', occurrenceDate: '2026-04-01', createdAt: '2026-04-01T00:00:00.000Z', updatedAt: '2026-04-01T00:00:00.000Z' },
      ],
      courses: [
        { id: 'c1', name: 'C', color: '#000', schedule: [], semesterId: 's1', linkedTaskIds: ['keep', 'gone'], createdAt: '', updatedAt: '' },
      ],
    });
    expect(cleaned.progressRecords).toHaveLength(1);
    expect(cleaned.taskOccurrences).toHaveLength(0);
    expect(cleaned.courses[0]?.linkedTaskIds).toEqual(['keep']);
    expect(cleaned.anyChanged).toBe(true);
  });

  it('M-12: migrateLegacyTaskLogsToRecords handles invalid log.timestamp safely', () => {
    const db = createBaseSnapshot();
    db.tasks = [
      {
        id: 'legacy-1',
        title: 'Legacy',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        dateMode: 'progress',
        createdAt: '2026-04-01T00:00:00.000Z',
        updatedAt: '2026-04-02T00:00:00.000Z',
        progressConfig: {
          type: 'count',
          total: 5,
          unit: '次',
          currentCount: 1,
          logs: [{ timestamp: 'not-a-timestamp' as any, value: 1, absoluteValue: 1, date: '2026-04-01' }],
        },
      },
    ];
    const migrated = migrateLegacyTaskLogsToRecords(db);
    expect(migrated.progressRecords).toHaveLength(1);
    expect(migrated.progressRecords?.[0]?.createdAt).toBe('2026-04-02T00:00:00.000Z');
  });
});
