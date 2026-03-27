import * as electron from 'electron';
import { JSONFilePreset } from 'lowdb/node';
import type { Low } from 'lowdb';
import path from 'path';
import type {
  AuthSession,
  AuthSessionInput,
  AuthSessionSnapshot,
} from '../src/types/auth';

const { app, ipcMain } = electron;

type AuthSessionStore = Pick<Low<AuthSessionSnapshot>, 'data' | 'write'>;

const cloneAuthSession = (session: AuthSession): AuthSession => ({
  ...session,
  scope: [...session.scope],
});

const cloneAuthSessionSnapshot = (
  snapshot: AuthSessionSnapshot,
): AuthSessionSnapshot => ({
  updatedAt: snapshot.updatedAt,
  session: snapshot.session ? cloneAuthSession(snapshot.session) : null,
});

const normalizeNullableString = (value: unknown): string | null =>
  typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;

const normalizeString = (value: unknown, fallback: string): string =>
  typeof value === 'string' && value.trim().length > 0 ? value.trim() : fallback;

const normalizeScope = (value: unknown): string[] => {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.flatMap((item) => {
    if (typeof item !== 'string') {
      return [];
    }

    const normalized = item.trim();
    return normalized.length > 0 ? [normalized] : [];
  });
};

const normalizeAuthSession = (
  session?: Partial<AuthSessionInput> | AuthSession | null,
): AuthSession | null => {
  const userId = normalizeNullableString(session?.userId);
  const accessToken = normalizeNullableString(session?.accessToken);

  if (!userId || !accessToken) {
    return null;
  }

  return {
    userId,
    accessToken,
    refreshToken: normalizeNullableString(session?.refreshToken),
    expiresAt: normalizeNullableString(session?.expiresAt),
    tokenType: normalizeString(session?.tokenType, 'Bearer'),
    scope: normalizeScope(session?.scope),
  };
};

export const createDefaultAuthSessionSnapshot = (): AuthSessionSnapshot => ({
  session: null,
  updatedAt: null,
});

export const normalizeAuthSessionSnapshot = (
  snapshot?: Partial<AuthSessionSnapshot> | null,
): AuthSessionSnapshot => {
  const session = normalizeAuthSession(snapshot?.session);
  return {
    session,
    updatedAt: session ? normalizeNullableString(snapshot?.updatedAt) : null,
  };
};

let authSessionStore: Low<AuthSessionSnapshot>;

export const getAuthSessionStore = (): Low<AuthSessionSnapshot> => {
  if (!authSessionStore) {
    throw new Error('Auth session has not been initialized');
  }

  return authSessionStore;
};

export const saveAuthSessionData = async (
  targetStore: AuthSessionStore,
  session: AuthSessionInput,
  updatedAt = new Date().toISOString(),
): Promise<AuthSessionSnapshot> => {
  const previous = cloneAuthSessionSnapshot(targetStore.data);
  targetStore.data = normalizeAuthSessionSnapshot({
    session,
    updatedAt,
  });

  try {
    await targetStore.write();
    return cloneAuthSessionSnapshot(targetStore.data);
  } catch (error) {
    targetStore.data = previous;
    throw error;
  }
};

export const clearAuthSessionData = async (
  targetStore: AuthSessionStore,
): Promise<AuthSessionSnapshot> => {
  const previous = cloneAuthSessionSnapshot(targetStore.data);
  targetStore.data = createDefaultAuthSessionSnapshot();

  try {
    await targetStore.write();
    return cloneAuthSessionSnapshot(targetStore.data);
  } catch (error) {
    targetStore.data = previous;
    throw error;
  }
};

export const setupAuthSession = async () => {
  const authSessionPath = path.join(app.getPath('userData'), 'auth-session.json');
  authSessionStore = await JSONFilePreset<AuthSessionSnapshot>(
    authSessionPath,
    createDefaultAuthSessionSnapshot(),
  );

  const normalized = normalizeAuthSessionSnapshot(authSessionStore.data);
  if (JSON.stringify(normalized) !== JSON.stringify(authSessionStore.data)) {
    authSessionStore.data = normalized;
    await authSessionStore.write();
    console.log('[AuthSession] Normalized stored auth session snapshot.');
  }

  ipcMain.removeHandler('auth-session:read');
  ipcMain.removeHandler('auth-session:save');
  ipcMain.removeHandler('auth-session:clear');

  ipcMain.handle('auth-session:read', () =>
    cloneAuthSessionSnapshot(authSessionStore.data),
  );

  ipcMain.handle(
    'auth-session:save',
    async (_event, session: AuthSessionInput) =>
      saveAuthSessionData(authSessionStore, session),
  );

  ipcMain.handle('auth-session:clear', async () =>
    clearAuthSessionData(authSessionStore),
  );
};
