import { getAIProviderPreset } from '../../../src/shared/ai/providerPresets';
import {
  isExplicitAIReasoningEffort,
  type AIExplicitReasoningEffort,
} from '../../../src/shared/ai/modelRuntimeSettings';
import {
  markModelNativeToolSupported,
  markModelNativeToolUnsupported,
  resolveAgentModelToolProfile,
  type AgentModelToolProfile,
} from '../../../src/shared/ai/agentModelCapabilities';
import {
  getProviderFallbackSurface,
  getProviderPrimarySurface,
  isProviderFallbackSurface,
} from '../../../src/shared/ai/surfacePolicy';
import type {
  AIModelOption,
  AIProviderKind,
  AIValidationSurface,
} from '../../../src/shared/ai/providerTypes';
import type {
  AgentMessage,
  AgentStepRequest,
  AgentStepStreamCallbacks,
  AgentStepSuccess,
} from '../agentToolTypes';
import {
  buildToolWireNameCodec,
  freezeToolDefinitions,
  stripForeignProviderMeta,
  type FrozenToolDefinitions,
  type ToolWireNameCodec,
} from '../toolSchemaFreeze';
import {
  buildXmlReactToolInstructions,
  containsInternalToolOrThinkingMarkup,
  createXmlToolTagStreamFilter,
  formatXmlToolResultMessage,
  parseXmlToolCalls,
  stripInternalToolMarkup,
} from '../xmlReactFallback';
import type {
  AIProviderAdapter,
  ProviderChatRequest,
  ProviderChatSuccess,
  ProviderListModelsRequest,
  ProviderParseRequest,
  ProviderParseSuccess,
  ProviderValidationRequest,
  ProviderValidationSuccess,
} from '../providerRegistry';
import {
  ProviderRunCancelledError,
  ProviderValidationHttpError,
} from '../providerRegistry';
import {
  formatSafeErrorSnippet,
  isRedirectStatus,
  readBoundedJson,
  readBoundedText,
} from '../networkSafety';

const MAX_PROVIDER_RESPONSE_BYTES = 16 * 1024 * 1024;
const MAX_PROVIDER_ERROR_BYTES = 64 * 1024;
import {
  createSseDeltaFeeder,
  parseChatCompletionsAgentStep,
  parseChatCompletionsStructuredBodyWithMeta,
  parseResponsesAgentStep,
  parseResponsesStructuredBodyWithMeta,
  extractChatPlainTextWithMeta,
  extractResponsesPlainTextWithMeta,
} from './structuredOutput';
import type {
  AgentStepParsedResult,
  PlainTextWithReasoning,
  ProviderChatRequestWithStream,
  ProviderParseRequestWithStream,
  ProviderStreamDeltaCallbacks,
  StructuredBodyWithReasoning,
} from './structuredOutput';

const parseErrorMessage = async (
  response: Response,
  apiKey?: string | null,
): Promise<string> => {
  try {
    const raw = await readBoundedText(response, MAX_PROVIDER_ERROR_BYTES);
    try {
      const data = JSON.parse(raw) as {
        error?: { message?: string };
        message?: string;
      };
      const candidate = data.error?.message?.trim()
        || data.message?.trim()
        || raw.trim()
        || response.statusText
        || 'Unknown provider error';
      return formatSafeErrorSnippet(candidate, [apiKey]);
    } catch {
      return formatSafeErrorSnippet(raw || response.statusText || 'Unknown provider error', [apiKey]);
    }
  } catch {
    return response.statusText || 'Unknown provider error';
  }
};

export const createAbortSignal = (timeoutMs: number): AbortSignal | undefined => {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(timeoutMs);
  }

  return undefined;
};

export interface LinkedAbortSignal {
  signal: AbortSignal | undefined;
  dispose: () => void;
}

export const throwIfRunCancelled = (externalSignal?: AbortSignal): void => {
  if (externalSignal?.aborted) {
    throw new ProviderRunCancelledError();
  }
};

/** 合并内部超时信号与外部取消信号，并在 finally 中显式解绑监听避免泄漏。 */
export const createLinkedAbortSignal = (
  timeoutSignal: AbortSignal | undefined,
  externalSignal: AbortSignal | undefined,
): LinkedAbortSignal => {
  if (!externalSignal) {
    return { signal: timeoutSignal, dispose: () => {} };
  }
  if (!timeoutSignal) {
    return { signal: externalSignal, dispose: () => {} };
  }

  const controller = new AbortController();
  const abortFromTimeout = () => {
    if (!controller.signal.aborted) {
      controller.abort(timeoutSignal.reason ?? new Error('timeout'));
    }
  };
  const abortFromExternal = () => {
    if (!controller.signal.aborted) {
      controller.abort(externalSignal.reason ?? new ProviderRunCancelledError());
    }
  };

  if (externalSignal.aborted) {
    abortFromExternal();
    return { signal: controller.signal, dispose: () => {} };
  }
  if (timeoutSignal.aborted) {
    abortFromTimeout();
    return { signal: controller.signal, dispose: () => {} };
  }

  timeoutSignal.addEventListener('abort', abortFromTimeout, { once: true });
  externalSignal.addEventListener('abort', abortFromExternal, { once: true });

  return {
    signal: controller.signal,
    dispose: () => {
      timeoutSignal.removeEventListener('abort', abortFromTimeout);
      externalSignal.removeEventListener('abort', abortFromExternal);
    },
  };
};

/* ---------- 流式超时拆分：首字节超时 + chunk 间隔超时（替代全程总超时） ---------- */

export const STREAM_FIRST_BYTE_TIMEOUT_MS = 40_000;
export const STREAM_CHUNK_INTERVAL_TIMEOUT_MS = 45_000;

export interface StreamTimeoutOptions {
  firstByteTimeoutMs?: number;
  chunkIntervalTimeoutMs?: number;
  setTimeoutImpl?: typeof setTimeout;
  clearTimeoutImpl?: typeof clearTimeout;
}

export interface StreamTimeoutController {
  signal: AbortSignal;
  /** 响应头到达：解除首字节超时，启动 chunk 间隔计时。 */
  onHeaders: () => void;
  /** 每收到一段 body：重置 chunk 间隔计时。 */
  onChunk: () => void;
  dispose: () => void;
}

const abortWithTimeout = (controller: AbortController, stage: string): void => {
  const reason = new Error(`stream timeout: ${stage}`);
  reason.name = 'TimeoutError';
  controller.abort(reason);
};

