import * as electron from 'electron';
import { getSharedConfigStore } from '../safeStore';
import { assertMainWindowSender } from '../ipcSenderGuard';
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

const MAX_API_KEY_LENGTH = 8192;

const hasControlChar = (value: string): boolean => {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) {
      return true;
    }
  }
  return false;
};

const normalizeApiKey = (value: unknown): string => {
  if (typeof value !== 'string') {
    throw new Error('AI API Key must be a string');
  }
  const normalized = value.trim();
  if (!normalized) {
    throw new Error('AI API Key is required');
  }
  if (normalized.length > MAX_API_KEY_LENGTH) {
    throw new Error('AI API Key is too long');
  }
  if (hasControlChar(normalized)) {
    throw new Error('AI API Key contains invalid control characters');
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

  const getSlotStorageMode = (slot: SecretSlot): AISecretStorageMode =>
    slot.sessionValue !== null
      ? 'session-only'
      : getStorageMode();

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
      try {
        const currentVersion = normalizeSecretVersion(persistentStore?.get(slot.versionKey)) ?? 1;
        persistentStore?.delete(slot.valueKey);
        persistentStore?.set(slot.versionKey, getNextSecretVersion(currentVersion));
      } catch {
        // Ignore cleanup failure on corrupted entry.
      }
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

  const getCurrentSecretVersion = (
    slot: SecretSlot,
    precomputedPersistedValue?: string | null,
  ): number => {
    const persistedVersion = persistentStore
      ? normalizeSecretVersion(persistentStore.get(slot.versionKey))
      : null;

    if (canPersistSafely(persistentStore, safeStorageImpl)) {
      const persistedValue = slot.sessionValue !== null
        ? null
        : precomputedPersistedValue !== undefined
          ? precomputedPersistedValue
          : readPersistedValue(slot);
      const safeVersion = readPersistedSecretVersion(slot, Boolean(persistedValue));
      return Math.max(safeVersion, slot.sessionVersion);
    }

    return Math.max(
      persistedVersion ?? 0,
      slot.sessionValue ? slot.sessionVersion || 1 : slot.sessionVersion,
    );
  };

  const readValue = (slot: SecretSlot): string | null => slot.sessionValue ?? readPersistedValue(slot);

  const buildSnapshot = (slot: SecretSlot): AISecretValueSnapshot => {
    const persistedValue = slot.sessionValue !== null ? null : readPersistedValue(slot);
    const value = slot.sessionValue ?? persistedValue;
    const storageMode = getSlotStorageMode(slot);
    return {
      apiKey: value,
      status: {
        hasKey: Boolean(value),
        storageMode,
        canPersist: storageMode === 'safe-storage',
        secretVersion: getCurrentSecretVersion(slot, persistedValue),
      },
    };
  };

  const saveValue = (slot: SecretSlot, value: string): AISecretStatus => {
    const normalized = normalizeApiKey(value);

    if (canPersistSafely(persistentStore, safeStorageImpl)) {
      const nextSecretVersion = getNextSecretVersion(getCurrentSecretVersion(slot));
      try {
        const encrypted = encodeEncryptedValue(safeStorageImpl.encryptString(normalized));
        slot.sessionValue = null;
        slot.sessionVersion = nextSecretVersion;
        persistentStore?.set(slot.valueKey, encrypted);
        persistentStore?.set(slot.versionKey, nextSecretVersion);
        return {
          hasKey: true,
          storageMode: 'safe-storage',
          canPersist: true,
          secretVersion: nextSecretVersion,
        };
      } catch {
        slot.sessionValue = normalized;
        slot.sessionVersion = nextSecretVersion;
        try {
          persistentStore?.delete(slot.valueKey);
        } catch {
          // Ignore stale ciphertext cleanup failure while keeping session-only fallback active.
        }
        try {
          persistentStore?.set(slot.versionKey, nextSecretVersion);
        } catch {
          // Ignore version persistence failure while keeping monotonic sessionVersion.
        }
        return {
          hasKey: true,
          storageMode: 'session-only',
          canPersist: false,
          secretVersion: nextSecretVersion,
        };
      }
    }

    const nextSessionVersion = getNextSecretVersion(getCurrentSecretVersion(slot));
    slot.sessionValue = normalized;
    slot.sessionVersion = nextSessionVersion;
    if (persistentStore && persistentStore.get(slot.valueKey) !== undefined) {
      try {
        persistentStore.delete(slot.valueKey);
      } catch {
        // Ignore stale ciphertext cleanup failure when safe storage is unavailable.
      }
    }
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
    slot.sessionVersion = nextSecretVersion;
    try {
      persistentStore?.delete(slot.valueKey);
    } catch {
      // Ignore cleanup failure when clearing key.
    }

    if (storageMode === 'safe-storage') {
      try {
        persistentStore?.set(slot.versionKey, nextSecretVersion);
      } catch {
        // Ignore version persistence failure while keeping monotonic sessionVersion.
      }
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
    getStatus: () => buildSnapshot(mainKeySlot).status,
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
    persistentStore: getSharedConfigStore('lifemanager'),
  });

  ipcMain.removeHandler('ai-secret:status');
  ipcMain.removeHandler('ai-secret:read');
  ipcMain.removeHandler('ai-secret:save');
  ipcMain.removeHandler('ai-secret:clear');
  ipcMain.removeHandler('ai-search-secret:status');
  ipcMain.removeHandler('ai-search-secret:read');
  ipcMain.removeHandler('ai-search-secret:save');
  ipcMain.removeHandler('ai-search-secret:clear');

  ipcMain.handle('ai-secret:status', (event) => {
    assertMainWindowSender(event, 'ai-secret:status');
    return aiSecretStore?.getStatus();
  });
  ipcMain.handle('ai-secret:read', (event) => {
    assertMainWindowSender(event, 'ai-secret:read');
    return aiSecretStore?.readApiKeySnapshot();
  });
  ipcMain.handle('ai-secret:save', (event, apiKey: string) => {
    assertMainWindowSender(event, 'ai-secret:save');
    return aiSecretStore?.saveApiKey(apiKey);
  });
  ipcMain.handle('ai-secret:clear', (event) => {
    assertMainWindowSender(event, 'ai-secret:clear');
    return aiSecretStore?.clearApiKey();
  });
  ipcMain.handle('ai-search-secret:status', (event) => {
    assertMainWindowSender(event, 'ai-search-secret:status');
    return aiSecretStore?.readSearchApiKeySnapshot().status;
  });
  ipcMain.handle('ai-search-secret:read', (event) => {
    assertMainWindowSender(event, 'ai-search-secret:read');
    return aiSecretStore?.readSearchApiKeySnapshot();
  });
  ipcMain.handle('ai-search-secret:save', (event, apiKey: string) => {
    assertMainWindowSender(event, 'ai-search-secret:save');
    return aiSecretStore?.saveSearchApiKey(apiKey);
  });
  ipcMain.handle('ai-search-secret:clear', (event) => {
    assertMainWindowSender(event, 'ai-search-secret:clear');
    return aiSecretStore?.clearSearchApiKey();
  });
};
