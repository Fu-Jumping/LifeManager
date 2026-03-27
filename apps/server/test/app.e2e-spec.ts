import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { App } from 'supertest/types';
import { configureApp } from '../src/bootstrap';
import { AppModule } from '../src/app.module';

const readHealthTime = (body: unknown): string => {
  if (
    typeof body !== 'object' ||
    body === null ||
    typeof (body as { time?: unknown }).time !== 'string'
  ) {
    throw new Error('Expected health response to include a string time field');
  }

  return (body as { time: string }).time;
};

describe('health endpoint (e2e)', () => {
  let app: INestApplication<App>;
  const originalEnv = process.env;

  beforeEach(async () => {
    process.env = {
      ...originalEnv,
      HOST: '0.0.0.0',
      PORT: '3100',
      DATABASE_URL:
        'postgresql://lifemanager:secret@127.0.0.1:5432/lifemanager',
      AUTH_ISSUER: 'https://auth.example.com/',
      AUTH_AUDIENCE: 'lifemanager-api',
      AUTH_JWKS_URL: 'https://auth.example.com/.well-known/jwks.json',
    };

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    process.env = originalEnv;
  });

  it('exposes service, module, http, database, and auth shell state', async () => {
    await request(app.getHttpServer())
      .get('/api/health')
      .expect(200)
      .expect((response: Response) => {
        const time = readHealthTime(response.body as unknown);

        expect(response.body).toMatchObject({
          status: 'ok',
          service: 'lifemanager-sync-server',
          modules: ['auth', 'devices', 'sync'],
          http: {
            host: '0.0.0.0',
            port: 3100,
            prefix: 'api',
          },
          database: {
            kind: 'postgres',
            configured: true,
          },
          auth: {
            issuerConfigured: true,
            audienceConfigured: true,
            jwksUrlConfigured: true,
          },
        });
        expect(new Date(time).toISOString()).toBe(time);
      });
  });
});
