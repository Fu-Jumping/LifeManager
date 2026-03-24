import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { configureApp } from '../src/bootstrap';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/modules/database/prisma.service';
import { createJwksTestServer, type JwksTestServer } from './support/jwks-test-server';

describe('sync pull (e2e)', () => {
  let app: INestApplication<App>;
  let jwksServer: JwksTestServer;
  const originalEnv = process.env;

  const prismaHandlers = {
    userFindUnique: async () => ({
      id: 'server-user-1',
    }),
    deviceFindUnique: async () => ({
      id: 'device-1',
      userId: 'server-user-1',
    }),
    syncRecordFindMany: async () => [
      {
        domain: 'tasks',
        recordId: 'task-1',
        operation: 'upsert',
        payload: { title: 'Task 1' },
        updatedAt: new Date('2026-03-23T12:30:00.000Z'),
        deletedAt: null,
        deviceId: 'device-1',
        idempotencyKey:
          'device-1:tasks:task-1:2026-03-23T12:30:00.000Z:upsert',
      },
    ],
  };

  beforeAll(async () => {
    jwksServer = await createJwksTestServer();
  });

  beforeEach(async () => {
    prismaHandlers.userFindUnique = async () => ({
      id: 'server-user-1',
    });
    prismaHandlers.deviceFindUnique = async () => ({
      id: 'device-1',
      userId: 'server-user-1',
    });
    prismaHandlers.syncRecordFindMany = async () => [
      {
        domain: 'tasks',
        recordId: 'task-1',
        operation: 'upsert',
        payload: { title: 'Task 1' },
        updatedAt: new Date('2026-03-23T12:30:00.000Z'),
        deletedAt: null,
        deviceId: 'device-1',
        idempotencyKey:
          'device-1:tasks:task-1:2026-03-23T12:30:00.000Z:upsert',
      },
    ];

    process.env = {
      ...originalEnv,
      HOST: '0.0.0.0',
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
            findUnique: prismaHandlers.userFindUnique,
          },
          device: {
            findUnique: prismaHandlers.deviceFindUnique,
          },
          syncRecord: {
            findMany: prismaHandlers.syncRecordFindMany,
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

    const response = await request(app.getHttpServer())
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
      .expect(200);

    expect(response.body).toEqual({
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
      serverTime: expect.any(String),
    });
  });

  it('rejects pull requests from an unregistered device header', async () => {
    prismaHandlers.deviceFindUnique = async () => null;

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
