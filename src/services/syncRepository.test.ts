// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { mergeSettings } from '../shared/settings';
import type { DBData, FocusLog, Habit, HabitRecord, Task } from '../types';

const createTask = (overrides: Partial<Task> = {}): Task => ({
  id: 'task-1',
  title: 'Task',
  status: 'todo',
  isDailyPlan: false,
  timeSpent: 0,
  createdAt: '2026-03-23T08:00:00.000Z',
  updatedAt: '2026-03-23T08:00:00.000Z',
  ...overrides,
});

const createHabit = (overrides: Partial<Habit> = {}): Habit => ({
  id: 'habit-1',
  title: 'Read',
  type: 'boolean',
  goal: 1,
  unit: '次',
  frequency: { type: 'daily' },
  archived: false,
  createdAt: '2026-03-23T08:00:00.000Z',
  updatedAt: '2026-03-23T08:00:00.000Z',
  deletedAt: null,
  ...overrides,
});

const createHabitRecord = (
  overrides: Partial<HabitRecord> = {},
): HabitRecord => ({
  id: 'habit-record-1',
  habitId: 'habit-1',
  date: '2026-03-23',
  value: 1,
  completed: true,
  createdAt: '2026-03-23T08:10:00.000Z',
  updatedAt: '2026-03-23T08:10:00.000Z',
  deletedAt: null,
  ...overrides,
});

const createFocusLog = (overrides: Partial<FocusLog> = {}): FocusLog => ({
  id: 'focus-1',
  date: '2026-03-23',
  startTime: '09:00',
  endTime: '09:30',
  duration: 30,
  tag: 'Deep Work',
  createdAt: '2026-03-23T08:20:00.000Z',
  updatedAt: '2026-03-23T08:20:00.000Z',
  deletedAt: null,
  ...overrides,
});

const createSnapshot = (): DBData => ({
  tasks: [
    createTask({
      id: 'task-1',
      title: 'Write contract tests',
      updatedAt: '2026-03-23T09:30:00.000Z',
    }),
    createTask({
      id: 'task-2',
      title: 'Old deleted task',
      updatedAt: '2026-03-23T10:30:00.000Z',
      deletedAt: '2026-03-23T10:30:00.000Z',
    }),
  ],
  habits: [
    createHabit({
      id: 'habit-1',
      updatedAt: '2026-03-23T09:00:00.000Z',
    }),
  ],
  habitRecords: [
    createHabitRecord({
      id: 'habit-record-1',
      updatedAt: '2026-03-23T09:10:00.000Z',
    }),
  ],
  focusLogs: [
    createFocusLog({
      id: 'focus-1',
      updatedAt: '2026-03-23T09:20:00.000Z',
    }),
  ],
  progressRecords: [],
  countdowns: [],
  journals: {
    '2026-03-23': {
      date: '2026-03-23',
      lifeLog: 'Synced notes',
      tomorrowPlan: 'Implement sync client',
      showInLibrary: true,
      updatedAt: '2026-03-23T09:40:00.000Z',
    },
  },
  dailyStats: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [],
  sleepRecords: [],
  dietRecords: [],
  waterRecords: [],
  settings: mergeSettings({
    general: {
      username: 'Sky',
    },
    notifications: {
      dailySummary: {
        enabled: true,
        time: '20:00',
      },
    },
    syncMetadata: {
      userSettingsPathUpdatedAt: {
        'general.username': '2026-03-23T09:50:00.000Z',
        'notifications.dailySummary.time': '2026-03-23T09:55:00.000Z',
      },
      userSettingsPathOperations: {
        'general.username': 'upsert',
        'notifications.dailySummary.time': 'upsert',
      },
    },
  }),
});

