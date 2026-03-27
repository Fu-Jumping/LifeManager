import { loadEnvironment } from './environment';

describe('loadEnvironment', () => {
  it('uses stable defaults and keeps optional integration config unset', () => {
    expect(
      loadEnvironment({
        NODE_ENV: 'development',
      } as NodeJS.ProcessEnv),
    ).toEqual({
      nodeEnv: 'development',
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
        issuer: null,
        audience: null,
        jwksUrl: null,
      },
    });
  });

  it('rejects an invalid port before the app boots', () => {
    expect(() =>
      loadEnvironment({
        PORT: '99999',
      } as NodeJS.ProcessEnv),
    ).toThrow('PORT must be an integer between 1 and 65535');
  });

  it('rejects partially configured managed auth settings before the app boots', () => {
    expect(() =>
      loadEnvironment({
        AUTH_ISSUER: 'https://auth.example.com/',
      } as NodeJS.ProcessEnv),
    ).toThrow(
      'AUTH_ISSUER, AUTH_AUDIENCE, and AUTH_JWKS_URL must either all be set or all be unset',
    );
  });
});
