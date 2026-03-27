import {
  API_PREFIX,
  DEFAULT_HTTP_HOST,
  DEFAULT_HTTP_PORT,
} from '../http/http.constants';

export interface AppEnvironment {
  nodeEnv: string;
  http: {
    host: string;
    port: number;
    prefix: string;
  };
  database: {
    kind: 'postgres';
    url: string | null;
  };
  auth: {
    issuer: string | null;
    audience: string | null;
    jwksUrl: string | null;
  };
}

export const APP_ENVIRONMENT = Symbol('APP_ENVIRONMENT');

export function loadEnvironment(
  source: NodeJS.ProcessEnv = process.env,
): AppEnvironment {
  const port = parsePort(source.PORT);
  const auth = parseManagedAuthEnvironment(source);

  return {
    nodeEnv: source.NODE_ENV?.trim() || 'development',
    http: {
      host: normalizeRequiredOrDefault(source.HOST, DEFAULT_HTTP_HOST),
      port,
      prefix: API_PREFIX,
    },
    database: {
      kind: 'postgres',
      url: normalizeOptional(source.DATABASE_URL),
    },
    auth,
  };
}

function parsePort(value: string | undefined): number {
  if (!value?.trim()) {
    return DEFAULT_HTTP_PORT;
  }

  const parsed = Number(value);

  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    throw new Error('PORT must be an integer between 1 and 65535');
  }

  return parsed;
}

function normalizeRequiredOrDefault(
  value: string | undefined,
  fallback: string,
): string {
  return value?.trim() || fallback;
}

function normalizeOptional(value: string | undefined): string | null {
  const normalized = value?.trim();
  return normalized ? normalized : null;
}

function parseManagedAuthEnvironment(
  source: NodeJS.ProcessEnv,
): AppEnvironment['auth'] {
  const auth = {
    issuer: normalizeOptional(source.AUTH_ISSUER),
    audience: normalizeOptional(source.AUTH_AUDIENCE),
    jwksUrl: normalizeOptional(source.AUTH_JWKS_URL),
  };

  const configuredCount = Object.values(auth).filter(Boolean).length;
  if (configuredCount !== 0 && configuredCount !== 3) {
    throw new Error(
      'AUTH_ISSUER, AUTH_AUDIENCE, and AUTH_JWKS_URL must either all be set or all be unset',
    );
  }

  return auth;
}
