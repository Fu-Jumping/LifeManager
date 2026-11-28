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
import type { AIChatStreamEvent } from '../types/aiStream';
import { getElectronAPIWithAIStream } from '../types/aiStream';

/** 流式消费选项：runId 关联订阅 ai:stream-delta 通道，onDelta 接收全部事件。 */
export interface AIClientStreamOptions {
  runId: string;
  onDelta: (event: AIChatStreamEvent) => void;
}

/**
 * 订阅 runId 流事件并执行 invoke；结束（含失败）后自动退订，避免泄漏。
 * 无 preload 订阅能力（旧桥接/非 Electron 环境）时直接 invoke（整段兜底）。
 */
const withStreamSubscription = async <T>(
  stream: AIClientStreamOptions | undefined,
  invoke: () => Promise<T>,
): Promise<T> => {
  const electronAPI = getElectronAPIWithAIStream();
  const runId = stream?.runId?.trim();
  if (!electronAPI?.aiStreamSubscribe || !stream || !runId) {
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
});

export const aiClientService = createAIClientService();
