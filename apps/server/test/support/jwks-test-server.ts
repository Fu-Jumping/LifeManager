import { generateKeyPairSync, type KeyObject } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import jwt, { type SignOptions } from 'jsonwebtoken';

interface AccessTokenInput {
  subject?: string;
  issuer?: string;
  audience?: string;
  scope?: string;
  expiresIn?: SignOptions['expiresIn'];
}

export interface JwksTestServer {
  issuer: string;
  audience: string;
  jwksUrl: string;
  createAccessToken: (input?: AccessTokenInput) => Promise<string>;
  close: () => Promise<void>;
}

export const createJwksTestServer = async (): Promise<JwksTestServer> => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
  });
  const publicJwk = publicKey.export({
    format: 'jwk',
  });
  const jwk = {
    ...publicJwk,
    kid: 'test-key-1',
    use: 'sig',
    alg: 'RS256',
  };

  const server = createServer((request, response) => {
    if (request.url !== '/.well-known/jwks.json') {
      response.statusCode = 404;
      response.end();
      return;
    }

    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify({ keys: [jwk] }));
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind JWKS test server');
  }

  const issuer = `http://127.0.0.1:${address.port}`;
  const audience = 'lifemanager-api';

  return {
    issuer,
    audience,
    jwksUrl: `${issuer}/.well-known/jwks.json`,
    createAccessToken: async ({
      subject = 'auth-user-1',
      scope = 'sync:write profile:read',
      expiresIn = '10m',
      audience: tokenAudience = audience,
      issuer: tokenIssuer = issuer,
    }: AccessTokenInput = {}) =>
      signJwt({
        privateKey,
        scope,
        subject,
        audience: tokenAudience,
        issuer: tokenIssuer,
        expiresIn,
      }),
    close: () => closeServer(server),
  };
};

const signJwt = ({
  privateKey,
  scope,
  subject,
  audience,
  issuer,
  expiresIn,
}: {
  privateKey: KeyObject;
  scope: string;
  subject: string;
  audience: string;
  issuer: string;
  expiresIn: SignOptions['expiresIn'];
}): Promise<string> =>
  new Promise((resolve, reject) => {
    jwt.sign(
      { scope },
      privateKey,
      {
        algorithm: 'RS256',
        keyid: 'test-key-1',
        issuer,
        audience,
        subject,
        expiresIn,
      },
      (error, token) => {
        if (error || !token) {
          reject(error ?? new Error('Failed to sign JWT'));
          return;
        }

        resolve(token);
      },
    );
  });

const closeServer = (server: Server): Promise<void> =>
  new Promise((resolve, reject) => {
    server.close((error) => {
      if (error) {
        reject(error);
        return;
      }

      resolve();
    });
  });