describe('syncRepository', () => {
  it('prepares sorted outbox items from the current snapshot', async () => {
    const mod = await import('./syncRepository').catch(() => null);

    expect(mod).not.toBeNull();
    if (!mod) {
      return;
    }

    const snapshot = createSnapshot();
    const repository = mod.createSyncRepository({
      appRepo: {
        readSnapshot: vi.fn(async () => snapshot),
      } as any,
    });

    const items = await repository.prepareOutboxItems({
      deviceId: 'device-1',
      cursor: null,
    });

    expect(items.map((item: any) => item.envelope.recordId)).toEqual([
      'habit-1',
      'habit-record-1',
      'focus-1',
      'task-1',
      '2026-03-23',
      'general.username',
      'notifications.dailySummary.time',
      'task-2',
    ]);

    expect(items.find((item: any) => item.envelope.recordId === 'task-2'))
      .toMatchObject({
        id: 'device-1:tasks:task-2:2026-03-23T10:30:00.000Z:delete',
        envelope: {
          domain: 'tasks',
          recordId: 'task-2',
          operation: 'delete',
          payload: null,
          deletedAt: '2026-03-23T10:30:00.000Z',
        },
      });

    expect(items.find((item: any) => item.envelope.recordId === 'general.username'))
      .toMatchObject({
        envelope: {
          domain: 'userSettings',
          recordId: 'general.username',
          operation: 'upsert',
          payload: { value: 'Sky' },
          updatedAt: '2026-03-23T09:50:00.000Z',
        },
      });
  });

  it('uses idempotency key as the cursor tie-breaker for same updatedAt and recordId outbox items', async () => {
    const mod = await import('./syncRepository').catch(() => null);

    expect(mod).not.toBeNull();
    if (!mod) {
      return;
    }

    const snapshot = createSnapshot();
    snapshot.tasks = [
      createTask({
        id: 'zzz-shared',
        title: 'Shared task',
        updatedAt: '2026-03-23T10:00:00.000Z',
      }),
    ];
    snapshot.habits = [
      createHabit({
        id: 'zzz-shared',
        title: 'Shared habit',
        updatedAt: '2026-03-23T10:00:00.000Z',
      }),
    ];
    snapshot.habitRecords = [];
    snapshot.focusLogs = [];
    snapshot.journals = {};
    snapshot.settings = mergeSettings({});

    const repository = mod.createSyncRepository({
      appRepo: {
        readSnapshot: vi.fn(async () => snapshot),
      } as any,
    });

    const items = await repository.prepareOutboxItems({
      deviceId: 'device-1',
      cursor: {
        updatedAfter: '2026-03-23T10:00:00.000Z',
        lastSeenId: 'zzz-shared',
        lastSeenIdempotencyKey:
          'device-1:habits:zzz-shared:2026-03-23T10:00:00.000Z:upsert',
      } as any,
    });

    expect(items.map((item: any) => item.id)).toEqual([
      'device-1:tasks:zzz-shared:2026-03-23T10:00:00.000Z:upsert',
    ]);
  });

  it('suppresses remote pull echoes from the snapshot-driven outbox until the record changes locally', async () => {
    const mod = await import('./syncRepository').catch(() => null);

    expect(mod).not.toBeNull();
    if (!mod) {
      return;
    }

    const snapshot = createSnapshot();
    snapshot.tasks = [
      createTask({
        id: 'task-remote',
        title: 'Remote task',
        updatedAt: '2026-03-23T10:05:00.000Z',
      }),
    ];
    snapshot.habits = [];
    snapshot.habitRecords = [];
    snapshot.focusLogs = [];
    snapshot.journals = {};
    snapshot.settings = mergeSettings({});

    const repository = mod.createSyncRepository({
      appRepo: {
        readSnapshot: vi.fn(async () => snapshot),
      } as any,
    });

    const items = await repository.prepareOutboxItems({
      deviceId: 'device-1',
      cursor: null,
      pullEchoes: {
        'tasks:task-remote': {
          updatedAt: '2026-03-23T10:05:00.000Z',
          operation: 'upsert',
          deletedAt: null,
        },
      },
    } as any);

    expect(items).toEqual([]);
  });

  it('applies pulled records into a next snapshot and persists atomically', async () => {
    const mod = await import('./syncRepository').catch(() => null);

    expect(mod).not.toBeNull();
    if (!mod) {
      return;
    }

    const snapshot = createSnapshot();
    const replaceSnapshot = vi.fn(async (nextSnapshot: DBData) => nextSnapshot);
    const repository = mod.createSyncRepository({
      appRepo: {
        readSnapshot: vi.fn(async () => snapshot),
        replaceSnapshot,
      } as any,
    });

    const result = await repository.applyPullRecords([
      {
        domain: 'tasks',
        recordId: 'task-1',
        operation: 'upsert',
        payload: {
          ...snapshot.tasks[0],
          title: 'Write sync repository',
          updatedAt: '2026-03-23T11:00:00.000Z',
        },
        updatedAt: '2026-03-23T11:00:00.000Z',
        deviceId: 'device-remote',
        idempotencyKey: 'remote-task-1',
      },
      {
        domain: 'journals',
        recordId: '2026-03-23',
        operation: 'delete',
        payload: null,
        updatedAt: '2026-03-23T11:05:00.000Z',
        deletedAt: '2026-03-23T11:05:00.000Z',
        deviceId: 'device-remote',
        idempotencyKey: 'remote-journal-1',
      },
      {
        domain: 'userSettings',
        recordId: 'notifications.dailySummary.time',
        operation: 'upsert',
        payload: {
          value: '08:30',
        },
        updatedAt: '2026-03-23T11:10:00.000Z',
        deviceId: 'device-remote',
        idempotencyKey: 'remote-setting-1',
      },
    ]);

    expect(result.appliedCount).toBe(3);
    expect(replaceSnapshot).toHaveBeenCalledTimes(1);

    const nextSnapshot = replaceSnapshot.mock.calls[0]?.[0] as DBData;
    expect(nextSnapshot.tasks.find((task) => task.id === 'task-1')?.title).toBe(
      'Write sync repository',
    );
    expect(nextSnapshot.journals['2026-03-23']).toBeUndefined();
    expect(nextSnapshot.settings.notifications.dailySummary.time).toBe('08:30');
    expect(
      nextSnapshot.settings.syncMetadata?.userSettingsPathUpdatedAt?.[
        'notifications.dailySummary.time'
      ],
    ).toBe('2026-03-23T11:10:00.000Z');
    expect(
      nextSnapshot.settings.syncMetadata?.userSettingsPathOperations?.[
        'notifications.dailySummary.time'
      ],
    ).toBe('upsert');
  });

  it('treats an identical delete tombstone as an idempotent no-op', async () => {
    const mod = await import('./syncRepository').catch(() => null);

    expect(mod).not.toBeNull();
    if (!mod) {
      return;
    }

    const snapshot = createSnapshot();
    snapshot.habits = [
      createHabit({
        id: 'habit-2',
        title: 'Archived habit',
        archived: true,
        updatedAt: '2026-03-23T10:06:00.000Z',
        deletedAt: '2026-03-23T10:06:00.000Z',
      }),
    ];

    const replaceSnapshot = vi.fn(async (nextSnapshot: DBData) => nextSnapshot);
    const repository = mod.createSyncRepository({
      appRepo: {
        readSnapshot: vi.fn(async () => snapshot),
        replaceSnapshot,
      } as any,
    });

    const result = await repository.applyPullRecords([
      {
        domain: 'habits',
        recordId: 'habit-2',
        operation: 'delete',
        payload: null,
        updatedAt: '2026-03-23T10:06:00.000Z',
        deletedAt: '2026-03-23T10:06:00.000Z',
        deviceId: 'device-remote',
        idempotencyKey: 'remote-habit-delete',
      },
    ]);

    expect(result.appliedCount).toBe(0);
    expect(replaceSnapshot).not.toHaveBeenCalled();
    expect(result.snapshot.habits).toEqual(snapshot.habits);
  });

  it('treats an identical userSettings delete tombstone as an idempotent no-op', async () => {
    const mod = await import('./syncRepository').catch(() => null);

    expect(mod).not.toBeNull();
    if (!mod) {
      return;
    }

    const snapshot = createSnapshot();
    snapshot.settings = mergeSettings({
      syncMetadata: {
        userSettingsPathUpdatedAt: {
          'general.username': '2026-03-23T11:10:00.000Z',
        },
        userSettingsPathOperations: {
          'general.username': 'delete',
        },
      },
    });

    const replaceSnapshot = vi.fn(async (nextSnapshot: DBData) => nextSnapshot);
    const repository = mod.createSyncRepository({
      appRepo: {
        readSnapshot: vi.fn(async () => snapshot),
        replaceSnapshot,
      } as any,
    });

    const result = await repository.applyPullRecords([
      {
        domain: 'userSettings',
        recordId: 'general.username',
        operation: 'delete',
        payload: null,
        updatedAt: '2026-03-23T11:10:00.000Z',
        deletedAt: '2026-03-23T11:10:00.000Z',
        deviceId: 'device-remote',
        idempotencyKey:
          'device-remote:userSettings:general.username:2026-03-23T11:10:00.000Z:delete',
      },
    ]);

    expect(result.appliedCount).toBe(0);
    expect(replaceSnapshot).not.toHaveBeenCalled();
    expect(result.snapshot.settings).toEqual(snapshot.settings);
  });

  it('does not re-emit a pulled userSettings delete as a local default-value upsert', async () => {
    const mod = await import('./syncRepository').catch(() => null);

    expect(mod).not.toBeNull();
    if (!mod) {
      return;
    }

    const snapshot = createSnapshot();
    snapshot.settings = mergeSettings({
      general: {
        username: 'Sky',
      },
      syncMetadata: {
        userSettingsPathUpdatedAt: {
          'general.username': '2026-03-23T09:50:00.000Z',
        },
        userSettingsPathOperations: {
          'general.username': 'upsert',
        },
      },
    });

    let persistedSnapshot = snapshot;
    const repository = mod.createSyncRepository({
      appRepo: {
        readSnapshot: vi.fn(async () => persistedSnapshot),
        replaceSnapshot: vi.fn(async (nextSnapshot: DBData) => {
          persistedSnapshot = nextSnapshot;
          return nextSnapshot;
        }),
      } as any,
    });

    const pullResult = await repository.applyPullRecords([
      {
        domain: 'userSettings',
        recordId: 'general.username',
        operation: 'delete',
        payload: null,
        updatedAt: '2026-03-23T11:10:00.000Z',
        deletedAt: '2026-03-23T11:10:00.000Z',
        deviceId: 'device-remote',
        idempotencyKey: 'device-remote:userSettings:general.username:2026-03-23T11:10:00.000Z:delete',
      },
    ]);

    expect(pullResult.appliedCount).toBe(1);
    expect(pullResult.snapshot.settings.general.username).toBe('User');
    expect(
      pullResult.snapshot.settings.syncMetadata?.userSettingsPathOperations?.[
        'general.username'
      ],
    ).toBe('delete');

    const outboxItems = await repository.prepareOutboxItems({
      deviceId: 'device-1',
      cursor: null,
      pullEchoes: {
        'userSettings:general.username': {
          updatedAt: '2026-03-23T11:10:00.000Z',
          operation: 'delete',
          deletedAt: '2026-03-23T11:10:00.000Z',
        },
      },
    } as any);

    expect(
      outboxItems.find((item: any) => item.envelope.recordId === 'general.username'),
    ).toBeUndefined();
  });

  it('serializes legacy default-valued userSettings metadata without operation markers as delete tombstones', async () => {
    const mod = await import('./syncRepository').catch(() => null);

    expect(mod).not.toBeNull();
    if (!mod) {
      return;
    }

    const snapshot = createSnapshot();
    snapshot.settings = mergeSettings({
      syncMetadata: {
        userSettingsPathUpdatedAt: {
          'general.username': '2026-03-23T11:10:00.000Z',
        },
      },
    });

    const repository = mod.createSyncRepository({
      appRepo: {
        readSnapshot: vi.fn(async () => snapshot),
      } as any,
    });

    const outboxItems = await repository.prepareOutboxItems({
      deviceId: 'device-1',
      cursor: null,
    });

    expect(
      outboxItems.find((item: any) => item.envelope.recordId === 'general.username'),
    ).toMatchObject({
      envelope: {
        domain: 'userSettings',
        recordId: 'general.username',
        operation: 'delete',
        payload: null,
        updatedAt: '2026-03-23T11:10:00.000Z',
        deletedAt: '2026-03-23T11:10:00.000Z',
      },
    });
  });
});
