import type {
  AIModelDiscoveryInput,
  AIModelDiscoveryResult,
} from '../shared/ai/providerTypes';

export interface AIModelDiscoveryService {
  listModels: (
    input: AIModelDiscoveryInput,
  ) => Promise<AIModelDiscoveryResult>;
}

export const createAIModelDiscoveryService = (): AIModelDiscoveryService => ({
  listModels: async (input) => {
    if (!window.electronAPI?.aiListModels) {
      throw new Error('aiListModels is unavailable');
    }

    return window.electronAPI.aiListModels(input);
  },
});

export const aiModelDiscoveryService = createAIModelDiscoveryService();
