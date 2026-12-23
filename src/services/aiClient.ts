import { getElectronAPIWithAIStream } from '../types/aiStream';

export interface AIClientService {
  cancelRun: (runId: string) => Promise<boolean>;
}

export const createAIClientService = (): AIClientService => ({
  cancelRun: async (runId) => {
    const normalizedRunId = typeof runId === 'string' ? runId.trim() : '';
    if (!normalizedRunId) {
      return false;
    }

    const electronAPI = getElectronAPIWithAIStream();
    if (!electronAPI?.aiCancelRun) {
      return false;
    }

    try {
      return await electronAPI.aiCancelRun(normalizedRunId);
    } catch {
      return false;
    }
  },
});

export const aiClientService = createAIClientService();