export const createStreamTimeoutController = (
  options: StreamTimeoutOptions = {},
): StreamTimeoutController => {
  const setTimeoutImpl = options.setTimeoutImpl ?? setTimeout;
  const clearTimeoutImpl = options.clearTimeoutImpl ?? clearTimeout;
  const firstByteTimeoutMs = options.firstByteTimeoutMs ?? STREAM_FIRST_BYTE_TIMEOUT_MS;
  const chunkIntervalTimeoutMs = options.chunkIntervalTimeoutMs ?? STREAM_CHUNK_INTERVAL_TIMEOUT_MS;
  const controller = new AbortController();
  let chunkTimer: ReturnType<typeof setTimeout> | null = null;
  const firstByteTimer = setTimeoutImpl(
    () => abortWithTimeout(controller, 'first-byte'),
    firstByteTimeoutMs,
  );

  const resetChunkTimer = () => {
    if (chunkTimer !== null) {
      clearTimeoutImpl(chunkTimer);
    }
    chunkTimer = setTimeoutImpl(
      () => abortWithTimeout(controller, 'chunk-interval'),
      chunkIntervalTimeoutMs,
    );
  };

  return {
    signal: controller.signal,
    onHeaders: () => {
      clearTimeoutImpl(firstByteTimer);
      resetChunkTimer();
    },
    onChunk: resetChunkTimer,
    dispose: () => {
      clearTimeoutImpl(firstByteTimer);
      if (chunkTimer !== null) {
        clearTimeoutImpl(chunkTimer);
      }
    },
  };
};

/**
 * 流式响应体读取：逐 chunk 解码并喂给 SSE delta feeder（有订阅者时实时上屏），
 * 同时返回完整文本供既有整段解析路径产出最终结果。body 不可读（异常环境/测试替身）
 * 时回退一次 text()，行为与旧实现一致。
 */
export const readStreamingResponseText = async (
  response: Response,
  deps: {
    timeout: StreamTimeoutController;
    feeder: ReturnType<typeof createSseDeltaFeeder> | null;
    externalSignal?: AbortSignal;
  },
): Promise<string> => {
  throwIfRunCancelled(deps.externalSignal);
  deps.timeout.onHeaders();
  const body = response.body;
  if (!body || typeof body.getReader !== 'function') {
    try {
      const text = await readBoundedText(response, MAX_PROVIDER_RESPONSE_BYTES);
      throwIfRunCancelled(deps.externalSignal);
      deps.timeout.onChunk();
      deps.feeder?.push(text);
      deps.feeder?.end();
      return text;
    } catch (error) {
      if (error instanceof ProviderRunCancelledError || deps.externalSignal?.aborted) {
        throw new ProviderRunCancelledError();
      }
      if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
        throw new Error('timeout');
      }
      throw error;
    } finally {
      deps.timeout.dispose();
    }
  }

  const reader = body.getReader();
  const decoder = new TextDecoder();
  const onExternalAbort = () => {
    void reader.cancel(new ProviderRunCancelledError()).catch(() => undefined);
  };
  deps.externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

  let fullText = '';
  let totalBytes = 0;
  let completed = false;
  try {
    for (;;) {
      throwIfRunCancelled(deps.externalSignal);
      const { done, value } = await reader.read();
      throwIfRunCancelled(deps.externalSignal);
      if (done) {
        completed = true;
        break;
      }
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > MAX_PROVIDER_RESPONSE_BYTES) {
          await reader.cancel().catch(() => undefined);
          throw new Error('bad-response');
        }
      }
      deps.timeout.onChunk();
      const chunkText = decoder.decode(value, { stream: true });
      fullText += chunkText;
      deps.feeder?.push(chunkText);
    }
    const tail = decoder.decode();
    if (tail) {
      fullText += tail;
      deps.feeder?.push(tail);
    }
    deps.feeder?.end();
  } catch (error) {
    if (error instanceof ProviderRunCancelledError || deps.externalSignal?.aborted) {
      throw new ProviderRunCancelledError();
    }
    // 拆分超时中断发生在读流阶段：与请求阶段一致归一化为 timeout（上层按重试语义处理）。
    if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
      throw new Error('timeout');
    }
    throw error;
  } finally {
    if (!completed) {
      void reader.cancel().catch(() => undefined);
    }
    deps.externalSignal?.removeEventListener('abort', onExternalAbort);
    deps.timeout.dispose();
  }
  return fullText;
};

/** 发起请求：流式走拆分超时信号，非流式保持全程 AbortSignal.timeout，并联合外部取消信号。 */
const postJsonWithStreamSupport = async (
  fetchImpl: typeof fetch,
  url: string,
  headers: Record<string, string>,
  body: Record<string, unknown>,
  request: { timeoutMs: number; enableStreaming?: boolean; signal?: AbortSignal },
  surface: AIValidationSurface,
  timeouts: StreamTimeoutOptions,
): Promise<{
  response: Response;
  timeout: StreamTimeoutController | null;
  disposeSignal: () => void;
}> => {
  throwIfRunCancelled(request.signal);

  if (request.enableStreaming !== true) {
    const linked = createLinkedAbortSignal(
      createAbortSignal(request.timeoutMs),
      request.signal,
    );
    try {
      const response = await postJson(
        fetchImpl,
        url,
        headers,
        body,
        request.timeoutMs,
        surface,
        linked.signal,
        request.signal,
      );
      return { response, timeout: null, disposeSignal: linked.dispose };
    } catch (error) {
      linked.dispose();
      throw error;
    }
  }

  const timeout = createStreamTimeoutController(timeouts);
  const totalDeadlineSignal = createAbortSignal(request.timeoutMs);
  const deadlineLinked = createLinkedAbortSignal(timeout.signal, totalDeadlineSignal);
  const linked = createLinkedAbortSignal(deadlineLinked.signal, request.signal);
  const disposeAll = () => {
    linked.dispose();
    deadlineLinked.dispose();
  };
  try {
    const response = await postJson(
      fetchImpl,
      url,
      headers,
      body,
      request.timeoutMs,
      surface,
      linked.signal,
      request.signal,
    );
    return { response, timeout, disposeSignal: disposeAll };
  } catch (error) {
    disposeAll();
    timeout.dispose();
    throw error;
  }
};

/** 流式成功响应读取 + 既有整段解析（最终结果语义与旧路径完全一致）。 */
const readAndParseStreamingBody = async <T>(
  response: Response,
  surface: AIValidationSurface,
  timeout: StreamTimeoutController,
  onDelta: ProviderStreamDeltaCallbacks | undefined,
  parse: (text: string, callbacks?: ProviderStreamDeltaCallbacks) => T,
  externalSignal?: AbortSignal,
): Promise<T> => {
  try {
    const feeder = onDelta
      ? createSseDeltaFeeder({ forResponses: surface === 'responses' }, onDelta)
      : null;
    const text = await readStreamingResponseText(response, {
      timeout,
      feeder,
      externalSignal,
    });
    // 回调只由 feeder 实时派发一次；最终整段解析不再重放，避免上层增量翻倍。
    return parse(text);
  } finally {
    timeout.dispose();
  }
};

