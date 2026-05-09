import {
  SyncCursorScope,
  SyncDomain as PrismaSyncDomain,
  SyncRecordOperation as PrismaSyncRecordOperation,
} from '@prisma/client';
import type { AuthContext } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import type { SyncPullRequestDto } from './dto/sync-record-envelope.dto';
import { SyncPullService } from './sync-pull.service';

type SyncRecordRow = {
  domain: PrismaSyncDomain;
  recordId: string;
  operation: PrismaSyncRecordOperation;
  payload: unknown;
  updatedAt: Date;
  deletedAt: Date | null;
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
  orderBy: Array<{
    updatedAt?: 'asc';
    recordId?: 'asc';
    idempotencyKey?: 'asc';
  }>;
  take: number;
  select: {
    domain: true;
    recordId: true;
    operation: true;
    payload: true;
    updatedAt: true;
    deletedAt: true;
    deviceId: true;
    idempotencyKey: true;
  };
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
      scope: SyncCursorScope;
    };
  };
  create: {
    userId: string;
    deviceId: string;
    scope: SyncCursorScope;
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
    findUnique: () => Promise<{ id: string } | null>;
  };
  device: {
    findUnique: () => Promise<{ id: string } | null>;
    update: (args: DeviceUpdateArgs) => Promise<{ id: string }>;
  };
  syncRecord: {
    findMany: (args: SyncRecordFindManyArgs) => Promise<SyncRecordRow[]>;
  };
  syncCursor: {
    upsert: (args: SyncCursorUpsertArgs) => Promise<{ id: string }>;
  };
};

const authContext: AuthContext = {
  issuer: 'https://auth.example.com/',
  subject: 'managed-user-1',
  audience: 'lifemanager-api',
  scope: ['sync'],
  token: 'test-token',
};

const createHarness = (records: SyncRecordRow[]) => {
  let findManyArgs: SyncRecordFindManyArgs | null = null;
  let deviceUpdateArgs: DeviceUpdateArgs | null = null;
  let syncCursorUpsertArgs: SyncCursorUpsertArgs | null = null;

  const prisma: Pick<PrismaService, '$transaction'> = {
    $transaction: <T>(callback: (tx: PrismaTransactionMock) => Promise<T>) =>
      callback({
        user: {
          findUnique: () => Promise.resolve({ id: 'server-user-1' }),
        },
        device: {
          findUnique: () => Promise.resolve({ id: 'device-1' }),
          update: (args: DeviceUpdateArgs) => {
            deviceUpdateArgs = args;
            return Promise.resolve({ id: args.where.id });
          },
        },
        syncRecord: {
          findMany: (args: SyncRecordFindManyArgs) => {
            findManyArgs = args;
            return Promise.resolve(records);
          },
        },
        syncCursor: {
          upsert: (args: SyncCursorUpsertArgs) => {
            syncCursorUpsertArgs = args;
            return Promise.resolve({ id: 'cursor-1' });
          },
        },
      }),
  };

  return {
    service: new SyncPullService(prisma as unknown as PrismaService),
    readFindManyArgs: () => findManyArgs,
    readDeviceUpdateArgs: () => deviceUpdateArgs,
    readSyncCursorUpsertArgs: () => syncCursorUpsertArgs,
  };
};

