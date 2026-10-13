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
import { ProviderValidationHttpError } from '../providerRegistry';
import {
  parseChatCompletionsStructuredBodyWithMeta,
  parseResponsesStructuredBodyWithMeta,
  extractChatPlainTextWithMeta,
  extractResponsesPlainTextWithMeta,
} from './structuredOutput';
import type {
  PlainTextWithReasoning,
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

const createAbortSignal = (timeoutMs: number): AbortSignal | undefined => {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(timeoutMs);
  }

  return undefined;
};

const postJson = async (
  fetchImpl: typeof fetch,
  url: string,
  headers: Record<string, string>,
  body: Record<string, unknown>,
  timeoutMs: number,
  surface: AIValidationSurface,
): Promise<Response> => {
  try {
    return await fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
      body: JSON.stringify(body),
      signal: createAbortSignal(timeoutMs),
    });
  } catch (error) {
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
): Promise<PlainTextWithReasoning> => {
  const text = await response.text();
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
): Promise<StructuredBodyWithReasoning> => {
  const text = await response.text();
  return surface === 'responses'
    ? parseResponsesStructuredBodyWithMeta(text)
    : parseChatCompletionsStructuredBodyWithMeta(text);
};

export const createOpenAICompatibleProvider = (deps: {
  fetchImpl?: typeof fetch;
} = {}): AIProviderAdapter => {
  const fetchImpl = deps.fetchImpl ?? fetch;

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

      const primaryResponse = await postJson(
        fetchImpl,
        `${request.baseUrl}${getSurfacePath(primarySurface)}`,
        authHeaders,
        buildParseBody(primarySurface, request),
        request.timeoutMs,
        primarySurface,
      );

      if (primaryResponse.ok) {
        const structured = await parseStructuredResult(primarySurface, primaryResponse);
        return {
          surface: primarySurface,
          message: getSuccessMessage(request.providerPreset, primarySurface, 'parse'),
          ...(structured.reasoning ? { reasoning: structured.reasoning } : {}),
          rawResult: structured.value,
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
        buildParseBody(resolvedFallbackSurface, request),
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

      const fallbackStructured = await parseStructuredResult(resolvedFallbackSurface, fallbackResponse);
      return {
        surface: resolvedFallbackSurface,
        message: getSuccessMessage(request.providerPreset, resolvedFallbackSurface, 'parse'),
        ...(fallbackStructured.reasoning ? { reasoning: fallbackStructured.reasoning } : {}),
        rawResult: fallbackStructured.value,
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

      const primaryResponse = await postJson(
        fetchImpl,
        `${request.baseUrl}${getSurfacePath(primarySurface)}`,
        authHeaders,
        buildChatBody(primarySurface),
        request.timeoutMs,
        primarySurface,
      );

      if (primaryResponse.ok) {
        const chatMeta = await extractChatSurfaceMeta(primarySurface, primaryResponse);
        return {
          surface: primarySurface,
          message: getChatSuccessMessage(request.providerPreset, primarySurface),
          ...(chatMeta.reasoning ? { reasoning: chatMeta.reasoning } : {}),
          text: chatMeta.value,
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
        buildChatBody(resolvedFallbackSurface),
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

      const fallbackChatMeta = await extractChatSurfaceMeta(resolvedFallbackSurface, fallbackResponse);
      return {
        surface: resolvedFallbackSurface,
        message: getChatSuccessMessage(request.providerPreset, resolvedFallbackSurface),
        ...(fallbackChatMeta.reasoning ? { reasoning: fallbackChatMeta.reasoning } : {}),
        text: fallbackChatMeta.value,
      };
    },
  };
};
