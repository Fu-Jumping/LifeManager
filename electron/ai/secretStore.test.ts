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

  it('SHELL-8: deletes stale persisted ciphertext, keeps session-only status, and prevents version regression or old-key resurrection on encrypt failure', () => {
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
      storageMode: 'safe-storage',
      canPersist: true,
      secretVersion: 1,
    });
    expect(persistentStore.data.get('ai.apiKey.encrypted')).toBeTruthy();

    // Runtime encryption failure while isEncryptionAvailable() still returns true
    shouldFailEncrypt = true;
    const fallbackStatus = secretStore.saveApiKey('sk-new-session');
    expect(fallbackStatus).toEqual({
      hasKey: true,
      storageMode: 'session-only',
      canPersist: false,
      secretVersion: 2,
    });

    // Stale ciphertext must be deleted immediately so restart never resurrects sk-old
    expect(persistentStore.delete).toHaveBeenCalledWith('ai.apiKey.encrypted');
    expect(persistentStore.data.has('ai.apiKey.encrypted')).toBe(false);

    // Subsequent status & snapshot queries stay consistent with session-only fallback
    expect(secretStore.readApiKey()).toBe('sk-new-session');
    expect(secretStore.getStatus()).toEqual({
      hasKey: true,
      storageMode: 'session-only',
      canPersist: false,
      secretVersion: 2,
    });
    expect(secretStore.readApiKeySnapshot()).toEqual({
      apiKey: 'sk-new-session',
      status: {
        hasKey: true,
        storageMode: 'session-only',
        canPersist: false,
        secretVersion: 2,
      },
    });

    // Search API key slot follows the exact same invariants
    shouldFailEncrypt = false;
    expect(secretStore.saveSearchApiKey('tvly-old').secretVersion).toBe(1);
    shouldFailEncrypt = true;
    expect(secretStore.saveSearchApiKey('tvly-new-session')).toEqual({
      hasKey: true,
      storageMode: 'session-only',
      canPersist: false,
      secretVersion: 2,
    });
    expect(persistentStore.data.has('ai.searchApiKey.encrypted')).toBe(false);
    expect(secretStore.readSearchApiKeySnapshot()).toEqual({
      apiKey: 'tvly-new-session',
      status: {
        hasKey: true,
        storageMode: 'session-only',
        canPersist: false,
        secretVersion: 2,
      },
    });

    // Simulated restart: old persisted keys must NOT resurrect, and versions must not regress
    shouldFailEncrypt = false;
    const restartedStore = createAiSecretStore({
      persistentStore,
      safeStorageImpl,
    });
    expect(restartedStore.readApiKey()).toBeNull();
    expect(restartedStore.getStatus()).toEqual({
      hasKey: false,
      storageMode: 'safe-storage',
      canPersist: true,
      secretVersion: 2,
    });
    expect(restartedStore.readSearchApiKey()).toBeNull();
    expect(restartedStore.readSearchApiKeySnapshot().status).toEqual({
      hasKey: false,
      storageMode: 'safe-storage',
      canPersist: true,
      secretVersion: 2,
    });

    // Saving again after encryption recovers restores safe-storage mode with monotonic version
    expect(secretStore.saveApiKey('sk-recovered')).toEqual({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
      secretVersion: 3,
    });
    expect(secretStore.getStatus()).toEqual({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
      secretVersion: 3,
    });
  });

  it('SHELL-8: preserves monotonic secretVersion via Math.max even when persistentStore.set fails during fallback', () => {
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
      storageMode: 'session-only',
      canPersist: false,
      secretVersion: 2,
    });
    expect(data.has('ai.apiKey.encrypted')).toBe(false);
    expect(data.get('ai.apiKey.version')).toBe(1);
    expect(secretStore.getStatus()).toEqual({
      hasKey: true,
      storageMode: 'session-only',
      canPersist: false,
      secretVersion: 2,
    });
    expect(secretStore.readApiKeySnapshot().status).toEqual({
      hasKey: true,
      storageMode: 'session-only',
      canPersist: false,
      secretVersion: 2,
    });
  });

  it('AI-045: persists confirmedEndpoint binding on saveApiKey, preserves it on single-arg save, and clears on clearApiKey', () => {
    const persistentStore = createMemoryStore();
    const secretStore = createAiSecretStore({
      persistentStore,
      safeStorageImpl: {
        isEncryptionAvailable: () => true,
        encryptString: (value: string) => Buffer.from(`enc:${value}`, 'utf-8'),
        decryptString: (value: Buffer) => value.toString('utf-8').replace(/^enc:/, ''),
      },
    });

    const binding = { providerPreset: 'openai', endpointKey: 'https://api.openai.com/v1' };
    expect(secretStore.saveApiKey('sk-bound', binding)).toMatchObject({
      hasKey: true,
      confirmedEndpoint: binding,
    });
    expect(persistentStore.data.get('ai.apiKey.confirmedEndpoint')).toEqual(binding);

    // Single-arg save keeps existing binding
    expect(secretStore.saveApiKey('sk-rotated')).toMatchObject({
      hasKey: true,
      confirmedEndpoint: binding,
    });
    expect(secretStore.getStatus().confirmedEndpoint).toEqual(binding);

    // Clear removes binding metadata
    expect(secretStore.clearApiKey().confirmedEndpoint).toBeUndefined();
    expect(persistentStore.data.has('ai.apiKey.confirmedEndpoint')).toBe(false);
  });

  it('AI-064: retains ciphertext and flags decryptFailed on transient decrypt error, and persists versionKey on session-only stale delete', () => {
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

    // Recovery succeeds and clears decryptFailed
    failDecrypt = false;
    expect(secretStore.readApiKey()).toBe('sk-persist');
    expect(secretStore.getStatus().decryptFailed).toBeUndefined();

    // session-only save deleting stale ciphertext persists monotonic versionKey
    encryptionAvailable = false;
    const status = secretStore.saveApiKey('sk-session-override');
    expect(status.secretVersion).toBe(2);
    expect(persistentStore.data.has('ai.apiKey.encrypted')).toBe(false);
    expect(persistentStore.data.get('ai.apiKey.version')).toBe(2);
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
});