const postJson = async (
  fetchImpl: typeof fetch,
  url: string,
  headers: Record<string, string>,
  body: Record<string, unknown>,
  timeoutMs: number,
  surface: AIValidationSurface,
  signalOverride?: AbortSignal,
  externalSignal?: AbortSignal,
): Promise<Response> => {
  throwIfRunCancelled(externalSignal);
  try {
    const response = await fetchImpl(url, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
      body: JSON.stringify(body),
      signal: signalOverride ?? createAbortSignal(timeoutMs),
    });
    if (isRedirectStatus(response.status)) {
      throw new ProviderValidationHttpError(
        response.status,
        'AI 服务地址发生重定向，为防止密钥泄露已拦截，请填写最终地址。',
        surface,
      );
    }
    return response;
  } catch (error) {
    if (error instanceof ProviderValidationHttpError) {
      throw error;
    }
    if (error instanceof ProviderRunCancelledError || externalSignal?.aborted) {
      throw new ProviderRunCancelledError();
    }
    if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
      throw new Error('timeout');
    }

    throw new Error(`network:${surface}`);
  }
};

const getJson = async (
  fetchImpl: typeof fetch,
  url: string,
  headers: Record<string, string>,
  timeoutMs: number,
  surface: AIValidationSurface,
): Promise<Response> => {
  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      redirect: 'manual',
      headers,
      signal: createAbortSignal(timeoutMs),
    });
    if (isRedirectStatus(response.status)) {
      throw new ProviderValidationHttpError(
        response.status,
        'AI 服务地址发生重定向，为防止密钥泄露已拦截，请填写最终地址。',
        surface,
      );
    }
    return response;
  } catch (error) {
    if (error instanceof ProviderValidationHttpError) {
      throw error;
    }
    if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
      throw new Error('timeout');
    }

    throw new Error(`network:${surface}`);
  }
};

const normalizeModelOptions = (value: unknown): AIModelOption[] => {
  if (!value || typeof value !== 'object' || !Array.isArray((value as { data?: unknown }).data)) {
    throw new Error('bad-response');
  }

  const seen = new Set<string>();
  const models: AIModelOption[] = [];

  for (const item of (value as { data: unknown[] }).data) {
    if (!item || typeof item !== 'object') {
      continue;
    }

    const id = typeof (item as { id?: unknown }).id === 'string'
      ? (item as { id: string }).id.trim()
      : '';

    if (!id || seen.has(id)) {
      continue;
    }

    seen.add(id);
    models.push({
      id,
      label: id,
    });
  }

  if (models.length === 0) {
    throw new Error('bad-response');
  }

  return models;
};

const getSurfacePath = (
  surface: AIValidationSurface,
): string => surface === 'responses' ? '/responses' : '/chat/completions';

const buildValidationBody = (
  surface: AIValidationSurface,
  model: string,
): Record<string, unknown> => (
  surface === 'responses'
    ? {
        model,
        input: 'ping',
        max_output_tokens: 1,
      }
    : {
        model,
        messages: [{ role: 'user', content: 'ping' }],
        max_tokens: 1,
      }
);

const shouldDisableThinking = (
  providerPreset: ProviderParseRequest['providerPreset'],
  model: string,
): boolean => {
  const normalizedModel = model.trim().toLowerCase();

  if (providerPreset === 'deepseek' || providerPreset === 'moonshot-kimi') {
    return true;
  }

  if (providerPreset === 'siliconflow') {
    return /deepseek|r1|reason/i.test(normalizedModel);
  }

  if (providerPreset === 'zhipu') {
    return /glm-(?:4\.[567]|5)|reason/i.test(normalizedModel);
  }

  return false;
};

const shouldDisableSiliconFlowEnableThinking = (
  providerPreset: ProviderParseRequest['providerPreset'],
  model: string,
): boolean => {
  if (providerPreset !== 'siliconflow') {
    return false;
  }

  const normalizedModel = model.trim().toLowerCase();
  return /(?:qwen3|glm[-_/. ]?(?:4\.[567]|5)|kimi|seed-oss)/i.test(normalizedModel);
};

const buildReasoningExtras = (
  request: Pick<ProviderParseRequest, 'providerPreset' | 'model' | 'reasoningEffort'>,
): {
  chatExtras: Record<string, unknown>;
  responsesExtras: Record<string, unknown>;
} => {
  // 显式思考强度映射为真实请求参数；default/缺省不发送，跟随服务商默认。
  const explicitReasoningEffort = isExplicitAIReasoningEffort(request.reasoningEffort)
    ? request.reasoningEffort
    : null;

  return {
    // 显式选择思考强度时尊重用户决定，不再自动注入「禁用思考」。
    chatExtras: {
      ...(!explicitReasoningEffort && shouldDisableThinking(request.providerPreset, request.model)
        ? {
            thinking: {
              type: 'disabled',
            },
          }
        : {}),
      ...(!explicitReasoningEffort && shouldDisableSiliconFlowEnableThinking(request.providerPreset, request.model)
        ? { enable_thinking: false }
        : {}),
      ...(explicitReasoningEffort ? { reasoning_effort: explicitReasoningEffort } : {}),
    },
    responsesExtras: explicitReasoningEffort
      ? { reasoning: { effort: explicitReasoningEffort } }
      : {},
  };
};

const buildParseBody = (
  surface: AIValidationSurface,
  request: ProviderParseRequest,
): Record<string, unknown> => {
  const { chatExtras, responsesExtras } = buildReasoningExtras(request);

  if (surface === 'responses') {
    return {
      model: request.model,
      input: [
        {
          role: 'system',
          content: [{ type: 'input_text', text: request.systemPrompt }],
        },
        {
          role: 'user',
          content: [{ type: 'input_text', text: request.userPrompt }],
        },
      ],
      max_output_tokens: request.maxTokens ?? 900,
      ...(request.enableStreaming ? { stream: true } : {}),
      ...responsesExtras,
      text: {
        format: {
          type: 'json_schema',
          name: request.schemaName,
          schema: request.schema,
          strict: true,
        },
      },
    };
  }

  return {
    model: request.model,
    messages: [
      { role: 'system', content: request.systemPrompt },
      { role: 'user', content: request.userPrompt },
    ],
    ...(request.enableStreaming ? { stream: true } : {}),
    response_format: {
      type: 'json_object',
    },
    ...chatExtras,
    temperature: 0.2,
    max_tokens: request.maxTokens ?? 900,
  };
};

const getChatSuccessMessage = (
  providerPreset: ProviderValidationRequest['providerPreset'],
  surface: AIValidationSurface,
): string => {
  if (!isProviderFallbackSurface(providerPreset, surface)) {
    return '对话完成';
  }

  return '对话完成，但当前 endpoint 使用兼容回退链路';
};

const extractChatSurfaceMeta = async (
  surface: AIValidationSurface,
  response: Response,
  externalSignal?: AbortSignal,
): Promise<PlainTextWithReasoning> => {
  throwIfRunCancelled(externalSignal);
  let text: string;
  try {
    text = await readBoundedText(response, MAX_PROVIDER_RESPONSE_BYTES);
  } catch (error) {
    if (error instanceof ProviderRunCancelledError || externalSignal?.aborted) {
      throw new ProviderRunCancelledError();
    }
    if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
      throw new Error('timeout');
    }
    throw error;
  }
  throwIfRunCancelled(externalSignal);
  return surface === 'responses'
    ? extractResponsesPlainTextWithMeta(text)
    : extractChatPlainTextWithMeta(text);
};

