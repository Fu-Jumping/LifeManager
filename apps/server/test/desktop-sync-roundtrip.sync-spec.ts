import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { mergeSettings } from '../../../src/shared/settings';
import { createSyncClient } from '../../../src/services/syncClient';
import { createSyncHttpTransport } from '../../../src/services/syncHttpTransport';
import {
  createSyncManager,
  DEFAULT_SYNC_PULL_BATCH_SIZE,
} from '../../../src/services/syncManager';
import { createSyncRepository } from '../../../src/services/syncRepository';
import type {
  DBData,
  DailyJournal,
  FocusLog,
  Habit,
  HabitRecord,
  Task,
} from '../../../src/types';
import type { SyncStateSnapshot } from '../../../src/types/sync';
import { configureApp } from '../src/bootstrap';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/modules/database/prisma.service';
import { createJwksTestServer, type JwksTestServer } from './support/jwks-test-server';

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

const createBlankSnapshot = (): DBData => ({
  tasks: [],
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
  waterRecords: [],
  settings: mergeSettings({}),
});

const createSnapshot = (): DBData => ({
  ...createBlankSnapshot(),
  tasks: [createTask()],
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

const createFocusLog = (
  overrides: Partial<FocusLog> = {},
): FocusLog => ({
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

const compareSyncRecordPosition = (
  left: Pick<MemorySyncRecord, 'updatedAt' | 'recordId' | 'idempotencyKey'>,
  right: Pick<MemorySyncRecord, 'updatedAt' | 'recordId' | 'idempotencyKey'>,
) =>
  left.updatedAt.getTime() - right.updatedAt.getTime() ||
  left.recordId.localeCompare(right.recordId) ||
  left.idempotencyKey.localeCompare(right.idempotencyKey);

const isAfterSyncCursor = (
  record: MemorySyncRecord,
  cursor: any[] | undefined,
) => {
  if (!cursor) {
    return true;
  }

  const updatedAfter = cursor[0]?.updatedAt?.gt
    ? new Date(cursor[0].updatedAt.gt)
    : null;
  if (!updatedAfter) {
    return true;
  }

  if (record.updatedAt > updatedAfter) {
    return true;
  }

  if (record.updatedAt < updatedAfter) {
    return false;
  }

  const lastSeenId = cursor[1]?.recordId?.gt ?? cursor[2]?.recordId ?? null;
  if (!lastSeenId) {
    return true;
  }

  if (record.recordId > lastSeenId) {
    return true;
  }

  if (record.recordId < lastSeenId) {
    return false;
  }

  const lastSeenIdempotencyKey = cursor[2]?.idempotencyKey?.gt ?? null;
  if (!lastSeenIdempotencyKey) {
    return true;
  }

  return record.idempotencyKey > lastSeenIdempotencyKey;
};

const findSyncRecords = (
  syncRecords: MemorySyncRecord[],
  where: any,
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

    process.env = {
      ...originalEnv,
      HOST: '127.0.0.1',
      PORT: '3100',
      DATABASE_URL: 'postgresql://lifemanager:secret@127.0.0.1:5432/lifemanager',
      AUTH_ISSUER: jwksServer.issuer,
      AUTH_AUDIENCE: jwksServer.audience,
      AUTH_JWKS_URL: jwksServer.jwksUrl,
    };

    const prismaMock = {
      $transaction: async <T>(callback: (tx: any) => Promise<T>) =>
        callback({
          user: {
            upsert: async ({ where, create }: any) => {
              const authKey = where.authIssuer_authSubject;
              let user = users.find(
                (item) =>
                  item.authIssuer === authKey.authIssuer &&
                  item.authSubject === authKey.authSubject,
              );

              if (!user) {
                user = {
                  id: `server-user-${users.length + 1}`,
                  authIssuer: create.authIssuer,
                  authSubject: create.authSubject,
                };
                users.push(user);
              }

              return { id: user.id };
            },
            findUnique: async ({ where, select }: any) => {
              const user =
                users.find(
                  (item) =>
                    item.authIssuer === where.authIssuer_authSubject.authIssuer &&
                    item.authSubject === where.authIssuer_authSubject.authSubject,
                ) ?? null;

              return selectFields(user ? { id: user.id } : null, select);
            },
          },
          device: {
            findUnique: async ({ where, select }: any) => {
              const device =
                'userId_id' in where
                  ? devices.find(
                      (item) =>
                        item.userId === where.userId_id.userId &&
                        item.id === where.userId_id.id,
                    ) ?? null
                  : devices.find((item) => item.id === where.id) ?? null;

              return selectFields(device, select);
            },
            upsert: async ({ where, create, update, select }: any) => {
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

              return selectFields(device, select);
            },
            update: async ({ where, data }: any) => {
              const device = devices.find((item) => item.id === where.id);
              if (!device) {
                throw new Error(`Unknown device ${where.id}`);
              }

              device.lastSeenAt = data.lastSeenAt ?? device.lastSeenAt;
              return { id: device.id };
            },
          },
          syncRecord: {
            createMany: async ({ data, skipDuplicates }: any) => {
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

              return { count };
            },
            findMany: async ({ where, take }: any) =>
              findSyncRecords(syncRecords, where, take),
          },
        }),
      $disconnect: async () => undefined,
    };

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prismaMock)
      .compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.listen(0, '127.0.0.1');

    const address = app.getHttpServer().address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const baseUrl = `http://127.0.0.1:${port}/api`;
    const token = await jwksServer.createAccessToken({
      subject: 'managed-user-1',
    });

    let localSnapshot = createSnapshot();
    let syncState: SyncStateSnapshot = {
      deviceId: 'device-1',
      lastPullAt: null,
      lastPushAt: null,
      lastSuccessfulSyncAt: null,
      deviceRegisteredAt: null,
      pushCursor: null,
      pullCursor: null,
      pendingOutboxCount: 0,
      syncEnabled: true,
    };

    const repository = createSyncRepository({
      appRepo: {
        readSnapshot: async () => structuredClone(localSnapshot),
        replaceSnapshot: async (nextSnapshot) => {
          localSnapshot = structuredClone(nextSnapshot as DBData);
          return structuredClone(localSnapshot);
        },
      } as any,
    });
    const client = createSyncClient({
      syncRepository: repository,
      transport: createSyncHttpTransport({
        baseUrl,
        fetchImpl: fetch,
      }),
    });
    const manager = createSyncManager({
      syncClient: client,
      readState: async () => syncState,
      updateState: async (patch) => {
        syncState = {
          ...syncState,
          ...patch,
        };

        return syncState;
      },
      authStore: {
        read: async () => ({
          session: {
            userId: 'managed-user-1',
            accessToken: token,
            refreshToken: null,
            expiresAt: '2026-03-23T12:00:00.000Z',
            tokenType: 'Bearer',
            scope: ['sync'],
          },
          updatedAt: '2026-03-23T09:00:00.000Z',
        }),
        getStatus: async () => ({
          phase: 'active',
          hasSession: true,
          canRefresh: false,
          expiresAt: '2026-03-23T12:00:00.000Z',
          isExpired: false,
          shouldRefresh: false,
        }),
      } as any,
      getAppVersion: async () => '2.2.0',
    });

    const result = await manager.syncNow();

    expect(syncRecords.map((record) => record.recordId)).toEqual([
      'task-2',
      'task-1',
    ]);
    expect(localSnapshot.tasks.map((task) => task.id)).toEqual(['task-1', 'task-2']);
    expect(localSnapshot.tasks.find((task) => task.id === 'task-2')?.title).toBe(
      'Remote task',
    );
    expect(syncState).toEqual({
      deviceId: 'device-1',
      lastPullAt: expect.any(String),
      lastPushAt: expect.any(String),
      lastSuccessfulSyncAt: expect.any(String),
      deviceRegisteredAt: expect.any(String),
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
      state: syncState,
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

    process.env = {
      ...originalEnv,
      HOST: '127.0.0.1',
      PORT: '3100',
      DATABASE_URL: 'postgresql://lifemanager:secret@127.0.0.1:5432/lifemanager',
      AUTH_ISSUER: jwksServer.issuer,
      AUTH_AUDIENCE: jwksServer.audience,
      AUTH_JWKS_URL: jwksServer.jwksUrl,
    };

    const prismaMock = {
      $transaction: async <T>(callback: (tx: any) => Promise<T>) =>
        callback({
          user: {
            upsert: async ({ where, create }: any) => {
              const authKey = where.authIssuer_authSubject;
              let user = users.find(
                (item) =>
                  item.authIssuer === authKey.authIssuer &&
                  item.authSubject === authKey.authSubject,
              );

              if (!user) {
                user = {
                  id: `server-user-${users.length + 1}`,
                  authIssuer: create.authIssuer,
                  authSubject: create.authSubject,
                };
                users.push(user);
              }

              return { id: user.id };
            },
            findUnique: async ({ where, select }: any) => {
              const user =
                users.find(
                  (item) =>
                    item.authIssuer === where.authIssuer_authSubject.authIssuer &&
                    item.authSubject === where.authIssuer_authSubject.authSubject,
                ) ?? null;

              return selectFields(user ? { id: user.id } : null, select);
            },
          },
          device: {
            findUnique: async ({ where, select }: any) => {
              const device =
                'userId_id' in where
                  ? devices.find(
                      (item) =>
                        item.userId === where.userId_id.userId &&
                        item.id === where.userId_id.id,
                    ) ?? null
                  : devices.find((item) => item.id === where.id) ?? null;

              return selectFields(device, select);
            },
            upsert: async ({ where, create, update, select }: any) => {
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

              return selectFields(device, select);
            },
            update: async ({ where, data }: any) => {
              const device = devices.find((item) => item.id === where.id);
              if (!device) {
                throw new Error(`Unknown device ${where.id}`);
              }

              device.lastSeenAt = data.lastSeenAt ?? device.lastSeenAt;
              return { id: device.id };
            },
          },
          syncRecord: {
            createMany: async ({ data, skipDuplicates }: any) => {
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

              return { count };
            },
            findMany: async ({ where, take }: any) =>
              findSyncRecords(syncRecords, where, take),
          },
        }),
      $disconnect: async () => undefined,
    };

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prismaMock)
      .compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.listen(0, '127.0.0.1');

    const address = app.getHttpServer().address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const baseUrl = `http://127.0.0.1:${port}/api`;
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
    deviceALocalSnapshot.current.settings = mergeSettings({
      general: {
        username: 'Synced User',
      },
      syncMetadata: {
        userSettingsPathUpdatedAt: {
          'general.username': '2026-03-23T10:07:00.000Z',
        },
      },
    });

    const deviceBLocalSnapshot = { current: createBlankSnapshot() };
    deviceBLocalSnapshot.current.tasks = [
      createTask({
        id: 'task-2',
        title: 'Device B task',
        updatedAt: '2026-03-23T10:00:00.000Z',
      }),
    ];

    const deviceAState = {
      current: {
        deviceId: 'device-a',
        lastPullAt: null,
        lastPushAt: null,
        lastSuccessfulSyncAt: null,
        deviceRegisteredAt: null,
        pushCursor: null,
        pullCursor: null,
        pendingOutboxCount: 0,
        syncEnabled: true,
      } satisfies SyncStateSnapshot,
    };
    const deviceBState = {
      current: {
        deviceId: 'device-b',
        lastPullAt: null,
        lastPushAt: null,
        lastSuccessfulSyncAt: null,
        deviceRegisteredAt: null,
        pushCursor: null,
        pullCursor: null,
        pendingOutboxCount: 0,
        syncEnabled: true,
      } satisfies SyncStateSnapshot,
    };

    const createDesktopManagerFor = (
      snapshotRef: { current: DBData },
      stateRef: { current: SyncStateSnapshot },
    ) => {
      const repository = createSyncRepository({
        appRepo: {
          readSnapshot: async () => structuredClone(snapshotRef.current),
          replaceSnapshot: async (nextSnapshot) => {
            snapshotRef.current = structuredClone(nextSnapshot as DBData);
            return structuredClone(snapshotRef.current);
          },
        } as any,
      });
      const client = createSyncClient({
        syncRepository: repository,
        transport: createSyncHttpTransport({
          baseUrl,
          fetchImpl: fetch,
        }),
      });

      return createSyncManager({
        syncClient: client,
        readState: async () => stateRef.current,
        updateState: async (patch) => {
          stateRef.current = {
            ...stateRef.current,
            ...patch,
          };

          return stateRef.current;
        },
        authStore: {
          read: async () => ({
            session: {
              userId: 'managed-user-1',
              accessToken: token,
              refreshToken: null,
              expiresAt: '2026-03-23T12:00:00.000Z',
              tokenType: 'Bearer',
              scope: ['sync'],
            },
            updatedAt: '2026-03-23T09:00:00.000Z',
          }),
          getStatus: async () => ({
            phase: 'active',
            hasSession: true,
            canRefresh: false,
            expiresAt: '2026-03-23T12:00:00.000Z',
            isExpired: false,
            shouldRefresh: false,
          }),
        } as any,
        getAppVersion: async () => '2.2.0',
      });
    };

    const deviceAManager = createDesktopManagerFor(
      deviceALocalSnapshot,
      deviceAState,
    );
    const deviceBManager = createDesktopManagerFor(
      deviceBLocalSnapshot,
      deviceBState,
    );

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

    expect(syncRecords.map((record) => `${record.deviceId}:${record.domain}:${record.recordId}`)).toEqual([
      'device-b:TASKS:task-2',
      'device-a:TASKS:task-1',
      'device-a:JOURNALS:2026-03-23',
      'device-a:USER_SETTINGS:general.username',
    ]);

    expect(deviceALocalSnapshot.current.tasks.map((task) => task.id)).toEqual([
      'task-1',
      'task-2',
    ]);
    expect(deviceALocalSnapshot.current.tasks.find((task) => task.id === 'task-2')?.title).toBe(
      'Device B task',
    );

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
      deviceBLocalSnapshot.current.settings.syncMetadata?.userSettingsPathUpdatedAt?.[
        'general.username'
      ],
    ).toBe('2026-03-23T10:07:00.000Z');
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

    process.env = {
      ...originalEnv,
      HOST: '127.0.0.1',
      PORT: '3100',
      DATABASE_URL: 'postgresql://lifemanager:secret@127.0.0.1:5432/lifemanager',
      AUTH_ISSUER: jwksServer.issuer,
      AUTH_AUDIENCE: jwksServer.audience,
      AUTH_JWKS_URL: jwksServer.jwksUrl,
    };

    const prismaMock = {
      $transaction: async <T>(callback: (tx: any) => Promise<T>) =>
        callback({
          user: {
            upsert: async ({ where, create }: any) => {
              const authKey = where.authIssuer_authSubject;
              let user = users.find(
                (item) =>
                  item.authIssuer === authKey.authIssuer &&
                  item.authSubject === authKey.authSubject,
              );

              if (!user) {
                user = {
                  id: `server-user-${users.length + 1}`,
                  authIssuer: create.authIssuer,
                  authSubject: create.authSubject,
                };
                users.push(user);
              }

              return { id: user.id };
            },
            findUnique: async ({ where, select }: any) => {
              const user =
                users.find(
                  (item) =>
                    item.authIssuer === where.authIssuer_authSubject.authIssuer &&
                    item.authSubject === where.authIssuer_authSubject.authSubject,
                ) ?? null;

              return selectFields(user ? { id: user.id } : null, select);
            },
          },
          device: {
            findUnique: async ({ where, select }: any) => {
              const device =
                'userId_id' in where
                  ? devices.find(
                      (item) =>
                        item.userId === where.userId_id.userId &&
                        item.id === where.userId_id.id,
                    ) ?? null
                  : devices.find((item) => item.id === where.id) ?? null;

              return selectFields(device, select);
            },
            upsert: async ({ where, create, update, select }: any) => {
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

              return selectFields(device, select);
            },
            update: async ({ where, data }: any) => {
              const device = devices.find((item) => item.id === where.id);
              if (!device) {
                throw new Error(`Unknown device ${where.id}`);
              }

              device.lastSeenAt = data.lastSeenAt ?? device.lastSeenAt;
              return { id: device.id };
            },
          },
          syncRecord: {
            createMany: async ({ data, skipDuplicates }: any) => {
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

              return { count };
            },
            findMany: async ({ where, take }: any) =>
              findSyncRecords(syncRecords, where, take),
          },
        }),
      $disconnect: async () => undefined,
    };

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prismaMock)
      .compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.listen(0, '127.0.0.1');

    const address = app.getHttpServer().address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const baseUrl = `http://127.0.0.1:${port}/api`;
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
      current: {
        deviceId: 'device-a',
        lastPullAt: null,
        lastPushAt: null,
        lastSuccessfulSyncAt: null,
        deviceRegisteredAt: null,
        pushCursor: null,
        pullCursor: null,
        pendingOutboxCount: 0,
        syncEnabled: true,
      } satisfies SyncStateSnapshot,
    };
    const deviceBState = {
      current: {
        deviceId: 'device-b',
        lastPullAt: null,
        lastPushAt: null,
        lastSuccessfulSyncAt: null,
        deviceRegisteredAt: null,
        pushCursor: null,
        pullCursor: null,
        pendingOutboxCount: 0,
        syncEnabled: true,
      } satisfies SyncStateSnapshot,
    };

    const createDesktopManagerFor = (
      snapshotRef: { current: DBData },
      stateRef: { current: SyncStateSnapshot },
    ) => {
      const repository = createSyncRepository({
        appRepo: {
          readSnapshot: async () => structuredClone(snapshotRef.current),
          replaceSnapshot: async (nextSnapshot) => {
            snapshotRef.current = structuredClone(nextSnapshot as DBData);
            return structuredClone(snapshotRef.current);
          },
        } as any,
      });
      const client = createSyncClient({
        syncRepository: repository,
        transport: createSyncHttpTransport({
          baseUrl,
          fetchImpl: fetch,
        }),
      });

      return createSyncManager({
        syncClient: client,
        readState: async () => stateRef.current,
        updateState: async (patch) => {
          stateRef.current = {
            ...stateRef.current,
            ...patch,
          };

          return stateRef.current;
        },
        authStore: {
          read: async () => ({
            session: {
              userId: 'managed-user-1',
              accessToken: token,
              refreshToken: null,
              expiresAt: '2026-03-23T12:00:00.000Z',
              tokenType: 'Bearer',
              scope: ['sync'],
            },
            updatedAt: '2026-03-23T09:00:00.000Z',
          }),
          getStatus: async () => ({
            phase: 'active',
            hasSession: true,
            canRefresh: false,
            expiresAt: '2026-03-23T12:00:00.000Z',
            isExpired: false,
            shouldRefresh: false,
          }),
        } as any,
        getAppVersion: async () => '2.2.0',
      });
    };

    const deviceAManager = createDesktopManagerFor(
      deviceALocalSnapshot,
      deviceAState,
    );
    const deviceBManager = createDesktopManagerFor(
      deviceBLocalSnapshot,
      deviceBState,
    );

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

    expect(syncRecords.map((record) => `${record.deviceId}:${record.domain}:${record.recordId}`)).toEqual([
      'device-b:HABITS:habit-2',
      'device-a:HABITS:habit-1',
      'device-a:HABIT_RECORDS:habit-record-1',
      'device-a:FOCUS_LOGS:focus-1',
      'device-a:HABITS:habit-2',
    ]);

    expect(deviceALocalSnapshot.current.habits.find((habit) => habit.id === 'habit-2')).toMatchObject({
      archived: true,
      deletedAt: '2026-03-23T10:06:00.000Z',
      updatedAt: '2026-03-23T10:06:00.000Z',
    });
    expect(deviceBLocalSnapshot.current.habits.find((habit) => habit.id === 'habit-1')).toMatchObject({
      title: 'Read 30 min',
      archived: false,
    });
    expect(deviceBLocalSnapshot.current.habits.find((habit) => habit.id === 'habit-2')).toMatchObject({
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
        idempotencyKey:
          `device-remote:tasks:zzz-shared:${sharedUpdatedAt}:upsert`,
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
        idempotencyKey:
          `device-remote:habits:zzz-shared:${sharedUpdatedAt}:upsert`,
        createdAt: new Date(sharedUpdatedAt),
      },
    ];

    process.env = {
      ...originalEnv,
      HOST: '127.0.0.1',
      PORT: '3100',
      DATABASE_URL: 'postgresql://lifemanager:secret@127.0.0.1:5432/lifemanager',
      AUTH_ISSUER: jwksServer.issuer,
      AUTH_AUDIENCE: jwksServer.audience,
      AUTH_JWKS_URL: jwksServer.jwksUrl,
    };

    const prismaMock = {
      $transaction: async <T>(callback: (tx: any) => Promise<T>) =>
        callback({
          user: {
            upsert: async ({ where, create }: any) => {
              const authKey = where.authIssuer_authSubject;
              let user = users.find(
                (item) =>
                  item.authIssuer === authKey.authIssuer &&
                  item.authSubject === authKey.authSubject,
              );

              if (!user) {
                user = {
                  id: `server-user-${users.length + 1}`,
                  authIssuer: create.authIssuer,
                  authSubject: create.authSubject,
                };
                users.push(user);
              }

              return { id: user.id };
            },
            findUnique: async ({ where, select }: any) => {
              const user =
                users.find(
                  (item) =>
                    item.authIssuer === where.authIssuer_authSubject.authIssuer &&
                    item.authSubject === where.authIssuer_authSubject.authSubject,
                ) ?? null;

              return selectFields(user ? { id: user.id } : null, select);
            },
          },
          device: {
            findUnique: async ({ where, select }: any) => {
              const device =
                'userId_id' in where
                  ? devices.find(
                      (item) =>
                        item.userId === where.userId_id.userId &&
                        item.id === where.userId_id.id,
                    ) ?? null
                  : devices.find((item) => item.id === where.id) ?? null;

              return selectFields(device, select);
            },
            upsert: async ({ where, create, update, select }: any) => {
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

              return selectFields(device, select);
            },
            update: async ({ where, data }: any) => {
              const device = devices.find((item) => item.id === where.id);
              if (!device) {
                throw new Error(`Unknown device ${where.id}`);
              }

              device.lastSeenAt = data.lastSeenAt ?? device.lastSeenAt;
              return { id: device.id };
            },
          },
          syncRecord: {
            createMany: async ({ data, skipDuplicates }: any) => {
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

              return { count };
            },
            findMany: async ({ where, take }: any) =>
              findSyncRecords(syncRecords, where, take),
          },
        }),
      $disconnect: async () => undefined,
    };

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prismaMock)
      .compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.listen(0, '127.0.0.1');

    const address = app.getHttpServer().address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const baseUrl = `http://127.0.0.1:${port}/api`;
    const token = await jwksServer.createAccessToken({
      subject: 'managed-user-1',
    });

    let localSnapshot = createBlankSnapshot();
    let syncState: SyncStateSnapshot = {
      deviceId: 'device-1',
      lastPullAt: null,
      lastPushAt: null,
      lastSuccessfulSyncAt: null,
      deviceRegisteredAt: null,
      pushCursor: null,
      pullCursor: null,
      pendingOutboxCount: 0,
      syncEnabled: true,
    };

    const repository = createSyncRepository({
      appRepo: {
        readSnapshot: async () => structuredClone(localSnapshot),
        replaceSnapshot: async (nextSnapshot) => {
          localSnapshot = structuredClone(nextSnapshot as DBData);
          return structuredClone(localSnapshot);
        },
      } as any,
    });
    const client = createSyncClient({
      syncRepository: repository,
      transport: createSyncHttpTransport({
        baseUrl,
        fetchImpl: fetch,
      }),
    });
    const manager = createSyncManager({
      syncClient: client,
      readState: async () => syncState,
      updateState: async (patch) => {
        syncState = {
          ...syncState,
          ...patch,
        };

        return syncState;
      },
      authStore: {
        read: async () => ({
          session: {
            userId: 'managed-user-1',
            accessToken: token,
            refreshToken: null,
            expiresAt: '2026-03-23T12:00:00.000Z',
            tokenType: 'Bearer',
            scope: ['sync'],
          },
          updatedAt: '2026-03-23T09:00:00.000Z',
        }),
        getStatus: async () => ({
          phase: 'active',
          hasSession: true,
          canRefresh: false,
          expiresAt: '2026-03-23T12:00:00.000Z',
          isExpired: false,
          shouldRefresh: false,
        }),
      } as any,
      getAppVersion: async () => '2.2.0',
    });

    const result = await manager.syncNow();

    expect(result).toMatchObject({
      pushedCount: 0,
      pulledCount: 101,
      appliedCount: 101,
    });
    expect(localSnapshot.tasks).toHaveLength(100);
    expect(localSnapshot.habits).toEqual([
      expect.objectContaining({
        id: 'zzz-shared',
        title: 'Shared habit',
      }),
    ]);
  });
});
