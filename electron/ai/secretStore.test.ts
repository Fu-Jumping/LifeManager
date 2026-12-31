// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createAiSecretStore } from './secretStore';

const createMemoryStore = () => {
  const data = new Map<string, unknown>();

  return {
    data,
    get: vi.fn((key: string) => data.get(key)),
    set: vi.fn((key: string, value: unknown) => {
      data.set(key, value);
    }),
    delete: vi.fn((key: string) => {
      data.delete(key);
    }),
  };
};

describe('AI secret store', () => {
  it('persists an encrypted API key when safe storage is available', () => {
    const persistentStore = createMemoryStore();
    const secretStore = createAiSecretStore({
      persistentStore,
      safeStorageImpl: {
        isEncryptionAvailable: () => true,
        encryptString: (value: string) => Buffer.from(`enc:${value}`, 'utf-8'),
        decryptString: (value: Buffer) =>
          value.toString('utf-8').replace(/^enc:/, ''),
      },
    });

    expect(secretStore.getStatus()).toEqual({
      hasKey: false,
      storageMode: 'safe-storage',
      canPersist: true,
      secretVersion: 0,
    });

    secretStore.saveApiKey(' sk-live ');

    expect(persistentStore.set).toHaveBeenCalledWith(
      'ai.apiKey.encrypted',
      Buffer.from('enc:sk-live', 'utf-8').toString('base64'),
    );
    expect(secretStore.readApiKey()).toBe('sk-live');
    expect(secretStore.getStatus()).toEqual({
      hasKey: true,
      maskedHint: '••••',
      storageMode: 'safe-storage',
      canPersist: true,
      secretVersion: 1,
    });

    secretStore.clearApiKey();

    expect(persistentStore.delete).toHaveBeenCalledWith('ai.apiKey.encrypted');
    expect(secretStore.readApiKey()).toBeNull();
  });

  it('falls back to session-only storage when safe storage is unavailable', () => {
    const persistentStore = createMemoryStore();
    const secretStore = createAiSecretStore({
      persistentStore,
      safeStorageImpl: {
        isEncryptionAvailable: () => false,
        encryptString: vi.fn(),
        decryptString: vi.fn(),
      },
    });

    secretStore.saveApiKey('sk-session');

    expect(persistentStore.set).not.toHaveBeenCalled();
    expect(secretStore.readApiKey()).toBe('sk-session');
    expect(secretStore.getStatus()).toEqual({
      hasKey: true,
      maskedHint: 'sk-••••sion',
      storageMode: 'session-only',
      canPersist: false,
      secretVersion: 1,
    });

    const reloadedStore = createAiSecretStore({
      persistentStore,
      safeStorageImpl: {
        isEncryptionAvailable: () => false,
        encryptString: vi.fn(),
        decryptString: vi.fn(),
      },
    });

    expect(reloadedStore.readApiKey()).toBeNull();
    expect(reloadedStore.getStatus()).toEqual({
      hasKey: false,
      storageMode: 'session-only',
      canPersist: false,
      secretVersion: 0,
    });
  });

  it('bumps the secret version whenever the local key changes', () => {
    const persistentStore = createMemoryStore();
    const secretStore = createAiSecretStore({
      persistentStore,
      safeStorageImpl: {
        isEncryptionAvailable: () => true,
        encryptString: (value: string) => Buffer.from(`enc:${value}`, 'utf-8'),
        decryptString: (value: Buffer) =>
          value.toString('utf-8').replace(/^enc:/, ''),
      },
    });

    expect(secretStore.saveApiKey('sk-one').secretVersion).toBe(1);
    expect(secretStore.saveApiKey('sk-two').secretVersion).toBe(2);
    expect(secretStore.clearApiKey().secretVersion).toBe(3);
    expect(secretStore.getStatus().secretVersion).toBe(3);
  });

  it('UV-06: preserves persisted ciphertext on encrypt failure and keeps session-only fallback with maskedHint', () => {
    const persistentStore = createMemoryStore();
    let shouldFailEncrypt = false;
    const safeStorageImpl = {
      isEncryptionAvailable: () => true,
      encryptString: (value: string) => {
        if (shouldFailEncrypt) {
          throw new Error('DPAPI encrypt failed');
        }
        return Buffer.from(`enc:${value}`, 'utf-8');
      },
      decryptString: (value: Buffer) =>
        value.toString('utf-8').replace(/^enc:/, ''),
    };

    const secretStore = createAiSecretStore({
      persistentStore,
      safeStorageImpl,
    });

    expect(secretStore.saveApiKey('sk-old')).toEqual({
      hasKey: true,
      maskedHint: '••••',
      storageMode: 'safe-storage',
      canPersist: true,
      secretVersion: 1,
    });
    expect(persistentStore.data.get('ai.apiKey.encrypted')).toBeTruthy();

    // Runtime encryption failure must NOT delete existing disk ciphertext
    shouldFailEncrypt = true;
    const fallbackStatus = secretStore.saveApiKey('sk-new-session');
    expect(fallbackStatus).toEqual({
      hasKey: true,
      maskedHint: 'sk-••••sion',
      storageMode: 'session-only',
      canPersist: false,
      secretVersion: 2,
    });

    expect(persistentStore.delete).not.toHaveBeenCalledWith('ai.apiKey.encrypted');
    expect(persistentStore.data.has('ai.apiKey.encrypted')).toBe(true);

    // Subsequent status & snapshot queries reflect session-only fallback
    expect(secretStore.readApiKey()).toBe('sk-new-session');
    expect(secretStore.getStatus()).toEqual({
      hasKey: true,
      maskedHint: 'sk-••••sion',
      storageMode: 'session-only',
      canPersist: false,
      secretVersion: 2,
    });
    expect(secretStore.readApiKeySnapshot()).toEqual({
      apiKey: 'sk-new-session',
      status: {
        hasKey: true,
        maskedHint: 'sk-••••sion',
        storageMode: 'session-only',
        canPersist: false,
        secretVersion: 2,
      },
    });

    // Search API key slot follows the exact same invariants & throws Tavily-specific label on invalid key
    expect(() => secretStore.saveSearchApiKey('')).toThrow('Tavily API Key');
    shouldFailEncrypt = false;
    expect(secretStore.saveSearchApiKey('tvly-old').secretVersion).toBe(1);
    shouldFailEncrypt = true;
    expect(secretStore.saveSearchApiKey('tvly-new-session')).toEqual({
      hasKey: true,
      maskedHint: 'tvl••••sion',
      storageMode: 'session-only',
      canPersist: false,
      secretVersion: 2,
    });
    expect(persistentStore.data.has('ai.searchApiKey.encrypted')).toBe(true);

    // Simulated restart: persisted ciphertext remains intact and recoverable
    shouldFailEncrypt = false;
    const restartedStore = createAiSecretStore({
      persistentStore,
      safeStorageImpl,
    });
    expect(restartedStore.readApiKey()).toBe('sk-old');
    expect(restartedStore.readSearchApiKey()).toBe('tvly-old');

    // Saving again after encryption recovers restores safe-storage mode with monotonic version
    expect(secretStore.saveApiKey('sk-recovered')).toEqual({
      hasKey: true,
      maskedHint: 'sk-••••ered',
      storageMode: 'safe-storage',
      canPersist: true,
      secretVersion: 3,
    });
  });

  it('UV-06: preserves ciphertext and monotonic secretVersion even when persistentStore.set fails during fallback', () => {
    const data = new Map<string, unknown>();
    let failSet = false;
    const persistentStore = {
      get: vi.fn((key: string) => data.get(key)),
      set: vi.fn((key: string, value: unknown) => {
        if (failSet) {
          throw new Error('disk write failed');
        }
        data.set(key, value);
      }),
      delete: vi.fn((key: string) => {
        data.delete(key);
      }),
    };

    let failEncrypt = false;
    const secretStore = createAiSecretStore({
      persistentStore,
      safeStorageImpl: {
        isEncryptionAvailable: () => true,
        encryptString: (value: string) => {
          if (failEncrypt) {
            throw new Error('encrypt error');
          }
          return Buffer.from(`enc:${value}`, 'utf-8');
        },
        decryptString: (value: Buffer) => value.toString('utf-8').replace(/^enc:/, ''),
      },
    });

    expect(secretStore.saveApiKey('sk-v1').secretVersion).toBe(1);
    failEncrypt = true;
    failSet = true;

    const status = secretStore.saveApiKey('sk-v2-session');
    expect(status).toEqual({
      hasKey: true,
      maskedHint: 'sk-••••sion',
      storageMode: 'session-only',
      canPersist: false,
      secretVersion: 2,
    });
    expect(data.has('ai.apiKey.encrypted')).toBe(true);
    expect(data.get('ai.apiKey.version')).toBe(1);
  });

  it('UV-08: isolates API keys by providerPreset while falling back to legacy slot without leaking across bound presets', () => {
    const persistentStore = createMemoryStore();
    const secretStore = createAiSecretStore({
      persistentStore,
      safeStorageImpl: {
        isEncryptionAvailable: () => true,
        encryptString: (value: string) => Buffer.from(`enc:${value}`, 'utf-8'),
        decryptString: (value: Buffer) => value.toString('utf-8').replace(/^enc:/, ''),
      },
    });

    // Legacy key with no binding stays readable as fallback
    secretStore.saveApiKey('sk-legacy-unbound');
    expect(secretStore.readApiKey('deepseek')).toBe('sk-legacy-unbound');

    // Preset-bound save writes to isolated preset slot
    const openaiBinding = { providerPreset: 'openai', endpointKey: 'https://api.openai.com/v1' };
    expect(secretStore.saveApiKey('sk-openai-bound', openaiBinding)).toMatchObject({
      hasKey: true,
      confirmedEndpoint: openaiBinding,
    });
    expect(persistentStore.data.get('ai.apiKey.provider.openai.confirmedEndpoint')).toEqual(openaiBinding);

    const deepseekBinding = { providerPreset: 'deepseek', endpointKey: 'https://api.deepseek.com/v1' };
    secretStore.saveApiKey('sk-deepseek-bound', deepseekBinding);

    expect(secretStore.readApiKey('openai')).toBe('sk-openai-bound');
    expect(secretStore.readApiKey('deepseek')).toBe('sk-deepseek-bound');

    // Clearing openai does not affect deepseek
    secretStore.clearApiKey('openai');
    expect(secretStore.readApiKey('openai')).toBeNull();
    expect(secretStore.readApiKey('deepseek')).toBe('sk-deepseek-bound');
  });

  it('UV-06: retains ciphertext and decryptFailed on transient decrypt error and during session-only fallback without persisting confirmedEndpoint', () => {
    const persistentStore = createMemoryStore();
    let failDecrypt = false;
    let encryptionAvailable = true;
    const secretStore = createAiSecretStore({
      persistentStore,
      safeStorageImpl: {
        isEncryptionAvailable: () => encryptionAvailable,
        encryptString: (value: string) => Buffer.from(`enc:${value}`, 'utf-8'),
        decryptString: (value: Buffer) => {
          if (failDecrypt) {
            throw new Error('keychain locked');
          }
          return value.toString('utf-8').replace(/^enc:/, '');
        },
      },
    });

    secretStore.saveApiKey('sk-persist');
    failDecrypt = true;
    expect(secretStore.readApiKey()).toBeNull();
    expect(secretStore.getStatus()).toMatchObject({
      hasKey: false,
      decryptFailed: true,
      secretVersion: 1,
    });
    expect(persistentStore.data.has('ai.apiKey.encrypted')).toBe(true);

    // Session-only save while safeStorage unavailable keeps ciphertext, decryptFailed, and does NOT persist confirmedEndpoint
    encryptionAvailable = false;
    const sessionBinding = { providerPreset: 'openai', endpointKey: 'https://api.openai.com/v1' };
    const status = secretStore.saveApiKey('sk-session-override', sessionBinding);
    expect(status.storageMode).toBe('session-only');
    expect(status.decryptFailed).toBe(true);
    expect(persistentStore.data.has('ai.apiKey.encrypted')).toBe(true);
    expect(persistentStore.data.get('ai.apiKey.provider.openai.confirmedEndpoint')).toBeUndefined();
  });

  it('AI-186: rejects non-ASCII characters in API key with a clear message', () => {
    const secretStore = createAiSecretStore({
      persistentStore: createMemoryStore(),
      safeStorageImpl: {
        isEncryptionAvailable: () => true,
        encryptString: (v) => Buffer.from(v),
        decryptString: (v) => v.toString(),
      },
    });
    expect(() => secretStore.saveApiKey('sk-中文密钥')).toThrow('可见英文/ASCII');
    expect(() => secretStore.saveApiKey('sk-“fullwidth”')).toThrow('可见英文/ASCII');
  });

  it('preserves unbound legacy key when clearing an independent preset slot and keeps secretVersion monotonic', () => {
    const persistentStore = createMemoryStore();
    const secretStore = createAiSecretStore({
      persistentStore,
      safeStorageImpl: {
        isEncryptionAvailable: () => true,
        encryptString: (value: string) => Buffer.from(`enc:${value}`, 'utf-8'),
        decryptString: (value: Buffer) => value.toString('utf-8').replace(/^enc:/, ''),
      },
    });

    // Save an unbound legacy key, then save an isolated openai preset key
    secretStore.saveApiKey('sk-legacy-shared');
    secretStore.saveApiKey('sk-openai-only', {
      providerPreset: 'openai',
      endpointKey: 'https://api.openai.com/v1',
    });

    const clearedOpenAi = secretStore.clearApiKey('openai');
    expect(clearedOpenAi.hasKey).toBe(false);
    expect(clearedOpenAi.secretVersion).toBeGreaterThanOrEqual(2);
    // Unbound legacy key must remain intact for other presets that rely on legacy fallback
    expect(secretStore.readApiKey('zhipu')).toBe('sk-legacy-shared');

    // Clearing a legacy-backed preset (no own preset slot) clears legacy and keeps secretVersion monotonic (never 1 -> 0)
    const beforeLegacyClear = secretStore.getStatus('zhipu').secretVersion;
    const clearedLegacy = secretStore.clearApiKey('zhipu');
    expect(clearedLegacy.hasKey).toBe(false);
    expect(clearedLegacy.secretVersion).toBeGreaterThan(beforeLegacyClear);
    expect(secretStore.readApiKey('zhipu')).toBeNull();
  });
});
