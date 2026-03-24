import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { configureApp } from '../src/bootstrap';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/modules/database/prisma.service';
import { createJwksTestServer, type JwksTestServer } from './support/jwks-test-server';

describe('sync push (e2e)', () => {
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
    syncRecordCreateMany: async () => ({
      count: 1,
    }),
    deviceUpdate: async () => ({
      id: 'device-1',
    }),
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
    prismaHandlers.syncRecordCreateMany = async () => ({
      count: 1,
    });
    prismaHandlers.deviceUpdate = async () => ({
      id: 'device-1',
    });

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
            update: prismaHandlers.deviceUpdate,
          },
          syncRecord: {
            createMany: prismaHandlers.syncRecordCreateMany,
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

  it('persists validated sync envelopes for a registered device', async () => {
    const token = await jwksServer.createAccessToken({
      subject: 'managed-user-1',
    });

    const response = await request(app.getHttpServer())
      .post('/api/sync/push')
      .set('authorization', `Bearer ${token}`)
      .send({
        records: [
          {
            domain: 'tasks',
            recordId: 'task-1',
            operation: 'upsert',
            payload: { title: 'Task 1' },
            updatedAt: '2026-03-23T12:30:00.000Z',
            deviceId: 'device-1',
            idempotencyKey:
              'device-1:tasks:task-1:2026-03-23T12:30:00.000Z:upsert',
          },
          {
            domain: 'journals',
            recordId: '2026-03-23',
            operation: 'upsert',
            payload: { date: '2026-03-23' },
            updatedAt: '2026-03-23T12:31:00.000Z',
            deviceId: 'device-1',
            idempotencyKey:
              'device-1:journals:2026-03-23:2026-03-23T12:31:00.000Z:upsert',
          },
        ],
      })
      .expect(201);

    expect(response.body).toEqual({
      acceptedCount: 1,
      serverTime: expect.any(String),
    });
  });

  it('rejects push requests from an unregistered device', async () => {
    prismaHandlers.deviceFindUnique = async () => null;

    const token = await jwksServer.createAccessToken({
      subject: 'managed-user-1',
    });

    await request(app.getHttpServer())
      .post('/api/sync/push')
      .set('authorization', `Bearer ${token}`)
      .send({
        records: [
          {
            domain: 'tasks',
            recordId: 'task-1',
            operation: 'upsert',
            payload: { title: 'Task 1' },
            updatedAt: '2026-03-23T12:30:00.000Z',
            deviceId: 'device-1',
            idempotencyKey:
              'device-1:tasks:task-1:2026-03-23T12:30:00.000Z:upsert',
          },
        ],
      })
      .expect(409);
  });
});
