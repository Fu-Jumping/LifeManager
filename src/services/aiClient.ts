import type {
  AIAssistantCoachInput,
  AIAssistantCoachResponse,
  AIAssistantParseInput,
  AIAssistantParseResult,
} from '../types/ai';

export interface AIClientService {
  parseInput: (
    input: AIAssistantParseInput,
  ) => Promise<AIAssistantParseResult>;
  runCoach: (
    input: AIAssistantCoachInput,
  ) => Promise<AIAssistantCoachResponse>;
}

export const createAIClientService = (): AIClientService => ({
  parseInput: async (input) => {
    if (!window.electronAPI?.aiParseInput) {
      throw new Error('aiParseInput is unavailable');
    }

    return window.electronAPI.aiParseInput(input);
  },
  runCoach: async (input) => {
    if (!window.electronAPI?.aiCoach) {
      throw new Error('aiCoach is unavailable');
    }

    return window.electronAPI.aiCoach(input);
  },
});

export const aiClientService = createAIClientService();
