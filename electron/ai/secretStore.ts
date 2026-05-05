import * as electron from 'electron';
import Store from 'electron-store';
import type {
  AISecretValueSnapshot,
  AISecretStatus,
  AISecretStorageMode,
} from '../../src/shared/ai/providerTypes';

const { ipcMain, safeStorage } = electron;

const AI_API_KEY_STORE_KEY = 'ai.apiKey.encrypted';
const AI_API_KEY_VERSION_STORE_KEY = 'ai.apiKey.version';

interface SafeStorageLike {
  isEncryptionAvailable: () => boolean;
  encryptString: (plainText: string) => Buffer;
  decryptString: (cipherText: Buffer) => string;
}

interface PersistentSecretStore {
  get: (key: string) => unknown;
  set: (key: string, value: unknown) => void;
  delete: (key: string) => void;
}

export interface AISecretStore {
  readApiKey: () => string | null;
  readApiKeySnapshot: () => AISecretValueSnapshot;
  getStatus: () => AISecretStatus;
  saveApiKey: (apiKey: string) => AISecretStatus;
  clearApiKey: () => AISecretStatus;
}

const normalizeApiKey = (value: string): string => {
  const normalized = value.trim();
  if (!normalized) {
    throw new Error('AI API Key is required');
  }

  return normalized;
};

const canPersistSafely = (
  persistentStore: PersistentSecretStore | undefined,
  safeStorageImpl: SafeStorageLike,
): boolean => Boolean(persistentStore) && safeStorageImpl.isEncryptionAvailable();

const encodeEncryptedValue = (value: Buffer): string => value.toString('base64');

const decodeEncryptedValue = (value: string): Buffer => Buffer.from(value, 'base64');

const normalizeSecretVersion = (value: unknown): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0
    ? value
    : null;

const getNextSecretVersion = (currentVersion: number): number =>
  currentVersion > 0 ? currentVersion + 1 : 1;

export const createAiSecretStore = (deps: {
  persistentStore?: PersistentSecretStore;
  safeStorageImpl?: SafeStorageLike;
} = {}): AISecretStore => {
  const persistentStore = deps.persistentStore;
  const safeStorageImpl = deps.safeStorageImpl ?? safeStorage;
  let sessionApiKey: string | null = null;
  let sessionSecretVersion = 0;

  const getStorageMode = (): AISecretStorageMode =>
    canPersistSafely(persistentStore, safeStorageImpl)
      ? 'safe-storage'
      : 'session-only';

  const readPersistedApiKey = (): string | null => {
    if (!canPersistSafely(persistentStore, safeStorageImpl)) {
      return null;
    }

    const encoded = persistentStore?.get(AI_API_KEY_STORE_KEY);
    if (typeof encoded !== 'string' || !encoded.trim()) {
      return null;
    }

    try {
      return safeStorageImpl.decryptString(decodeEncryptedValue(encoded));
    } catch {
      persistentStore?.delete(AI_API_KEY_STORE_KEY);
      return null;
    }
  };

  const readPersistedSecretVersion = (hasPersistedKey: boolean): number => {
    const storedVersion = normalizeSecretVersion(
      persistentStore?.get(AI_API_KEY_VERSION_STORE_KEY),
    );

    if (storedVersion !== null) {
      return storedVersion;
    }

    return hasPersistedKey ? 1 : 0;
  };

  const getCurrentSecretVersion = (): number => {
    if (canPersistSafely(persistentStore, safeStorageImpl)) {
      const persistedApiKey = readPersistedApiKey();
      return readPersistedSecretVersion(Boolean(persistedApiKey));
    }

    return sessionApiKey
      ? sessionSecretVersion || 1
      : sessionSecretVersion;
  };

  return {
    readApiKey: () => sessionApiKey ?? readPersistedApiKey(),
    readApiKeySnapshot: () => {
      const apiKey = sessionApiKey ?? readPersistedApiKey();
      return {
        apiKey,
        status: {
          hasKey: Boolean(apiKey),
          storageMode: getStorageMode(),
          canPersist: getStorageMode() === 'safe-storage',
          secretVersion: getCurrentSecretVersion(),
        },
      };
    },
    getStatus: () => {
      const storageMode = getStorageMode();
      const persistedApiKey = storageMode === 'safe-storage'
        ? readPersistedApiKey()
        : null;

      return {
        hasKey: Boolean(sessionApiKey ?? persistedApiKey),
        storageMode,
        canPersist: storageMode === 'safe-storage',
        secretVersion: storageMode === 'safe-storage'
          ? readPersistedSecretVersion(Boolean(persistedApiKey))
          : getCurrentSecretVersion(),
      };
    },
    saveApiKey: (apiKey) => {
      const normalized = normalizeApiKey(apiKey);

      if (canPersistSafely(persistentStore, safeStorageImpl)) {
        const nextSecretVersion = getNextSecretVersion(getCurrentSecretVersion());
        sessionApiKey = null;
        persistentStore?.set(
          AI_API_KEY_STORE_KEY,
          encodeEncryptedValue(safeStorageImpl.encryptString(normalized)),
        );
        persistentStore?.set(AI_API_KEY_VERSION_STORE_KEY, nextSecretVersion);
        return {
          hasKey: true,
          storageMode: 'safe-storage',
          canPersist: true,
          secretVersion: nextSecretVersion,
        };
      }

      sessionApiKey = normalized;
      sessionSecretVersion = getNextSecretVersion(sessionSecretVersion);
      return {
        hasKey: true,
        storageMode: 'session-only',
        canPersist: false,
        secretVersion: sessionSecretVersion,
      };
    },
    clearApiKey: () => {
      const storageMode = getStorageMode();
      const currentVersion = getCurrentSecretVersion();
      const hadKey = Boolean(sessionApiKey ?? readPersistedApiKey());
      const nextSecretVersion = hadKey
        ? getNextSecretVersion(currentVersion)
        : currentVersion;

      sessionApiKey = null;
      persistentStore?.delete(AI_API_KEY_STORE_KEY);

      if (storageMode === 'safe-storage') {
        persistentStore?.set(AI_API_KEY_VERSION_STORE_KEY, nextSecretVersion);
      } else {
        sessionSecretVersion = nextSecretVersion;
      }

      return {
        hasKey: false,
        storageMode,
        canPersist: storageMode === 'safe-storage',
        secretVersion: nextSecretVersion,
      };
    },
  };
};

let aiSecretStore: AISecretStore | null = null;

export const getAiSecretStore = (): AISecretStore => {
  if (!aiSecretStore) {
    throw new Error('AI secret store has not been initialized');
  }

  return aiSecretStore;
};

export const setupAiSecretStore = (): void => {
  aiSecretStore = createAiSecretStore({
    persistentStore: new Store({ projectName: 'lifemanager' }),
  });

  ipcMain.removeHandler('ai-secret:status');
  ipcMain.removeHandler('ai-secret:read');
  ipcMain.removeHandler('ai-secret:save');
  ipcMain.removeHandler('ai-secret:clear');

  ipcMain.handle('ai-secret:status', () => aiSecretStore?.getStatus());
  ipcMain.handle('ai-secret:read', () => aiSecretStore?.readApiKeySnapshot());
  ipcMain.handle('ai-secret:save', (_event, apiKey: string) =>
    aiSecretStore?.saveApiKey(apiKey),
  );
  ipcMain.handle('ai-secret:clear', () => aiSecretStore?.clearApiKey());
};
