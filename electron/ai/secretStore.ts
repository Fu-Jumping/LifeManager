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
// 联网搜索服务（Tavily 等）的 API key 独立槽：同一加密机制、独立读写/清除与版本号。
const AI_SEARCH_API_KEY_STORE_KEY = 'ai.searchApiKey.encrypted';
const AI_SEARCH_API_KEY_VERSION_STORE_KEY = 'ai.searchApiKey.version';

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

/** 一个独立密钥槽的存储状态（主 AI key 与联网搜索 key 各自持有）。 */
interface SecretSlot {
  valueKey: string;
  versionKey: string;
  sessionValue: string | null;
  sessionVersion: number;
}

const createSecretSlot = (valueKey: string, versionKey: string): SecretSlot => ({
  valueKey,
  versionKey,
  sessionValue: null,
  sessionVersion: 0,
});

export interface AISecretStore {
  readApiKey: () => string | null;
  readApiKeySnapshot: () => AISecretValueSnapshot;
  getStatus: () => AISecretStatus;
  saveApiKey: (apiKey: string) => AISecretStatus;
  clearApiKey: () => AISecretStatus;
  /** 联网搜索服务 key（独立槽，同机制）。 */
  readSearchApiKey: () => string | null;
  readSearchApiKeySnapshot: () => AISecretValueSnapshot;
  saveSearchApiKey: (apiKey: string) => AISecretStatus;
  clearSearchApiKey: () => AISecretStatus;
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
  const mainKeySlot = createSecretSlot(AI_API_KEY_STORE_KEY, AI_API_KEY_VERSION_STORE_KEY);
  const searchKeySlot = createSecretSlot(
    AI_SEARCH_API_KEY_STORE_KEY,
    AI_SEARCH_API_KEY_VERSION_STORE_KEY,
  );

  const getStorageMode = (): AISecretStorageMode =>
    canPersistSafely(persistentStore, safeStorageImpl)
      ? 'safe-storage'
      : 'session-only';

  const readPersistedValue = (slot: SecretSlot): string | null => {
    if (!canPersistSafely(persistentStore, safeStorageImpl)) {
      return null;
    }

    const encoded = persistentStore?.get(slot.valueKey);
    if (typeof encoded !== 'string' || !encoded.trim()) {
      return null;
    }

    try {
      return safeStorageImpl.decryptString(decodeEncryptedValue(encoded));
    } catch {
      persistentStore?.delete(slot.valueKey);
      return null;
    }
  };

  const readPersistedSecretVersion = (slot: SecretSlot, hasPersistedValue: boolean): number => {
    const storedVersion = normalizeSecretVersion(
      persistentStore?.get(slot.versionKey),
    );

    if (storedVersion !== null) {
      return storedVersion;
    }

    return hasPersistedValue ? 1 : 0;
  };

  const getCurrentSecretVersion = (slot: SecretSlot): number => {
    if (canPersistSafely(persistentStore, safeStorageImpl)) {
      const persistedValue = readPersistedValue(slot);
      return readPersistedSecretVersion(slot, Boolean(persistedValue));
    }

    return slot.sessionValue
      ? slot.sessionVersion || 1
      : slot.sessionVersion;
  };

  const readValue = (slot: SecretSlot): string | null => slot.sessionValue ?? readPersistedValue(slot);

  const buildSnapshot = (slot: SecretSlot): AISecretValueSnapshot => {
    const value = readValue(slot);
    return {
      apiKey: value,
      status: {
        hasKey: Boolean(value),
        storageMode: getStorageMode(),
        canPersist: getStorageMode() === 'safe-storage',
        secretVersion: getCurrentSecretVersion(slot),
      },
    };
  };

