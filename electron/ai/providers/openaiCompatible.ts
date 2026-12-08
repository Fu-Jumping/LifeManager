import { getAIProviderPreset } from '../../../src/shared/ai/providerPresets';
import {
  isExplicitAIReasoningEffort,
} from '../../../src/shared/ai/modelRuntimeSettings';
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
  createSseDeltaFeeder,
  parseChatCompletionsStructuredBodyWithMeta,
  parseResponsesStructuredBodyWithMeta,
  extractChatPlainTextWithMeta,
  extractResponsesPlainTextWithMeta,
} from './structuredOutput';
import type {
  PlainTextWithReasoning,
  ProviderChatRequestWithStream,
  ProviderParseRequestWithStream,
  ProviderStreamDeltaCallbacks,
  StructuredBodyWithReasoning,
} from './structuredOutput';

const parseErrorMessage = async (response: Response): Promise<string> => {
  try {
    const data = await response.clone().json() as {
      error?: { message?: string };
      message?: string;
    };

    return data.error?.message?.trim()
      || data.message?.trim()
      || response.statusText
      || 'Unknown provider error';
  } catch {
    const text = await response.text();
    return text.trim() || response.statusText || 'Unknown provider error';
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

export const STREAM_FIRST_BYTE_TIMEOUT_MS = 20_000;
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
      const text = await response.text();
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
  try {
    for (;;) {
      throwIfRunCancelled(deps.externalSignal);
      const { done, value } = await reader.read();
      throwIfRunCancelled(deps.externalSignal);
      if (done) {
        break;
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
  const linked = createLinkedAbortSignal(timeout.signal, request.signal);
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
    return { response, timeout, disposeSignal: linked.dispose };
  } catch (error) {
    linked.dispose();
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
    return await fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
      body: JSON.stringify(body),
      signal: signalOverride ?? createAbortSignal(timeoutMs),
    });
  } catch (error) {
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
    return await fetchImpl(url, {
      method: 'GET',
      headers,
      signal: createAbortSignal(timeoutMs),
    });
  } catch (error) {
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
    return /glm-4\.5|reason/i.test(normalizedModel);
  }

  return false;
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
      max_output_tokens: 900,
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
    max_tokens: 900,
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
    text = await response.text();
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
    text = await response.text();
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
        payload = await response.json();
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
                content: [{ type: 'input_text', text: message.content }],
              })),
            ],
            max_output_tokens: request.maxTokens ?? 1200,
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
          max_tokens: request.maxTokens ?? 1200,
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
  };
};
