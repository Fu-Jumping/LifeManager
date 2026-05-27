import type { AIModelRuntimeMode, AIModelRuntimeSettings } from '../../types/ai';
import type { AIProviderCapabilitySnapshot } from './providerTypes';

export interface ResolveAIModelRuntimeSettingsInput {
  mode: AIModelRuntimeMode;
  model: string;
  providerCapabilities?: AIProviderCapabilitySnapshot | null;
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
): Record<string, unknown> => {
  if (capabilities?.supportsReasoningEffort) {
    return { reasoning_effort: 'high' };
  }

  if (capabilities?.supportsThinking) {
    return { thinking: { enabled: true } };
  }

  return {};
};

const createPresetSettings = (
  mode: Exclude<AIModelRuntimeMode, 'custom'>,
  model: string,
  providerCapabilities: AIProviderCapabilitySnapshot | null | undefined,
): AIModelRuntimeSettings => {
  const preset = AI_MODEL_RUNTIME_PRESETS[mode];
  const customParameters = mode === 'deep'
    ? resolveDeepReasoningParameters(providerCapabilities)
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

  return createPresetSettings(input.mode, input.model, input.providerCapabilities);
};