const getSuccessMessage = (
  providerPreset: ProviderValidationRequest['providerPreset'],
  surface: AIValidationSurface,
  action: 'validate' | 'parse',
): string => {
  if (!isProviderFallbackSurface(providerPreset, surface)) {
    return action === 'validate' ? '连接成功' : '解析完成';
  }

  return action === 'validate'
    ? '连接成功，但当前 endpoint 使用兼容回退链路'
    : '解析完成，但当前 endpoint 使用兼容回退链路';
};

const parseStructuredResult = async (
  surface: AIValidationSurface,
  response: Response,
  externalSignal?: AbortSignal,
): Promise<StructuredBodyWithReasoning> => {
  throwIfRunCancelled(externalSignal);
  let text: string;
  try {
    text = await readBoundedText(response, MAX_PROVIDER_RESPONSE_BYTES);
  } catch (error) {
    if (error instanceof ProviderRunCancelledError || externalSignal?.aborted) {
      throw new ProviderRunCancelledError();
    }
    if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
      throw new Error('timeout');
    }
    throw error;
  }
  throwIfRunCancelled(externalSignal);
  return surface === 'responses'
    ? parseResponsesStructuredBodyWithMeta(text)
    : parseChatCompletionsStructuredBodyWithMeta(text);
};

/* ---------- Agent Step 共享准备 / 序列化 / XML 回退工具（openaiCompatible & azureOpenAI 共用） ---------- */

export interface PreparedAgentStepContext {
  frozen: FrozenToolDefinitions;
  sanitizedMessages: AgentMessage[];
  profile: AgentModelToolProfile;
  toolWireCodec: ToolWireNameCodec;
  hasTools: boolean;
  explicitReasoningEffort: AIExplicitReasoningEffort | null;
  isThinkingActive: boolean;
  effectiveToolChoice: 'auto' | 'none' | 'required' | undefined;
}

export const DEFAULT_AGENT_STEP_MAX_TOKENS = 4096;
export const THINKING_AGENT_STEP_MAX_TOKENS = 8192;

export const resolveDefaultAgentStepMaxTokens = (
  providerPreset: AgentStepRequest['providerPreset'],
  model: string,
  isThinkingActive: boolean,
): number => {
  if (isThinkingActive) {
    return THINKING_AGENT_STEP_MAX_TOKENS;
  }
  const normalizedModel = model.trim().toLowerCase();
  if (
    providerPreset === 'deepseek'
    || /(?:deepseek|reasoner|r1|qwq|thinking|qwen3|glm[-_/. ]?(?:4\.[567]|5|z1)|kimi|gemini-2\.5|gemini-3|(?:^|[/_-])(?:o[134](?:$|[/_-])|gpt-5(?:$|[/_.-])))/.test(
      normalizedModel,
    )
  ) {
    return THINKING_AGENT_STEP_MAX_TOKENS;
  }
  return DEFAULT_AGENT_STEP_MAX_TOKENS;
};

const isModelInherentThinkingMode = (
  providerPreset: AgentStepRequest['providerPreset'],
  model: string,
  profile: AgentModelToolProfile,
): boolean => {
  const normalizedModel = model.trim().toLowerCase();
  if (providerPreset === 'deepseek') {
    return /(?:reasoner|r1|flash)/.test(normalizedModel);
  }
  if (providerPreset === 'dashscope-qwen') {
    return /(?:qwq|thinking)/.test(normalizedModel) || /^qwen3(?!.*instruct)/.test(normalizedModel);
  }
  if (providerPreset === 'siliconflow') {
    return /(?:r1|reasoner|qwq)/.test(normalizedModel);
  }
  if (providerPreset === 'openai' || providerPreset === 'azure-openai') {
    return profile.supportsReasoningEffort;
  }
  return /(?:reasoner|r1|qwq)/.test(normalizedModel);
};

export const prepareAgentStepContext = (
  request: AgentStepRequest,
): PreparedAgentStepContext => {
  const frozen = freezeToolDefinitions(request.tools ?? []);
  const sanitizedMessages = stripForeignProviderMeta(request.messages, request.providerPreset);
  const profile = resolveAgentModelToolProfile(request.providerPreset, request.model);
  const toolWireCodec = buildToolWireNameCodec(frozen.tools, profile.encodeDotToolNames);
  const hasTools = frozen.tools.length > 0;
  const explicitReasoningEffort = isExplicitAIReasoningEffort(request.reasoningEffort)
    ? request.reasoningEffort
    : null;
  const isThinkingActive = Boolean(explicitReasoningEffort)
    || isModelInherentThinkingMode(request.providerPreset, request.model, profile);
  const effectiveToolChoice = request.toolChoice === 'required'
    && profile.forbidToolChoiceRequiredWhenThinking
    && isThinkingActive
    ? 'auto'
    : request.toolChoice;

  return {
    frozen,
    sanitizedMessages,
    profile,
    toolWireCodec,
    hasTools,
    explicitReasoningEffort,
    isThinkingActive,
    effectiveToolChoice,
  };
};

const buildAgentReasoningExtras = (
  request: Pick<AgentStepRequest, 'providerPreset' | 'model'>,
  ctx: PreparedAgentStepContext,
): {
  chatExtras: Record<string, unknown>;
  responsesExtras: Record<string, unknown>;
} => {
  if (ctx.profile.supportsDashscopeEnableThinking) {
    return ctx.explicitReasoningEffort
      ? {
        chatExtras: { enable_thinking: true },
        responsesExtras: { enable_thinking: true },
      }
      : { chatExtras: {}, responsesExtras: {} };
  }

  if (request.providerPreset === 'openai' || request.providerPreset === 'azure-openai') {
    return ctx.profile.supportsReasoningEffort && ctx.explicitReasoningEffort
      ? {
        chatExtras: { reasoning_effort: ctx.explicitReasoningEffort },
        responsesExtras: { reasoning: { effort: ctx.explicitReasoningEffort } },
      }
      : { chatExtras: {}, responsesExtras: {} };
  }

  const shouldSendDisabledThinking = !ctx.explicitReasoningEffort
    && !ctx.isThinkingActive
    && shouldDisableThinking(request.providerPreset, request.model);
  const shouldSendSiliconFlowDisable = !ctx.explicitReasoningEffort
    && !ctx.isThinkingActive
    && shouldDisableSiliconFlowEnableThinking(request.providerPreset, request.model);

  return {
    chatExtras: {
      ...(shouldSendDisabledThinking ? { thinking: { type: 'disabled' } } : {}),
      ...(shouldSendSiliconFlowDisable ? { enable_thinking: false } : {}),
      ...(ctx.explicitReasoningEffort ? { reasoning_effort: ctx.explicitReasoningEffort } : {}),
    },
    responsesExtras: ctx.explicitReasoningEffort
      ? { reasoning: { effort: ctx.explicitReasoningEffort } }
      : {},
  };
};

