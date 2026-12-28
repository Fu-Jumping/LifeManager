import type { AIProviderPreset, AIValidationSurface } from '../../src/shared/ai/providerTypes';
import type { AIModelReasoningEffort } from '../../src/types/ai';
import type { ProviderValidationRequest } from './providerRegistry';
import type { ProviderStreamDeltaCallbacks } from './providers/structuredOutput';

export interface AgentToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  strict?: boolean;
}

export interface AgentToolCall {
  id: string;
  name: string;
  argumentsRaw: string;
  argumentsParsed?: Record<string, unknown>;
  parseError?: string;
  extraContent?: Record<string, unknown>;
}

export type AgentMessage =
  | {
      role: 'system';
      content: string;
    }
  | {
      role: 'user';
      content: string;
    }
  | {
      role: 'assistant';
      content: string;
      reasoningContent?: string;
      toolCalls?: AgentToolCall[];
      providerMeta?: {
        providerPreset?: AIProviderPreset;
        model?: string;
        extraContent?: Record<string, unknown>;
      };
    }
  | {
      role: 'tool';
      toolCallId: string;
      toolName: string;
      content: string;
    };

export interface AgentPromptCacheMetrics {
  promptTokens?: number;
  completionTokens?: number;
  cachedInputTokens?: number;
  cacheMissTokens?: number;
}

export interface AgentStepStreamCallbacks extends ProviderStreamDeltaCallbacks {
  onToolCallDelta?: (delta: {
    index: number;
    id?: string;
    nameDelta?: string;
    argumentsDelta?: string;
  }) => void;
}

export interface AgentStepRequest extends ProviderValidationRequest {
  enableStreaming?: boolean;
  /** 单轮剩余总时间预算上限（ms）：流式请求必须尊重该上限，不得被默认 120s 地板放大。 */
  totalDeadlineTimeoutMs?: number;
  reasoningEffort?: AIModelReasoningEffort;
  signal?: AbortSignal;
  systemPrompt: string;
  messages: AgentMessage[];
  tools?: AgentToolDefinition[];
  toolChoice?: 'auto' | 'none' | 'required';
  temperature?: number;
  maxTokens?: number;
  onDelta?: AgentStepStreamCallbacks;
}

export interface AgentStepSuccess {
  surface: AIValidationSurface;
  message: string;
  text: string;
  reasoning?: string;
  toolCalls: AgentToolCall[];
  finishReason: string;
  usage?: AgentPromptCacheMetrics;
  usedXmlFallback?: boolean;
  /** 原生工具模式下是否从回复正文的 DSML/XML 泄漏标签中打捞出了工具调用。 */
  salvagedFromTextMarkup?: boolean;
  schemaHash?: string;
  providerMeta?: {
    providerPreset?: AIProviderPreset;
    model?: string;
    extraContent?: Record<string, unknown>;
  };
}
