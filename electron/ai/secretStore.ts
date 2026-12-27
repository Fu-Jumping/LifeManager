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
const AI_API_KEY_CONFIRMED_ENDPOINT_STORE_KEY = 'ai.apiKey.confirmedEndpoint';
// 联网搜索服务（Tavily 等）的 API key 独立槽：同一加密机制、独立读写/清除与版本号。
const AI_SEARCH_API_KEY_STORE_KEY = 'ai.searchApiKey.encrypted';
const AI_SEARCH_API_KEY_VERSION_STORE_KEY = 'ai.searchApiKey.version';

export interface AISecretEndpointBinding {
  providerPreset: string;
  endpointKey: string;
}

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
  confirmedEndpointKey?: string;
  sessionValue: string | null;
  sessionVersion: number;
  sessionConfirmedEndpoint?: AISecretEndpointBinding | null;
  decryptFailed: boolean;
}

const createSecretSlot = (
  valueKey: string,
  versionKey: string,
  confirmedEndpointKey?: string,
): SecretSlot => ({
  valueKey,
  versionKey,
  confirmedEndpointKey,
  sessionValue: null,
  sessionVersion: 0,
  sessionConfirmedEndpoint: undefined,
  decryptFailed: false,
});

export interface AISecretStore {
  readApiKey: () => string | null;
  readApiKeySnapshot: () => AISecretValueSnapshot;
  getStatus: () => AISecretStatus;
  saveApiKey: (
    apiKey: string,
    binding?: AISecretEndpointBinding | null,
  ) => AISecretStatus;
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

const hasNonVisibleAsciiChar = (value: string): boolean => {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code > 0x7e) {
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
  if (hasNonVisibleAsciiChar(normalized)) {
    throw new Error('AI API Key 只能包含可见英文/ASCII 字符，请检查是否误粘贴了中文或全角符号');
  }

  return normalized;
};

const normalizeEndpointBinding = (
  value: unknown,
): AISecretEndpointBinding | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const record = value as { providerPreset?: unknown; endpointKey?: unknown };
  const providerPreset = typeof record.providerPreset === 'string'
    ? record.providerPreset.trim()
    : '';
  const endpointKey = typeof record.endpointKey === 'string'
    ? record.endpointKey.trim()
    : '';
  if (!providerPreset || !endpointKey) {
    return null;
  }
  return { providerPreset, endpointKey };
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
  const mainKeySlot = createSecretSlot(
    AI_API_KEY_STORE_KEY,
    AI_API_KEY_VERSION_STORE_KEY,
    AI_API_KEY_CONFIRMED_ENDPOINT_STORE_KEY,
  );
  const searchKeySlot = createSecretSlot(
    AI_SEARCH_API_KEY_STORE_KEY,
    AI_SEARCH_API_KEY_VERSION_STORE_KEY,
  );

  const readConfirmedEndpoint = (slot: SecretSlot): AISecretEndpointBinding | null => {
    if (!slot.confirmedEndpointKey) {
      return null;
    }
    if (slot.sessionConfirmedEndpoint !== undefined) {
      return slot.sessionConfirmedEndpoint;
    }
    return normalizeEndpointBinding(persistentStore?.get(slot.confirmedEndpointKey));
  };

