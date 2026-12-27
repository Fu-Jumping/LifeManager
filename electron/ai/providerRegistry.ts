import type {
  AIModelDiscoveryInput,
  AIModelOption,
  AIConnectionValidationInput,
  AIProviderKind,
  AIValidationSurface,
} from '../../src/shared/ai/providerTypes';
import type { AIModelReasoningEffort } from '../../src/types/ai';
import type { AgentStepRequest, AgentStepSuccess } from './agentToolTypes';
import { createAzureOpenAIProvider } from './providers/azureOpenAI';
import { createOpenAICompatibleProvider } from './providers/openaiCompatible';

export interface ProviderValidationRequest
  extends Omit<AIConnectionValidationInput, 'baseUrl' | 'model'> {
  baseUrl: string;
  model: string;
  apiKey: string;
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface ProviderListModelsRequest
  extends Omit<AIModelDiscoveryInput, 'baseUrl'> {
  baseUrl: string;
  apiKey: string;
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface ProviderValidationSuccess {
  surface: AIValidationSurface;
  message: string;
}

export interface ProviderParseRequest extends ProviderValidationRequest {
  enableStreaming?: boolean;
  /** 显式思考强度：default/缺省不发送参数，low/medium/high 映射 reasoning_effort。 */
  reasoningEffort?: AIModelReasoningEffort;
  signal?: AbortSignal;
  systemPrompt: string;
  userPrompt: string;
  schemaName: string;
  schema: Record<string, unknown>;
  /** 可选输出上限覆盖：长周报/复杂结构化结果可调大，防止 JSON 截断。 */
  maxTokens?: number;
}

export interface ProviderParseSuccess {
  surface: AIValidationSurface;
  message: string;
  /** 推理模型返回的思考文本（provider 捕获，缺省表示本轮没有思考内容）。 */
  reasoning?: string;
  rawResult: unknown;
}

export interface ProviderChatRequest extends ProviderValidationRequest {
  enableStreaming?: boolean;
  /** 显式思考强度：default/缺省不发送参数，low/medium/high 映射 reasoning_effort。 */
  reasoningEffort?: AIModelReasoningEffort;
  signal?: AbortSignal;
  systemPrompt: string;
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  temperature?: number;
  maxTokens?: number;
}

export interface ProviderChatSuccess {
  surface: AIValidationSurface;
  message: string;
  /** 推理模型返回的思考文本（provider 捕获，缺省表示本轮没有思考内容）。 */
  reasoning?: string;
  text: string;
}

export class ProviderRunCancelledError extends Error {
  constructor(message = '已手动停止生成。') {
    super(message);
    this.name = 'ProviderRunCancelledError';
  }
}

export class ProviderValidationHttpError extends Error {
  statusCode: number;
  surface: AIValidationSurface;

  constructor(
    statusCode: number,
    message: string,
    surface: AIValidationSurface,
  ) {
    super(message);
    this.name = 'ProviderValidationHttpError';
    this.statusCode = statusCode;
    this.surface = surface;
  }
}

export interface AIProviderAdapter {
  kind: AIProviderKind;
  listModels: (
    request: ProviderListModelsRequest,
  ) => Promise<AIModelOption[]>;
  validateConnection: (
    request: ProviderValidationRequest,
  ) => Promise<ProviderValidationSuccess>;
  parseInput: (
    request: ProviderParseRequest,
  ) => Promise<ProviderParseSuccess>;
  runChat: (
    request: ProviderChatRequest,
  ) => Promise<ProviderChatSuccess>;
  runAgentStep?: (
    request: AgentStepRequest,
  ) => Promise<AgentStepSuccess>;
}

export interface AIProviderRegistry {
  get: (kind: AIProviderKind) => AIProviderAdapter;
}

export const createProviderRegistry = (deps: {
  fetchImpl?: typeof fetch;
} = {}): AIProviderRegistry => {
  const openaiCompatibleProvider = createOpenAICompatibleProvider(deps);
  const azureOpenAIProvider = createAzureOpenAIProvider(deps);

  const adapters = new Map<AIProviderKind, AIProviderAdapter>([
    [openaiCompatibleProvider.kind, openaiCompatibleProvider],
    [azureOpenAIProvider.kind, azureOpenAIProvider],
  ]);

  return {
    get: (kind) => {
      const adapter = adapters.get(kind);
      if (!adapter) {
        throw new Error(`Unsupported AI provider kind: ${kind}`);
      }

      return adapter;
    },
  };
};
