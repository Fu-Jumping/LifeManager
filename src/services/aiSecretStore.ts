import type {
  AISecretEndpointBinding,
  AISecretStatus,
} from '../shared/ai/providerTypes';

export type AISecretStatusWithMeta = AISecretStatus & {
  maskedHint?: string;
  presetStatuses?: Record<string, AISecretStatusWithMeta>;
  targetProviderPreset?: string;
};

export interface AISecretStore {
  readStatus: () => Promise<AISecretStatusWithMeta>;
  save: (
    apiKey: string,
    binding?: AISecretEndpointBinding | null,
  ) => Promise<AISecretStatusWithMeta>;
  clear: (providerPreset?: string) => Promise<AISecretStatusWithMeta>;
}

export const AI_SECRET_STATUS_CHANGED_EVENT = 'lifemanager:ai-secret-status-changed';

const dispatchAISecretStatusChanged = (status: AISecretStatusWithMeta): void => {
  if (typeof window === 'undefined') {
    return;
  }

  window.dispatchEvent(
    new CustomEvent<AISecretStatusWithMeta>(AI_SECRET_STATUS_CHANGED_EVENT, {
      detail: status,
    }),
  );
};

export const createAISecretStore = (): AISecretStore => ({
  readStatus: async () => {
    if (!window.electronAPI?.aiSecretReadStatus) {
      throw new Error('aiSecretReadStatus is unavailable');
    }

    return await window.electronAPI.aiSecretReadStatus() as AISecretStatusWithMeta;
  },
  save: async (apiKey, binding) => {
    if (!window.electronAPI?.aiSecretSave) {
      throw new Error('aiSecretSave is unavailable');
    }

    const nextStatus = (binding !== undefined
      ? await window.electronAPI.aiSecretSave(apiKey, binding)
      : await window.electronAPI.aiSecretSave(apiKey)) as AISecretStatusWithMeta;
    const targetProviderPreset =
      binding?.providerPreset?.trim()
      || nextStatus.confirmedEndpoint?.providerPreset?.trim()
      || undefined;
    dispatchAISecretStatusChanged(
      targetProviderPreset && !nextStatus.targetProviderPreset
        ? { ...nextStatus, targetProviderPreset }
        : nextStatus,
    );
    return nextStatus;
  },
  clear: async (providerPreset) => {
    if (!window.electronAPI?.aiSecretClear) {
      throw new Error('aiSecretClear is unavailable');
    }

    const nextStatus = (providerPreset !== undefined
      ? await window.electronAPI.aiSecretClear(providerPreset)
      : await window.electronAPI.aiSecretClear()) as AISecretStatusWithMeta;
    const targetProviderPreset = providerPreset?.trim() || undefined;
    dispatchAISecretStatusChanged(
      targetProviderPreset && !nextStatus.targetProviderPreset
        ? { ...nextStatus, targetProviderPreset }
        : nextStatus,
    );
    return nextStatus;
  },
});

export const aiSecretStore = createAISecretStore();