const buildAgentSystemPrompt = (
  systemPrompt: string,
  ctx: PreparedAgentStepContext,
  useXmlFallback: boolean,
): string => {
  if (!useXmlFallback || !ctx.hasTools) {
    return systemPrompt;
  }

  const instructions = buildXmlReactToolInstructions(ctx.frozen.tools);
  if (!instructions) {
    return systemPrompt;
  }

  return systemPrompt.trim() ? `${systemPrompt}\n\n${instructions}` : instructions;
};

const parseXmlSafeJsonArguments = (raw: string): unknown => {
  const trimmed = raw.trim();
  if (!trimmed) {
    return {};
  }
  try {
    return JSON.parse(trimmed);
  } catch {
    return raw;
  }
};

interface XmlFallbackSerializedMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
  fromToolResult?: boolean;
}

const serializeXmlFallbackMessages = (
  messages: readonly AgentMessage[],
): XmlFallbackSerializedMessage[] => {
  const result: XmlFallbackSerializedMessage[] = [];

  for (const message of messages) {
    if (message.role === 'system' || message.role === 'user') {
      result.push({ role: message.role, content: message.content });
      continue;
    }

    if (message.role === 'assistant') {
      const xmlBlocks = (message.toolCalls ?? []).map((toolCall) => {
        const argsValue = toolCall.argumentsParsed ?? parseXmlSafeJsonArguments(toolCall.argumentsRaw);
        return `<tool_call>${JSON.stringify({ name: toolCall.name, arguments: argsValue })}</tool_call>`;
      });
      const combined = [message.content, ...xmlBlocks].filter((part) => part.length > 0).join('\n');
      result.push({ role: 'assistant', content: combined });
      continue;
    }

    const toolXml = formatXmlToolResultMessage(message.toolName, message.content);
    const previous = result[result.length - 1];
    if (previous && previous.role === 'user' && previous.fromToolResult) {
      previous.content = `${previous.content}\n${toolXml}`;
    } else {
      result.push({ role: 'user', content: toolXml, fromToolResult: true });
    }
  }

  return result;
};

export const buildResponsesAgentBody = (
  request: AgentStepRequest,
  ctx: PreparedAgentStepContext,
  useXmlFallback: boolean,
): Record<string, unknown> => {
  const { responsesExtras } = buildAgentReasoningExtras(request, ctx);
  const systemText = buildAgentSystemPrompt(request.systemPrompt, ctx, useXmlFallback);
  const inputItems: Array<Record<string, unknown>> = [
    {
      role: 'system',
      content: [{ type: 'input_text', text: systemText }],
    },
  ];

  if (useXmlFallback) {
    for (const msg of serializeXmlFallbackMessages(ctx.sanitizedMessages)) {
      inputItems.push({
        role: msg.role,
        content: [
          {
            type: msg.role === 'assistant' ? 'output_text' : 'input_text',
            text: msg.content,
          },
        ],
      });
    }
  } else {
    for (const msg of ctx.sanitizedMessages) {
      if (msg.role === 'system' || msg.role === 'user') {
        inputItems.push({
          role: msg.role,
          content: [{ type: 'input_text', text: msg.content }],
        });
        continue;
      }

      if (msg.role === 'assistant') {
        if (msg.content.length > 0 || !msg.toolCalls || msg.toolCalls.length === 0) {
          inputItems.push({
            role: 'assistant',
            content: [{ type: 'output_text', text: msg.content }],
          });
        }
        for (const toolCall of msg.toolCalls ?? []) {
          inputItems.push({
            type: 'function_call',
            call_id: toolCall.id,
            name: ctx.toolWireCodec.toWireName(toolCall.name),
            arguments: toolCall.argumentsRaw,
          });
        }
        continue;
      }

      inputItems.push({
        type: 'function_call_output',
        call_id: msg.toolCallId,
        output: msg.content,
      });
    }
  }

  return {
    model: request.model,
    input: inputItems,
    max_output_tokens: request.maxTokens
      ?? resolveDefaultAgentStepMaxTokens(request.providerPreset, request.model, ctx.isThinkingActive),
    ...(request.enableStreaming ? { stream: true } : {}),
    ...responsesExtras,
    ...(request.temperature !== undefined && !ctx.profile.supportsReasoningEffort
      ? { temperature: request.temperature }
      : {}),
      ...(ctx.hasTools && !useXmlFallback
        ? {
        tools: ctx.frozen.tools.map((tool) => ({
          type: 'function',
          name: ctx.toolWireCodec.toWireName(tool.name),
          description: tool.description,
          parameters: tool.parameters,
          ...(ctx.profile.allowStrictToolSchema && tool.strict !== undefined
            ? { strict: tool.strict }
            : {}),
        })),
        ...(ctx.effectiveToolChoice ? { tool_choice: ctx.effectiveToolChoice } : {}),
      }
      : {}),
  };
};

const buildChatAgentBody = (
  request: AgentStepRequest,
  ctx: PreparedAgentStepContext,
  useXmlFallback: boolean,
): Record<string, unknown> => {
  const { chatExtras } = buildAgentReasoningExtras(request, ctx);
  const systemText = buildAgentSystemPrompt(request.systemPrompt, ctx, useXmlFallback);
  const serializedMessages: Array<Record<string, unknown>> = [
    { role: 'system', content: systemText },
  ];

  if (useXmlFallback) {
    for (const msg of serializeXmlFallbackMessages(ctx.sanitizedMessages)) {
      serializedMessages.push({
        role: msg.role,
        content: msg.content,
      });
    }
  } else {
    for (const msg of ctx.sanitizedMessages) {
      if (msg.role === 'system' || msg.role === 'user') {
        serializedMessages.push({
          role: msg.role,
          content: msg.content,
        });
        continue;
      }

      if (msg.role === 'assistant') {
        const assistantItem: Record<string, unknown> = {
          role: 'assistant',
          content: msg.content,
        };
        if (ctx.profile.preserveReasoningContentInToolLoop && typeof msg.reasoningContent === 'string') {
          assistantItem.reasoning_content = msg.reasoningContent;
        }
        if (ctx.profile.preserveExtraContent && msg.providerMeta?.extraContent) {
          assistantItem.extra_content = msg.providerMeta.extraContent;
        }
        if (msg.toolCalls && msg.toolCalls.length > 0) {
          assistantItem.tool_calls = msg.toolCalls.map((toolCall) => ({
            id: toolCall.id,
            type: 'function',
            function: {
              name: ctx.toolWireCodec.toWireName(toolCall.name),
              arguments: toolCall.argumentsRaw,
            },
            ...(ctx.profile.preserveExtraContent && toolCall.extraContent
              ? { extra_content: toolCall.extraContent }
              : {}),
          }));
        }
        serializedMessages.push(assistantItem);
        continue;
      }

      serializedMessages.push({
        role: 'tool',
        tool_call_id: msg.toolCallId,
        content: msg.content,
      });
    }
  }

  return {
    model: request.model,
    messages: serializedMessages,
    ...(request.enableStreaming ? { stream: true } : {}),
    ...chatExtras,
    ...(ctx.profile.supportsReasoningEffort
      ? {}
      : { temperature: request.temperature ?? 0.6 }),
    max_tokens: request.maxTokens
      ?? resolveDefaultAgentStepMaxTokens(request.providerPreset, request.model, ctx.isThinkingActive),
      ...(ctx.hasTools && !useXmlFallback
        ? {
        tools: ctx.frozen.tools.map((tool) => ({
          type: 'function',
          function: {
            name: ctx.toolWireCodec.toWireName(tool.name),
            description: tool.description,
            parameters: tool.parameters,
            ...(ctx.profile.allowStrictToolSchema && tool.strict !== undefined
              ? { strict: tool.strict }
              : {}),
          },
        })),
        ...(ctx.effectiveToolChoice ? { tool_choice: ctx.effectiveToolChoice } : {}),
      }
      : {}),
  };
};

