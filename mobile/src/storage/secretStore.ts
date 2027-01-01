import type { MobilePlatformAdapter } from '@/contracts/MobilePlatformAdapter';
import type { AISecretStatus, AISecretStorageMode } from '@desktop-core/shared/ai/providerTypes';
import { sha256Hex } from './cryptoHash';

const API_KEY_STORAGE_KEY = 'qingzhu.ai.api_key';
const SECRET_VERSION_STORAGE_KEY = 'qingzhu.ai.secret_version';
const WEB_SEARCH_KEY_STORAGE_KEY = 'qingzhu.ai.web_search_key';
const SYNC_TOKEN_KEY_PREFIX = 'qingzhu.sync.token.';

export interface SecretStorageBackend {
  readonly storageMode: AISecretStorageMode;
  readonly canPersist: boolean;
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  deleteItem: (key: string) => Promise<void>;
}

type MobileSecretsAdapter = MobilePlatformAdapter['secrets'];

export interface MobileSecretStore extends MobileSecretsAdapter {
  getRawApiKey: () => Promise<string | null>;
  saveWebSearchKey: (key: string) => Promise<void>;
  getWebSearchKey: () => Promise<string | null>;
  saveSyncToken: (deviceId: string, token: string) => Promise<void>;
  getSyncToken: (deviceId: string) => Promise<string | null>;
  clearSyncToken: (deviceId: string) => Promise<void>;
}

export interface CreateMobileSecretStoreOptions {
  backend?: SecretStorageBackend;
}

/** 纯内存密钥后端（仅会话有效，绝不落入 SQLite 或普通键值存储）。 */
export function createInMemorySecretBackend(): SecretStorageBackend {
  const store = new Map<string, string>();
  return {
    storageMode: 'session-only',
    canPersist: false,
    async getItem(key) {
      return store.get(key) ?? null;
    },
    async setItem(key, value) {
      store.set(key, value);
    },
    async deleteItem(key) {
      store.delete(key);
    },
  };
}

async function createExpoSecureStoreBackend(): Promise<SecretStorageBackend | null> {
  try {
    const secureStore = await import('expo-secure-store');
    if (
      typeof secureStore.isAvailableAsync !== 'function' ||
      typeof secureStore.getItemAsync !== 'function' ||
      typeof secureStore.setItemAsync !== 'function' ||
      typeof secureStore.deleteItemAsync !== 'function'
    ) {
      return null;
    }

    const available = await secureStore.isAvailableAsync();
    if (!available) {
      return null;
    }

    const storeOptions =
      typeof secureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY === 'number'
        ? { keychainAccessible: secureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }
        : undefined;

    return {
      storageMode: 'safe-storage',
      canPersist: true,
      async getItem(key) {
        return secureStore.getItemAsync(key, storeOptions);
      },
      async setItem(key, value) {
        await secureStore.setItemAsync(key, value, storeOptions);
      },
      async deleteItem(key) {
        await secureStore.deleteItemAsync(key, storeOptions);
      },
    };
  } catch {
    return null;
  }
}

function buildSyncTokenStorageKey(deviceId: string): string {
  const trimmed = deviceId.trim();
  if (!trimmed) {
    throw new Error('设备标识不能为空');
  }
  // 使用 SHA-256 截断保证任意设备标识都映射为合法 SecureStore 键且不发生字符替换碰撞
  return `${SYNC_TOKEN_KEY_PREFIX}${sha256Hex(trimmed).slice(0, 32)}`;
}

function maskApiKey(rawKey: string | null): string | null {
  if (!rawKey) {
    return null;
  }
  if (rawKey.length <= 8) {
    return '****';
  }
  return `${rawKey.slice(0, 4)}****${rawKey.slice(-4)}`;
}

/**
 * 创建移动端安全密钥库。
 * 优先懒加载 `expo-secure-store` 写入系统级钥匙串 / Keystore；
 * 当原生模块不可用（如 Web 或测试环境）时自动回退到纯内存会话存储。
 */
