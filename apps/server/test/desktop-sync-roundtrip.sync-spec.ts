import type { AddressInfo } from 'node:net';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { normalizeDailyWaterRecord } from '../../../src/commands/waterModel';
import type { AppRepository } from '../../../src/repositories/appRepository';
import type { AuthSessionStore } from '../../../src/services/authSessionStore';
import { createSyncClient } from '../../../src/services/syncClient';
import { DEFAULT_SETTINGS } from '../../../src/shared/settings';
import { applySyncRecordsToSnapshot } from '../../../src/services/syncApply';
import {
  createSyncManager,
  DEFAULT_SYNC_PULL_BATCH_SIZE,
} from '../../../src/services/syncManager';
import { createSyncRepository } from '../../../src/services/syncRepository';
import type {
  Course,
  CourseException,
  DBData,
  DailyJournal,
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
} from '../../../src/types';
import type {
  AuthSessionLifecycleState,
  AuthSessionSnapshot,
} from '../../../src/types/auth';
import type {
  SyncDeviceRegistrationRequest,
  SyncDeviceRegistrationResponse,
  SyncPullRequest,
  SyncPullResponse,
  SyncPushRequest,
  SyncPushResponse,
  SyncStateSnapshot,
} from '../../../src/types/sync';
import { configureApp } from '../src/bootstrap';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/modules/database/prisma.service';
import {
  createJwksTestServer,
  type JwksTestServer,
} from './support/jwks-test-server';

type MemoryUser = {
  id: string;
  authIssuer: string;
  authSubject: string;
};

type MemoryDevice = {
  id: string;
  userId: string;
  platform: string | null;
  appVersion: string | null;
  registeredAt: Date;
  lastSeenAt: Date | null;
};

type MemorySyncRecord = {
  userId: string;
  deviceId: string;
  domain: string;
  recordId: string;
  operation: string;
  payload: unknown;
  updatedAt: Date;
  deletedAt: Date | null;
  idempotencyKey: string;
  createdAt: Date;
};

type UserAuthWhere = {
  authIssuer_authSubject: {
    authIssuer: string;
    authSubject: string;
  };
};

type UserSelect = {
  id?: boolean;
};

type UserUpsertArgs = {
  where: UserAuthWhere;
  create: {
    authIssuer: string;
    authSubject: string;
  };
  update?: Record<string, never>;
  select?: UserSelect;
};

type UserFindUniqueArgs = {
  where: UserAuthWhere;
  select?: UserSelect;
};

type DeviceSelect = {
  id?: boolean;
  userId?: boolean;
  platform?: boolean;
  appVersion?: boolean;
  registeredAt?: boolean;
  lastSeenAt?: boolean;
};

type DeviceFindUniqueArgs = {
  where:
    | {
        id: string;
      }
    | {
        userId_id: {
          userId: string;
          id: string;
        };
      };
  select?: DeviceSelect;
};

type DeviceUpsertArgs = {
  where: {
    id: string;
  };
  create: {
    id: string;
    userId: string;
    platform?: string | null;
    appVersion?: string | null;
    registeredAt: Date;
    lastSeenAt?: Date | null;
  };
  update: {
    userId?: string;
    platform?: string | null;
    appVersion?: string | null;
    lastSeenAt?: Date | null;
  };
  select?: DeviceSelect;
};

type DeviceUpdateArgs = {
  where: {
    id: string;
  };
  data: {
    lastSeenAt?: Date | null;
  };
};

type DeviceDeleteManyArgs = {
  where: {
    userId: string;
    id: string;
  };
};

type SyncCursorCondition = {
  updatedAt?: Date | { gt: Date };
  recordId?: string | { gt: string };
  idempotencyKey?: { gt: string };
};

type SyncRecordFindWhere = {
  userId: string;
  OR?: SyncCursorCondition[];
};

type SyncRecordCreateManyInput = {
  userId: string;
  deviceId: string;
  domain: string;
  recordId: string;
  operation: string;
  payload: unknown;
  updatedAt: Date;
  deletedAt: Date | null;
  idempotencyKey: string;
  createdAt: Date;
};

type SyncRecordCreateManyArgs = {
  data: SyncRecordCreateManyInput[];
  skipDuplicates?: boolean;
};

type SyncRecordSelection = Pick<
  MemorySyncRecord,
  | 'domain'
  | 'recordId'
  | 'operation'
  | 'payload'
  | 'updatedAt'
  | 'deletedAt'
  | 'deviceId'
  | 'idempotencyKey'
>;

type SyncRecordFindManyArgs = {
  where: SyncRecordFindWhere;
  take?: number;
};

type SyncCursorUpsertArgs = {
  where: {
    userId_deviceId_scope: {
      userId: string;
      deviceId: string;
      scope: string;
    };
  };
  create: {
    userId: string;
    deviceId: string;
    scope: string;
    updatedAfter: Date;
    lastSeenId: string | null;
    lastSeenIdempotencyKey: string | null;
  };
  update: {
    updatedAfter: Date;
    lastSeenId: string | null;
    lastSeenIdempotencyKey: string | null;
  };
};

type PrismaTransactionMock = {
  user: {
    upsert: (args: UserUpsertArgs) => Promise<{ id: string }>;
    findUnique: (args: UserFindUniqueArgs) => Promise<{ id: string } | null>;
  };
  device: {
    findUnique: (
      args: DeviceFindUniqueArgs,
    ) => Promise<Partial<MemoryDevice> | MemoryDevice | null>;
    upsert: (
      args: DeviceUpsertArgs,
    ) => Promise<Partial<MemoryDevice> | MemoryDevice>;
    update: (args: DeviceUpdateArgs) => Promise<{ id: string }>;
    deleteMany: (args: DeviceDeleteManyArgs) => Promise<{ count: number }>;
  };
  syncRecord: {
    createMany: (args: SyncRecordCreateManyArgs) => Promise<{ count: number }>;
    findMany: (args: SyncRecordFindManyArgs) => Promise<SyncRecordSelection[]>;
  };
  syncCursor: {
    upsert: (_args: SyncCursorUpsertArgs) => Promise<{ id: string }>;
  };
};

type PrismaMock = {
  $transaction: <T>(
    callback: (tx: PrismaTransactionMock) => Promise<T>,
  ) => Promise<T>;
  $disconnect: () => void;
};

const createTask = (overrides: Partial<Task> = {}): Task => ({
  id: 'task-1',
  title: 'Local task',
  status: 'todo',
  isDailyPlan: false,
  timeSpent: 0,
  createdAt: '2026-03-23T09:00:00.000Z',
  updatedAt: '2026-03-23T10:00:00.000Z',
  ...overrides,
});

const cloneDefaultSettings = (): NonNullable<DBData['settings']> =>
  structuredClone(
    DEFAULT_SETTINGS as unknown as NonNullable<DBData['settings']>,
  );

const createBlankSnapshot = (): DBData => ({
  tasks: [],
  taskOccurrences: [],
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
  settings: cloneDefaultSettings(),
});

