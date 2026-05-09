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

type MockUser = {
  id: string;
};

type MockDevice = {
  id: string;
  userId: string;
};

type PersistedSyncRecord = {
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

type DeviceUpdateArgs = {
  where: {
    id: string;
  };
  data: {
    lastSeenAt: Date;
  };
};

type SyncRecordCreateManyArgs = {
  data: PersistedSyncRecord[];
  skipDuplicates?: boolean;
};

type PrismaTransactionMock = {
  user: {
    findUnique: () => MockUser | null;
  };
  device: {
    findUnique: () => MockDevice | null;
    update: (args: DeviceUpdateArgs) => { id: string };
  };
  syncRecord: {
    createMany: (args: SyncRecordCreateManyArgs) => { count: number };
  };
};

const createTaskEnvelope = (idempotencyKey?: string) => ({
  domain: 'tasks',
  recordId: 'task-1',
  operation: 'upsert',
  payload: { title: 'Task 1' },
  updatedAt: '2026-03-23T12:30:00.000Z',
  deviceId: 'device-1',
  idempotencyKey:
    idempotencyKey ?? 'device-1:tasks:task-1:2026-03-23T12:30:00.000Z:upsert',
});

const createJournalEnvelope = (idempotencyKey?: string) => ({
  domain: 'journals',
  recordId: '2026-03-23',
  operation: 'upsert',
  payload: { date: '2026-03-23' },
  updatedAt: '2026-03-23T12:31:00.000Z',
  deviceId: 'device-1',
  idempotencyKey:
    idempotencyKey ??
    'device-1:journals:2026-03-23:2026-03-23T12:31:00.000Z:upsert',
});

const createWeeklyReviewDeleteEnvelope = (idempotencyKey?: string) => ({
  domain: 'weeklyReviews',
  recordId: 'review-1',
  operation: 'delete',
  payload: null,
  updatedAt: '2026-03-23T12:32:00.000Z',
  deviceId: 'device-1',
  idempotencyKey:
    idempotencyKey ??
    'device-1:weeklyReviews:review-1:2026-03-23T12:32:00.000Z:delete',
});

const createDietFavoriteEnvelope = (idempotencyKey?: string) => ({
  domain: 'dietFavorites',
  recordId: 'favorite-1',
  operation: 'upsert',
  payload: { id: 'favorite-1', name: 'Chicken Rice' },
  updatedAt: '2026-03-23T12:31:30.000Z',
  deviceId: 'device-1',
  idempotencyKey:
    idempotencyKey ??
    'device-1:dietFavorites:favorite-1:2026-03-23T12:31:30.000Z:upsert',
});

const readServerTime = (body: unknown): string => {
  if (
    typeof body !== 'object' ||
    body === null ||
    typeof (body as { serverTime?: unknown }).serverTime !== 'string'
  ) {
    throw new Error(
      'Expected sync push response to include a string serverTime',
    );
  }

  return (body as { serverTime: string }).serverTime;
};

describe('sync push (e2e)', () => {
  let app: INestApplication<App>;
  let jwksServer: JwksTestServer;
  const originalEnv = process.env;
  let persistedSyncRecords: PersistedSyncRecord[];
  let deviceUpdates: DeviceUpdateArgs[];

  const prismaHandlers = {
    userFindUnique: (): MockUser => ({
      id: 'server-user-1',
    }),
    deviceFindUnique: (): MockDevice => ({
      id: 'device-1',
      userId: 'server-user-1',
    }),
    syncRecordCreateMany: ({
      data,
      skipDuplicates,
    }: SyncRecordCreateManyArgs): { count: number } => {
      let count = 0;

      for (const record of data) {
        const duplicated =
          skipDuplicates &&
          persistedSyncRecords.some(
            (item) =>
              item.userId === record.userId &&
              item.idempotencyKey === record.idempotencyKey,
          );

        if (duplicated) {
          continue;
        }

        persistedSyncRecords.push({
          ...record,
          updatedAt: new Date(record.updatedAt),
          deletedAt: record.deletedAt ? new Date(record.deletedAt) : null,
          createdAt: new Date(record.createdAt),
        });
        count += 1;
      }

      return { count };
    },
    deviceUpdate: ({ where, data }: DeviceUpdateArgs): { id: string } => {
      deviceUpdates.push({
        where,
        data: {
          lastSeenAt: new Date(data.lastSeenAt),
        },
      });
      return {
        id: where.id,
      };
    },
  };

  beforeAll(async () => {
    jwksServer = await createJwksTestServer();
  });

  beforeEach(async () => {
    persistedSyncRecords = [];
    deviceUpdates = [];
    prismaHandlers.userFindUnique = (): MockUser => ({
      id: 'server-user-1',
    });
    prismaHandlers.deviceFindUnique = (): MockDevice => ({
      id: 'device-1',
      userId: 'server-user-1',
    });
    prismaHandlers.syncRecordCreateMany = ({
      data,
      skipDuplicates,
    }: SyncRecordCreateManyArgs): { count: number } => {
      let count = 0;

      for (const record of data) {
        const duplicated =
          skipDuplicates &&
          persistedSyncRecords.some(
            (item) =>
              item.userId === record.userId &&
              item.idempotencyKey === record.idempotencyKey,
          );

        if (duplicated) {
          continue;
        }

        persistedSyncRecords.push({
          ...record,
          updatedAt: new Date(record.updatedAt),
          deletedAt: record.deletedAt ? new Date(record.deletedAt) : null,
          createdAt: new Date(record.createdAt),
        });
        count += 1;
      }

      return { count };
    };
    prismaHandlers.deviceUpdate = ({
      where,
      data,
    }: DeviceUpdateArgs): { id: string } => {
      deviceUpdates.push({
        where,
        data: {
          lastSeenAt: new Date(data.lastSeenAt),
        },
      });
      return {
        id: where.id,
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
            createMany: prismaHandlers.syncRecordCreateMany,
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
    app.useLogger(false);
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

  it('persists validated sync envelopes for a registered device', async () => {
    const token = await jwksServer.createAccessToken({
      subject: 'managed-user-1',
    });

    await request(app.getHttpServer())
      .post('/api/sync/push')
      .set('authorization', `Bearer ${token}`)
      .send({
        records: [createTaskEnvelope(), createJournalEnvelope()],
      })
      .expect(201)
      .expect((response: Response) => {
        const serverTime = readServerTime(response.body as unknown);

        expect(response.body).toMatchObject({
          acceptedCount: 2,
        });
        expect(deviceUpdates).toEqual([
          {
            where: { id: 'device-1' },
            data: {
              lastSeenAt: new Date(serverTime),
            },
          },
        ]);
        expect(new Date(serverTime).toISOString()).toBe(serverTime);
      });

    expect(persistedSyncRecords).toHaveLength(2);
    expect(
      persistedSyncRecords.map(
        (record) =>
          `${record.domain}:${record.recordId}:${record.idempotencyKey}`,
      ),
    ).toEqual([
      'TASKS:task-1:device-1:tasks:task-1:2026-03-23T12:30:00.000Z:upsert',
      'JOURNALS:2026-03-23:device-1:journals:2026-03-23:2026-03-23T12:31:00.000Z:upsert',
    ]);
  });

  it('deduplicates repeated idempotency keys within a request and across request replays', async () => {
    const token = await jwksServer.createAccessToken({
      subject: 'managed-user-1',
    });

    const duplicateIdempotencyKey =
      'device-1:tasks:task-1:2026-03-23T12:30:00.000Z:upsert';
    const requestBody = {
      records: [
        createTaskEnvelope(duplicateIdempotencyKey),
        createJournalEnvelope(duplicateIdempotencyKey),
      ],
    };

    await request(app.getHttpServer())
      .post('/api/sync/push')
      .set('authorization', `Bearer ${token}`)
      .send(requestBody)
      .expect(201)
      .expect((response: Response) => {
        expect(response.body).toMatchObject({
          acceptedCount: 1,
        });
        expect(
          new Date(readServerTime(response.body as unknown)).toISOString(),
        ).toBe(readServerTime(response.body as unknown));
      });

    await request(app.getHttpServer())
      .post('/api/sync/push')
      .set('authorization', `Bearer ${token}`)
      .send(requestBody)
      .expect(201)
      .expect((response: Response) => {
        expect(response.body).toMatchObject({
          acceptedCount: 0,
        });
        expect(
          new Date(readServerTime(response.body as unknown)).toISOString(),
        ).toBe(readServerTime(response.body as unknown));
      });

    expect(persistedSyncRecords).toHaveLength(1);
    expect(persistedSyncRecords[0]?.idempotencyKey).toBe(
      duplicateIdempotencyKey,
    );
    expect(deviceUpdates).toHaveLength(2);
  });

  it('accepts expanded-domain tombstones and keeps idempotent replay semantics', async () => {
    const token = await jwksServer.createAccessToken({
      subject: 'managed-user-1',
    });

    const tombstoneIdempotencyKey =
      'device-1:weeklyReviews:review-1:2026-03-23T12:32:00.000Z:delete';
    const requestBody = {
      records: [createWeeklyReviewDeleteEnvelope(tombstoneIdempotencyKey)],
    };

    await request(app.getHttpServer())
      .post('/api/sync/push')
      .set('authorization', `Bearer ${token}`)
      .send(requestBody)
      .expect(201)
      .expect((response: Response) => {
        expect(response.body).toMatchObject({
          acceptedCount: 1,
        });
        expect(
          new Date(readServerTime(response.body as unknown)).toISOString(),
        ).toBe(readServerTime(response.body as unknown));
      });

    await request(app.getHttpServer())
      .post('/api/sync/push')
      .set('authorization', `Bearer ${token}`)
      .send(requestBody)
      .expect(201)
      .expect((response: Response) => {
        expect(response.body).toMatchObject({
          acceptedCount: 0,
        });
      });

    expect(persistedSyncRecords).toHaveLength(1);
    expect(persistedSyncRecords[0]).toMatchObject({
      domain: 'WEEKLY_REVIEWS',
      recordId: 'review-1',
      operation: 'DELETE',
      deletedAt: new Date('2026-03-23T12:32:00.000Z'),
      idempotencyKey: tombstoneIdempotencyKey,
    });
    expect(deviceUpdates).toHaveLength(2);
  });

  it('accepts dietFavorites envelopes as a formal sync domain', async () => {
    const token = await jwksServer.createAccessToken({
      subject: 'managed-user-1',
    });

    await request(app.getHttpServer())
      .post('/api/sync/push')
      .set('authorization', `Bearer ${token}`)
      .send({
        records: [createDietFavoriteEnvelope()],
      })
      .expect(201)
      .expect((response: Response) => {
        expect(response.body).toMatchObject({
          acceptedCount: 1,
        });
      });

    expect(persistedSyncRecords).toHaveLength(1);
    expect(persistedSyncRecords[0]).toMatchObject({
      domain: 'DIET_FAVORITES',
      recordId: 'favorite-1',
      operation: 'UPSERT',
      payload: { id: 'favorite-1', name: 'Chicken Rice' },
    });
  });

  it('does not refresh device lastSeenAt when sync record persistence fails inside the transaction', async () => {
    prismaHandlers.syncRecordCreateMany = (): { count: number } => {
      throw new Error('createMany failed');
    };

    const token = await jwksServer.createAccessToken({
      subject: 'managed-user-1',
    });

    await request(app.getHttpServer())
      .post('/api/sync/push')
      .set('authorization', `Bearer ${token}`)
      .send({
        records: [createTaskEnvelope()],
      })
      .expect(500);

    expect(persistedSyncRecords).toEqual([]);
    expect(deviceUpdates).toEqual([]);
  });

  it('rejects push requests from an unregistered device', async () => {
    prismaHandlers.deviceFindUnique = (): null => null;

    const token = await jwksServer.createAccessToken({
      subject: 'managed-user-1',
    });

    await request(app.getHttpServer())
      .post('/api/sync/push')
      .set('authorization', `Bearer ${token}`)
      .send({
        records: [createTaskEnvelope()],
      })
      .expect(409);
  });
});
