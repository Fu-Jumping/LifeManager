import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  createInMemorySecretBackend,
  createMobileSecretStore,
  type SecretStorageBackend,
} from '@/storage/secretStore';

describe('createMobileSecretStore 移动端安全密钥库', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('支持保存、掩码预览、清除 API Key 并单调递增版本号', async () => {
    const store = createMobileSecretStore({ backend: createInMemorySecretBackend() });

    const initial = await store.getApiKeyStatus();
    expect(initial.hasKey).toBe(false);
    expect(initial.secretVersion).toBe(1);
    expect(initial.decryptFailed).toBe(false);
    expect(await store.getMaskedApiKeyPreview()).toBeNull();
    expect(await store.getRawApiKey()).toBeNull();

    const saved = await store.saveApiKey('  sk-qingzhu-1234567890  ');
    expect(saved.hasKey).toBe(true);
    expect(saved.secretVersion).toBe(2);
    expect(await store.getRawApiKey()).toBe('sk-qingzhu-1234567890');
    expect(await store.getMaskedApiKeyPreview()).toBe('sk-q****7890');

    await store.saveApiKey('shortkey');
    expect(await store.getMaskedApiKeyPreview()).toBe('****');
    await store.saveApiKey('1234567890');
    expect(await store.getMaskedApiKeyPreview()).toBe('****');
    await store.saveApiKey('12345678901');
    expect(await store.getMaskedApiKeyPreview()).toBe('12****01');
    await store.saveApiKey('123456789012');
    expect(await store.getMaskedApiKeyPreview()).toBe('12****12');
    await store.saveApiKey('1234567890123');
    expect(await store.getMaskedApiKeyPreview()).toBe('1234****0123');

    const clearedByWhitespace = await store.saveApiKey('   ');
    expect(clearedByWhitespace.hasKey).toBe(false);
    expect(clearedByWhitespace.secretVersion).toBe(8);
    expect(await store.getRawApiKey()).toBeNull();

    await store.saveApiKey('sk-readded-abcdef1234');
    const cleared = await store.clearApiKey();
    expect(cleared.hasKey).toBe(false);
    expect(cleared.secretVersion).toBe(10);
    expect(await store.getRawApiKey()).toBeNull();
  });

  it('并发 saveApiKey/clearApiKey 严格串行并单调递增版本号，且 readVersion 读取失败不缓存默认 1', async () => {
    const rawMap = new Map<string, string>();
    let failVersionRead = true;
    rawMap.set('qingzhu.ai.secret_version', '5');

    const backend: SecretStorageBackend = {
      storageMode: 'safe-storage',
      canPersist: true,
      async getItem(key) {
        if (key === 'qingzhu.ai.secret_version' && failVersionRead) {
          throw new Error('transient keychain error');
        }
        return rawMap.get(key) ?? null;
      },
      async setItem(key, value) {
        await new Promise((resolve) => setTimeout(resolve, 5));
        rawMap.set(key, value);
      },
      async deleteItem(key) {
        await new Promise((resolve) => setTimeout(resolve, 5));
        rawMap.delete(key);
      },
    };

    const store = createMobileSecretStore({ backend });
    const failedStatus = await store.getApiKeyStatus();
    expect(failedStatus.secretVersion).toBe(1);
    expect(failedStatus.decryptFailed).toBe(true);

    // 恢复后应重新读取到持久化的版本 5，而不是被错误缓存为 1
    failVersionRead = false;
    const recoveredStatus = await store.getApiKeyStatus();
    expect(recoveredStatus.secretVersion).toBe(5);
    expect(recoveredStatus.decryptFailed).toBe(false);

    const results = await Promise.all([
      store.saveApiKey('sk-concurrent-key-0001'),
      store.saveApiKey('sk-concurrent-key-0002'),
      store.clearApiKey(),
    ]);
    expect(results.map((r) => r.secretVersion)).toEqual([6, 7, 8]);
    expect(await store.getRawApiKey()).toBeNull();
  });

  it('支持 webSearchKey 与按设备隔离的 syncToken 存取和清除', async () => {
    const store = createMobileSecretStore({ backend: createInMemorySecretBackend() });

    expect(await store.getWebSearchKey()).toBeNull();
    await store.saveWebSearchKey('  tvly-search-secret  ');
    expect(await store.getWebSearchKey()).toBe('tvly-search-secret');
    await store.saveWebSearchKey('   ');
    expect(await store.getWebSearchKey()).toBeNull();

    // 验证可能发生字符替换碰撞的设备标识仍然完全隔离
    await store.saveSyncToken('desktop/a', 'token-alpha');
    await store.saveSyncToken('desktop_a', 'token-beta');
    await store.saveSyncToken('书房电脑-01', 'token-gamma');

    expect(await store.getSyncToken('desktop/a')).toBe('token-alpha');
    expect(await store.getSyncToken('desktop_a')).toBe('token-beta');
    expect(await store.getSyncToken('书房电脑-01')).toBe('token-gamma');

    await store.clearSyncToken('desktop/a');
    expect(await store.getSyncToken('desktop/a')).toBeNull();
    expect(await store.getSyncToken('desktop_a')).toBe('token-beta');

    await store.saveSyncToken('desktop_a', '  ');
    expect(await store.getSyncToken('desktop_a')).toBeNull();
  });

  it('在原生安全存储可用时跨实例保留密钥与版本号，并在读取失败时标明 decryptFailed', async () => {
    const rawMap = new Map<string, string>();
    const persistentBackend: SecretStorageBackend = {
      storageMode: 'safe-storage',
      canPersist: true,
      async getItem(key) {
        return rawMap.get(key) ?? null;
      },
      async setItem(key, value) {
        rawMap.set(key, value);
      },
      async deleteItem(key) {
        rawMap.delete(key);
      },
    };

    const first = createMobileSecretStore({ backend: persistentBackend });
    await first.saveApiKey('sk-persist-99887766');
    const second = createMobileSecretStore({ backend: persistentBackend });
    const status = await second.getApiKeyStatus();
    expect(status.hasKey).toBe(true);
    expect(status.storageMode).toBe('safe-storage');
    expect(status.canPersist).toBe(true);
    expect(status.secretVersion).toBe(2);
    expect(await second.getRawApiKey()).toBe('sk-persist-99887766');

    const brokenBackend: SecretStorageBackend = {
      storageMode: 'safe-storage',
      canPersist: true,
      async getItem() {
        throw new Error('Keychain unavailable');
      },
      async setItem() {
        throw new Error('Keychain unavailable');
      },
      async deleteItem() {
        throw new Error('Keychain unavailable');
      },
    };
    const brokenStore = createMobileSecretStore({ backend: brokenBackend });
    const brokenStatus = await brokenStore.getApiKeyStatus();
    expect(brokenStatus.hasKey).toBe(false);
    expect(brokenStatus.decryptFailed).toBe(true);
  });

  it('在测试环境无原生模块时自动回退内存存储，且绝不写入 SQLite 或 AsyncStorage/localStorage', async () => {
    const fallbackStore = createMobileSecretStore();
    await fallbackStore.saveApiKey('sk-fallback-11223344');
    await fallbackStore.saveWebSearchKey('ws-key-5566');
    await fallbackStore.saveSyncToken('dev-1', 'sync-tok-7788');

    const status = await fallbackStore.getApiKeyStatus();
    expect(status.hasKey).toBe(true);
    expect(status.storageMode).toBe('session-only');
    expect(status.canPersist).toBe(false);
    expect(window.localStorage.length).toBe(0);

    const sourcePath = path.resolve(__dirname, '..', 'secretStore.ts');
    const sourceText = readFileSync(sourcePath, 'utf8');
    expect(sourceText).not.toMatch(/expo-sqlite|sqliteDriver|AsyncStorage|localStorage/i);
  });
});
