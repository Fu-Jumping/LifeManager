// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_USER_SETTINGS, mergeSettings } from '../shared/settings';
import type {
  Course,
  CourseException,
  DBData,
  DailyWater,
  DietFavorite,
  DietRecord,
  FocusLog,
  Habit,
  HabitRecord,
  Semester,
  SleepRecord,
  TaskOccurrenceRecord,
  Task,
  WeeklyReview,
} from '../types';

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

const createTaskOccurrence = (
  overrides: Partial<TaskOccurrenceRecord> = {},
): TaskOccurrenceRecord => ({
  id: 'task-1:2026-03-24',
  taskId: 'task-1',
  occurrenceDate: '2026-03-24',
  statusOverride: 'completed',
  createdAt: '2026-03-24T08:00:00.000Z',
  updatedAt: '2026-03-24T08:00:00.000Z',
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

const createSleepRecord = (
  overrides: Partial<SleepRecord> = {},
): SleepRecord => ({
  id: 'sleep-1',
  date: '2026-03-23',
  bedTime: '23:30',
  wakeTime: '07:30',
  duration: 480,
  quality: 4,
  tags: ['stable'],
  createdAt: '2026-03-23T08:30:00.000Z',
  updatedAt: '2026-03-23T08:30:00.000Z',
  deletedAt: null,
  ...overrides,
});

const createDietRecord = (
  overrides: Partial<DietRecord> = {},
): DietRecord => ({
  id: 'diet-1',
  date: '2026-03-23',
  time: '12:00',
  type: 'lunch',
  name: 'Chicken Rice',
  tags: ['homemade'],
  createdAt: '2026-03-23T08:35:00.000Z',
  updatedAt: '2026-03-23T08:35:00.000Z',
  deletedAt: null,
  ...overrides,
});

const createDietFavorite = (
  overrides: Partial<DietFavorite> = {},
): DietFavorite => ({
  id: 'favorite-1',
  name: 'Chicken Rice',
  icons: ['FaBowlRice', 'FaDrumstickBite'],
  tags: ['homemade'],
  feeling: 'perfect',
  createdAt: '2026-03-23T08:36:00.000Z',
  updatedAt: '2026-03-23T08:36:00.000Z',
  deletedAt: null,
  lastUsedAt: null,
  ...overrides,
});

const createWaterRecord = (
  overrides: Partial<DailyWater> = {},
): DailyWater => ({
  id: 'water:2026-03-23',
  date: '2026-03-23',
  amount: 500,
  goal: 2000,
  goalUpdatedAt: '2026-03-23T08:40:00.000Z',
  intakes: [
    {
      intakeId: 'water:2026-03-23:intake:1',
      time: '08:40',
      amount: 500,
      createdAt: '2026-03-23T08:40:00.000Z',
      updatedAt: '2026-03-23T08:40:00.000Z',
      deletedAt: null,
    },
  ],
  createdAt: '2026-03-23T08:40:00.000Z',
  updatedAt: '2026-03-23T08:40:00.000Z',
  deletedAt: null,
  ...overrides,
});

const createCourse = (overrides: Partial<Course> = {}): Course => ({
  id: 'course-1',
  name: 'Linear Algebra',
  teacher: 'Prof. Banach',
  color: '#1677ff',
  defaultLocation: 'Room 101',
  schedule: [
    {
      id: 'course-schedule-1',
      dayOfWeek: 1,
      startTime: '08:00',
      endTime: '09:35',
      location: 'Room 101',
      weekType: 'all',
      startWeek: 1,
      endWeek: 16,
    },
  ],
  semesterId: 'semester-1',
  createdAt: '2026-03-23T08:45:00.000Z',
  updatedAt: '2026-03-23T08:45:00.000Z',
  deletedAt: null,
  ...overrides,
});

const createCourseException = (
  overrides: Partial<CourseException> = {},
): CourseException => ({
  id: 'course-exception-1',
  courseId: 'course-1',
  originalDate: '2026-03-24',
  type: 'modify',
  newStartTime: '10:00',
  newEndTime: '11:35',
  newLocation: 'Room 202',
  createdAt: '2026-03-23T08:50:00.000Z',
  updatedAt: '2026-03-23T08:50:00.000Z',
  deletedAt: null,
  ...overrides,
});

const createSemester = (overrides: Partial<Semester> = {}): Semester => ({
  id: 'semester-1',
  name: '2026 Spring',
  startDate: '2026-02-23',
  totalWeeks: 18,
  isCurrent: true,
  createdAt: '2026-03-23T08:55:00.000Z',
  updatedAt: '2026-03-23T08:55:00.000Z',
  deletedAt: null,
  ...overrides,
});

const createWeeklyReview = (
  overrides: Partial<WeeklyReview> = {},
): WeeklyReview => ({
  id: 'review-1',
  startDate: '2026-03-16',
  endDate: '2026-03-22',
  content: 'Weekly wrap-up',
  nextWeekPlan: 'Continue sync work',
  statsSnapshot: {
    totalFocusMinutes: 300,
    completedTasks: 12,
    completionRate: 0.8,
  },
  createdAt: '2026-03-23T09:00:00.000Z',
  updatedAt: '2026-03-23T09:00:00.000Z',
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
  taskOccurrences: [
    createTaskOccurrence({
      updatedAt: '2026-03-23T09:35:00.000Z',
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
  dietFavorites: [],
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

const applyWithHelper = async (
  snapshot: DBData,
  records: any[],
): Promise<{ appliedCount: number; snapshot: DBData }> => {
  const helper = await import('./syncApply');
  return helper.applySyncRecordsToSnapshot(snapshot, records);
};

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
      'task-1:2026-03-24',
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

  it('serializes expanded domains into the outbox with stable ids and tombstones', async () => {
    const mod = await import('./syncRepository').catch(() => null);

    expect(mod).not.toBeNull();
    if (!mod) {
      return;
    }

    const snapshot = createSnapshot();
    snapshot.tasks = [];
    snapshot.taskOccurrences = [
      createTaskOccurrence({
        id: 'task-2:2026-03-25',
        taskId: 'task-2',
        occurrenceDate: '2026-03-25',
        updatedAt: '2026-03-23T10:00:30.000Z',
      }),
    ];
    snapshot.habits = [];
    snapshot.habitRecords = [];
    snapshot.focusLogs = [];
    snapshot.journals = {};
    snapshot.settings = mergeSettings({});
    snapshot.sleepRecords = [
      createSleepRecord({
        updatedAt: '2026-03-23T10:01:00.000Z',
        sleepLatencyMinutes: 20,
        nightAwakenings: 2,
        wakeEnergy: 4,
        naps: [
          {
            id: 'nap-1',
            startTime: '13:00',
            endTime: '13:25',
            duration: 25,
            source: 'manual',
          },
        ],
        source: 'manual',
        sourceUpdatedAt: '2026-03-23T10:01:00.000Z',
      }),
    ];
    snapshot.dietRecords = [
      createDietRecord({
        updatedAt: '2026-03-23T10:02:00.000Z',
      }),
    ];
    snapshot.dietFavorites = [
      createDietFavorite({
        updatedAt: '2026-03-23T10:02:30.000Z',
      }),
    ];
    snapshot.waterRecords = [
      createWaterRecord({
        updatedAt: '2026-03-23T10:03:00.000Z',
      }),
    ];
    snapshot.courses = [
      createCourse({
        updatedAt: '2026-03-23T10:04:00.000Z',
      }),
    ];
    snapshot.courseExceptions = [
      createCourseException({
        updatedAt: '2026-03-23T10:05:00.000Z',
      }),
    ];
    snapshot.semesters = [
      createSemester({
        updatedAt: '2026-03-23T10:06:00.000Z',
      }),
    ];
    snapshot.weeklyReviews = [
      createWeeklyReview({
        updatedAt: '2026-03-23T10:07:00.000Z',
        deletedAt: '2026-03-23T10:07:00.000Z',
      }),
    ];

    const repository = mod.createSyncRepository({
      appRepo: {
        readSnapshot: vi.fn(async () => snapshot),
      } as any,
    });

    const items = await repository.prepareOutboxItems({
      deviceId: 'device-1',
      cursor: null,
    });

    expect(items.map((item: any) => item.envelope.domain)).toEqual([
      'taskOccurrences',
      'sleepRecords',
      'dietRecords',
      'dietFavorites',
      'waterRecords',
      'courses',
      'courseExceptions',
      'semesters',
      'weeklyReviews',
    ]);

    expect(
      items.find((item: any) => item.envelope.domain === 'taskOccurrences'),
    ).toMatchObject({
      envelope: {
        domain: 'taskOccurrences',
        recordId: 'task-2:2026-03-25',
        operation: 'upsert',
        payload: expect.objectContaining({
          id: 'task-2:2026-03-25',
          taskId: 'task-2',
          occurrenceDate: '2026-03-25',
        }),
      },
    });

    const sleepOutboxItem = items.find((item: any) => item.envelope.domain === 'sleepRecords');
    expect(sleepOutboxItem).toMatchObject({
      envelope: {
        domain: 'sleepRecords',
        recordId: 'sleep-1',
        operation: 'upsert',
        payload: expect.objectContaining({
          id: 'sleep-1',
          date: '2026-03-23',
          bedTime: '23:30',
          wakeTime: '07:30',
          duration: 480,
          quality: 4,
          tags: ['stable'],
        }),
      },
    });
    expect((sleepOutboxItem as any).envelope.payload).not.toHaveProperty('sleepLatencyMinutes');
    expect((sleepOutboxItem as any).envelope.payload).not.toHaveProperty('nightAwakenings');
    expect((sleepOutboxItem as any).envelope.payload).not.toHaveProperty('wakeEnergy');
    expect((sleepOutboxItem as any).envelope.payload).not.toHaveProperty('naps');
    expect((sleepOutboxItem as any).envelope.payload).not.toHaveProperty('source');
    expect((sleepOutboxItem as any).envelope.payload).not.toHaveProperty('sourceUpdatedAt');

    expect(
      items.find((item: any) => item.envelope.domain === 'dietFavorites'),
    ).toMatchObject({
      envelope: {
        domain: 'dietFavorites',
        recordId: 'favorite-1',
        operation: 'upsert',
        payload: expect.objectContaining({
          id: 'favorite-1',
          name: 'Chicken Rice',
        }),
      },
    });

    expect(
      items.find((item: any) => item.envelope.domain === 'waterRecords'),
    ).toMatchObject({
      envelope: {
        domain: 'waterRecords',
        recordId: 'water:2026-03-23',
        operation: 'upsert',
        payload: expect.objectContaining({
          id: 'water:2026-03-23',
          date: '2026-03-23',
        }),
      },
    });

    expect(
      items.find((item: any) => item.envelope.domain === 'weeklyReviews'),
    ).toMatchObject({
      id: 'device-1:weeklyReviews:review-1:2026-03-23T10:07:00.000Z:delete',
      envelope: {
        domain: 'weeklyReviews',
        recordId: 'review-1',
        operation: 'delete',
        payload: null,
        deletedAt: '2026-03-23T10:07:00.000Z',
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
    snapshot.taskOccurrences = [];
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
    snapshot.taskOccurrences = [];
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
    const applySyncRecords = vi.fn(async (records: any[]) =>
      applyWithHelper(snapshot, records),
    );
    const repository = mod.createSyncRepository({
      appRepo: {
        applySyncRecords,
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
    expect(applySyncRecords).toHaveBeenCalledTimes(1);

    const nextSnapshot = result.snapshot;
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

  it('delegates pulled records to appRepo.applySyncRecords so main-side apply uses the latest snapshot', async () => {
    const mod = await import('./syncRepository').catch(() => null);

    expect(mod).not.toBeNull();
    if (!mod) {
      return;
    }

    const staleSnapshot = createSnapshot();
    const readSnapshot = vi.fn(async () => staleSnapshot);
    const replaceSnapshot = vi.fn(async (nextSnapshot: DBData) => nextSnapshot);
    const concurrentSleepRecord: SleepRecord = {
      id: 'sleep-1',
      date: '2026-03-23',
      bedTime: '23:30',
      wakeTime: '07:30',
      duration: 480,
      quality: 4,
      tags: ['stable'],
      createdAt: '2026-03-23T10:40:00.000Z',
      updatedAt: '2026-03-23T10:40:00.000Z',
    };
    const latestSnapshot: DBData = {
      ...createSnapshot(),
      sleepRecords: [concurrentSleepRecord],
    };
    const applySyncRecords = vi.fn(async () => ({
      appliedCount: 1,
      snapshot: {
        ...latestSnapshot,
        tasks: latestSnapshot.tasks.map((task) =>
          task.id === 'task-1'
            ? {
                ...task,
                title: 'Write sync repository',
                updatedAt: '2026-03-23T11:00:00.000Z',
              }
            : task,
        ),
      },
    }));
    const repository = mod.createSyncRepository({
      appRepo: {
        readSnapshot,
        replaceSnapshot,
        applySyncRecords,
      } as any,
    });

    const result = await repository.applyPullRecords([
      {
        domain: 'tasks',
        recordId: 'task-1',
        operation: 'upsert',
        payload: {
          ...staleSnapshot.tasks[0],
          title: 'Write sync repository',
          updatedAt: '2026-03-23T11:00:00.000Z',
        },
        updatedAt: '2026-03-23T11:00:00.000Z',
        deviceId: 'device-remote',
        idempotencyKey: 'remote-task-1',
      },
    ]);

    expect(readSnapshot).not.toHaveBeenCalled();
    expect(applySyncRecords).toHaveBeenCalledWith([
      expect.objectContaining({
        domain: 'tasks',
        recordId: 'task-1',
        operation: 'upsert',
      }),
    ]);
    expect(replaceSnapshot).not.toHaveBeenCalled();
    expect(result.snapshot.sleepRecords).toEqual([concurrentSleepRecord]);
    expect(result.snapshot.tasks.find((task) => task.id === 'task-1')?.title).toBe(
      'Write sync repository',
    );
  });

  it('applies pulled daily summary section visibility as a user settings record', async () => {
    const mod = await import('./syncRepository').catch(() => null);

    expect(mod).not.toBeNull();
    if (!mod) {
      return;
    }

    const snapshot = createSnapshot();
    const applySyncRecords = vi.fn(async (records: any[]) =>
      applyWithHelper(snapshot, records),
    );
    const repository = mod.createSyncRepository({
      appRepo: {
        applySyncRecords,
      } as any,
    });

    const result = await repository.applyPullRecords([
      {
        domain: 'userSettings',
        recordId: 'dailySummary.sections.focus',
        operation: 'upsert',
        payload: {
          value: false,
        },
        updatedAt: '2026-04-13T10:00:00.000Z',
        deviceId: 'device-remote',
        idempotencyKey: 'remote-setting-daily-summary-focus',
      },
    ]);

    expect(result.appliedCount).toBe(1);
    expect(applySyncRecords).toHaveBeenCalledTimes(1);

    const nextSnapshot = result.snapshot;
    expect(nextSnapshot.settings.dailySummary.sections.focus).toBe(false);
    expect(
      nextSnapshot.settings.syncMetadata?.userSettingsPathUpdatedAt?.[
        'dailySummary.sections.focus'
      ],
    ).toBe('2026-04-13T10:00:00.000Z');
    expect(
      nextSnapshot.settings.syncMetadata?.userSettingsPathOperations?.[
        'dailySummary.sections.focus'
      ],
    ).toBe('upsert');
  });

  it('applies pulled pomodoro cycle settings as one userSettings path record', async () => {
    const mod = await import('./syncRepository').catch(() => null);

    expect(mod).not.toBeNull();
    if (!mod) {
      return;
    }

    const snapshot = createSnapshot();
    const applySyncRecords = vi.fn(async (records: any[]) =>
      applyWithHelper(snapshot, records),
    );
    const repository = mod.createSyncRepository({
      appRepo: {
        applySyncRecords,
      } as any,
    });

    const result = await repository.applyPullRecords([
      {
        domain: 'userSettings',
        recordId: 'focus.pomodoro',
        operation: 'upsert',
        payload: {
          value: {
            enabled: true,
            rounds: 6,
            shortBreakMinutes: 999,
            longBreakMinutes: 0,
            sets: 0,
            autoStartNext: true,
          },
        },
        updatedAt: '2026-11-04T10:00:00.000Z',
        deviceId: 'device-remote',
        idempotencyKey: 'remote-setting-focus-pomodoro',
      },
    ]);

    expect(result.appliedCount).toBe(1);
    expect(applySyncRecords).toHaveBeenCalledTimes(1);

    const nextSnapshot = result.snapshot;
    expect(nextSnapshot.settings.focus.pomodoro).toEqual({
      enabled: true,
      rounds: 6,
      shortBreakMinutes: 60,
      longBreakMinutes: 0,
      sets: 0,
      autoStartNext: true,
    });
    expect(
      nextSnapshot.settings.syncMetadata?.userSettingsPathUpdatedAt?.['focus.pomodoro'],
    ).toBe('2026-11-04T10:00:00.000Z');
    expect(
      nextSnapshot.settings.syncMetadata?.userSettingsPathOperations?.['focus.pomodoro'],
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

    const applySyncRecords = vi.fn(async (records: any[]) =>
      applyWithHelper(snapshot, records),
    );
    const repository = mod.createSyncRepository({
      appRepo: {
        applySyncRecords,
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
    expect(applySyncRecords).toHaveBeenCalledTimes(1);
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

    const applySyncRecords = vi.fn(async (records: any[]) =>
      applyWithHelper(snapshot, records),
    );
    const repository = mod.createSyncRepository({
      appRepo: {
        applySyncRecords,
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
    expect(applySyncRecords).toHaveBeenCalledTimes(1);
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
        applySyncRecords: vi.fn(async (records: any[]) => {
          const result = await applyWithHelper(persistedSnapshot, records);
          persistedSnapshot = result.snapshot;
          return result;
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
    expect(pullResult.snapshot.settings.general.username).toBe(
      DEFAULT_USER_SETTINGS.general.username,
    );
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
