import type {
  AIAssistantCoachInput,
  AIAssistantCoachResponse,
  AIAssistantParseInput,
  AIAssistantParseResult,
  AIFreeformChatInput,
  AIFreeformChatResponse,
  AIRecallAnswerInput,
  AIRecallAnswerResponse,
  AIReflectionLetterInput,
  AIReflectionLetterResponse,
} from '../types/ai';
import type {
  AIChatStreamEvent,
  AIWebSearchIpcResult,
} from '../types/aiStream';
import { getElectronAPIWithAIStream } from '../types/aiStream';

/** 运行/流式消费选项：runId 关联取消与增量订阅；缺省 onDelta 时走非流式仍透传 runId。 */
export interface AIClientStreamOptions {
  runId: string;
  onDelta?: (event: AIChatStreamEvent) => void;
}

/**
 * 订阅 runId 流事件并执行 invoke；结束（含失败）后自动退订，避免泄漏。
 * 无 preload 订阅能力或未传 onDelta（非流式/旧桥接）时直接 invoke（仍透传 runId）。
 */
const withStreamSubscription = async <T>(
  stream: AIClientStreamOptions | undefined,
  invoke: () => Promise<T>,
): Promise<T> => {
  const electronAPI = getElectronAPIWithAIStream();
  const runId = stream?.runId?.trim();
  if (!electronAPI?.aiStreamSubscribe || !stream || !runId || !stream.onDelta) {
    return invoke();
  }

  const unsubscribe = electronAPI.aiStreamSubscribe(runId, stream.onDelta);
  try {
    return await invoke();
  } finally {
    unsubscribe();
  }
};

export interface AIClientService {
  parseInput: (
    input: AIAssistantParseInput,
    stream?: AIClientStreamOptions,
  ) => Promise<AIAssistantParseResult>;
  runCoach: (
    input: AIAssistantCoachInput,
    stream?: AIClientStreamOptions,
  ) => Promise<AIAssistantCoachResponse>;
  runFreeformChat: (
    input: AIFreeformChatInput,
    stream?: AIClientStreamOptions,
  ) => Promise<AIFreeformChatResponse>;
  runRecallAnswer: (
    input: AIRecallAnswerInput,
    stream?: AIClientStreamOptions,
  ) => Promise<AIRecallAnswerResponse>;
  runReflection: (
    input: AIReflectionLetterInput,
    stream?: AIClientStreamOptions,
  ) => Promise<AIReflectionLetterResponse>;
  webSearch: (
    input: { query: string },
    runId?: string,
  ) => Promise<AIWebSearchIpcResult>;
  cancelRun: (runId: string) => Promise<boolean>;
}

export const createAIClientService = (): AIClientService => ({
  parseInput: async (input, stream) => {
    const electronAPI = getElectronAPIWithAIStream();
    if (!electronAPI?.aiParseInput) {
      throw new Error('aiParseInput is unavailable');
    }

    return withStreamSubscription(stream, () =>
      electronAPI.aiParseInput!(input, stream?.runId));
  },
  runCoach: async (input, stream) => {
    const electronAPI = getElectronAPIWithAIStream();
    if (!electronAPI?.aiCoach) {
      throw new Error('aiCoach is unavailable');
    }

    return withStreamSubscription(stream, () =>
      electronAPI.aiCoach!(input, stream?.runId));
  },
  runFreeformChat: async (input, stream) => {
    const electronAPI = getElectronAPIWithAIStream();
    if (!electronAPI?.aiFreeformChat) {
      throw new Error('aiFreeformChat is unavailable');
    }

    return withStreamSubscription(stream, () =>
      electronAPI.aiFreeformChat!(input, stream?.runId));
  },
  runRecallAnswer: async (input, stream) => {
    const electronAPI = getElectronAPIWithAIStream();
    if (!electronAPI?.aiRecallAnswer) {
      throw new Error('aiRecallAnswer is unavailable');
    }

    return withStreamSubscription(stream, () =>
      electronAPI.aiRecallAnswer!(input, stream?.runId));
  },
  runReflection: async (input, stream) => {
    const electronAPI = getElectronAPIWithAIStream();
    if (!electronAPI?.aiGenerateReflectionLetter) {
      throw new Error('aiGenerateReflectionLetter is unavailable');
    }

    return withStreamSubscription(stream, () =>
      electronAPI.aiGenerateReflectionLetter!(input, stream?.runId));
  },
  webSearch: async (input, runId) => {
    const electronAPI = getElectronAPIWithAIStream();
    if (!electronAPI?.aiWebSearch) {
      return {
        ok: false,
        status: 'unavailable',
        message: '联网搜索桥接不可用。',
        answer: '',
        citations: [],
      };
    }

    const normalizedRunId = typeof runId === 'string' && runId.trim()
      ? runId.trim()
      : undefined;
    return electronAPI.aiWebSearch(
      normalizedRunId ? { query: input.query, runId: normalizedRunId } : { query: input.query },
      normalizedRunId,
    );
  },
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