export const isNativeToolUnsupportedHttpError = (
  error: unknown,
  hasTools: boolean,
): error is ProviderValidationHttpError => {
  if (!hasTools || !(error instanceof ProviderValidationHttpError)) {
    return false;
  }

  if (error.statusCode !== 400) {
    return false;
  }

  const message = error.message.toLowerCase();
  const mentionsToolFeature = /(?:tools?|function(?:_call(?:ing)?)?|tool_choice)/.test(message);
  const indicatesUnsupported = /(?:not\s+support|unsupported|doesn't\s+support|does\s+not\s+support|cannot|not\s+allow|not\s+enable|disabled|unrecognized|unknown|extra\s+inputs|invalid|不支持|不可用)/.test(
    message,
  );
  return mentionsToolFeature && indicatesUnsupported;
};

export const readAgentStepStreamingBody = async (
  response: Response,
  surface: AIValidationSurface,
  timeout: StreamTimeoutController,
  onDelta: AgentStepStreamCallbacks | undefined,
  _useXmlFallback: boolean,
  externalSignal?: AbortSignal,
): Promise<AgentStepParsedResult> => {
  try {
    // 无论原生工具调用还是 XML 备选通道，流式正文均经过标签过滤器，防止 DSML / <tool_call> / <think> 漏出。
    const xmlFilter = (onDelta?.onTextDelta || onDelta?.onOrphanThinkClose)
      ? createXmlToolTagStreamFilter(
        (visibleChunk) => {
          onDelta.onTextDelta?.(visibleChunk);
        },
        onDelta.onOrphanThinkClose
          ? { onOrphanThinkClose: onDelta.onOrphanThinkClose }
          : undefined,
      )
      : null;

    const effectiveCallbacks: AgentStepStreamCallbacks | undefined = onDelta
      ? {
        ...onDelta,
        ...(xmlFilter ? { onTextDelta: (chunk: string) => xmlFilter.push(chunk) } : {}),
      }
      : undefined;

    const feeder = effectiveCallbacks
      ? createSseDeltaFeeder({ forResponses: surface === 'responses' }, effectiveCallbacks)
      : null;
    const text = await readStreamingResponseText(response, {
      timeout,
      feeder,
      externalSignal,
    });
    xmlFilter?.flush();

    return surface === 'responses'
      ? parseResponsesAgentStep(text)
      : parseChatCompletionsAgentStep(text);
  } finally {
    timeout.dispose();
  }
};

export const readAgentStepNonStreamingBody = async (
  response: Response,
  surface: AIValidationSurface,
  externalSignal?: AbortSignal,
): Promise<AgentStepParsedResult> => {
  throwIfRunCancelled(externalSignal);
  let text: string;
  try {
    text = await readBoundedText(response, MAX_PROVIDER_RESPONSE_BYTES);
  } catch (error) {
    if (error instanceof ProviderRunCancelledError || externalSignal?.aborted) {
      throw new ProviderRunCancelledError();
    }
    if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
      throw new Error('timeout');
    }
    throw error;
  }
  throwIfRunCancelled(externalSignal);
  return surface === 'responses'
    ? parseResponsesAgentStep(text)
    : parseChatCompletionsAgentStep(text);
};

export const finalizeAgentStepResult = (
  parsed: AgentStepParsedResult,
  surface: AIValidationSurface,
  request: AgentStepRequest,
  ctx: PreparedAgentStepContext,
  usedXmlFallback: boolean,
): AgentStepSuccess => {
  const normalizeDecodedToolCalls = (calls: AgentStepSuccess['toolCalls']) =>
    calls.map((toolCall) => ({
      ...toolCall,
      name: ctx.toolWireCodec.toCanonicalName(toolCall.name),
    }));

  if (usedXmlFallback) {
    const xmlParsed = parseXmlToolCalls(parsed.text);
    const toolCalls = normalizeDecodedToolCalls(xmlParsed.toolCalls);
    return {
      surface,
      message: getChatSuccessMessage(request.providerPreset, surface),
      text: xmlParsed.visibleText,
      ...(parsed.reasoning ? { reasoning: parsed.reasoning } : {}),
      toolCalls,
      finishReason: toolCalls.length > 0 ? 'tool_calls' : parsed.finishReason,
      ...(parsed.usage ? { usage: parsed.usage } : {}),
      usedXmlFallback: true,
      salvagedFromTextMarkup: false,
      schemaHash: ctx.frozen.schemaHash,
    };
  }

  if (ctx.hasTools && ctx.profile.nativeToolsMode === 'probe') {
    markModelNativeToolSupported(request.providerPreset, request.model);
  }

  let visibleText = parsed.text;
  let toolCalls = normalizeDecodedToolCalls(parsed.toolCalls);
  let finishReason = parsed.finishReason;
  let salvagedFromTextMarkup = false;

  if (containsInternalToolOrThinkingMarkup(parsed.text)) {
    const salvaged = parseXmlToolCalls(parsed.text);
    visibleText = salvaged.visibleText;
    const decodedSalvagedCalls = normalizeDecodedToolCalls(salvaged.toolCalls);
    const shouldPreserveSalvagedCalls =
      toolCalls.length === 0
      && decodedSalvagedCalls.length > 0
      && (ctx.hasTools || !salvaged.visibleText.trim());
    if (shouldPreserveSalvagedCalls) {
      toolCalls = decodedSalvagedCalls;
      finishReason = 'tool_calls';
      salvagedFromTextMarkup = true;
    } else {
      visibleText = stripInternalToolMarkup(parsed.text);
    }
  }

  return {
    surface,
    message: getChatSuccessMessage(request.providerPreset, surface),
    text: visibleText,
    ...(parsed.reasoning ? { reasoning: parsed.reasoning } : {}),
    toolCalls,
    finishReason,
    ...(parsed.usage ? { usage: parsed.usage } : {}),
    usedXmlFallback: false,
    salvagedFromTextMarkup,
    schemaHash: ctx.frozen.schemaHash,
    ...(parsed.extraContent
      ? {
        providerMeta: {
          providerPreset: request.providerPreset,
          extraContent: parsed.extraContent,
        },
      }
      : {}),
  };
};

