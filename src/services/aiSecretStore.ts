import type {
  AISecretStatus,
  AISecretValueSnapshot,
} from '../shared/ai/providerTypes';

export interface AISecretStore {
  readStatus: () => Promise<AISecretStatus>;
  read: () => Promise<AISecretValueSnapshot>;
  save: (apiKey: string) => Promise<AISecretStatus>;
  clear: () => Promise<AISecretStatus>;
}

export const AI_SECRET_STATUS_CHANGED_EVENT = 'lifemanager:ai-secret-status-changed';

const dispatchAISecretStatusChanged = (status: AISecretStatus): void => {
  if (typeof window === 'undefined') {
    return;
  }

  window.dispatchEvent(
    new CustomEvent<AISecretStatus>(AI_SECRET_STATUS_CHANGED_EVENT, {
      detail: status,
    }),
  );
};

export const createAISecretStore = (): AISecretStore => ({
  readStatus: async () => {
    if (!window.electronAPI?.aiSecretReadStatus) {
      throw new Error('aiSecretReadStatus is unavailable');
    }

    return window.electronAPI.aiSecretReadStatus();
  },
  read: async () => {
    if (!window.electronAPI?.aiSecretRead) {
      throw new Error('aiSecretRead is unavailable');
    }

    return window.electronAPI.aiSecretRead();
  },
  save: async (apiKey) => {
    if (!window.electronAPI?.aiSecretSave) {
      throw new Error('aiSecretSave is unavailable');
    }

    const nextStatus = await window.electronAPI.aiSecretSave(apiKey);
    dispatchAISecretStatusChanged(nextStatus);
    return nextStatus;
  },
  clear: async () => {
    if (!window.electronAPI?.aiSecretClear) {
      throw new Error('aiSecretClear is unavailable');
    }

    const nextStatus = await window.electronAPI.aiSecretClear();
    dispatchAISecretStatusChanged(nextStatus);
    return nextStatus;
  },
});

export const aiSecretStore = createAISecretStore();