const createSnapshot = (): DBData => ({
  ...createBlankSnapshot(),
  tasks: [createTask()],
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

const createJournal = (
  overrides: Partial<DailyJournal> = {},
): DailyJournal => ({
  date: '2026-03-23',
  lifeLog: 'Synced journal entry',
  tomorrowPlan: 'Keep the sync loop healthy',
  showInLibrary: true,
  updatedAt: '2026-03-23T10:06:00.000Z',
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
  createdAt: '2026-03-23T09:30:00.000Z',
  updatedAt: '2026-03-23T10:01:00.000Z',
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
  createdAt: '2026-03-23T10:02:00.000Z',
  updatedAt: '2026-03-23T10:02:00.000Z',
  deletedAt: null,
  ...overrides,
});

const createFocusLog = (overrides: Partial<FocusLog> = {}): FocusLog => ({
  id: 'focus-1',
  habitId: 'habit-1',
  date: '2026-03-23',
  startTime: '10:00',
  endTime: '10:30',
  duration: 30,
  tag: 'Reading',
  createdAt: '2026-03-23T10:03:00.000Z',
  updatedAt: '2026-03-23T10:03:00.000Z',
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
  createdAt: '2026-03-23T10:01:00.000Z',
  updatedAt: '2026-03-23T10:01:00.000Z',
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
  createdAt: '2026-03-23T10:02:00.000Z',
  updatedAt: '2026-03-23T10:02:00.000Z',
  deletedAt: null,
  ...overrides,
});

const createDietFavorite = (
  overrides: Partial<DietFavorite> = {},
): DietFavorite => ({
  id: 'favorite-1',
  name: 'Chicken Rice',
  icons: ['FaBowlRice'],
  tags: ['homemade'],
  feeling: 'perfect',
  createdAt: '2026-03-23T10:02:30.000Z',
  updatedAt: '2026-03-23T10:02:30.000Z',
  deletedAt: null,
  lastUsedAt: '2026-03-23T10:05:00.000Z',
  ...overrides,
});

const createWaterRecord = (
  overrides: Partial<DailyWater> = {},
): DailyWater =>
  normalizeDailyWaterRecord({
    id: 'water:2026-03-23',
    date: '2026-03-23',
    goal: 2000,
    goalUpdatedAt: '2026-03-23T10:03:00.000Z',
    createdAt: '2026-03-23T10:03:00.000Z',
    updatedAt: '2026-03-23T10:03:00.000Z',
    intakes: [
      {
        intakeId: 'intake-a',
        time: '10:03',
        amount: 300,
        createdAt: '2026-03-23T10:03:00.000Z',
        updatedAt: '2026-03-23T10:03:00.000Z',
        deletedAt: null,
      },
    ],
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
  createdAt: '2026-03-23T10:04:00.000Z',
  updatedAt: '2026-03-23T10:04:00.000Z',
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
  createdAt: '2026-03-23T10:05:00.000Z',
  updatedAt: '2026-03-23T10:05:00.000Z',
  deletedAt: null,
  ...overrides,
});

const createSemester = (overrides: Partial<Semester> = {}): Semester => ({
  id: 'semester-1',
  name: '2026 Spring',
  startDate: '2026-02-23',
  totalWeeks: 18,
  isCurrent: true,
  createdAt: '2026-03-23T10:06:00.000Z',
  updatedAt: '2026-03-23T10:06:00.000Z',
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
  createdAt: '2026-03-23T10:07:00.000Z',
  updatedAt: '2026-03-23T10:07:00.000Z',
  deletedAt: null,
  ...overrides,
});

const selectFields = <T extends object>(
  value: T | null,
  select?: Record<string, boolean>,
): Partial<T> | T | null => {
  if (!value || !select) {
    return value;
  }

  return Object.fromEntries(
    Object.entries(select)
      .filter(([, enabled]) => enabled)
      .map(([key]) => [key, (value as Record<string, unknown>)[key]]),
  ) as Partial<T>;
};

const readUpdatedAfter = (
  cursor: SyncCursorCondition[] | undefined,
): Date | null => {
  const updatedAt = cursor?.[0]?.updatedAt;
  if (
    typeof updatedAt === 'object' &&
    updatedAt !== null &&
    !('getTime' in updatedAt) &&
    'gt' in updatedAt
  ) {
    return updatedAt.gt;
  }

  return null;
};

const readLastSeenId = (
  cursor: SyncCursorCondition[] | undefined,
): string | null => {
  const secondRecordId = cursor?.[1]?.recordId;
  if (
    typeof secondRecordId === 'object' &&
    secondRecordId !== null &&
    'gt' in secondRecordId
  ) {
    return secondRecordId.gt;
  }

  const thirdRecordId = cursor?.[2]?.recordId;
  return typeof thirdRecordId === 'string' ? thirdRecordId : null;
};

const readLastSeenIdempotencyKey = (
  cursor: SyncCursorCondition[] | undefined,
): string | null => {
  const idempotencyKey = cursor?.[2]?.idempotencyKey;
  return typeof idempotencyKey === 'object' &&
    idempotencyKey !== null &&
    'gt' in idempotencyKey
    ? idempotencyKey.gt
    : null;
};

const compareSyncRecordPosition = (
  left: Pick<MemorySyncRecord, 'updatedAt' | 'recordId' | 'idempotencyKey'>,
  right: Pick<MemorySyncRecord, 'updatedAt' | 'recordId' | 'idempotencyKey'>,
) =>
  left.updatedAt.getTime() - right.updatedAt.getTime() ||
  left.recordId.localeCompare(right.recordId) ||
  left.idempotencyKey.localeCompare(right.idempotencyKey);

const isAfterSyncCursor = (
  record: MemorySyncRecord,
  cursor: SyncCursorCondition[] | undefined,
) => {
  if (!cursor) {
    return true;
  }

  const updatedAfter = readUpdatedAfter(cursor);
  if (!updatedAfter) {
    return true;
  }

  if (record.updatedAt > updatedAfter) {
    return true;
  }

  if (record.updatedAt < updatedAfter) {
    return false;
  }

  const lastSeenId = readLastSeenId(cursor);
  if (!lastSeenId) {
    return true;
  }

  if (record.recordId > lastSeenId) {
    return true;
  }

  if (record.recordId < lastSeenId) {
    return false;
  }

  const lastSeenIdempotencyKey = readLastSeenIdempotencyKey(cursor);
  if (!lastSeenIdempotencyKey) {
    return true;
  }

  return record.idempotencyKey > lastSeenIdempotencyKey;
};

const findSyncRecords = (
  syncRecords: MemorySyncRecord[],
  where: SyncRecordFindWhere,
  take: number | undefined,
) => {
  const filtered = syncRecords
    .filter((record) => record.userId === where.userId)
    .filter((record) => isAfterSyncCursor(record, where?.OR))
    .sort(compareSyncRecordPosition);

  return (typeof take === 'number' ? filtered.slice(0, take) : filtered).map(
    (record) => ({
      domain: record.domain,
      recordId: record.recordId,
      operation: record.operation,
      payload: record.payload,
      updatedAt: record.updatedAt,
      deletedAt: record.deletedAt,
      deviceId: record.deviceId,
      idempotencyKey: record.idempotencyKey,
    }),
  );
};

const createServerEnv = (
  originalEnv: NodeJS.ProcessEnv,
  jwksServer: JwksTestServer,
): NodeJS.ProcessEnv => ({
  ...originalEnv,
  HOST: '127.0.0.1',
  PORT: '3100',
  DATABASE_URL: 'postgresql://lifemanager:secret@127.0.0.1:5432/lifemanager',
  AUTH_ISSUER: jwksServer.issuer,
  AUTH_AUDIENCE: jwksServer.audience,
  AUTH_JWKS_URL: jwksServer.jwksUrl,
});

const createMemoryPrismaMock = (
  users: MemoryUser[],
  devices: MemoryDevice[],
  syncRecords: MemorySyncRecord[],
): PrismaMock => ({
  $transaction: <T>(callback: (tx: PrismaTransactionMock) => Promise<T>) =>
    callback({
      user: {
        upsert: ({ where, create }: UserUpsertArgs) => {
          const authKey = where.authIssuer_authSubject;
          let user =
            users.find(
              (item) =>
                item.authIssuer === authKey.authIssuer &&
                item.authSubject === authKey.authSubject,
            ) ?? null;

          if (!user) {
            user = {
              id: `server-user-${users.length + 1}`,
              authIssuer: create.authIssuer,
              authSubject: create.authSubject,
            };
            users.push(user);
          }

          return Promise.resolve({ id: user.id });
        },
        findUnique: ({ where }: UserFindUniqueArgs) => {
          const authKey = where.authIssuer_authSubject;
          const user =
            users.find(
              (item) =>
                item.authIssuer === authKey.authIssuer &&
                item.authSubject === authKey.authSubject,
            ) ?? null;

          return Promise.resolve(user ? { id: user.id } : null);
        },
      },
      device: {
        findUnique: ({ where, select }: DeviceFindUniqueArgs) => {
          const device =
            'userId_id' in where
              ? (devices.find(
                  (item) =>
                    item.userId === where.userId_id.userId &&
                    item.id === where.userId_id.id,
                ) ?? null)
              : (devices.find((item) => item.id === where.id) ?? null);

          return Promise.resolve(selectFields(device, select));
        },
        upsert: ({ where, create, update, select }: DeviceUpsertArgs) => {
          let device = devices.find((item) => item.id === where.id) ?? null;

          if (!device) {
            device = {
              id: create.id,
              userId: create.userId,
              platform: create.platform ?? null,
              appVersion: create.appVersion ?? null,
              registeredAt: create.registeredAt,
              lastSeenAt: create.lastSeenAt ?? null,
            };
            devices.push(device);
          } else {
            device.userId = update.userId ?? device.userId;
            device.platform = update.platform ?? device.platform;
            device.appVersion = update.appVersion ?? device.appVersion;
            device.lastSeenAt = update.lastSeenAt ?? device.lastSeenAt;
          }

          return Promise.resolve(selectFields(device, select) ?? device);
        },
        update: ({ where, data }: DeviceUpdateArgs) => {
          const device = devices.find((item) => item.id === where.id);
          if (!device) {
            throw new Error(`Unknown device ${where.id}`);
          }

          device.lastSeenAt = data.lastSeenAt ?? device.lastSeenAt;
          return Promise.resolve({ id: device.id });
        },
        deleteMany: ({ where }: DeviceDeleteManyArgs) => {
          const remainingDevices = devices.filter(
            (item) => !(item.userId === where.userId && item.id === where.id),
          );
          const count = devices.length - remainingDevices.length;
          devices.splice(0, devices.length, ...remainingDevices);
          return Promise.resolve({ count });
        },
      },
      syncRecord: {
        createMany: ({ data, skipDuplicates }: SyncRecordCreateManyArgs) => {
          let count = 0;

          for (const record of data) {
            const duplicated =
              skipDuplicates &&
              syncRecords.some(
                (item) =>
                  item.userId === record.userId &&
                  item.idempotencyKey === record.idempotencyKey,
              );

            if (duplicated) {
              continue;
            }

            syncRecords.push({
              userId: record.userId,
              deviceId: record.deviceId,
              domain: record.domain,
              recordId: record.recordId,
              operation: record.operation,
              payload: record.payload,
              updatedAt: new Date(record.updatedAt),
              deletedAt: record.deletedAt ? new Date(record.deletedAt) : null,
              idempotencyKey: record.idempotencyKey,
              createdAt: new Date(record.createdAt),
            });
            count += 1;
          }

          return Promise.resolve({ count });
        },
        findMany: ({ where, take }: SyncRecordFindManyArgs) =>
          Promise.resolve(findSyncRecords(syncRecords, where, take)),
      },
      syncCursor: {
        upsert: () => Promise.resolve({ id: 'cursor-1' }),
      },
    }),
  $disconnect: () => undefined,
});

const resolveBaseUrl = (app: INestApplication): string => {
  const httpServer = app.getHttpServer() as unknown;
  if (
    typeof httpServer !== 'object' ||
    httpServer === null ||
    !('address' in httpServer) ||
    typeof httpServer.address !== 'function'
  ) {
    throw new Error('Expected HTTP server to expose address()');
  }

  const address = (
    httpServer as { address: () => AddressInfo | string | null }
  ).address();
  if (typeof address !== 'object' || address === null) {
    throw new Error('Expected HTTP server to listen on an address object');
  }

  return `http://127.0.0.1:${address.port}/api`;
};

const createSyncState = (deviceId: string): SyncStateSnapshot => ({
  deviceId,
  lastPullAt: null,
  lastPushAt: null,
  lastSuccessfulSyncAt: null,
  deviceRegisteredAt: null,
  pushCursor: null,
  pullCursor: null,
  pendingOutboxCount: 0,
  syncEnabled: true,
});

const createMemoryAppRepository = (snapshotRef: {
  current: DBData;
}): AppRepository => ({
  readSnapshot: () => Promise.resolve(structuredClone(snapshotRef.current)),
  readCollection: <K extends keyof DBData>(key: K) =>
    Promise.resolve(structuredClone(snapshotRef.current[key])),
  writeCollection: <K extends keyof DBData>(key: K, value: DBData[K]) => {
    const nextSnapshot = structuredClone(snapshotRef.current);
    nextSnapshot[key] = structuredClone(value);
    snapshotRef.current = nextSnapshot;
    return Promise.resolve(structuredClone(snapshotRef.current));
  },
  replaceSnapshot: (snapshot: Partial<DBData>) => {
    const nextSnapshot = structuredClone(snapshotRef.current);
    Object.assign(nextSnapshot, structuredClone(snapshot));
    snapshotRef.current = nextSnapshot;
    return Promise.resolve(structuredClone(snapshotRef.current));
  },
  applySyncRecords: (records) => {
    const result = applySyncRecordsToSnapshot(snapshotRef.current, records);
    snapshotRef.current = structuredClone(result.snapshot);
    return Promise.resolve({
      appliedCount: result.appliedCount,
      snapshot: structuredClone(result.snapshot),
    });
  },
  updateCollection: <K extends keyof DBData>(
    key: K,
    updater: (current: DBData[K], snapshot: DBData) => DBData[K],
  ) => {
    const nextSnapshot = structuredClone(snapshotRef.current);
    nextSnapshot[key] = structuredClone(
      updater(nextSnapshot[key], nextSnapshot),
    );
    snapshotRef.current = nextSnapshot;
    return Promise.resolve(structuredClone(snapshotRef.current));
  },
});

const createAuthSnapshot = (token: string): AuthSessionSnapshot => ({
  session: {
    userId: 'managed-user-1',
    accessToken: token,
    refreshToken: null,
    expiresAt: '2026-03-23T12:00:00.000Z',
    tokenType: 'Bearer',
    scope: ['sync'],
  },
  updatedAt: '2026-03-23T09:00:00.000Z',
});

const createAuthStatus = (): AuthSessionLifecycleState => ({
  phase: 'active',
  hasSession: true,
  canRefresh: false,
  expiresAt: '2026-03-23T12:00:00.000Z',
  isExpired: false,
  shouldRefresh: false,
});

const createMemoryAuthStore = (
  token: string,
): Pick<AuthSessionStore, 'read' | 'getStatus'> => ({
  read: () => Promise.resolve(createAuthSnapshot(token)),
  getStatus: () => Promise.resolve(createAuthStatus()),
});

const extractErrorMessage = async (response: Response): Promise<string> => {
  try {
    const payload = (await response.json()) as {
      message?: string | string[];
    } | null;
    const message = payload?.message;

    if (Array.isArray(message)) {
      return message.join('; ');
    }

    if (typeof message === 'string' && message.trim().length > 0) {
      return message;
    }
  } catch {
    // Ignore JSON parsing failures and fall back to the status line.
  }

  return `Sync request failed with status ${response.status}`;
};

const requestSyncJson = async <T>(
  baseUrl: string,
  path: string,
  init: RequestInit,
): Promise<T> => {
  const response = await globalThis.fetch(`${baseUrl}${path}`, init);
  if (!response.ok) {
    throw new Error(await extractErrorMessage(response));
  }

  return (await response.json()) as T;
};

const createTestTransport = (baseUrl: string) => ({
  registerDevice: (
    input: SyncDeviceRegistrationRequest & { accessToken: string },
  ) =>
    requestSyncJson<SyncDeviceRegistrationResponse>(
      baseUrl,
      '/devices/register',
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${input.accessToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          deviceId: input.deviceId,
          ...(input.platform ? { platform: input.platform } : {}),
          ...(input.appVersion ? { appVersion: input.appVersion } : {}),
        }),
      },
    ),
  push: (input: SyncPushRequest & { accessToken: string }) =>
    requestSyncJson<SyncPushResponse>(baseUrl, '/sync/push', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${input.accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        records: input.records,
      }),
    }),
  pull: (input: SyncPullRequest & { accessToken: string; deviceId: string }) =>
    requestSyncJson<SyncPullResponse>(baseUrl, '/sync/pull', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${input.accessToken}`,
        'content-type': 'application/json',
        'x-device-id': input.deviceId,
      },
      body: JSON.stringify({
        cursor: input.cursor,
        limit: input.limit,
      }),
    }),
});

const createTestSyncManager = (deps: {
  snapshotRef: { current: DBData };
  stateRef: { current: SyncStateSnapshot };
  baseUrl: string;
  token: string;
}) =>
  createSyncManager({
    syncClient: createSyncClient({
      syncRepository: createSyncRepository({
        appRepo: createMemoryAppRepository(deps.snapshotRef),
      }),
      transport: createTestTransport(deps.baseUrl),
    }),
    readState: () => Promise.resolve(deps.stateRef.current),
    updateState: (patch: Partial<SyncStateSnapshot>) => {
      const nextState: SyncStateSnapshot = {
        ...deps.stateRef.current,
        ...patch,
      };
      deps.stateRef.current = nextState;
      return Promise.resolve(nextState);
    },
    authStore: createMemoryAuthStore(deps.token),
    getAppVersion: () => Promise.resolve('2.2.0'),
  });

const expectIsoString = (value: string | null, label: string): string => {
  expect(value).not.toBeNull();
  if (value === null) {
    throw new Error(`Expected ${label} to be a non-null ISO string`);
  }

  expect(new Date(value).toISOString()).toBe(value);
  return value;
};

describe('desktop sync roundtrip (e2e)', () => {
  let app: INestApplication;
  let jwksServer: JwksTestServer;
  const originalEnv = process.env;

  beforeAll(async () => {
    jwksServer = await createJwksTestServer();
  });

  afterAll(async () => {
    await jwksServer.close();
  });

  afterEach(async () => {
    await app.close();
    process.env = originalEnv;
  });

  it('runs register, push, pull, and apply for the tasks domain through the real HTTP endpoints', async () => {
    const users: MemoryUser[] = [
      {
        id: 'server-user-1',
        authIssuer: jwksServer.issuer,
        authSubject: 'managed-user-1',
      },
    ];
    const devices: MemoryDevice[] = [
      {
        id: 'device-remote',
        userId: 'server-user-1',
        platform: 'desktop',
        appVersion: '2.1.0',
        registeredAt: new Date('2026-03-23T09:30:00.000Z'),
        lastSeenAt: new Date('2026-03-23T09:30:00.000Z'),
      },
    ];
    const syncRecords: MemorySyncRecord[] = [
      {
        userId: 'server-user-1',
        deviceId: 'device-remote',
        domain: 'tasks',
        recordId: 'task-2',
        operation: 'upsert',
        payload: createTask({
          id: 'task-2',
          title: 'Remote task',
          updatedAt: '2026-03-23T10:05:00.000Z',
        }),
        updatedAt: new Date('2026-03-23T10:05:00.000Z'),
        deletedAt: null,
        idempotencyKey:
          'device-remote:tasks:task-2:2026-03-23T10:05:00.000Z:upsert',
        createdAt: new Date('2026-03-23T10:05:00.000Z'),
      },
    ];

    process.env = createServerEnv(originalEnv, jwksServer);
    const prismaMock = createMemoryPrismaMock(users, devices, syncRecords);

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prismaMock)
      .compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.listen(0, '127.0.0.1');

    const baseUrl = resolveBaseUrl(app);
    const token = await jwksServer.createAccessToken({
      subject: 'managed-user-1',
    });

    const localSnapshot = {
      current: createSnapshot(),
    };
    const syncState = {
      current: createSyncState('device-1'),
    };
    const manager = createTestSyncManager({
      snapshotRef: localSnapshot,
      stateRef: syncState,
      baseUrl,
      token,
    });

    const result = await manager.syncNow();

    expect(syncRecords.map((record) => record.recordId)).toEqual([
      'task-2',
      'task-1',
    ]);
    expect(localSnapshot.current.tasks.map((task) => task.id)).toEqual([
      'task-1',
      'task-2',
    ]);
    expect(
      localSnapshot.current.tasks.find((task) => task.id === 'task-2')?.title,
    ).toBe('Remote task');
    expectIsoString(syncState.current.lastPullAt, 'syncState.lastPullAt');
    expectIsoString(syncState.current.lastPushAt, 'syncState.lastPushAt');
    expectIsoString(
      syncState.current.lastSuccessfulSyncAt,
      'syncState.lastSuccessfulSyncAt',
    );
    expectIsoString(
      syncState.current.deviceRegisteredAt,
      'syncState.deviceRegisteredAt',
    );
    expect(syncState.current).toMatchObject({
      deviceId: 'device-1',
      pushCursor: {
        updatedAfter: '2026-03-23T10:00:00.000Z',
        lastSeenId: 'task-1',
        lastSeenIdempotencyKey:
          'device-1:tasks:task-1:2026-03-23T10:00:00.000Z:upsert',
      },
      pullCursor: {
        updatedAfter: '2026-03-23T10:05:00.000Z',
        lastSeenId: 'task-2',
        lastSeenIdempotencyKey:
          'device-remote:tasks:task-2:2026-03-23T10:05:00.000Z:upsert',
      },
      pullEchoes: {
        'tasks:task-1': {
          updatedAt: '2026-03-23T10:00:00.000Z',
          operation: 'upsert',
          deletedAt: null,
        },
        'tasks:task-2': {
          updatedAt: '2026-03-23T10:05:00.000Z',
          operation: 'upsert',
          deletedAt: null,
        },
      },
      pendingOutboxCount: 0,
      syncEnabled: true,
    });
    expect(result).toMatchObject({
      pushedCount: 1,
      pulledCount: 2,
      appliedCount: 1,
      state: syncState.current,
    });
    expect(result.pulledCount).toBeLessThan(DEFAULT_SYNC_PULL_BATCH_SIZE);
  });

  it('propagates a first full upload across tasks, journals, and user settings between two desktop devices', async () => {
    const users: MemoryUser[] = [
      {
        id: 'server-user-1',
        authIssuer: jwksServer.issuer,
        authSubject: 'managed-user-1',
      },
    ];
    const devices: MemoryDevice[] = [];
    const syncRecords: MemorySyncRecord[] = [];

    process.env = createServerEnv(originalEnv, jwksServer);
    const prismaMock = createMemoryPrismaMock(users, devices, syncRecords);

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prismaMock)
      .compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.listen(0, '127.0.0.1');

    const baseUrl = resolveBaseUrl(app);
    const token = await jwksServer.createAccessToken({
      subject: 'managed-user-1',
    });

    const deviceALocalSnapshot = { current: createBlankSnapshot() };
    deviceALocalSnapshot.current.tasks = [
      createTask({
        id: 'task-1',
        title: 'Device A task',
        updatedAt: '2026-03-23T10:05:00.000Z',
      }),
    ];
    deviceALocalSnapshot.current.journals = {
      '2026-03-23': createJournal(),
    };
    deviceALocalSnapshot.current.settings = cloneDefaultSettings();
    deviceALocalSnapshot.current.settings.general.username = 'Synced User';
    deviceALocalSnapshot.current.settings.syncMetadata = {
      userSettingsPathUpdatedAt: {
        'general.username': '2026-03-23T10:07:00.000Z',
      },
      userSettingsPathOperations: {
        'general.username': 'upsert',
      },
    };

    const deviceBLocalSnapshot = { current: createBlankSnapshot() };
    deviceBLocalSnapshot.current.tasks = [
      createTask({
        id: 'task-2',
        title: 'Device B task',
        updatedAt: '2026-03-23T10:00:00.000Z',
      }),
    ];

    const deviceAState = {
      current: createSyncState('device-a'),
    };
    const deviceBState = {
      current: createSyncState('device-b'),
    };

    const deviceAManager = createTestSyncManager({
      snapshotRef: deviceALocalSnapshot,
      stateRef: deviceAState,
      baseUrl,
      token,
    });
    const deviceBManager = createTestSyncManager({
      snapshotRef: deviceBLocalSnapshot,
      stateRef: deviceBState,
      baseUrl,
      token,
    });

    const firstDeviceBResult = await deviceBManager.syncNow();
    const deviceAResult = await deviceAManager.syncNow();
    const secondDeviceBResult = await deviceBManager.syncNow();

    expect(firstDeviceBResult).toMatchObject({
      pushedCount: 1,
      pulledCount: 1,
      appliedCount: 0,
    });
    expect(deviceAResult).toMatchObject({
      pushedCount: 3,
      pulledCount: 4,
      appliedCount: 1,
    });
    expect(secondDeviceBResult).toMatchObject({
      pushedCount: 0,
      pulledCount: 3,
      appliedCount: 3,
    });

    expect(
      syncRecords.map(
        (record) => `${record.deviceId}:${record.domain}:${record.recordId}`,
      ),
    ).toEqual([
      'device-b:TASKS:task-2',
      'device-a:TASKS:task-1',
      'device-a:JOURNALS:2026-03-23',
      'device-a:USER_SETTINGS:general.username',
    ]);

    expect(deviceALocalSnapshot.current.tasks.map((task) => task.id)).toEqual([
      'task-1',
      'task-2',
    ]);
    expect(
      deviceALocalSnapshot.current.tasks.find((task) => task.id === 'task-2')
        ?.title,
    ).toBe('Device B task');

    expect(deviceBLocalSnapshot.current.tasks.map((task) => task.id)).toEqual([
      'task-2',
      'task-1',
    ]);
    expect(deviceBLocalSnapshot.current.journals['2026-03-23']).toMatchObject({
      lifeLog: 'Synced journal entry',
      tomorrowPlan: 'Keep the sync loop healthy',
    });
    expect(deviceBLocalSnapshot.current.settings.general.username).toBe(
      'Synced User',
    );
    expect(
      deviceBLocalSnapshot.current.settings.syncMetadata
        ?.userSettingsPathUpdatedAt?.['general.username'],
    ).toBe('2026-03-23T10:07:00.000Z');
  });

  it('propagates a first full upload across the expanded wellness, calendar, and weekly review domains', async () => {
    const users: MemoryUser[] = [
      {
        id: 'server-user-1',
        authIssuer: jwksServer.issuer,
        authSubject: 'managed-user-1',
      },
    ];
    const devices: MemoryDevice[] = [];
    const syncRecords: MemorySyncRecord[] = [];

    process.env = createServerEnv(originalEnv, jwksServer);
    const prismaMock = createMemoryPrismaMock(users, devices, syncRecords);

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prismaMock)
      .compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.listen(0, '127.0.0.1');

    const baseUrl = resolveBaseUrl(app);
    const token = await jwksServer.createAccessToken({
      subject: 'managed-user-1',
    });

    const deviceALocalSnapshot = { current: createBlankSnapshot() };
    deviceALocalSnapshot.current.taskOccurrences = [createTaskOccurrence()];
    deviceALocalSnapshot.current.sleepRecords = [createSleepRecord()];
    deviceALocalSnapshot.current.dietRecords = [createDietRecord()];
    deviceALocalSnapshot.current.dietFavorites = [createDietFavorite()];
    deviceALocalSnapshot.current.waterRecords = [createWaterRecord()];
    deviceALocalSnapshot.current.courses = [createCourse()];
    deviceALocalSnapshot.current.courseExceptions = [createCourseException()];
    deviceALocalSnapshot.current.semesters = [createSemester()];
    deviceALocalSnapshot.current.weeklyReviews = [createWeeklyReview()];

    const deviceBLocalSnapshot = { current: createBlankSnapshot() };
    const deviceAState = {
      current: createSyncState('device-a'),
    };
    const deviceBState = {
      current: createSyncState('device-b'),
    };

    const deviceAManager = createTestSyncManager({
      snapshotRef: deviceALocalSnapshot,
      stateRef: deviceAState,
      baseUrl,
      token,
    });
    const deviceBManager = createTestSyncManager({
      snapshotRef: deviceBLocalSnapshot,
      stateRef: deviceBState,
      baseUrl,
      token,
    });

    const firstDeviceBResult = await deviceBManager.syncNow();
    const deviceAResult = await deviceAManager.syncNow();
    const secondDeviceBResult = await deviceBManager.syncNow();

    expect(firstDeviceBResult).toMatchObject({
      pushedCount: 0,
      pulledCount: 0,
      appliedCount: 0,
    });
    expect(deviceAResult).toMatchObject({
      pushedCount: 9,
      pulledCount: 9,
      appliedCount: 0,
    });
    expect(secondDeviceBResult).toMatchObject({
      pushedCount: 0,
      pulledCount: 9,
      appliedCount: 9,
    });

    expect(
      syncRecords.map(
        (record) => `${record.deviceId}:${record.domain}:${record.recordId}`,
      ).slice().sort(),
    ).toEqual([
      'device-a:TASK_OCCURRENCES:task-1:2026-03-24',
      'device-a:SLEEP_RECORDS:sleep-1',
      'device-a:DIET_RECORDS:diet-1',
      'device-a:DIET_FAVORITES:favorite-1',
      'device-a:WATER_RECORDS:water:2026-03-23',
      'device-a:COURSES:course-1',
      'device-a:COURSE_EXCEPTIONS:course-exception-1',
      'device-a:SEMESTERS:semester-1',
      'device-a:WEEKLY_REVIEWS:review-1',
    ].slice().sort());

    expect(deviceBLocalSnapshot.current.sleepRecords).toEqual([
      expect.objectContaining({
        id: 'sleep-1',
        duration: 480,
      }),
    ]);
    expect(deviceBLocalSnapshot.current.taskOccurrences).toEqual([
      expect.objectContaining({
        id: 'task-1:2026-03-24',
        taskId: 'task-1',
        occurrenceDate: '2026-03-24',
      }),
    ]);
    expect(deviceBLocalSnapshot.current.dietRecords).toEqual([
      expect.objectContaining({
        id: 'diet-1',
        name: 'Chicken Rice',
      }),
    ]);
    expect(deviceBLocalSnapshot.current.dietFavorites).toEqual([
      expect.objectContaining({
        id: 'favorite-1',
        name: 'Chicken Rice',
        lastUsedAt: '2026-03-23T10:05:00.000Z',
      }),
    ]);
    expect(deviceBLocalSnapshot.current.waterRecords).toEqual([
      expect.objectContaining({
        id: 'water:2026-03-23',
        goal: 2000,
        amount: 300,
      }),
    ]);
    expect(
      deviceBLocalSnapshot.current.waterRecords[0]?.intakes.map(
        (intake) => intake.intakeId,
      ),
    ).toEqual(['intake-a']);
    expect(deviceBLocalSnapshot.current.courses).toEqual([
      expect.objectContaining({
        id: 'course-1',
        semesterId: 'semester-1',
      }),
    ]);
    expect(deviceBLocalSnapshot.current.courseExceptions).toEqual([
      expect.objectContaining({
        id: 'course-exception-1',
        courseId: 'course-1',
      }),
    ]);
    expect(deviceBLocalSnapshot.current.semesters).toEqual([
      expect.objectContaining({
        id: 'semester-1',
        isCurrent: true,
      }),
    ]);
    expect(deviceBLocalSnapshot.current.weeklyReviews).toEqual([
      expect.objectContaining({
        id: 'review-1',
        content: 'Weekly wrap-up',
      }),
    ]);
    expect(deviceBState.current.pendingOutboxCount).toBe(0);
  });

  it('propagates taskOccurrence records across two desktop devices', async () => {
    const users: MemoryUser[] = [
      {
        id: 'server-user-1',
        authIssuer: jwksServer.issuer,
        authSubject: 'managed-user-1',
      },
    ];
    const devices: MemoryDevice[] = [];
    const syncRecords: MemorySyncRecord[] = [];

    process.env = createServerEnv(originalEnv, jwksServer);
    const prismaMock = createMemoryPrismaMock(users, devices, syncRecords);

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prismaMock)
      .compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.listen(0, '127.0.0.1');

    const baseUrl = resolveBaseUrl(app);
    const token = await jwksServer.createAccessToken({
      subject: 'managed-user-1',
    });

    const deviceALocalSnapshot = { current: createBlankSnapshot() };
    deviceALocalSnapshot.current.taskOccurrences = [createTaskOccurrence()];

    const deviceBLocalSnapshot = { current: createBlankSnapshot() };
    const deviceAState = {
      current: createSyncState('device-a'),
    };
    const deviceBState = {
      current: createSyncState('device-b'),
    };

    const deviceAManager = createTestSyncManager({
      snapshotRef: deviceALocalSnapshot,
      stateRef: deviceAState,
      baseUrl,
      token,
    });
    const deviceBManager = createTestSyncManager({
      snapshotRef: deviceBLocalSnapshot,
      stateRef: deviceBState,
      baseUrl,
      token,
    });

    const firstDeviceAResult = await deviceAManager.syncNow();
    const firstDeviceBResult = await deviceBManager.syncNow();

    expect(firstDeviceAResult).toMatchObject({
      pushedCount: 1,
      appliedCount: 0,
    });
    expect(firstDeviceBResult).toMatchObject({
      pushedCount: 0,
      pulledCount: 1,
      appliedCount: 1,
    });

    expect(
      syncRecords.map(
        (record) =>
          `${record.deviceId}:${record.domain}:${record.recordId}:${record.operation}`,
      ),
    ).toEqual([
      'device-a:TASK_OCCURRENCES:task-1:2026-03-24:UPSERT',
    ]);

    expect(deviceBLocalSnapshot.current.taskOccurrences).toEqual([
      expect.objectContaining({
        id: 'task-1:2026-03-24',
        taskId: 'task-1',
        occurrenceDate: '2026-03-24',
        statusOverride: 'completed',
      }),
    ]);
    expect(deviceBState.current.pendingOutboxCount).toBe(0);
  });

  it('propagates expanded-domain tombstones without echoing them back after another device pulls', async () => {
    const users: MemoryUser[] = [
      {
        id: 'server-user-1',
        authIssuer: jwksServer.issuer,
        authSubject: 'managed-user-1',
      },
    ];
    const devices: MemoryDevice[] = [];
    const syncRecords: MemorySyncRecord[] = [];

    process.env = createServerEnv(originalEnv, jwksServer);
    const prismaMock = createMemoryPrismaMock(users, devices, syncRecords);

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prismaMock)
      .compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.listen(0, '127.0.0.1');

    const baseUrl = resolveBaseUrl(app);
    const token = await jwksServer.createAccessToken({
      subject: 'managed-user-1',
    });

    const deviceALocalSnapshot = { current: createBlankSnapshot() };
    deviceALocalSnapshot.current.sleepRecords = [createSleepRecord()];
    deviceALocalSnapshot.current.waterRecords = [createWaterRecord()];
    deviceALocalSnapshot.current.courses = [createCourse()];
    deviceALocalSnapshot.current.weeklyReviews = [createWeeklyReview()];

    const deviceBLocalSnapshot = { current: createBlankSnapshot() };
    const deviceAState = {
      current: createSyncState('device-a'),
    };
    const deviceBState = {
      current: createSyncState('device-b'),
    };

    const deviceAManager = createTestSyncManager({
      snapshotRef: deviceALocalSnapshot,
      stateRef: deviceAState,
      baseUrl,
      token,
    });
    const deviceBManager = createTestSyncManager({
      snapshotRef: deviceBLocalSnapshot,
      stateRef: deviceBState,
      baseUrl,
      token,
    });

    const firstDeviceAResult = await deviceAManager.syncNow();
    const firstDeviceBResult = await deviceBManager.syncNow();

    expect(firstDeviceAResult).toMatchObject({
      pushedCount: 4,
      appliedCount: 0,
    });
    expect(firstDeviceBResult).toMatchObject({
      pushedCount: 0,
      pulledCount: 4,
      appliedCount: 4,
    });

    const sleepDeleteAt = '2026-03-23T10:21:00.000Z';
    const waterDeleteAt = '2026-03-23T10:22:00.000Z';
    const courseDeleteAt = '2026-03-23T10:23:00.000Z';
    const reviewDeleteAt = '2026-03-23T10:24:00.000Z';

    deviceBLocalSnapshot.current.sleepRecords =
      deviceBLocalSnapshot.current.sleepRecords.map((record) =>
        record.id === 'sleep-1'
          ? {
              ...record,
              deletedAt: sleepDeleteAt,
              updatedAt: sleepDeleteAt,
            }
          : record,
      );
    deviceBLocalSnapshot.current.waterRecords =
      deviceBLocalSnapshot.current.waterRecords.map((record) =>
        record.id === 'water:2026-03-23'
          ? {
              ...record,
              deletedAt: waterDeleteAt,
              updatedAt: waterDeleteAt,
            }
          : record,
      );
    deviceBLocalSnapshot.current.courses =
      deviceBLocalSnapshot.current.courses.map((record) =>
        record.id === 'course-1'
          ? {
              ...record,
              deletedAt: courseDeleteAt,
              updatedAt: courseDeleteAt,
            }
          : record,
      );
    deviceBLocalSnapshot.current.weeklyReviews =
      deviceBLocalSnapshot.current.weeklyReviews.map((record) =>
        record.id === 'review-1'
          ? {
              ...record,
              deletedAt: reviewDeleteAt,
              updatedAt: reviewDeleteAt,
            }
          : record,
      );

    const secondDeviceBResult = await deviceBManager.syncNow();
    const secondDeviceAResult = await deviceAManager.syncNow();
    const thirdDeviceAResult = await deviceAManager.syncNow();

    expect(secondDeviceBResult).toMatchObject({
      pushedCount: 4,
      pulledCount: 4,
      appliedCount: 0,
    });
    expect(secondDeviceAResult).toMatchObject({
      pushedCount: 0,
      pulledCount: 4,
      appliedCount: 4,
    });
    expect(thirdDeviceAResult).toMatchObject({
      pushedCount: 0,
      pulledCount: 0,
      appliedCount: 0,
    });

    expect(
      syncRecords.map(
        (record) =>
          `${record.deviceId}:${record.domain}:${record.recordId}:${record.operation}`,
      ),
    ).toEqual([
      'device-a:SLEEP_RECORDS:sleep-1:UPSERT',
      'device-a:WATER_RECORDS:water:2026-03-23:UPSERT',
      'device-a:COURSES:course-1:UPSERT',
      'device-a:WEEKLY_REVIEWS:review-1:UPSERT',
      'device-b:SLEEP_RECORDS:sleep-1:DELETE',
      'device-b:WATER_RECORDS:water:2026-03-23:DELETE',
      'device-b:COURSES:course-1:DELETE',
      'device-b:WEEKLY_REVIEWS:review-1:DELETE',
    ]);

    expect(deviceALocalSnapshot.current.sleepRecords).toEqual([
      expect.objectContaining({
        id: 'sleep-1',
        deletedAt: sleepDeleteAt,
        updatedAt: sleepDeleteAt,
      }),
    ]);
    expect(deviceALocalSnapshot.current.waterRecords).toEqual([
      expect.objectContaining({
        id: 'water:2026-03-23',
        deletedAt: waterDeleteAt,
        updatedAt: waterDeleteAt,
      }),
    ]);
    expect(deviceALocalSnapshot.current.courses).toEqual([
      expect.objectContaining({
        id: 'course-1',
        deletedAt: courseDeleteAt,
        updatedAt: courseDeleteAt,
      }),
    ]);
    expect(deviceALocalSnapshot.current.weeklyReviews).toEqual([
      expect.objectContaining({
        id: 'review-1',
        deletedAt: reviewDeleteAt,
        updatedAt: reviewDeleteAt,
      }),
    ]);
    expect(deviceAState.current.pendingOutboxCount).toBe(0);
  });

  it('does not echo back alternating task and userSettings deletes after another device pulls them', async () => {
    const users: MemoryUser[] = [
      {
        id: 'server-user-1',
        authIssuer: jwksServer.issuer,
        authSubject: 'managed-user-1',
      },
    ];
    const devices: MemoryDevice[] = [];
    const syncRecords: MemorySyncRecord[] = [];

    process.env = createServerEnv(originalEnv, jwksServer);
    const prismaMock = createMemoryPrismaMock(users, devices, syncRecords);

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prismaMock)
      .compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.listen(0, '127.0.0.1');

    const baseUrl = resolveBaseUrl(app);
    const token = await jwksServer.createAccessToken({
      subject: 'managed-user-1',
    });
    const defaultUsername = cloneDefaultSettings().general.username;

    const deleteUpdatedAt = '2026-03-23T10:20:00.000Z';
    const deviceALocalSnapshot = { current: createBlankSnapshot() };
    deviceALocalSnapshot.current.tasks = [
      createTask({
        id: 'task-1',
        title: 'Shared task',
        updatedAt: '2026-03-23T10:05:00.000Z',
      }),
    ];
    deviceALocalSnapshot.current.settings = cloneDefaultSettings();
    deviceALocalSnapshot.current.settings.general.username = 'Synced User';
    deviceALocalSnapshot.current.settings.syncMetadata = {
      userSettingsPathUpdatedAt: {
        'general.username': '2026-03-23T10:07:00.000Z',
      },
      userSettingsPathOperations: {
        'general.username': 'upsert',
      },
    };

    const deviceBLocalSnapshot = { current: createBlankSnapshot() };
    const deviceAState = {
      current: createSyncState('device-a'),
    };
    const deviceBState = {
      current: createSyncState('device-b'),
    };

    const deviceAManager = createTestSyncManager({
      snapshotRef: deviceALocalSnapshot,
      stateRef: deviceAState,
      baseUrl,
      token,
    });
    const deviceBManager = createTestSyncManager({
      snapshotRef: deviceBLocalSnapshot,
      stateRef: deviceBState,
      baseUrl,
      token,
    });

    const firstDeviceAResult = await deviceAManager.syncNow();
    const firstDeviceBResult = await deviceBManager.syncNow();

    expect(firstDeviceAResult).toMatchObject({
      pushedCount: 2,
      appliedCount: 0,
    });
    expect(firstDeviceBResult).toMatchObject({
      pushedCount: 0,
      pulledCount: 2,
      appliedCount: 2,
    });

    deviceBLocalSnapshot.current.tasks = deviceBLocalSnapshot.current.tasks.map(
      (task) =>
        task.id === 'task-1'
          ? {
              ...task,
              archived: true,
              deletedAt: deleteUpdatedAt,
              updatedAt: deleteUpdatedAt,
            }
          : task,
    );
    deviceBLocalSnapshot.current.settings.general.username = defaultUsername;
    deviceBLocalSnapshot.current.settings.syncMetadata = {
      userSettingsPathUpdatedAt: {
        ...deviceBLocalSnapshot.current.settings.syncMetadata
          ?.userSettingsPathUpdatedAt,
        'general.username': deleteUpdatedAt,
      },
      userSettingsPathOperations: {
        ...deviceBLocalSnapshot.current.settings.syncMetadata
          ?.userSettingsPathOperations,
        'general.username': 'delete',
      },
    };

    const secondDeviceBResult = await deviceBManager.syncNow();
    const secondDeviceAResult = await deviceAManager.syncNow();
    const thirdDeviceAResult = await deviceAManager.syncNow();

    expect(secondDeviceBResult).toMatchObject({
      pushedCount: 2,
      pulledCount: 2,
      appliedCount: 0,
    });
    expect(secondDeviceAResult).toMatchObject({
      pushedCount: 0,
      pulledCount: 2,
      appliedCount: 2,
    });
    expect(thirdDeviceAResult).toMatchObject({
      pushedCount: 0,
      pulledCount: 0,
      appliedCount: 0,
    });

    expect(
      syncRecords.map(
        (record) =>
          `${record.deviceId}:${record.domain}:${record.recordId}:${record.operation}`,
      ),
    ).toEqual([
      'device-a:TASKS:task-1:UPSERT',
      'device-a:USER_SETTINGS:general.username:UPSERT',
      'device-b:USER_SETTINGS:general.username:DELETE',
      'device-b:TASKS:task-1:DELETE',
    ]);

    expect(
      deviceALocalSnapshot.current.tasks.find((task) => task.id === 'task-1'),
    ).toMatchObject({
      deletedAt: deleteUpdatedAt,
      updatedAt: deleteUpdatedAt,
    });
    expect(deviceALocalSnapshot.current.settings.general.username).toBe(
      defaultUsername,
    );
    expect(
      deviceALocalSnapshot.current.settings.syncMetadata
        ?.userSettingsPathOperations?.['general.username'],
    ).toBe('delete');
    expect(
      deviceALocalSnapshot.current.settings.syncMetadata
        ?.userSettingsPathUpdatedAt?.['general.username'],
    ).toBe(deleteUpdatedAt);
    expect(deviceAState.current.pendingOutboxCount).toBe(0);
  });

  it('re-registers a removed device through the real delete endpoint and continues syncing local changes', async () => {
    const users: MemoryUser[] = [
      {
        id: 'server-user-1',
        authIssuer: jwksServer.issuer,
        authSubject: 'managed-user-1',
      },
    ];
    const devices: MemoryDevice[] = [];
    const syncRecords: MemorySyncRecord[] = [];

    process.env = createServerEnv(originalEnv, jwksServer);
    const prismaMock = createMemoryPrismaMock(users, devices, syncRecords);

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prismaMock)
      .compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.listen(0, '127.0.0.1');

    const baseUrl = resolveBaseUrl(app);
    const token = await jwksServer.createAccessToken({
      subject: 'managed-user-1',
    });

    const deviceALocalSnapshot = { current: createBlankSnapshot() };
    const deviceBLocalSnapshot = { current: createBlankSnapshot() };
    const deviceAState = {
      current: createSyncState('device-a'),
    };
    const deviceBState = {
      current: createSyncState('device-b'),
    };

    const deviceAManager = createTestSyncManager({
      snapshotRef: deviceALocalSnapshot,
      stateRef: deviceAState,
      baseUrl,
      token,
    });
    const deviceBManager = createTestSyncManager({
      snapshotRef: deviceBLocalSnapshot,
      stateRef: deviceBState,
      baseUrl,
      token,
    });

    const firstDeviceAResult = await deviceAManager.syncNow();
    const firstDeviceBResult = await deviceBManager.syncNow();

    expect(firstDeviceAResult).toMatchObject({
      registeredDevice: true,
      pushedCount: 0,
      pulledCount: 0,
      appliedCount: 0,
    });
    expect(firstDeviceBResult).toMatchObject({
      registeredDevice: true,
      pushedCount: 0,
      pulledCount: 0,
      appliedCount: 0,
    });
    expect(devices.map((device) => device.id).sort()).toEqual([
      'device-a',
      'device-b',
    ]);

    const removeResponse = await globalThis.fetch(
      `${baseUrl}/devices/device-a`,
      {
        method: 'DELETE',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          'x-device-id': 'device-b',
        },
      },
    );

    expect(removeResponse.status).toBe(204);
    expect(devices.map((device) => device.id)).toEqual(['device-b']);

    deviceALocalSnapshot.current.tasks = [
      createTask({
        id: 'task-recovered',
        title: 'Recovered after remote removal',
        updatedAt: '2026-03-23T10:20:00.000Z',
      }),
    ];

    const recoveredDeviceAResult = await deviceAManager.syncNow();
    const secondDeviceBResult = await deviceBManager.syncNow();

    expect(recoveredDeviceAResult).toMatchObject({
      registeredDevice: true,
      pushedCount: 1,
      pulledCount: 1,
      appliedCount: 0,
    });
    expect(devices.map((device) => device.id).sort()).toEqual([
      'device-a',
      'device-b',
    ]);
    expect(
      syncRecords.map(
        (record) =>
          `${record.deviceId}:${record.domain}:${record.recordId}:${record.operation}`,
      ),
    ).toEqual(['device-a:TASKS:task-recovered:UPSERT']);
    expect(deviceAState.current.deviceRegisteredAt).not.toBeNull();
    expect(deviceAState.current.pendingOutboxCount).toBe(0);

    expect(secondDeviceBResult).toMatchObject({
      pushedCount: 0,
      pulledCount: 1,
      appliedCount: 1,
    });
    expect(
      deviceBLocalSnapshot.current.tasks.find(
        (task) => task.id === 'task-recovered',
      ),
    ).toMatchObject({
      title: 'Recovered after remote removal',
      updatedAt: '2026-03-23T10:20:00.000Z',
    });
  });

  it('propagates habits, habit records, focus logs, and habit tombstones between two desktop devices', async () => {
    const users: MemoryUser[] = [
      {
        id: 'server-user-1',
        authIssuer: jwksServer.issuer,
        authSubject: 'managed-user-1',
      },
    ];
    const devices: MemoryDevice[] = [];
    const syncRecords: MemorySyncRecord[] = [];

    process.env = createServerEnv(originalEnv, jwksServer);
    const prismaMock = createMemoryPrismaMock(users, devices, syncRecords);

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prismaMock)
      .compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.listen(0, '127.0.0.1');

    const baseUrl = resolveBaseUrl(app);
    const token = await jwksServer.createAccessToken({
      subject: 'managed-user-1',
    });

    const deviceALocalSnapshot = { current: createBlankSnapshot() };
    deviceALocalSnapshot.current.habits = [
      createHabit({
        id: 'habit-1',
        title: 'Read 30 min',
      }),
      createHabit({
        id: 'habit-2',
        title: 'Old walking habit',
        archived: true,
        updatedAt: '2026-03-23T10:06:00.000Z',
        deletedAt: '2026-03-23T10:06:00.000Z',
      }),
    ];
    deviceALocalSnapshot.current.habitRecords = [
      createHabitRecord({
        id: 'habit-record-1',
        habitId: 'habit-1',
      }),
    ];
    deviceALocalSnapshot.current.focusLogs = [
      createFocusLog({
        id: 'focus-1',
        habitId: 'habit-1',
      }),
    ];

    const deviceBLocalSnapshot = { current: createBlankSnapshot() };
    deviceBLocalSnapshot.current.habits = [
      createHabit({
        id: 'habit-2',
        title: 'Old walking habit',
        archived: false,
        updatedAt: '2026-03-23T09:00:00.000Z',
        deletedAt: null,
      }),
    ];

    const deviceAState = {
      current: createSyncState('device-a'),
    };
    const deviceBState = {
      current: createSyncState('device-b'),
    };

    const deviceAManager = createTestSyncManager({
      snapshotRef: deviceALocalSnapshot,
      stateRef: deviceAState,
      baseUrl,
      token,
    });
    const deviceBManager = createTestSyncManager({
      snapshotRef: deviceBLocalSnapshot,
      stateRef: deviceBState,
      baseUrl,
      token,
    });

    const firstDeviceBResult = await deviceBManager.syncNow();
    const deviceAResult = await deviceAManager.syncNow();
    const secondDeviceBResult = await deviceBManager.syncNow();

    expect(firstDeviceBResult).toMatchObject({
      pushedCount: 1,
      pulledCount: 1,
      appliedCount: 0,
    });
    expect(deviceAResult).toMatchObject({
      pushedCount: 4,
      pulledCount: 5,
      appliedCount: 0,
    });
    expect(secondDeviceBResult).toMatchObject({
      pushedCount: 0,
      pulledCount: 4,
      appliedCount: 4,
    });

    expect(
      syncRecords.map(
        (record) => `${record.deviceId}:${record.domain}:${record.recordId}`,
      ),
    ).toEqual([
      'device-b:HABITS:habit-2',
      'device-a:HABITS:habit-1',
      'device-a:HABIT_RECORDS:habit-record-1',
      'device-a:FOCUS_LOGS:focus-1',
      'device-a:HABITS:habit-2',
    ]);

    expect(
      deviceALocalSnapshot.current.habits.find(
        (habit) => habit.id === 'habit-2',
      ),
    ).toMatchObject({
      archived: true,
      deletedAt: '2026-03-23T10:06:00.000Z',
      updatedAt: '2026-03-23T10:06:00.000Z',
    });
    expect(
      deviceBLocalSnapshot.current.habits.find(
        (habit) => habit.id === 'habit-1',
      ),
    ).toMatchObject({
      title: 'Read 30 min',
      archived: false,
    });
    expect(
      deviceBLocalSnapshot.current.habits.find(
        (habit) => habit.id === 'habit-2',
      ),
    ).toMatchObject({
      archived: true,
      deletedAt: '2026-03-23T10:06:00.000Z',
      updatedAt: '2026-03-23T10:06:00.000Z',
    });
    expect(deviceBLocalSnapshot.current.habitRecords).toEqual([
      expect.objectContaining({
        id: 'habit-record-1',
        habitId: 'habit-1',
        completed: true,
      }),
    ]);
    expect(deviceBLocalSnapshot.current.focusLogs).toEqual([
      expect.objectContaining({
        id: 'focus-1',
        habitId: 'habit-1',
        duration: 30,
      }),
    ]);
  });

  it('does not echo back habitRecord and focusLog deletes after another device pulls them', async () => {
    const users: MemoryUser[] = [
      {
        id: 'server-user-1',
        authIssuer: jwksServer.issuer,
        authSubject: 'managed-user-1',
      },
    ];
    const devices: MemoryDevice[] = [];
    const syncRecords: MemorySyncRecord[] = [];

    process.env = createServerEnv(originalEnv, jwksServer);
    const prismaMock = createMemoryPrismaMock(users, devices, syncRecords);

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prismaMock)
      .compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.listen(0, '127.0.0.1');

    const baseUrl = resolveBaseUrl(app);
    const token = await jwksServer.createAccessToken({
      subject: 'managed-user-1',
    });

    const deviceALocalSnapshot = { current: createBlankSnapshot() };
    deviceALocalSnapshot.current.habitRecords = [
      createHabitRecord({
        id: 'habit-record-1',
        habitId: 'habit-1',
        updatedAt: '2026-03-23T10:05:00.000Z',
      }),
    ];
    deviceALocalSnapshot.current.focusLogs = [
      createFocusLog({
        id: 'focus-1',
        habitId: 'habit-1',
        updatedAt: '2026-03-23T10:06:00.000Z',
      }),
    ];

    const deviceBLocalSnapshot = { current: createBlankSnapshot() };
    const deviceAState = {
      current: createSyncState('device-a'),
    };
    const deviceBState = {
      current: createSyncState('device-b'),
    };

    const deviceAManager = createTestSyncManager({
      snapshotRef: deviceALocalSnapshot,
      stateRef: deviceAState,
      baseUrl,
      token,
    });
    const deviceBManager = createTestSyncManager({
      snapshotRef: deviceBLocalSnapshot,
      stateRef: deviceBState,
      baseUrl,
      token,
    });

    const firstDeviceAResult = await deviceAManager.syncNow();
    const firstDeviceBResult = await deviceBManager.syncNow();

    expect(firstDeviceAResult).toMatchObject({
      pushedCount: 2,
      appliedCount: 0,
    });
    expect(firstDeviceBResult).toMatchObject({
      pushedCount: 0,
      pulledCount: 2,
      appliedCount: 2,
    });

    const habitRecordDeleteAt = '2026-03-23T10:20:00.000Z';
    const focusLogDeleteAt = '2026-03-23T10:21:00.000Z';
    deviceBLocalSnapshot.current.habitRecords =
      deviceBLocalSnapshot.current.habitRecords.map((record) =>
        record.id === 'habit-record-1'
          ? {
              ...record,
              deletedAt: habitRecordDeleteAt,
              updatedAt: habitRecordDeleteAt,
            }
          : record,
      );
    deviceBLocalSnapshot.current.focusLogs =
      deviceBLocalSnapshot.current.focusLogs.map((log) =>
        log.id === 'focus-1'
          ? {
              ...log,
              deletedAt: focusLogDeleteAt,
              updatedAt: focusLogDeleteAt,
            }
          : log,
      );

    const secondDeviceBResult = await deviceBManager.syncNow();
    const secondDeviceAResult = await deviceAManager.syncNow();
    const thirdDeviceAResult = await deviceAManager.syncNow();

    expect(secondDeviceBResult).toMatchObject({
      pushedCount: 2,
      pulledCount: 2,
      appliedCount: 0,
    });
    expect(secondDeviceAResult).toMatchObject({
      pushedCount: 0,
      pulledCount: 2,
      appliedCount: 2,
    });
    expect(thirdDeviceAResult).toMatchObject({
      pushedCount: 0,
      pulledCount: 0,
      appliedCount: 0,
    });

    expect(
      syncRecords.map(
        (record) =>
          `${record.deviceId}:${record.domain}:${record.recordId}:${record.operation}`,
      ),
    ).toEqual([
      'device-a:HABIT_RECORDS:habit-record-1:UPSERT',
      'device-a:FOCUS_LOGS:focus-1:UPSERT',
      'device-b:HABIT_RECORDS:habit-record-1:DELETE',
      'device-b:FOCUS_LOGS:focus-1:DELETE',
    ]);

    expect(
      deviceALocalSnapshot.current.habitRecords.find(
        (record) => record.id === 'habit-record-1',
      ),
    ).toMatchObject({
      deletedAt: habitRecordDeleteAt,
      updatedAt: habitRecordDeleteAt,
    });
    expect(
      deviceALocalSnapshot.current.focusLogs.find(
        (log) => log.id === 'focus-1',
      ),
    ).toMatchObject({
      deletedAt: focusLogDeleteAt,
      updatedAt: focusLogDeleteAt,
    });
    expect(deviceAState.current.pendingOutboxCount).toBe(0);
  });

  it('does not drop records when a pull page boundary cuts through the same updatedAt and recordId across domains', async () => {
    const users: MemoryUser[] = [
      {
        id: 'server-user-1',
        authIssuer: jwksServer.issuer,
        authSubject: 'managed-user-1',
      },
    ];
    const devices: MemoryDevice[] = [];
    const sharedUpdatedAt = '2026-03-23T10:00:00.000Z';
    const syncRecords: MemorySyncRecord[] = [
      ...Array.from({ length: 99 }, (_, index) => {
        const recordId = `task-${String(index + 1).padStart(3, '0')}`;
        return {
          userId: 'server-user-1',
          deviceId: 'device-remote',
          domain: 'tasks',
          recordId,
          operation: 'upsert',
          payload: createTask({
            id: recordId,
            title: `Remote task ${index + 1}`,
            updatedAt: sharedUpdatedAt,
          }),
          updatedAt: new Date(sharedUpdatedAt),
          deletedAt: null,
          idempotencyKey: `device-remote:tasks:${recordId}:${sharedUpdatedAt}:upsert`,
          createdAt: new Date(sharedUpdatedAt),
        };
      }),
      {
        userId: 'server-user-1',
        deviceId: 'device-remote',
        domain: 'tasks',
        recordId: 'zzz-shared',
        operation: 'upsert',
        payload: createTask({
          id: 'zzz-shared',
          title: 'Shared task',
          updatedAt: sharedUpdatedAt,
        }),
        updatedAt: new Date(sharedUpdatedAt),
        deletedAt: null,
        idempotencyKey: `device-remote:tasks:zzz-shared:${sharedUpdatedAt}:upsert`,
        createdAt: new Date(sharedUpdatedAt),
      },
      {
        userId: 'server-user-1',
        deviceId: 'device-remote',
        domain: 'habits',
        recordId: 'zzz-shared',
        operation: 'upsert',
        payload: createHabit({
          id: 'zzz-shared',
          title: 'Shared habit',
          updatedAt: sharedUpdatedAt,
        }),
        updatedAt: new Date(sharedUpdatedAt),
        deletedAt: null,
        idempotencyKey: `device-remote:habits:zzz-shared:${sharedUpdatedAt}:upsert`,
        createdAt: new Date(sharedUpdatedAt),
      },
    ];

    process.env = createServerEnv(originalEnv, jwksServer);
    const prismaMock = createMemoryPrismaMock(users, devices, syncRecords);

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prismaMock)
      .compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.listen(0, '127.0.0.1');

    const baseUrl = resolveBaseUrl(app);
    const token = await jwksServer.createAccessToken({
      subject: 'managed-user-1',
    });

    const localSnapshot = {
      current: createBlankSnapshot(),
    };
    const syncState = {
      current: createSyncState('device-1'),
    };
    const manager = createTestSyncManager({
      snapshotRef: localSnapshot,
      stateRef: syncState,
      baseUrl,
      token,
    });

    const result = await manager.syncNow();

    expect(result).toMatchObject({
      pushedCount: 0,
      pulledCount: 101,
      appliedCount: 101,
    });
    expect(localSnapshot.current.tasks).toHaveLength(100);
    expect(localSnapshot.current.habits).toEqual([
      expect.objectContaining({
        id: 'zzz-shared',
        title: 'Shared habit',
      }),
    ]);
  });
});