export const createOpenAICompatibleProvider = (deps: {
  fetchImpl?: typeof fetch;
  /** 流式拆分超时可注入（测试用短时长验证语义），缺省 20s 首包 / 45s 间隔。 */
  streamTimeouts?: StreamTimeoutOptions;
} = {}): AIProviderAdapter => {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const streamTimeoutOptions: StreamTimeoutOptions = deps.streamTimeouts ?? {};

  return {
    kind: 'openai-compatible' satisfies AIProviderKind,
    listModels: async (
      request: ProviderListModelsRequest,
    ) => {
      const response = await getJson(
        fetchImpl,
        `${request.baseUrl}/models`,
        {
          Authorization: `Bearer ${request.apiKey}`,
        },
        request.timeoutMs,
        'responses',
      );

      if (!response.ok) {
        throw new ProviderValidationHttpError(
          response.status,
          await parseErrorMessage(response),
          'responses',
        );
      }

      let payload: unknown;
      try {
        payload = await readBoundedJson(response, MAX_PROVIDER_RESPONSE_BYTES);
      } catch {
        throw new Error('bad-response');
      }

      return normalizeModelOptions(payload);
    },
    validateConnection: async (
      request: ProviderValidationRequest,
    ): Promise<ProviderValidationSuccess> => {
      getAIProviderPreset(request.providerPreset);
      const primarySurface = getProviderPrimarySurface(request.providerPreset);
      const fallbackSurface = getProviderFallbackSurface(request.providerPreset);
      const authHeaders = {
        Authorization: `Bearer ${request.apiKey}`,
      };

      const primaryResponse = await postJson(
        fetchImpl,
        `${request.baseUrl}${getSurfacePath(primarySurface)}`,
        authHeaders,
        buildValidationBody(primarySurface, request.model),
        request.timeoutMs,
        primarySurface,
      );

      if (primaryResponse.ok) {
        return {
          surface: primarySurface,
          message: getSuccessMessage(request.providerPreset, primarySurface, 'validate'),
        };
      }

      const primaryErrorMessage = await parseErrorMessage(primaryResponse);
      const canFallback =
        Boolean(fallbackSurface)
        && [400, 404, 405, 422, 501].includes(primaryResponse.status);

      if (!canFallback) {
        throw new ProviderValidationHttpError(
          primaryResponse.status,
          primaryErrorMessage,
          primarySurface,
        );
      }

      const resolvedFallbackSurface = fallbackSurface as AIValidationSurface;
      const fallbackResponse = await postJson(
        fetchImpl,
        `${request.baseUrl}${getSurfacePath(resolvedFallbackSurface)}`,
        authHeaders,
        buildValidationBody(resolvedFallbackSurface, request.model),
        request.timeoutMs,
        resolvedFallbackSurface,
      );

      if (!fallbackResponse.ok) {
        const fallbackErrorMessage = await parseErrorMessage(fallbackResponse);
        throw new ProviderValidationHttpError(
          fallbackResponse.status,
          fallbackErrorMessage,
          resolvedFallbackSurface,
        );
      }

      return {
        surface: resolvedFallbackSurface,
        message: getSuccessMessage(request.providerPreset, resolvedFallbackSurface, 'validate'),
      };
    },
    parseInput: async (
      request: ProviderParseRequest,
    ): Promise<ProviderParseSuccess> => {
      getAIProviderPreset(request.providerPreset);
      const primarySurface = getProviderPrimarySurface(request.providerPreset);
      const fallbackSurface = getProviderFallbackSurface(request.providerPreset);
      const authHeaders = {
        Authorization: `Bearer ${request.apiKey}`,
      };
      const { onDelta } = request as ProviderParseRequestWithStream;

      // 单个面上的完整请求：流式走拆分超时 + 逐 chunk 读取，非流式保持旧路径；
      // HTTP 错误保留 ProviderValidationHttpError 语义供回退判定。
      const requestAndConsumeParse = async (
        surface: AIValidationSurface,
      ): Promise<StructuredBodyWithReasoning> => {
        const { response, timeout, disposeSignal } = await postJsonWithStreamSupport(
          fetchImpl,
          `${request.baseUrl}${getSurfacePath(surface)}`,
          authHeaders,
          buildParseBody(surface, request),
          request,
          surface,
          streamTimeoutOptions,
        );

        try {
          throwIfRunCancelled(request.signal);
          if (!response.ok) {
            throw new ProviderValidationHttpError(
              response.status,
              await parseErrorMessage(response),
              surface,
            );
          }

          if (!timeout) {
            return await parseStructuredResult(surface, response, request.signal);
          }

          return await readAndParseStreamingBody(
            response,
            surface,
            timeout,
            onDelta,
            (text, callbacks) => (surface === 'responses'
              ? parseResponsesStructuredBodyWithMeta(text, callbacks)
              : parseChatCompletionsStructuredBodyWithMeta(text, callbacks)),
            request.signal,
          );
        } catch (error) {
          if (error instanceof ProviderRunCancelledError || request.signal?.aborted) {
            throw new ProviderRunCancelledError();
          }
          throw error;
        } finally {
          disposeSignal();
          timeout?.dispose();
        }
      };

      let usedSurface = primarySurface;
      let structured: StructuredBodyWithReasoning;
      try {
        structured = await requestAndConsumeParse(primarySurface);
      } catch (primaryError) {
        if (primaryError instanceof ProviderRunCancelledError || request.signal?.aborted) {
          throw new ProviderRunCancelledError();
        }
        const canFallback =
          primaryError instanceof ProviderValidationHttpError
          && Boolean(fallbackSurface)
          && [400, 404, 405, 422, 501].includes(primaryError.statusCode);

        if (!canFallback) {
          throw primaryError;
        }

        usedSurface = fallbackSurface as AIValidationSurface;
        structured = await requestAndConsumeParse(usedSurface);
      }

      return {
        surface: usedSurface,
        message: getSuccessMessage(request.providerPreset, usedSurface, 'parse'),
        ...(structured.reasoning ? { reasoning: structured.reasoning } : {}),
        rawResult: structured.value,
      };
    },
    runChat: async (
      request: ProviderChatRequest,
    ): Promise<ProviderChatSuccess> => {
      getAIProviderPreset(request.providerPreset);
      const primarySurface = getProviderPrimarySurface(request.providerPreset);
      const fallbackSurface = getProviderFallbackSurface(request.providerPreset);
      const authHeaders = {
        Authorization: `Bearer ${request.apiKey}`,
      };
      const { onDelta } = request as ProviderChatRequestWithStream;
      const { chatExtras, responsesExtras } = buildReasoningExtras(request);
      const historyMessages = request.messages.map((message) => ({
        role: message.role,
        content: message.content,
      }));

      const defaultChatMaxTokens = resolveDefaultAgentStepMaxTokens(
        request.providerPreset,
        request.model,
        isExplicitAIReasoningEffort(request.reasoningEffort),
      );
      const buildChatBody = (surface: AIValidationSurface): Record<string, unknown> => {
        if (surface === 'responses') {
          return {
            model: request.model,
            input: [
              {
                role: 'system',
                content: [{ type: 'input_text', text: request.systemPrompt }],
              },
              ...historyMessages.map((message) => ({
                role: message.role,
                content: [{
                  type: message.role === 'assistant' ? 'output_text' : 'input_text',
                  text: message.content,
                }],
              })),
            ],
            max_output_tokens: request.maxTokens ?? defaultChatMaxTokens,
            ...(request.enableStreaming ? { stream: true } : {}),
            ...responsesExtras,
          };
        }

        return {
          model: request.model,
          messages: [
            { role: 'system', content: request.systemPrompt },
            ...historyMessages,
          ],
          ...(request.enableStreaming ? { stream: true } : {}),
          ...chatExtras,
          temperature: request.temperature ?? 0.6,
          max_tokens: request.maxTokens ?? defaultChatMaxTokens,
        };
      };

      const requestAndConsumeChat = async (
        surface: AIValidationSurface,
      ): Promise<PlainTextWithReasoning> => {
        const { response, timeout, disposeSignal } = await postJsonWithStreamSupport(
          fetchImpl,
          `${request.baseUrl}${getSurfacePath(surface)}`,
          authHeaders,
          buildChatBody(surface),
          request,
          surface,
          streamTimeoutOptions,
        );

        try {
          throwIfRunCancelled(request.signal);
          if (!response.ok) {
            throw new ProviderValidationHttpError(
              response.status,
              await parseErrorMessage(response),
              surface,
            );
          }

          if (!timeout) {
            return await extractChatSurfaceMeta(surface, response, request.signal);
          }

          return await readAndParseStreamingBody(
            response,
            surface,
            timeout,
            onDelta,
            (text, callbacks) => (surface === 'responses'
              ? extractResponsesPlainTextWithMeta(text, callbacks)
              : extractChatPlainTextWithMeta(text, callbacks)),
            request.signal,
          );
        } catch (error) {
          if (error instanceof ProviderRunCancelledError || request.signal?.aborted) {
            throw new ProviderRunCancelledError();
          }
          throw error;
        } finally {
          disposeSignal();
          timeout?.dispose();
        }
      };

      let usedSurface = primarySurface;
      let chatMeta: PlainTextWithReasoning;
      try {
        chatMeta = await requestAndConsumeChat(primarySurface);
      } catch (primaryError) {
        if (primaryError instanceof ProviderRunCancelledError || request.signal?.aborted) {
          throw new ProviderRunCancelledError();
        }
        const canFallback =
          primaryError instanceof ProviderValidationHttpError
          && Boolean(fallbackSurface)
          && [400, 404, 405, 422, 501].includes(primaryError.statusCode);

        if (!canFallback) {
          throw primaryError;
        }

        usedSurface = fallbackSurface as AIValidationSurface;
        chatMeta = await requestAndConsumeChat(usedSurface);
      }

      return {
        surface: usedSurface,
        message: getChatSuccessMessage(request.providerPreset, usedSurface),
        ...(chatMeta.reasoning ? { reasoning: chatMeta.reasoning } : {}),
        text: chatMeta.value,
      };
    },
    runAgentStep: async (
      request: AgentStepRequest,
    ): Promise<AgentStepSuccess> => {
      throwIfRunCancelled(request.signal);
      getAIProviderPreset(request.providerPreset);
      const primarySurface = getProviderPrimarySurface(request.providerPreset);
      const fallbackSurface = getProviderFallbackSurface(request.providerPreset);
      const authHeaders = {
        Authorization: `Bearer ${request.apiKey}`,
      };
      const ctx = prepareAgentStepContext(request);

      const requestAndConsumeAgentStep = async (
        surface: AIValidationSurface,
        useXmlFallback: boolean,
      ): Promise<AgentStepParsedResult> => {
        const body = surface === 'responses'
          ? buildResponsesAgentBody(request, ctx, useXmlFallback)
          : buildChatAgentBody(request, ctx, useXmlFallback);

        const { response, timeout, disposeSignal } = await postJsonWithStreamSupport(
          fetchImpl,
          `${request.baseUrl}${getSurfacePath(surface)}`,
          authHeaders,
          body,
          request,
          surface,
          streamTimeoutOptions,
        );

        try {
          throwIfRunCancelled(request.signal);
          if (!response.ok) {
            throw new ProviderValidationHttpError(
              response.status,
              await parseErrorMessage(response),
              surface,
            );
          }

          if (!timeout) {
            return await readAgentStepNonStreamingBody(response, surface, request.signal);
          }

          return await readAgentStepStreamingBody(
            response,
            surface,
            timeout,
            request.onDelta,
            useXmlFallback,
            request.signal,
          );
        } catch (error) {
          if (error instanceof ProviderRunCancelledError || request.signal?.aborted) {
            throw new ProviderRunCancelledError();
          }
          throw error;
        } finally {
          disposeSignal();
          timeout?.dispose();
        }
      };

      const runWithSurfaceFallback = async (useXmlFallback: boolean): Promise<{
        surface: AIValidationSurface;
        parsed: AgentStepParsedResult;
      }> => {
        try {
          const parsed = await requestAndConsumeAgentStep(primarySurface, useXmlFallback);
          return { surface: primarySurface, parsed };
        } catch (primaryError) {
          if (primaryError instanceof ProviderRunCancelledError || request.signal?.aborted) {
            throw new ProviderRunCancelledError();
          }

          if (!useXmlFallback && isNativeToolUnsupportedHttpError(primaryError, ctx.hasTools)) {
            throw primaryError;
          }

          const canFallback =
            primaryError instanceof ProviderValidationHttpError
            && Boolean(fallbackSurface)
            && [400, 404, 405, 422, 501].includes(primaryError.statusCode);

          if (!canFallback) {
            throw primaryError;
          }

          const resolvedFallback = fallbackSurface as AIValidationSurface;
          const parsed = await requestAndConsumeAgentStep(resolvedFallback, useXmlFallback);
          return { surface: resolvedFallback, parsed };
        }
      };

      const startWithXml = ctx.hasTools && ctx.profile.nativeToolsMode === 'xml-fallback';
      if (startWithXml) {
        const { surface, parsed } = await runWithSurfaceFallback(true);
        return finalizeAgentStepResult(parsed, surface, request, ctx, true);
      }

      try {
        const { surface, parsed } = await runWithSurfaceFallback(false);
        return finalizeAgentStepResult(parsed, surface, request, ctx, false);
      } catch (error) {
        if (error instanceof ProviderRunCancelledError || request.signal?.aborted) {
          throw new ProviderRunCancelledError();
        }

        if (!isNativeToolUnsupportedHttpError(error, ctx.hasTools)) {
          throw error;
        }

        markModelNativeToolUnsupported(request.providerPreset, request.model);
        const { surface, parsed } = await runWithSurfaceFallback(true);
        return finalizeAgentStepResult(parsed, surface, request, ctx, true);
      }
    },
  };
};
