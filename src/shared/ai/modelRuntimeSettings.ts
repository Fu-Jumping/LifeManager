import type {
  AIModelReasoningEffort,
  AIModelRuntimeMode,
  AIModelRuntimeSettings,
  AIReplyLength,
} from '../../types/ai';
import type { AIProviderCapabilitySnapshot, AIValidationSurface } from './providerTypes';

export const AI_REPLY_LENGTHS = ['concise', 'balanced', 'detailed'] as const;

export const isAIReplyLength = (value: unknown): value is AIReplyLength =>
  AI_REPLY_LENGTHS.includes(value as AIReplyLength);

/** 回复篇幅归一化：缺省或非法值默认回落「详尽」模式。 */
export const normalizeAIReplyLength = (
  value: unknown,
  fallback: AIReplyLength = 'detailed',
): AIReplyLength => (isAIReplyLength(value) ? value : fallback);

export const AI_EXPLICIT_REASONING_EFFORTS = ['low', 'medium', 'high'] as const;

export type AIExplicitReasoningEffort = (typeof AI_EXPLICIT_REASONING_EFFORTS)[number];

export const isExplicitAIReasoningEffort = (
  value: unknown,
): value is AIExplicitReasoningEffort =>
  AI_EXPLICIT_REASONING_EFFORTS.includes(value as AIExplicitReasoningEffort);

/** 持久化数据回落：缺省或非法值一律视为「跟随服务商默认」。 */
export const normalizeAIReasoningEffort = (
  value: unknown,
): AIModelReasoningEffort => (isExplicitAIReasoningEffort(value) ? value : 'default');

export interface ResolveAIModelRuntimeSettingsInput {
  mode: AIModelRuntimeMode;
  model: string;
  providerCapabilities?: AIProviderCapabilitySnapshot | null;
  surface?: AIValidationSurface;
  custom?: Partial<AIModelRuntimeSettings>;
}

interface AIModelRuntimePreset
  extends Omit<AIModelRuntimeSettings, 'mode' | 'model' | 'customParameters'> {
  maxTokens: number;
  contextWindow: number;
}

export const AI_MODEL_RUNTIME_PRESETS: Record<
  Exclude<AIModelRuntimeMode, 'custom'>,
  AIModelRuntimePreset
> = {
  fast: {
    temperature: 0.3,
    topP: 1,
    maxTokens: 2048,
    contextWindow: 16000,
    autoCollapseThinking: true,
  },
  standard: {
    temperature: 0.7,
    topP: 1,
    maxTokens: 4096,
    contextWindow: 32000,
    autoCollapseThinking: true,
  },
  deep: {
    temperature: 0.5,
    topP: 1,
    maxTokens: 8192,
    contextWindow: 128000,
    autoCollapseThinking: false,
  },
};

const supportsStreaming = (
  capabilities: AIProviderCapabilitySnapshot | null | undefined,
): boolean => capabilities?.supportsStreaming ?? capabilities?.streaming ?? false;

const resolveDeepReasoningParameters = (
  capabilities: AIProviderCapabilitySnapshot | null | undefined,
  surface: AIValidationSurface = 'chat-completions',
): Record<string, unknown> => {
  if (capabilities?.supportsReasoningEffort) {
    return surface === 'responses'
      ? { reasoning: { effort: 'high' } }
      : { reasoning_effort: 'high' };
  }

  if (capabilities?.supportsThinking && surface !== 'responses') {
    return { thinking: { type: 'enabled' } };
  }

  return {};
};

const createPresetSettings = (
  mode: Exclude<AIModelRuntimeMode, 'custom'>,
  model: string,
  providerCapabilities: AIProviderCapabilitySnapshot | null | undefined,
  surface?: AIValidationSurface,
): AIModelRuntimeSettings => {
  const preset = AI_MODEL_RUNTIME_PRESETS[mode];
  const customParameters = mode === 'deep'
    ? resolveDeepReasoningParameters(providerCapabilities, surface)
    : {};

  return {
    mode,
    model,
    ...preset,
    streaming: supportsStreaming(providerCapabilities),
    customParameters,
  };
};

const createCustomSettings = (
  model: string,
  custom: Partial<AIModelRuntimeSettings> | undefined,
): AIModelRuntimeSettings => ({
  ...AI_MODEL_RUNTIME_PRESETS.standard,
  ...custom,
  mode: 'custom',
  model: custom?.model ?? model,
  customParameters: {
    ...(custom?.customParameters ?? {}),
  },
});

export const resolveAIModelRuntimeSettings = (
  input: ResolveAIModelRuntimeSettingsInput,
): AIModelRuntimeSettings => {
  if (input.mode === 'custom') {
    return createCustomSettings(input.model, input.custom);
  }

  return createPresetSettings(
    input.mode,
    input.model,
    input.providerCapabilities,
    input.surface,
  );
};
