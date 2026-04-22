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
});