  const saveValue = (slot: SecretSlot, value: string): AISecretStatus => {
    const normalized = normalizeApiKey(value);

    if (canPersistSafely(persistentStore, safeStorageImpl)) {
      const nextSecretVersion = getNextSecretVersion(getCurrentSecretVersion(slot));
      slot.sessionValue = null;
      persistentStore?.set(
        slot.valueKey,
        encodeEncryptedValue(safeStorageImpl.encryptString(normalized)),
      );
      persistentStore?.set(slot.versionKey, nextSecretVersion);
      return {
        hasKey: true,
        storageMode: 'safe-storage',
        canPersist: true,
        secretVersion: nextSecretVersion,
      };
    }

    slot.sessionValue = normalized;
    slot.sessionVersion = getNextSecretVersion(slot.sessionVersion);
    return {
      hasKey: true,
      storageMode: 'session-only',
      canPersist: false,
      secretVersion: slot.sessionVersion,
    };
  };

  const clearValue = (slot: SecretSlot): AISecretStatus => {
    const storageMode = getStorageMode();
    const currentVersion = getCurrentSecretVersion(slot);
    const hadValue = Boolean(readValue(slot));
    const nextSecretVersion = hadValue
      ? getNextSecretVersion(currentVersion)
      : currentVersion;

    slot.sessionValue = null;
    persistentStore?.delete(slot.valueKey);

    if (storageMode === 'safe-storage') {
      persistentStore?.set(slot.versionKey, nextSecretVersion);
    } else {
      slot.sessionVersion = nextSecretVersion;
    }

    return {
      hasKey: false,
      storageMode,
      canPersist: storageMode === 'safe-storage',
      secretVersion: nextSecretVersion,
    };
  };

  return {
    readApiKey: () => readValue(mainKeySlot),
    readApiKeySnapshot: () => buildSnapshot(mainKeySlot),
    getStatus: () => {
      const storageMode = getStorageMode();
      const persistedApiKey = storageMode === 'safe-storage'
        ? readPersistedValue(mainKeySlot)
        : null;

      return {
        hasKey: Boolean(mainKeySlot.sessionValue ?? persistedApiKey),
        storageMode,
        canPersist: storageMode === 'safe-storage',
        secretVersion: storageMode === 'safe-storage'
          ? readPersistedSecretVersion(mainKeySlot, Boolean(persistedApiKey))
          : getCurrentSecretVersion(mainKeySlot),
      };
    },
    saveApiKey: (apiKey) => saveValue(mainKeySlot, apiKey),
    clearApiKey: () => clearValue(mainKeySlot),
    readSearchApiKey: () => readValue(searchKeySlot),
    readSearchApiKeySnapshot: () => buildSnapshot(searchKeySlot),
    saveSearchApiKey: (apiKey) => saveValue(searchKeySlot, apiKey),
    clearSearchApiKey: () => clearValue(searchKeySlot),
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
  ipcMain.removeHandler('ai-search-secret:status');
  ipcMain.removeHandler('ai-search-secret:read');
  ipcMain.removeHandler('ai-search-secret:save');
  ipcMain.removeHandler('ai-search-secret:clear');

  ipcMain.handle('ai-secret:status', () => aiSecretStore?.getStatus());
  ipcMain.handle('ai-secret:read', () => aiSecretStore?.readApiKeySnapshot());
  ipcMain.handle('ai-secret:save', (_event, apiKey: string) =>
    aiSecretStore?.saveApiKey(apiKey));
  ipcMain.handle('ai-secret:clear', () => aiSecretStore?.clearApiKey());
  ipcMain.handle('ai-search-secret:status', () => aiSecretStore?.readSearchApiKeySnapshot().status);
  ipcMain.handle('ai-search-secret:read', () => aiSecretStore?.readSearchApiKeySnapshot());
  ipcMain.handle('ai-search-secret:save', (_event, apiKey: string) =>
    aiSecretStore?.saveSearchApiKey(apiKey));
  ipcMain.handle('ai-search-secret:clear', () => aiSecretStore?.clearSearchApiKey());
};
