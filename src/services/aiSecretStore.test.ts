import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AI_SECRET_STATUS_CHANGED_EVENT,
  aiSecretStore,
  createAISecretStore,
  type AISecretStatusWithMeta,
} from './aiSecretStore';

describe('aiSecretStore', () => {
  const originalElectronAPI = window.electronAPI;

  afterEach(() => {
    window.electronAPI = originalElectronAPI;
    vi.restoreAllMocks();
  });

  it('forwards optional providerPreset to window.electronAPI.aiSecretClear and keeps 0-arg call when omitted', async () => {
    const mockStatus: AISecretStatusWithMeta = {
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
      secretVersion: 2,
      confirmedEndpoint: {
        providerPreset: 'deepseek',
        endpointKey: 'https://api.deepseek.com/v1',
      },
      presetStatuses: {
        deepseek: {
          hasKey: true,
          storageMode: 'safe-storage',
          canPersist: true,
          secretVersion: 2,
          confirmedEndpoint: {
            providerPreset: 'deepseek',
            endpointKey: 'https://api.deepseek.com/v1',
          },
        },
      },
    };
    const aiSecretClear = vi.fn(async () => mockStatus);
    window.electronAPI = {
      ...(originalElectronAPI ?? {}),
      aiSecretClear,
    } as typeof window.electronAPI;

    const dispatched: AISecretStatusWithMeta[] = [];
    const listener = (event: Event) => {
      dispatched.push((event as CustomEvent<AISecretStatusWithMeta>).detail);
    };
    window.addEventListener(AI_SECRET_STATUS_CHANGED_EVENT, listener);
    try {
      const store = createAISecretStore();
      const presetCleared = await store.clear('openai');
      expect(presetCleared).toEqual(mockStatus);
      expect(aiSecretClear).toHaveBeenNthCalledWith(1, 'openai');

      const defaultCleared = await aiSecretStore.clear();
      expect(defaultCleared).toEqual(mockStatus);
      expect(aiSecretClear).toHaveBeenNthCalledWith(2);
      expect(aiSecretClear.mock.calls[1]).toHaveLength(0);
      expect(dispatched).toHaveLength(2);
      expect(dispatched[0]?.targetProviderPreset).toBe('openai');
      expect(dispatched[1]?.targetProviderPreset).toBeUndefined();
    } finally {
      window.removeEventListener(AI_SECRET_STATUS_CHANGED_EVENT, listener);
    }
  });
});
