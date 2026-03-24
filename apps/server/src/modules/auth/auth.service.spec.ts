import { UnauthorizedException } from '@nestjs/common';
import { ManagedAuthService } from './auth.service';
import { createJwksTestServer, type JwksTestServer } from '../../../test/support/jwks-test-server';

describe('ManagedAuthService', () => {
  let jwksServer: JwksTestServer;

  beforeAll(async () => {
    jwksServer = await createJwksTestServer();
  });

  afterAll(async () => {
    await jwksServer.close();
  });

  it('validates a bearer token against issuer, audience, and jwks', async () => {
    const service = new ManagedAuthService({
      nodeEnv: 'test',
      http: {
        host: '127.0.0.1',
        port: 3001,
        prefix: 'api',
      },
      database: {
        kind: 'postgres',
        url: null,
      },
      auth: {
        issuer: jwksServer.issuer,
        audience: jwksServer.audience,
        jwksUrl: jwksServer.jwksUrl,
      },
    });

    const token = await jwksServer.createAccessToken({
      subject: 'managed-user-1',
      scope: 'sync:write profile:read',
    });

    await expect(service.validateAccessToken(token)).resolves.toEqual({
      issuer: jwksServer.issuer,
      subject: 'managed-user-1',
      audience: jwksServer.audience,
      scope: ['sync:write', 'profile:read'],
      token,
    });
  });

  it('rejects tokens with the wrong audience', async () => {
    const service = new ManagedAuthService({
      nodeEnv: 'test',
      http: {
        host: '127.0.0.1',
        port: 3001,
        prefix: 'api',
      },
      database: {
        kind: 'postgres',
        url: null,
      },
      auth: {
        issuer: jwksServer.issuer,
        audience: jwksServer.audience,
        jwksUrl: jwksServer.jwksUrl,
      },
    });

    const token = await jwksServer.createAccessToken({
      audience: 'another-api',
    });

    await expect(service.validateAccessToken(token)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
});
