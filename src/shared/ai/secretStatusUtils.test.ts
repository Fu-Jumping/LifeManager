import { describe, expect, it } from 'vitest';
import {
  mergeAISecretStatusEvent,
  resolveSecretStatusForProvider,
  type AISecretStatusSnapshot,
} from './secretStatusUtils';

describe('secretStatusUtils', () => {
  const baseMultiPresetStatus: AISecretStatusSnapshot = {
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
      openai: {
        hasKey: true,
        storageMode: 'safe-storage',
        canPersist: true,
        secretVersion: 1,
        confirmedEndpoint: {
          providerPreset: 'openai',
          endpointKey: 'https://api.openai.com/v1',
        },
      },
    },
  };

  it('merges single-preset clear event without clobbering unrelated active provider preset', () => {
    const merged = mergeAISecretStatusEvent(baseMultiPresetStatus, {
      hasKey: false,
      storageMode: 'safe-storage',
      canPersist: true,
      secretVersion: 2,
      targetProviderPreset: 'openai',
    });

    expect(merged.needsRefresh).toBe(false);
    expect(resolveSecretStatusForProvider(merged.status, 'deepseek')).toMatchObject({
      hasKey: true,
      secretVersion: 2,
    });
    expect(resolveSecretStatusForProvider(merged.status, 'openai')).toMatchObject({
      hasKey: false,
      secretVersion: 2,
    });
    expect(resolveSecretStatusForProvider(merged.status, 'anthropic')).toMatchObject({
      hasKey: false,
      secretVersion: 0,
    });
  });

  it('requests refresh and preserves existing presetStatuses when an untargeted clear event arrives', () => {
    const merged = mergeAISecretStatusEvent(baseMultiPresetStatus, {
      hasKey: false,
      storageMode: 'safe-storage',
      canPersist: true,
      secretVersion: 3,
    });

    expect(merged.needsRefresh).toBe(true);
    expect(resolveSecretStatusForProvider(merged.status, 'deepseek')?.hasKey).toBe(true);
  });

  it('keeps legacy single-status compatibility when no preset metadata is present', () => {
    const legacy: AISecretStatusSnapshot = {
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
      secretVersion: 1,
    };
    expect(resolveSecretStatusForProvider(legacy, 'deepseek')).toEqual(legacy);
  });
});
