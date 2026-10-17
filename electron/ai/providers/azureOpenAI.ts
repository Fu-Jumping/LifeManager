import type { AIModelOption, AIProviderKind } from '../../../src/shared/ai/providerTypes';
import { isExplicitAIReasoningEffort } from '../../../src/shared/ai/modelRuntimeSettings';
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
import { ProviderValidationHttpError } from '../providerRegistry';
import {
  createSseDeltaFeeder,
  extractResponsesPlainTextWithMeta,
  parseResponsesStructuredBodyWithMeta,
} from './structuredOutput';
import type {
  PlainTextWithReasoning,
  ProviderChatRequestWithStream,
  ProviderParseRequestWithStream,
  ProviderStreamDeltaCallbacks,
  StructuredBodyWithReasoning,
} from './structuredOutput';
// 与 openai-compatible 面共享的流式读取与拆分超时实现（同为 responses SSE 面）。
import {
  createStreamTimeoutController,
  readStreamingResponseText,
  type StreamTimeoutController,
  type StreamTimeoutOptions,
} from './openaiCompatible';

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

const createAbortSignal = (timeoutMs: number): AbortSignal | undefined => {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(timeoutMs);
  }

  return undefined;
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

export const createAzureOpenAIProvider = (deps: {
  fetchImpl?: typeof fetch;
  /** 流式拆分超时可注入（测试用短时长验证语义），缺省 20s 首包 / 45s 间隔。 */
  streamTimeouts?: StreamTimeoutOptions;
} = {}): AIProviderAdapter => {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const streamTimeoutOptions: StreamTimeoutOptions = deps.streamTimeouts ?? {};

  /** 发起 responses 请求：流式走拆分超时信号，非流式保持全程 AbortSignal.timeout。 */
  const postResponsesJson = async (
    url: string,
    apiKey: string,
    body: Record<string, unknown>,
    request: { timeoutMs: number; enableStreaming?: boolean },
  ): Promise<{ response: Response; timeout: StreamTimeoutController | null }> => {
    if (request.enableStreaming !== true) {
      let response: Response;
      try {
        response = await fetchImpl(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'api-key': apiKey,
          },
          body: JSON.stringify(body),
          signal: createAbortSignal(request.timeoutMs),
        });
      } catch (error) {
        if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
          throw new Error('timeout');
        }

        throw new Error('network:responses');
      }
      return { response, timeout: null };
    }

    const timeout = createStreamTimeoutController(streamTimeoutOptions);
    try {
      const response = await fetchImpl(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'api-key': apiKey,
        },
        body: JSON.stringify(body),
        signal: timeout.signal,
      });
      return { response, timeout };
    } catch (error) {
      timeout.dispose();
      if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
        throw new Error('timeout');
      }

      throw new Error('network:responses');
    }
  };

  /** 流式成功响应读取 + 既有整段解析（最终结果语义与旧路径完全一致）。 */
  const readAndParseStreamingBody = async <T>(
    response: Response,
    timeout: StreamTimeoutController,
    onDelta: ProviderStreamDeltaCallbacks | undefined,
    parse: (text: string, callbacks?: ProviderStreamDeltaCallbacks) => T,
  ): Promise<T> => {
    try {
      const feeder = onDelta
        ? createSseDeltaFeeder({ forResponses: true }, onDelta)
        : null;
      const text = await readStreamingResponseText(response, { timeout, feeder });
      // 回调只由 feeder 实时派发一次；最终整段解析不再重放，避免上层增量翻倍。
      return parse(text);
    } finally {
      timeout.dispose();
    }
  };

  return {
    kind: 'azure-openai' satisfies AIProviderKind,
    listModels: async (
      request: ProviderListModelsRequest,
    ): Promise<AIModelOption[]> => {
      let response: Response;
      try {
        response = await fetchImpl(`${request.baseUrl}/models`, {
          method: 'GET',
          headers: {
            'api-key': request.apiKey,
          },
          signal: createAbortSignal(request.timeoutMs),
        });
      } catch (error) {
        if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
          throw new Error('timeout');
        }

        throw new Error('network:responses');
      }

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
      let response: Response;
      try {
        response = await fetchImpl(`${request.baseUrl}/responses`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'api-key': request.apiKey,
          },
          body: JSON.stringify({
            model: request.model,
            input: 'ping',
            max_output_tokens: 1,
          }),
          signal: createAbortSignal(request.timeoutMs),
        });
      } catch (error) {
        if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
          throw new Error('timeout');
        }

        throw new Error('network:responses');
      }

      if (!response.ok) {
        throw new ProviderValidationHttpError(
          response.status,
          await parseErrorMessage(response),
          'responses',
        );
      }

      return {
        surface: 'responses',
        message: '连接成功',
      };
    },
    parseInput: async (
      request: ProviderParseRequest,
    ): Promise<ProviderParseSuccess> => {
      const { onDelta } = request as ProviderParseRequestWithStream;
      const { response, timeout } = await postResponsesJson(
        `${request.baseUrl}/responses`,
        request.apiKey,
        {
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
          ...(isExplicitAIReasoningEffort(request.reasoningEffort)
            ? { reasoning: { effort: request.reasoningEffort } }
            : {}),
          text: {
            format: {
              type: 'json_schema',
              name: request.schemaName,
              schema: request.schema,
              strict: true,
            },
          },
        },
        request,
      );

      if (!response.ok) {
        timeout?.dispose();
        throw new ProviderValidationHttpError(
          response.status,
          await parseErrorMessage(response),
          'responses',
        );
      }

      let structured: StructuredBodyWithReasoning;
      if (timeout) {
        structured = await readAndParseStreamingBody(
          response,
          timeout,
          onDelta,
          (text, callbacks) => parseResponsesStructuredBodyWithMeta(text, callbacks),
        );
      } else {
        structured = parseResponsesStructuredBodyWithMeta(await response.text());
      }

      return {
        surface: 'responses',
        message: '解析完成',
        ...(structured.reasoning ? { reasoning: structured.reasoning } : {}),
        rawResult: structured.value,
      };
    },
    runChat: async (
      request: ProviderChatRequest,
    ): Promise<ProviderChatSuccess> => {
      const { onDelta } = request as ProviderChatRequestWithStream;
      const { response, timeout } = await postResponsesJson(
        `${request.baseUrl}/responses`,
        request.apiKey,
        {
          model: request.model,
          input: [
            {
              role: 'system',
              content: [{ type: 'input_text', text: request.systemPrompt }],
            },
            ...request.messages.map((message) => ({
              role: message.role,
              content: [{ type: 'input_text', text: message.content }],
            })),
          ],
          max_output_tokens: request.maxTokens ?? 1200,
          ...(request.enableStreaming ? { stream: true } : {}),
          ...(isExplicitAIReasoningEffort(request.reasoningEffort)
            ? { reasoning: { effort: request.reasoningEffort } }
            : {}),
        },
        request,
      );

      if (!response.ok) {
        timeout?.dispose();
        throw new ProviderValidationHttpError(
          response.status,
          await parseErrorMessage(response),
          'responses',
        );
      }

      let chatMeta: PlainTextWithReasoning;
      if (timeout) {
        chatMeta = await readAndParseStreamingBody(
          response,
          timeout,
          onDelta,
          (text, callbacks) => extractResponsesPlainTextWithMeta(text, callbacks),
        );
      } else {
        chatMeta = extractResponsesPlainTextWithMeta(await response.text());
      }

      return {
        surface: 'responses',
        message: '对话完成',
        ...(chatMeta.reasoning ? { reasoning: chatMeta.reasoning } : {}),
        text: chatMeta.value,
      };
    },
  };
};