describe('SyncPullService', () => {
  it('builds the pull query with the idempotency tie-breaker and persists the requested cursor on an empty page', async () => {
    const harness = createHarness([]);
    const input: SyncPullRequestDto = {
      cursor: {
        updatedAfter: '2026-03-23T12:00:00.000Z',
        lastSeenId: 'shared-id',
        lastSeenIdempotencyKey:
          'device-1:tasks:shared-id:2026-03-23T12:00:00.000Z:upsert',
      },
      limit: 1,
    };

    const result = await harness.service.pull(authContext, ' device-1 ', input);

    expect(result.records).toEqual([]);
    expect(result.nextCursor).toBeNull();
    expect(new Date(result.serverTime).toISOString()).toBe(result.serverTime);
    expect(harness.readFindManyArgs()).toEqual({
      where: {
        userId: 'server-user-1',
        OR: [
          {
            updatedAt: {
              gt: new Date('2026-03-23T12:00:00.000Z'),
            },
          },
          {
            updatedAt: new Date('2026-03-23T12:00:00.000Z'),
            recordId: {
              gt: 'shared-id',
            },
          },
          {
            updatedAt: new Date('2026-03-23T12:00:00.000Z'),
            recordId: 'shared-id',
            idempotencyKey: {
              gt: 'device-1:tasks:shared-id:2026-03-23T12:00:00.000Z:upsert',
            },
          },
        ],
      },
      orderBy: [
        { updatedAt: 'asc' },
        { recordId: 'asc' },
        { idempotencyKey: 'asc' },
      ],
      take: 1,
      select: {
        domain: true,
        recordId: true,
        operation: true,
        payload: true,
        updatedAt: true,
        deletedAt: true,
        deviceId: true,
        idempotencyKey: true,
      },
    });
    expect(harness.readSyncCursorUpsertArgs()).toEqual({
      where: {
        userId_deviceId_scope: {
          userId: 'server-user-1',
          deviceId: 'device-1',
          scope: SyncCursorScope.DEFAULT,
        },
      },
      create: {
        userId: 'server-user-1',
        deviceId: 'device-1',
        scope: SyncCursorScope.DEFAULT,
        updatedAfter: new Date('2026-03-23T12:00:00.000Z'),
        lastSeenId: 'shared-id',
        lastSeenIdempotencyKey:
          'device-1:tasks:shared-id:2026-03-23T12:00:00.000Z:upsert',
      },
      update: {
        updatedAfter: new Date('2026-03-23T12:00:00.000Z'),
        lastSeenId: 'shared-id',
        lastSeenIdempotencyKey:
          'device-1:tasks:shared-id:2026-03-23T12:00:00.000Z:upsert',
      },
    });
    expect(harness.readDeviceUpdateArgs()?.where).toEqual({
      id: 'device-1',
    });
    expect(harness.readDeviceUpdateArgs()?.data.lastSeenAt.toISOString()).toBe(
      result.serverTime,
    );
  });

  it('uses the last record idempotency key as the stable nextCursor tie-breaker', async () => {
    const sharedUpdatedAt = new Date('2026-03-23T12:30:00.000Z');
    const harness = createHarness([
      {
        domain: PrismaSyncDomain.TASKS,
        recordId: 'shared-id',
        operation: PrismaSyncRecordOperation.UPSERT,
        payload: { title: 'Task 1' },
        updatedAt: sharedUpdatedAt,
        deletedAt: null,
        deviceId: 'device-remote',
        idempotencyKey:
          'device-remote:tasks:shared-id:2026-03-23T12:30:00.000Z:upsert:a',
      },
      {
        domain: PrismaSyncDomain.HABITS,
        recordId: 'shared-id',
        operation: PrismaSyncRecordOperation.UPSERT,
        payload: { title: 'Habit 1' },
        updatedAt: sharedUpdatedAt,
        deletedAt: null,
        deviceId: 'device-remote',
        idempotencyKey:
          'device-remote:habits:shared-id:2026-03-23T12:30:00.000Z:upsert:b',
      },
    ]);

    const result = await harness.service.pull(authContext, 'device-1', {
      cursor: null,
      limit: 2,
    });

    expect(result.records).toEqual([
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
    ]);
    expect(result.nextCursor).toEqual({
      updatedAfter: '2026-03-23T12:30:00.000Z',
      lastSeenId: 'shared-id',
      lastSeenIdempotencyKey:
        'device-remote:habits:shared-id:2026-03-23T12:30:00.000Z:upsert:b',
    });
    expect(
      harness.readSyncCursorUpsertArgs()?.update.lastSeenIdempotencyKey,
    ).toBe('device-remote:habits:shared-id:2026-03-23T12:30:00.000Z:upsert:b');
  });

  it('maps expanded sync domains and keeps delete tombstones in pull envelopes', async () => {
    const harness = createHarness([
      {
        domain: 'sleepRecords' as unknown as PrismaSyncDomain,
        recordId: 'sleep-1',
        operation: PrismaSyncRecordOperation.UPSERT,
        payload: { id: 'sleep-1' },
        updatedAt: new Date('2026-03-23T12:40:00.000Z'),
        deletedAt: null,
        deviceId: 'device-remote',
        idempotencyKey:
          'device-remote:sleepRecords:sleep-1:2026-03-23T12:40:00.000Z:upsert',
      },
      {
        domain: 'dietFavorites' as unknown as PrismaSyncDomain,
        recordId: 'favorite-1',
        operation: PrismaSyncRecordOperation.UPSERT,
        payload: { id: 'favorite-1', name: 'Chicken Rice' },
        updatedAt: new Date('2026-03-23T12:42:00.000Z'),
        deletedAt: null,
        deviceId: 'device-remote',
        idempotencyKey:
          'device-remote:dietFavorites:favorite-1:2026-03-23T12:42:00.000Z:upsert',
      },
      {
        domain: 'weeklyReviews' as unknown as PrismaSyncDomain,
        recordId: 'review-1',
        operation: PrismaSyncRecordOperation.DELETE,
        payload: null,
        updatedAt: new Date('2026-03-23T12:45:00.000Z'),
        deletedAt: new Date('2026-03-23T12:45:00.000Z'),
        deviceId: 'device-remote',
        idempotencyKey:
          'device-remote:weeklyReviews:review-1:2026-03-23T12:45:00.000Z:delete',
      },
    ]);

    const result = await harness.service.pull(authContext, 'device-1', {
      cursor: null,
      limit: 10,
    });

    expect(result.records).toEqual([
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
    ]);
  });
});
