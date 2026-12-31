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
const AI_API_KEY_PRESET_KEY_PREFIX = 'ai.apiKey.provider.';
const AI_API_KEY_LAST_ACTIVE_PRESET_STORE_KEY = 'ai.apiKey.lastActivePreset';
const AI_API_KEY_KNOWN_PRESETS_STORE_KEY = 'ai.apiKey.knownPresets';
// 联网搜索服务（Tavily 等）的 API key 独立槽：同一加密机制、独立读写/清除与版本号。
const AI_SEARCH_API_KEY_STORE_KEY = 'ai.searchApiKey.encrypted';
const AI_SEARCH_API_KEY_VERSION_STORE_KEY = 'ai.searchApiKey.version';

const VALID_PROVIDER_PRESET_KEY_REGEX = /^[a-z0-9-]+$/i;

export interface AISecretEndpointBinding {
  providerPreset: string;
  endpointKey: string;
}

export type AISecretStatusWithMeta = AISecretStatus & {
  maskedHint?: string;
  presetStatuses?: Record<string, AISecretStatusWithMeta>;
};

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

/** 一个独立密钥槽的存储状态（主 AI key 按服务商隔离 + 旧槽兼容 + 联网搜索 key 各自持有）。 */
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
  readApiKey: (providerPreset?: string) => string | null;
  readApiKeySnapshot: (providerPreset?: string) => AISecretValueSnapshot;
  getStatus: (providerPreset?: string) => AISecretStatusWithMeta;
  saveApiKey: (
    apiKey: string,
    binding?: AISecretEndpointBinding | null,
  ) => AISecretStatusWithMeta;
  clearApiKey: (providerPreset?: string) => AISecretStatusWithMeta;
  /** 联网搜索服务 key（独立槽，同机制）。 */
  readSearchApiKey: () => string | null;
  readSearchApiKeySnapshot: () => AISecretValueSnapshot;
  saveSearchApiKey: (apiKey: string) => AISecretStatusWithMeta;
  clearSearchApiKey: () => AISecretStatusWithMeta;
}

const MAX_API_KEY_LENGTH = 8192;

const maskApiKeyHint = (value: string | null | undefined): string | undefined => {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return undefined;
  }
  if (trimmed.length <= 8) {
    return '••••';
  }
  return `${trimmed.slice(0, 3)}••••${trimmed.slice(-4)}`;
};

const normalizeProviderPresetKey = (value: unknown): string | null => {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim().toLowerCase();
  if (!trimmed || !VALID_PROVIDER_PRESET_KEY_REGEX.test(trimmed)) {
    return null;
  }
  return trimmed;
};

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

