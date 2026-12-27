import { getElectronAPIWithAIStream } from '../types/aiStream';

export interface AIClientService {
  cancelRun: (runId: string) => Promise<boolean>;
}

/**
 * @deprecated 历史兼容封装（AI-173）：生产取消运行链路已收口至 `aiAgentBridge.cancelAgentRun`。
 * 保留导出仅兼容 `invokeCancelRun` 缺失回退与既有测试模拟。
 */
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