export function createMobileSecretStore(
  options: CreateMobileSecretStoreOptions = {},
): MobileSecretStore {
  let backendPromise: Promise<SecretStorageBackend> | null = options.backend
    ? Promise.resolve(options.backend)
    : null;
  let cachedVersion: number | null = null;

  const getBackend = async (): Promise<SecretStorageBackend> => {
    if (!backendPromise) {
      backendPromise = createExpoSecureStoreBackend().then(
        (nativeBackend) => nativeBackend ?? createInMemorySecretBackend(),
      );
    }
    return backendPromise;
  };

  const readVersion = async (backend: SecretStorageBackend): Promise<number> => {
    if (cachedVersion !== null) {
      return cachedVersion;
    }
    try {
      const raw = await backend.getItem(SECRET_VERSION_STORAGE_KEY);
      const parsed = raw ? Number.parseInt(raw, 10) : Number.NaN;
      cachedVersion = Number.isInteger(parsed) && parsed > 0 ? parsed : 1;
    } catch {
      cachedVersion = 1;
    }
    return cachedVersion;
  };

  const bumpVersion = async (backend: SecretStorageBackend): Promise<number> => {
    const nextVersion = (await readVersion(backend)) + 1;
    cachedVersion = nextVersion;
    try {
      await backend.setItem(SECRET_VERSION_STORAGE_KEY, String(nextVersion));
    } catch {
      // 写入版本号失败时不覆盖主密钥操作状态，保留内存递增版本号
    }
    return nextVersion;
  };

  const readApiKeyInternal = async (
    backend: SecretStorageBackend,
  ): Promise<{ value: string | null; decryptFailed: boolean }> => {
    try {
      const stored = await backend.getItem(API_KEY_STORAGE_KEY);
      const normalized = stored?.trim() || null;
      return { value: normalized, decryptFailed: false };
    } catch {
      return { value: null, decryptFailed: true };
    }
  };

  const buildStatus = async (backend: SecretStorageBackend): Promise<AISecretStatus> => {
    const [keyState, secretVersion] = await Promise.all([
      readApiKeyInternal(backend),
      readVersion(backend),
    ]);
    return {
      hasKey: Boolean(keyState.value),
      storageMode: backend.storageMode,
      canPersist: backend.canPersist,
      secretVersion,
      confirmedEndpoint: null,
      decryptFailed: keyState.decryptFailed,
    };
  };

  return {
    async getApiKeyStatus() {
      const backend = await getBackend();
      return buildStatus(backend);
    },

    async saveApiKey(apiKey) {
      const backend = await getBackend();
      const trimmed = apiKey.trim();
      if (trimmed) {
        await backend.setItem(API_KEY_STORAGE_KEY, trimmed);
      } else {
        await backend.deleteItem(API_KEY_STORAGE_KEY);
      }
      await bumpVersion(backend);
      return buildStatus(backend);
    },

    async clearApiKey() {
      const backend = await getBackend();
      await backend.deleteItem(API_KEY_STORAGE_KEY);
      await bumpVersion(backend);
      return buildStatus(backend);
    },

    async getMaskedApiKeyPreview() {
      const backend = await getBackend();
      const keyState = await readApiKeyInternal(backend);
      return maskApiKey(keyState.value);
    },

    async getRawApiKey() {
      const backend = await getBackend();
      const keyState = await readApiKeyInternal(backend);
      return keyState.value;
    },

    async saveWebSearchKey(key) {
      const backend = await getBackend();
      const trimmed = key.trim();
      if (trimmed) {
        await backend.setItem(WEB_SEARCH_KEY_STORAGE_KEY, trimmed);
      } else {
        await backend.deleteItem(WEB_SEARCH_KEY_STORAGE_KEY);
      }
    },

    async getWebSearchKey() {
      const backend = await getBackend();
      try {
        const value = await backend.getItem(WEB_SEARCH_KEY_STORAGE_KEY);
        return value?.trim() || null;
      } catch {
        return null;
      }
    },

    async saveSyncToken(deviceId, token) {
      const backend = await getBackend();
      const storageKey = buildSyncTokenStorageKey(deviceId);
      const trimmed = token.trim();
      if (trimmed) {
        await backend.setItem(storageKey, trimmed);
      } else {
        await backend.deleteItem(storageKey);
      }
    },

    async getSyncToken(deviceId) {
      if (!deviceId.trim()) {
        return null;
      }
      const backend = await getBackend();
      try {
        const value = await backend.getItem(buildSyncTokenStorageKey(deviceId));
        return value?.trim() || null;
      } catch {
        return null;
      }
    },

    async clearSyncToken(deviceId) {
      if (!deviceId.trim()) {
        return;
      }
      const backend = await getBackend();
      await backend.deleteItem(buildSyncTokenStorageKey(deviceId));
    },
  };
}
