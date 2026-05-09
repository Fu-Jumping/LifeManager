import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { App } from 'supertest/types';
import { configureApp } from '../src/bootstrap';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/modules/database/prisma.service';
import {
  createJwksTestServer,
  type JwksTestServer,
} from './support/jwks-test-server';

describe('sync pull (e2e)', () => {
  let app: INestApplication<App>;
  let jwksServer: JwksTestServer;
  const originalEnv = process.env;
  let deviceUpdates: Array<{ where: unknown; data: unknown }>;
  let syncCursorUpserts: Array<{
    where: unknown;
    create: unknown;
    update: unknown;
  }>;

  type MockUser = {
    id: string;
  };

  type MockDevice = {
    id: string;
    userId: string;
  };

  type MockSyncRecord = {
    domain:
      | 'tasks'
      | 'habits'
      | 'sleepRecords'
      | 'dietRecords'
      | 'dietFavorites'
      | 'waterRecords'
      | 'courses'
      | 'courseExceptions'
      | 'semesters'
      | 'weeklyReviews';
    recordId: string;
    operation: 'upsert' | 'delete';
    payload: { title: string } | { id: string } | null;
    updatedAt: Date;
    deletedAt: null;
    deviceId: string;
    idempotencyKey: string;
  };

  type SyncRecordFindManyArgs = {
    where: {
      userId: string;
      OR?: Array<{
        updatedAt?: Date | { gt: Date };
        recordId?: string | { gt: string };
        idempotencyKey?: { gt: string };
      }>;
    };
    orderBy?: Array<{
      updatedAt?: 'asc';
      recordId?: 'asc';
      idempotencyKey?: 'asc';
    }>;
    select?: {
      domain: true;
      recordId: true;
      operation: true;
      payload: true;
      updatedAt: true;
      deletedAt: true;
      deviceId: true;
      idempotencyKey: true;
    };
    take?: number;
  };

  type DeviceUpdateArgs = {
    where: {
      id: string;
    };
    data: {
      lastSeenAt: Date;
    };
  };

  type SyncCursorUpsertArgs = {
    where: {
      userId_deviceId_scope: {
        userId: string;
        deviceId: string;
        scope: 'DEFAULT';
      };
    };
    create: {
      userId: string;
      deviceId: string;
      scope: 'DEFAULT';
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

  type ResponseCursor = {
    updatedAfter: string;
    lastSeenId: string | null;
    lastSeenIdempotencyKey: string | null;
  };

  type PrismaTransactionMock = {
    user: {
      findUnique: () => MockUser | null;
    };
    device: {
      findUnique: () => MockDevice | null;
      update: (args: DeviceUpdateArgs) => { id: string; lastSeenAt: Date };
    };
    syncRecord: {
      findMany: (args: SyncRecordFindManyArgs) => MockSyncRecord[];
    };
    syncCursor: {
      upsert: (args: SyncCursorUpsertArgs) => {
        id: string;
        updatedAfter: Date;
        lastSeenId: string | null;
        lastSeenIdempotencyKey: string | null;
      };
    };
  };

  const createTaskSyncRecord = (): MockSyncRecord => ({
    domain: 'tasks',
    recordId: 'task-1',
    operation: 'upsert',
    payload: { title: 'Task 1' },
    updatedAt: new Date('2026-03-23T12:30:00.000Z'),
    deletedAt: null,
    deviceId: 'device-1',
    idempotencyKey: 'device-1:tasks:task-1:2026-03-23T12:30:00.000Z:upsert',
  });

  const readUpdatedAfter = (
    cursor: SyncRecordFindManyArgs['where']['OR'],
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
    cursor: SyncRecordFindManyArgs['where']['OR'],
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
    cursor: SyncRecordFindManyArgs['where']['OR'],
  ): string | null => {
    const idempotencyKey = cursor?.[2]?.idempotencyKey;
    return typeof idempotencyKey === 'object' &&
      idempotencyKey !== null &&
      'gt' in idempotencyKey
      ? idempotencyKey.gt
      : null;
  };

  const compareSyncRecordPosition = (
    left: Pick<MockSyncRecord, 'updatedAt' | 'recordId' | 'idempotencyKey'>,
    right: Pick<MockSyncRecord, 'updatedAt' | 'recordId' | 'idempotencyKey'>,
  ) =>
    left.updatedAt.getTime() - right.updatedAt.getTime() ||
    left.recordId.localeCompare(right.recordId) ||
    left.idempotencyKey.localeCompare(right.idempotencyKey);

  const isAfterSyncCursor = (
    record: MockSyncRecord,
    cursor: SyncRecordFindManyArgs['where']['OR'],
  ): boolean => {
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

  const paginateSyncRecords = (
    records: MockSyncRecord[],
    args: SyncRecordFindManyArgs,
  ): MockSyncRecord[] => {
    const filtered = records
      .filter((record) => isAfterSyncCursor(record, args.where.OR))
      .sort(compareSyncRecordPosition);

    return typeof args.take === 'number'
      ? filtered.slice(0, args.take)
      : filtered;
  };

  const readServerTime = (body: unknown): string => {
    if (
      typeof body !== 'object' ||
      body === null ||
      typeof (body as { serverTime?: unknown }).serverTime !== 'string'
    ) {
      throw new Error(
        'Expected sync pull response to include a string serverTime',
      );
    }

    return (body as { serverTime: string }).serverTime;
  };

  const readNextCursor = (body: unknown): ResponseCursor | null => {
    if (typeof body !== 'object' || body === null) {
      throw new Error(
        'Expected sync pull response body to be an object when reading nextCursor',
      );
    }

    const { nextCursor } = body as { nextCursor?: unknown };
    if (nextCursor === null || nextCursor === undefined) {
      return null;
    }

    if (
      typeof nextCursor !== 'object' ||
      typeof (nextCursor as { updatedAfter?: unknown }).updatedAfter !==
        'string' ||
      !(
        typeof (nextCursor as { lastSeenId?: unknown }).lastSeenId ===
          'string' ||
        (nextCursor as { lastSeenId?: unknown }).lastSeenId === null
      ) ||
      !(
        typeof (nextCursor as { lastSeenIdempotencyKey?: unknown })
          .lastSeenIdempotencyKey === 'string' ||
        (nextCursor as { lastSeenIdempotencyKey?: unknown })
          .lastSeenIdempotencyKey === null
      )
    ) {
      throw new Error(
        'Expected sync pull response nextCursor to match the cursor contract',
      );
    }

    return nextCursor as ResponseCursor;
  };

  const prismaHandlers = {
    userFindUnique: (): MockUser => ({
      id: 'server-user-1',
    }),
    deviceFindUnique: (): MockDevice => ({
      id: 'device-1',
      userId: 'server-user-1',
    }),
    syncRecordFindMany: (args: SyncRecordFindManyArgs): MockSyncRecord[] =>
      paginateSyncRecords([createTaskSyncRecord()], args),
    deviceUpdate: ({ where, data }: DeviceUpdateArgs) => {
      deviceUpdates.push({ where, data });
      return {
        id: 'device-1',
        lastSeenAt: data.lastSeenAt,
      };
    },
    syncCursorUpsert: ({ where, create, update }: SyncCursorUpsertArgs) => {
      syncCursorUpserts.push({ where, create, update });
      return {
        id: 'cursor-1',
        updatedAfter: update.updatedAfter,
        lastSeenId: update.lastSeenId,
        lastSeenIdempotencyKey: update.lastSeenIdempotencyKey,
      };
    },
  };

  beforeAll(async () => {
    jwksServer = await createJwksTestServer();
  });

  beforeEach(async () => {
    deviceUpdates = [];
    syncCursorUpserts = [];
    prismaHandlers.userFindUnique = (): MockUser => ({
      id: 'server-user-1',
    });
    prismaHandlers.deviceFindUnique = (): MockDevice => ({
      id: 'device-1',
      userId: 'server-user-1',
    });
    prismaHandlers.syncRecordFindMany = (
      args: SyncRecordFindManyArgs,
    ): MockSyncRecord[] => paginateSyncRecords([createTaskSyncRecord()], args);
    prismaHandlers.deviceUpdate = ({ where, data }: DeviceUpdateArgs) => {
      deviceUpdates.push({ where, data });
      return {
        id: 'device-1',
        lastSeenAt: data.lastSeenAt,
      };
    };
    prismaHandlers.syncCursorUpsert = ({
      where,
      create,
      update,
    }: SyncCursorUpsertArgs) => {
      syncCursorUpserts.push({ where, create, update });
      return {
        id: 'cursor-1',
        updatedAfter: update.updatedAfter,
        lastSeenId: update.lastSeenId,
        lastSeenIdempotencyKey: update.lastSeenIdempotencyKey,
      };
    };

    process.env = {
      ...originalEnv,
      HOST: '0.0.0.0',
      PORT: '3100',
      DATABASE_URL:
        'postgresql://lifemanager:secret@127.0.0.1:5432/lifemanager',
      AUTH_ISSUER: jwksServer.issuer,
      AUTH_AUDIENCE: jwksServer.audience,
      AUTH_JWKS_URL: jwksServer.jwksUrl,
    };

    const prismaMock: {
      $transaction: <T>(
        callback: (tx: PrismaTransactionMock) => Promise<T>,
      ) => Promise<T>;
      $disconnect: () => void;
    } = {
      $transaction: <T>(callback: (tx: PrismaTransactionMock) => Promise<T>) =>
        callback({
          user: {
            findUnique: prismaHandlers.userFindUnique,
          },
          device: {
            findUnique: prismaHandlers.deviceFindUnique,
            update: prismaHandlers.deviceUpdate,
          },
          syncRecord: {
            findMany: prismaHandlers.syncRecordFindMany,
          },
          syncCursor: {
            upsert: prismaHandlers.syncCursorUpsert,
          },
        }),
      $disconnect: () => undefined,
    };

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prismaMock)
      .compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    process.env = originalEnv;
  });

  afterAll(async () => {
    await jwksServer.close();
  });

  it('returns paginated sync envelopes and the next cursor for a registered device', async () => {
    const token = await jwksServer.createAccessToken({
      subject: 'managed-user-1',
    });

    await request(app.getHttpServer())
      .post('/api/sync/pull')
      .set('authorization', `Bearer ${token}`)
      .set('x-device-id', 'device-1')
      .send({
        cursor: {
          updatedAfter: '2026-03-23T12:00:00.000Z',
          lastSeenId: null,
          lastSeenIdempotencyKey: null,
        },
        limit: 50,
      })
      .expect(200)
      .expect((response: Response) => {
        const serverTime = readServerTime(response.body as unknown);

        expect(response.body).toMatchObject({
          records: [
            {
              domain: 'tasks',
              recordId: 'task-1',
              operation: 'upsert',
              payload: { title: 'Task 1' },
              updatedAt: '2026-03-23T12:30:00.000Z',
              deletedAt: null,
              deviceId: 'device-1',
              idempotencyKey:
                'device-1:tasks:task-1:2026-03-23T12:30:00.000Z:upsert',
            },
          ],
          nextCursor: {
            updatedAfter: '2026-03-23T12:30:00.000Z',
            lastSeenId: 'task-1',
            lastSeenIdempotencyKey:
              'device-1:tasks:task-1:2026-03-23T12:30:00.000Z:upsert',
          },
        });
        expect(new Date(serverTime).toISOString()).toBe(serverTime);
      });
  });

  it('refreshes device lastSeenAt and persists the effective cursor after a successful pull', async () => {
    const token = await jwksServer.createAccessToken({
      subject: 'managed-user-1',
    });

    await request(app.getHttpServer())
      .post('/api/sync/pull')
      .set('authorization', `Bearer ${token}`)
      .set('x-device-id', 'device-1')
      .send({
        cursor: {
          updatedAfter: '2026-03-23T12:00:00.000Z',
          lastSeenId: null,
          lastSeenIdempotencyKey: null,
        },
        limit: 50,
      })
      .expect(200)
      .expect((response: Response) => {
        const serverTime = new Date(readServerTime(response.body as unknown));

        expect(deviceUpdates).toEqual([
          {
            where: { id: 'device-1' },
            data: { lastSeenAt: serverTime },
          },
        ]);
        expect(syncCursorUpserts).toHaveLength(1);
        expect(syncCursorUpserts[0]).toMatchObject({
          where: {
            userId_deviceId_scope: {
              userId: 'server-user-1',
              deviceId: 'device-1',
              scope: 'DEFAULT',
            },
          },
          create: {
            userId: 'server-user-1',
            deviceId: 'device-1',
            scope: 'DEFAULT',
            lastSeenId: 'task-1',
            lastSeenIdempotencyKey:
              'device-1:tasks:task-1:2026-03-23T12:30:00.000Z:upsert',
          },
          update: {
            lastSeenId: 'task-1',
            lastSeenIdempotencyKey:
              'device-1:tasks:task-1:2026-03-23T12:30:00.000Z:upsert',
          },
        });
        expect(syncCursorUpserts[0]?.create).toEqual(
          expect.objectContaining({
            updatedAfter: new Date('2026-03-23T12:30:00.000Z'),
          }),
        );
        expect(syncCursorUpserts[0]?.update).toEqual(
          expect.objectContaining({
            updatedAfter: new Date('2026-03-23T12:30:00.000Z'),
          }),
        );
      });
  });

  it('persists the request cursor when a pull returns no new records', async () => {
    prismaHandlers.syncRecordFindMany = (): MockSyncRecord[] => [];

    const token = await jwksServer.createAccessToken({
      subject: 'managed-user-1',
    });

    await request(app.getHttpServer())
      .post('/api/sync/pull')
      .set('authorization', `Bearer ${token}`)
      .set('x-device-id', 'device-1')
      .send({
        cursor: {
          updatedAfter: '2026-03-23T12:00:00.000Z',
          lastSeenId: 'task-0',
          lastSeenIdempotencyKey:
            'device-1:tasks:task-0:2026-03-23T12:00:00.000Z:upsert',
        },
        limit: 50,
      })
      .expect(200)
      .expect((response: Response) => {
        const serverTime = new Date(readServerTime(response.body as unknown));

        expect(response.body).toMatchObject({
          records: [],
          nextCursor: null,
        });
        expect(deviceUpdates).toEqual([
          {
            where: { id: 'device-1' },
            data: { lastSeenAt: serverTime },
          },
        ]);
        expect(syncCursorUpserts).toHaveLength(1);
        expect(syncCursorUpserts[0]).toMatchObject({
          create: {
            userId: 'server-user-1',
            deviceId: 'device-1',
            scope: 'DEFAULT',
            lastSeenId: 'task-0',
            lastSeenIdempotencyKey:
              'device-1:tasks:task-0:2026-03-23T12:00:00.000Z:upsert',
          },
          update: {
            lastSeenId: 'task-0',
            lastSeenIdempotencyKey:
              'device-1:tasks:task-0:2026-03-23T12:00:00.000Z:upsert',
          },
        });
        expect(syncCursorUpserts[0]?.create).toEqual(
          expect.objectContaining({
            updatedAfter: new Date('2026-03-23T12:00:00.000Z'),
          }),
        );
        expect(syncCursorUpserts[0]?.update).toEqual(
          expect.objectContaining({
            updatedAfter: new Date('2026-03-23T12:00:00.000Z'),
          }),
        );
      });
  });

  it('continues pull pagination across records with the same updatedAt and recordId', async () => {
    const sharedUpdatedAt = new Date('2026-03-23T12:30:00.000Z');
    prismaHandlers.syncRecordFindMany = (
      args: SyncRecordFindManyArgs,
    ): MockSyncRecord[] =>
      paginateSyncRecords(
        [
          {
            domain: 'tasks',
            recordId: 'shared-id',
            operation: 'upsert',
            payload: { title: 'Task 1' },
            updatedAt: sharedUpdatedAt,
            deletedAt: null,
            deviceId: 'device-remote',
            idempotencyKey:
              'device-remote:tasks:shared-id:2026-03-23T12:30:00.000Z:upsert:a',
          },
          {
            domain: 'habits',
            recordId: 'shared-id',
            operation: 'upsert',
            payload: { title: 'Habit 1' },
            updatedAt: sharedUpdatedAt,
            deletedAt: null,
            deviceId: 'device-remote',
            idempotencyKey:
              'device-remote:habits:shared-id:2026-03-23T12:30:00.000Z:upsert:b',
          },
        ],
        args,
      );

    const token = await jwksServer.createAccessToken({
      subject: 'managed-user-1',
    });

    let nextCursor: {
      updatedAfter: string;
      lastSeenId: string | null;
      lastSeenIdempotencyKey: string | null;
    } | null = null;

    await request(app.getHttpServer())
      .post('/api/sync/pull')
      .set('authorization', `Bearer ${token}`)
      .set('x-device-id', 'device-1')
      .send({
        cursor: {
          updatedAfter: '2026-03-23T12:00:00.000Z',
          lastSeenId: null,
          lastSeenIdempotencyKey: null,
        },
        limit: 1,
      })
      .expect(200)
      .expect((response: Response) => {
        expect(response.body).toMatchObject({
          records: [
            {
              domain: 'habits',
              recordId: 'shared-id',
              operation: 'upsert',
              payload: { title: 'Habit 1' },
              updatedAt: '2026-03-23T12:30:00.000Z',
              deletedAt: null,
              deviceId: 'device-remote',
              idempotencyKey:
                'device-remote:habits:shared-id:2026-03-23T12:30:00.000Z:upsert:b',
            },
          ],
          nextCursor: {
            updatedAfter: '2026-03-23T12:30:00.000Z',
            lastSeenId: 'shared-id',
            lastSeenIdempotencyKey:
              'device-remote:habits:shared-id:2026-03-23T12:30:00.000Z:upsert:b',
          },
        });
        nextCursor = readNextCursor(response.body as unknown);
      });

    await request(app.getHttpServer())
      .post('/api/sync/pull')
      .set('authorization', `Bearer ${token}`)
      .set('x-device-id', 'device-1')
      .send({
        cursor: nextCursor,
        limit: 1,
      })
      .expect(200)
      .expect((response: Response) => {
        expect(response.body).toMatchObject({
          records: [
            {
              domain: 'tasks',
              recordId: 'shared-id',
              operation: 'upsert',
              payload: { title: 'Task 1' },
              updatedAt: '2026-03-23T12:30:00.000Z',
              deletedAt: null,
              deviceId: 'device-remote',
              idempotencyKey:
                'device-remote:tasks:shared-id:2026-03-23T12:30:00.000Z:upsert:a',
            },
          ],
          nextCursor: {
            updatedAfter: '2026-03-23T12:30:00.000Z',
            lastSeenId: 'shared-id',
            lastSeenIdempotencyKey:
              'device-remote:tasks:shared-id:2026-03-23T12:30:00.000Z:upsert:a',
          },
        });
      });
  });

  it('returns expanded-domain envelopes including tombstones', async () => {
    prismaHandlers.syncRecordFindMany = (
      args: SyncRecordFindManyArgs,
    ): MockSyncRecord[] =>
      paginateSyncRecords(
        [
          {
            domain: 'sleepRecords',
            recordId: 'sleep-1',
            operation: 'upsert',
            payload: { id: 'sleep-1' },
            updatedAt: new Date('2026-03-23T12:40:00.000Z'),
            deletedAt: null,
            deviceId: 'device-remote',
            idempotencyKey:
              'device-remote:sleepRecords:sleep-1:2026-03-23T12:40:00.000Z:upsert',
          },
          {
            domain: 'dietFavorites',
            recordId: 'favorite-1',
            operation: 'upsert',
            payload: { id: 'favorite-1', name: 'Chicken Rice' },
            updatedAt: new Date('2026-03-23T12:42:00.000Z'),
            deletedAt: null,
            deviceId: 'device-remote',
            idempotencyKey:
              'device-remote:dietFavorites:favorite-1:2026-03-23T12:42:00.000Z:upsert',
          },
          {
            domain: 'weeklyReviews',
            recordId: 'review-1',
            operation: 'delete',
            payload: null,
            updatedAt: new Date('2026-03-23T12:45:00.000Z'),
            deletedAt: new Date('2026-03-23T12:45:00.000Z'),
            deviceId: 'device-remote',
            idempotencyKey:
              'device-remote:weeklyReviews:review-1:2026-03-23T12:45:00.000Z:delete',
          },
        ],
        args,
      );

    const token = await jwksServer.createAccessToken({
      subject: 'managed-user-1',
    });

    await request(app.getHttpServer())
      .post('/api/sync/pull')
      .set('authorization', `Bearer ${token}`)
      .set('x-device-id', 'device-1')
      .send({
        cursor: null,
        limit: 50,
      })
      .expect(200)
      .expect((response: Response) => {
        expect(response.body).toMatchObject({
          records: [
            {
              domain: 'sleepRecords',
              recordId: 'sleep-1',
              operation: 'upsert',
              payload: { id: 'sleep-1' },
              updatedAt: '2026-03-23T12:40:00.000Z',
              deletedAt: null,
              deviceId: 'device-remote',
              idempotencyKey:
                'device-remote:sleepRecords:sleep-1:2026-03-23T12:40:00.000Z:upsert',
            },
            {
              domain: 'dietFavorites',
              recordId: 'favorite-1',
              operation: 'upsert',
              payload: { id: 'favorite-1', name: 'Chicken Rice' },
              updatedAt: '2026-03-23T12:42:00.000Z',
              deletedAt: null,
              deviceId: 'device-remote',
              idempotencyKey:
                'device-remote:dietFavorites:favorite-1:2026-03-23T12:42:00.000Z:upsert',
            },
            {
              domain: 'weeklyReviews',
              recordId: 'review-1',
              operation: 'delete',
              payload: null,
              updatedAt: '2026-03-23T12:45:00.000Z',
              deletedAt: '2026-03-23T12:45:00.000Z',
              deviceId: 'device-remote',
              idempotencyKey:
                'device-remote:weeklyReviews:review-1:2026-03-23T12:45:00.000Z:delete',
            },
          ],
          nextCursor: {
            updatedAfter: '2026-03-23T12:45:00.000Z',
            lastSeenId: 'review-1',
            lastSeenIdempotencyKey:
              'device-remote:weeklyReviews:review-1:2026-03-23T12:45:00.000Z:delete',
          },
        });
      });
  });

  it('rejects pull requests from an unregistered device header', async () => {
    prismaHandlers.deviceFindUnique = (): null => null;

    const token = await jwksServer.createAccessToken({
      subject: 'managed-user-1',
    });

    await request(app.getHttpServer())
      .post('/api/sync/pull')
      .set('authorization', `Bearer ${token}`)
      .set('x-device-id', 'device-1')
      .send({
        cursor: null,
        limit: 50,
      })
      .expect(409);
  });
});
