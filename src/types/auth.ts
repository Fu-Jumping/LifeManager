export interface AuthSession {
  userId: string;
  accessToken: string;
  refreshToken: string | null;
  expiresAt: string | null;
  tokenType: string;
  scope: string[];
}

export interface AuthSessionInput {
  userId: string;
  accessToken: string;
  refreshToken?: string | null;
  expiresAt?: string | null;
  tokenType?: string | null;
  scope?: string[];
}

export interface AuthSessionSnapshot {
  session: AuthSession | null;
  updatedAt: string | null;
}

export type AuthSessionPhase =
  | 'empty'
  | 'active'
  | 'refresh-needed'
  | 'expired';

export interface AuthSessionLifecycleState {
  phase: AuthSessionPhase;
  hasSession: boolean;
  canRefresh: boolean;
  expiresAt: string | null;
  isExpired: boolean;
  shouldRefresh: boolean;
}

export const AUTH_SESSION_REFRESH_WINDOW_MS = 5 * 60 * 1000;

const toTimestamp = (value: string | Date): number | null => {
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value.getTime() : null;
  }

  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
};

export const getAuthSessionLifecycleState = (
  snapshot: AuthSessionSnapshot,
  now: string | Date = new Date(),
): AuthSessionLifecycleState => {
  const session = snapshot.session;
  if (!session) {
    return {
      phase: 'empty',
      hasSession: false,
      canRefresh: false,
      expiresAt: null,
      isExpired: false,
      shouldRefresh: false,
    };
  }

  const expiresAtMs =
    session.expiresAt === null ? null : toTimestamp(session.expiresAt);
  const nowMs = toTimestamp(now) ?? Date.now();
  const isExpired = expiresAtMs !== null && expiresAtMs <= nowMs;
  const shouldRefresh =
    expiresAtMs !== null &&
    !isExpired &&
    expiresAtMs - nowMs <= AUTH_SESSION_REFRESH_WINDOW_MS;

  return {
    phase: isExpired
      ? 'expired'
      : shouldRefresh
        ? 'refresh-needed'
        : 'active',
    hasSession: true,
    canRefresh: session.refreshToken !== null,
    expiresAt: session.expiresAt,
    isExpired,
    shouldRefresh,
  };
};
