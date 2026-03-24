import {
  getAuthSessionLifecycleState,
  type AuthSessionInput,
  type AuthSessionLifecycleState,
  type AuthSessionSnapshot,
} from '../types/auth';

export interface AuthSessionStore {
  read: () => Promise<AuthSessionSnapshot>;
  save: (session: AuthSessionInput) => Promise<AuthSessionSnapshot>;
  clear: () => Promise<AuthSessionSnapshot>;
  getStatus: (now?: string | Date) => Promise<AuthSessionLifecycleState>;
}

export const createAuthSessionStore = (): AuthSessionStore => {
  const read = async (): Promise<AuthSessionSnapshot> => {
    if (!window.electronAPI?.authSessionRead) {
      throw new Error('authSessionRead is unavailable');
    }

    return window.electronAPI.authSessionRead();
  };

  return {
    read,
    save: async (session) => {
      if (!window.electronAPI?.authSessionSave) {
        throw new Error('authSessionSave is unavailable');
      }

      return window.electronAPI.authSessionSave(session);
    },
    clear: async () => {
      if (!window.electronAPI?.authSessionClear) {
        throw new Error('authSessionClear is unavailable');
      }

      return window.electronAPI.authSessionClear();
    },
    getStatus: async (now) => getAuthSessionLifecycleState(await read(), now),
  };
};

export const authSessionStore = createAuthSessionStore();