  const attachStatusMetadata = (
    slot: SecretSlot,
    baseStatus: AISecretStatus,
  ): AISecretStatus => {
    const confirmedEndpoint = readConfirmedEndpoint(slot);
    return {
      ...baseStatus,
      ...(confirmedEndpoint ? { confirmedEndpoint } : {}),
      ...(slot.decryptFailed ? { decryptFailed: true } : {}),
    } as AISecretStatus;
  };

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
      slot.decryptFailed = false;
      return null;
    }

    const encoded = persistentStore?.get(slot.valueKey);
    if (typeof encoded !== 'string' || !encoded.trim()) {
      slot.decryptFailed = false;
      return null;
    }

    try {
      const decrypted = safeStorageImpl.decryptString(decodeEncryptedValue(encoded));
      slot.decryptFailed = false;
      return decrypted;
    } catch {
      // 单次解密失败不删除密文、不递增版本号，保留用户恢复机会并通过 decryptFailed 显式提示。
      slot.decryptFailed = true;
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
      status: attachStatusMetadata(slot, {
        hasKey: Boolean(value),
        storageMode,
        canPersist: storageMode === 'safe-storage',
        secretVersion: getCurrentSecretVersion(slot, persistedValue),
      }),
    };
  };

  const applyBindingOnSave = (
    slot: SecretSlot,
    binding: AISecretEndpointBinding | null | undefined,
    persistBinding: boolean,
  ): void => {
    if (!slot.confirmedEndpointKey || binding === undefined) {
      return;
    }
    const normalizedBinding = normalizeEndpointBinding(binding);
    if (!persistBinding) {
      slot.sessionConfirmedEndpoint = normalizedBinding;
      return;
    }
    slot.sessionConfirmedEndpoint = undefined;
    try {
      if (normalizedBinding) {
        persistentStore?.set(slot.confirmedEndpointKey, normalizedBinding);
      } else {
        persistentStore?.delete(slot.confirmedEndpointKey);
      }
    } catch {
      slot.sessionConfirmedEndpoint = normalizedBinding;
    }
  };

  const clearPersistedBinding = (slot: SecretSlot): void => {
    if (!slot.confirmedEndpointKey) {
      return;
    }
    slot.sessionConfirmedEndpoint = undefined;
    try {
      persistentStore?.delete(slot.confirmedEndpointKey);
    } catch {
      // Ignore binding cleanup failure when clearing key.
    }
  };

  const saveValue = (
    slot: SecretSlot,
    value: string,
    binding?: AISecretEndpointBinding | null,
  ): AISecretStatus => {
    const normalized = normalizeApiKey(value);

    if (canPersistSafely(persistentStore, safeStorageImpl)) {
      const nextSecretVersion = getNextSecretVersion(getCurrentSecretVersion(slot));
      try {
        const encrypted = encodeEncryptedValue(safeStorageImpl.encryptString(normalized));
        slot.sessionValue = null;
        slot.sessionVersion = nextSecretVersion;
        slot.decryptFailed = false;
        persistentStore?.set(slot.valueKey, encrypted);
        persistentStore?.set(slot.versionKey, nextSecretVersion);
        applyBindingOnSave(slot, binding, true);
        return attachStatusMetadata(slot, {
          hasKey: true,
          storageMode: 'safe-storage',
          canPersist: true,
          secretVersion: nextSecretVersion,
        });
      } catch {
        slot.sessionValue = normalized;
        slot.sessionVersion = nextSecretVersion;
        slot.decryptFailed = false;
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
        applyBindingOnSave(slot, binding, binding === undefined ? false : Boolean(persistentStore));
        return attachStatusMetadata(slot, {
          hasKey: true,
          storageMode: 'session-only',
          canPersist: false,
          secretVersion: nextSecretVersion,
        });
      }
    }

    const nextSessionVersion = getNextSecretVersion(getCurrentSecretVersion(slot));
    slot.sessionValue = normalized;
    slot.sessionVersion = nextSessionVersion;
    slot.decryptFailed = false;
    if (persistentStore && persistentStore.get(slot.valueKey) !== undefined) {
      try {
        persistentStore.delete(slot.valueKey);
      } catch {
        // Ignore stale ciphertext cleanup failure when safe storage is unavailable.
      }
      try {
        persistentStore.set(slot.versionKey, nextSessionVersion);
      } catch {
        // Ignore version persistence failure while keeping monotonic sessionVersion.
      }
      if (binding === undefined) {
        clearPersistedBinding(slot);
      }
    }
    applyBindingOnSave(slot, binding, false);
    return attachStatusMetadata(slot, {
      hasKey: true,
      storageMode: 'session-only',
      canPersist: false,
      secretVersion: slot.sessionVersion,
    });
  };

  const clearValue = (slot: SecretSlot): AISecretStatus => {
    const storageMode = getStorageMode();
    const currentVersion = getCurrentSecretVersion(slot);
    const hadPersistedCiphertext = Boolean(
      persistentStore && persistentStore.get(slot.valueKey) !== undefined,
    );
    const hadValue = Boolean(readValue(slot)) || slot.decryptFailed || hadPersistedCiphertext;
    const nextSecretVersion = hadValue
      ? getNextSecretVersion(currentVersion)
      : currentVersion;

    slot.sessionValue = null;
    slot.sessionVersion = nextSecretVersion;
    slot.decryptFailed = false;
    try {
      persistentStore?.delete(slot.valueKey);
    } catch {
      // Ignore cleanup failure when clearing key.
    }
    clearPersistedBinding(slot);

    if (storageMode === 'safe-storage' || hadPersistedCiphertext) {
      try {
        persistentStore?.set(slot.versionKey, nextSecretVersion);
      } catch {
        // Ignore version persistence failure while keeping monotonic sessionVersion.
      }
    }

    return attachStatusMetadata(slot, {
      hasKey: false,
      storageMode,
      canPersist: storageMode === 'safe-storage',
      secretVersion: nextSecretVersion,
    });
  };

  return {
    readApiKey: () => readValue(mainKeySlot),
    readApiKeySnapshot: () => buildSnapshot(mainKeySlot),
    getStatus: () => buildSnapshot(mainKeySlot).status,
    saveApiKey: (apiKey, binding) => saveValue(mainKeySlot, apiKey, binding),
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
  ipcMain.handle('ai-secret:save', (event, apiKey: string, binding?: AISecretEndpointBinding | null) => {
    assertMainWindowSender(event, 'ai-secret:save');
    return aiSecretStore?.saveApiKey(apiKey, binding);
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