const normalizeApiKey = (value: unknown, label = 'AI API Key'): string => {
  if (typeof value !== 'string') {
    throw new Error(`${label} must be a string`);
  }
  const normalized = value.trim();
  if (!normalized) {
    throw new Error(`${label} is required`);
  }
  if (normalized.length > MAX_API_KEY_LENGTH) {
    throw new Error(`${label} is too long`);
  }
  if (hasControlChar(normalized)) {
    throw new Error(`${label} contains invalid control characters`);
  }
  if (hasNonVisibleAsciiChar(normalized)) {
    throw new Error(`${label} 只能包含可见英文/ASCII 字符，请检查是否误粘贴了中文或全角符号`);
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
  const legacyKeySlot = createSecretSlot(
    AI_API_KEY_STORE_KEY,
    AI_API_KEY_VERSION_STORE_KEY,
    AI_API_KEY_CONFIRMED_ENDPOINT_STORE_KEY,
  );
  const presetSlots = new Map<string, SecretSlot>();
  const searchKeySlot = createSecretSlot(
    AI_SEARCH_API_KEY_STORE_KEY,
    AI_SEARCH_API_KEY_VERSION_STORE_KEY,
  );
  let lastActivePreset: string | null = normalizeProviderPresetKey(
    persistentStore?.get(AI_API_KEY_LAST_ACTIVE_PRESET_STORE_KEY),
  );

  const readKnownPresets = (): string[] => {
    const raw = persistentStore?.get(AI_API_KEY_KNOWN_PRESETS_STORE_KEY);
    const list = Array.isArray(raw) ? raw : [];
    const unique = new Set<string>();
    for (const item of list) {
      const normalized = normalizeProviderPresetKey(item);
      if (normalized) {
        unique.add(normalized);
      }
    }
    for (const key of presetSlots.keys()) {
      unique.add(key);
    }
    if (lastActivePreset) {
      unique.add(lastActivePreset);
    }
    return Array.from(unique);
  };

  const rememberKnownPreset = (preset: string, persist: boolean): void => {
    lastActivePreset = preset;
    if (!persist || !persistentStore) {
      return;
    }
    try {
      const next = new Set(readKnownPresets());
      next.add(preset);
      persistentStore.set(AI_API_KEY_KNOWN_PRESETS_STORE_KEY, Array.from(next));
      persistentStore.set(AI_API_KEY_LAST_ACTIVE_PRESET_STORE_KEY, preset);
    } catch {
      // Ignore metadata write failure while keeping in-memory pointer.
    }
  };

  const getOrCreatePresetSlot = (preset: string): SecretSlot => {
    const existing = presetSlots.get(preset);
    if (existing) {
      return existing;
    }
    const prefix = `${AI_API_KEY_PRESET_KEY_PREFIX}${preset}`;
    const created = createSecretSlot(
      `${prefix}.encrypted`,
      `${prefix}.version`,
      `${prefix}.confirmedEndpoint`,
    );
    presetSlots.set(preset, created);
    return created;
  };

  const readConfirmedEndpoint = (slot: SecretSlot): AISecretEndpointBinding | null => {
    if (!slot.confirmedEndpointKey) {
      return null;
    }
    if (slot.sessionConfirmedEndpoint !== undefined) {
      return slot.sessionConfirmedEndpoint;
    }
    return normalizeEndpointBinding(persistentStore?.get(slot.confirmedEndpointKey));
  };

  const hasStoredCiphertext = (slot: SecretSlot): boolean => {
    const encoded = persistentStore?.get(slot.valueKey);
    return typeof encoded === 'string' && encoded.trim().length > 0;
  };

  const slotHasAnyPresence = (slot: SecretSlot): boolean =>
    slot.sessionValue !== null || hasStoredCiphertext(slot) || slot.decryptFailed;

  const isLegacyCompatibleWithPreset = (preset: string): boolean => {
    if (!slotHasAnyPresence(legacyKeySlot)) {
      return false;
    }
    const binding = readConfirmedEndpoint(legacyKeySlot);
    if (!binding) {
      return true;
    }
    return normalizeProviderPresetKey(binding.providerPreset) === preset;
  };

  const resolveSlotForRead = (providerPreset?: string): SecretSlot => {
    const normalizedPreset = normalizeProviderPresetKey(providerPreset);
    if (normalizedPreset) {
      const presetSlot = getOrCreatePresetSlot(normalizedPreset);
      if (slotHasAnyPresence(presetSlot)) {
        return presetSlot;
      }
      const persistedPresetVersion = normalizeSecretVersion(
        persistentStore?.get(presetSlot.versionKey),
      );
      if (presetSlot.sessionVersion > 0 || persistedPresetVersion !== null) {
        return presetSlot;
      }
      if (isLegacyCompatibleWithPreset(normalizedPreset)) {
        return legacyKeySlot;
      }
      return presetSlot;
    }
    if (slotHasAnyPresence(legacyKeySlot)) {
      return legacyKeySlot;
    }
    if (lastActivePreset) {
      const activeSlot = getOrCreatePresetSlot(lastActivePreset);
      if (slotHasAnyPresence(activeSlot)) {
        return activeSlot;
      }
    }
    return legacyKeySlot;
  };

  const attachStatusMetadata = (
    slot: SecretSlot,
    baseStatus: AISecretStatus,
    resolvedValue?: string | null,
  ): AISecretStatusWithMeta => {
    const confirmedEndpoint = readConfirmedEndpoint(slot);
    const maskedHint = baseStatus.hasKey ? maskApiKeyHint(resolvedValue) : undefined;
    return {
      ...baseStatus,
      ...(maskedHint ? { maskedHint } : {}),
      ...(confirmedEndpoint ? { confirmedEndpoint } : {}),
      ...(slot.decryptFailed ? { decryptFailed: true } : {}),
    };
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
      status: attachStatusMetadata(
        slot,
        {
          hasKey: Boolean(value),
          storageMode,
          canPersist: storageMode === 'safe-storage',
          secretVersion: getCurrentSecretVersion(slot, persistedValue),
        },
        value,
      ),
    };
  };

  const buildMainStatusWithPresets = (providerPreset?: string): AISecretStatusWithMeta => {
    const normalizedPreset = normalizeProviderPresetKey(providerPreset);
    const targetSlot = resolveSlotForRead(providerPreset);
    const primaryStatus = buildSnapshot(targetSlot).status as AISecretStatusWithMeta;
    if (normalizedPreset) {
      return primaryStatus;
    }
    const presetStatuses: Record<string, AISecretStatusWithMeta> = {};
    for (const preset of readKnownPresets()) {
      const resolved = resolveSlotForRead(preset);
      const status = buildSnapshot(resolved).status as AISecretStatusWithMeta;
      if (status.hasKey || status.decryptFailed || status.secretVersion > 0) {
        presetStatuses[preset] = status;
      }
    }
    if (Object.keys(presetStatuses).length === 0) {
      return primaryStatus;
    }
    return {
      ...primaryStatus,
      presetStatuses,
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
    options?: { label?: string; presetToRemember?: string | null },
  ): AISecretStatusWithMeta => {
    const normalized = normalizeApiKey(value, options?.label);
    const maskedHint = maskApiKeyHint(normalized);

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
        if (options?.presetToRemember) {
          rememberKnownPreset(options.presetToRemember, true);
        }
        return attachStatusMetadata(
          slot,
          {
            hasKey: true,
            storageMode: 'safe-storage',
            canPersist: true,
            secretVersion: nextSecretVersion,
          },
          normalized,
        );
      } catch {
        // 加密临时失败时绝不删除磁盘既有密文，也不擦除 decryptFailed 或覆盖持久化绑定。
        slot.sessionValue = normalized;
        slot.sessionVersion = nextSecretVersion;
        applyBindingOnSave(slot, binding, false);
        if (options?.presetToRemember) {
          rememberKnownPreset(options.presetToRemember, false);
        }
        return attachStatusMetadata(
          slot,
          {
            hasKey: true,
            storageMode: 'session-only',
            canPersist: false,
            secretVersion: nextSecretVersion,
            ...(maskedHint ? { maskedHint } : {}),
          },
          normalized,
        );
      }
    }

    const nextSessionVersion = getNextSecretVersion(getCurrentSecretVersion(slot));
    slot.sessionValue = normalized;
    slot.sessionVersion = nextSessionVersion;
    // safeStorage 临时不可用时保留磁盘原有密文与 decryptFailed 状态，会话态不持久化 confirmedEndpoint。
    applyBindingOnSave(slot, binding, false);
    if (options?.presetToRemember) {
      rememberKnownPreset(options.presetToRemember, false);
    }
    return attachStatusMetadata(
      slot,
      {
        hasKey: true,
        storageMode: 'session-only',
        canPersist: false,
        secretVersion: slot.sessionVersion,
      },
      normalized,
    );
  };

  const clearValue = (slot: SecretSlot): AISecretStatusWithMeta => {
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

  const saveMainApiKey = (
    apiKey: string,
    binding?: AISecretEndpointBinding | null,
  ): AISecretStatusWithMeta => {
    const normalizedBinding = normalizeEndpointBinding(binding);
    const presetKey = normalizeProviderPresetKey(normalizedBinding?.providerPreset);
    if (presetKey) {
      const targetSlot = getOrCreatePresetSlot(presetKey);
      const saved = saveValue(targetSlot, apiKey, normalizedBinding, {
        label: 'AI API Key',
        presetToRemember: presetKey,
      });
      if (
        saved.storageMode === 'session-only'
        && isLegacyCompatibleWithPreset(presetKey)
        && legacyKeySlot.decryptFailed
      ) {
        return { ...saved, decryptFailed: true };
      }
      return saved;
    }
    return saveValue(legacyKeySlot, apiKey, binding, { label: 'AI API Key' });
  };

  const clearMainApiKey = (providerPreset?: string): AISecretStatusWithMeta => {
    const normalizedPreset = normalizeProviderPresetKey(providerPreset);
    if (normalizedPreset) {
      const presetSlot = getOrCreatePresetSlot(normalizedPreset);
      const presetHadIndependentPresence = slotHasAnyPresence(presetSlot);
      const preClearVersion = getCurrentSecretVersion(resolveSlotForRead(normalizedPreset));
      const legacyBinding = readConfirmedEndpoint(legacyKeySlot);
      const legacyExplicitlyBoundToPreset =
        Boolean(legacyBinding)
        && normalizeProviderPresetKey(legacyBinding?.providerPreset) === normalizedPreset;
      const shouldAlsoClearLegacy =
        isLegacyCompatibleWithPreset(normalizedPreset)
        && (legacyExplicitlyBoundToPreset || !presetHadIndependentPresence);

      const cleared = clearValue(presetSlot);
      let nextVersion = cleared.secretVersion;
      if (shouldAlsoClearLegacy) {
        const legacyCleared = clearValue(legacyKeySlot);
        nextVersion = Math.max(
          nextVersion,
          getNextSecretVersion(preClearVersion),
          legacyCleared.secretVersion,
        );
      }
      if (nextVersion > cleared.secretVersion) {
        presetSlot.sessionVersion = nextVersion;
        if (cleared.storageMode === 'safe-storage') {
          try {
            persistentStore?.set(presetSlot.versionKey, nextVersion);
          } catch {
            // Ignore version persistence failure while keeping monotonic sessionVersion.
          }
        }
        return {
          ...cleared,
          secretVersion: nextVersion,
        };
      }
      return cleared;
    }
    const targetSlot = resolveSlotForRead();
    return clearValue(targetSlot);
  };

  return {
    readApiKey: (providerPreset) => readValue(resolveSlotForRead(providerPreset)),
    readApiKeySnapshot: (providerPreset) => buildSnapshot(resolveSlotForRead(providerPreset)),
    getStatus: (providerPreset) => buildMainStatusWithPresets(providerPreset),
    saveApiKey: saveMainApiKey,
    clearApiKey: clearMainApiKey,
    readSearchApiKey: () => readValue(searchKeySlot),
    readSearchApiKeySnapshot: () => buildSnapshot(searchKeySlot),
    saveSearchApiKey: (apiKey) => saveValue(searchKeySlot, apiKey, undefined, { label: 'Tavily API Key' }),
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

  ipcMain.handle('ai-secret:status', (event, providerPreset?: unknown) => {
    assertMainWindowSender(event, 'ai-secret:status');
    return aiSecretStore?.getStatus(typeof providerPreset === 'string' ? providerPreset : undefined);
  });
  ipcMain.handle('ai-secret:save', (event, apiKey: string, binding?: AISecretEndpointBinding | null) => {
    assertMainWindowSender(event, 'ai-secret:save');
    return aiSecretStore?.saveApiKey(apiKey, binding);
  });
  ipcMain.handle('ai-secret:clear', (event, providerPreset?: unknown) => {
    assertMainWindowSender(event, 'ai-secret:clear');
    return aiSecretStore?.clearApiKey(typeof providerPreset === 'string' ? providerPreset : undefined);
  });
  ipcMain.handle('ai-search-secret:status', (event) => {
    assertMainWindowSender(event, 'ai-search-secret:status');
    return aiSecretStore?.readSearchApiKeySnapshot().status;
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
