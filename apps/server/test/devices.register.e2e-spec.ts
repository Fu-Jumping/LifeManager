import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { configureApp } from '../src/bootstrap';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/modules/database/prisma.service';
import {
  createJwksTestServer,
  type JwksTestServer,
} from './support/jwks-test-server';

type DeleteManyInput = {
  where: {
    userId: string;
    id: string;
  };
};

describe('device registration (e2e)', () => {
  let app: INestApplication<App>;
  let jwksServer: JwksTestServer;
  const originalEnv = process.env;

  const prismaHandlers = {
    userUpsert: () => ({
      id: 'server-user-1',
    }),
    userFindUnique: () => ({
      id: 'server-user-1',
    }),
    deviceFindUnique: () => null as null | { userId: string },
    deviceFindMany: () => [
      {
        id: 'device-2',
        platform: 'desktop',
        appVersion: '2.2.0',
        registeredAt: new Date('2026-03-24T08:00:00.000Z'),
        lastSeenAt: new Date('2026-03-24T09:00:00.000Z'),
        syncCursors: [
          {
            updatedAfter: new Date('2026-03-24T09:30:00.000Z'),
            lastSeenId: 'task-9',
            lastSeenIdempotencyKey:
              'device-2:tasks:task-9:2026-03-24T09:30:00.000Z:upsert',
            updatedAt: new Date('2026-03-24T09:31:00.000Z'),
          },
        ],
      },
      {
        id: 'device-1',
        platform: 'desktop',
        appVersion: '1.0.0',
        registeredAt: new Date('2026-03-23T12:00:00.000Z'),
        lastSeenAt: new Date('2026-03-23T12:05:00.000Z'),
        syncCursors: [],
      },
    ],
    deviceUpsert: () => ({
      id: 'device-1',
      userId: 'server-user-1',
      platform: 'desktop',
      appVersion: '1.0.0',
      registeredAt: new Date('2026-03-23T12:00:00.000Z'),
      lastSeenAt: new Date('2026-03-23T12:00:00.000Z'),
    }),
    deviceDeleteMany: (input: DeleteManyInput) => {
      void input;

      return {
        count: 1,
      };
    },
  };

  beforeAll(async () => {
    jwksServer = await createJwksTestServer();
  });

  beforeEach(async () => {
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

    const prismaMock = {
      $transaction: async <T>(
        callback: (tx: {
          user: {
            upsert: typeof prismaHandlers.userUpsert;
            findUnique: typeof prismaHandlers.userFindUnique;
          };
          device: {
            findUnique: typeof prismaHandlers.deviceFindUnique;
            findMany: typeof prismaHandlers.deviceFindMany;
            upsert: typeof prismaHandlers.deviceUpsert;
            deleteMany: typeof prismaHandlers.deviceDeleteMany;
          };
        }) => Promise<T>,
      ) =>
        callback({
          user: {
            upsert: prismaHandlers.userUpsert,
            findUnique: prismaHandlers.userFindUnique,
          },
          device: {
            findUnique: prismaHandlers.deviceFindUnique,
            findMany: prismaHandlers.deviceFindMany,
            upsert: prismaHandlers.deviceUpsert,
            deleteMany: prismaHandlers.deviceDeleteMany,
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

  it('registers a device for the authenticated user', async () => {
    const token = await jwksServer.createAccessToken({
      subject: 'managed-user-1',
    });

    const response = await request(app.getHttpServer())
      .post('/api/devices/register')
      .set('authorization', `Bearer ${token}`)
      .send({
        deviceId: 'device-1',
        platform: 'desktop',
        appVersion: '1.0.0',
      })
      .expect(201);

    expect(response.body).toEqual({
      userId: 'server-user-1',
      deviceId: 'device-1',
      platform: 'desktop',
      appVersion: '1.0.0',
      registeredAt: '2026-03-23T12:00:00.000Z',
      lastSeenAt: '2026-03-23T12:00:00.000Z',
    });
  });

  it('rejects a device already bound to another user', async () => {
    prismaHandlers.deviceFindUnique = () => ({
      userId: 'another-user',
    });

    const token = await jwksServer.createAccessToken({
      subject: 'managed-user-1',
    });

    await request(app.getHttpServer())
      .post('/api/devices/register')
      .set('authorization', `Bearer ${token}`)
      .send({
        deviceId: 'device-1',
        platform: 'desktop',
        appVersion: '1.0.0',
      })
      .expect(409);
  });

  it('lists registered devices with their latest persisted sync cursor', async () => {
    const token = await jwksServer.createAccessToken({
      subject: 'managed-user-1',
    });

    const response = await request(app.getHttpServer())
      .get('/api/devices')
      .set('authorization', `Bearer ${token}`)
      .expect(200);

    expect(response.body).toEqual([
      {
        deviceId: 'device-2',
        platform: 'desktop',
        appVersion: '2.2.0',
        registeredAt: '2026-03-24T08:00:00.000Z',
        lastSeenAt: '2026-03-24T09:00:00.000Z',
        syncCursor: {
          updatedAfter: '2026-03-24T09:30:00.000Z',
          lastSeenId: 'task-9',
          lastSeenIdempotencyKey:
            'device-2:tasks:task-9:2026-03-24T09:30:00.000Z:upsert',
          recordedAt: '2026-03-24T09:31:00.000Z',
        },
      },
      {
        deviceId: 'device-1',
        platform: 'desktop',
        appVersion: '1.0.0',
        registeredAt: '2026-03-23T12:00:00.000Z',
        lastSeenAt: '2026-03-23T12:05:00.000Z',
        syncCursor: null,
      },
    ]);
  });

  it('removes a registered device for the authenticated user', async () => {
    let deletedWhere: Record<string, unknown> | null = null;
    prismaHandlers.deviceDeleteMany = (input: DeleteManyInput) => {
      deletedWhere = input.where;
      return {
        count: 1,
      };
    };

    const token = await jwksServer.createAccessToken({
      subject: 'managed-user-1',
    });

    await request(app.getHttpServer())
      .delete('/api/devices/device-2')
      .set('authorization', `Bearer ${token}`)
      .set('x-device-id', 'device-1')
      .expect(204);

    expect(deletedWhere).toEqual({
      userId: 'server-user-1',
      id: 'device-2',
    });
  });

  it('rejects deleting the same device that is issuing the request', async () => {
    const token = await jwksServer.createAccessToken({
      subject: 'managed-user-1',
    });

    await request(app.getHttpServer())
      .delete('/api/devices/device-1')
      .set('authorization', `Bearer ${token}`)
      .set('x-device-id', 'device-1')
      .expect(409);
  });
});
