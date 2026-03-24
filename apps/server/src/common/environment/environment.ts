import { API_PREFIX, DEFAULT_HTTP_HOST, DEFAULT_HTTP_PORT } from '../http/http.constants';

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

export function loadEnvironment(source: NodeJS.ProcessEnv = process.env): AppEnvironment {
  const port = parsePort(source.PORT);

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
    auth: {
      issuer: normalizeOptional(source.AUTH_ISSUER),
      audience: normalizeOptional(source.AUTH_AUDIENCE),
      jwksUrl: normalizeOptional(source.AUTH_JWKS_URL),
    },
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

function normalizeRequiredOrDefault(value: string | undefined, fallback: string): string {
  return value?.trim() || fallback;
}

function normalizeOptional(value: string | undefined): string | null {
  const normalized = value?.trim();
  return normalized ? normalized : null;
}
