import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { configureApp } from '../src/bootstrap';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/modules/database/prisma.service';
import { createJwksTestServer, type JwksTestServer } from './support/jwks-test-server';

describe('device registration (e2e)', () => {
  let app: INestApplication<App>;
  let jwksServer: JwksTestServer;
  const originalEnv = process.env;

  const prismaHandlers = {
    userUpsert: async () => ({
      id: 'server-user-1',
    }),
    deviceFindUnique: async () => null as null | { userId: string },
    deviceUpsert: async () => ({
      id: 'device-1',
      userId: 'server-user-1',
      platform: 'desktop',
      appVersion: '1.0.0',
      registeredAt: new Date('2026-03-23T12:00:00.000Z'),
      lastSeenAt: new Date('2026-03-23T12:00:00.000Z'),
    }),
  };

  beforeAll(async () => {
    jwksServer = await createJwksTestServer();
  });

  beforeEach(async () => {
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
            upsert: prismaHandlers.userUpsert,
          },
          device: {
            findUnique: prismaHandlers.deviceFindUnique,
            upsert: prismaHandlers.deviceUpsert,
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
    prismaHandlers.deviceFindUnique = async () => ({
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
});
